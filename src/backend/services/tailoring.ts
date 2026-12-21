import crypto from 'node:crypto';
import {
  HttpError,
  RESUME_SECTION_KEYS,
  cloneResumeSections,
  createInitialTailoredResume,
  renderResumeText,
} from '../../shared/constants.js';
import type {
  EducationItem,
  ExperienceItem,
  ProjectItem,
  ResumeChatMessage,
  ResumeSectionKey,
  ResumeSections,
  SuggestedSectionEdit,
  TailoredResume,
  TailoredResumeVersion,
} from '../../shared/types.js';
import type { AppConfig } from '../config.js';
import type { JsonStore } from '../storage/json-store.js';
import { resolveLlmRuntime } from './llm-client.js';
import {
  formatProposedValuePreview,
  isValidResumeSectionKey,
  requestOllamaSectionEdit,
  validateProposedValue,
} from './ollama.js';

export interface UpdateTailoredResumeInput {
  sections?: Partial<ResumeSections>;
  rawText?: string;
  note?: string;
  createNewVersion?: boolean;
  styleConfig?: Partial<import('../../shared/types.js').ResumeStyleConfig>;
}

export interface ChatTailoredResumeInput {
  targetSection: ResumeSectionKey;
  instruction: string;
}

export interface ChatTailoredResumeOutput {
  fallbackUsed: boolean;
  warning?: string;
  suggestion: SuggestedSectionEdit;
  chatEntry: ResumeChatMessage;
  tailoredResume: TailoredResume;
}

export interface ApplySuggestionInput {
  chatMessageId?: string;
  suggestedEdit?: SuggestedSectionEdit;
  note?: string;
}

function cloneSectionValue(
  section: ResumeSectionKey,
  value: SuggestedSectionEdit['proposedValue'],
): SuggestedSectionEdit['proposedValue'] {
  switch (section) {
    case 'summary':
      return value as string;
    case 'skills':
    case 'certifications':
      return [...(value as string[])];
    case 'experience':
      return (value as ExperienceItem[]).map((item) => ({
        ...item,
        bullets: [...(item.bullets ?? [])],
      }));
    case 'education':
      return (value as EducationItem[]).map((item) => ({ ...item }));
    case 'projects':
      return (value as ProjectItem[]).map((item) => ({
        ...item,
        technologies: [...(item.technologies ?? [])],
      }));
  }
}

function assignSectionValue(
  sections: ResumeSections,
  section: ResumeSectionKey,
  value: SuggestedSectionEdit['proposedValue'],
): void {
  const cloned = cloneSectionValue(section, value);
  switch (section) {
    case 'summary':
      sections.summary = cloned as string;
      break;
    case 'skills':
      sections.skills = cloned as string[];
      break;
    case 'certifications':
      sections.certifications = cloned as string[];
      break;
    case 'experience':
      sections.experience = cloned as ExperienceItem[];
      break;
    case 'education':
      sections.education = cloned as EducationItem[];
      break;
    case 'projects':
      sections.projects = cloned as ProjectItem[];
      break;
  }
}

function ensureInitialVersionInvariant(
  tailored: TailoredResume,
  masterTitle: string,
): TailoredResume {
  if (!Array.isArray(tailored.versions) || tailored.versions.length === 0) {
    const rawText = tailored.rawText || renderResumeText(tailored.sections, masterTitle);
    tailored.versions = [
      {
        version: tailored.version || 1,
        savedAt: tailored.updatedAt || new Date().toISOString(),
        note: 'Initial copy from master resume',
        sections: cloneResumeSections(tailored.sections),
        rawText,
      },
    ];
  }
  if (!Array.isArray(tailored.chatHistory)) {
    tailored.chatHistory = [];
  }
  return tailored;
}

