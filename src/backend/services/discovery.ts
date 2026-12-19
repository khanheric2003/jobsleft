import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_DISCOVERY_SOURCES, HttpError, JOB_SOURCES } from '../../shared/constants.js';
import type {
  ApplicationRecord,
  AtsType,
  JobPosting,
  JobSource,
  JobStructuredDetails,
  RawJobInput,
  TailoredResume,
} from '../../shared/types.js';
import type { AppConfig } from '../config.js';
import type { JsonStore } from '../storage/json-store.js';
import { extractJobCodeFromUrl } from './live-discovery.js';
import { computeMatch, extractSkillsFromText, rankJobs } from './matcher.js';

export interface DiscoverJobsOptions {
  sources?: JobSource[];
  feeds?: Partial<Record<JobSource, RawJobInput[]>>;
  fixturesDir?: string;
}

export interface DiscoverJobsResult {
  ingestedCount: number;
  totalJobs: number;
  jobs: JobPosting[];
}

export interface SubmitManualJobInput {
  title?: string;
  company?: string;
  companyLogoUrl?: string;
  companyUrl?: string;
  url?: string;
  applyUrl?: string;
  description?: string;
  location?: string;
  remoteType?: 'remote' | 'hybrid' | 'onsite' | 'unknown';
  salaryRange?: string;
  requiredSkills?: string[];
  preferredSkills?: string[];
  atsType?: AtsType;
  source?: JobSource;
  structuredDetails?: JobStructuredDetails;
}

export interface ListJobsFilter {
  source?: string;
  minScore?: number;
  q?: string;
}

function inferRemoteType(
  location?: string,
  description?: string,
): 'remote' | 'hybrid' | 'onsite' | 'unknown' {
  const text = `${location ?? ''} ${description ?? ''}`.toLowerCase();
  if (/\bremote\b/.test(text)) return 'remote';
  if (/\bhybrid\b/.test(text)) return 'hybrid';
  if (/\bon-?site\b/.test(text)) return 'onsite';
  return 'unknown';
}

function inferAtsTypeFromUrl(url?: string): AtsType | undefined {
  if (!url) return undefined;
  const lower = url.toLowerCase();
  if (lower.includes('greenhouse')) return 'greenhouse';
  if (lower.includes('lever')) return 'lever';
  if (lower.includes('workday')) return 'workday';
  if (lower.includes('ashby')) return 'ashby';
  if (lower.includes('icims')) return 'icims';
  if (lower.includes('login-gated')) return 'login-portal';
  return undefined;
}

function deriveTitle(description?: string, url?: string): string {
  if (description) {
    const labelMatch = description.match(/(?:title|role|position)\s*[:\-]\s*([^\n\r.;]+)/i);
    if (labelMatch?.[1]) {
      return labelMatch[1].trim().slice(0, 100);
    }
    const firstLine = description
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    if (firstLine && firstLine.length <= 90) {
      return firstLine;
    }
  }

  if (url) {
    try {
      const parsed = new URL(url);
      const segments = parsed.pathname.split('/').filter(Boolean);
      const last = segments[segments.length - 1];
      if (last && !/^\d+$/.test(last)) {
        const cleaned = last
          .replace(/\.[a-z0-9]+$/i, '')
          .replace(/[-_]+/g, ' ')
          .trim();
        if (cleaned) {
          return cleaned.replace(/\b\w/g, (c) => c.toUpperCase());
        }
      }
    } catch {
      // Ignore malformed URL
    }
  }

  return 'Software Engineer';
}

function deriveCompany(description?: string, url?: string): string {
  if (description) {
    const labelMatch = description.match(/(?:company|employer|organization)\s*[:\-]\s*([^\n\r.;]+)/i);
    if (labelMatch?.[1]) {
      return labelMatch[1].trim().slice(0, 80);
    }
    const atMatch = description.match(/\bat\s+([A-Z][A-Za-z0-9&.\- ]{1,40})/);
    if (atMatch?.[1]) {
      return atMatch[1].trim();
    }
  }

  if (url) {
    try {
      const hostname = new URL(url).hostname.replace(/^www\./, '');
      if (hostname && hostname !== 'localhost' && !/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) {
        const base = hostname.split('.')[0];
        if (base) {
          return base.charAt(0).toUpperCase() + base.slice(1);
        }
      }
    } catch {
      // Ignore malformed URL
    }
  }

  return 'Independent Company';
}

