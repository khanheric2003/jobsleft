import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { HttpError, createInitialTailoredResume } from '../../shared/constants.js';
import type { ApplicationStatus, AtsType, SubmissionMode } from '../../shared/types.js';
import { type AppConfig, asyncHandler, resolveSiteCredentials } from '../config.js';
import { isHostOllamaUrl, withHostLlmSlot } from '../services/llm-queue.js';
import { upsertApplication } from '../services/tracker.js';
import type { JsonStore } from '../storage/json-store.js';

interface HeartbeatBody {
  activeJobId?: string | null;
  event?: string;
}

interface CredentialsBody {
  url?: string;
  hostname?: string;
  site?: string;
}

interface OutcomeBody {
  jobId?: string;
  status: ApplicationStatus;
  tailoredResumeId?: string | null;
  tailoredResumeVersion?: number | null;
  submissionMode?: SubmissionMode;
  atsDetected?: AtsType | string;
  note?: string;
}

export function createExtensionRouter(store: JsonStore, config: AppConfig): Router {
  const router = Router();

  router.get('/download', (_req, res) => {
    const zipPath = path.resolve(process.cwd(), 'dist/jobsleft-extension.zip');
    if (!fs.existsSync(zipPath)) {
      res.status(404).json({
        ok: false,
        error: 'Extension zip not built yet. Run "npm run zip:extension" on the server.',
        code: 'NOT_FOUND',
      });
      return;
    }
    res.download(zipPath, 'jobsleft-extension.zip');
  });

  router.post(
    '/heartbeat',
    asyncHandler(async (req, res) => {
      // Do not mutate ownerStore when an unauthenticated extension pings a multi-user server
      if (res.locals.hasUsers && !res.locals.authUser) {
        res.json({
          ok: true,
          defaultSubmissionMode: config.defaultSubmissionMode,
          activeJobId: null,
        });
        return;
      }

      const body = (req.body ?? {}) as HeartbeatBody;
      const now = new Date().toISOString();

      const result = await store.update((draft) => {
        const nextActiveJobId =
          body.activeJobId !== undefined ? body.activeJobId : draft.extensionSync.activeJobId;
        const eventText =
          typeof body.event === 'string' && body.event.trim() ? body.event.trim() : 'heartbeat';
        draft.extensionSync = {
          lastSeenAt: now,
          lastEvent: eventText,
          activeJobId: nextActiveJobId,
        };
        return {
          defaultSubmissionMode:
            draft.settings.defaultSubmissionMode || config.defaultSubmissionMode,
          activeJobId: draft.extensionSync.activeJobId,
        };
      });

      res.json({
        ok: true,
        defaultSubmissionMode: result.defaultSubmissionMode,
        activeJobId: result.activeJobId,
      });
    }),
  );

  router.post(
    '/credentials',
    asyncHandler(async (req, res) => {
      // Never expose owner's .env credentials to non-owner users in multi-user mode
      if (res.locals.hasUsers && res.locals.authUser?.role !== 'owner') {
        res.status(403).json({
          ok: false,
          error: 'Site credentials are only available to the workspace owner.',
          code: 'FORBIDDEN',
        });
        return;
      }

      if (!config.extensionApiToken) {
        res.status(503).json({
          ok: false,
          error: 'Configure EXTENSION_API_TOKEN to enable site credential lookup.',
          code: 'EXTENSION_TOKEN_REQUIRED',
        });
        return;
      }

      const body = (req.body ?? {}) as CredentialsBody;
      const resolved = resolveSiteCredentials(config, {
        url: typeof body.url === 'string' ? body.url : undefined,
        hostname: typeof body.hostname === 'string' ? body.hostname : undefined,
        site: typeof body.site === 'string' ? body.site : undefined,
      });

      if (!resolved) {
        res.status(404).json({
          ok: false,
          error: 'No credentials configured for site',
          code: 'CREDENTIALS_NOT_FOUND',
        });
        return;
      }

      res.json({
        ok: true,
        site: resolved.site,
        username: resolved.username,
        password: resolved.password,
      });
    }),
  );

  router.get(
    '/context/:jobId',
    asyncHandler(async (req, res) => {
      const { jobId } = req.params;

      const context = await store.update((draft) => {
        const job = draft.jobs.find((j) => j.id === jobId);
        if (!job) {
          throw new HttpError(404, `Job not found: ${jobId}`, 'JOB_NOT_FOUND');
        }

        let tailoredResume = draft.tailoredResumes[jobId];
        if (!tailoredResume) {
          tailoredResume = createInitialTailoredResume(jobId, draft.masterResume);
          draft.tailoredResumes[jobId] = tailoredResume;
        }

        return {
          job,
          profile: draft.profile,
          tailoredResume,
          coverLetter: draft.coverLetters?.[jobId] ?? null,
        };
      });

      res.json({
        ok: true,
        job: context.job,
        profile: context.profile,
        tailoredResume: context.tailoredResume,
        coverLetter: context.coverLetter,
      });
    }),
  );

  router.post(
    '/outcome',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as OutcomeBody;
      if (!body.jobId || typeof body.jobId !== 'string') {
        throw new HttpError(400, 'jobId is required', 'VALIDATION_ERROR');
      }

      const application = await upsertApplication(store, body.jobId, {
        status: body.status,
        tailoredResumeId: body.tailoredResumeId,
        tailoredResumeVersion: body.tailoredResumeVersion,
        submissionMode: body.submissionMode,
        atsDetected: body.atsDetected,
        note: body.note,
      });

      await store.update((draft) => {
        draft.extensionSync = {
          lastSeenAt: new Date().toISOString(),
          lastEvent: `outcome:${body.status}`,
          activeJobId: body.jobId ?? null,
        };
      });

      res.json({
        ok: true,
        application,
      });
    }),
  );

  router.post(
    '/answer-question',
    asyncHandler(async (req, res) => {
      const jobId = typeof req.body?.jobId === 'string' ? req.body.jobId : '';
      const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
      if (!question) {
        throw new HttpError(400, 'question is required', 'VALIDATION_ERROR');
      }

      const data = await store.read();
      const job = data.jobs.find((j) => j.id === jobId);
      const tailored = jobId ? data.tailoredResumes[jobId] : undefined;
      const resumeSummary = tailored?.sections.summary || data.masterResume.summary || '';
      const extraContext = data.profile.additionalInfo || '';
      const experienceText = (tailored?.sections.experience || data.masterResume.experience || [])
        .slice(0, 3)
        .map((e) => `${e.role} at ${e.company}: ${e.bullets.slice(0, 2).join(' ')}`)
        .join('\n');

      const baseUrl = (data.settings.ollamaBaseUrl || config.ollamaBaseUrl).replace(/\/+$/, '');
      const model = data.settings.ollamaModel || config.ollamaModel;
      const timeoutMs = Math.min(data.settings.ollamaTimeoutMs || config.ollamaTimeoutMs, 25000);

      let answer = '';
      let fallbackUsed = false;

      try {
        const prompt = [
          `Answer this job application question concisely in 2-4 authentic, first-person sentences.`,
          `Question: ${question}`,
          job ? `Target Role: ${job.title} at ${job.company}` : '',
          `Candidate Summary: ${resumeSummary}`,
          experienceText ? `Recent Experience:\n${experienceText}` : '',
          extraContext ? `Additional Candidate Notes:\n${extraContext}` : '',
          'Be truthful to the candidate background above. Do not fabricate employers or degrees. Return ONLY the plain-text answer.',
        ]
          .filter(Boolean)
          .join('\n\n');

        const response = await withHostLlmSlot(isHostOllamaUrl(baseUrl), () =>
          fetch(`${baseUrl}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(timeoutMs),
            body: JSON.stringify({
              model,
              stream: false,
              messages: [
                {
                  role: 'system',
                  content:
                    'You are a concise, honest job application assistant writing natural first-person responses based strictly on the applicant profile.',
                },
                { role: 'user', content: prompt },
              ],
            }),
          }),
        );

        if (!response.ok) {
          throw new Error(`Ollama returned HTTP ${response.status}`);
        }

        const json = (await response.json()) as { message?: { content?: string }; response?: string };
        const text = (json.message?.content ?? json.response ?? '').trim();
        if (!text) {
          throw new Error('Empty Ollama response');
        }
        answer = text;
      } catch {
        fallbackUsed = true;
        answer =
          extraContext.slice(0, 450) ||
          resumeSummary ||
          `I am excited about this opportunity and bring hands-on experience in software development and data-driven engineering.`;
      }

      res.json({ ok: true, answer, fallbackUsed });
    }),
  );

  return router;
}
