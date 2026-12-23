import {
  CURATED_KEYWORDS,
  SKILL_ALIASES,
  normalizeSkillToken,
  renderResumeText,
} from '../../shared/constants.js';
import type {
  JobPosting,
  MasterResume,
  MatchBreakdown,
  MatchDimensions,
  ResumeSections,
} from '../../shared/types.js';

const STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'as',
  'at',
  'be',
  'by',
  'for',
  'from',
  'in',
  'into',
  'is',
  'of',
  'on',
  'or',
  'our',
  'the',
  'to',
  'we',
  'with',
  'you',
  'your',
]);

const ALL_KNOWN_ALIASES = Array.from(
  new Set([...Object.keys(SKILL_ALIASES), ...CURATED_KEYWORDS]),
).sort((a, b) => b.length - a.length);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const TOKEN_PATTERNS = ALL_KNOWN_ALIASES.map((raw) => ({
  canonical: normalizeSkillToken(raw),
  regex: new RegExp(`(?:^|[^a-z0-9_+#.])${escapeRegex(raw)}(?:$|[^a-z0-9_+#.]|\\.(?:\\s|$))`, 'i'),
}));

export function extractSkillsFromText(text: string): string[] {
  if (!text || !text.trim()) return [];
  const found: string[] = [];
  const seen = new Set<string>();

  for (const { canonical, regex } of TOKEN_PATTERNS) {
    if (!seen.has(canonical) && regex.test(text)) {
      seen.add(canonical);
      found.push(canonical);
    }
  }

  return found;
}

function dedupeNormalized(items: string[] | undefined): string[] {
  if (!items || items.length === 0) return [];
  const seen = new Set<string>();
  const result: string[] = [];

  for (const raw of items) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const norm = normalizeSkillToken(trimmed);
    if (!seen.has(norm)) {
      seen.add(norm);
      result.push(norm);
    }
  }

  return result;
}

function tokenizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9+#.]+/)
    .map((t) => t.replace(/^\.+|\.+$/g, ''))
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t))
    .map((t) => normalizeSkillToken(t));
}

export function collectCandidateTokens(resume: MasterResume | ResumeSections): {
  skillSet: Set<string>;
  wordSet: Set<string>;
} {
  const skillSet = new Set<string>();

  for (const skill of resume.skills ?? []) {
    const trimmed = skill.trim();
    if (!trimmed) continue;
    skillSet.add(normalizeSkillToken(trimmed));
    for (const extracted of extractSkillsFromText(trimmed)) {
      skillSet.add(extracted);
    }
  }

  const combinedParts = [
    resume.summary ?? '',
    ...(resume.experience ?? []).flatMap((e) => [e.role, e.company, ...(e.bullets ?? [])]),
    ...(resume.projects ?? []).flatMap((p) => [p.name, p.description, ...(p.technologies ?? [])]),
    ...(resume.education ?? []).flatMap((e) => [e.degree, e.field ?? '', e.institution]),
    ...(resume.certifications ?? []),
    'rawText' in resume && resume.rawText ? resume.rawText : renderResumeText(resume),
  ];

  const combinedText = combinedParts.join(' ');
  for (const extracted of extractSkillsFromText(combinedText)) {
    skillSet.add(extracted);
  }

  const wordSet = new Set<string>([...skillSet, ...tokenizeWords(combinedText)]);

  return { skillSet, wordSet };
}

const MONTH_INDEX: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  sept: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

function parseResumeMonthYear(raw?: string): number | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim().toLowerCase();
  if (/present|current|now/i.test(trimmed)) {
    const now = new Date();
    return now.getFullYear() * 12 + now.getMonth();
  }
  const mMatch = trimmed.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+(\d{4})\b/i);
  if (mMatch) {
    const month = MONTH_INDEX[mMatch[1].toLowerCase()] ?? 0;
    return Number.parseInt(mMatch[2], 10) * 12 + month;
  }
  const yMatch = trimmed.match(/\b(19\d{2}|20\d{2})\b/);
  if (yMatch) {
    return Number.parseInt(yMatch[1], 10) * 12 + 6;
  }
  return null;
}

function estimateResumeExperienceYears(resume: MasterResume | ResumeSections): number {
  let totalMonths = 0;
  for (const exp of resume.experience ?? []) {
    const start = parseResumeMonthYear(exp.startDate);
    const end = parseResumeMonthYear(exp.endDate) ?? parseResumeMonthYear('Present');
    if (start !== null && end !== null && end >= start) {
      totalMonths += Math.max(1, Math.min(120, end - start));
    } else {
      totalMonths += 6;
    }
  }
  return Number((totalMonths / 12).toFixed(1));
}

