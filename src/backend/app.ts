import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express, {
  type ErrorRequestHandler,
  type Express,
  type RequestHandler,
  type Router,
} from 'express';
import { HttpError } from '../shared/constants.js';
import {
  type AppConfig,
  type CreateConfigOptions,
  createConfig,
} from './config.js';
import { createApplicationsRouter } from './routes/applications.js';
import { createAuthRouter } from './routes/auth.js';
import { createConfigRouter } from './routes/config.js';
import { createCoverLettersRouter } from './routes/cover-letters.js';
import { createDemoAtsRouter } from './routes/demo-ats.js';
import { createExtensionRouter } from './routes/extension.js';
import { createHealthRouter } from './routes/health.js';
import { createJobsRouter } from './routes/jobs.js';
import { createProfileRouter } from './routes/profile.js';
import { createStatusAdminRouter } from './routes/status-admin.js';
import {
  AuthStore,
  type IAuthStore,
  type IStoreManager,
  type IWorkspaceStore,
  UserStoreManager,
  extractSessionTokenFromRequest,
} from './storage/auth-store.js';
import { JsonStore } from './storage/json-store.js';
import { createPostgresStorage } from './storage/postgres-store.js';
import { SystemStatusStore } from './storage/system-status-store.js';

export interface CreateAppOptions extends CreateConfigOptions {
  config?: Partial<CreateConfigOptions>;
  frontendDistDir?: string;
}

export interface AppLocals {
  store: JsonStore;
  config: AppConfig;
}

function createExtensionAuthMiddleware(config: AppConfig): RequestHandler {
  return (req, res, next) => {
    const token = config.extensionApiToken;
    if (!token) {
      next();
      return;
    }
    const provided = req.header('x-extension-token');
    if (provided !== token) {
      res.status(401).json({
        ok: false,
        error: 'Invalid or missing extension API token',
        code: 'UNAUTHORIZED',
      });
      return;
    }
    next();
  };
}

