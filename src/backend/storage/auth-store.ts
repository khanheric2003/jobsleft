import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AuthUser, StoreData } from '../../shared/types.js';
import { JsonStore } from './json-store.js';

export const SESSION_COOKIE_NAME = 'jobsleft_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface IWorkspaceStore {
  init(): Promise<StoreData>;
  read(): Promise<StoreData>;
  update<T>(mutator: (draft: StoreData) => T | Promise<T>): Promise<T>;
  close(): void;
}

export interface IAuthStore {
  close(): void | Promise<void>;
  countUsers(): number | Promise<number>;
  hasUsers(): boolean | Promise<boolean>;
  registerUser(params: {
    email: string;
    password: string;
    displayName?: string;
  }):
    | { user: AuthUser; sessionToken: string }
    | Promise<{ user: AuthUser; sessionToken: string }>;
  loginUser(params: {
    email: string;
    password: string;
  }):
    | { user: AuthUser; sessionToken: string }
    | null
    | Promise<{ user: AuthUser; sessionToken: string } | null>;
  getUserBySession(token: string | null | undefined): AuthUser | null | Promise<AuthUser | null>;
  deleteSession(token: string | null | undefined): void | Promise<void>;
  cleanupExpiredSessions(): void | number | Promise<void | number>;
  changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): boolean | Promise<boolean>;
}

export interface IStoreManager {
  getStoreForUser(user: AuthUser): Promise<IWorkspaceStore>;
  runWithStore<T>(store: IWorkspaceStore, fn: () => T): T;
  getActiveStore(): IWorkspaceStore;
  closeAll(): void | Promise<void>;
  createScopedStoreProxy(): IWorkspaceStore;
}

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  role: string;
  created_at: string;
}

interface SessionJoinRow {
  token: string;
  expires_at: string;
  id: string;
  email: string;
  display_name: string;
  role: string;
  created_at: string;
}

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

export class AuthStore implements IAuthStore {
  public readonly filePath: string;
  private db: DatabaseSync | null = null;

  constructor(dataDir: string) {
    this.filePath = path.join(path.resolve(dataDir), 'auth.db');
  }

