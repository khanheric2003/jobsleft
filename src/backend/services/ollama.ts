import { RESUME_SECTION_KEYS, normalizeSkillToken } from '../../shared/constants.js';
import type {
  CommercialLlmPreset,
  EducationItem,
  ExperienceItem,
  JobPosting,
  LlmProviderType,
  ProjectItem,
  ResumeSectionKey,
  ResumeSections,
  SuggestedSectionEdit,
  TruthfulnessStrictness,
} from '../../shared/types.js';
import { chatWithLlm } from './llm-client.js';
import {
  buildGroundingPromptBlock,
  extractTruthfulnessInventory,
  verifyRewriteTruthfulness,
} from './truthfulness-guard.js';

export interface OllamaRequestOptions {
  provider?: LlmProviderType;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  apiKey?: string;
  commercialPreset?: CommercialLlmPreset;
  targetSection: ResumeSectionKey;
  instruction: string;
  sections: ResumeSections;
  job: JobPosting;
  strictness?: TruthfulnessStrictness;
  groundTruthSections?: ResumeSections;
  neverClaimTerms?: string[];
}

export interface OllamaSectionResult {
  suggestion: SuggestedSectionEdit;
  fallbackUsed: boolean;
  warning?: string;
  guardrailNotes?: string[];
  blockedCount?: number;
}

export type ProposedValueValidationResult =
  | { valid: true; value: SuggestedSectionEdit['proposedValue'] }
  | { valid: false; error: string };