function computeExperienceDimension(
  resume: MasterResume | ResumeSections,
  job: Pick<JobPosting, 'title' | 'description' | 'structuredDetails'>,
): { score: number; gap?: string } {
  const candidateYears = estimateResumeExperienceYears(resume);
  const ext = job.structuredDetails?.extractedRequirements;
  let yearsReq = ext?.yearsRequired ?? null;
  if (yearsReq === null) {
    const m = `${job.title ?? ''} ${job.description ?? ''}`.match(
      /\b(\d{1,2})\s*(?:\+|to|-|–)?\s*(?:\d{1,2})?\s+years?\s+(?:of\s+)?(?:experience|relevant|professional|software|engineering|work)/i,
    );
    if (m?.[1]) yearsReq = Number.parseInt(m[1], 10);
  }
  const seniority = ext?.seniorityLevel ?? (/\b(?:senior|sr\.?|lead|staff|principal)\b/i.test(job.title ?? '') ? 'senior' : /\b(?:intern|new grad|entry|junior|associate)\b/i.test(`${job.title ?? ''} ${(job.description ?? '').slice(0, 400)}`) ? 'new-grad' : 'unknown');

  if (yearsReq === 0 || seniority === 'intern' || seniority === 'new-grad' || seniority === 'junior') {
    const sc = candidateYears >= 0.5 ? 95 : 85;
    return { score: sc };
  }
  if (yearsReq !== null && yearsReq > 0) {
    if (candidateYears >= yearsReq) return { score: 96 };
    const ratio = candidateYears / yearsReq;
    const sc = Math.max(35, Math.min(92, Math.round(40 + ratio * 55)));
    return {
      score: sc,
      gap: `Role asks for ${yearsReq}+ yrs experience; resume shows ~${candidateYears} yrs — highlight production impact & ownership.`,
    };
  }
  if (seniority === 'senior' || seniority === 'staff') {
    const sc = candidateYears >= 4 ? 92 : Math.max(45, Math.round(45 + candidateYears * 11));
    return {
      score: sc,
      ...(sc < 75
        ? { gap: `Senior-level title; emphasize architecture, leadership, and measurable scale (~${candidateYears} yrs shown).` }
        : {}),
    };
  }
  return { score: Math.min(94, Math.max(70, Math.round(70 + candidateYears * 8))) };
}

