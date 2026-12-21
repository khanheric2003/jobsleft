import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import dotenv from 'dotenv';
import { Pool } from 'pg';

dotenv.config();

const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
const DATABASE_URL = (process.env.DATABASE_URL || '').trim();

if (!DATABASE_URL) {
  console.error('[migrate:pg] DATABASE_URL is required.');
  process.exit(1);
}

function readSqliteWorkspace(dbPath) {
  if (!fs.existsSync(dbPath)) return null;
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const kvRows = db.prepare('SELECT key, value FROM kv_meta').all();
    if (kvRows.length === 0) return null;
    const kv = new Map();
    for (const r of kvRows) kv.set(r.key, JSON.parse(r.value));

    const baseResumes = db
      .prepare('SELECT data FROM base_resumes ORDER BY is_primary DESC, updated_at DESC')
      .all()
      .map((r) => JSON.parse(r.data));
    const jobs = db
      .prepare('SELECT data FROM jobs ORDER BY match_score DESC, discovered_at DESC')
      .all()
      .map((r) => JSON.parse(r.data));
    const tailoredResumes = {};
    for (const r of db.prepare('SELECT job_id, data FROM tailored_resumes').all()) {
      tailoredResumes[r.job_id] = JSON.parse(r.data);
    }
    const coverLetters = {};
    for (const r of db.prepare('SELECT job_id, data FROM cover_letters').all()) {
      coverLetters[r.job_id] = JSON.parse(r.data);
    }
    const applications = {};
    for (const r of db.prepare('SELECT job_id, data FROM applications').all()) {
      applications[r.job_id] = JSON.parse(r.data);
    }
    const agentQueue = db
      .prepare('SELECT data FROM agent_queue ORDER BY added_at ASC')
      .all()
      .map((r) => JSON.parse(r.data));

    return {
      profile: kv.get('profile') ?? {},
      masterResume: kv.get('masterResume') ?? {},
      baseResumes,
      jobs,
      tailoredResumes,
      coverLetters,
      applications,
      agentQueue,
      settings: kv.get('settings') ?? {},
      extensionSync: kv.get('extensionSync') ?? {},
    };
  } finally {
    db.close();
  }
}

async function upsertWorkspace(pool, userId, ws) {
  const client = await pool.connect();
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
        userId,
        JSON.stringify(ws.profile),
        JSON.stringify(ws.masterResume),
        JSON.stringify(ws.baseResumes),
        JSON.stringify(ws.tailoredResumes),
        JSON.stringify(ws.coverLetters),
        JSON.stringify(ws.applications),
        JSON.stringify(ws.agentQueue),
        JSON.stringify(ws.settings),
        JSON.stringify(ws.extensionSync),
      ],
    );

    await client.query('DELETE FROM jobs WHERE user_id = $1', [userId]);
    for (const job of ws.jobs) {
      await client.query(
        `INSERT INTO jobs (user_id, id, source, company, title, url, match_score, discovered_at, data)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
         ON CONFLICT (user_id, id) DO UPDATE SET data = EXCLUDED.data`,
        [
          userId,
          job.id,
          job.source || 'manual',
          job.company || '',
          job.title || '',
          job.url || '',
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

async function main() {
  const pool = new Pool({ connectionString: DATABASE_URL });
  try {
    // Ensure tables exist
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
    `);

    // 1. Migrate auth.db (users + sessions)
    const authDbPath = path.join(DATA_DIR, 'auth.db');
    if (fs.existsSync(authDbPath)) {
      const authDb = new DatabaseSync(authDbPath, { readOnly: true });
      try {
        const users = authDb.prepare('SELECT * FROM users').all();
        for (const u of users) {
          await pool.query(
            `INSERT INTO users (id, email, display_name, password_hash, role, created_at)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (id) DO NOTHING`,
            [u.id, u.email, u.display_name, u.password_hash, u.role, u.created_at],
          );
        }
        const sessions = authDb.prepare('SELECT * FROM sessions').all();
        for (const s of sessions) {
          await pool.query(
            `INSERT INTO sessions (token, user_id, expires_at, created_at)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (token) DO NOTHING`,
            [s.token, s.user_id, s.expires_at, s.created_at],
          );
        }
        console.log(`[migrate:pg] Migrated ${users.length} users and ${sessions.length} sessions from auth.db`);
      } finally {
        authDb.close();
      }
    }

    // 2. Migrate owner store.db
    const ownerWs = readSqliteWorkspace(path.join(DATA_DIR, 'store.db'));
    if (ownerWs) {
      await upsertWorkspace(pool, 'owner', ownerWs);
      console.log(`[migrate:pg] Migrated owner workspace (${ownerWs.jobs.length} jobs, ${ownerWs.baseResumes.length} resumes)`);
    }

    // 3. Migrate member stores (data/users/<userId>/store.db)
    const usersDir = path.join(DATA_DIR, 'users');
    if (fs.existsSync(usersDir)) {
      for (const entry of fs.readdirSync(usersDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const memberWs = readSqliteWorkspace(path.join(usersDir, entry.name, 'store.db'));
        if (memberWs) {
          await upsertWorkspace(pool, entry.name, memberWs);
          console.log(`[migrate:pg] Migrated member ${entry.name} (${memberWs.jobs.length} jobs)`);
        }
      }
    }

    console.log('[migrate:pg] Migration completed successfully!');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[migrate:pg] Migration failed:', err);
  process.exit(1);
});