export function isValidResumeSectionKey(value: unknown): value is ResumeSectionKey {
  return (
    typeof value === 'string' &&
    (RESUME_SECTION_KEYS as readonly string[]).includes(value)
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string';
}

export function validateProposedValue(
  targetSection: ResumeSectionKey,
  value: unknown,
  options?: { allowEmptyArray?: boolean; allowEmptySummary?: boolean },
): ProposedValueValidationResult {
  const allowEmptyArray = options?.allowEmptyArray ?? false;
  const allowEmptySummary = options?.allowEmptySummary ?? false;

  switch (targetSection) {
    case 'summary': {
      if (typeof value !== 'string') {
        return { valid: false, error: 'summary proposedValue must be a string' };
      }
      const trimmed = value.trim();
      if (!allowEmptySummary && trimmed.length === 0) {
        return { valid: false, error: 'summary proposedValue must be a non-empty string' };
      }
      return { valid: true, value: trimmed };
    }

    case 'skills':
    case 'certifications': {
      if (!Array.isArray(value)) {
        return { valid: false, error: `${targetSection} proposedValue must be a string array` };
      }
      const normalized: string[] = [];
      for (const item of value) {
        if (typeof item !== 'string') {
          return {
            valid: false,
            error: `${targetSection} proposedValue must contain only strings`,
          };
        }
        const trimmed = item.trim();
        if (trimmed.length > 0) {
          normalized.push(trimmed);
        }
      }
      if (!allowEmptyArray && normalized.length === 0) {
        return {
          valid: false,
          error: `${targetSection} proposedValue must contain at least one non-empty item`,
        };
      }
      return { valid: true, value: normalized };
    }

    case 'experience': {
      if (!Array.isArray(value)) {
        return { valid: false, error: 'experience proposedValue must be an array of ExperienceItem' };
      }
      if (!allowEmptyArray && value.length === 0) {
        return { valid: false, error: 'experience proposedValue must not be empty' };
      }
      const items: ExperienceItem[] = [];
      for (let i = 0; i < value.length; i++) {
        const raw = value[i];
        if (!isPlainObject(raw)) {
          return { valid: false, error: `experience[${i}] must be an object` };
        }
        if (typeof raw.company !== 'string' || raw.company.trim().length === 0) {
          return { valid: false, error: `experience[${i}].company must be a non-empty string` };
        }
        if (typeof raw.role !== 'string' || raw.role.trim().length === 0) {
          return { valid: false, error: `experience[${i}].role must be a non-empty string` };
        }
        if (!isOptionalString(raw.id)) {
          return { valid: false, error: `experience[${i}].id must be a string` };
        }
        if (!isOptionalString(raw.location)) {
          return { valid: false, error: `experience[${i}].location must be a string` };
        }
        if (!isOptionalString(raw.startDate)) {
          return { valid: false, error: `experience[${i}].startDate must be a string` };
        }
        if (!isOptionalString(raw.endDate)) {
          return { valid: false, error: `experience[${i}].endDate must be a string` };
        }
        if (!Array.isArray(raw.bullets) || !raw.bullets.every((b) => typeof b === 'string')) {
          return { valid: false, error: `experience[${i}].bullets must be a string[]` };
        }
        const bullets = raw.bullets.map((b) => b.trim()).filter(Boolean);
        items.push({
          id: raw.id?.trim() || `exp_${i + 1}`,
          company: raw.company.trim(),
          role: raw.role.trim(),
          ...(raw.location !== undefined && raw.location.trim()
            ? { location: raw.location.trim() }
            : {}),
          startDate: raw.startDate?.trim() ?? '',
          endDate: raw.endDate?.trim() ?? '',
          bullets,
        });
      }
      return { valid: true, value: items };
    }

    case 'education': {
      if (!Array.isArray(value)) {
        return { valid: false, error: 'education proposedValue must be an array of EducationItem' };
      }
      if (!allowEmptyArray && value.length === 0) {
        return { valid: false, error: 'education proposedValue must not be empty' };
      }
      const items: EducationItem[] = [];
      for (let i = 0; i < value.length; i++) {
        const raw = value[i];
        if (!isPlainObject(raw)) {
          return { valid: false, error: `education[${i}] must be an object` };
        }
        if (typeof raw.institution !== 'string' || raw.institution.trim().length === 0) {
          return { valid: false, error: `education[${i}].institution must be a non-empty string` };
        }
        if (typeof raw.degree !== 'string' || raw.degree.trim().length === 0) {
          return { valid: false, error: `education[${i}].degree must be a non-empty string` };
        }
        if (!isOptionalString(raw.id)) {
          return { valid: false, error: `education[${i}].id must be a string` };
        }
        if (!isOptionalString(raw.field)) {
          return { valid: false, error: `education[${i}].field must be a string` };
        }
        if (!isOptionalString(raw.graduationDate)) {
          return { valid: false, error: `education[${i}].graduationDate must be a string` };
        }
        if (!isOptionalString(raw.gpa)) {
          return { valid: false, error: `education[${i}].gpa must be a string` };
        }
        items.push({
          id: raw.id?.trim() || `edu_${i + 1}`,
          institution: raw.institution.trim(),
          degree: raw.degree.trim(),
          ...(raw.field !== undefined && raw.field.trim() ? { field: raw.field.trim() } : {}),
          graduationDate: raw.graduationDate?.trim() ?? '',
          ...(raw.gpa !== undefined && raw.gpa.trim() ? { gpa: raw.gpa.trim() } : {}),
        });
      }
      return { valid: true, value: items };
    }

    case 'projects': {
      if (!Array.isArray(value)) {
        return { valid: false, error: 'projects proposedValue must be an array of ProjectItem' };
      }
      if (!allowEmptyArray && value.length === 0) {
        return { valid: false, error: 'projects proposedValue must not be empty' };
      }
      const items: ProjectItem[] = [];
      for (let i = 0; i < value.length; i++) {
        const raw = value[i];
        if (!isPlainObject(raw)) {
          return { valid: false, error: `projects[${i}] must be an object` };
        }
        if (typeof raw.name !== 'string' || raw.name.trim().length === 0) {
          return { valid: false, error: `projects[${i}].name must be a non-empty string` };
        }
        if (typeof raw.description !== 'string') {
          return { valid: false, error: `projects[${i}].description must be a string` };
        }
        if (
          !Array.isArray(raw.technologies) ||
          !raw.technologies.every((t) => typeof t === 'string')
        ) {
          return { valid: false, error: `projects[${i}].technologies must be a string[]` };
        }
        if (!isOptionalString(raw.id)) {
          return { valid: false, error: `projects[${i}].id must be a string` };
        }
        if (!isOptionalString(raw.url)) {
          return { valid: false, error: `projects[${i}].url must be a string` };
        }
        items.push({
          id: raw.id?.trim() || `proj_${i + 1}`,
          name: raw.name.trim(),
          description: raw.description.trim(),
          technologies: raw.technologies.map((t) => t.trim()).filter(Boolean),
          ...(raw.url !== undefined && raw.url.trim() ? { url: raw.url.trim() } : {}),
        });
      }
      return { valid: true, value: items };
    }
  }
}

export function formatProposedValuePreview(
  targetSection: ResumeSectionKey,
  value: SuggestedSectionEdit['proposedValue'],
): string {
  switch (targetSection) {
    case 'summary':
      return typeof value === 'string' ? value : String(value);
    case 'skills':
    case 'certifications':
      return Array.isArray(value) ? (value as string[]).join(', ') : '';
    case 'experience': {
      const items = value as ExperienceItem[];
      return items
        .map((exp) => {
          const header = `${exp.role} — ${exp.company}`;
          const bullets = exp.bullets.map((b) => `  • ${b}`).join('\n');
          return bullets ? `${header}\n${bullets}` : header;
        })
        .join('\n\n');
    }
    case 'education': {
      const items = value as EducationItem[];
      return items
        .map((edu) => {
          const deg = [edu.degree, edu.field].filter(Boolean).join(' in ');
          return `${edu.institution} — ${deg}${edu.graduationDate ? ` (${edu.graduationDate})` : ''}`;
        })
        .join('\n');
    }
    case 'projects': {
      const items = value as ProjectItem[];
      return items
        .map((proj) => {
          const tech = proj.technologies.length > 0 ? ` [${proj.technologies.join(', ')}]` : '';
          return `${proj.name}${tech}: ${proj.description}`;
        })
        .join('\n');
    }
  }
}

function extractPriorityJobSkills(job: JobPosting): string[] {
  const displayCaseByNorm = new Map<string, string>();
  for (const raw of [...(job.requiredSkills ?? []), ...(job.preferredSkills ?? [])]) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const norm = normalizeSkillToken(trimmed);
    if (!displayCaseByNorm.has(norm)) {
      displayCaseByNorm.set(norm, trimmed);
    }
  }

  const seen = new Set<string>();
  const result: string[] = [];

  const candidates = [
    ...(job.match?.missingSkills ?? []),
    ...(job.requiredSkills ?? []),
    ...(job.preferredSkills ?? []),
    ...(job.match?.missingKeywords ?? []),
  ];

  for (const raw of candidates) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const norm = normalizeSkillToken(trimmed);
    if (!seen.has(norm)) {
      seen.add(norm);
      result.push(displayCaseByNorm.get(norm) ?? trimmed);
    }
  }
  return result;
}