export async function getOrCreateTailoredResume(
  store: JsonStore,
  jobId: string,
): Promise<TailoredResume> {
  const existingData = await store.read();
  const jobExists = existingData.jobs.some((j) => j.id === jobId);
  if (!jobExists) {
    throw new HttpError(404, `Job not found: ${jobId}`, 'JOB_NOT_FOUND');
  }

  const existing = existingData.tailoredResumes[jobId];
  if (existing && Array.isArray(existing.versions) && existing.versions.length > 0) {
    return existing;
  }

  return store.update((draft) => {
    const job = draft.jobs.find((j) => j.id === jobId);
    if (!job) {
      throw new HttpError(404, `Job not found: ${jobId}`, 'JOB_NOT_FOUND');
    }

    let current = draft.tailoredResumes[jobId];
    if (!current) {
      current = createInitialTailoredResume(jobId, draft.masterResume);
      draft.tailoredResumes[jobId] = current;
    } else {
      ensureInitialVersionInvariant(current, draft.masterResume.title);
    }
    return current;
  });
}

export async function updateTailoredResume(
  store: JsonStore,
  jobId: string,
  input: UpdateTailoredResumeInput,
): Promise<TailoredResume> {
  if (input.rawText !== undefined && typeof input.rawText !== 'string') {
    throw new HttpError(400, 'rawText must be a string', 'VALIDATION_ERROR');
  }
  if (
    input.sections !== undefined &&
    (typeof input.sections !== 'object' ||
      input.sections === null ||
      Array.isArray(input.sections))
  ) {
    throw new HttpError(400, 'sections must be an object', 'VALIDATION_ERROR');
  }

  const validatedSectionPatches: Partial<ResumeSections> = {};
  if (input.sections) {
    for (const key of RESUME_SECTION_KEYS) {
      if (key in input.sections && input.sections[key] !== undefined) {
        const result = validateProposedValue(key, input.sections[key], {
          allowEmptyArray: true,
          allowEmptySummary: true,
        });
        if (!result.valid) {
          throw new HttpError(400, result.error, 'INVALID_RESUME_SECTION');
        }
        assignSectionValue(validatedSectionPatches as ResumeSections, key, result.value);
      }
    }
  }

  return store.update((draft) => {
    const job = draft.jobs.find((j) => j.id === jobId);
    if (!job) {
      throw new HttpError(404, `Job not found: ${jobId}`, 'JOB_NOT_FOUND');
    }

    const now = new Date().toISOString();
    let current = draft.tailoredResumes[jobId];
    if (!current) {
      current = createInitialTailoredResume(jobId, draft.masterResume, now);
    } else {
      ensureInitialVersionInvariant(current, draft.masterResume.title);
    }

    const nextSections = cloneResumeSections(current.sections);
    for (const key of RESUME_SECTION_KEYS) {
      if (validatedSectionPatches[key] !== undefined) {
        assignSectionValue(
          nextSections,
          key,
          validatedSectionPatches[key] as SuggestedSectionEdit['proposedValue'],
        );
      }
    }

    const nextRawText =
      typeof input.rawText === 'string'
        ? input.rawText
        : renderResumeText(nextSections, draft.masterResume.title);

    const shouldCreateNewVersion = input.createNewVersion !== false;
    const nextVersion = shouldCreateNewVersion ? current.version + 1 : current.version;

    const mergedStyleConfig =
      input.styleConfig !== undefined
        ? { ...(current.styleConfig ?? {}), ...input.styleConfig }
        : current.styleConfig;

    const snapshot: TailoredResumeVersion = {
      version: nextVersion,
      savedAt: now,
      note: input.note?.trim() || 'Manual edit',
      sections: cloneResumeSections(nextSections),
      rawText: nextRawText,
      ...(mergedStyleConfig ? { styleConfig: mergedStyleConfig } : {}),
    };

    const nextVersions = [...current.versions];
    if (shouldCreateNewVersion) {
      nextVersions.push(snapshot);
    } else {
      const idx = nextVersions.findIndex((v) => v.version === nextVersion);
      if (idx >= 0) {
        nextVersions[idx] = snapshot;
      } else {
        nextVersions.push(snapshot);
      }
    }

    const updated: TailoredResume = {
      ...current,
      version: nextVersion,
      sections: nextSections,
      rawText: nextRawText,
      ...(mergedStyleConfig ? { styleConfig: mergedStyleConfig } : {}),
      versions: nextVersions,
      updatedAt: now,
    };

    draft.tailoredResumes[jobId] = updated;
    return updated;
  });
}

