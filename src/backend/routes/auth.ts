import { type Request, type Response, Router } from 'express';
import { HttpError } from '../../shared/constants.js';
import { asyncHandler } from '../config.js';
import {
  type IAuthStore,
  type IStoreManager,
  SESSION_COOKIE_NAME,
  extractSessionTokenFromRequest,
} from '../storage/auth-store.js';

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.header('x-forwarded-proto');
  return typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https';
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${30 * 24 * 60 * 60}`,
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function createSimpleRateLimiter(maxHits: number, windowMs: number) {
  const buckets = new Map<string, number[]>();
  return (req: Request): void => {
    if (process.env.VITEST || process.env.NODE_ENV === 'test') return;
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const recent = (buckets.get(ip) ?? []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxHits) {
      throw new HttpError(429, 'Too many attempts. Please wait a few minutes and try again.', 'RATE_LIMITED');
    }
    recent.push(now);
    buckets.set(ip, recent);
  };
}

export function createAuthRouter(
  authStore: IAuthStore,
  storeManager: IStoreManager,
): Router {
  const router = Router();
  const limitLogin = createSimpleRateLimiter(20, 15 * 60 * 1000);
  const limitRegister = createSimpleRateLimiter(10, 60 * 60 * 1000);

  router.get(
    '/auth/me',
    asyncHandler(async (req, res) => {
      const token = extractSessionTokenFromRequest({
        cookie: req.headers.cookie,
        authorization: req.headers.authorization,
      });
      const [user, hasUsers] = await Promise.all([
        authStore.getUserBySession(token),
        authStore.hasUsers(),
      ]);
      res.json({
        ok: true,
        authenticated: Boolean(user),
        hasUsers,
        requireAuth: hasUsers || process.env.NODE_ENV === 'production',
        user,
      });
    }),
  );

  router.post(
    '/auth/register',
    asyncHandler(async (req, res) => {
      limitRegister(req);
      const rawId =
        typeof req.body?.email === 'string' && req.body.email.trim()
          ? req.body.email.trim()
          : typeof req.body?.username === 'string'
            ? req.body.username.trim()
            : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const displayName =
        typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';

      if (!rawId || rawId.length < 3 || /\s/.test(rawId)) {
        throw new HttpError(
          400,
          'Please enter a valid username or email (at least 3 characters, no spaces).',
          'INVALID_EMAIL',
        );
      }
      if (password.length < 6) {
        throw new HttpError(
          400,
          'Password must be at least 6 characters long.',
          'WEAK_PASSWORD',
        );
      }

      let result: Awaited<ReturnType<IAuthStore['registerUser']>>;
      try {
        result = await authStore.registerUser({ email: rawId, password, displayName });
      } catch (err) {
        if (err instanceof Error && err.message === 'EMAIL_EXISTS') {
          throw new HttpError(
            409,
            'An account with this username or email already exists. Please sign in instead.',
            'EMAIL_EXISTS',
          );
        }
        throw err;
      }

      // Initialize the user's isolated SQLite store immediately
      await storeManager.getStoreForUser(result.user);

      setSessionCookie(req, res, result.sessionToken);
      res.status(201).json({
        ok: true,
        user: result.user,
        token: result.sessionToken,
      });
    }),
  );

  router.post(
    '/auth/login',
    asyncHandler(async (req, res) => {
      limitLogin(req);
      const rawId =
        typeof req.body?.email === 'string' && req.body.email.trim()
          ? req.body.email.trim()
          : typeof req.body?.username === 'string'
            ? req.body.username.trim()
            : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!rawId || !password) {
        throw new HttpError(400, 'Username/email and password are required.', 'VALIDATION_ERROR');
      }

      const result = await authStore.loginUser({ email: rawId, password });
      if (!result) {
        throw new HttpError(401, 'Invalid username/email or password.', 'INVALID_CREDENTIALS');
      }

      await storeManager.getStoreForUser(result.user);
      setSessionCookie(req, res, result.sessionToken);
      res.json({
        ok: true,
        user: result.user,
        token: result.sessionToken,
      });
    }),
  );

  router.post(
    '/auth/logout',
    asyncHandler(async (req, res) => {
      const token = extractSessionTokenFromRequest({
        cookie: req.headers.cookie,
        authorization: req.headers.authorization,
      });
      if (token) {
        await authStore.deleteSession(token);
      }
      clearSessionCookie(req, res);
      res.json({ ok: true });
    }),
  );

  router.post(
    '/auth/change-password',
    asyncHandler(async (req, res) => {
      const token = extractSessionTokenFromRequest({
        cookie: req.headers.cookie,
        authorization: req.headers.authorization,
      });
      const user = await authStore.getUserBySession(token);
      if (!user) {
        throw new HttpError(401, 'Authentication required.', 'AUTH_REQUIRED');
      }
      const currentPassword =
        typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
      const newPassword =
        typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
      if (!currentPassword || newPassword.length < 6) {
        throw new HttpError(
          400,
          'Current password and a new password of at least 6 characters are required.',
          'VALIDATION_ERROR',
        );
      }
      const ok = await authStore.changePassword(user.id, currentPassword, newPassword);
      if (!ok) {
        throw new HttpError(401, 'Current password is incorrect.', 'INVALID_CREDENTIALS');
      }
      res.json({ ok: true });
    }),
  );

  return router;
}