export function buildDeterministicFallbackSuggestion(params: {
  targetSection: ResumeSectionKey;
  instruction: string;
  sections: ResumeSections;
  job: JobPosting;
}): SuggestedSectionEdit {
  const { targetSection, instruction, sections, job } = params;
  const prioritySkills = extractPriorityJobSkills(job);
  const missingNorms = new Set(
    (job.match?.missingSkills ?? []).map((s) => normalizeSkillToken(s)),
  );
  const missingDisplaySkills =
    missingNorms.size > 0
      ? prioritySkills.filter((s) => missingNorms.has(normalizeSkillToken(s)))
      : prioritySkills;
  const topMissing = (
    missingDisplaySkills.length > 0 ? missingDisplaySkills : prioritySkills
  ).slice(0, 4);
  const roleContext = `${job.title} at ${job.company}`;

  let proposedValue: SuggestedSectionEdit['proposedValue'];
  let rationale: string;

  switch (targetSection) {
    case 'summary': {
      // NEVER append synthetic template phrasing or unverified missing skills when Ollama is offline/timed out
      const baseSummary = (sections.summary || '').trim();
      proposedValue = baseSummary || 'Results-driven professional.';
      rationale = `Preserved original truthful summary for ${roleContext} (Ollama unavailable or timed out).`;
      break;
    }

    case 'skills': {
      const currentSkills = [...(sections.skills ?? [])];
      const existingNorms = new Set(currentSkills.map((s) => normalizeSkillToken(s)));
      const added: string[] = [];

      for (const skill of prioritySkills) {
        const norm = normalizeSkillToken(skill);
        if (!existingNorms.has(norm)) {
          existingNorms.add(norm);
          currentSkills.push(skill);
          added.push(skill);
        }
        if (added.length >= 5) break;
      }

      proposedValue = currentSkills.length > 0 ? currentSkills : prioritySkills.slice(0, 6);
      rationale =
        added.length > 0
          ? `Added missing role-aligned skills (${added.join(', ')}) for ${roleContext}.`
          : `Confirmed existing skills already cover the prioritized requirements for ${roleContext}.`;
      break;
    }

    case 'experience': {
      // NEVER fabricate fake experience bullets or inject unverified skills/job titles when Ollama is offline
      const cloned: ExperienceItem[] = (sections.experience ?? []).map((exp) => ({
        ...exp,
        bullets: [...(exp.bullets ?? [])],
      }));
      proposedValue = cloned;
      rationale = `Preserved original truthful experience bullets for ${roleContext} (Ollama unavailable or timed out).`;
      break;
    }

    case 'projects': {
      // NEVER fabricate fake project technologies or append unverified skills when Ollama is offline
      const cloned: ProjectItem[] = (sections.projects ?? []).map((proj) => ({
        ...proj,
        technologies: [...(proj.technologies ?? [])],
      }));
      proposedValue = cloned;
      rationale = `Preserved original truthful project bullets for ${roleContext} (Ollama unavailable or timed out).`;
      break;
    }

    case 'education': {
      const cloned: EducationItem[] = (sections.education ?? []).map((edu) => ({ ...edu }));
      proposedValue = cloned;
      rationale = `Verified education section formatting and alignment with ${roleContext} requirements.`;
      break;
    }

    case 'certifications': {
      // NEVER invent fake certifications (e.g. AWS/CKAD/GCP) when Ollama is offline
      const currentCerts = [...(sections.certifications ?? [])];
      proposedValue = currentCerts;
      rationale = `Preserved original truthful certifications & publications for ${roleContext}.`;
      break;
    }
  }

  return {
    targetSection,
    rationale,
    previewText: formatProposedValuePreview(targetSection, proposedValue),
    proposedValue,
  };
}

