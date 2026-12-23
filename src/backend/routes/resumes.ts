import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { HttpError, cloneResumeSections, renderResumeText } from '../../shared/constants.js';
import type {
  BaseResumeRecord,
  ResumeAuditIssue,
  ResumeSectionKey,
  ResumeSections,
  ResumeStyleConfig,
  SuggestedSectionEdit,
  TailoredResume,
  TailoredResumeVersion,
} from '../../shared/types.js';
import { type AppConfig, asyncHandler } from '../config.js';
import {
  type UnbridgeableCompetencyGap,
  runClosedLoopCompetencyTailoring,
} from '../services/competency-tailor.js';
import {
  exportTailoredResume,
  findOptimalOnePageStyleConfig,
  parseExportFormat,
  parseResumeStyle,
} from '../services/exporter.js';
import { resolveLlmRuntime } from '../services/llm-client.js';
import { computeMatch, extractSkillsFromText } from '../services/matcher.js';
import { auditResume, generateAuditIssueAiFix } from '../services/resume-auditor.js';
import {
  type ParsedResumeResult,
  extractTextFromResumeBuffer,
  parseResumeTextToSections,
} from '../services/resume-parser.js';
import {
  applyTailoredSuggestion,
  chatTailoredResume,
  getOrCreateTailoredResume,
  updateTailoredResume,
} from '../services/tailoring.js';
import type { JsonStore } from '../storage/json-store.js';

interface UpdateTailoredBody {
  sections?: Partial<ResumeSections>;
  rawText?: string;
  note?: string;
  createNewVersion?: boolean;
  styleConfig?: Partial<ResumeStyleConfig>;
}

interface ChatBody {
  targetSection: ResumeSectionKey;
  instruction: string;
}

interface ApplySuggestionBody {
  chatMessageId?: string;
  suggestedEdit?: SuggestedSectionEdit;
  note?: string;
}

function resolveVersionSnapshot(
  tailoredResume: TailoredResume,
  versionQuery: unknown,
): TailoredResumeVersion {
  if (versionQuery !== undefined && String(versionQuery).trim() !== '') {
    const raw = String(versionQuery).trim();
    if (!/^\d+$/.test(raw)) {
      throw new HttpError(400, `Invalid version parameter: "${raw}"`, 'INVALID_VERSION');
    }
    const requestedVersion = Number.parseInt(raw, 10);
    if (!Number.isFinite(requestedVersion) || requestedVersion < 1) {
      throw new HttpError(400, `Invalid version parameter: "${raw}"`, 'INVALID_VERSION');
    }
    const found = tailoredResume.versions.find((v) => v.version === requestedVersion);
    if (!found) {
      throw new HttpError(
        404,
        `Tailored resume version ${requestedVersion} not found for job ${tailoredResume.jobId}`,
        'VERSION_NOT_FOUND',
      );
    }
    return found;
  }

  const currentSnapshot = tailoredResume.versions.find(
    (v) => v.version === tailoredResume.version,
  );
  if (currentSnapshot) {
    return currentSnapshot;
  }

  return {
    version: tailoredResume.version,
    savedAt: tailoredResume.updatedAt,
    sections: tailoredResume.sections,
    rawText: tailoredResume.rawText,
  };
}