function computeEducationDimension(
  resume: MasterResume | ResumeSections,
  job: Pick<JobPosting, 'title' | 'description' | 'structuredDetails'>,
): { score: number; gap?: string } {
  const edus = resume.education ?? [];
  if (edus.length === 0) {
    return { score: 50, gap: 'No education entry detected on resume.' };
  }
  const eduText = edus.map((e) => `${e.degree} ${e.field ?? ''} ${e.institution}`).join(' ').toLowerCase();
  const hasPhd = /\b(?:ph\.?d|doctorate)\b/i.test(eduText);
  const hasMasters = hasPhd || /\b(?:master|m\.?s\.?\b|m\.?sc)\b/i.test(eduText);
  const hasBachelors = hasMasters || /\b(?:bachelor|b\.?s\.?\b|b\.?sc|computer science|engineering)\b/i.test(eduText);

  const reqEdu =
    job.structuredDetails?.extractedRequirements?.educationRequirement ??
    (/\b(?:ph\.?d|doctorate)\b/i.test(job.description ?? '') && !/\bbachelor/i.test(job.description ?? '')
      ? 'phd'
      : /\b(?:master'?s|m\.?sc)\b/i.test(job.description ?? '') && !/\bbachelor/i.test(job.description ?? '')
        ? 'masters'
        : /\b(?:bachelor|b\.?s\.?\b|b\.?sc|degree)\b/i.test(job.description ?? '')
          ? 'bachelors'
          : 'unknown');

  if (reqEdu === 'phd' && !hasPhd) {
    return { score: 65, gap: 'Role prefers a PhD; highlight research publications and graduate-level projects.' };
  }
  if (reqEdu === 'masters' && !hasMasters) {
    return { score: 78, gap: 'Role prefers a Master’s degree; highlight research and advanced coursework.' };
  }
  if (hasBachelors) {
    return { score: 96 };
  }
  return { score: 82 };
}

export function computeMatch(
  resume: MasterResume | ResumeSections,
  job: Pick<JobPosting, 'title' | 'description' | 'requiredSkills' | 'preferredSkills' | 'structuredDetails'>,
): MatchBreakdown {
  const { skillSet, wordSet } = collectCandidateTokens(resume);
  const ext = job.structuredDetails?.extractedRequirements;

  const reqSkills = dedupeNormalized([
    ...(job.requiredSkills ?? []),
    ...(ext?.requiredSkills ?? []),
  ]);
  const reqSet = new Set(reqSkills);
  const prefSkills = dedupeNormalized([
    ...(job.preferredSkills ?? []),
    ...(ext?.preferredSkills ?? []),
    ...(ext?.domainKeywords ?? []),
  ]).filter((s) => !reqSet.has(s));

  const descKeywords = extractSkillsFromText(`${job.title ?? ''} ${job.description ?? ''}`);

  const allJobSkills = Array.from(new Set([...reqSkills, ...prefSkills]));
  const matchedSkills = allJobSkills.filter((s) => skillSet.has(s));
  const missingSkills = allJobSkills.filter((s) => !skillSet.has(s));

  const allKeywords = Array.from(new Set([...allJobSkills, ...descKeywords]));
  const matchedKeywords = allKeywords.filter((k) => skillSet.has(k));
  const missingKeywords = allKeywords.filter((k) => !skillSet.has(k));

  const keywordCoverage =
    allKeywords.length > 0
      ? Number((matchedKeywords.length / allKeywords.length).toFixed(4))
      : 0;

  const prefAndKeywords = Array.from(
    new Set([
      ...prefSkills,
      ...descKeywords.filter((k) => !reqSet.has(k)),
    ]),
  );

  const matchedReqCount = reqSkills.filter((s) => skillSet.has(s)).length;
  const matchedPrefAndKwCount = prefAndKeywords.filter((k) => skillSet.has(k)).length;

  const titleTokens = Array.from(
    new Set([
      ...extractSkillsFromText(job.title ?? ''),
      ...tokenizeWords(job.title ?? ''),
    ]),
  );
  const matchedTitleCount = titleTokens.filter(
    (t) => skillSet.has(t) || wordSet.has(t),
  ).length;

  const titleRatio = titleTokens.length > 0 ? matchedTitleCount / titleTokens.length : 0;

  let rawScore = 0;
  if (reqSkills.length > 0) {
    const reqRatio = matchedReqCount / reqSkills.length;
    const prefAndKeywordRatio =
      prefAndKeywords.length > 0 ? matchedPrefAndKwCount / prefAndKeywords.length : reqRatio;
    rawScore = 55 * reqRatio + 30 * prefAndKeywordRatio + 15 * titleRatio;
  } else if (prefAndKeywords.length > 0) {
    const prefAndKeywordRatio = matchedPrefAndKwCount / prefAndKeywords.length;
    rawScore = 85 * prefAndKeywordRatio + 15 * titleRatio;
  } else {
    rawScore = 15 * titleRatio;
  }

  const score = Math.max(0, Math.min(100, Math.round(rawScore)));

  // Compute 4-dimension local breakdown (Skills, Experience Level, Education Match, Bullet Alignment)
  const bulletCorpus = [
    ...(resume.experience ?? []).flatMap((e) => [e.role, ...(e.bullets ?? [])]),
    ...(resume.projects ?? []).flatMap((p) => [p.name, p.description, ...(p.technologies ?? [])]),
  ].join(' ');
  const bulletTokens = new Set<string>([
    ...extractSkillsFromText(bulletCorpus),
    ...tokenizeWords(bulletCorpus),
  ]);
  const targetBulletTerms = allKeywords.length > 0 ? allKeywords : titleTokens;
  const bulletMatchedCount = targetBulletTerms.filter((t) => bulletTokens.has(t)).length;
  const bulletAlignment =
    targetBulletTerms.length > 0
      ? Math.max(0, Math.min(100, Math.round((bulletMatchedCount / targetBulletTerms.length) * 100)))
      : score;

  const skillDimScore =
    allJobSkills.length > 0
      ? Math.round((matchedSkills.length / allJobSkills.length) * 100)
      : Math.round(keywordCoverage * 100);
  const expDim = computeExperienceDimension(resume, job);
  const eduDim = computeEducationDimension(resume, job);

  const gaps: string[] = [];
  if (missingSkills.length > 0) {
    gaps.push(`Missing ${missingSkills.length} target skill(s): ${missingSkills.slice(0, 6).join(', ')}`);
  }
  if (expDim.gap) gaps.push(expDim.gap);
  if (eduDim.gap) gaps.push(eduDim.gap);
  if (bulletAlignment < 55 && targetBulletTerms.length > 0) {
    gaps.push(`Only ${bulletAlignment}% of role keywords appear in Experience/Project bullets — weave core skills into bullet points.`);
  }

  const dimensions: MatchDimensions = {
    skills: skillDimScore,
    experienceLevel: expDim.score,
    educationMatch: eduDim.score,
    bulletAlignment,
    gaps,
  };

  const parts: string[] = [];
  if (reqSkills.length > 0) {
    parts.push(`Matched ${matchedReqCount}/${reqSkills.length} required skills`);
  } else {
    parts.push(`Matched ${matchedKeywords.length}/${allKeywords.length} detected keywords`);
  }
  if (missingSkills.length > 0) {
    parts.push(`Missing skills: ${missingSkills.slice(0, 5).join(', ')}`);
  }
  parts.push(`Keyword coverage: ${Math.round(keywordCoverage * 100)}%`);

  return {
    score,
    matchedSkills,
    missingSkills,
    matchedKeywords,
    missingKeywords,
    keywordCoverage,
    explanation: parts.join('. ') + '.',
    dimensions,
  };
}

export function rankJobs(jobs: JobPosting[]): JobPosting[] {
  return [...jobs].sort((a, b) => {
    if (b.match.score !== a.match.score) {
      return b.match.score - a.match.score;
    }
    const discCmp = b.discoveredAt.localeCompare(a.discoveredAt);
    if (discCmp !== 0) {
      return discCmp;
    }
    return a.id.localeCompare(b.id);
  });
}