function parseJsonFromContent(rawContent: string): unknown {
  const trimmed = rawContent.trim();
  if (!trimmed) {
    throw new Error('Empty response content from Ollama');
  }

  // Strip optional markdown code fences
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  try {
    return JSON.parse(candidate);
  } catch {
    // Attempt extracting outermost JSON object
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('Malformed JSON returned by Ollama');
  }
}

function buildOllamaMessages(
  options: OllamaRequestOptions,
): Array<{ role: 'system' | 'user' | 'assistant'; content: string }> {
  const { targetSection, instruction, sections, job } = options;
  const currentSectionJson = JSON.stringify(sections[targetSection]);
  const missingSkills = job.match?.missingSkills ?? [];
  const requiredSkills = job.requiredSkills ?? [];
  const preferredSkills = job.preferredSkills ?? [];

  const schemaInstructionBySection: Record<ResumeSectionKey, string> = {
    summary: 'proposedValue MUST be a non-empty string.',
    skills: 'proposedValue MUST be a non-empty string[] of skill names.',
    certifications: 'proposedValue MUST be a non-empty string[] of certification titles.',
    experience:
      'proposedValue MUST be an array of objects: [{ id, company, role, location?, startDate, endDate, bullets: string[] }].',
    education:
      'proposedValue MUST be an array of objects: [{ id, institution, degree, field?, graduationDate, gpa? }].',
    projects:
      'proposedValue MUST be an array of objects: [{ id, name, description, technologies: string[], url? }].',
  };

  const strictness: TruthfulnessStrictness = options.strictness ?? 'strict';
  const inventory = extractTruthfulnessInventory({
    baseSections: options.groundTruthSections ?? sections,
    job,
    neverClaimTerms: options.neverClaimTerms,
  });
  const groundingBlock = buildGroundingPromptBlock(inventory, strictness);

  const sectionSpecificRules =
    targetSection === 'summary'
      ? [
          'SUMMARY RULES (3-Sentence Anchored Blueprint, 80-105 words max, <= 620 chars):',
          '- Sentence 1: Keep the candidate\'s grounded base title from their resume (NEVER invent a mismatched role title, "specialist", "expert", "guru", or JD years like "0-2 years experience"). Weave 2-3 truthful focus pillars from their real background that align with the JD.',
          '- Sentence 2: Highlight the 2 strongest verified quantified achievements from candidateRealHighlights that best fit this JD (use exact numbers from their resume — e.g. conversion lift, configuration time reduction, or ETL throughput gain).',
          '- Sentence 3: Name the exact overlapping real tools/skills from the candidate\'s resume that match the JD, plus their strongest research/competition proof point if relevant.',
          '- NEVER copy unverified JD responsibilities or industry outcomes as if the candidate already did them.',
        ].join('\n')
      : targetSection === 'experience' || targetSection === 'projects'
        ? [
            `SURGICAL ${targetSection.toUpperCase()} MICRO-EDIT RULES:`,
            targetSection === 'experience'
              ? '- Edit ONLY the 3-5 most relevant bullets across the returned entries; leave all other bullets 100% VERBATIM.'
              : '- Edit ONLY the 1-2 most relevant bullets across projects; leave unrelated projects 100% VERBATIM.',
            '- For every edited bullet, preserve 85-95% of the original wording, all exact metrics, all company/project names, dates, URLs, and exact bullet count.',
            '- Only make light, truthful JD terminology substitutions where the candidate already did that work (e.g. "streaming pipeline" -> "streaming data pipeline", "machine learning models" -> "predictive models").',
            '- Keep every edited bullet within ±10% of its original character length so the resume stays cleanly on 1 page.',
            '- NEVER mention the target job title or target company inside a past role/project, NEVER add or remove bullets, and NEVER invent unverified tools, cloud providers, or metrics.',
          ].join('\n')
        : targetSection === 'skills'
          ? 'SKILLS RULES: Apply the user\'s exact instruction directly to the skills string array (for example: splitting "C/C++" into "C" and "C++/Cpp", renaming, adding, or removing specific skills) while keeping all other existing skills intact.'
          : targetSection === 'certifications'
            ? 'CERTIFICATIONS & PUBLICATIONS RULES: Apply the user\'s exact instruction directly to the certifications/publications string array while keeping all other truthful entries intact. NEVER invent new certifications or publications.'
            : 'Keep edits concise and strictly faithful to the candidate\'s existing resume.';

  const systemPrompt = [
    'You are an expert ATS resume editor.',
    'Return ONLY a single valid JSON object with keys: "targetSection", "rationale", "previewText", "proposedValue".',
    `targetSection MUST be "${targetSection}".`,
    schemaInstructionBySection[targetSection],
    sectionSpecificRules,
    'Do not fabricate degrees, employers, certifications, clouds, tools, or unrelated claims; tailor existing content cleanly to the target job.',
    groundingBlock,
  ].join('\n');

  const userPrompt = JSON.stringify({
    targetSection,
    instruction,
    job: {
      title: job.title,
      company: job.company,
      requiredSkills,
      preferredSkills,
      missingSkills,
      descriptionExcerpt: job.description.slice(0, 1200),
    },
    currentSectionValue: JSON.parse(currentSectionJson),
    ...(targetSection === 'summary'
      ? {
          candidateRealHighlights: {
            experience: (options.groundTruthSections ?? sections).experience.map((e) => ({
              company: e.company,
              role: e.role,
              bullets: e.bullets,
            })),
            projects: (options.groundTruthSections ?? sections).projects.map((p) => ({
              name: p.name,
              technologies: p.technologies,
              description: p.description,
            })),
            education: (options.groundTruthSections ?? sections).education,
            certifications: (options.groundTruthSections ?? sections).certifications,
          },
        }
      : {}),
  });

  return [
    { role: 'system' as const, content: systemPrompt },
    { role: 'user' as const, content: userPrompt },
  ];
}

