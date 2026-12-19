import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Express } from 'express';
import { type CreateAppOptions, createApp } from '../../src/backend/app.js';
import type { JsonStore } from '../../src/backend/storage/json-store.js';
import type { MasterResume, UserProfile } from '../../src/shared/types.js';

export interface TestServerHandle {
  app: Express;
  server: http.Server;
  port: number;
  baseUrl: string;
  dataDir: string;
  store: JsonStore;
  close: () => Promise<void>;
}

export interface StartTestServerOptions extends Omit<CreateAppOptions, 'dataDir'> {
  seedFixtures?: boolean;
}

export async function startTestServer(
  options: StartTestServerOptions = {},
): Promise<TestServerHandle> {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jobsright-test-'));

  const app = await createApp({
    envFile: options.envFile ?? path.resolve('fixtures/test.env'),
    fixturesJobsDir: options.fixturesJobsDir ?? path.resolve('fixtures/jobs'),
    ...options,
    dataDir,
  });

  const store = app.locals.store as JsonStore;

  if (options.seedFixtures !== false) {
    const profileRaw = await fs.readFile(path.resolve('fixtures/profile.json'), 'utf8');
    const resumeRaw = await fs.readFile(path.resolve('fixtures/resume.json'), 'utf8');
    const fixtureProfile = JSON.parse(profileRaw) as UserProfile;
    const fixtureResume = JSON.parse(resumeRaw) as MasterResume;

    await store.update((draft) => {
      draft.profile = fixtureProfile;
      draft.masterResume = fixtureResume;
    });
  }

  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    app,
    server,
    port: addr.port,
    baseUrl,
    dataDir,
    store,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      store.close();
      await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
    },
  };
}
