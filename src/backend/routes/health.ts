import { Router } from 'express';
import { type AppConfig, asyncHandler, checkOllamaStatus } from '../config.js';
import { COMMERCIAL_LLM_PRESETS, resolveLlmRuntime } from '../services/llm-client.js';
import type { JsonStore } from '../storage/json-store.js';

export function createHealthRouter(store: JsonStore, config: AppConfig): Router {
  const router = Router();

  router.get(
    '/health',
    asyncHandler(async (_req, res) => {
      const isUnauthMultiUser = Boolean(res.locals.hasUsers && !res.locals.authUser);
      const data = await store.read();
      const runtime = isUnauthMultiUser
        ? {
            provider: 'ollama' as const,
            baseUrl: config.ollamaBaseUrl,
            model: config.ollamaModel,
            timeoutMs: config.ollamaTimeoutMs,
          }
        : resolveLlmRuntime(data.settings, config);

      let reachable = false;
      let error: string | undefined;
      let providerLabel = 'Ollama';

      if (runtime.provider === 'commercial') {
        const presetLabel = runtime.commercialPreset
          ? COMMERCIAL_LLM_PRESETS[runtime.commercialPreset]?.label || 'Commercial API'
          : 'Commercial API';
        providerLabel = presetLabel;
        reachable = Boolean(runtime.apiKey && runtime.baseUrl && runtime.model);
        if (!reachable) {
          error = 'API key or model not configured';
        }
      } else {
        const ollamaStatus = await checkOllamaStatus(runtime.baseUrl, runtime.timeoutMs);
        reachable = ollamaStatus.reachable;
        error = ollamaStatus.error;
      }

      res.json({
        ok: true,
        status: 'healthy',
        port: config.port,
        ...(isUnauthMultiUser ? {} : { dataDir: config.dataDir }),
        ollama: {
          provider: runtime.provider,
          providerLabel,
          reachable,
          ...(isUnauthMultiUser ? {} : { baseUrl: runtime.baseUrl }),
          model: runtime.model,
          ...(error ? { error } : {}),
        },
        extensionSync: isUnauthMultiUser
          ? { lastSeenAt: null, lastEvent: null, activeJobId: null }
          : data.extensionSync,
      });
    }),
  );

  return router;
}
