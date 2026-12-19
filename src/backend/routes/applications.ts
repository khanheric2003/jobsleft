import { Router } from 'express';
import { asyncHandler } from '../config.js';
import {
  type UpsertApplicationInput,
  listApplications,
  upsertApplication,
} from '../services/tracker.js';
import type { JsonStore } from '../storage/json-store.js';

export function createApplicationsRouter(store: JsonStore): Router {
  const router = Router();

  router.get(
    '/applications',
    asyncHandler(async (_req, res) => {
      const applications = await listApplications(store);
      res.json({ ok: true, applications });
    }),
  );

  const handleUpsert = asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as UpsertApplicationInput;
    const application = await upsertApplication(store, req.params.jobId, body);
    res.json({ ok: true, application });
  });

  router.post('/applications/:jobId', handleUpsert);
  router.patch('/applications/:jobId', handleUpsert);

  return router;
}