export async function chatTailoredResume(
  store: JsonStore,
  config: AppConfig,
  jobId: string,
  input: ChatTailoredResumeInput,
): Promise<ChatTailoredResumeOutput> {
  if (!isValidResumeSectionKey(input.targetSection)) {
    throw new HttpError(
      400,
      `Invalid targetSection: ${String(input.targetSection)}. Must be one of ${RESUME_SECTION_KEYS.join(', ')}`,
      'INVALID_TARGET_SECTION',
    );
  }
  if (typeof input.instruction !== 'string' || input.instruction.trim().length === 0) {
    throw new HttpError(400, 'instruction must be a non-empty string', 'VALIDATION_ERROR');
  }

  const instruction = input.instruction.trim();
  const targetSection = input.targetSection;

  // Ensure job exists and v1 tailoredResume is initialized before calling Ollama
  const prep = await store.update((draft) => {
    const job = draft.jobs.find((j) => j.id === jobId);
    if (!job) {
      throw new HttpError(404, `Job not found: ${jobId}`, 'JOB_NOT_FOUND');
    }

    let tailored = draft.tailoredResumes[jobId];
    if (!tailored) {
      tailored = createInitialTailoredResume(jobId, draft.masterResume);
      draft.tailoredResumes[jobId] = tailored;
    } else {
      ensureInitialVersionInvariant(tailored, draft.masterResume.title);
    }

    return {
      job,
      sections: cloneResumeSections(tailored.sections),
      runtime: resolveLlmRuntime(draft.settings, config),
    };
  });

  const ollamaResult = await requestOllamaSectionEdit({
    provider: prep.runtime.provider,
    baseUrl: prep.runtime.baseUrl,
    model: prep.runtime.model,
    timeoutMs: prep.runtime.timeoutMs,
    apiKey: prep.runtime.apiKey,
    commercialPreset: prep.runtime.commercialPreset,
    targetSection,
    instruction,
    sections: prep.sections,
    job: prep.job,
  });

  const now = new Date().toISOString();
  const userMessage: ResumeChatMessage = {
    id: `msg_u_${crypto.randomBytes(6).toString('hex')}`,
    role: 'user',
    targetSection,
    message: instruction,
    createdAt: now,
  };

  const assistantMessage: ResumeChatMessage = {
    id: `msg_a_${crypto.randomBytes(6).toString('hex')}`,
    role: 'assistant',
    targetSection,
    message: ollamaResult.suggestion.rationale,
    suggestedEdit: ollamaResult.suggestion,
    applied: false,
    fallbackUsed: ollamaResult.fallbackUsed,
    createdAt: new Date().toISOString(),
  };

  const tailoredResume = await store.update((draft) => {
    const job = draft.jobs.find((j) => j.id === jobId);
    if (!job) {
      throw new HttpError(404, `Job not found: ${jobId}`, 'JOB_NOT_FOUND');
    }

    let current = draft.tailoredResumes[jobId];
    if (!current) {
      current = createInitialTailoredResume(jobId, draft.masterResume);
    } else {
      ensureInitialVersionInvariant(current, draft.masterResume.title);
    }

    const updated: TailoredResume = {
      ...current,
      chatHistory: [...current.chatHistory, userMessage, assistantMessage],
      updatedAt: assistantMessage.createdAt,
    };
    draft.tailoredResumes[jobId] = updated;
    return updated;
  });

  return {
    fallbackUsed: ollamaResult.fallbackUsed,
    ...(ollamaResult.warning ? { warning: ollamaResult.warning } : {}),
    suggestion: ollamaResult.suggestion,
    chatEntry: assistantMessage,
    tailoredResume,
  };
}

