import type { JobPosting } from './types.js';

const SAMPLE_FIXTURE_EXTERNAL_IDS = new Set([
  'gd-101',
  'gd-102',
  'ind-201',
  'ind-202',
  'li-301',
  'li-302',
  'jr-401',
  'jr-402',
]);

const SAMPLE_URL_PATTERNS = [
  /boards\.greenhouse\.io\/(northstar|pulsegrid|beaconlabs)\/jobs\/\d+/i,
  /jobs\.lever\.co\/(vertex|atlas)\/\d+/i,
  /jobs\.ashbyhq\.com\/signalwave\//i,
  /(dataforge\.wd5|coremesh\.wd1)\.myworkdayjobs\.com/i,
  /careers-looma\.icims\.com/i,
  /\.example\.com\//i,
];

export function isSampleFixtureJob(job: Pick<JobPosting, 'externalId' | 'url' | 'applyUrl'>): boolean {
  if (job.externalId && SAMPLE_FIXTURE_EXTERNAL_IDS.has(job.externalId)) {
    return true;
  }
  const target = job.applyUrl || job.url || '';
  return SAMPLE_URL_PATTERNS.some((re) => re.test(target));
}

export function resolveJobApplyUrl(
  job: Pick<JobPosting, 'id' | 'externalId' | 'url' | 'applyUrl'>,
  backendBaseUrl: string,
): string {
  const cleanBase = backendBaseUrl.replace(/\/+$/, '');
  if (isSampleFixtureJob(job)) {
    return `${cleanBase}/demo-ats/${encodeURIComponent(job.id)}`;
  }
  return job.applyUrl || job.url || `${cleanBase}/demo-ats/${encodeURIComponent(job.id)}`;
}
