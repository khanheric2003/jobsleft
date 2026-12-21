import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type {
  ConfiguredSitesStatus,
  CredentialSite,
  SubmissionMode,
  UserProfile,
} from '../shared/types.js';

export interface SiteCredentials {
  username: string;
  password: string;
}

export interface AppConfig {
  port: number;
  host: string;
  dataDir: string;
  databaseUrl: string;
  fixturesJobsDir: string;
  ollamaBaseUrl: string;
  ollamaModel: string;
  ollamaTimeoutMs: number;
  defaultSubmissionMode: SubmissionMode;
  extensionApiToken: string;
  credentials: Record<CredentialSite, SiteCredentials>;
  autofillProfile: Partial<UserProfile>;
  autofillSignupPassword: string;
}

export interface CreateConfigOptions extends Partial<Omit<AppConfig, 'credentials'>> {
  envFile?: string;
  credentials?: Partial<Record<CredentialSite, Partial<SiteCredentials>>>;
}

function parseInteger(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseSubmissionMode(value: string | undefined, fallback: SubmissionMode): SubmissionMode {
  return value === 'auto' || value === 'review' ? value : fallback;
}

function readEnvFile(filePath: string): Record<string, string> {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    return {};
  }
  const content = fs.readFileSync(resolved, 'utf8');
  return dotenv.parse(content);
}