export function createResumesRouter({
  store,
  config,
}: {
  store: JsonStore;
  config: AppConfig;
}): Router {
  const router = Router();

  function ensureBaseResumes(draft: {
    masterResume: { title: string; updatedAt: string; rawText: string } & ResumeSections;
    baseResumes?: BaseResumeRecord[];
  }): BaseResumeRecord[] {
    if (!draft.baseResumes || draft.baseResumes.length === 0) {
      const now = draft.masterResume.updatedAt || new Date().toISOString();
      draft.baseResumes = [
        {
          id: 'base_primary',
          name: draft.masterResume.title || 'Primary Resume',
          targetJobTitles: 'Software Developer, Full-Stack Engineer',
          isPrimary: true,
          sections: cloneResumeSections(draft.masterResume),
          rawText: draft.masterResume.rawText || renderResumeText(draft.masterResume),
          createdAt: now,
          updatedAt: now,
        },
      ];
    }
    return draft.baseResumes;
  }

  router.get(
    '/resumes/library',
    asyncHandler(async (_req, res) => {
      const resumes = await store.update((draft) => ensureBaseResumes(draft));
      // Also list any files inside project folders `resumes/` or `sample-resume/` (owner/single-user only)
      const projectFiles: Array<{ folder: string; filename: string; relativePath: string }> = [];
      const canAccessProjectFiles = !res.locals.hasUsers || res.locals.authUser?.role === 'owner';
      if (canAccessProjectFiles) {
        for (const folder of ['resumes', 'sample-resume']) {
          try {
            const entries = await fs.readdir(path.resolve(process.cwd(), folder));
            for (const entry of entries) {
              if (/\.(pdf|txt|md|json|docx)$/i.test(entry)) {
                projectFiles.push({ folder, filename: entry, relativePath: `${folder}/${entry}` });
              }
            }
          } catch {
            // Folder may not exist
          }
        }
      }
      res.json({ ok: true, resumes, projectFiles });
    }),
  );

  router.post(
    '/resumes/library',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as {
        name?: string;
        targetJobTitles?: string;
        rawText?: string;
        fileBase64?: string;
        sourceFilename?: string;
        projectFilePath?: string;
        sections?: Partial<ResumeSections>;
        setPrimary?: boolean;
      };

      let rawText = typeof body.rawText === 'string' ? body.rawText.trim() : '';
      let sourceFilename =
        typeof body.sourceFilename === 'string' ? body.sourceFilename.trim() : undefined;

      // 1. Extract text from uploaded browser file (PDF, DOCX, TXT, MD)
      if (!rawText && typeof body.fileBase64 === 'string' && body.fileBase64.trim()) {
        const cleanB64 = body.fileBase64.replace(/^data:[^;]+;base64,/, '').trim();
        const buf = Buffer.from(cleanB64, 'base64');
        if (buf.length > 0) {
          rawText = await extractTextFromResumeBuffer(sourceFilename || 'resume.pdf', buf);
        }
      }

      // 2. Or extract text from a project file inside resumes/ or sample-resume/ (owner/single-user only)
      if (body.projectFilePath && typeof body.projectFilePath === 'string') {
        if (res.locals.hasUsers && res.locals.authUser?.role !== 'owner') {
          throw new HttpError(
            403,
            'Only the host owner can import resumes from server project folders',
            'FORBIDDEN',
          );
        }
        const safeRel = body.projectFilePath.replace(/\\/g, '/').replace(/^\/+/, '');
        const allowedFolder = safeRel.startsWith('resumes/')
          ? 'resumes'
          : safeRel.startsWith('sample-resume/')
            ? 'sample-resume'
            : null;
        if (!allowedFolder) {
          throw new HttpError(
            400,
            'Project file must be inside resumes/ or sample-resume/',
            'VALIDATION_ERROR',
          );
        }
        const baseDir = path.resolve(process.cwd(), allowedFolder);
        const abs = path.resolve(process.cwd(), safeRel);
        if (!abs.startsWith(baseDir + path.sep)) {
          throw new HttpError(
            400,
            'Invalid project file path (path traversal is not allowed)',
            'VALIDATION_ERROR',
          );
        }
        sourceFilename = path.basename(abs);
        const buf = await fs.readFile(abs);
        rawText = await extractTextFromResumeBuffer(sourceFilename, buf);
      }

      const name =
        (typeof body.name === 'string' && body.name.trim()) ||
        (sourceFilename
          ? sourceFilename.replace(/\.[^.]+$/, '')
          : `Resume ${new Date().toLocaleDateString()}`);

      // 3. Parse extracted rawText into structured ResumeSections (Summary, Experience, Projects, Skills, Education, Certs)
      let parsed: ParsedResumeResult | null = null;
      if (rawText && !body.sections) {
        const currentData = await store.read();
        parsed = await parseResumeTextToSections(rawText, resolveLlmRuntime(currentData.settings, config));
      }

      const created = await store.update((draft) => {
        const list = ensureBaseResumes(draft);
        const now = new Date().toISOString();

        const mergedSections: ResumeSections = parsed
          ? cloneResumeSections(parsed.sections)
          : {
              ...cloneResumeSections(draft.masterResume),
              ...(body.sections ?? {}),
            };

        if (rawText && mergedSections.skills.length === 0) {
          mergedSections.skills = extractSkillsFromText(rawText);
        }

        const isDefaultPlaceholder =
          draft.profile.email === 'alex.jordan@example.com' ||
          /alex jordan/i.test(draft.masterResume.title || '') ||
          /alex jordan/i.test(draft.profile.fullName || '');
        const isBlankWorkspace =
          draft.masterResume.experience.length === 0 &&
          draft.masterResume.projects.length === 0 &&
          !draft.masterResume.rawText.trim();
        const shouldBePrimary = Boolean(body.setPrimary) || isDefaultPlaceholder || isBlankWorkspace;

        // Remove the auto-generated empty placeholder resume when a new user uploads their first real resume
        if (isBlankWorkspace) {
          for (let i = list.length - 1; i >= 0; i--) {
            const item = list[i];
            if (
              item.id === 'base_primary' &&
              item.sections.experience.length === 0 &&
              item.sections.projects.length === 0
            ) {
              list.splice(i, 1);
            }
          }
        }

        const record: BaseResumeRecord = {
          id: `base_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
          name,
          targetJobTitles:
            typeof body.targetJobTitles === 'string' && body.targetJobTitles.trim()
              ? body.targetJobTitles.trim()
              : draft.profile.targetRoles?.length
                ? draft.profile.targetRoles.join(', ')
                : mergedSections.experience[0]?.role || '',
          isPrimary: shouldBePrimary,
          ...(sourceFilename ? { sourceFilename } : {}),
          sections: mergedSections,
          rawText: rawText || renderResumeText(mergedSections, name),
          createdAt: now,
          updatedAt: now,
        };

        if (record.isPrimary) {
          list.forEach((r) => {
            r.isPrimary = false;
          });
          draft.masterResume = {
            ...draft.masterResume,
            ...cloneResumeSections(record.sections),
            title: record.name,
            rawText: record.rawText,
            updatedAt: now,
          };
          draft.jobs = draft.jobs.map((job) => ({
            ...job,
            match: computeMatch(draft.masterResume, job),
          }));

          // Populate empty/default profile fields from parsed resume contact & sections
          if (parsed) {
            const c = parsed.contact;
            if (isDefaultPlaceholder && c.fullName) {
              const parts = c.fullName.trim().split(/\s+/);
              draft.profile.firstName = parts[0] || draft.profile.firstName;
              draft.profile.lastName = parts.slice(1).join(' ');
              draft.profile.fullName = c.fullName;
            }
            if ((isDefaultPlaceholder || !draft.profile.phone) && c.phone) {
              draft.profile.phone = c.phone;
            }
            if ((isDefaultPlaceholder || !draft.profile.linkedinUrl) && c.linkedinUrl) {
              draft.profile.linkedinUrl = c.linkedinUrl;
            }
            if ((isDefaultPlaceholder || !draft.profile.githubUrl) && c.githubUrl) {
              draft.profile.githubUrl = c.githubUrl;
            }
            if ((isDefaultPlaceholder || !draft.profile.portfolioUrl) && c.portfolioUrl) {
              draft.profile.portfolioUrl = c.portfolioUrl;
            }
            if (record.sections.skills.length > 0) {
              draft.profile.skills = [...record.sections.skills];
            }
            if (record.sections.experience.length > 0 && (!draft.profile.workExperience?.length || isDefaultPlaceholder)) {
              draft.profile.workExperience = record.sections.experience.map((e) => ({
                id: e.id,
                company: e.company,
                jobTitle: e.role,
                location: e.location,
                startDate: e.startDate,
                endDate: e.endDate,
                currentlyWorking: /present|current/i.test(e.endDate),
                jobDescription: e.bullets.join('\n'),
              }));
              if (!draft.profile.currentTitle && record.sections.experience[0]?.role) {
                draft.profile.currentTitle = record.sections.experience[0].role;
              }
              if (!draft.profile.currentCompany && record.sections.experience[0]?.company) {
                draft.profile.currentCompany = record.sections.experience[0].company;
              }
            }
            if (record.sections.education.length > 0 && (!draft.profile.education?.length || isDefaultPlaceholder)) {
              draft.profile.education = record.sections.education.map((ed) => ({
                id: ed.id,
                schoolName: ed.institution,
                accreditation: [ed.degree, ed.field].filter(Boolean).join(', '),
                gpa: ed.gpa,
                endDate: ed.graduationDate,
              }));
            }
            draft.profile.updatedAt = now;
          }
        }

        list.unshift(record);
        return record;
      });

      res.status(201).json({
        ok: true,
        resume: created,
        parsedBy: parsed?.parsedBy ?? 'none',
        parsedStats: {
          experienceCount: created.sections.experience.length,
          projectsCount: created.sections.projects.length,
          skillsCount: created.sections.skills.length,
          educationCount: created.sections.education.length,
          certificationsCount: created.sections.certifications.length,
        },
      });
    }),
  );

  router.put(
    '/resumes/library/:id',
    asyncHandler(async (req, res) => {
      const targetId = req.params.id;
      const body = (req.body ?? {}) as {
        name?: string;
        targetJobTitles?: string;
        sections?: Partial<ResumeSections>;
        rawText?: string;
      };

      const result = await store.update((draft) => {
        const list = ensureBaseResumes(draft);
        const found = list.find((r) => r.id === targetId);
        if (!found) {
          throw new HttpError(404, `Base resume not found: ${targetId}`, 'NOT_FOUND');
        }
        const now = new Date().toISOString();
        if (typeof body.name === 'string' && body.name.trim()) {
          found.name = body.name.trim();
        }
        if (typeof body.targetJobTitles === 'string') {
          found.targetJobTitles = body.targetJobTitles.trim();
        }
        if (body.sections && typeof body.sections === 'object') {
          const merged: ResumeSections = {
            ...cloneResumeSections(found.sections),
            ...body.sections,
          };
          found.sections = cloneResumeSections(merged);
        }
        found.rawText =
          typeof body.rawText === 'string' && body.rawText.trim()
            ? body.rawText.trim()
            : renderResumeText(found.sections, found.name);
        found.updatedAt = now;

        if (found.isPrimary) {
          draft.masterResume = {
            ...draft.masterResume,
            ...cloneResumeSections(found.sections),
            title: found.name,
            rawText: found.rawText,
            updatedAt: now,
          };
          draft.jobs = draft.jobs.map((job) => ({
            ...job,
            match: computeMatch(draft.masterResume, job),
          }));
        }

        return { resume: found, resumes: list };
      });

      res.json({ ok: true, resume: result.resume, resumes: result.resumes });
    }),
  );

  router.patch(
    '/resumes/library/:id/primary',
    asyncHandler(async (req, res) => {
      const targetId = req.params.id;
      const updated = await store.update((draft) => {
        const list = ensureBaseResumes(draft);
        const found = list.find((r) => r.id === targetId);
        if (!found) {
          throw new HttpError(404, `Base resume not found: ${targetId}`, 'NOT_FOUND');
        }
        const now = new Date().toISOString();
        list.forEach((r) => {
          r.isPrimary = r.id === targetId;
        });
        found.updatedAt = now;
        draft.masterResume = {
          ...draft.masterResume,
          ...cloneResumeSections(found.sections),
          title: found.name,
          rawText: found.rawText,
          updatedAt: now,
        };
        draft.jobs = draft.jobs.map((job) => ({
          ...job,
          match: computeMatch(draft.masterResume, job),
        }));
        // Sync empty profile autofill sections from the newly selected primary resume
        if (found.sections.skills.length > 0) {
          draft.profile.skills = [...found.sections.skills];
        }
        if (found.sections.experience.length > 0 && !draft.profile.workExperience?.length) {
          draft.profile.workExperience = found.sections.experience.map((e) => ({
            id: e.id,
            company: e.company,
            jobTitle: e.role,
            location: e.location,
            startDate: e.startDate,
            endDate: e.endDate,
            currentlyWorking: /present|current/i.test(e.endDate),
            jobDescription: e.bullets.join('\n'),
          }));
        }
        if (found.sections.education.length > 0 && !draft.profile.education?.length) {
          draft.profile.education = found.sections.education.map((ed) => ({
            id: ed.id,
            schoolName: ed.institution,
            accreditation: [ed.degree, ed.field].filter(Boolean).join(', '),
            gpa: ed.gpa,
            endDate: ed.graduationDate,
          }));
        }
        draft.profile.updatedAt = now;
        return list;
      });
      res.json({ ok: true, resumes: updated });
    }),
  );

  router.delete(
    '/resumes/library/:id',
    asyncHandler(async (req, res) => {
      const targetId = req.params.id;
      const remaining = await store.update((draft) => {
        const list = ensureBaseResumes(draft);
        if (list.length <= 1) {
          throw new HttpError(400, 'Cannot delete your only saved resume', 'VALIDATION_ERROR');
        }
        draft.baseResumes = list.filter((r) => r.id !== targetId);
        if (!draft.baseResumes.some((r) => r.isPrimary) && draft.baseResumes[0]) {
          const nextPrimary = draft.baseResumes[0];
          nextPrimary.isPrimary = true;
          const now = new Date().toISOString();
          draft.masterResume = {
            ...draft.masterResume,
            ...cloneResumeSections(nextPrimary.sections),
            title: nextPrimary.name,
            rawText: nextPrimary.rawText,
            updatedAt: now,
          };
          draft.jobs = draft.jobs.map((job) => ({
            ...job,
            match: computeMatch(draft.masterResume, job),
          }));
        }
        return draft.baseResumes;
      });
      res.json({ ok: true, resumes: remaining });
    }),
  );

  router.post(
    '/resumes/tailored/:jobId/from-base/:baseId',
    asyncHandler(async (req, res) => {
      const { jobId, baseId } = req.params;
      const tailoredResume = await store.update((draft) => {
        const list = ensureBaseResumes(draft);
        const base = list.find((r) => r.id === baseId);
        if (!base) {
          throw new HttpError(404, `Base resume not found: ${baseId}`, 'NOT_FOUND');
        }
        const existing = draft.tailoredResumes[jobId];
        const now = new Date().toISOString();
        const nextVersion = existing ? existing.version + 1 : 1;
        const cloned = cloneResumeSections(base.sections);
        const rawText = renderResumeText(cloned, base.name);
        const snapshot: TailoredResumeVersion = {
          version: nextVersion,
          savedAt: now,
          note: `Loaded from base resume: ${base.name}`,
          sections: cloned,
          rawText,
        };
        const next: TailoredResume = {
          id: existing?.id ?? `tr_${jobId}`,
          jobId,
          version: nextVersion,
          sections: cloned,
          rawText,
          versions: existing ? [...existing.versions, snapshot] : [snapshot],
          chatHistory: existing?.chatHistory ?? [],
          updatedAt: now,
        };
        draft.tailoredResumes[jobId] = next;
        return next;
      });
      res.json({ ok: true, tailoredResume });
    }),
  );

  router.get(
    '/resumes/tailored/:jobId',
    asyncHandler(async (req, res) => {
      const { jobId } = req.params;
      const tailoredResume = await getOrCreateTailoredResume(store, jobId);
      res.json({ ok: true, tailoredResume });
    }),
  );

  router.put(
    '/resumes/tailored/:jobId',
    asyncHandler(async (req, res) => {
      const { jobId } = req.params;
      const body = (req.body ?? {}) as UpdateTailoredBody;
      const tailoredResume = await updateTailoredResume(store, jobId, {
        sections: body.sections,
        rawText: body.rawText,
        note: body.note,
        createNewVersion: body.createNewVersion,
        styleConfig: body.styleConfig,
      });
      res.json({ ok: true, tailoredResume });
    }),
  );

  router.post(
    '/resumes/tailored/:jobId/generate-custom',
    asyncHandler(async (req, res) => {
      const { jobId } = req.params;
      const body = (req.body ?? {}) as {
        baseResumeId?: string;
        sourceTailoredVersion?: number;
        enhanceSections?: {
          summary?: boolean;
          skills?: boolean;
          experience?: boolean;
          experienceMode?: 'quick' | 'full';
          projects?: boolean;
        };
        selectedKeywords?: string[];
        selectedCompetencies?: string[];
        competencyNotes?: Record<string, string>;
        strictness?: 'strict' | 'balanced';
      };

      const data = await store.read();
      const job = data.jobs.find((j) => j.id === jobId);
      if (!job) {
        throw new HttpError(404, `Job not found: ${jobId}`, 'JOB_NOT_FOUND');
      }

      // Optionally reset starting sections from chosen tailored version or base resume
      let tailored = await getOrCreateTailoredResume(store, jobId);
      let workingSections = cloneResumeSections(tailored.sections);
      if (typeof body.sourceTailoredVersion === 'number' && Number.isFinite(body.sourceTailoredVersion)) {
        const chosenVer = tailored.versions.find((v) => v.version === body.sourceTailoredVersion);
        if (chosenVer) {
          workingSections = cloneResumeSections(chosenVer.sections);
        }
      } else if (body.baseResumeId && data.baseResumes) {
        const chosenBase = data.baseResumes.find((b) => b.id === body.baseResumeId);
        if (chosenBase) {
          workingSections = cloneResumeSections(chosenBase.sections);
        }
      }

      const beforeSections = cloneResumeSections(workingSections);
      const beforeMatch = computeMatch(beforeSections, job);

      const opts = {
        summary: body.enhanceSections?.summary ?? true,
        skills: body.enhanceSections?.skills ?? true,
        experience: body.enhanceSections?.experience ?? true,
        experienceMode: body.enhanceSections?.experienceMode ?? 'full',
        projects: body.enhanceSections?.projects ?? true,
      };
      const addedKeywords = Array.isArray(body.selectedKeywords)
        ? body.selectedKeywords.map((k) => String(k).trim()).filter(Boolean)
        : [];
      const targetCompetencies = Array.isArray(body.selectedCompetencies)
        ? body.selectedCompetencies.map((c) => String(c).trim()).filter(Boolean)
        : [];

      const changesSummary: string[] = [];
      const guardrailNotes: string[] = [];
      let guardrailBlockedCount = 0;
      let guardrailRepairedCount = 0;
      let fallbackUsed = false;
      const strictness: 'strict' | 'balanced' =
        body.strictness === 'balanced' || body.strictness === 'strict'
          ? body.strictness
          : data.settings.tailoringStrictness ?? 'strict';
      const neverClaimTerms = data.settings.neverClaimTerms ?? [];

      // 1. Add selected missing ATS keywords to skills
      if (opts.skills && addedKeywords.length > 0) {
        const existingLower = new Set(workingSections.skills.map((s) => s.trim().toLowerCase()));
        const toAdd = addedKeywords.filter((k) => !existingLower.has(k.toLowerCase()));
        if (toAdd.length > 0) {
          workingSections.skills = [...workingSections.skills, ...toAdd];
          changesSummary.push(`Added ${toAdd.length} missing ATS skill${toAdd.length === 1 ? '' : 's'}`);
        }
      }

      // Save intermediate skills if needed so chatTailoredResume sees them
      const llmRuntime = resolveLlmRuntime(data.settings, config);
      const kwPhrase =
        addedKeywords.length > 0
          ? `Naturally incorporate these approved ATS keywords where truthful: ${addedKeywords.join(', ')}. `
          : '';
      const compPhrase =
        targetCompetencies.length > 0
          ? `Specifically reframe existing truthful achievements to demonstrate evidence for these target job competencies: ${targetCompetencies.map((c, i) => `(${i + 1}) ${c}`).join(' ')}. `
          : '';
      const combinedGuidance = `${kwPhrase}${compPhrase}`;

      const { requestOllamaSectionEdit } = await import('../services/ollama.js');

      // 2. Enhance Summary
      if (opts.summary) {
        const sumRes = await requestOllamaSectionEdit({
          provider: llmRuntime.provider,
          baseUrl: llmRuntime.baseUrl,
          model: llmRuntime.model,
          timeoutMs: llmRuntime.timeoutMs,
          apiKey: llmRuntime.apiKey,
          commercialPreset: llmRuntime.commercialPreset,
          targetSection: 'summary',
          instruction: `${combinedGuidance}Rewrite the summary for "${job.title}" at ${job.company} using EXACTLY 3 sentences (80-105 words, <= 620 chars): (1) Keep the candidate's grounded base title and align 2-3 real focus pillars to the JD (NEVER invent "specialist", "expert", or JD years). (2) Cite the 2 strongest verified quantified achievements from candidateRealHighlights most relevant to this JD using exact resume metrics. (3) Name the exact overlapping real tools/skills from the resume that match the JD plus their strongest research/competition proof point.`,
          sections: workingSections,
          groundTruthSections: beforeSections,
          strictness,
          neverClaimTerms,
          job,
        });
        if (sumRes.blockedCount) guardrailBlockedCount += sumRes.blockedCount;
        if (sumRes.guardrailNotes?.length) guardrailNotes.push(...sumRes.guardrailNotes);
        if (sumRes.fallbackUsed) {
          fallbackUsed = true;
          changesSummary.push('Summary timed out — kept your original summary (retry in AI Rewrite chat)');
        } else if (
          typeof sumRes.suggestion.proposedValue === 'string' &&
          sumRes.suggestion.proposedValue.trim() &&
          sumRes.suggestion.proposedValue.trim() !== workingSections.summary.trim()
        ) {
          workingSections.summary = sumRes.suggestion.proposedValue.trim();
          changesSummary.push('Summary updated to better align with the role');
        }
      }

      // 3. Enhance Work Experience (NEVER drop any original experience entry!)
      if (opts.experience && workingSections.experience.length > 0) {
        const targetCount =
          opts.experienceMode === 'quick'
            ? Math.min(2, workingSections.experience.length)
            : workingSections.experience.length;
        const subsetSections: ResumeSections = {
          ...workingSections,
          experience: workingSections.experience.slice(0, targetCount),
        };
        const expRes = await requestOllamaSectionEdit({
          provider: llmRuntime.provider,
          baseUrl: llmRuntime.baseUrl,
          model: llmRuntime.model,
          timeoutMs: llmRuntime.timeoutMs,
          apiKey: llmRuntime.apiKey,
          commercialPreset: llmRuntime.commercialPreset,
          targetSection: 'experience',
          instruction: `${combinedGuidance}Apply SURGICAL micro-edits to work experience bullets for ${job.title} at ${job.company}. Return ALL ${targetCount} entries in the exact same order with the exact same bullet count per entry. ${opts.experienceMode === 'quick' ? 'Edit ONLY the 3-5 most relevant bullets and leave all other bullets 100% VERBATIM.' : 'Preserve 85-95% of each bullet\'s wording and exact metrics while making light, truthful JD terminology alignment.'} Keep every edited bullet within ±10% of its original length to preserve 1-page layout. Never mention the target company/job title or invent tools/metrics.`,
          sections: subsetSections,
          groundTruthSections: beforeSections,
          strictness,
          neverClaimTerms,
          job,
        });
        if (expRes.fallbackUsed) {
          fallbackUsed = true;
          changesSummary.push('Work Experience timed out — kept your original bullets');
        }
        if (expRes.blockedCount) guardrailBlockedCount += expRes.blockedCount;
        if (expRes.guardrailNotes?.length) guardrailNotes.push(...expRes.guardrailNotes);
        if (Array.isArray(expRes.suggestion.proposedValue) && expRes.suggestion.proposedValue.length > 0) {
          const proposed = expRes.suggestion.proposedValue as typeof workingSections.experience;
          let changedBullets = 0;
          workingSections.experience = workingSections.experience.map((orig, idx) => {
            if (idx >= targetCount) return orig;
            const matched =
              proposed.find(
                (p) =>
                  (p.id && p.id === orig.id) ||
                  (p.company && p.company.toLowerCase().trim() === orig.company.toLowerCase().trim()),
              ) ?? proposed[idx];
            if (!matched || !Array.isArray(matched.bullets) || matched.bullets.length === 0) {
              return orig;
            }
            const rawProposed = matched.bullets.map((b) => String(b).trim()).filter(Boolean);
            if (rawProposed.length !== orig.bullets.length) {
              // Guard: never allow bullet count drift
              return orig;
            }
            const safeBullets = orig.bullets.map((origB, bi) => {
              const cand = rawProposed[bi] ?? origB;
              const maxAllowedLen = Math.max(Math.round(origB.length * 1.18) + 20, origB.length + 30);
              if (!cand || cand.length > maxAllowedLen) {
                return origB;
              }
              if (cand !== origB.trim()) changedBullets += 1;
              return cand;
            });
            return {
              ...orig,
              bullets: safeBullets,
            };
          });
          if (changedBullets > 0) {
            changesSummary.push(
              `Enhanced ${changedBullets} work experience bullet${changedBullets === 1 ? '' : 's'} (${opts.experienceMode === 'quick' ? 'Quick Edit' : 'Full Edit'})`,
            );
          }
        }
      }

      // 4. Enhance Projects (NEVER drop any original project entry or merge bullet lines!)
      if (opts.projects && workingSections.projects.length > 0) {
        const projRes = await requestOllamaSectionEdit({
          provider: llmRuntime.provider,
          baseUrl: llmRuntime.baseUrl,
          model: llmRuntime.model,
          timeoutMs: llmRuntime.timeoutMs,
          apiKey: llmRuntime.apiKey,
          commercialPreset: llmRuntime.commercialPreset,
          targetSection: 'projects',
          instruction: `${combinedGuidance}Apply SURGICAL micro-edits to ONLY the 1-2 most relevant project bullets for ${job.title} at ${job.company}; leave unrelated projects 100% VERBATIM. CRITICAL RULES: (1) Return ALL ${workingSections.projects.length} projects in the exact same order. (2) Keep the EXACT same number of "\\n"-separated bullet lines for every project and stay within ±10% of each bullet's original character length. (3) Preserve project names, dates, URLs, organizations, and truthful achievements.`,
          sections: workingSections,
          groundTruthSections: beforeSections,
          strictness,
          neverClaimTerms,
          job,
        });
        if (projRes.fallbackUsed) {
          fallbackUsed = true;
          changesSummary.push('Projects timed out — kept your original project bullets');
        }
        if (projRes.blockedCount) guardrailBlockedCount += projRes.blockedCount;
        if (projRes.guardrailNotes?.length) guardrailNotes.push(...projRes.guardrailNotes);
        if (Array.isArray(projRes.suggestion.proposedValue) && projRes.suggestion.proposedValue.length > 0) {
          const proposed = projRes.suggestion.proposedValue as typeof workingSections.projects;
          let changedProjects = 0;
          workingSections.projects = workingSections.projects.map((orig, idx) => {
            const matched =
              proposed.find(
                (p) =>
                  (p.id && p.id === orig.id) ||
                  (p.name && p.name.toLowerCase().trim() === orig.name.toLowerCase().trim()),
              ) ?? proposed[idx];
            if (!matched || typeof matched.description !== 'string' || !matched.description.trim()) {
              return orig;
            }
            const origLines = orig.description.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
            let nextLines = matched.description.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
            // Guard: if original had 2+ separate bullets and Ollama collapsed them into 1 line, split by sentences so bullets never merge
            if (origLines.length >= 2 && nextLines.length === 1) {
              const sentences = nextLines[0].split(/(?<=[.!?])\s+(?=[A-Z*])/).filter(Boolean);
              if (sentences.length >= origLines.length) {
                const chunkSize = Math.ceil(sentences.length / origLines.length);
                const rebuilt: string[] = [];
                for (let s = 0; s < sentences.length; s += chunkSize) {
                  rebuilt.push(sentences.slice(s, s + chunkSize).join(' '));
                }
                nextLines = rebuilt;
              } else {
                // Keep original separate bullets rather than merging them
                return orig;
              }
            }
            if (nextLines.length !== origLines.length) {
              return orig;
            }
            // Length budget guard per project bullet line
            const boundedLines = origLines.map((origLine, li) => {
              const cand = nextLines[li] ?? origLine;
              const maxAllowedLen = Math.max(Math.round(origLine.length * 1.18) + 20, origLine.length + 30);
              return !cand || cand.length > maxAllowedLen ? origLine : cand;
            });
            const finalDesc = boundedLines.join('\n');
            if (finalDesc !== orig.description.trim()) {
              changedProjects += 1;
            }
            return {
              ...orig,
              description: finalDesc,
            };
          });
          if (changedProjects > 0) {
            changesSummary.push(`Enhanced ${changedProjects} project section(s)`);
          }
        }
      }

      let verifiedCompetencies: import('../../shared/types.js').CompetencyMatchItem[] | undefined;
      let unbridgeableGaps: UnbridgeableCompetencyGap[] = [];

      // 5. Closed-Loop Competency-Targeted Single-Bullet Rewrites + Verification (when user checked competencies)
      if (targetCompetencies.length > 0) {
        const closedLoop = await runClosedLoopCompetencyTailoring({
          sections: workingSections,
          baseSections: beforeSections,
          job,
          selectedCompetencies: targetCompetencies,
          competencyNotes: body.competencyNotes,
          strictness,
          neverClaimTerms,
          ollamaConfig: llmRuntime,
        });
        workingSections = closedLoop.updatedSections;
        verifiedCompetencies = closedLoop.verifiedCompetencies;
        unbridgeableGaps = closedLoop.unbridgeableGaps;
        guardrailBlockedCount += closedLoop.guardrailSummary.blockedCount;
        guardrailRepairedCount += closedLoop.guardrailSummary.repairedCount;
        guardrailNotes.push(...closedLoop.guardrailSummary.notes);
        if (closedLoop.fallbackUsed) fallbackUsed = true;
        changesSummary.push(...closedLoop.changesSummary);

        // Persist updated competencyMatrix onto the job in SQLite immediately
        await store.update((draft) => {
          const targetJob = draft.jobs.find((j) => j.id === jobId);
          if (targetJob) {
            targetJob.structuredDetails = {
              ...(targetJob.structuredDetails ?? {}),
              // Snapshot pre-tailoring matrix as primaryCompetencyMatrix if not already saved
              ...(targetJob.structuredDetails?.competencyMatrix &&
              !targetJob.structuredDetails?.primaryCompetencyMatrix
                ? { primaryCompetencyMatrix: targetJob.structuredDetails.competencyMatrix }
                : {}),
              competencyMatrix: verifiedCompetencies,
            };
          }
        });
      }

      // Save as new immutable tailored version
      tailored = await updateTailoredResume(store, jobId, {
        sections: workingSections,
        note: `Custom Resume Wizard (${changesSummary.slice(0, 2).join('; ') || 'Tailored'})`,
        createNewVersion: true,
      });

      // Also index verified competencies under the newly saved version number
      if (verifiedCompetencies && verifiedCompetencies.length > 0) {
        const savedVer = tailored.version;
        await store.update((draft) => {
          const targetJob = draft.jobs.find((j) => j.id === jobId);
          if (targetJob) {
            targetJob.structuredDetails = {
              ...(targetJob.structuredDetails ?? {}),
              tailoredCompetencyMatrices: {
                ...(targetJob.structuredDetails?.tailoredCompetencyMatrices ?? {}),
                [savedVer]: verifiedCompetencies,
              },
            };
          }
        });
      }

      const afterMatch = computeMatch(workingSections, job);
      const afterAudit = auditResume(workingSections, job);

      res.json({
        ok: true,
        tailoredResume: tailored,
        beforeSections,
        scoreBefore: Number((beforeMatch.score / 10).toFixed(1)),
        scoreAfter: Number((afterMatch.score / 10).toFixed(1)),
        matchBefore: beforeMatch,
        matchAfter: afterMatch,
        auditAfter: afterAudit,
        ...(verifiedCompetencies ? { verifiedCompetencies } : {}),
        unbridgeableGaps,
        guardrailSummary: {
          strictness,
          blockedCount: guardrailBlockedCount,
          repairedCount: guardrailRepairedCount,
          notes: guardrailNotes,
        },
        changesSummary:
          changesSummary.length > 0 ? changesSummary : ['Tailored resume for target job'],
        fallbackUsed,
      });
    }),
  );

  router.post(
    '/resumes/tailored/:jobId/chat',
    asyncHandler(async (req, res) => {
      const { jobId } = req.params;
      const body = (req.body ?? {}) as ChatBody;
      const result = await chatTailoredResume(store, config, jobId, {
        targetSection: body.targetSection,
        instruction: body.instruction,
      });

      res.json({
        ok: true,
        fallbackUsed: result.fallbackUsed,
        ...(result.warning ? { warning: result.warning } : {}),
        suggestion: result.suggestion,
        chatEntry: result.chatEntry,
        tailoredResume: result.tailoredResume,
      });
    }),
  );

  router.post(
    '/resumes/tailored/:jobId/apply-suggestion',
    asyncHandler(async (req, res) => {
      const { jobId } = req.params;
      const body = (req.body ?? {}) as ApplySuggestionBody;
      const tailoredResume = await applyTailoredSuggestion(store, jobId, {
        chatMessageId: body.chatMessageId,
        suggestedEdit: body.suggestedEdit,
        note: body.note,
      });
      res.json({ ok: true, tailoredResume });
    }),
  );

  router.post(
    '/resumes/audit',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as {
        jobId?: string;
        sections?: ResumeSections;
        styleConfig?: Partial<ResumeStyleConfig>;
      };
      const data = await store.read();
      const sections = body.sections ?? data.masterResume;
      const job =
        typeof body.jobId === 'string' && body.jobId
          ? data.jobs.find((j) => j.id === body.jobId) ?? null
          : null;

      const audit = auditResume(sections, job, body.styleConfig);
      const match = job ? computeMatch(sections, job) : null;
      res.json({ ok: true, audit, ...(match ? { match } : {}) });
    }),
  );

  router.post(
    '/resumes/audit/fix',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as {
        jobId?: string;
        sections?: ResumeSections;
        issue?: ResumeAuditIssue;
        styleConfig?: Partial<ResumeStyleConfig>;
      };
      if (!body.issue || typeof body.issue !== 'object') {
        throw new HttpError(400, 'issue object is required', 'VALIDATION_ERROR');
      }
      const data = await store.read();
      const sections = body.sections ?? data.masterResume;
      const job =
        typeof body.jobId === 'string' && body.jobId
          ? data.jobs.find((j) => j.id === body.jobId) ?? null
          : null;

      const auditRuntime = resolveLlmRuntime(data.settings, config);
      const result = await generateAuditIssueAiFix({
        issue: body.issue,
        sections,
        job,
        provider: auditRuntime.provider,
        ollamaBaseUrl: auditRuntime.baseUrl,
        ollamaModel: auditRuntime.model,
        timeoutMs: auditRuntime.timeoutMs,
        apiKey: auditRuntime.apiKey,
        commercialPreset: auditRuntime.commercialPreset,
      });

      const audit = auditResume(result.updatedSections, job, body.styleConfig);
      const match = job ? computeMatch(result.updatedSections, job) : null;
      res.json({
        ok: true,
        updatedSections: result.updatedSections,
        rationale: result.rationale,
        fallbackUsed: result.fallbackUsed,
        ...(result.warning ? { warning: result.warning } : {}),
        audit,
        ...(match ? { match } : {}),
      });
    }),
  );

  router.post(
    '/resumes/fit-one-page',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as {
        sections?: ResumeSections;
        styleConfig?: ResumeStyleConfig;
      };
      const data = await store.read();
      const sections = body.sections ?? data.masterResume;
      const baseConfig: ResumeStyleConfig = {
        template: 'centered',
        presetStyle: 'classic-ats',
        embeddedLinks: true,
        accentColor: '#000000',
        fontFamily: 'Helvetica',
        nameSize: 17.5,
        sectionHeaderSize: 9.2,
        subHeaderSize: 8.9,
        bodyTextSize: 8.2,
        dateFormat: 'MMM YYYY',
        bulletIcon: '•',
        hideDivider: false,
        headerAlignment: 'center',
        educationOrder: 'institution-first',
        skillsLayout: 'grouped',
        sectionSpacing: 2.5,
        entrySpacing: 2,
        lineSpacing: 0.45,
        topBottomMargin: 22,
        sideMargin: 22,
        alignJustify: false,
        ...(body.styleConfig ?? {}),
      };

      const result = await findOptimalOnePageStyleConfig(
        sections,
        data.masterResume.title,
        data.profile,
        baseConfig,
      );
      res.json({ ok: true, styleConfig: result.styleConfig, pages: result.pages });
    }),
  );

  router.post(
    '/resumes/preview-pdf',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as {
        jobId?: string;
        version?: number;
        sections?: ResumeSections;
        diffBaseSections?: ResumeSections;
        styleConfig?: Record<string, unknown>;
      };
      const data = await store.read();
      const jobId = typeof body.jobId === 'string' && body.jobId ? body.jobId : 'preview';
      const version = typeof body.version === 'number' && body.version >= 1 ? body.version : 1;
      const sections = body.sections ?? data.masterResume;
      const styleCfg = body.styleConfig as Partial<import('../../shared/types.js').ResumeStyleConfig> | undefined;

      const artifact = await exportTailoredResume({
        sections,
        title: data.masterResume.title,
        profile: data.profile,
        jobId,
        version,
        format: 'pdf',
        style: parseResumeStyle(typeof styleCfg?.presetStyle === 'string' ? styleCfg.presetStyle : undefined),
        embeddedLinks: styleCfg?.embeddedLinks ?? true,
        styleConfig: styleCfg,
        ...(body.diffBaseSections ? { diffBaseSections: body.diffBaseSections } : {}),
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${artifact.filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(artifact.buffer);
    }),
  );

  router.get(
    '/resumes/tailored/:jobId/export',
    asyncHandler(async (req, res) => {
      const { jobId } = req.params;
      const format = parseExportFormat(
        typeof req.query.format === 'string' ? req.query.format : undefined,
      );
      const style = parseResumeStyle(
        typeof req.query.style === 'string' ? req.query.style : undefined,
      );
      const embeddedLinks = req.query.links !== 'full';
      const isInline = req.query.inline === '1' || req.query.inline === 'true';
      let styleConfig: Record<string, unknown> | undefined;
      if (typeof req.query.styleConfig === 'string' && req.query.styleConfig.trim()) {
        try {
          styleConfig = JSON.parse(req.query.styleConfig) as Record<string, unknown>;
        } catch {
          styleConfig = undefined;
        }
      }

      const tailoredResume = await getOrCreateTailoredResume(store, jobId);
      const snapshot = resolveVersionSnapshot(tailoredResume, req.query.version);
      const effectiveStyleConfig =
        styleConfig ?? snapshot.styleConfig ?? tailoredResume.styleConfig;
      const data = await store.read();

      const artifact = await exportTailoredResume({
        sections: snapshot.sections,
        title: data.masterResume.title,
        profile: data.profile,
        jobId,
        version: snapshot.version,
        format,
        style,
        embeddedLinks,
        styleConfig: effectiveStyleConfig as Partial<ResumeStyleConfig> | undefined,
        rawTextOverride: snapshot.rawText,
      });

      res.setHeader('Content-Type', artifact.mimeType);
      res.setHeader(
        'Content-Disposition',
        `${isInline ? 'inline' : 'attachment'}; filename="${artifact.filename}"`,
      );
      res.send(artifact.buffer);
    }),
  );

  router.get(
    '/extension/resumes/:jobId/file',
    asyncHandler(async (req, res) => {
      const { jobId } = req.params;
      const format = parseExportFormat(
        typeof req.query.format === 'string' ? req.query.format : undefined,
      );

      const tailoredResume = await getOrCreateTailoredResume(store, jobId);
      const snapshot = resolveVersionSnapshot(tailoredResume, req.query.version);
      const data = await store.read();

      const artifact = await exportTailoredResume({
        sections: snapshot.sections,
        title: data.masterResume.title,
        profile: data.profile,
        jobId,
        version: snapshot.version,
        format,
        rawTextOverride: snapshot.rawText,
      });

      res.json({
        ok: true,
        jobId,
        tailoredResumeId: tailoredResume.id,
        version: snapshot.version,
        filename: artifact.filename,
        mimeType: artifact.mimeType,
        base64: artifact.buffer.toString('base64'),
      });
    }),
  );

  return router;
}
