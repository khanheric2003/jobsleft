import crypto from 'node:crypto';
import type { AtsType, JobPosting, JobSource, RawJobInput } from '../../shared/types.js';
import type { JsonStore } from '../storage/json-store.js';
import { computeMatch, extractSkillsFromText, rankJobs } from './matcher.js';

export interface LiveDiscoverOptions {
  query?: string;
  location?: string;
  greenhouseBoards?: string[];
  leverBoards?: string[];
  ashbyBoards?: string[];
  includeRemotive?: boolean;
  includeArbeitnow?: boolean;
  limitPerSource?: number;
}

export interface LiveDiscoverResult {
  ingestedCount: number;
  totalJobs: number;
  sourcesQueried: string[];
  warnings: string[];
  jobs: JobPosting[];
}

const DEFAULT_GREENHOUSE_BOARDS = [
  'stripe',
  'cloudflare',
  'databricks',
  'figma',
  'discord',
  'airbnb',
  'coinbase',
  'anthropic',
  'robinhood',
  'instacart',
];

const DEFAULT_LEVER_BOARDS = ['palantir', 'plaid', 'netflix', 'spotify'];

const DEFAULT_ASHBY_BOARDS = ['openai', 'linear', 'ramp', 'notion', 'vercel'];

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function inferRemoteType(location?: string, description?: string): JobPosting['remoteType'] {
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
  return undefined;
}

function inferSourceFromUrl(url?: string): JobSource {
  const lower = (url ?? '').toLowerCase();
  if (lower.includes('linkedin.com')) return 'linkedin';
  if (lower.includes('indeed.com')) return 'indeed';
  if (lower.includes('glassdoor.com')) return 'glassdoor';
  if (lower.includes('jobright.ai')) return 'jobright';
  return 'manual';
}