  private open(): DatabaseSync {
    if (this.db) return this.db;
    fsSync.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const db = new DatabaseSync(this.filePath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'member',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
    `);
    this.db = db;
    return db;
  }

  close(): void {
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // Ignore
      }
      this.db = null;
    }
  }

  countUsers(): number {
    const db = this.open();
    const row = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
    return Number(row?.cnt ?? 0);
  }

  hasUsers(): boolean {
    return this.countUsers() > 0;
  }

  listUsersWithActiveSession(): Array<AuthUser & { hasActiveSession: boolean }> {
    const db = this.open();
    const nowIso = new Date().toISOString();
    const rows = db
      .prepare(
        `SELECT u.id, u.email, u.display_name, u.role, u.created_at,
                EXISTS (
                  SELECT 1 FROM sessions s
                  WHERE s.user_id = u.id AND s.expires_at > ?
                ) AS has_active_session
         FROM users u
         ORDER BY u.created_at DESC`,
      )
      .all(nowIso) as Array<{
      id: string;
      email: string;
      display_name: string;
      role: string;
      created_at: string;
      has_active_session: number;
    }>;

    return rows.map((row) => ({
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      role: row.role === 'owner' ? 'owner' : 'member',
      createdAt: row.created_at,
      hasActiveSession: Boolean(row.has_active_session),
    }));
  }

  registerUser(params: {
    email: string;
    password: string;
    displayName?: string;
  }): { user: AuthUser; sessionToken: string } {
    const db = this.open();
    const normEmail = params.email.trim().toLowerCase();
    const name =
      params.displayName?.trim() || normEmail.split('@')[0] || 'JobsLeft User';

    const existing = db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get(normEmail) as { id: string } | undefined;
    if (existing) {
      throw new Error('EMAIL_EXISTS');
    }

    const isFirst = this.countUsers() === 0;
    const role: 'owner' | 'member' = isFirst ? 'owner' : 'member';
    const id = `usr_${crypto.randomBytes(8).toString('hex')}`;
    const now = new Date().toISOString();
    const passwordHash = hashPassword(params.password);

    db.prepare(
      'INSERT INTO users (id, email, display_name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(id, normEmail, name, passwordHash, role, now);

    const sessionToken = this.createSession(id);
    return {
      user: { id, email: normEmail, displayName: name, role, createdAt: now },
      sessionToken,
    };
  }

  loginUser(params: {
    email: string;
    password: string;
  }): { user: AuthUser; sessionToken: string } | null {
    const db = this.open();
    const normEmail = params.email.trim().toLowerCase();
    const row = db
      .prepare('SELECT id, email, display_name, password_hash, role, created_at FROM users WHERE email = ?')
      .get(normEmail) as UserRow | undefined;

    if (!row || !verifyPassword(params.password, row.password_hash)) {
      return null;
    }

    const sessionToken = this.createSession(row.id);
    this.cleanupExpiredSessions();
    return {
      user: {
        id: row.id,
        email: row.email,
        displayName: row.display_name,
        role: row.role === 'owner' ? 'owner' : 'member',
        createdAt: row.created_at,
      },
      sessionToken,
    };
  }

  createSession(userId: string): string {
    const db = this.open();
    const token = crypto.randomBytes(32).toString('hex');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
    db.prepare(
      'INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
    ).run(token, userId, expiresAt, now.toISOString());
    return token;
  }

  getUserBySession(token?: string | null): AuthUser | null {
    if (!token || !token.trim()) return null;
    const db = this.open();
    const row = db
      .prepare(
        `SELECT s.token, s.expires_at, u.id, u.email, u.display_name, u.role, u.created_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token = ?`,
      )
      .get(token.trim()) as SessionJoinRow | undefined;

    if (!row) return null;
    if (Date.parse(row.expires_at) <= Date.now()) {
      this.deleteSession(token);
      return null;
    }

    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      role: row.role === 'owner' ? 'owner' : 'member',
      createdAt: row.created_at,
    };
  }

  deleteSession(token?: string | null): void {
    if (!token || !token.trim()) return;
    const db = this.open();
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token.trim());
  }

  cleanupExpiredSessions(): void {
    const db = this.open();
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());
  }

  changePassword(userId: string, currentPassword: string, newPassword: string): boolean {
    const db = this.open();
    const row = db
      .prepare('SELECT password_hash FROM users WHERE id = ?')
      .get(userId) as { password_hash: string } | undefined;
    if (!row || !verifyPassword(currentPassword, row.password_hash)) {
      return false;
    }
    const nextHash = hashPassword(newPassword);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(nextHash, userId);
    return true;
  }
}

export class UserStoreManager implements IStoreManager {
  private readonly dataDir: string;
  public readonly ownerStore: JsonStore;
  private readonly userStores = new Map<string, JsonStore>();
  private readonly maxOpenMemberStores = 40;
  private readonly als = new AsyncLocalStorage<JsonStore>();

  constructor(dataDir: string, ownerStore: JsonStore) {
    this.dataDir = path.resolve(dataDir);
    this.ownerStore = ownerStore;
  }

  async getStoreForUser(user: AuthUser): Promise<JsonStore> {
    if (user.role === 'owner') {
      return this.ownerStore;
    }
    const cached = this.userStores.get(user.id);
    if (cached) {
      // Refresh LRU position
      this.userStores.delete(user.id);
      this.userStores.set(user.id, cached);
      return cached;
    }

    // Evict least-recently-used member store if cap is reached
    while (this.userStores.size >= this.maxOpenMemberStores) {
      const oldestKey = this.userStores.keys().next().value;
      if (!oldestKey) break;
      const oldestStore = this.userStores.get(oldestKey);
      this.userStores.delete(oldestKey);
      oldestStore?.close();
    }

    const userDir = path.join(this.dataDir, 'users', user.id);
    const store = new JsonStore(userDir);
    await store.init();
    // Seed new member's blank profile & empty resume (strip Alex Jordan demo placeholders)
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

  runWithStore<T>(store: JsonStore, fn: () => T): T {
    return this.als.run(store, fn);
  }

  getActiveStore(): JsonStore {
    return this.als.getStore() ?? this.ownerStore;
  }

  closeAll(): void {
    this.ownerStore.close();
    for (const s of this.userStores.values()) {
      s.close();
    }
    this.userStores.clear();
  }

  /**
   * Returns a JsonStore-compatible proxy that transparently delegates every
   * read/update/write call to the active request's logged-in user store.
   */
  createScopedStoreProxy(): JsonStore {
    const manager = this;
    return new Proxy(this.ownerStore, {
      get(_target, prop, receiver) {
        const active = manager.getActiveStore();
        const value = Reflect.get(active, prop, active);
        if (typeof value === 'function') {
          return value.bind(active);
        }
        return value;
      },
    }) as JsonStore;
  }
}

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function extractSessionTokenFromRequest(headers: {
  cookie?: string;
  authorization?: string;
}): string | null {
  const authHeader = headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const tok = authHeader.slice(7).trim();
    if (tok) return tok;
  }
  const cookies = parseCookies(headers.cookie);
  return cookies[SESSION_COOKIE_NAME] ?? null;
}

export type ScopedStoreReader = {
  read: () => Promise<StoreData>;
};
