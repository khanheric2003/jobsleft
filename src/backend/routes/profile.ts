import { Router } from 'express';
import type { MasterResume, UserProfile } from '../../shared/types.js';
import { asyncHandler } from '../config.js';
import {
  getMasterResume,
  getProfile,
  updateMasterResume,
  updateProfile,
} from '../services/profile.js';
import type { JsonStore } from '../storage/json-store.js';

export function createProfileRouter(store: JsonStore): Router {
  const router = Router();

  router.get(
    '/profile',
    asyncHandler(async (_req, res) => {
      const profile = await getProfile(store);
      res.json({ ok: true, profile });
    }),
  );

  router.put(
    '/profile',
    asyncHandler(async (req, res) => {
      const patch = (req.body ?? {}) as Partial<UserProfile>;
      const profile = await updateProfile(store, patch);
      res.json({ ok: true, profile });
    }),
  );

  router.get(
    '/resume/master',
    asyncHandler(async (_req, res) => {
      const resume = await getMasterResume(store);
      res.json({ ok: true, resume });
    }),
  );

  router.put(
    '/resume/master',
    asyncHandler(async (req, res) => {
      const patch = (req.body ?? {}) as Partial<MasterResume>;
      const resume = await updateMasterResume(store, patch);
      res.json({ ok: true, resume });
    }),
  );

  return router;
}