export function createConfig(options: CreateConfigOptions = {}): AppConfig {
  const explicitEnvFile = options.envFile;
  const envPath = explicitEnvFile || process.env.ENV_FILE || '.env';

  // Load via dotenv.config as required by schema; if explicit envFile is passed,
  // also parse it directly so isolated test instances get exact file values.
  dotenv.config({ path: path.resolve(envPath) });

  const envSource: Record<string, string | undefined> = explicitEnvFile
    ? { ...process.env, ...readEnvFile(explicitEnvFile) }
    : { ...process.env };

  const dataDir = path.resolve(options.dataDir ?? envSource.DATA_DIR ?? './data');
  const fixturesJobsDir = path.resolve(
    options.fixturesJobsDir ?? envSource.FIXTURES_JOBS_DIR ?? './fixtures/jobs',
  );

  const credentials: Record<CredentialSite, SiteCredentials> = {
    linkedin: {
      username: options.credentials?.linkedin?.username ?? envSource.LINKEDIN_USERNAME ?? '',
      password: options.credentials?.linkedin?.password ?? envSource.LINKEDIN_PASSWORD ?? '',
    },
    indeed: {
      username: options.credentials?.indeed?.username ?? envSource.INDEED_USERNAME ?? '',
      password: options.credentials?.indeed?.password ?? envSource.INDEED_PASSWORD ?? '',
    },
    glassdoor: {
      username: options.credentials?.glassdoor?.username ?? envSource.GLASSDOOR_USERNAME ?? '',
      password: options.credentials?.glassdoor?.password ?? envSource.GLASSDOOR_PASSWORD ?? '',
    },
    jobright: {
      username: options.credentials?.jobright?.username ?? envSource.JOBRIGHT_USERNAME ?? '',
      password: options.credentials?.jobright?.password ?? envSource.JOBRIGHT_PASSWORD ?? '',
    },
    portal: {
      username: options.credentials?.portal?.username ?? envSource.PORTAL_LOGIN_USERNAME ?? '',
      password: options.credentials?.portal?.password ?? envSource.PORTAL_LOGIN_PASSWORD ?? '',
    },
  };

  const opt = (key: string): string | undefined => {
    const val = envSource[key]?.trim();
    return val ? val : undefined;
  };
  const optList = (key: string): string[] | undefined => {
    const val = opt(key);
    if (!val) return undefined;
    const list = val
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return list.length > 0 ? list : undefined;
  };

  const autofillLocation: Partial<UserProfile['location']> = {};
  if (opt('AUTOFILL_CITY')) autofillLocation.city = opt('AUTOFILL_CITY');
  if (opt('AUTOFILL_STATE')) autofillLocation.state = opt('AUTOFILL_STATE');
  if (opt('AUTOFILL_COUNTRY')) autofillLocation.country = opt('AUTOFILL_COUNTRY');
  if (opt('AUTOFILL_COUNTY')) autofillLocation.county = opt('AUTOFILL_COUNTY');
  if (opt('AUTOFILL_POSTAL_CODE')) autofillLocation.postalCode = opt('AUTOFILL_POSTAL_CODE');

  const autofillProfile: Partial<UserProfile> = {};
  if (opt('AUTOFILL_FIRST_NAME')) autofillProfile.firstName = opt('AUTOFILL_FIRST_NAME');
  if (opt('AUTOFILL_MIDDLE_NAME')) autofillProfile.middleName = opt('AUTOFILL_MIDDLE_NAME');
  if (opt('AUTOFILL_LAST_NAME')) autofillProfile.lastName = opt('AUTOFILL_LAST_NAME');
  if (opt('AUTOFILL_PREFERRED_FIRST_NAME'))
    autofillProfile.preferredFirstName = opt('AUTOFILL_PREFERRED_FIRST_NAME');
  if (opt('AUTOFILL_PREFERRED_MIDDLE_NAME'))
    autofillProfile.preferredMiddleName = opt('AUTOFILL_PREFERRED_MIDDLE_NAME');
  if (opt('AUTOFILL_PREFERRED_LAST_NAME'))
    autofillProfile.preferredLastName = opt('AUTOFILL_PREFERRED_LAST_NAME');
  if (opt('AUTOFILL_EMAIL')) autofillProfile.email = opt('AUTOFILL_EMAIL');
  if (opt('AUTOFILL_PHONE_TYPE')) autofillProfile.phoneType = opt('AUTOFILL_PHONE_TYPE');
  if (opt('AUTOFILL_PHONE_COUNTRY_CODE'))
    autofillProfile.phoneCountryCode = opt('AUTOFILL_PHONE_COUNTRY_CODE');
  if (opt('AUTOFILL_PHONE')) autofillProfile.phone = opt('AUTOFILL_PHONE');
  if (opt('AUTOFILL_ADDRESS_LINE_1')) autofillProfile.addressLine1 = opt('AUTOFILL_ADDRESS_LINE_1');
  if (opt('AUTOFILL_ADDRESS_LINE_2')) autofillProfile.addressLine2 = opt('AUTOFILL_ADDRESS_LINE_2');
  if (Object.keys(autofillLocation).length > 0) {
    autofillProfile.location = autofillLocation as UserProfile['location'];
  }
  if (opt('AUTOFILL_LINKEDIN_URL')) autofillProfile.linkedinUrl = opt('AUTOFILL_LINKEDIN_URL');
  if (opt('AUTOFILL_GITHUB_URL')) autofillProfile.githubUrl = opt('AUTOFILL_GITHUB_URL');
  if (opt('AUTOFILL_WEBSITE_URL')) autofillProfile.portfolioUrl = opt('AUTOFILL_WEBSITE_URL');
  if (opt('AUTOFILL_CURRENT_TITLE')) autofillProfile.currentTitle = opt('AUTOFILL_CURRENT_TITLE');
  if (opt('AUTOFILL_CURRENT_COMPANY'))
    autofillProfile.currentCompany = opt('AUTOFILL_CURRENT_COMPANY');
  if (opt('AUTOFILL_YEARS_OF_EXPERIENCE')) {
    const yrs = Number(opt('AUTOFILL_YEARS_OF_EXPERIENCE'));
    if (Number.isFinite(yrs)) autofillProfile.yearsOfExperience = yrs;
  }
  if (optList('AUTOFILL_SKILLS')) autofillProfile.skills = optList('AUTOFILL_SKILLS');
  if (optList('AUTOFILL_WORK_COUNTRIES'))
    autofillProfile.workCountries = optList('AUTOFILL_WORK_COUNTRIES');
  if (opt('AUTOFILL_US_CITIZEN')) autofillProfile.usCitizen = opt('AUTOFILL_US_CITIZEN');
  if (opt('AUTOFILL_US_AUTHORIZED')) {
    autofillProfile.usAuthorized = opt('AUTOFILL_US_AUTHORIZED');
    autofillProfile.workAuthorization = opt('AUTOFILL_US_AUTHORIZED')!;
  }
  if (opt('AUTOFILL_US_SPONSORSHIP')) {
    const sp = opt('AUTOFILL_US_SPONSORSHIP')!;
    autofillProfile.usSponsorship = sp;
    autofillProfile.requiresSponsorship = sp.toLowerCase() === 'yes';
  }
  if (opt('AUTOFILL_AUTHORIZATION_BASIS'))
    autofillProfile.authorizationBasis = opt('AUTOFILL_AUTHORIZATION_BASIS');
  if (opt('AUTOFILL_DISABILITY')) autofillProfile.disability = opt('AUTOFILL_DISABILITY');
  if (opt('AUTOFILL_VETERAN')) autofillProfile.veteran = opt('AUTOFILL_VETERAN');
  if (opt('AUTOFILL_GENDER')) autofillProfile.gender = opt('AUTOFILL_GENDER');
  if (opt('AUTOFILL_LGBTQ')) autofillProfile.lgbtq = opt('AUTOFILL_LGBTQ');
  if (opt('AUTOFILL_HISPANIC_LATINO'))
    autofillProfile.hispanicLatino = opt('AUTOFILL_HISPANIC_LATINO');
  if (opt('AUTOFILL_RACE')) autofillProfile.race = opt('AUTOFILL_RACE');
  if (optList('AUTOFILL_SEXUAL_ORIENTATION'))
    autofillProfile.sexualOrientation = optList('AUTOFILL_SEXUAL_ORIENTATION');
  if (opt('AUTOFILL_PRONOUNS')) autofillProfile.pronouns = opt('AUTOFILL_PRONOUNS');
  if (opt('AUTOFILL_SALARY_RANGE_MIN'))
    autofillProfile.salaryRangeMin = opt('AUTOFILL_SALARY_RANGE_MIN');
  if (opt('AUTOFILL_SALARY_RANGE_MAX'))
    autofillProfile.salaryRangeMax = opt('AUTOFILL_SALARY_RANGE_MAX');
  if (opt('AUTOFILL_EXACT_SALARY')) {
    autofillProfile.exactSalary = opt('AUTOFILL_EXACT_SALARY');
    autofillProfile.desiredSalary = opt('AUTOFILL_EXACT_SALARY')!;
  }
  if (opt('AUTOFILL_EARLIEST_START_DATE'))
    autofillProfile.earliestStartDate = opt('AUTOFILL_EARLIEST_START_DATE');
  if (opt('AUTOFILL_NOTICE_PERIOD')) autofillProfile.noticePeriod = opt('AUTOFILL_NOTICE_PERIOD');
  if (opt('AUTOFILL_ADDITIONAL_INFO'))
    autofillProfile.additionalInfo = opt('AUTOFILL_ADDITIONAL_INFO');
  if (opt('AUTOFILL_SIGNUP_EMAIL')) autofillProfile.signupEmail = opt('AUTOFILL_SIGNUP_EMAIL');

  const autofillSignupPassword = opt('AUTOFILL_SIGNUP_PASSWORD') ?? '';

  return {
    port: options.port ?? parseInteger(envSource.PORT, 4311),
    host: options.host ?? envSource.HOST ?? '127.0.0.1',
    dataDir,
    databaseUrl: (options.databaseUrl ?? envSource.DATABASE_URL ?? '').trim(),
    fixturesJobsDir,
    ollamaBaseUrl: (
      options.ollamaBaseUrl ??
      envSource.OLLAMA_BASE_URL ??
      'http://127.0.0.1:11434'
    ).replace(/\/+$/, ''),
    ollamaModel: options.ollamaModel ?? envSource.OLLAMA_MODEL ?? 'llama3.2',
    ollamaTimeoutMs: options.ollamaTimeoutMs ?? parseInteger(envSource.OLLAMA_TIMEOUT_MS, 15000),
    defaultSubmissionMode:
      options.defaultSubmissionMode ??
      parseSubmissionMode(envSource.DEFAULT_SUBMISSION_MODE, 'review'),
    extensionApiToken: options.extensionApiToken ?? envSource.EXTENSION_API_TOKEN ?? '',
    credentials,
    autofillProfile,
    autofillSignupPassword,
  };
}

