import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import { Pool } from 'pg';
import { createDefaultStoreData } from '../../shared/constants.js';
import type {
  AgentQueueItem,
  ApplicationRecord,
  AuthUser,
  BaseResumeRecord,
  CoverLetterRecord,
  JobPosting,
  StoreData,
  TailoredResume,
} from '../../shared/types.js';
import type { IAuthStore, IStoreManager, IWorkspaceStore } from './auth-store.js';

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function normalizeStoreData(parsed: Partial<StoreData>): StoreData {
  const defaults = createDefaultStoreData();
  return {
    profile: parsed.profile ? { ...defaults.profile, ...parsed.profile } : defaults.profile,
    masterResume: parsed.masterResume
      ? { ...defaults.masterResume, ...parsed.masterResume }
      : defaults.masterResume,
    ...(Array.isArray(parsed.baseResumes) ? { baseResumes: parsed.baseResumes } : {}),
    jobs: Array.isArray(parsed.jobs) ? parsed.jobs : [],
    tailoredResumes:
      parsed.tailoredResumes && typeof parsed.tailoredResumes === 'object'
        ? parsed.tailoredResumes
        : {},
    ...(parsed.coverLetters && typeof parsed.coverLetters === 'object'
      ? { coverLetters: parsed.coverLetters }
      : {}),
    applications:
      parsed.applications && typeof parsed.applications === 'object' ? parsed.applications : {},
    ...(Array.isArray(parsed.agentQueue) ? { agentQueue: parsed.agentQueue } : {}),
    settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {},
    extensionSync: parsed.extensionSync
      ? { ...defaults.extensionSync, ...parsed.extensionSync }
      : defaults.extensionSync,
  };
}

