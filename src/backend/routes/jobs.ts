import { Router } from 'express';
import { HttpError } from '../../shared/constants.js';
import type { JobSource, RawJobInput } from '../../shared/types.js';
import { isSampleFixtureJob } from '../../shared/url-helper.js';
import { type AppConfig, asyncHandler } from '../config.js';
import {
  analyzeCompetencyMatrix,
  analyzeJobDescription,
  cleanRawJobDescription,
  parseStructuredJobDescription,
} from '../services/jd-analyzer.js';
import { isHostOllamaUrl, withHostLlmSlot } from '../services/llm-queue.js';
import { computeMatch } from '../services/matcher.js';
import {
  type SubmitManualJobInput,
  discoverJobs,
  getJobDetails,
  listJobs,
  submitManualJob,
} from '../services/discovery.js';
import {
  type LiveDiscoverOptions,
  bulkImportJobs,
  discoverLiveJobs,
} from '../services/live-discovery.js';
import type { JsonStore } from '../storage/json-store.js';

interface DiscoverRequestBody {
  sources?: JobSource[];
  feeds?: Partial<Record<JobSource, RawJobInput[]>>;
  fixturesDir?: string;
}

export function createJobsRouter(store: JsonStore, config: AppConfig): Router {
  const router = Router();

  router.post(
    '/jobs/discover',
    asyncHandler(async (req, res) => {
      if (
        req.body !== undefined &&
        (typeof req.body !== 'object' || req.body === null || Array.isArray(req.body))
      ) {
        throw new HttpError(400, 'Request body must be a JSON object', 'VALIDATION_ERROR');
      }
      const body = (req.body ?? {}) as DiscoverRequestBody;
      const result = await discoverJobs(store, config, {
        sources: body.sources,
        feeds: body.feeds,
      });
      res.json({
        ok: true,
        ingestedCount: result.ingestedCount,
        totalJobs: result.totalJobs,
        jobs: result.jobs,
      });
    }),
  );

  router.post(
    '/jobs/discover-live',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as LiveDiscoverOptions;
      const result = await discoverLiveJobs(store, body);
      res.json({
        ok: true,
        ingestedCount: result.ingestedCount,
        totalJobs: result.totalJobs,
        sourcesQueried: result.sourcesQueried,
        warnings: result.warnings,
        jobs: result.jobs,
      });
    }),
  );

  router.post(
    '/jobs/import-bulk',
    asyncHandler(async (req, res) => {
      const items = Array.isArray(req.body?.jobs)
        ? (req.body.jobs as Array<RawJobInput & { source?: JobSource }>)
        : [];
      const result = await bulkImportJobs(store, items);
      res.json({
        ok: true,
        ingestedCount: result.ingestedCount,
        totalJobs: result.totalJobs,
        jobs: result.jobs,
      });
    }),
  );

  router.delete(
    '/jobs',
    asyncHandler(async (_req, res) => {
      await store.update((draft) => {
        draft.jobs = [];
        draft.applications = {};
        draft.tailoredResumes = {};
        draft.coverLetters = {};
      });
      res.json({ ok: true, jobs: [] });
    }),
  );

  router.delete(
    '/jobs/demo',
    asyncHandler(async (_req, res) => {
      const result = await store.update((draft) => {
        const before = draft.jobs.length;
        const removedIds = new Set<string>();
        draft.jobs = draft.jobs.filter((job) => {
          if (isSampleFixtureJob(job)) {
            removedIds.add(job.id);
            return false;
          }
          return true;
        });
        for (const id of removedIds) {
          delete draft.applications[id];
          delete draft.tailoredResumes[id];
          if (draft.coverLetters) {
            delete draft.coverLetters[id];
          }
        }
        return { removedCount: before - draft.jobs.length, jobs: draft.jobs };
      });
      res.json({ ok: true, removedCount: result.removedCount, jobs: result.jobs });
    }),
  );

  router.delete(
    '/jobs/:id',
    asyncHandler(async (req, res) => {
      const jobId = req.params.id;
      const remaining = await store.update((draft) => {
        draft.jobs = draft.jobs.filter((j) => j.id !== jobId);
        delete draft.applications[jobId];
        delete draft.tailoredResumes[jobId];
        if (draft.coverLetters) {
          delete draft.coverLetters[jobId];
        }
        return draft.jobs;
      });
      res.json({ ok: true, jobs: remaining });
    }),
  );

  router.post(
    '/jobs/submit',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as SubmitManualJobInput;
      const job = await submitManualJob(store, body);
      res.status(201).json({ ok: true, job });
    }),
  );

  router.get(
    '/jobs',
    asyncHandler(async (req, res) => {
      const source = typeof req.query.source === 'string' ? req.query.source : undefined;
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const minScoreRaw =
        typeof req.query.minScore === 'string' ? Number(req.query.minScore) : undefined;
      const minScore =
        minScoreRaw !== undefined && Number.isFinite(minScoreRaw) ? minScoreRaw : undefined;

      const jobs = await listJobs(store, { source, minScore, q });
      res.json({ ok: true, jobs });
    }),
  );

  router.get(
    '/jobs/:id',
    asyncHandler(async (req, res) => {
      const details = await getJobDetails(store, req.params.id);
      if (!details) {
        throw new HttpError(404, `Job not found: ${req.params.id}`, 'JOB_NOT_FOUND');
      }
      const data = await store.read();
      res.json({
        ok: true,
        job: details.job,
        tailoredResume: details.tailoredResume,
        application: details.application,
        coverLetter: data.coverLetters?.[req.params.id] ?? null,
      });
    }),
  );

  router.post(
    '/jobs/:id/analyze-jd',
    asyncHandler(async (req, res) => {
      const jobId = req.params.id;
      const snapshot = await store.read();
      const target = snapshot.jobs.find((j) => j.id === jobId);
      if (!target) {
        throw new HttpError(404, `Job not found: ${jobId}`, 'JOB_NOT_FOUND');
      }

      const ollamaBaseUrl = snapshot.settings.ollamaBaseUrl || config.ollamaBaseUrl;
      const ollamaModel = snapshot.settings.ollamaModel || config.ollamaModel;
      const analysis = await analyzeJobDescription(target, {
        baseUrl: ollamaBaseUrl,
        model: ollamaModel,
        timeoutMs: config.ollamaTimeoutMs,
      });

      const updatedJob = await store.update((draft) => {
        const job = draft.jobs.find((j) => j.id === jobId);
        if (!job) {
          throw new HttpError(404, `Job not found: ${jobId}`, 'JOB_NOT_FOUND');
        }
        const parsedStruct = parseStructuredJobDescription(job.description || '');
        job.description = cleanRawJobDescription(job.description || '');
        job.structuredDetails = {
          ...parsedStruct,
          ...(job.structuredDetails ?? {}),
          responsibilities:
            job.structuredDetails?.responsibilities?.length
              ? job.structuredDetails.responsibilities
              : parsedStruct.responsibilities,
          qualificationsRequired:
            job.structuredDetails?.qualificationsRequired?.length
              ? job.structuredDetails.qualificationsRequired
              : parsedStruct.qualificationsRequired,
          qualificationsPreferred:
            job.structuredDetails?.qualificationsPreferred?.length
              ? job.structuredDetails.qualificationsPreferred
              : parsedStruct.qualificationsPreferred,
          benefits:
            job.structuredDetails?.benefits?.length
              ? job.structuredDetails.benefits
              : parsedStruct.benefits,
          extractedRequirements: analysis.requirements,
        };
        const reqSet = new Set(job.requiredSkills.map((s) => s.toLowerCase()));
        for (const s of analysis.requirements.requiredSkills) {
          if (!reqSet.has(s.toLowerCase())) {
            reqSet.add(s.toLowerCase());
            job.requiredSkills.push(s);
          }
        }
        const prefSet = new Set(job.preferredSkills.map((s) => s.toLowerCase()));
        for (const s of analysis.requirements.preferredSkills) {
          if (!reqSet.has(s.toLowerCase()) && !prefSet.has(s.toLowerCase())) {
            prefSet.add(s.toLowerCase());
            job.preferredSkills.push(s);
          }
        }
        job.match = computeMatch(draft.masterResume, job);
        return job;
      });

      res.json({
        ok: true,
        job: updatedJob,
        extractedRequirements: analysis.requirements,
        fallbackUsed: analysis.fallbackUsed,
        ...(analysis.warning ? { warning: analysis.warning } : {}),
      });
    }),
  );

  router.post(
    '/jobs/:id/competencies',
    asyncHandler(async (req, res) => {
      const jobId = req.params.id;
      const targetMode: 'primary' | 'tailored' =
        req.body?.target === 'primary' ? 'primary' : 'tailored';
      const requestedVersion =
        typeof req.body?.version === 'number' && Number.isFinite(req.body.version)
          ? req.body.version
          : undefined;
      const snapshot = await store.read();
      const target = snapshot.jobs.find((j) => j.id === jobId);
      if (!target) {
        throw new HttpError(404, `Job not found: ${jobId}`, 'JOB_NOT_FOUND');
      }
      const tailoredRec = snapshot.tailoredResumes[jobId];
      const hasTailored = Boolean(tailoredRec && tailoredRec.version > 1);
      const effectiveMode: 'primary' | 'tailored' =
        targetMode === 'primary' || !hasTailored ? 'primary' : 'tailored';

      let evaluatedVersion: number | undefined;
      let activeSections = snapshot.masterResume as import('../../shared/types.js').ResumeSections;
      if (effectiveMode === 'tailored' && tailoredRec) {
        const matchedVer =
          requestedVersion !== undefined
            ? tailoredRec.versions.find((v) => v.version === requestedVersion)
            : undefined;
        if (matchedVer) {
          evaluatedVersion = matchedVer.version;
          activeSections = matchedVer.sections;
        } else {
          evaluatedVersion = tailoredRec.version;
          activeSections = tailoredRec.sections;
        }
      }

      const ollamaBaseUrl = snapshot.settings.ollamaBaseUrl || config.ollamaBaseUrl;
      const ollamaModel = snapshot.settings.ollamaModel || config.ollamaModel;

      const result = await analyzeCompetencyMatrix(target, activeSections, {
        baseUrl: ollamaBaseUrl,
        model: ollamaModel,
        timeoutMs: config.ollamaTimeoutMs,
      });

      const updatedJob = await store.update((draft) => {
        const job = draft.jobs.find((j) => j.id === jobId);
        if (!job) throw new HttpError(404, `Job not found: ${jobId}`, 'JOB_NOT_FOUND');
        job.description = cleanRawJobDescription(job.description || '');
        job.structuredDetails = {
          ...result.structuredUpdate,
          ...(job.structuredDetails ?? {}),
          summary: job.structuredDetails?.summary || result.structuredUpdate.summary,
          responsibilities:
            job.structuredDetails?.responsibilities?.length
              ? job.structuredDetails.responsibilities
              : result.structuredUpdate.responsibilities,
          qualificationsRequired:
            job.structuredDetails?.qualificationsRequired?.length
              ? job.structuredDetails.qualificationsRequired
              : result.structuredUpdate.qualificationsRequired,
          qualificationsPreferred:
            job.structuredDetails?.qualificationsPreferred?.length
              ? job.structuredDetails.qualificationsPreferred
              : result.structuredUpdate.qualificationsPreferred,
          benefits:
            job.structuredDetails?.benefits?.length
              ? job.structuredDetails.benefits
              : result.structuredUpdate.benefits,
          ...(effectiveMode === 'primary'
            ? {
                primaryCompetencyMatrix: result.competencies,
                ...(hasTailored ? {} : { competencyMatrix: result.competencies }),
              }
            : {
                tailoredCompetencyMatrices: {
                  ...(job.structuredDetails?.tailoredCompetencyMatrices ?? {}),
                  ...(evaluatedVersion !== undefined ? { [evaluatedVersion]: result.competencies } : {}),
                },
                ...(evaluatedVersion === undefined || evaluatedVersion === tailoredRec?.version
                  ? { competencyMatrix: result.competencies }
                  : {}),
              }),
        };
        return job;
      });

      res.json({
        ok: true,
        job: updatedJob,
        target: effectiveMode,
        ...(evaluatedVersion !== undefined ? { version: evaluatedVersion } : {}),
        competencies: result.competencies,
        fallbackUsed: result.fallbackUsed,
        ...(result.warning ? { warning: result.warning } : {}),
      });
    }),
  );

  router.post(
    '/jobs/:id/fit-chat',
    asyncHandler(async (req, res) => {
      const jobId = req.params.id;
      const body = (req.body ?? {}) as {
        message?: string;
        history?: Array<{ role: 'user' | 'assistant'; content: string }>;
      };
      const userMessage =
        typeof body.message === 'string' && body.message.trim()
          ? body.message.trim()
          : 'Tell me why this job is a good fit for me.';

      const data = await store.read();
      const job = data.jobs.find((j) => j.id === jobId);
      if (!job) {
        throw new HttpError(404, `Job not found: ${jobId}`, 'JOB_NOT_FOUND');
      }

      const activeSections = data.tailoredResumes[jobId]?.sections ?? data.masterResume;
      const match = computeMatch(activeSections, job);
      const dims = match.dimensions;

      const resumeDigest = [
        `Summary: ${activeSections.summary}`,
        `Skills: ${(activeSections.skills ?? []).slice(0, 35).join(', ')}`,
        `Education: ${(activeSections.education ?? []).map((e) => `${e.degree} ${e.field ?? ''} @ ${e.institution} (${e.graduationDate})`).join('; ')}`,
        `Experience:\n${(activeSections.experience ?? []).map((e) => `- ${e.role} @ ${e.company} (${e.startDate}–${e.endDate}): ${(e.bullets ?? []).slice(0, 2).join(' ')}`).join('\n')}`,
        `Projects:\n${(activeSections.projects ?? []).map((p) => `- ${p.name}: ${p.description.slice(0, 180)}`).join('\n')}`,
      ].join('\n');

      const jobDigest = [
        `Title: ${job.title}`,
        `Company: ${job.company}`,
        `Location: ${job.location} (${job.remoteType})`,
        `Match Score: ${match.score}% (Skills ${dims?.skills ?? match.score}%, Experience ${dims?.experienceLevel ?? 'N/A'}%, Education ${dims?.educationMatch ?? 'N/A'}%)`,
        `Matched Skills: ${match.matchedSkills.join(', ') || 'None detected'}`,
        `Missing Skills: ${match.missingSkills.join(', ') || 'None detected'}`,
        `Job Description:\n${(job.description || '').slice(0, 2600)}`,
      ].join('\n');

      const systemPrompt = [
        'You are JobsLeft AI, an honest, direct career & resume fit advisor.',
        'Compare the candidate resume strictly against the job posting. Never invent experience or skills not in the resume.',
        'When asked about fit/strengths/weaknesses, format your response cleanly with short scannable sections:',
        'Job Highlights',
        '• Relevant Experience: [✓ or ✕] Specific comparison citing actual roles/projects from the resume.',
        '• Seniority: [✓ or ✕] How their experience level aligns with the role.',
        '• Education: [✓ or ✕] Degree/field alignment.',
        '• Key Strengths & Gaps: Concise bullet points on strengths and missing skills to bridge.',
        'Keep the total response concise (under 220 words), specific, and practical.',
        '',
        '--- CANDIDATE RESUME ---',
        resumeDigest,
        '',
        '--- TARGET JOB ---',
        jobDigest,
      ].join('\n');

      const historyMessages = Array.isArray(body.history)
        ? body.history
            .filter(
              (m): m is { role: 'user' | 'assistant'; content: string } =>
                (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string',
            )
            .slice(-6)
        : [];

      const ollamaBaseUrl = data.settings.ollamaBaseUrl || config.ollamaBaseUrl;
      const ollamaModel = data.settings.ollamaModel || config.ollamaModel;
      const ollamaTimeoutMs = data.settings.ollamaTimeoutMs || config.ollamaTimeoutMs;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), Math.max(ollamaTimeoutMs, 20000));

      try {
        const endpoint = `${ollamaBaseUrl.replace(/\/+$/, '')}/api/chat`;
        const response = await withHostLlmSlot(isHostOllamaUrl(ollamaBaseUrl), () =>
          fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              model: ollamaModel,
              stream: false,
              options: { temperature: 0.3, num_predict: 420 },
              messages: [
                { role: 'system', content: systemPrompt },
                ...historyMessages,
                { role: 'user', content: userMessage },
              ],
            }),
          }),
        );
        if (!response.ok) {
          throw new Error(`Ollama HTTP ${response.status}`);
        }
        const json = (await response.json()) as { message?: { content?: string }; response?: string };
        const reply = (json.message?.content ?? json.response ?? '').trim();
        if (!reply) throw new Error('Empty Ollama response');
        res.json({ ok: true, reply, fallbackUsed: false });
      } catch (err) {
        const fallbackLines = [
          'Job Highlights',
          `• Relevant Experience: ${match.score >= 65 ? '✓' : '✕'} Overall ${match.score}% match for ${job.title} at ${job.company}. Matched skills: ${match.matchedSkills.slice(0, 6).join(', ') || 'general software fundamentals'}.`,
          `• Seniority: ${(dims?.experienceLevel ?? 80) >= 75 ? '✓' : '✕'} Experience Level score is ${dims?.experienceLevel ?? 80}%.`,
          `• Education: ${(dims?.educationMatch ?? 90) >= 80 ? '✓' : '✕'} Education Match is ${dims?.educationMatch ?? 90}%.`,
          match.missingSkills.length > 0
            ? `• Gaps to Bridge: Consider addressing missing ATS skills (${match.missingSkills.slice(0, 6).join(', ')}) in your tailored resume or cover letter.`
            : '• Gaps to Bridge: All detected core ATS skills are already covered on your resume!',
        ].join('\n\n');
        res.json({
          ok: true,
          reply: fallbackLines,
          fallbackUsed: true,
          warning: `Ollama offline (${err instanceof Error ? err.message : 'unreachable'}); showing local ATS fit breakdown.`,
        });
      } finally {
        clearTimeout(timeout);
      }
    }),
  );

  router.post(
    '/jobs/:id/like',
    asyncHandler(async (req, res) => {
      const jobId = req.params.id;
      const explicitLiked = typeof req.body?.liked === 'boolean' ? req.body.liked : undefined;
      const updated = await store.update((draft) => {
        const job = draft.jobs.find((j) => j.id === jobId);
        if (!job) {
          throw new HttpError(404, `Job not found: ${jobId}`, 'JOB_NOT_FOUND');
        }
        job.liked = explicitLiked !== undefined ? explicitLiked : !job.liked;
        return job;
      });
      res.json({ ok: true, job: updated });
    }),
  );

  // Agent Auto-Pilot Queue endpoints
  router.get(
    '/agent/queue',
    asyncHandler(async (_req, res) => {
      const data = await store.read();
      const queue = (data.agentQueue ?? [])
        .map((item) => {
          const job = data.jobs.find((j) => j.id === item.jobId) ?? null;
          if (!job) return null;
          const tr = data.tailoredResumes[item.jobId] ?? null;
          return {
            ...item,
            job,
            tailoredResumeVersion: tr?.version ?? item.tailoredResumeVersion,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
      res.json({ ok: true, queue });
    }),
  );

  router.post(
    '/agent/queue',
    asyncHandler(async (req, res) => {
      const jobId = typeof req.body?.jobId === 'string' ? req.body.jobId.trim() : '';
      if (!jobId) {
        throw new HttpError(400, 'jobId is required', 'VALIDATION_ERROR');
      }
      const updated = await store.update((draft) => {
        const exists = draft.jobs.some((j) => j.id === jobId);
        if (!exists) {
          throw new HttpError(404, `Job not found: ${jobId}`, 'JOB_NOT_FOUND');
        }
        draft.agentQueue = draft.agentQueue ?? [];
        const existing = draft.agentQueue.find((q) => q.jobId === jobId);
        const now = new Date().toISOString();
        if (!existing) {
          draft.agentQueue.push({
            jobId,
            status: 'queued',
            addedAt: now,
            updatedAt: now,
          });
        }
        return draft.agentQueue;
      });
      res.status(201).json({ ok: true, count: updated.length });
    }),
  );

  router.patch(
    '/agent/queue/:jobId',
    asyncHandler(async (req, res) => {
      const jobId = req.params.jobId;
      const status = req.body?.status as import('../../shared/types.js').AgentQueueStatus | undefined;
      const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
      const tailoredResumeVersion =
        typeof req.body?.tailoredResumeVersion === 'number' ? req.body.tailoredResumeVersion : undefined;

      const item = await store.update((draft) => {
        draft.agentQueue = draft.agentQueue ?? [];
        const found = draft.agentQueue.find((q) => q.jobId === jobId);
        if (!found) {
          throw new HttpError(404, `Queue item not found: ${jobId}`, 'NOT_FOUND');
        }
        if (status) found.status = status;
        if (note !== undefined) found.note = note;
        if (tailoredResumeVersion !== undefined) found.tailoredResumeVersion = tailoredResumeVersion;
        found.updatedAt = new Date().toISOString();
        return found;
      });
      res.json({ ok: true, item });
    }),
  );

  router.delete(
    '/agent/queue/:jobId',
    asyncHandler(async (req, res) => {
      const jobId = req.params.jobId;
      await store.update((draft) => {
        draft.agentQueue = (draft.agentQueue ?? []).filter((q) => q.jobId !== jobId);
      });
      res.json({ ok: true });
    }),
  );

  return router;
}