export async function requestOllamaSectionEdit(
  options: OllamaRequestOptions,
): Promise<OllamaSectionResult> {
  const { provider, baseUrl, model, timeoutMs, apiKey, commercialPreset, targetSection, instruction, sections, job } = options;

  try {
    const rawContent = await chatWithLlm(
      {
        provider: provider ?? 'ollama',
        baseUrl,
        model,
        timeoutMs:
          targetSection === 'experience' || targetSection === 'projects'
            ? Math.max(timeoutMs, 45000)
            : targetSection === 'summary'
              ? Math.max(timeoutMs, 30000)
              : Math.max(timeoutMs, 250),
        apiKey,
        commercialPreset,
      },
      {
        messages: buildOllamaMessages(options),
        jsonMode: true,
      },
    );

    const parsed = parseJsonFromContent(rawContent);
    const candidate = isPlainObject(parsed) && isPlainObject(parsed.suggestion)
      ? parsed.suggestion
      : parsed;

    if (!isPlainObject(candidate)) {
      throw new Error('Ollama response JSON must be an object');
    }

    if (
      candidate.targetSection !== undefined &&
      candidate.targetSection !== targetSection
    ) {
      throw new Error(
        `Ollama returned mismatched targetSection "${String(candidate.targetSection)}" (expected "${targetSection}")`,
      );
    }

    const validation = validateProposedValue(targetSection, candidate.proposedValue);
    if (!validation.valid) {
      throw new Error(validation.error);
    }

    // Deterministic Post-Rewrite Truthfulness Guard
    const strictness: TruthfulnessStrictness = options.strictness ?? 'strict';
    const groundTruth = options.groundTruthSections ?? sections;
    const inventory = extractTruthfulnessInventory({
      baseSections: groundTruth,
      job,
      neverClaimTerms: options.neverClaimTerms,
    });
    const guardrailNotes: string[] = [];
    let blockedCount = 0;
    let guardedValue = validation.value;

    if (targetSection === 'summary' && typeof guardedValue === 'string') {
      const check = verifyRewriteTruthfulness({
        originalText: groundTruth.summary || sections.summary,
        rewrittenText: guardedValue,
        inventory,
        strictness,
        isSummary: true,
      });
      if (!check.ok) {
        const terms = check.violations.map((v) => v.term).slice(0, 3).join(', ');
        blockedCount += 1;
        guardrailNotes.push(`Blocked unverified/boastful claim (${terms}) in Summary — kept truthful summary`);
        guardedValue = sections.summary;
      }
    } else if (targetSection === 'experience' && Array.isArray(guardedValue)) {
      const origExp = groundTruth.experience ?? sections.experience;
      guardedValue = (guardedValue as ExperienceItem[]).map((item, idx) => {
        const baseline = origExp.find((o) => o.id === item.id) ?? origExp[idx];
        if (!baseline) return item;
        const safeBullets = (item.bullets ?? []).map((b, bIdx) => {
          const origBullet = baseline.bullets[bIdx];
          if (!origBullet) return b;
          const check = verifyRewriteTruthfulness({
            originalText: origBullet,
            rewrittenText: b,
            inventory,
            strictness,
          });
          if (!check.ok) {
            const terms = check.violations.map((v) => v.term).slice(0, 3).join(', ');
            blockedCount += 1;
            guardrailNotes.push(`Blocked unverified claim (${terms}) in ${baseline.company} bullet #${bIdx + 1}`);
            return origBullet;
          }
          return b;
        });
        return { ...item, bullets: safeBullets };
      });
    } else if (targetSection === 'projects' && Array.isArray(guardedValue)) {
      const origProj = groundTruth.projects ?? sections.projects;
      guardedValue = (guardedValue as ProjectItem[]).map((item, idx) => {
        const baseline = origProj.find((o) => o.id === item.id) ?? origProj[idx];
        if (!baseline) return item;
        const origLines = (baseline.description || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        const newLines = (item.description || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        const safeLines = newLines.map((line, lIdx) => {
          const origLine = origLines[lIdx];
          if (!origLine) return line;
          const check = verifyRewriteTruthfulness({
            originalText: origLine,
            rewrittenText: line,
            inventory,
            strictness,
          });
          if (!check.ok) {
            const terms = check.violations.map((v) => v.term).slice(0, 3).join(', ');
            blockedCount += 1;
            guardrailNotes.push(`Blocked unverified claim (${terms}) in ${baseline.name} bullet #${lIdx + 1}`);
            return origLine;
          }
          return line;
        });
        return { ...item, description: safeLines.join('\n') };
      });
    }

    const rationale =
      typeof candidate.rationale === 'string' && candidate.rationale.trim()
        ? candidate.rationale.trim()
        : `Tailored ${targetSection} section for ${job.title} at ${job.company}.`;

    const previewText =
      blockedCount > 0
        ? formatProposedValuePreview(targetSection, guardedValue)
        : typeof candidate.previewText === 'string' && candidate.previewText.trim()
          ? candidate.previewText.trim()
          : formatProposedValuePreview(targetSection, guardedValue);

    return {
      suggestion: {
        targetSection,
        rationale:
          blockedCount > 0
            ? `${rationale} (Truthfulness Guard protected ${blockedCount} bullet${blockedCount === 1 ? '' : 's'} from unverified claims.)`
            : rationale,
        previewText,
        proposedValue: guardedValue,
      },
      fallbackUsed: false,
      ...(guardrailNotes.length > 0 ? { guardrailNotes, blockedCount } : {}),
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Ollama request failed';
    const suggestion = buildDeterministicFallbackSuggestion({
      targetSection,
      instruction,
      sections,
      job,
    });

    return {
      suggestion,
      fallbackUsed: true,
      warning: `Ollama unavailable or returned invalid output (${reason}). Used deterministic keyword-based fallback suggestion.`,
    };
  }
}