export async function initPostgresSchema(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);

    CREATE TABLE IF NOT EXISTS user_workspaces (
      user_id TEXT PRIMARY KEY,
      profile JSONB NOT NULL,
      master_resume JSONB NOT NULL,
      base_resumes JSONB NOT NULL DEFAULT '[]'::jsonb,
      tailored_resumes JSONB NOT NULL DEFAULT '{}'::jsonb,
      cover_letters JSONB NOT NULL DEFAULT '{}'::jsonb,
      applications JSONB NOT NULL DEFAULT '{}'::jsonb,
      agent_queue JSONB NOT NULL DEFAULT '[]'::jsonb,
      settings JSONB NOT NULL DEFAULT '{}'::jsonb,
      extension_sync JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS jobs (
      user_id TEXT NOT NULL,
      id TEXT NOT NULL,
      source TEXT NOT NULL,
      company TEXT NOT NULL,
      title TEXT NOT NULL,
      url TEXT NOT NULL,
      match_score INTEGER NOT NULL DEFAULT 0,
      discovered_at TEXT NOT NULL,
      data JSONB NOT NULL,
      PRIMARY KEY (user_id, id)
    );
    CREATE INDEX IF NOT EXISTS idx_jobs_user_source_score ON jobs (user_id, source, match_score DESC);
    CREATE INDEX IF NOT EXISTS idx_jobs_url ON jobs (url);

    CREATE TABLE IF NOT EXISTS shared_jobs (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      company TEXT NOT NULL,
      title TEXT NOT NULL,
      url TEXT NOT NULL UNIQUE,
      data JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS system_meta (
      key TEXT PRIMARY KEY,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS traffic_logs (
      id BIGSERIAL PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      path TEXT NOT NULL,
      method TEXT NOT NULL,
      status_code INTEGER NOT NULL DEFAULT 200,
      country TEXT NOT NULL DEFAULT 'Unknown',
      client_ip TEXT NOT NULL DEFAULT 'Unknown',
      browser TEXT NOT NULL DEFAULT 'Unknown',
      os TEXT NOT NULL DEFAULT 'Unknown',
      device_type TEXT NOT NULL DEFAULT 'Desktop'
    );
    CREATE INDEX IF NOT EXISTS idx_traffic_logs_created_at ON traffic_logs (created_at DESC);

    CREATE TABLE IF NOT EXISTS user_feedback (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      user_email TEXT NOT NULL DEFAULT '',
      user_name TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'general',
      status TEXT NOT NULL DEFAULT 'request',
      title TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL,
      image_data_url TEXT NOT NULL DEFAULT '',
      page TEXT NOT NULL DEFAULT '/',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE user_feedback ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'request';
    ALTER TABLE user_feedback ADD COLUMN IF NOT EXISTS title TEXT NOT NULL DEFAULT '';
    ALTER TABLE user_feedback ADD COLUMN IF NOT EXISTS image_data_url TEXT NOT NULL DEFAULT '';
    CREATE INDEX IF NOT EXISTS idx_user_feedback_created_at ON user_feedback (created_at DESC);
  `);
}

export class PostgresAuthStore implements IAuthStore {
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async close(): Promise<void> {
    // Pool lifecycle is managed by PostgresStoreManager
  }

  async countUsers(): Promise<number> {
    const res = await this.pool.query<{ cnt: string }>('SELECT COUNT(*) AS cnt FROM users');
    return Number(res.rows[0]?.cnt ?? 0);
  }

  async hasUsers(): Promise<boolean> {
    return (await this.countUsers()) > 0;
  }

  async registerUser(params: {
    email: string;
    password: string;
    displayName?: string;
  }): Promise<{ user: AuthUser; sessionToken: string }> {
    const normEmail = params.email.trim().toLowerCase();
    const name = params.displayName?.trim() || normEmail.split('@')[0] || 'JobsLeft User';

    const existing = await this.pool.query<{ id: string }>(
      'SELECT id FROM users WHERE email = $1',
      [normEmail],
    );
    if (existing.rows.length > 0) {
      throw new Error('EMAIL_EXISTS');
    }

    const isFirst = (await this.countUsers()) === 0;
    const role: 'owner' | 'member' = isFirst ? 'owner' : 'member';
    const id = `usr_${crypto.randomBytes(8).toString('hex')}`;
    const now = new Date().toISOString();
    const passwordHash = hashPassword(params.password);

    await this.pool.query(
      'INSERT INTO users (id, email, display_name, password_hash, role, created_at) VALUES ($1, $2, $3, $4, $5, $6)',
      [id, normEmail, name, passwordHash, role, now],
    );

    const sessionToken = await this.createSession(id);
    return {
      user: { id, email: normEmail, displayName: name, role, createdAt: now },
      sessionToken,
    };
  }

  async loginUser(params: {
    email: string;
    password: string;
  }): Promise<{ user: AuthUser; sessionToken: string } | null> {
    const normEmail = params.email.trim().toLowerCase();
    const res = await this.pool.query<{
      id: string;
      email: string;
      display_name: string;
      password_hash: string;
      role: string;
      created_at: Date | string;
    }>(
      'SELECT id, email, display_name, password_hash, role, created_at FROM users WHERE email = $1',
      [normEmail],
    );
    const row = res.rows[0];
    if (!row || !verifyPassword(params.password, row.password_hash)) {
      return null;
    }

    const sessionToken = await this.createSession(row.id);
    await this.cleanupExpiredSessions();
    return {
      user: {
        id: row.id,
        email: row.email,
        displayName: row.display_name,
        role: row.role === 'owner' ? 'owner' : 'member',
        createdAt:
          row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      },
      sessionToken,
    };
  }

  async createSession(userId: string): Promise<string> {
    const token = crypto.randomBytes(32).toString('hex');
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    await this.pool.query(
      'INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES ($1, $2, $3, $4)',
      [token, userId, expiresAt, now],
    );
    return token;
  }

  async getUserBySession(token: string | null | undefined): Promise<AuthUser | null> {
    if (!token) return null;
    const res = await this.pool.query<{
      token: string;
      expires_at: Date | string;
      id: string;
      email: string;
      display_name: string;
      role: string;
      created_at: Date | string;
    }>(
      `SELECT s.token, s.expires_at, u.id, u.email, u.display_name, u.role, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = $1`,
      [token],
    );
    const row = res.rows[0];
    if (!row) return null;
    const expMs =
      row.expires_at instanceof Date ? row.expires_at.getTime() : Date.parse(String(row.expires_at));
    if (Number.isFinite(expMs) && expMs < Date.now()) {
      await this.pool.query('DELETE FROM sessions WHERE token = $1', [token]);
      return null;
    }
    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      role: row.role === 'owner' ? 'owner' : 'member',
      createdAt:
        row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    };
  }

  async deleteSession(token: string | null | undefined): Promise<void> {
    if (!token) return;
    await this.pool.query('DELETE FROM sessions WHERE token = $1', [token]);
  }

  async cleanupExpiredSessions(): Promise<number> {
    const res = await this.pool.query('DELETE FROM sessions WHERE expires_at < NOW()');
    return res.rowCount ?? 0;
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<boolean> {
    const res = await this.pool.query<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE id = $1',
      [userId],
    );
    const row = res.rows[0];
    if (!row || !verifyPassword(currentPassword, row.password_hash)) {
      return false;
    }
    const nextHash = hashPassword(newPassword);
    await this.pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [nextHash, userId]);
    return true;
  }
}

export class PostgresWorkspaceStore implements IWorkspaceStore {
  public readonly userId: string;
  private readonly pool: Pool;
  private data: StoreData | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(pool: Pool, userId: string) {
    this.pool = pool;
    this.userId = userId;
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async readFromDb(): Promise<StoreData | null> {
    const wsRes = await this.pool.query<{
      profile: StoreData['profile'];
      master_resume: StoreData['masterResume'];
      base_resumes: BaseResumeRecord[];
      tailored_resumes: Record<string, TailoredResume>;
      cover_letters: Record<string, CoverLetterRecord>;
      applications: Record<string, ApplicationRecord>;
      agent_queue: AgentQueueItem[];
      settings: StoreData['settings'];
      extension_sync: StoreData['extensionSync'];
    }>(
      `SELECT profile, master_resume, base_resumes, tailored_resumes, cover_letters,
              applications, agent_queue, settings, extension_sync
       FROM user_workspaces
       WHERE user_id = $1`,
      [this.userId],
    );
    const row = wsRes.rows[0];
    if (!row) return null;

    const jobRes = await this.pool.query<{ data: JobPosting }>(
      `SELECT data FROM jobs
       WHERE user_id = $1
       ORDER BY match_score DESC, discovered_at DESC`,
      [this.userId],
    );

    return normalizeStoreData({
      profile: row.profile,
      masterResume: row.master_resume,
      baseResumes: row.base_resumes,
      jobs: jobRes.rows.map((r) => r.data),
      tailoredResumes: row.tailored_resumes,
      coverLetters: row.cover_letters,
      applications: row.applications,
      agentQueue: row.agent_queue,
      settings: row.settings,
      extensionSync: row.extension_sync,
    });
  }

  private async writeToDb(next: StoreData): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO user_workspaces (
          user_id, profile, master_resume, base_resumes, tailored_resumes,
          cover_letters, applications, agent_queue, settings, extension_sync, updated_at
        ) VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb, $8::jsonb, $9::jsonb, $10::jsonb, NOW())
        ON CONFLICT (user_id) DO UPDATE SET
          profile = EXCLUDED.profile,
          master_resume = EXCLUDED.master_resume,
          base_resumes = EXCLUDED.base_resumes,
          tailored_resumes = EXCLUDED.tailored_resumes,
          cover_letters = EXCLUDED.cover_letters,
          applications = EXCLUDED.applications,
          agent_queue = EXCLUDED.agent_queue,
          settings = EXCLUDED.settings,
          extension_sync = EXCLUDED.extension_sync,
          updated_at = NOW()`,
        [
          this.userId,
          JSON.stringify(next.profile),
          JSON.stringify(next.masterResume),
          JSON.stringify(next.baseResumes ?? []),
          JSON.stringify(next.tailoredResumes ?? {}),
          JSON.stringify(next.coverLetters ?? {}),
          JSON.stringify(next.applications ?? {}),
          JSON.stringify(next.agentQueue ?? []),
          JSON.stringify(next.settings ?? {}),
          JSON.stringify(next.extensionSync ?? {}),
        ],
      );

      await client.query('DELETE FROM jobs WHERE user_id = $1', [this.userId]);
      for (const job of next.jobs) {
        await client.query(
          `INSERT INTO jobs (user_id, id, source, company, title, url, match_score, discovered_at, data)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
          [
            this.userId,
            job.id,
            job.source,
            job.company,
            job.title,
            job.url,
            job.match?.score ?? 0,
            job.discoveredAt || new Date().toISOString(),
            JSON.stringify(job),
          ],
        );
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  private async ensureLoaded(): Promise<StoreData> {
    if (this.data) return this.data;
    const existing = await this.readFromDb();
    if (existing) {
      this.data = existing;
      return this.data;
    }
    const initial = createDefaultStoreData();
    await this.writeToDb(initial);
    this.data = initial;
    return this.data;
  }

  async init(): Promise<StoreData> {
    return this.enqueue(async () => {
      const data = await this.ensureLoaded();
      return structuredClone(data);
    });
  }

  async read(): Promise<StoreData> {
    return this.enqueue(async () => {
      const data = await this.ensureLoaded();
      return structuredClone(data);
    });
  }

  async update<T>(mutator: (draft: StoreData) => T | Promise<T>): Promise<T> {
    return this.enqueue(async () => {
      const current = await this.ensureLoaded();
      const draft = structuredClone(current);
      const result = await mutator(draft);
      await this.writeToDb(draft);
      this.data = draft;
      return result;
    });
  }

  close(): void {
    this.data = null;
  }
}

export class PostgresStoreManager implements IStoreManager {
  public readonly pool: Pool;
  private readonly ownerStore: PostgresWorkspaceStore;
  private readonly userStores = new Map<string, PostgresWorkspaceStore>();
  private readonly als = new AsyncLocalStorage<IWorkspaceStore>();
  private readonly maxOpenMemberStores = 100;

  constructor(pool: Pool, ownerStore: PostgresWorkspaceStore) {
    this.pool = pool;
    this.ownerStore = ownerStore;
  }

  async getStoreForUser(user: AuthUser): Promise<IWorkspaceStore> {
    if (user.role === 'owner') {
      return this.ownerStore;
    }

    const cached = this.userStores.get(user.id);
    if (cached) {
      this.userStores.delete(user.id);
      this.userStores.set(user.id, cached);
      return cached;
    }

    while (this.userStores.size >= this.maxOpenMemberStores) {
      const oldestKey = this.userStores.keys().next().value;
      if (!oldestKey) break;
      const oldestStore = this.userStores.get(oldestKey);
      this.userStores.delete(oldestKey);
      oldestStore?.close();
    }

    const store = new PostgresWorkspaceStore(this.pool, user.id);
    await store.init();
    await store.update((draft) => {
      const isDefaultSeed =
        !draft.profile.email ||
        draft.profile.email === 'alex.jordan@example.com' ||
        draft.profile.fullName === 'Alex Jordan' ||
        draft.profile.fullName === 'Alex Rivera';
      if (isDefaultSeed) {
        const now = new Date().toISOString();
        const parts = user.displayName.trim().split(/\s+/);
        draft.profile = {
          ...draft.profile,
          firstName: parts[0] || user.displayName,
          middleName: '',
          lastName: parts.slice(1).join(' '),
          fullName: user.displayName,
          email: user.email,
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
          title: `${user.displayName} — Resume`,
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
      }
    });

    this.userStores.set(user.id, store);
    return store;
  }

  runWithStore<T>(store: IWorkspaceStore, fn: () => T): T {
    return this.als.run(store, fn);
  }

  getActiveStore(): IWorkspaceStore {
    return this.als.getStore() ?? this.ownerStore;
  }

  async closeAll(): Promise<void> {
    this.ownerStore.close();
    for (const s of this.userStores.values()) {
      s.close();
    }
    this.userStores.clear();
    await this.pool.end();
  }

  createScopedStoreProxy(): IWorkspaceStore {
    const manager = this;
    return new Proxy(this.ownerStore, {
      get(_target, prop) {
        const active = manager.getActiveStore();
        const value = Reflect.get(active, prop, active);
        if (typeof value === 'function') {
          return value.bind(active);
        }
        return value;
      },
    }) as IWorkspaceStore;
  }
}

export async function createPostgresStorage(databaseUrl: string): Promise<{
  pool: Pool;
  authStore: PostgresAuthStore;
  ownerStore: PostgresWorkspaceStore;
  storeManager: PostgresStoreManager;
}> {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });
  await initPostgresSchema(pool);
  const authStore = new PostgresAuthStore(pool);
  const ownerStore = new PostgresWorkspaceStore(pool, 'owner');
  const storeManager = new PostgresStoreManager(pool, ownerStore);
  return { pool, authStore, ownerStore, storeManager };
}