function buildDedupeKey(source: JobSource, raw: Pick<RawJobInput, 'externalId' | 'url'>): string {
  const identity = (raw.externalId?.trim() || raw.url?.trim() || '').toLowerCase();
  return `${source}::${identity}`;
}

function generateDeterministicJobId(
  source: JobSource,
  dedupeKey: string,
  existingIds: Set<string>,
): string {
  const hash = crypto.createHash('sha256').update(dedupeKey).digest('hex').slice(0, 8);
  let candidate = `job_${source}_${hash}`;
  let suffix = 2;
  while (existingIds.has(candidate)) {
    candidate = `job_${source}_${hash}_${suffix}`;
    suffix += 1;
  }
  return candidate;
}

function isValidJobSource(value: unknown): value is JobSource {
  return typeof value === 'string' && (JOB_SOURCES as readonly string[]).includes(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertOptionalString(
  obj: Record<string, unknown>,
  field: string,
): string | undefined {
  const val = obj[field];
  if (val === undefined) return undefined;
  if (typeof val !== 'string') {
    throw new HttpError(400, `${field} must be a string`, 'VALIDATION_ERROR');
  }
  return val;
}

function assertOptionalStringArray(
  obj: Record<string, unknown>,
  field: string,
): string[] | undefined {
  const val = obj[field];
  if (val === undefined) return undefined;
  if (!Array.isArray(val) || !val.every((item) => typeof item === 'string')) {
    throw new HttpError(400, `${field} must be an array of strings`, 'VALIDATION_ERROR');
  }
  return val;
}

async function readFixtureSource(
  fixturesDir: string,
  source: JobSource,
): Promise<RawJobInput[]> {
  const filePath = path.join(fixturesDir, `${source}.json`);
  try {
    const content = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(content) as unknown;
    if (!Array.isArray(parsed)) {
      throw new HttpError(
        400,
        `Fixture file ${filePath} must contain a JSON array`,
        'INVALID_FIXTURE',
      );
    }
    return parsed as RawJobInput[];
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return [];
    }
    throw err;
  }
}

export async function discoverJobs(
  store: JsonStore,
  config: AppConfig,
  options: DiscoverJobsOptions = {},
): Promise<DiscoverJobsResult> {
  if (options.sources !== undefined) {
    if (!Array.isArray(options.sources)) {
      throw new HttpError(400, 'sources must be an array', 'INVALID_SOURCE');
    }
    for (const s of options.sources) {
      if (!isValidJobSource(s)) {
        throw new HttpError(400, `Invalid job source: ${String(s)}`, 'INVALID_SOURCE');
      }
    }
  }

  if (options.feeds !== undefined) {
    if (!isPlainObject(options.feeds)) {
      throw new HttpError(400, 'feeds must be an object keyed by job source', 'INVALID_SOURCE');
    }
    for (const key of Object.keys(options.feeds)) {
      if (!isValidJobSource(key)) {
        throw new HttpError(400, `Invalid job source: ${key}`, 'INVALID_SOURCE');
      }
      const feedItems = options.feeds[key];
      if (feedItems !== undefined && !Array.isArray(feedItems)) {
        throw new HttpError(400, `feeds.${key} must be an array`, 'VALIDATION_ERROR');
      }
    }
  }

  if (options.fixturesDir !== undefined && typeof options.fixturesDir !== 'string') {
    throw new HttpError(400, 'fixturesDir must be a string', 'VALIDATION_ERROR');
  }

  const requestedSources: JobSource[] =
    options.sources && options.sources.length > 0
      ? options.sources
      : options.feeds
        ? (Object.keys(options.feeds) as JobSource[])
        : [...DEFAULT_DISCOVERY_SOURCES];

  const fixturesDir = options.fixturesDir
    ? path.resolve(options.fixturesDir)
    : config.fixturesJobsDir;

  const sourceFeeds: Array<{ source: JobSource; items: RawJobInput[] }> = [];
  for (const source of requestedSources) {
    if (options.feeds) {
      sourceFeeds.push({
        source,
        items: options.feeds[source] ?? [],
      });
    } else {
      const items = await readFixtureSource(fixturesDir, source);
      sourceFeeds.push({ source, items });
    }
  }

  return store.update((draft) => {
    const now = new Date().toISOString();
    const existingKeys = new Set<string>();
    const existingIds = new Set<string>();

    for (const job of draft.jobs) {
      existingIds.add(job.id);
      existingKeys.add(buildDedupeKey(job.source, job));
    }

    let ingestedCount = 0;

    for (const { source, items } of sourceFeeds) {
      for (const raw of items) {
        if (!isPlainObject(raw)) {
          continue;
        }
        const rawUrl = typeof raw.url === 'string' ? raw.url.trim() : '';
        const rawExternalId = typeof raw.externalId === 'string' ? raw.externalId.trim() : '';
        const rawDescription = typeof raw.description === 'string' ? raw.description.trim() : '';

        if (!rawUrl && !rawExternalId && !rawDescription) {
          continue;
        }

        const key = buildDedupeKey(source, {
          externalId: rawExternalId || undefined,
          url: rawUrl,
        });
        if (existingKeys.has(key)) {
          continue;
        }
        existingKeys.add(key);

        const id = generateDeterministicJobId(source, key, existingIds);
        existingIds.add(id);

        const resolvedUrl = rawUrl || `${source}://${id}`;
        const rawTitle = typeof raw.title === 'string' ? raw.title : undefined;
        const rawCompany = typeof raw.company === 'string' ? raw.company : undefined;
        const rawLocation = typeof raw.location === 'string' ? raw.location : undefined;
        const rawApplyUrl = typeof raw.applyUrl === 'string' ? raw.applyUrl.trim() : undefined;
        const rawSalaryRange = typeof raw.salaryRange === 'string' ? raw.salaryRange : undefined;
        const rawPostedAt = typeof raw.postedAt === 'string' ? raw.postedAt : undefined;
        const rawAtsType = typeof raw.atsType === 'string' ? (raw.atsType as AtsType) : undefined;
        const rawRemoteType =
          raw.remoteType === 'remote' ||
          raw.remoteType === 'hybrid' ||
          raw.remoteType === 'onsite' ||
          raw.remoteType === 'unknown'
            ? raw.remoteType
            : undefined;

        const title = rawTitle?.trim() || deriveTitle(rawDescription, resolvedUrl);
        const company = rawCompany?.trim() || deriveCompany(rawDescription, resolvedUrl);
        const description = rawDescription || `${title} at ${company}`;

        const rawReqSkills =
          Array.isArray(raw.requiredSkills) &&
          raw.requiredSkills.every((s) => typeof s === 'string')
            ? raw.requiredSkills
            : undefined;
        const rawPrefSkills =
          Array.isArray(raw.preferredSkills) &&
          raw.preferredSkills.every((s) => typeof s === 'string')
            ? raw.preferredSkills
            : undefined;

        const requiredSkills =
          rawReqSkills && rawReqSkills.length > 0
            ? rawReqSkills
            : extractSkillsFromText(`${title} ${description}`);
        const preferredSkills = rawPrefSkills ?? [];
        const location = rawLocation?.trim() || 'Remote';
        const remoteType = rawRemoteType ?? inferRemoteType(location, description);

        const jobWithoutMatch: Omit<JobPosting, 'match'> = {
          id,
          source,
          ...(rawExternalId ? { externalId: rawExternalId } : {}),
          title,
          company,
          location,
          remoteType,
          ...(rawSalaryRange ? { salaryRange: rawSalaryRange } : {}),
          url: resolvedUrl,
          ...(rawApplyUrl ? { applyUrl: rawApplyUrl } : {}),
          ...(rawAtsType ?? inferAtsTypeFromUrl(rawApplyUrl || resolvedUrl)
            ? { atsType: rawAtsType ?? inferAtsTypeFromUrl(rawApplyUrl || resolvedUrl) }
            : {}),
          description,
          requiredSkills,
          preferredSkills,
          postedAt: rawPostedAt || now,
          discoveredAt: now,
        };

        const job: JobPosting = {
          ...jobWithoutMatch,
          match: computeMatch(draft.masterResume, jobWithoutMatch),
        };

        draft.jobs.push(job);
        ingestedCount += 1;
      }
    }

    return {
      ingestedCount,
      totalJobs: draft.jobs.length,
      jobs: rankJobs(draft.jobs),
    };
  });
}

export async function submitManualJob(
  store: JsonStore,
  input: SubmitManualJobInput,
): Promise<JobPosting> {
  if (!isPlainObject(input)) {
    throw new HttpError(400, 'Request body must be a JSON object', 'VALIDATION_ERROR');
  }

  const url = (assertOptionalString(input, 'url') ?? '').trim();
  const applyUrl = assertOptionalString(input, 'applyUrl')?.trim();
  const rawTitle = assertOptionalString(input, 'title');
  const rawCompany = assertOptionalString(input, 'company');
  const descriptionInput = (assertOptionalString(input, 'description') ?? '').trim();
  const rawLocation = assertOptionalString(input, 'location');
  const rawSalaryRange = assertOptionalString(input, 'salaryRange');
  const rawAtsType = assertOptionalString(input, 'atsType') as AtsType | undefined;
  const rawRemoteType = assertOptionalString(input, 'remoteType');

  if (
    rawRemoteType !== undefined &&
    rawRemoteType !== 'remote' &&
    rawRemoteType !== 'hybrid' &&
    rawRemoteType !== 'onsite' &&
    rawRemoteType !== 'unknown'
  ) {
    throw new HttpError(
      400,
      'remoteType must be one of remote, hybrid, onsite, unknown',
      'VALIDATION_ERROR',
    );
  }

  const inputReqSkills = assertOptionalStringArray(input, 'requiredSkills');
  const inputPrefSkills = assertOptionalStringArray(input, 'preferredSkills');

  if (!url && !descriptionInput) {
    throw new HttpError(
      400,
      'At least one of url or description is required',
      'VALIDATION_ERROR',
    );
  }

  return store.update((draft) => {
    const now = new Date().toISOString();
    const title = rawTitle?.trim() || deriveTitle(descriptionInput, url);
    const company = rawCompany?.trim() || deriveCompany(descriptionInput, url);
    const description =
      descriptionInput || `Job opportunity for ${title} at ${company}${url ? ` (${url})` : ''}.`;
    const location = rawLocation?.trim() || 'Remote';
    const remoteType =
      (rawRemoteType as JobPosting['remoteType'] | undefined) ??
      inferRemoteType(location, description);
    const requiredSkills =
      inputReqSkills && inputReqSkills.length > 0
        ? inputReqSkills
        : extractSkillsFromText(`${title} ${description}`);
    const preferredSkills = inputPrefSkills ?? [];
    const atsType = rawAtsType ?? inferAtsTypeFromUrl(applyUrl || url);

    const normalizeJobUrl = (rawUrl: string): string => {
      const trimmed = rawUrl.trim();
      if (!trimmed) return '';
      const liMatch =
        trimmed.match(/linkedin\.com\/jobs\/view\/(\d+)/i) ||
        trimmed.match(/linkedin\.com\/jobs\/.*[?&]currentJobId=(\d+)/i);
      if (liMatch?.[1]) {
        return `https://www.linkedin.com/jobs/view/${liMatch[1]}/`;
      }
      try {
        const u = new URL(trimmed);
        for (const p of ['utm_source', 'utm_medium', 'utm_campaign', 'refId', 'trackingId', 'trk', 'eBP']) {
          u.searchParams.delete(p);
        }
        return u.toString().replace(/\/+$/, '').toLowerCase();
      } catch {
        return trimmed.toLowerCase();
      }
    };

    const normUrl = normalizeJobUrl(url);
    const normApply = normalizeJobUrl(applyUrl || '');
    const jobCode = extractJobCodeFromUrl(applyUrl) || extractJobCodeFromUrl(url);
    const finalTitle =
      jobCode && !jobCode.startsWith('LI-') && !title.toUpperCase().includes(jobCode)
        ? `${title} - ${jobCode}`
        : title;
    const stripCode = (t: string) =>
      t.replace(/\s*-\s*[A-Z]{0,4}[-_]?\d{4,12}\s*$/i, '').replace(/\s+/g, ' ').trim().toLowerCase();
    const normBaseTitle = stripCode(finalTitle);
    const normCompany = company.trim().toLowerCase();
    const isGenericCompany = !normCompany || normCompany === 'company' || normCompany === 'independent company';

    const descTokens = (s: string) =>
      new Set(
        s
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((w) => w.length >= 4),
      );
    const isSameDescription = (a: string, b: string) => {
      const setA = descTokens(a);
      const setB = descTokens(b);
      if (setA.size < 12 || setB.size < 12) return true;
      let inter = 0;
      for (const w of setA) if (setB.has(w)) inter += 1;
      return inter / (setA.size + setB.size - inter) >= 0.55;
    };

    const isAggregatorUrl = (u: string) =>
      /(?:linkedin\.com|indeed\.com|glassdoor\.com|jobright\.ai)/i.test(u);

    const existingIdx = draft.jobs.findIndex((j) => {
      const candUrl = j.url ? normalizeJobUrl(j.url) : '';
      const candApply = j.applyUrl ? normalizeJobUrl(j.applyUrl) : '';
      if (normUrl && candUrl && candUrl === normUrl) return true;
      if (normApply && candApply && candApply === normApply) return true;

      // Distinct career / ATS URLs (e.g. careers.cisco.com/job/2019397 vs .../2028996) are ALWAYS separate jobs
      const newEffectiveUrl = normApply || normUrl;
      const candEffectiveUrl = candApply || candUrl;
      if (
        newEffectiveUrl &&
        candEffectiveUrl &&
        newEffectiveUrl !== candEffectiveUrl &&
        (!isAggregatorUrl(newEffectiveUrl) || !isAggregatorUrl(candEffectiveUrl))
      ) {
        return false;
      }

      if (
        !isGenericCompany &&
        normBaseTitle &&
        stripCode(j.title) === normBaseTitle &&
        j.company.trim().toLowerCase() === normCompany
      ) {
        const candCode = extractJobCodeFromUrl(j.applyUrl) || extractJobCodeFromUrl(j.url);
        if (jobCode && candCode && jobCode !== candCode) return false;
        if (!isSameDescription(description, j.description || '')) return false;
        return true;
      }
      return false;
    });

    const rand = crypto.randomBytes(3).toString('hex');
    const id = existingIdx >= 0 ? draft.jobs[existingIdx].id : `manual_${Date.now()}_${rand}`;

    const resolvedSource: JobSource =
      typeof input.source === 'string' &&
      (JOB_SOURCES as readonly string[]).includes(input.source)
        ? (input.source as JobSource)
        : existingIdx >= 0
          ? draft.jobs[existingIdx].source
          : 'manual';

    const existingJob = existingIdx >= 0 ? draft.jobs[existingIdx] : undefined;
    const resolvedLogoUrl =
      typeof input.companyLogoUrl === 'string' && input.companyLogoUrl.trim()
        ? input.companyLogoUrl.trim()
        : existingJob?.companyLogoUrl;
    const resolvedCompanyUrl =
      typeof input.companyUrl === 'string' && input.companyUrl.trim()
        ? input.companyUrl.trim()
        : existingJob?.companyUrl;
    const resolvedStructuredDetails =
      input.structuredDetails && typeof input.structuredDetails === 'object'
        ? (input.structuredDetails as JobStructuredDetails)
        : existingJob?.structuredDetails;

    const jobWithoutMatch: Omit<JobPosting, 'match'> = {
      id,
      source: resolvedSource,
      title: finalTitle,
      company,
      ...(resolvedLogoUrl ? { companyLogoUrl: resolvedLogoUrl } : {}),
      ...(resolvedCompanyUrl ? { companyUrl: resolvedCompanyUrl } : {}),
      location,
      remoteType,
      ...(rawSalaryRange ? { salaryRange: rawSalaryRange } : {}),
      url: url || `manual://${id}`,
      ...(applyUrl ? { applyUrl } : existingJob?.applyUrl ? { applyUrl: existingJob.applyUrl } : {}),
      ...(atsType ? { atsType } : {}),
      description,
      requiredSkills,
      preferredSkills,
      postedAt: existingJob ? existingJob.postedAt : now,
      discoveredAt: existingJob ? existingJob.discoveredAt : now,
      liked: existingJob ? existingJob.liked : false,
      ...(resolvedStructuredDetails ? { structuredDetails: resolvedStructuredDetails } : {}),
    };

    const computedMatch = computeMatch(draft.masterResume, jobWithoutMatch);
    const sb = resolvedStructuredDetails?.scoreBreakdown;
    const scrapedMatched = resolvedStructuredDetails?.matchedSkillTags;
    const scrapedMissing = resolvedStructuredDetails?.missingSkillTags;
    const hasScrapedSkills =
      (scrapedMatched && scrapedMatched.length > 0) ||
      (scrapedMissing && scrapedMissing.length > 0);

    const finalMatch = {
      ...computedMatch,
      ...(typeof sb?.overall === 'number' && Number.isFinite(sb.overall)
        ? { score: Math.max(0, Math.min(100, Math.round(sb.overall))) }
        : {}),
      ...(hasScrapedSkills
        ? {
            matchedSkills: scrapedMatched ?? [],
            missingSkills: scrapedMissing ?? [],
          }
        : {}),
    };

    const job: JobPosting = {
      ...jobWithoutMatch,
      match: finalMatch,
    };

    if (existingIdx >= 0) {
      draft.jobs[existingIdx] = job;
    } else {
      draft.jobs.push(job);
    }
    return job;
  });
}

export async function listJobs(
  store: JsonStore,
  filter: ListJobsFilter = {},
): Promise<JobPosting[]> {
  const data = await store.read();
  let jobs = data.jobs;

  if (filter.source) {
    const src = filter.source.trim().toLowerCase();
    jobs = jobs.filter((j) => j.source.toLowerCase() === src);
  }

  if (filter.minScore !== undefined && Number.isFinite(filter.minScore)) {
    jobs = jobs.filter((j) => j.match.score >= (filter.minScore as number));
  }

  if (filter.q && filter.q.trim()) {
    const needle = filter.q.trim().toLowerCase();
    jobs = jobs.filter((j) => {
      const haystack = [
        j.title,
        j.company,
        j.location,
        j.description,
        ...j.requiredSkills,
        ...j.preferredSkills,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(needle);
    });
  }

  return rankJobs(jobs);
}

export async function getJobDetails(
  store: JsonStore,
  jobId: string,
): Promise<{
  job: JobPosting;
  tailoredResume: TailoredResume | null;
  application: ApplicationRecord | null;
} | null> {
  const data = await store.read();
  const job = data.jobs.find((j) => j.id === jobId);
  if (!job) return null;

  return {
    job,
    tailoredResume: data.tailoredResumes[jobId] ?? null,
    application: data.applications[jobId] ?? null,
  };
}
