import { Router } from 'express';
import { type AppConfig, asyncHandler } from '../config.js';
import {
  exportCoverLetter,
  generateCoverLetter,
  getCoverLetter,
  saveCoverLetter,
} from '../services/cover-letter.js';
import type { JsonStore } from '../storage/json-store.js';

export function createCoverLettersRouter({
  store,
  config,
}: {
  store: JsonStore;
  config: AppConfig;
}): Router {
  const router = Router();

  router.get(
    '/cover-letters/:jobId',
    asyncHandler(async (req, res) => {
      const coverLetter = await getCoverLetter(store, req.params.jobId);
      res.json({ ok: true, coverLetter });
    }),
  );

  router.put(
    '/cover-letters/:jobId',
    asyncHandler(async (req, res) => {
      const content = typeof req.body?.content === 'string' ? req.body.content : '';
      const coverLetter = await saveCoverLetter(store, req.params.jobId, content);
      res.json({ ok: true, coverLetter });
    }),
  );

  router.post(
    '/cover-letters/:jobId/generate',
    asyncHandler(async (req, res) => {
      const customPrompt =
        typeof req.body?.instruction === 'string' ? req.body.instruction : undefined;
      const result = await generateCoverLetter(store, config, req.params.jobId, customPrompt);
      res.json({
        ok: true,
        coverLetter: result.coverLetter,
        fallbackUsed: result.fallbackUsed,
        ...(result.warning ? { warning: result.warning } : {}),
      });
    }),
  );

  router.get(
    '/cover-letters/:jobId/export',
    asyncHandler(async (req, res) => {
      const format = typeof req.query.format === 'string' ? req.query.format : 'pdf';
      const artifact = await exportCoverLetter(store, req.params.jobId, format);
      res.setHeader('Content-Type', artifact.mimeType);
      res.setHeader('Content-Disposition', `attachment; filename="${artifact.filename}"`);
      res.send(artifact.buffer);
    }),
  );

  return router;
}