export function getConfiguredSites(config: AppConfig): ConfiguredSitesStatus {
  return {
    linkedin: Boolean(config.credentials.linkedin.username && config.credentials.linkedin.password),
    indeed: Boolean(config.credentials.indeed.username && config.credentials.indeed.password),
    glassdoor: Boolean(config.credentials.glassdoor.username && config.credentials.glassdoor.password),
    jobright: Boolean(config.credentials.jobright.username && config.credentials.jobright.password),
    portal: Boolean(config.credentials.portal.username && config.credentials.portal.password),
  };
}

export function resolveSiteFromInput(input: {
  url?: string;
  hostname?: string;
  site?: string;
}): CredentialSite | null {
  if (input.site) {
    const normalized = input.site.trim().toLowerCase();
    if (normalized === 'linkedin') return 'linkedin';
    if (normalized === 'indeed') return 'indeed';
    if (normalized === 'glassdoor') return 'glassdoor';
    if (normalized === 'jobright') return 'jobright';
    if (
      normalized === 'portal' ||
      normalized === 'login-portal' ||
      normalized === 'localhost' ||
      normalized === '127.0.0.1'
    ) {
      return 'portal';
    }
  }

  let host = typeof input.hostname === 'string' ? input.hostname.trim().toLowerCase() : '';
  if (!host && typeof input.url === 'string' && input.url.trim()) {
    try {
      host = new URL(input.url).hostname.toLowerCase();
    } catch {
      return null;
    }
  }

  if (!host) return null;
  if (host.includes('linkedin')) return 'linkedin';
  if (host.includes('indeed')) return 'indeed';
  if (host.includes('glassdoor')) return 'glassdoor';
  if (host.includes('jobright')) return 'jobright';
  if (host === '127.0.0.1' || host === 'localhost' || host.endsWith('.localhost')) {
    return 'portal';
  }
  return null;
}

