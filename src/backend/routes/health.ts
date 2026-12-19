import { Router } from 'express';
import { type AppConfig, asyncHandler, checkOllamaStatus } from '../config.js';
import type { JsonStore } from '../storage/json-store.js';

export function createHealthRouter(store: JsonStore, config: AppConfig): Router {
  const router = Router();

  router.get(
    '/health',
    asyncHandler(async (_req, res) => {
      const isUnauthMultiUser = Boolean(res.locals.hasUsers && !res.locals.authUser);
      const data = await store.read();
      const baseUrl = isUnauthMultiUser
        ? config.ollamaBaseUrl
        : data.settings.ollamaBaseUrl || config.ollamaBaseUrl;
      const model = isUnauthMultiUser
        ? config.ollamaModel
        : data.settings.ollamaModel || config.ollamaModel;
      const timeoutMs = isUnauthMultiUser
        ? config.ollamaTimeoutMs
        : data.settings.ollamaTimeoutMs || config.ollamaTimeoutMs;

      const ollamaStatus = await checkOllamaStatus(baseUrl, timeoutMs);

      res.json({
        ok: true,
        status: 'healthy',
        port: config.port,
        ...(isUnauthMultiUser ? {} : { dataDir: config.dataDir }),
        ollama: {
          reachable: ollamaStatus.reachable,
          ...(isUnauthMultiUser ? {} : { baseUrl }),
          model,
          ...(ollamaStatus.error ? { error: ollamaStatus.error } : {}),
        },
        extensionSync: isUnauthMultiUser
          ? { lastSeenAt: null, lastEvent: null, activeJobId: null }
          : data.extensionSync,
      });
    }),
  );

  return router;
}