function matchesFilter(
  title: string,
  description: string,
  loc: string,
  query?: string,
  locationFilter?: string,
): boolean {
  if (query && query.trim()) {
    const terms = query
      .toLowerCase()
      .split(/[\s,]+/)
      .filter((t) => t.length >= 2);
    const hay = `${title} ${description}`.toLowerCase();
    if (terms.length > 0 && !terms.some((t) => hay.includes(t))) {
      return false;
    }
  }
  if (locationFilter && locationFilter.trim()) {
    const locTerms = locationFilter
      .toLowerCase()
      .split(/[\s,]+/)
      .filter((t) => t.length >= 2);
    const hayLoc = `${loc} ${title}`.toLowerCase();
    if (locTerms.length > 0 && !locTerms.some((t) => hayLoc.includes(t))) {
      return false;
    }
  }
  return true;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 8000): Promise<T> {
  const res = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'JobsRight-Local-Companion/1.0',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

async function fetchGreenhouseBoard(
  boardToken: string,
  query?: string,
  locationFilter?: string,
  limit = 10,
): Promise<RawJobInput[]> {
  const data = await fetchJsonWithTimeout<{
    jobs?: Array<{
      id: number | string;
      title?: string;
      absolute_url?: string;
      location?: { name?: string };
      content?: string;
      updated_at?: string;
    }>;
  }>(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(boardToken)}/jobs?content=true`);

  const companyName = boardToken.charAt(0).toUpperCase() + boardToken.slice(1);
  const out: RawJobInput[] = [];
  for (const j of data.jobs ?? []) {
    const title = j.title?.trim() ?? '';
    const loc = j.location?.name?.trim() || 'Remote / Unspecified';
    const desc = stripHtml(j.content ?? '').slice(0, 3500);
    if (!title || !j.absolute_url) continue;
    if (!matchesFilter(title, desc, loc, query, locationFilter)) continue;

    out.push({
      externalId: `gh-${boardToken}-${j.id}`,
      title,
      company: companyName,
      location: loc,
      remoteType: inferRemoteType(loc, desc),
      url: j.absolute_url,
      applyUrl: j.absolute_url,
      atsType: 'greenhouse',
      description: desc || `${title} at ${companyName} (${loc})`,
      postedAt: j.updated_at || new Date().toISOString(),
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function fetchLeverBoard(
  companySlug: string,
  query?: string,
  locationFilter?: string,
  limit = 10,
): Promise<RawJobInput[]> {
  const data = await fetchJsonWithTimeout<
    Array<{
      id: string;
      text?: string;
      hostedUrl?: string;
      applyUrl?: string;
      categories?: { location?: string; commitment?: string };
      descriptionPlain?: string;
      description?: string;
      createdAt?: number;
    }>
  >(`https://api.lever.co/v0/postings/${encodeURIComponent(companySlug)}?mode=json`);

  const companyName = companySlug.charAt(0).toUpperCase() + companySlug.slice(1);
  const out: RawJobInput[] = [];
  for (const j of data ?? []) {
    const title = j.text?.trim() ?? '';
    const loc = j.categories?.location?.trim() || 'Remote / Unspecified';
    const desc = (j.descriptionPlain || stripHtml(j.description ?? '')).slice(0, 3500);
    const url = j.applyUrl || j.hostedUrl || '';
    if (!title || !url) continue;
    if (!matchesFilter(title, desc, loc, query, locationFilter)) continue;

    out.push({
      externalId: `lever-${companySlug}-${j.id}`,
      title,
      company: companyName,
      location: loc,
      remoteType: inferRemoteType(loc, desc),
      url: j.hostedUrl || url,
      applyUrl: url,
      atsType: 'lever',
      description: desc || `${title} at ${companyName} (${loc})`,
      postedAt: j.createdAt ? new Date(j.createdAt).toISOString() : new Date().toISOString(),
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function fetchAshbyBoard(
  companySlug: string,
  query?: string,
  locationFilter?: string,
  limit = 10,
): Promise<RawJobInput[]> {
  const data = await fetchJsonWithTimeout<{
    jobs?: Array<{
      id?: string;
      title?: string;
      jobUrl?: string;
      applyUrl?: string;
      location?: string;
      descriptionPlain?: string;
      descriptionHtml?: string;
      publishedAt?: string;
    }>;
  }>(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(companySlug)}`);

  const companyName = companySlug.charAt(0).toUpperCase() + companySlug.slice(1);
  const out: RawJobInput[] = [];
  for (const j of data.jobs ?? []) {
    const title = j.title?.trim() ?? '';
    const loc = j.location?.trim() || 'Remote / Unspecified';
    const desc = (j.descriptionPlain || stripHtml(j.descriptionHtml ?? '')).slice(0, 3500);
    const url = j.applyUrl || j.jobUrl || '';
    if (!title || !url) continue;
    if (!matchesFilter(title, desc, loc, query, locationFilter)) continue;

    out.push({
      externalId: `ashby-${companySlug}-${j.id || title}`,
      title,
      company: companyName,
      location: loc,
      remoteType: inferRemoteType(loc, desc),
      url: j.jobUrl || url,
      applyUrl: url,
      atsType: 'ashby',
      description: desc || `${title} at ${companyName} (${loc})`,
      postedAt: j.publishedAt || new Date().toISOString(),
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function fetchRemotiveJobs(
  query?: string,
  locationFilter?: string,
  limit = 15,
): Promise<RawJobInput[]> {
  const qs = query?.trim() ? `?search=${encodeURIComponent(query.trim())}` : '?category=software-dev';
  const data = await fetchJsonWithTimeout<{
    jobs?: Array<{
      id: number;
      url?: string;
      title?: string;
      company_name?: string;
      candidate_required_location?: string;
      salary?: string;
      description?: string;
      publication_date?: string;
      tags?: string[];
    }>;
  }>(`https://remotive.com/api/remote-jobs${qs}`);

  const out: RawJobInput[] = [];
  for (const j of data.jobs ?? []) {
    const title = j.title?.trim() ?? '';
    const loc = j.candidate_required_location?.trim() || 'Remote';
    const desc = stripHtml(j.description ?? '').slice(0, 3500);
    if (!title || !j.url) continue;
    if (!matchesFilter(title, desc, loc, query, locationFilter)) continue;

    out.push({
      externalId: `remotive-${j.id}`,
      title,
      company: j.company_name?.trim() || 'Remote Company',
      location: loc,
      remoteType: 'remote',
      salaryRange: j.salary || undefined,
      url: j.url,
      applyUrl: j.url,
      atsType: inferAtsTypeFromUrl(j.url) ?? 'generic',
      description: desc,
      requiredSkills: (j.tags ?? []).slice(0, 8),
      postedAt: j.publication_date || new Date().toISOString(),
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function fetchArbeitnowJobs(
  query?: string,
  locationFilter?: string,
  limit = 15,
): Promise<RawJobInput[]> {
  const data = await fetchJsonWithTimeout<{
    data?: Array<{
      slug: string;
      company_name?: string;
      title?: string;
      description?: string;
      remote?: boolean;
      url?: string;
      tags?: string[];
      location?: string;
      created_at?: number;
    }>;
  }>('https://www.arbeitnow.com/api/job-board-api');

  const out: RawJobInput[] = [];
  for (const j of data.data ?? []) {
    const title = j.title?.trim() ?? '';
    const loc = j.location?.trim() || (j.remote ? 'Remote' : 'Unspecified');
    const desc = stripHtml(j.description ?? '').slice(0, 3500);
    if (!title || !j.url) continue;
    if (!matchesFilter(title, desc, loc, query, locationFilter)) continue;

    out.push({
      externalId: `arbeitnow-${j.slug}`,
      title,
      company: j.company_name?.trim() || 'Company',
      location: loc,
      remoteType: j.remote ? 'remote' : inferRemoteType(loc, desc),
      url: j.url,
      applyUrl: j.url,
      atsType: inferAtsTypeFromUrl(j.url) ?? 'generic',
      description: desc,
      requiredSkills: (j.tags ?? []).slice(0, 8),
      postedAt: j.created_at ? new Date(j.created_at * 1000).toISOString() : new Date().toISOString(),
    });
    if (out.length >= limit) break;
  }
  return out;
}

function normalizeBulkUrl(rawUrl?: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  const liMatch =
    trimmed.match(/linkedin\.com\/jobs\/view\/(\d+)/i) ||
    trimmed.match(/linkedin\.com\/jobs\/.*[?&](?:currentJobId|jobId)=(\d+)/i);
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
    return trimmed.replace(/\/+$/, '').toLowerCase();
  }
}

export function extractJobCodeFromUrl(rawUrl?: string): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  // Skip generic LinkedIn 10-digit feed IDs as display codes unless matched explicitly via requisition patterns
  const isLinkedIn = /linkedin\.com\/jobs/i.test(trimmed);
  if (!isLinkedIn) {
    const pathMatch =
      trimmed.match(/\/(?:job|jobs|requisition|req|position|posting|opportunity)\/([A-Z]{0,4}[-_]?\d{4,12})(?:\/|\?|$)/i) ||
      trimmed.match(/[?&](?:jobId|reqId|gh_jid|jid|postingId)=([A-Z]{0,4}[-_]?\d{4,12})(?:&|$)/i) ||
      trimmed.match(/[_-]((?:JR|REQ|R)-?\d{4,10})(?:\/|\?|$)/i);
    if (pathMatch?.[1]) {
      return pathMatch[1].toUpperCase();
    }
  } else {
    const liMatch =
      trimmed.match(/linkedin\.com\/jobs\/view\/(\d+)/i) ||
      trimmed.match(/linkedin\.com\/jobs\/.*[?&](?:currentJobId|jobId)=(\d+)/i);
    if (liMatch?.[1]) return `LI-${liMatch[1]}`;
  }
  return null;
}

function isDisplayableCareerCode(code: string | null): code is string {
  return Boolean(code && !code.startsWith('LI-'));
}

function descriptionSimilarity(a?: string, b?: string): number {
  const tok = (s?: string) =>
    new Set(
      (s || '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 4),
    );
  const setA = tok(a);
  const setB = tok(b);
  if (setA.size < 12 || setB.size < 12) return 1; // Not enough text to distinguish by description alone
  let intersection = 0;
  for (const w of setA) {
    if (setB.has(w)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

function buildTitleCompanyKey(title?: string, company?: string): string {
  const baseTitle = (title || '')
    .replace(/\s*-\s*[A-Z]{0,4}[-_]?\d{4,12}\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  const c = (company || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!baseTitle || !c || c === 'company' || c === 'independent company') return '';
  return `tc::${baseTitle}::${c}`;
}

export async function bulkImportJobs(
  store: JsonStore,
  items: Array<RawJobInput & { source?: JobSource }>,
): Promise<{ ingestedCount: number; totalJobs: number; jobs: JobPosting[] }> {
  const now = new Date().toISOString();
  let ingestedCount = 0;

  const jobs = await store.update((draft) => {
    const existingByUrl = new Map<string, number>();
    const existingByTitleComp = new Map<string, number[]>();
    draft.jobs.forEach((job, idx) => {
      const extKey = job.externalId ? `${job.source}:${job.externalId}`.toLowerCase() : '';
      if (extKey) existingByUrl.set(extKey, idx);
      const u1 = normalizeBulkUrl(job.url);
      const u2 = normalizeBulkUrl(job.applyUrl);
      if (u1) existingByUrl.set(u1, idx);
      if (u2) existingByUrl.set(u2, idx);
      const tc = buildTitleCompanyKey(job.title, job.company);
      if (tc) {
        const list = existingByTitleComp.get(tc) ?? [];
        list.push(idx);
        existingByTitleComp.set(tc, list);
      }
    });

    for (const raw of items) {
      const url = (raw.applyUrl || raw.url || '').trim();
      const rawTitle = (raw.title || '').trim();
      if (!rawTitle || !url) continue;

      const jobCode = extractJobCodeFromUrl(raw.applyUrl) || extractJobCodeFromUrl(raw.url);
      const title =
        isDisplayableCareerCode(jobCode) && !rawTitle.toUpperCase().includes(jobCode)
          ? `${rawTitle} - ${jobCode}`
          : rawTitle;

      const company = (raw.company || 'Company').trim();
      const source: JobSource = raw.source ?? inferSourceFromUrl(raw.url || raw.applyUrl);
      const extKey = raw.externalId ? `${source}:${raw.externalId}`.toLowerCase() : '';
      const normUrl = normalizeBulkUrl(raw.url || url);
      const normApply = normalizeBulkUrl(raw.applyUrl || url);
      const tcKey = buildTitleCompanyKey(rawTitle, company);
      const description = (raw.description || '').trim();

      let existingIdx: number | undefined =
        (extKey ? existingByUrl.get(extKey) : undefined) ??
        (normUrl ? existingByUrl.get(normUrl) : undefined) ??
        (normApply ? existingByUrl.get(normApply) : undefined);

      const isAggregatorUrl = (u: string) =>
        /(?:linkedin\.com|indeed\.com|glassdoor\.com|jobright\.ai)/i.test(u);

      // Only fall back to title+company dedupe for aggregator reposts when URLs/job codes don't conflict
      if (existingIdx === undefined && tcKey) {
        const candidates = existingByTitleComp.get(tcKey) ?? [];
        const newEffectiveUrl = normApply || normUrl;
        for (const candIdx of candidates) {
          const cand = draft.jobs[candIdx];
          if (!cand) continue;
          const candEffectiveUrl = normalizeBulkUrl(cand.applyUrl || cand.url);
          if (
            newEffectiveUrl &&
            candEffectiveUrl &&
            newEffectiveUrl !== candEffectiveUrl &&
            (!isAggregatorUrl(newEffectiveUrl) || !isAggregatorUrl(candEffectiveUrl))
          ) {
            // Different career/ATS URLs -> NEVER merge
            continue;
          }
          const candCode =
            extractJobCodeFromUrl(cand.applyUrl) || extractJobCodeFromUrl(cand.url);
          if (jobCode && candCode && jobCode !== candCode) {
            // Different job codes (e.g. Cisco 2019397 vs 2028996) -> NOT duplicates!
            continue;
          }
          const sim = descriptionSimilarity(description, cand.description);
          if (sim < 0.75) {
            // Substantially different job descriptions -> NOT duplicates!
            continue;
          }
          existingIdx = candIdx;
          break;
        }
      }

      const extracted = extractSkillsFromText(`${title} ${description}`);
      const requiredSkills =
        raw.requiredSkills && raw.requiredSkills.length > 0
          ? raw.requiredSkills
          : extracted.slice(0, 8);
      const preferredSkills = raw.preferredSkills ?? [];

      const dedupeSeed = extKey || normApply || normUrl || `${tcKey}::${jobCode ?? ''}` || url.toLowerCase();
      const idHash = crypto.createHash('sha1').update(dedupeSeed).digest('hex').slice(0, 12);
      const existingJob = existingIdx !== undefined ? draft.jobs[existingIdx] : undefined;

      const jobBase = {
        id: existingJob ? existingJob.id : `job_${idHash}`,
        source,
        externalId: raw.externalId ?? existingJob?.externalId,
        title,
        company: company !== 'Company' ? company : existingJob?.company || 'Company',
        ...(raw.companyLogoUrl || existingJob?.companyLogoUrl
          ? { companyLogoUrl: raw.companyLogoUrl || existingJob?.companyLogoUrl }
          : {}),
        ...(raw.companyUrl || existingJob?.companyUrl
          ? { companyUrl: raw.companyUrl || existingJob?.companyUrl }
          : {}),
        location: (raw.location || existingJob?.location || 'Remote / Unspecified').trim(),
        remoteType: raw.remoteType ?? existingJob?.remoteType ?? inferRemoteType(raw.location, description),
        salaryRange: raw.salaryRange ?? existingJob?.salaryRange,
        url: raw.url || existingJob?.url || url,
        applyUrl: raw.applyUrl || existingJob?.applyUrl || url,
        atsType: raw.atsType ?? existingJob?.atsType ?? inferAtsTypeFromUrl(raw.applyUrl || raw.url) ?? 'generic',
        description: description.length >= (existingJob?.description?.length ?? 0) ? description : existingJob!.description,
        requiredSkills: requiredSkills.length > 0 ? requiredSkills : existingJob?.requiredSkills ?? [],
        preferredSkills: preferredSkills.length > 0 ? preferredSkills : existingJob?.preferredSkills ?? [],
        postedAt: raw.postedAt || existingJob?.postedAt || now,
        discoveredAt: existingJob ? existingJob.discoveredAt : now,
        liked: existingJob ? existingJob.liked : false,
        ...(raw.structuredDetails || existingJob?.structuredDetails
          ? { structuredDetails: raw.structuredDetails ?? existingJob?.structuredDetails }
          : {}),
      };

      const match = computeMatch(draft.masterResume, jobBase);
      const fullJob: JobPosting = { ...jobBase, match };

      if (existingIdx !== undefined) {
        draft.jobs[existingIdx] = fullJob;
        if (normUrl) existingByUrl.set(normUrl, existingIdx);
        if (normApply) existingByUrl.set(normApply, existingIdx);
      } else {
        const newIdx = draft.jobs.length;
        draft.jobs.push(fullJob);
        if (extKey) existingByUrl.set(extKey, newIdx);
        if (normUrl) existingByUrl.set(normUrl, newIdx);
        if (normApply) existingByUrl.set(normApply, newIdx);
        if (tcKey) {
          const list = existingByTitleComp.get(tcKey) ?? [];
          list.push(newIdx);
          existingByTitleComp.set(tcKey, list);
        }
        ingestedCount += 1;
      }
    }

    draft.jobs = rankJobs(draft.jobs);
    return draft.jobs;
  });

  return { ingestedCount, totalJobs: jobs.length, jobs };
}

export async function discoverLiveJobs(
  store: JsonStore,
  options: LiveDiscoverOptions = {},
): Promise<LiveDiscoverResult> {
  const limit = Math.min(Math.max(options.limitPerSource ?? 8, 1), 25);
  const ghBoards =
    options.greenhouseBoards && options.greenhouseBoards.length > 0
      ? options.greenhouseBoards
      : DEFAULT_GREENHOUSE_BOARDS;
  const leverBoards =
    options.leverBoards && options.leverBoards.length > 0
      ? options.leverBoards
      : DEFAULT_LEVER_BOARDS;
  const ashbyBoards =
    options.ashbyBoards && options.ashbyBoards.length > 0
      ? options.ashbyBoards
      : DEFAULT_ASHBY_BOARDS;

  const sourcesQueried: string[] = [];
  const warnings: string[] = [];
  const collected: Array<RawJobInput & { source?: JobSource }> = [];

  const tasks: Array<Promise<void>> = [];

  for (const board of ghBoards) {
    sourcesQueried.push(`greenhouse:${board}`);
    tasks.push(
      fetchGreenhouseBoard(board, options.query, options.location, limit)
        .then((items) => {
          collected.push(...items.map((item) => ({ ...item, source: 'manual' as JobSource })));
        })
        .catch((err) => {
          warnings.push(`greenhouse/${board}: ${err instanceof Error ? err.message : 'failed'}`);
        }),
    );
  }

  for (const board of leverBoards) {
    sourcesQueried.push(`lever:${board}`);
    tasks.push(
      fetchLeverBoard(board, options.query, options.location, limit)
        .then((items) => {
          collected.push(...items.map((item) => ({ ...item, source: 'manual' as JobSource })));
        })
        .catch((err) => {
          warnings.push(`lever/${board}: ${err instanceof Error ? err.message : 'failed'}`);
        }),
    );
  }

  for (const board of ashbyBoards) {
    sourcesQueried.push(`ashby:${board}`);
    tasks.push(
      fetchAshbyBoard(board, options.query, options.location, limit)
        .then((items) => {
          collected.push(...items.map((item) => ({ ...item, source: 'manual' as JobSource })));
        })
        .catch((err) => {
          warnings.push(`ashby/${board}: ${err instanceof Error ? err.message : 'failed'}`);
        }),
    );
  }

  if (options.includeRemotive !== false) {
    sourcesQueried.push('remotive');
    tasks.push(
      fetchRemotiveJobs(options.query, options.location, limit)
        .then((items) => {
          collected.push(...items.map((item) => ({ ...item, source: 'manual' as JobSource })));
        })
        .catch((err) => {
          warnings.push(`remotive: ${err instanceof Error ? err.message : 'failed'}`);
        }),
    );
  }

  if (options.includeArbeitnow !== false) {
    sourcesQueried.push('arbeitnow');
    tasks.push(
      fetchArbeitnowJobs(options.query, options.location, limit)
        .then((items) => {
          collected.push(...items.map((item) => ({ ...item, source: 'manual' as JobSource })));
        })
        .catch((err) => {
          warnings.push(`arbeitnow: ${err instanceof Error ? err.message : 'failed'}`);
        }),
    );
  }

  await Promise.all(tasks);

  const imported = await bulkImportJobs(store, collected);
  return {
    ingestedCount: imported.ingestedCount,
    totalJobs: imported.totalJobs,
    sourcesQueried,
    warnings,
    jobs: imported.jobs,
  };
}