export async function applyTailoredSuggestion(
  store: JsonStore,
  jobId: string,
  input: ApplySuggestionInput,
): Promise<TailoredResume> {
  if (!input.suggestedEdit && !input.chatMessageId) {
    throw new HttpError(
      400,
      'Either suggestedEdit or chatMessageId is required',
      'VALIDATION_ERROR',
    );
  }

  let prevalidatedEdit: SuggestedSectionEdit | null = null;
  if (input.suggestedEdit !== undefined) {
    if (
      typeof input.suggestedEdit !== 'object' ||
      input.suggestedEdit === null ||
      Array.isArray(input.suggestedEdit)
    ) {
      throw new HttpError(400, 'suggestedEdit must be an object', 'VALIDATION_ERROR');
    }
    if (!isValidResumeSectionKey(input.suggestedEdit.targetSection)) {
      throw new HttpError(
        400,
        `Invalid targetSection: ${String(input.suggestedEdit.targetSection)}`,
        'INVALID_TARGET_SECTION',
      );
    }
    const validation = validateProposedValue(
      input.suggestedEdit.targetSection,
      input.suggestedEdit.proposedValue,
    );
    if (!validation.valid) {
      throw new HttpError(400, validation.error, 'INVALID_PROPOSED_VALUE');
    }
    prevalidatedEdit = {
      targetSection: input.suggestedEdit.targetSection,
      rationale:
        typeof input.suggestedEdit.rationale === 'string' &&
        input.suggestedEdit.rationale.trim()
          ? input.suggestedEdit.rationale.trim()
          : `Applied edit to ${input.suggestedEdit.targetSection}`,
      previewText:
        typeof input.suggestedEdit.previewText === 'string' &&
        input.suggestedEdit.previewText.trim()
          ? input.suggestedEdit.previewText.trim()
          : formatProposedValuePreview(input.suggestedEdit.targetSection, validation.value),
      proposedValue: validation.value,
    };
  }

  return store.update((draft) => {
    const job = draft.jobs.find((j) => j.id === jobId);
    if (!job) {
      throw new HttpError(404, `Job not found: ${jobId}`, 'JOB_NOT_FOUND');
    }

    let current = draft.tailoredResumes[jobId];
    if (!current) {
      current = createInitialTailoredResume(jobId, draft.masterResume);
    } else {
      ensureInitialVersionInvariant(current, draft.masterResume.title);
    }

    let editToApply = prevalidatedEdit;
    const chatHistory = current.chatHistory.map((entry) => ({ ...entry }));

    if (input.chatMessageId) {
      const targetMsg = chatHistory.find((entry) => entry.id === input.chatMessageId);
      if (!targetMsg) {
        if (!editToApply) {
          throw new HttpError(
            404,
            `Chat message not found: ${input.chatMessageId}`,
            'CHAT_MESSAGE_NOT_FOUND',
          );
        }
      } else {
        if (!editToApply) {
          if (!targetMsg.suggestedEdit) {
            throw new HttpError(
              400,
              `Chat message ${input.chatMessageId} does not contain a suggestedEdit`,
              'VALIDATION_ERROR',
            );
          }
          if (!isValidResumeSectionKey(targetMsg.suggestedEdit.targetSection)) {
            throw new HttpError(
              400,
              `Invalid targetSection on chat message`,
              'INVALID_TARGET_SECTION',
            );
          }
          const validation = validateProposedValue(
            targetMsg.suggestedEdit.targetSection,
            targetMsg.suggestedEdit.proposedValue,
          );
          if (!validation.valid) {
            throw new HttpError(400, validation.error, 'INVALID_PROPOSED_VALUE');
          }
          editToApply = {
            ...targetMsg.suggestedEdit,
            proposedValue: validation.value,
          };
        }
        targetMsg.applied = true;
      }
    }

    if (!editToApply) {
      throw new HttpError(400, 'No valid suggestedEdit found to apply', 'VALIDATION_ERROR');
    }

    const now = new Date().toISOString();
    const nextSections = cloneResumeSections(current.sections);
    assignSectionValue(nextSections, editToApply.targetSection, editToApply.proposedValue);

    const nextRawText = renderResumeText(nextSections, draft.masterResume.title);
    const nextVersion = current.version + 1;

    const snapshot: TailoredResumeVersion = {
      version: nextVersion,
      savedAt: now,
      note: input.note?.trim() || `Applied suggestion to ${editToApply.targetSection}`,
      sections: cloneResumeSections(nextSections),
      rawText: nextRawText,
    };

    const updated: TailoredResume = {
      ...current,
      version: nextVersion,
      sections: nextSections,
      rawText: nextRawText,
      versions: [...current.versions, snapshot],
      chatHistory,
      updatedAt: now,
    };

    draft.tailoredResumes[jobId] = updated;
    return updated;
  });
}
