import { createApp } from './app.js';
import type { AppConfig } from './config.js';

async function main() {
  const app = await createApp();
  const config = app.locals.config as AppConfig;

  const server = app.listen(config.port, config.host, () => {
    console.log(
      `[jobsleft-backend] listening on http://${config.host}:${config.port} (dataDir=${config.dataDir})`,
    );
  });

  const shutdown = () => {
    server.close(() => {
      void (async () => {
        try {
          await (app.locals.storeManager as { closeAll?: () => void | Promise<void> } | undefined)?.closeAll?.();
          await (app.locals.authStore as { close?: () => void | Promise<void> } | undefined)?.close?.();
        } catch {
          // Best-effort clean DB shutdown
        }
        process.exit(0);
      })();
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[jobsleft-backend] fatal startup error:', err);
  process.exit(1);
});
