import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createDefaultStoreData } from '../../shared/constants.js';
import type {
  AgentQueueItem,
  ApplicationRecord,
  BaseResumeRecord,
  CoverLetterRecord,
  JobPosting,
  StoreData,
  TailoredResume,
} from '../../shared/types.js';

export class SqliteStore {
  public readonly dataDir: string;
  public readonly filePath: string;
  private db: DatabaseSync | null = null;
  private data: StoreData | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(dataDir: string, fileName = 'store.db') {
    this.dataDir = path.resolve(dataDir);
    const resolvedName = fileName === 'store.json' ? 'store.db' : fileName;
    this.filePath = path.join(this.dataDir, resolvedName);
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private normalizeData(parsed: Partial<StoreData>): StoreData {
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
        parsed.applications && typeof parsed.applications === 'object'
          ? parsed.applications
          : {},
      ...(Array.isArray(parsed.agentQueue) ? { agentQueue: parsed.agentQueue } : {}),
      settings:
        parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {},
      extensionSync: parsed.extensionSync
        ? { ...defaults.extensionSync, ...parsed.extensionSync }
        : defaults.extensionSync,
    };
  }

  private openDb(): DatabaseSync {
    if (this.db) return this.db;
    fsSync.mkdirSync(this.dataDir, { recursive: true });
    const db = new DatabaseSync(this.filePath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS kv_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS base_resumes (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        is_primary INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        data TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        company TEXT NOT NULL,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        match_score INTEGER NOT NULL DEFAULT 0,
        discovered_at TEXT NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_jobs_source_score ON jobs (source, match_score DESC);
      CREATE INDEX IF NOT EXISTS idx_jobs_url ON jobs (url);

      CREATE TABLE IF NOT EXISTS tailored_resumes (
        job_id TEXT PRIMARY KEY,
        id TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL,
        data TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cover_letters (
        job_id TEXT PRIMARY KEY,
        updated_at TEXT NOT NULL,
        data TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS applications (
        job_id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_applications_status ON applications (status);

      CREATE TABLE IF NOT EXISTS agent_queue (
        job_id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        added_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data TEXT NOT NULL
      );
    `);
    this.db = db;
    return db;
  }

  private writeAllToDb(data: StoreData): void {
    const db = this.openDb();
    const now = new Date().toISOString();

    db.exec('BEGIN IMMEDIATE');
    try {
      // 1. Metadata KV entries
      const upsertKv = db.prepare(
        'INSERT INTO kv_meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
      );
      upsertKv.run('profile', JSON.stringify(data.profile), now);
      upsertKv.run('masterResume', JSON.stringify(data.masterResume), now);
      upsertKv.run('settings', JSON.stringify(data.settings ?? {}), now);
      upsertKv.run('extensionSync', JSON.stringify(data.extensionSync), now);

      // 2. Base resumes
      db.exec('DELETE FROM base_resumes');
      const insertBase = db.prepare(
        'INSERT INTO base_resumes (id, name, is_primary, updated_at, data) VALUES (?, ?, ?, ?, ?)',
      );
      for (const br of data.baseResumes ?? []) {
        insertBase.run(
          br.id,
          br.name || 'Resume',
          br.isPrimary ? 1 : 0,
          br.updatedAt || now,
          JSON.stringify(br),
        );
      }

      // 3. Jobs
      db.exec('DELETE FROM jobs');
      const insertJob = db.prepare(
        'INSERT INTO jobs (id, source, company, title, url, match_score, discovered_at, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      );
      for (const job of data.jobs ?? []) {
        insertJob.run(
          job.id,
          job.source || 'manual',
          job.company || '',
          job.title || '',
          job.url || '',
          job.match?.score ?? 0,
          job.discoveredAt || now,
          JSON.stringify(job),
        );
      }

      // 4. Tailored resumes
      db.exec('DELETE FROM tailored_resumes');
      const insertTr = db.prepare(
        'INSERT INTO tailored_resumes (job_id, id, version, updated_at, data) VALUES (?, ?, ?, ?, ?)',
      );
      for (const [jobId, tr] of Object.entries(data.tailoredResumes ?? {})) {
        insertTr.run(jobId, tr.id, tr.version ?? 1, tr.updatedAt || now, JSON.stringify(tr));
      }

      // 5. Cover letters
      db.exec('DELETE FROM cover_letters');
      const insertCl = db.prepare(
        'INSERT INTO cover_letters (job_id, updated_at, data) VALUES (?, ?, ?)',
      );
      for (const [jobId, cl] of Object.entries(data.coverLetters ?? {})) {
        insertCl.run(jobId, cl.updatedAt || now, JSON.stringify(cl));
      }

      // 6. Applications
      db.exec('DELETE FROM applications');
      const insertApp = db.prepare(
        'INSERT INTO applications (job_id, status, updated_at, data) VALUES (?, ?, ?, ?)',
      );
      for (const [jobId, app] of Object.entries(data.applications ?? {})) {
        insertApp.run(jobId, app.status || 'Saved', app.updatedAt || now, JSON.stringify(app));
      }

      // 7. Agent queue
      db.exec('DELETE FROM agent_queue');
      const insertAq = db.prepare(
        'INSERT INTO agent_queue (job_id, status, added_at, updated_at, data) VALUES (?, ?, ?, ?, ?)',
      );
      for (const item of data.agentQueue ?? []) {
        insertAq.run(
          item.jobId,
          item.status || 'queued',
          item.addedAt || now,
          item.updatedAt || now,
          JSON.stringify(item),
        );
      }

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  private readAllFromDb(): StoreData | null {
    const db = this.openDb();
    const kvRows = db.prepare('SELECT key, value FROM kv_meta').all() as Array<{
      key: string;
      value: string;
    }>;
    if (kvRows.length === 0) {
      return null;
    }

    const kvMap = new Map<string, unknown>();
    for (const row of kvRows) {
      kvMap.set(row.key, JSON.parse(row.value));
    }

    const baseRows = db
      .prepare('SELECT data FROM base_resumes ORDER BY is_primary DESC, updated_at DESC')
      .all() as Array<{ data: string }>;
    const jobRows = db
      .prepare('SELECT data FROM jobs ORDER BY match_score DESC, discovered_at DESC')
      .all() as Array<{ data: string }>;
    const trRows = db.prepare('SELECT job_id, data FROM tailored_resumes').all() as Array<{
      job_id: string;
      data: string;
    }>;
    const clRows = db.prepare('SELECT job_id, data FROM cover_letters').all() as Array<{
      job_id: string;
      data: string;
    }>;
    const appRows = db.prepare('SELECT job_id, data FROM applications').all() as Array<{
      job_id: string;
      data: string;
    }>;
    const aqRows = db
      .prepare('SELECT data FROM agent_queue ORDER BY added_at ASC')
      .all() as Array<{ data: string }>;

    const tailoredResumes: Record<string, TailoredResume> = {};
    for (const r of trRows) tailoredResumes[r.job_id] = JSON.parse(r.data) as TailoredResume;

    const coverLetters: Record<string, CoverLetterRecord> = {};
    for (const r of clRows) coverLetters[r.job_id] = JSON.parse(r.data) as CoverLetterRecord;

    const applications: Record<string, ApplicationRecord> = {};
    for (const r of appRows) applications[r.job_id] = JSON.parse(r.data) as ApplicationRecord;

    const parsed: Partial<StoreData> = {
      profile: kvMap.get('profile') as StoreData['profile'],
      masterResume: kvMap.get('masterResume') as StoreData['masterResume'],
      settings: (kvMap.get('settings') as StoreData['settings']) ?? {},
      extensionSync: kvMap.get('extensionSync') as StoreData['extensionSync'],
      baseResumes: baseRows.map((r) => JSON.parse(r.data) as BaseResumeRecord),
      jobs: jobRows.map((r) => JSON.parse(r.data) as JobPosting),
      tailoredResumes,
      coverLetters,
      applications,
      agentQueue: aqRows.map((r) => JSON.parse(r.data) as AgentQueueItem),
    };

    return this.normalizeData(parsed);
  }

  private async ensureLoaded(): Promise<StoreData> {
    if (this.data) {
      return this.data;
    }

    await fs.mkdir(this.dataDir, { recursive: true });
    const existing = this.readAllFromDb();
    if (existing) {
      this.data = existing;
      return this.data;
    }

    // One-time automatic migration from legacy store.json if present
    const legacyJsonPath = path.join(this.dataDir, 'store.json');
    try {
      const raw = await fs.readFile(legacyJsonPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoreData>;
      const migrated = this.normalizeData(parsed);
      this.writeAllToDb(migrated);
      this.data = migrated;
      return this.data;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'ENOENT') {
        // If legacy store.json is unreadable, fall back to fresh default store
      }
    }

    const initial = createDefaultStoreData();
    this.writeAllToDb(initial);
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
      this.writeAllToDb(draft);
      this.data = draft;
      return result;
    });
  }

  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }
}