export function resolveSiteCredentials(
  config: AppConfig,
  input: { url?: string; hostname?: string; site?: string },
): { site: CredentialSite; username: string; password: string } | null {
  const site = resolveSiteFromInput(input);
  if (site) {
    const creds = config.credentials[site];
    if (creds && creds.username && creds.password) {
      return {
        site,
        username: creds.username,
        password: creds.password,
      };
    }
  }
  const fallbackEmail = config.autofillProfile.signupEmail || config.autofillProfile.email;
  if (fallbackEmail && config.autofillSignupPassword) {
    return {
      site: site ?? 'portal',
      username: fallbackEmail,
      password: config.autofillSignupPassword,
    };
  }
  return null;
}

export type AsyncRequestHandler = (
  req: Request,
  res: Response,
  next: NextFunction,
) => Promise<unknown> | unknown;

export function asyncHandler(fn: AsyncRequestHandler): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export interface OllamaModelInfo {
  name: string;
  sizeBytes?: number;
  parameterSize?: string;
}

export interface OllamaStatus {
  reachable: boolean;
  error?: string;
  models?: OllamaModelInfo[];
}

export async function checkOllamaStatus(
  baseUrl: string,
  timeoutMs = 2000,
): Promise<OllamaStatus> {
  const cleanUrl = baseUrl.replace(/\/+$/, '');
  const probeTimeout = Math.min(Math.max(timeoutMs, 500), 8000);
  try {
    const response = await fetch(`${cleanUrl}/api/tags`, {
      method: 'GET',
      signal: AbortSignal.timeout(probeTimeout),
    });
    if (!response.ok) {
      const hint =
        response.status === 403
          ? ' (if using cloudflared, run with --http-host-header=localhost:11434)'
          : '';
      return {
        reachable: false,
        error: `Ollama returned HTTP ${response.status}${hint}`,
        models: [],
      };
    }
    let models: OllamaModelInfo[] = [];
    try {
      const json = (await response.json()) as {
        models?: Array<{
          name?: string;
          model?: string;
          size?: number;
          details?: { parameter_size?: string };
        }>;
      };
      if (Array.isArray(json?.models)) {
        models = json.models
          .map((m) => ({
            name: (m.name || m.model || '').trim(),
            sizeBytes: typeof m.size === 'number' ? m.size : undefined,
            parameterSize:
              typeof m.details?.parameter_size === 'string' && m.details.parameter_size.trim()
                ? m.details.parameter_size.trim()
                : undefined,
          }))
          .filter((m) => m.name.length > 0)
          .sort((a, b) => a.name.localeCompare(b.name));
      }
    } catch {
      // Some proxies/mocks may return empty body on /api/tags
    }
    return { reachable: true, models };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to reach Ollama';
    return {
      reachable: false,
      error: message,
      models: [],
    };
  }
}

