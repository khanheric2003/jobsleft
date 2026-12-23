import fs from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveSiteFromInput } from '../../src/backend/config.js';
import type {
  ApplicationRecord,
  JobPosting,
  MasterResume,
  TailoredResume,
} from '../../src/shared/types.js';
import { type MockOllamaServer, startMockOllama } from '../helpers/mock-ollama.js';
import { type TestServerHandle, startTestServer } from '../helpers/test-server.js';

describe('backend integration suite', () => {
  const extensionApiToken = 'test-extension-token';
  let mockOllama: MockOllamaServer;
  let server: TestServerHandle;

  beforeEach(async () => {
    mockOllama = await startMockOllama('llama3.2');
    server = await startTestServer({
      envFile: path.resolve('fixtures/test.env'),
      ollamaBaseUrl: mockOllama.baseUrl,
      ollamaModel: 'llama3.2',
      ollamaTimeoutMs: 3000,
      extensionApiToken,
    });
  });

  afterEach(async () => {
    await server.close();
    await mockOllama.close();
  });

  it('loads .env credentials without leaking passwords on /api/config and reports health', async () => {
    const healthRes = await fetch(`${server.baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as {
      ok: boolean;
      status: string;
      ollama: { reachable: boolean; baseUrl: string; model: string };
    };
    expect(health.ok).toBe(true);
    expect(health.status).toBe('healthy');
    expect(health.ollama.reachable).toBe(true);

    const cfgRes = await fetch(`${server.baseUrl}/api/config`);
    expect(cfgRes.status).toBe(200);
    const cfgRaw = await cfgRes.text();
    const cfg = JSON.parse(cfgRaw) as {
      ok: boolean;
      defaultSubmissionMode: string;
      configuredSites: Record<string, boolean>;
      ollamaStatus: { reachable: boolean };
    };

    expect(cfg.ok).toBe(true);
    expect(cfg.defaultSubmissionMode).toBe('review');
    expect(cfg.configuredSites).toEqual({
      linkedin: true,
      indeed: true,
      glassdoor: true,
      jobright: true,
      portal: true,
    });
    expect(cfg.ollamaStatus.reachable).toBe(true);
    // Passwords must never appear in /api/config
    expect(cfgRaw).not.toContain('demo_password_123');
    expect(cfgRaw).not.toContain('demo_linkedin_pass');
    expect(cfgRaw).not.toContain('demo_indeed_pass');
  });

  it('discovers multi-site jobs, deduplicates, accepts manual jobs, ranks by match, and recomputes on master resume update', async () => {
    const discoverRes = await fetch(`${server.baseUrl}/api/jobs/discover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(discoverRes.status).toBe(200);
    const discovered = (await discoverRes.json()) as {
      ok: boolean;
      ingestedCount: number;
      totalJobs: number;
      jobs: JobPosting[];
    };

    expect(discovered.ok).toBe(true);
    expect(discovered.ingestedCount).toBe(8);
    expect(discovered.totalJobs).toBe(8);

    // Scores sorted descending
    for (let i = 1; i < discovered.jobs.length; i += 1) {
      expect(discovered.jobs[i - 1].match.score).toBeGreaterThanOrEqual(
        discovered.jobs[i].match.score,
      );
    }

    // Re-running discovery deduplicates cleanly
    const dedupeRes = await fetch(`${server.baseUrl}/api/jobs/discover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const deduped = (await dedupeRes.json()) as { ingestedCount: number; totalJobs: number };
    expect(deduped.ingestedCount).toBe(0);
    expect(deduped.totalJobs).toBe(8);

    // Manual job validation 400 when missing url and description
    const badManual = await fetch(`${server.baseUrl}/api/jobs/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'No URL or Description' }),
    });
    expect(badManual.status).toBe(400);

    // Manual job submission from fixture
    const manualPayload = JSON.parse(
      await fs.readFile(path.resolve('fixtures/jobs/manual-job.json'), 'utf8'),
    ) as Record<string, unknown>;
    const manualRes = await fetch(`${server.baseUrl}/api/jobs/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(manualPayload),
    });
    expect(manualRes.status).toBe(201);
    const manualData = (await manualRes.json()) as { ok: boolean; job: JobPosting };
    expect(manualData.job.source).toBe('manual');
    expect(manualData.job.match.missingSkills).toContain('kubernetes');
    const scoreBefore = manualData.job.match.score;

    // Master resume update recomputes job match scores
    const masterRes = await fetch(`${server.baseUrl}/api/resume/master`);
    const masterData = (await masterRes.json()) as { resume: { skills: string[] } };

    const updateMasterRes = await fetch(`${server.baseUrl}/api/resume/master`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        skills: [...masterData.resume.skills, 'Kubernetes', 'GraphQL'],
      }),
    });
    expect(updateMasterRes.status).toBe(200);

    const jobDetailRes = await fetch(`${server.baseUrl}/api/jobs/${manualData.job.id}`);
    const jobDetail = (await jobDetailRes.json()) as { job: JobPosting };
    expect(jobDetail.job.match.matchedSkills).toContain('kubernetes');
    expect(jobDetail.job.match.score).toBeGreaterThan(scoreBefore);

    // Filtering via GET /api/jobs
    const filteredRes = await fetch(`${server.baseUrl}/api/jobs?source=linkedin`);
    const filtered = (await filteredRes.json()) as { jobs: JobPosting[] };
    expect(filtered.jobs.length).toBe(2);
    expect(filtered.jobs.every((j) => j.source === 'linkedin')).toBe(true);
  });

  it('supports tailored resume lifecycle, Ollama chat, export, extension bridge, and application tracker', async () => {
    const manualRes = await fetch(`${server.baseUrl}/api/jobs/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Senior Full Stack Engineer',
        company: 'Northstar Fintech',
        url: 'https://boards.greenhouse.io/northstar/jobs/101',
        description: 'TypeScript, React, Node.js, PostgreSQL, AWS, GraphQL',
      }),
    });
    const { job } = (await manualRes.json()) as { job: JobPosting };

    // 1. Initialize tailored resume
    const trInitRes = await fetch(`${server.baseUrl}/api/resumes/tailored/${job.id}`);
    expect(trInitRes.status).toBe(200);
    const { tailoredResume: trV1 } = (await trInitRes.json()) as {
      tailoredResume: TailoredResume;
    };
    expect(trV1.version).toBe(1);

    // 2. Chat with Ollama & apply suggestion
    const chatRes = await fetch(`${server.baseUrl}/api/resumes/tailored/${job.id}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetSection: 'summary',
        instruction: 'Highlight Northstar Fintech TypeScript & AWS experience.',
      }),
    });
    expect(chatRes.status).toBe(200);
    const chatBody = (await chatRes.json()) as {
      fallbackUsed: boolean;
      chatEntry: { id: string };
    };
    expect(chatBody.fallbackUsed).toBe(false);

    const applyRes = await fetch(
      `${server.baseUrl}/api/resumes/tailored/${job.id}/apply-suggestion`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatMessageId: chatBody.chatEntry.id }),
      },
    );
    expect(applyRes.status).toBe(200);
    const { tailoredResume: trV2 } = (await applyRes.json()) as {
      tailoredResume: TailoredResume;
    };
    expect(trV2.version).toBe(2);

    // 3. Export DOCX & PDF
    const docxRes = await fetch(
      `${server.baseUrl}/api/resumes/tailored/${job.id}/export?format=docx&version=2`,
    );
    expect(docxRes.status).toBe(200);
    const zip = new AdmZip(Buffer.from(await docxRes.arrayBuffer()));
    expect(zip.getEntry('word/document.xml')).toBeTruthy();

    // 4. Extension bridge: heartbeat, credentials, context, file, outcome
    const hbRes = await fetch(`${server.baseUrl}/api/extension/heartbeat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-extension-token': extensionApiToken,
      },
      body: JSON.stringify({ activeJobId: job.id, event: 'popup_connected' }),
    });
    expect(hbRes.status).toBe(200);

    const portalCredsRes = await fetch(`${server.baseUrl}/api/extension/credentials`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-extension-token': extensionApiToken,
      },
      body: JSON.stringify({ url: 'http://127.0.0.1:51234/login' }),
    });
    expect(portalCredsRes.status).toBe(200);
    const portalCreds = (await portalCredsRes.json()) as {
      site: string;
      username: string;
      password: string;
    };
    expect(portalCreds.site).toBe('portal');
    expect(portalCreds.username).toBe('demo_applicant');
    expect(portalCreds.password).toBe('demo_password_123');

    const unknownCredsRes = await fetch(`${server.baseUrl}/api/extension/credentials`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-extension-token': extensionApiToken,
      },
      body: JSON.stringify({ url: 'https://unknown-site.example.org/apply' }),
    });
    expect(unknownCredsRes.status).toBe(404);

    const ctxRes = await fetch(`${server.baseUrl}/api/extension/context/${job.id}`, {
      headers: { 'x-extension-token': extensionApiToken },
    });
    expect(ctxRes.status).toBe(200);
    const ctx = (await ctxRes.json()) as {
      job: JobPosting;
      profile: { email: string };
      tailoredResume: TailoredResume;
    };
    expect(ctx.job.id).toBe(job.id);
    expect(ctx.tailoredResume.version).toBe(2);

    const extFileRes = await fetch(
      `${server.baseUrl}/api/extension/resumes/${job.id}/file?format=pdf`,
      { headers: { 'x-extension-token': extensionApiToken } },
    );
    expect(extFileRes.status).toBe(200);
    const extFile = (await extFileRes.json()) as {
      ok: boolean;
      tailoredResumeId: string;
      version: number;
      filename: string;
      mimeType: string;
      base64: string;
    };
    expect(extFile.ok).toBe(true);
    expect(extFile.tailoredResumeId).toBe(`tr_${job.id}`);
    expect(extFile.version).toBe(2);
    expect(extFile.mimeType).toBe('application/pdf');
    expect(Buffer.from(extFile.base64, 'base64').subarray(0, 5).toString('ascii')).toBe('%PDF-');

    const outcomeRes = await fetch(`${server.baseUrl}/api/extension/outcome`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-extension-token': extensionApiToken,
      },
      body: JSON.stringify({
        jobId: job.id,
        status: 'Applied',
        tailoredResumeId: trV2.id,
        tailoredResumeVersion: trV2.version,
        submissionMode: 'auto',
        atsDetected: 'greenhouse',
        note: 'Submitted via extension',
      }),
    });
    expect(outcomeRes.status).toBe(200);

    // 5. Tracker transitions Saved -> Interviewing -> Rejected
    const patchInterview = await fetch(`${server.baseUrl}/api/applications/${job.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'Interviewing', note: 'Recruiter screen scheduled' }),
    });
    expect(patchInterview.status).toBe(200);

    const patchRejected = await fetch(`${server.baseUrl}/api/applications/${job.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'Rejected', note: 'Role filled' }),
    });
    expect(patchRejected.status).toBe(200);

    const listAppsRes = await fetch(`${server.baseUrl}/api/applications`);
    expect(listAppsRes.status).toBe(200);
    const listApps = (await listAppsRes.json()) as {
      applications: Array<ApplicationRecord & { job?: JobPosting }>;
    };
    const record = listApps.applications.find((a) => a.jobId === job.id);
    expect(record).toBeDefined();
    expect(record?.status).toBe('Rejected');
    expect(record?.tailoredResumeId).toBe(trV2.id);
    expect(record?.tailoredResumeVersion).toBe(2);
    expect(record?.appliedAt).toBeTruthy();
    expect(record?.history.map((h) => h.status)).toEqual([
      'Applied',
      'Interviewing',
      'Rejected',
    ]);
  });

  it('does not serve saved credentials when EXTENSION_API_TOKEN is unset', async () => {
    const unprotectedServer = await startTestServer({ extensionApiToken: '' });
    try {
      const response = await fetch(`${unprotectedServer.baseUrl}/api/extension/credentials`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ site: 'portal' }),
      });

      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({
        ok: false,
        code: 'EXTENSION_TOKEN_REQUIRED',
      });
    } finally {
      await unprotectedServer.close();
    }
  });

  it('enforces EXTENSION_API_TOKEN on all /api/extension/* routes when configured', async () => {
    const protectedServer = await startTestServer({
      extensionApiToken: 'secret-ext-token',
    });

    try {
      const unauthCreds = await fetch(`${protectedServer.baseUrl}/api/extension/credentials`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ site: 'portal' }),
      });
      expect(unauthCreds.status).toBe(401);

      const unauthFile = await fetch(
        `${protectedServer.baseUrl}/api/extension/resumes/nonexistent/file`,
      );
      expect(unauthFile.status).toBe(401);

      const authCreds = await fetch(`${protectedServer.baseUrl}/api/extension/credentials`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-extension-token': 'secret-ext-token',
        },
        body: JSON.stringify({ site: 'portal' }),
      });
      expect(authCreds.status).toBe(200);
    } finally {
      await protectedServer.close();
    }
  });

  it('rejects path-traversal sources, malformed job/resume payloads, and non-URL host spoofing cleanly', async () => {
    // 1. Path traversal in /api/jobs/discover
    const badSourceRes = await fetch(`${server.baseUrl}/api/jobs/discover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sources: ['../../package'] }),
    });
    expect(badSourceRes.status).toBe(400);
    const badSourceBody = (await badSourceRes.json()) as { ok: boolean; code?: string };
    expect(badSourceBody.ok).toBe(false);
    expect(badSourceBody.code).toBe('INVALID_SOURCE');

    // 2. Malformed types in /api/jobs/submit return 400 (not 500 or char-splitting)
    const malformedJobPayloads: unknown[] = [
      { url: 12345 },
      { description: 'Test job', requiredSkills: [123] },
      { description: 'Test job', requiredSkills: 'TypeScript' },
    ];
    for (const payload of malformedJobPayloads) {
      const res = await fetch(`${server.baseUrl}/api/jobs/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { ok: boolean; error: string };
      expect(body.ok).toBe(false);
    }

    // 3. Malformed sections in PUT /api/resume/master return 400 without corrupting store.json
    const beforeMasterRes = await fetch(`${server.baseUrl}/api/resume/master`);
    const beforeMaster = (await beforeMasterRes.json()) as { resume: MasterResume };

    const badSkillsRes = await fetch(`${server.baseUrl}/api/resume/master`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ skills: 'not-an-array' }),
    });
    expect(badSkillsRes.status).toBe(400);

    const badExpRes = await fetch(`${server.baseUrl}/api/resume/master`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ experience: [{ id: 'bad-only-id' }] }),
    });
    expect(badExpRes.status).toBe(400);

    const afterMasterRes = await fetch(`${server.baseUrl}/api/resume/master`);
    const afterMaster = (await afterMasterRes.json()) as { resume: MasterResume };
    expect(afterMaster.resume.skills).toEqual(beforeMaster.resume.skills);
    expect(afterMaster.resume.experience).toEqual(beforeMaster.resume.experience);

    // 4. resolveSiteFromInput rejects non-URL strings containing site substrings
    expect(resolveSiteFromInput({ url: 'not-a-valid-url-linkedin' })).toBeNull();
    const spoofedCredsRes = await fetch(`${server.baseUrl}/api/extension/credentials`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-extension-token': extensionApiToken,
      },
      body: JSON.stringify({ url: 'not-a-valid-url-linkedin' }),
    });
    expect(spoofedCredsRes.status).toBe(404);
  });

  it('serves public /api/status and restricts /api/admin/* to owner role', async () => {
    const statusServer = await startTestServer();
    try {
      // 1. Public /api/status works before any login
      const pubRes1 = await fetch(`${statusServer.baseUrl}/api/status`);
      expect(pubRes1.status).toBe(200);
      const pub1 = (await pubRes1.json()) as {
        ok: boolean;
        status: string;
        appVersion: string;
        components: { api: string; database: string; hostOllama: string };
        extensions: { chrome: { approvalStatus: string; submittedVersion: string } };
      };
      expect(pub1.ok).toBe(true);
      expect(pub1.status).toBe('operational');
      expect(pub1.appVersion).toBeTruthy();
      expect(pub1.components.api).toBe('operational');
      expect(pub1.extensions.chrome.submittedVersion).toBe('0.1.1');

      // 2. Register owner (first user) and member (second user)
      const ownerReg = await fetch(`${statusServer.baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'owner@example.com',
          password: 'password123',
          displayName: 'Site Owner',
        }),
      });
      expect(ownerReg.status).toBe(201);
      const ownerCookie = ownerReg.headers.get('set-cookie')?.split(';')[0] ?? '';

      const memberReg = await fetch(`${statusServer.baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'member@example.com',
          password: 'password123',
          displayName: 'Regular Member',
        }),
      });
      expect(memberReg.status).toBe(201);
      const memberCookie = memberReg.headers.get('set-cookie')?.split(';')[0] ?? '';

      // 3. Unauthenticated request to /api/admin/overview -> 401
      const unauthAdmin = await fetch(`${statusServer.baseUrl}/api/admin/overview`);
      expect(unauthAdmin.status).toBe(401);

      // 4. Member request to /api/admin/overview and /api/admin/status -> 403
      const memberOverview = await fetch(`${statusServer.baseUrl}/api/admin/overview`, {
        headers: { cookie: memberCookie },
      });
      expect(memberOverview.status).toBe(403);

      const memberUpdate = await fetch(`${statusServer.baseUrl}/api/admin/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', cookie: memberCookie },
        body: JSON.stringify({ status: 'maintenance' }),
      });
      expect(memberUpdate.status).toBe(403);

      // 5. Owner can read stats and update extension approval status
      const ownerOverviewRes = await fetch(`${statusServer.baseUrl}/api/admin/overview`, {
        headers: { cookie: ownerCookie },
      });
      expect(ownerOverviewRes.status).toBe(200);
      const ownerOverview = (await ownerOverviewRes.json()) as {
        ok: boolean;
        stats: { totalUsers: number; activeSessionsUsers: number };
      };
      expect(ownerOverview.ok).toBe(true);
      expect(ownerOverview.stats.totalUsers).toBe(2);
      expect(ownerOverview.stats.activeSessionsUsers).toBeGreaterThanOrEqual(2);

      const ownerUpdateRes = await fetch(`${statusServer.baseUrl}/api/admin/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', cookie: ownerCookie },
        body: JSON.stringify({
          appVersion: '0.2.0',
          extensions: {
            chrome: {
              approvalStatus: 'approved',
              submittedVersion: '0.1.1',
              approvedVersion: '0.1.1',
              notes: 'Approved on Chrome Web Store',
            },
          },
          announcement: {
            enabled: true,
            severity: 'success',
            title: 'Chrome Extension Live',
            message: 'v0.1.1 is now approved!',
          },
        }),
      });
      expect(ownerUpdateRes.status).toBe(200);

      // 6. Public /api/status immediately reflects owner updates
      const pubRes2 = await fetch(`${statusServer.baseUrl}/api/status`);
      expect(pubRes2.status).toBe(200);
      const pub2 = (await pubRes2.json()) as {
        appVersion: string;
        extensions: { chrome: { approvalStatus: string; approvedVersion: string } };
        announcement: { enabled: boolean; title: string };
      };
      expect(pub2.appVersion).toBe('0.2.0');
      expect(pub2.extensions.chrome.approvalStatus).toBe('approved');
      expect(pub2.extensions.chrome.approvedVersion).toBe('0.1.1');
      expect(pub2.announcement.enabled).toBe(true);
      expect(pub2.announcement.title).toBe('Chrome Extension Live');

      // 7. Member submits feedback with title, description & 1 picture -> defaults to 'request'
      const tinyPngBase64 =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
      const fbRes = await fetch(`${statusServer.baseUrl}/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: memberCookie },
        body: JSON.stringify({
          category: 'feature',
          title: 'Horizontal match bar feedback',
          message: 'Love the new horizontal match score bar!',
          imageDataUrl: tinyPngBase64,
          page: '/jobs',
        }),
      });
      expect(fbRes.status).toBe(201);
      const fbCreated = (await fbRes.json()) as {
        feedback: { id: string; status: string; title: string; imageDataUrl?: string };
      };
      expect(fbCreated.feedback.status).toBe('request');
      expect(fbCreated.feedback.title).toBe('Horizontal match bar feedback');
      expect(fbCreated.feedback.imageDataUrl).toBe(tinyPngBase64);

      // 8. Owner updates feedback status label: request -> todo -> resolved
      const labelRes = await fetch(
        `${statusServer.baseUrl}/api/admin/feedback/${fbCreated.feedback.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', cookie: ownerCookie },
          body: JSON.stringify({ status: 'todo' }),
        },
      );
      expect(labelRes.status).toBe(200);
      const labeled = (await labelRes.json()) as { feedback: { status: string } };
      expect(labeled.feedback.status).toBe('todo');

      const ownerWithFbRes = await fetch(`${statusServer.baseUrl}/api/admin/overview`, {
        headers: { cookie: ownerCookie },
      });
      const ownerWithFb = (await ownerWithFbRes.json()) as {
        feedback: Array<{
          category: string;
          status: string;
          title: string;
          message: string;
          userEmail: string;
        }>;
      };
      expect(ownerWithFb.feedback.length).toBe(1);
      expect(ownerWithFb.feedback[0].category).toBe('feature');
      expect(ownerWithFb.feedback[0].status).toBe('todo');
      expect(ownerWithFb.feedback[0].userEmail).toBe('member@example.com');
    } finally {
      await statusServer.close();
    }
  });
});