export async function createApp(options: CreateAppOptions = {}): Promise<Express> {
  const mergedOptions: CreateConfigOptions = {
    ...options,
    ...(options.config ?? {}),
  };

  const config = createConfig(mergedOptions);
  let ownerStore: IWorkspaceStore;
  let authStore: IAuthStore;
  let storeManager: IStoreManager;
  let pgPool: import('pg').Pool | undefined;

  if (config.databaseUrl) {
    const pg = await createPostgresStorage(config.databaseUrl);
    pgPool = pg.pool;
    ownerStore = pg.ownerStore;
    authStore = pg.authStore;
    storeManager = pg.storeManager;
    console.log('[jobsleft-backend] storage=postgresql');
  } else {
    const sqliteOwner = new JsonStore(config.dataDir);
    ownerStore = sqliteOwner;
    authStore = new AuthStore(config.dataDir);
    storeManager = new UserStoreManager(config.dataDir, sqliteOwner);
  }

  const statusStore = new SystemStatusStore({
    pool: pgPool,
    dataDir: config.dataDir,
    authStore,
    storeManager,
  });

  const initialData = await ownerStore.init();
  const store = storeManager.createScopedStoreProxy() as unknown as JsonStore;

  // In production, strip Alex Jordan demo placeholder data from a brand-new Owner workspace
  if (
    process.env.NODE_ENV === 'production' &&
    Object.keys(config.autofillProfile).length === 0 &&
    (initialData.profile.email === 'alex.jordan@example.com' ||
      /alex jordan/i.test(initialData.masterResume.title || ''))
  ) {
    await ownerStore.update((draft) => {
      const now = new Date().toISOString();
      draft.profile = {
        ...draft.profile,
        firstName: '',
        middleName: '',
        lastName: '',
        fullName: '',
        email: '',
        phone: '',
        addressLine1: '',
        addressLine2: '',
        location: { city: '', state: '', country: '', postalCode: '' },
        linkedinUrl: '',
        githubUrl: '',
        portfolioUrl: '',
        currentTitle: '',
        currentCompany: '',
        yearsOfExperience: 0,
        skills: [],
        workExperience: [],
        education: [],
        additionalInfo: '',
        customAnswers: {},
        updatedAt: now,
      };
      draft.masterResume = {
        id: draft.masterResume.id || 'master_resume',
        title: 'Primary Resume',
        summary: '',
        skills: [],
        experience: [],
        projects: [],
        education: [],
        certifications: [],
        rawText: '',
        updatedAt: now,
      };
      draft.baseResumes = [];
    });
  }

  // Apply non-empty AUTOFILL_* fields from .env into the owner profile on startup
  if (Object.keys(config.autofillProfile).length > 0) {
    await ownerStore.update((draft) => {
      const envProf = config.autofillProfile;
      draft.profile = {
        ...draft.profile,
        ...envProf,
        location: envProf.location
          ? { ...draft.profile.location, ...envProf.location }
          : draft.profile.location,
        updatedAt: new Date().toISOString(),
      };
      if (envProf.firstName || envProf.lastName) {
        draft.profile.fullName = `${draft.profile.firstName} ${draft.profile.lastName}`.trim();
      }
      if (envProf.skills && envProf.skills.length > 0) {
        draft.masterResume.skills = [...envProf.skills];
      }
    });
  }

  // Keep config.ollama* strictly sourced from .env / options so updating .env always
  // updates the host default for all users (per-user overrides live in each user's store.settings).
  if (!mergedOptions.defaultSubmissionMode && initialData.settings.defaultSubmissionMode) {
    config.defaultSubmissionMode = initialData.settings.defaultSubmissionMode;
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.locals.store = ownerStore;
  app.locals.authStore = authStore;
  app.locals.storeManager = storeManager;
  app.locals.config = config;

  // Basic security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (origin.startsWith('chrome-extension://') || origin.startsWith('edge-extension://')) {
          return callback(null, true);
        }
        if (allowedOrigins.length === 0) {
          return callback(null, true);
        }
        if (allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(null, false);
      },
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '5mb' }));

  // Lightweight traffic analytics logger (captures Cloudflare CF-IPCountry, CF-Connecting-IP, and User-Agent)
  app.use((req, res, next) => {
    const reqPath = (req.path || '/').split('?')[0];
    const shouldSkip =
      req.method === 'OPTIONS' ||
      reqPath.startsWith('/assets/') ||
      reqPath === '/favicon.ico' ||
      reqPath === '/api/health' ||
      reqPath === '/api/config' ||
      reqPath.startsWith('/api/admin/') ||
      /\.(css|js|png|jpg|jpeg|svg|ico|woff2?|map)$/i.test(reqPath);

    if (!shouldSkip) {
      res.on('finish', () => {
        const cfCountry = req.headers['cf-ipcountry'];
        const cfIp = req.headers['cf-connecting-ip'];
        const xff = req.headers['x-forwarded-for'];
        const rawIp =
          (typeof cfIp === 'string' && cfIp.trim()) ||
          (typeof xff === 'string' && xff.split(',')[0]?.trim()) ||
          req.ip ||
          req.socket?.remoteAddress ||
          'Unknown';
        const cleanIp = rawIp.replace(/^::ffff:/, '');

        void statusStore
          .recordTrafficEvent({
            path: reqPath.slice(0, 120),
            method: req.method,
            statusCode: res.statusCode,
            countryCode: typeof cfCountry === 'string' ? cfCountry : '',
            clientIp: cleanIp,
            userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '',
          })
          .catch(() => {
            // Never let analytics logging interrupt requests
          });
      });
    }
    next();
  });

  // Auth routes (always public)
  app.use('/api', createAuthRouter(authStore, storeManager));

  // Per-user session & store scoping middleware
  app.use('/api', (req, res, next) => {
    void (async () => {
      const hasUsers = await authStore.hasUsers();
      res.locals.hasUsers = hasUsers;

      const publicPath =
        req.path === '/health' ||
        req.path === '/status' ||
        req.path.startsWith('/auth/') ||
        req.path === '/extension/heartbeat' ||
        req.path === '/extension/download';

      const token = extractSessionTokenFromRequest({
        cookie: req.headers.cookie,
        authorization: req.headers.authorization,
      });
      const user = await authStore.getUserBySession(token);
      res.locals.authUser = user;

      if (user) {
        statusStore.recordUserSeen(user.id);
        const userStore = await storeManager.getStoreForUser(user);
        storeManager.runWithStore(userStore, () => next());
        return;
      }

      // If at least one user account exists, require authentication for all non-public API routes
      if (hasUsers && !publicPath) {
        res.status(401).json({
          ok: false,
          error: 'Authentication required. Please sign in.',
          code: 'AUTH_REQUIRED',
        });
        return;
      }

      // Single-user / pre-registration mode uses ownerStore
      storeManager.runWithStore(ownerStore, () => next());
    })().catch(next);
  });

  // Extension auth middleware MUST precede both extensionRouter and resumesRouter
  app.use('/api/extension', createExtensionAuthMiddleware(config));

  app.use('/api', createHealthRouter(store, config));
  app.use('/api', createStatusAdminRouter(statusStore, config));
  app.use('/api', createConfigRouter(store, config));
  app.use('/api', createProfileRouter(store));
  app.use('/api', createJobsRouter(store, config));
  app.use('/api', createApplicationsRouter(store));
  app.use('/api', createCoverLettersRouter({ store, config }));
  app.use('/api/extension', createExtensionRouter(store, config));
  if (process.env.NODE_ENV !== 'production' || process.env.ALLOW_DEMO_ATS === 'true') {
    app.use('/', createDemoAtsRouter(store));
  }

  // Optional M2 resumes router integration hook
  const resumesModulePath = './routes/resumes.js';
  try {
    const mod = (await import(resumesModulePath)) as {
      default?: Router;
      resumesRouter?: Router;
      createResumesRouter?: (deps: { store: JsonStore; config: AppConfig }) => Router;
    };
    if (typeof mod.createResumesRouter === 'function') {
      app.use('/api', mod.createResumesRouter({ store, config }));
    } else if (mod.resumesRouter) {
      app.use('/api', mod.resumesRouter);
    } else if (mod.default) {
      app.use('/api', mod.default);
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== 'ERR_MODULE_NOT_FOUND') {
      throw err;
    }
  }

  // Ensure unmatched /api/* routes always return JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({
      ok: false,
      error: 'API route not found',
      code: 'NOT_FOUND',
    });
  });

  // Conditionally serve built frontend when dist/frontend/index.html exists
  const frontendDistDir = options.frontendDistDir
    ? path.resolve(options.frontendDistDir)
    : path.resolve(process.cwd(), 'dist/frontend');
  const indexHtmlPath = path.join(frontendDistDir, 'index.html');

  if (fs.existsSync(indexHtmlPath)) {
    app.use(express.static(frontendDistDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) {
        next();
        return;
      }
      res.sendFile(indexHtmlPath);
    });
  }

  // Terminal JSON error handler
  const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof HttpError) {
      res.status(err.statusCode).json({
        ok: false,
        error: err.message,
        code: err.code,
      });
      return;
    }

    const status =
      typeof (err as { status?: unknown })?.status === 'number'
        ? ((err as { status: number }).status)
        : typeof (err as { statusCode?: unknown })?.statusCode === 'number'
          ? ((err as { statusCode: number }).statusCode)
          : 500;

    const message = err instanceof Error ? err.message : 'Internal server error';
    const code =
      typeof (err as { code?: unknown })?.code === 'string'
        ? (err as { code: string }).code
        : status >= 500
          ? 'INTERNAL_ERROR'
          : 'BAD_REQUEST';

    res.status(status).json({
      ok: false,
      error: message,
      code,
    });
  };

  app.use(errorHandler);

  return app;
}
