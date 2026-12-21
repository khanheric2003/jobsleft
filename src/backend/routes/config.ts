import dns from 'node:dns/promises';
import net from 'node:net';
import { Router } from 'express';
import { HttpError } from '../../shared/constants.js';
import type { SubmissionMode, TruthfulnessStrictness } from '../../shared/types.js';
import {
  type AppConfig,
  asyncHandler,
  checkOllamaStatus,
  getConfiguredSites,
} from '../config.js';
import type { JsonStore } from '../storage/json-store.js';

interface UpdateConfigBody {
  ollamaBaseUrl?: unknown;
  ollamaModel?: unknown;
  ollamaTimeoutMs?: unknown;
  defaultSubmissionMode?: unknown;
  tailoringStrictness?: unknown;
  neverClaimTerms?: unknown;
  resetOllamaToHostDefault?: unknown;
}

export function createConfigRouter(store: JsonStore, config: AppConfig): Router {
  const router = Router();

  const UNUSABLE_HOST_MODEL_RE = /(?:moondream|gemma4|llava|bakllava|embed|minicpm-v|:cloud$)/i;

  function filterModelsForUser(
    models: Array<{ name: string; sizeBytes?: number; parameterSize?: string }>,
    targetUrl: string,
    locals: { hasUsers?: boolean; authUser?: { role?: string } },
  ) {
    const hostDefaultClean = config.ollamaBaseUrl.trim().replace(/\/+$/, '');
    const isHostDefault = targetUrl.trim().replace(/\/+$/, '') === hostDefaultClean;
    const isNonOwner = Boolean(locals.hasUsers && locals.authUser?.role !== 'owner');

    if (isHostDefault) {
      // Never list vision/embedding/cloud models (e.g. moondream, gemma4) on the shared host
      const usableHostModels = models.filter(
        (m) =>
          !UNUSABLE_HOST_MODEL_RE.test(m.name) &&
          (m.name === config.ollamaModel || /^qwen/i.test(m.name)),
      );

      if (isNonOwner) {
        const exact = usableHostModels.filter((m) => m.name === config.ollamaModel);
        if (exact.length > 0) return exact;
        return usableHostModels.length > 0 ? [usableHostModels[0]] : [{ name: config.ollamaModel }];
      }

      return usableHostModels.length > 0 ? usableHostModels : [{ name: config.ollamaModel }];
    }

    return models.filter((m) => !/(?:embed|moondream)/i.test(m.name));
  }

  async function buildConfigPayload(locals: { hasUsers?: boolean; authUser?: { role?: string } }) {
    const data = await store.read();
    const hostDefaultBaseUrl = config.ollamaBaseUrl;
    const hostDefaultModel = config.ollamaModel;
    const ollamaBaseUrl = data.settings.ollamaBaseUrl || hostDefaultBaseUrl;
    const ollamaModel = data.settings.ollamaModel || hostDefaultModel;
    const ollamaTimeoutMs = data.settings.ollamaTimeoutMs || config.ollamaTimeoutMs;
    const defaultSubmissionMode =
      data.settings.defaultSubmissionMode || config.defaultSubmissionMode;
    const tailoringStrictness: TruthfulnessStrictness =
      data.settings.tailoringStrictness === 'balanced' ? 'balanced' : 'strict';
    const neverClaimTerms = Array.isArray(data.settings.neverClaimTerms)
      ? data.settings.neverClaimTerms
      : [];
    const usingHostDefaultModel =
      ollamaBaseUrl.replace(/\/+$/, '') === hostDefaultBaseUrl.replace(/\/+$/, '') &&
      ollamaModel === hostDefaultModel;

    const ollamaStatus = await checkOllamaStatus(ollamaBaseUrl, ollamaTimeoutMs);
    const visibleModels = filterModelsForUser(ollamaStatus.models ?? [], ollamaBaseUrl, locals);

    return {
      ok: true,
      ollamaBaseUrl,
      ollamaModel,
      ollamaTimeoutMs,
      defaultSubmissionMode,
      tailoringStrictness,
      neverClaimTerms,
      usingHostDefaultModel,
      hostDefaultModel,
      hostDefaultBaseUrl,
      recommendedLocalModels: ['qwen2.5:14b-instruct', 'llama3.1:8b'],
      availableModels: visibleModels,
      configuredSites: getConfiguredSites(config),
      ollamaStatus: {
        reachable: ollamaStatus.reachable,
        error: ollamaStatus.error,
        models: visibleModels,
      },
    };
  }

  function isPrivateOrReservedIp(ip: string): boolean {
    if (net.isIPv4(ip)) {
      const parts = ip.split('.').map(Number);
      const [a, b] = parts;
      if (a === 10 || a === 127 || a === 0) return true;
      if (a === 169 && b === 254) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
      return false;
    }
    const lower = ip.toLowerCase();
    return (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80:') ||
      lower.startsWith('::ffff:127.') ||
      lower.startsWith('::ffff:10.') ||
      lower.startsWith('::ffff:192.168.') ||
      lower.startsWith('::ffff:169.254.')
    );
  }

  async function validateOllamaBaseUrl(
    raw: string,
    locals: { hasUsers?: boolean; authUser?: { role?: string } },
  ): Promise<string> {
    const trimmed = raw.trim().replace(/\/+$/, '');
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(trimmed);
    } catch {
      throw new HttpError(400, 'ollamaBaseUrl must be a valid HTTP(S) URL', 'INVALID_CONFIG');
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new HttpError(400, 'ollamaBaseUrl must use http:// or https://', 'INVALID_CONFIG');
    }
    const host = parsedUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      host === '169.254.169.254' ||
      host === '169.254.170.2' ||
      host === 'metadata.google.internal'
    ) {
      throw new HttpError(400, 'ollamaBaseUrl points to a blocked metadata address', 'INVALID_CONFIG');
    }
    const isLoopback =
      host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0';
    const hostDefaultClean = config.ollamaBaseUrl.trim().replace(/\/+$/, '');
    const isNonOwner = Boolean(locals.hasUsers && locals.authUser?.role !== 'owner');

    if (isNonOwner && trimmed !== hostDefaultClean) {
      if (isLoopback || host.endsWith('.local') || isPrivateOrReservedIp(host)) {
        throw new HttpError(
          403,
          'Non-owner users cannot point ollamaBaseUrl to host loopback or private LAN addresses',
          'FORBIDDEN',
        );
      }
      // Also guard against DNS names resolving to private/loopback IPs (skip DNS lookup for offline test domains)
      if (!net.isIP(host) && process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
        try {
          const resolved = await dns.lookup(host, { all: true });
          if (resolved.some((r) => isPrivateOrReservedIp(r.address))) {
            throw new HttpError(
              403,
              'ollamaBaseUrl resolves to a private or loopback IP address',
              'FORBIDDEN',
            );
          }
        } catch (err) {
          if (err instanceof HttpError) throw err;
          // DNS resolution error will surface naturally during checkOllamaStatus
        }
      }
    }
    return trimmed;
  }

  router.get(
    '/config/ollama-models',
    asyncHandler(async (req, res) => {
      const data = await store.read();
      const queryUrl = typeof req.query.baseUrl === 'string' ? req.query.baseUrl.trim() : '';
      const targetUrl = queryUrl
        ? await validateOllamaBaseUrl(queryUrl, res.locals)
        : (data.settings.ollamaBaseUrl || config.ollamaBaseUrl).replace(/\/+$/, '');
      const status = await checkOllamaStatus(targetUrl, 8000);
      const visibleModels = filterModelsForUser(status.models ?? [], targetUrl, res.locals);
      res.json({
        ok: true,
        baseUrl: targetUrl,
        reachable: status.reachable,
        models: visibleModels,
        error: status.error,
      });
    }),
  );

  router.get(
    '/config',
    asyncHandler(async (_req, res) => {
      const payload = await buildConfigPayload(res.locals);
      res.json(payload);
    }),
  );

  router.put(
    '/config',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as UpdateConfigBody;

      if (body.ollamaBaseUrl !== undefined) {
        if (typeof body.ollamaBaseUrl !== 'string' || !body.ollamaBaseUrl.trim()) {
          throw new HttpError(400, 'ollamaBaseUrl must be a non-empty string', 'INVALID_CONFIG');
        }
        await validateOllamaBaseUrl(body.ollamaBaseUrl, res.locals);
      }

      if (body.ollamaModel !== undefined) {
        if (typeof body.ollamaModel !== 'string' || !body.ollamaModel.trim()) {
          throw new HttpError(400, 'ollamaModel must be a non-empty string', 'INVALID_CONFIG');
        }
        const currentData = await store.read();
        const effectiveBaseUrl = (
          typeof body.ollamaBaseUrl === 'string' && body.ollamaBaseUrl.trim()
            ? body.ollamaBaseUrl.trim()
            : currentData.settings.ollamaBaseUrl || config.ollamaBaseUrl
        ).replace(/\/+$/, '');
        const hostDefaultClean = config.ollamaBaseUrl.trim().replace(/\/+$/, '');
        const isNonOwner = Boolean(res.locals.hasUsers && res.locals.authUser?.role !== 'owner');
        if (
          isNonOwner &&
          body.resetOllamaToHostDefault !== true &&
          effectiveBaseUrl === hostDefaultClean &&
          body.ollamaModel.trim() !== config.ollamaModel
        ) {
          throw new HttpError(
            403,
            `On the shared host Ollama, only the default model (${config.ollamaModel}) is available. Enter your own Ollama Base URL to use other models.`,
            'FORBIDDEN',
          );
        }
      }

      if (body.ollamaTimeoutMs !== undefined) {
        if (
          typeof body.ollamaTimeoutMs !== 'number' ||
          !Number.isFinite(body.ollamaTimeoutMs) ||
          body.ollamaTimeoutMs <= 0
        ) {
          throw new HttpError(400, 'ollamaTimeoutMs must be a positive number', 'INVALID_CONFIG');
        }
      }

      if (body.defaultSubmissionMode !== undefined) {
        if (body.defaultSubmissionMode !== 'auto' && body.defaultSubmissionMode !== 'review') {
          throw new HttpError(
            400,
            'defaultSubmissionMode must be "auto" or "review"',
            'INVALID_CONFIG',
          );
        }
      }

      await store.update((draft) => {
        if (body.resetOllamaToHostDefault === true) {
          delete draft.settings.ollamaBaseUrl;
          delete draft.settings.ollamaModel;
        } else {
          if (typeof body.ollamaBaseUrl === 'string') {
            const clean = body.ollamaBaseUrl.trim().replace(/\/+$/, '');
            draft.settings.ollamaBaseUrl = clean;
          }
          if (typeof body.ollamaModel === 'string') {
            const clean = body.ollamaModel.trim();
            draft.settings.ollamaModel = clean;
          }
        }
        if (typeof body.ollamaTimeoutMs === 'number') {
          draft.settings.ollamaTimeoutMs = body.ollamaTimeoutMs;
        }
        if (body.defaultSubmissionMode === 'auto' || body.defaultSubmissionMode === 'review') {
          draft.settings.defaultSubmissionMode = body.defaultSubmissionMode as SubmissionMode;
        }
        if (body.tailoringStrictness === 'strict' || body.tailoringStrictness === 'balanced') {
          draft.settings.tailoringStrictness = body.tailoringStrictness;
        }
        if (Array.isArray(body.neverClaimTerms)) {
          draft.settings.neverClaimTerms = body.neverClaimTerms
            .map((t) => String(t).trim())
            .filter(Boolean);
        }
      });

      const payload = await buildConfigPayload(res.locals);
      res.json(payload);
    }),
  );

  return router;
}
