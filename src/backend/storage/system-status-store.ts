import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import type { Pool } from 'pg';
import type {
  AdminOverviewStats,
  AdminPeriodSummary,
  AdminRankedItem,
  AdminTimeRange,
  AdminTimeSeriesPoint,
  AdminUserSummary,
  ApplicationRecord,
  BaseResumeRecord,
  CoverLetterRecord,
  ExtensionBrowserId,
  ExtensionReleaseStatus,
  FeedbackCategory,
  FeedbackStatus,
  StoreData,
  SystemStatusConfig,
  TailoredResume,
  UserFeedbackItem,
  UserProfile,
} from '../../shared/types.js';
import type { AuthStore, IAuthStore, IStoreManager } from './auth-store.js';

const SYSTEM_STATUS_META_KEY = 'system_status';
const SERVER_STARTED_AT_MS = Date.now();

function readPackageVersion(): string {
  try {
    const pkgPath = path.resolve(process.cwd(), 'package.json');
    const raw = fsSync.readFileSync(pkgPath, 'utf8');
    const parsed = JSON.parse(raw) as { version?: string };
    return parsed.version?.trim() || '0.1.0';
  } catch {
    return '0.1.0';
  }
}

export function createDefaultSystemStatus(): SystemStatusConfig {
  const now = new Date().toISOString();
  const pkgVersion = readPackageVersion();
  return {
    status: 'operational',
    statusMessage: 'All systems operational.',
    appVersion: pkgVersion,
    extensions: {
      chrome: {
        browser: 'chrome',
        label: 'Google Chrome',
        approvalStatus: 'pending_review',
        submittedVersion: '0.1.1',
        approvedVersion: '',
        storeUrl: '',
        notes: 'Submitted v0.1.1 to Chrome Web Store',
        updatedAt: now,
      },
      edge: {
        browser: 'edge',
        label: 'Microsoft Edge',
        approvalStatus: 'pending_review',
        submittedVersion: '0.1.1',
        approvedVersion: '',
        storeUrl: '',
        notes: 'Submitted v0.1.1 to Edge Add-ons',
        updatedAt: now,
      },
      firefox: {
        browser: 'firefox',
        label: 'Mozilla Firefox',
        approvalStatus: 'pending_review',
        submittedVersion: '0.1.1',
        approvedVersion: '',
        storeUrl: '',
        notes: 'Submitted v0.1.1 to Firefox Add-ons (AMO)',
        updatedAt: now,
      },
    },
    announcement: {
      id: 'default',
      enabled: false,
      severity: 'info',
      displayMode: 'once',
      title: '',
      message: '',
      ctaLabel: '',
      ctaTab: '',
    },
    updatedAt: now,
  };
}

function normalizeSystemStatus(raw: Partial<SystemStatusConfig> | null | undefined): SystemStatusConfig {
  const defaults = createDefaultSystemStatus();
  if (!raw || typeof raw !== 'object') return defaults;

  const browsers: ExtensionBrowserId[] = ['chrome', 'edge', 'firefox'];
  const extensions = { ...defaults.extensions };
  for (const b of browsers) {
    const incoming = raw.extensions?.[b];
    if (incoming && typeof incoming === 'object') {
      extensions[b] = {
        ...defaults.extensions[b],
        ...incoming,
        browser: b,
        label: defaults.extensions[b].label,
      };
    }
  }

  return {
    status:
      raw.status === 'degraded' || raw.status === 'maintenance' ? raw.status : 'operational',
    statusMessage:
      typeof raw.statusMessage === 'string' && raw.statusMessage.trim()
        ? raw.statusMessage.trim()
        : defaults.statusMessage,
    appVersion:
      typeof raw.appVersion === 'string' && raw.appVersion.trim()
        ? raw.appVersion.trim()
        : defaults.appVersion,
    extensions,
    announcement: {
      id: typeof raw.announcement?.id === 'string' && raw.announcement.id.trim()
        ? raw.announcement.id.trim()
        : 'default',
      enabled: Boolean(raw.announcement?.enabled),
      severity:
        raw.announcement?.severity === 'warning' || raw.announcement?.severity === 'success'
          ? raw.announcement.severity
          : 'info',
      displayMode: raw.announcement?.displayMode === 'always' ? 'always' : 'once',
      title: typeof raw.announcement?.title === 'string' ? raw.announcement.title : '',
      message: typeof raw.announcement?.message === 'string' ? raw.announcement.message : '',
      ctaLabel: typeof raw.announcement?.ctaLabel === 'string' ? raw.announcement.ctaLabel : '',
      ctaTab:
        raw.announcement?.ctaTab === 'settings' ||
        raw.announcement?.ctaTab === 'profile' ||
        raw.announcement?.ctaTab === 'resume' ||
        raw.announcement?.ctaTab === 'jobs' ||
        raw.announcement?.ctaTab === 'status'
          ? raw.announcement.ctaTab
          : '',
    },
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : defaults.updatedAt,
  };
}

export interface SystemStatusStoreDeps {
  pool?: Pool;
  dataDir: string;
  authStore: IAuthStore;
  storeManager: IStoreManager;
}

function formatBucketLabel(date: Date, mode: 'hour' | 'day'): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const m = months[date.getMonth()];
  const d = date.getDate();
  if (mode === 'hour') {
    const hh = String(date.getHours()).padStart(2, '0');
    return `${m} ${d}, ${hh}:00`;
  }
  return `${m} ${d}`;
}

function toBucketKey(date: Date, mode: 'hour' | 'day'): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  if (mode === 'hour') {
    const hh = String(date.getHours()).padStart(2, '0');
    return `${y}-${m}-${d}T${hh}`;
  }
  return `${y}-${m}-${d}`;
}

function rankCounts(map: Map<string, number>, limit = 8): AdminRankedItem[] {
  return Array.from(map.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, limit);
}

function incrementCount(map: Map<string, number>, rawLabel: string | undefined | null) {
  const clean = (rawLabel || '').trim();
  if (!clean) return;
  map.set(clean, (map.get(clean) ?? 0) + 1);
}

function formatLlmChoiceLabel(settings: Partial<StoreData['settings']> | undefined | null): string {
  if (!settings || settings.llmProvider !== 'commercial') {
    const model = settings?.ollamaModel?.trim() || 'qwen2.5:3b (Host Default)';
    const isCustomUrl =
      Boolean(settings?.ollamaBaseUrl) &&
      !/(127\.0\.0\.1|localhost):11434/i.test(settings?.ollamaBaseUrl || '');
    return isCustomUrl ? `Custom Ollama (${model})` : `Ollama (${model})`;
  }
  const preset = settings.commercialPreset || 'custom';
  const model = settings.commercialModel?.trim() || 'default';
  const presetName: Record<string, string> = {
    openai: 'OpenAI',
    gemini: 'Google Gemini',
    anthropic: 'Anthropic Claude',
    groq: 'Groq',
    openrouter: 'OpenRouter',
    custom: 'Custom API',
  };
  return `${presetName[preset] || preset} (${model})`;
}

interface TrafficLogEntry {
  createdAtMs: number;
  path: string;
  country: string;
  clientIp: string;
  browser: string;
  os: string;
  deviceType: string;
}

const REGION_DISPLAY = (() => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' });
  } catch {
    return null;
  }
})();

function formatCountryName(code: string): string {
  const clean = (code || '').trim().toUpperCase();
  if (!clean || clean === 'XX' || clean === 'T1' || clean === 'UNKNOWN') return 'Unknown';
  if (clean.length === 2 && REGION_DISPLAY) {
    try {
      return REGION_DISPLAY.of(clean) || clean;
    } catch {
      return clean;
    }
  }
  return clean;
}

function parseUserAgent(ua: string): { browser: string; os: string; deviceType: string } {
  const s = (ua || '').trim();
  if (!s) return { browser: 'Unknown/Others', os: 'Unknown/Others', deviceType: 'Desktop' };

  // Bots / Crawlers
  if (/googlebot/i.test(s)) return { browser: 'GoogleBot', os: 'Bot', deviceType: 'Bot' };
  if (/bingbot/i.test(s)) return { browser: 'BingBot', os: 'Bot', deviceType: 'Bot' };
  if (/bot|crawler|spider|facebookexternalhit|curl|wget|python-requests|node/i.test(s)) {
    const botName = /curl/i.test(s)
      ? 'curl'
      : /facebookexternalhit/i.test(s)
        ? 'FacebookBot'
        : 'Bot / Script';
    return { browser: botName, os: 'Unknown/Others', deviceType: 'Bot' };
  }

  let browser = 'Unknown/Others';
  if (/edg\//i.test(s) || /edga\//i.test(s) || /edgios\//i.test(s)) browser = 'Edge';
  else if (/opr\//i.test(s) || /opera/i.test(s)) browser = 'Opera';
  else if (/firefox\//i.test(s) || /fxios\//i.test(s)) browser = 'Firefox';
  else if (/chrome\//i.test(s) || /crios\//i.test(s)) browser = 'Chrome';
  else if (/safari\//i.test(s)) browser = 'Safari';

  let os = 'Unknown/Others';
  if (/windows nt/i.test(s)) os = 'Windows';
  else if (/iphone|ipad|ipod/i.test(s)) os = 'iOS';
  else if (/android/i.test(s)) os = 'Android';
  else if (/cros/i.test(s)) os = 'ChromeOS';
  else if (/mac os x|macintosh/i.test(s)) os = 'macOS';
  else if (/linux/i.test(s)) os = 'Linux';

  let deviceType = 'Desktop';
  if (/ipad|tablet/i.test(s)) deviceType = 'Tablet';
  else if (/mobile|iphone|ipod|android/i.test(s)) deviceType = 'Mobile';

  return { browser, os, deviceType };
}

interface AnalyticsEventLists {
  requestMs: number[];
  userCreatedMs: number[];
  resumeCreatedMs: number[];
  coverCreatedMs: number[];
  jobAppliedMs: number[];
}

function buildTimeSeriesAndPeriod(
  range: AdminTimeRange,
  events: AnalyticsEventLists,
): { timeSeries: AdminTimeSeriesPoint[]; period: AdminPeriodSummary; startMs: number } {
  const now = new Date();
  const nowMs = now.getTime();
  const mode: 'hour' | 'day' = range === '24h' ? 'hour' : 'day';
  let bucketCount = range === '24h' ? 24 : range === '7d' ? 7 : 30;
  let windowMs =
    range === '24h'
      ? 24 * 60 * 60 * 1000
      : range === '7d'
        ? 7 * 24 * 60 * 60 * 1000
        : 30 * 24 * 60 * 60 * 1000;

  if (range === 'all') {
    const allTs = [
      ...events.requestMs,
      ...events.userCreatedMs,
      ...events.resumeCreatedMs,
      ...events.coverCreatedMs,
      ...events.jobAppliedMs,
    ].filter((t) => Number.isFinite(t) && t > 0);
    const earliest = allTs.length > 0 ? Math.min(...allTs) : nowMs - 14 * 24 * 60 * 60 * 1000;
    const spanDays = Math.max(7, Math.min(90, Math.ceil((nowMs - earliest) / (24 * 60 * 60 * 1000)) + 1));
    bucketCount = spanDays;
    windowMs = spanDays * 24 * 60 * 60 * 1000;
  }

  const buckets = new Map<string, AdminTimeSeriesPoint>();
  const orderedKeys: string[] = [];
  for (let i = bucketCount - 1; i >= 0; i--) {
    const d = new Date(nowMs);
    if (mode === 'hour') {
      d.setMinutes(0, 0, 0);
      d.setHours(d.getHours() - i);
    } else {
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - i);
    }
    const key = toBucketKey(d, mode);
    if (!buckets.has(key)) {
      buckets.set(key, {
        bucketKey: key,
        label: formatBucketLabel(d, mode),
        requests: 0,
        usersRegistered: 0,
        resumesCreated: 0,
        coverLettersCreated: 0,
        jobsApplied: 0,
      });
      orderedKeys.push(key);
    }
  }

  const startMs = nowMs - windowMs;
  const prevStartMs = startMs - windowMs;

  const period: AdminPeriodSummary = {
    requests: 0,
    usersRegistered: 0,
    resumesCreated: 0,
    coverLettersCreated: 0,
    jobsApplied: 0,
    prevRequests: 0,
    prevUsersRegistered: 0,
    prevResumesCreated: 0,
    prevCoverLettersCreated: 0,
    prevJobsApplied: 0,
  };

  const tally = (
    list: number[],
    field: 'requests' | 'usersRegistered' | 'resumesCreated' | 'coverLettersCreated' | 'jobsApplied',
    prevField:
      | 'prevRequests'
      | 'prevUsersRegistered'
      | 'prevResumesCreated'
      | 'prevCoverLettersCreated'
      | 'prevJobsApplied',
  ) => {
    for (const ts of list) {
      if (!Number.isFinite(ts) || ts <= 0) continue;
      if (range === 'all' || ts >= startMs) {
        period[field] += 1;
        const k = toBucketKey(new Date(ts), mode);
        const bucket = buckets.get(k);
        if (bucket) bucket[field] += 1;
      } else if (ts >= prevStartMs && ts < startMs) {
        period[prevField] += 1;
      }
    }
  };

  tally(events.requestMs, 'requests', 'prevRequests');
  tally(events.userCreatedMs, 'usersRegistered', 'prevUsersRegistered');
  tally(events.resumeCreatedMs, 'resumesCreated', 'prevResumesCreated');
  tally(events.coverCreatedMs, 'coverLettersCreated', 'prevCoverLettersCreated');
  tally(events.jobAppliedMs, 'jobsApplied', 'prevJobsApplied');

  return {
    timeSeries: orderedKeys.map((k) => buckets.get(k)!),
    period,
    startMs,
  };
}

export class SystemStatusStore {
  private readonly pool?: Pool;
  private readonly filePath: string;
  private readonly feedbackFilePath: string;
  private readonly authStore: IAuthStore;
  private readonly storeManager: IStoreManager;
  private readonly memoryTrafficLogs: TrafficLogEntry[] = [];
  private readonly lastSeenByUserId = new Map<string, number>();
  private lastPruneAtMs = 0;

  constructor(deps: SystemStatusStoreDeps) {
    this.pool = deps.pool;
    this.filePath = path.join(path.resolve(deps.dataDir), 'system-status.json');
    this.feedbackFilePath = path.join(path.resolve(deps.dataDir), 'feedback.json');
    this.authStore = deps.authStore;
    this.storeManager = deps.storeManager;
  }

  recordUserSeen(userId: string): void {
    if (!userId) return;
    this.lastSeenByUserId.set(userId, Date.now());
  }

  async submitFeedback(params: {
    userId: string;
    userEmail: string;
    userName: string;
    category: FeedbackCategory;
    title: string;
    message: string;
    imageDataUrl?: string;
    page: string;
  }): Promise<UserFeedbackItem> {
    const item: UserFeedbackItem = {
      id: `fb_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      userId: params.userId,
      userEmail: params.userEmail,
      userName: params.userName,
      category: params.category,
      status: 'request',
      title: params.title.trim().slice(0, 100),
      message: params.message.trim().slice(0, 1000),
      ...(params.imageDataUrl ? { imageDataUrl: params.imageDataUrl } : {}),
      page: (params.page || '/').trim().slice(0, 120),
      createdAt: new Date().toISOString(),
    };

    if (this.pool) {
      await this.pool.query(
        `INSERT INTO user_feedback (id, user_id, user_email, user_name, category, status, title, message, image_data_url, page, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          item.id,
          item.userId,
          item.userEmail,
          item.userName,
          item.category,
          item.status,
          item.title,
          item.message,
          item.imageDataUrl || '',
          item.page,
          item.createdAt,
        ],
      );
      return item;
    }

    let existing: UserFeedbackItem[] = [];
    try {
      const raw = await fs.readFile(this.feedbackFilePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) existing = parsed as UserFeedbackItem[];
    } catch {
      existing = [];
    }
    existing.unshift(item);
    await fs.mkdir(path.dirname(this.feedbackFilePath), { recursive: true });
    await fs.writeFile(
      this.feedbackFilePath,
      JSON.stringify(existing.slice(0, 500), null, 2),
      'utf8',
    );
    return item;
  }

  async updateFeedbackStatus(id: string, status: FeedbackStatus): Promise<UserFeedbackItem | null> {
    if (this.pool) {
      const res = await this.pool.query<{
        id: string;
        user_id: string;
        user_email: string;
        user_name: string;
        category: string;
        status: string;
        title: string;
        message: string;
        image_data_url: string;
        page: string;
        created_at: Date | string;
      }>(
        `UPDATE user_feedback
         SET status = $2
         WHERE id = $1
         RETURNING id, user_id, user_email, user_name, category, status, title, message, image_data_url, page, created_at`,
        [id, status],
      );
      if (res.rows.length === 0) return null;
      const r = res.rows[0];
      return {
        id: r.id,
        userId: r.user_id,
        userEmail: r.user_email,
        userName: r.user_name,
        category: r.category === 'bug' || r.category === 'feature' ? r.category : 'general',
        status: r.status === 'todo' || r.status === 'resolved' ? r.status : 'request',
        title: r.title || '',
        message: r.message,
        ...(r.image_data_url ? { imageDataUrl: r.image_data_url } : {}),
        page: r.page,
        createdAt:
          r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      };
    }

    try {
      const raw = await fs.readFile(this.feedbackFilePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return null;
      const list = parsed as UserFeedbackItem[];
      const target = list.find((f) => f.id === id);
      if (!target) return null;
      target.status = status;
      await fs.writeFile(this.feedbackFilePath, JSON.stringify(list, null, 2), 'utf8');
      return target;
    } catch {
      return null;
    }
  }

  async listFeedback(limit = 100): Promise<UserFeedbackItem[]> {
    if (this.pool) {
      const res = await this.pool
        .query<{
          id: string;
          user_id: string;
          user_email: string;
          user_name: string;
          category: string;
          status: string;
          title: string;
          message: string;
          image_data_url: string;
          page: string;
          created_at: Date | string;
        }>(
          `SELECT id, user_id, user_email, user_name, category, status, title, message, image_data_url, page, created_at
           FROM user_feedback
           ORDER BY created_at DESC
           LIMIT $1`,
          [limit],
        )
        .catch(() => ({ rows: [] }));
      return res.rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        userEmail: r.user_email,
        userName: r.user_name,
        category:
          r.category === 'bug' || r.category === 'feature' ? r.category : 'general',
        status:
          r.status === 'todo' || r.status === 'resolved' ? r.status : 'request',
        title: r.title || '',
        message: r.message,
        ...(r.image_data_url ? { imageDataUrl: r.image_data_url } : {}),
        page: r.page,
        createdAt:
          r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      }));
    }

    try {
      const raw = await fs.readFile(this.feedbackFilePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return (parsed as UserFeedbackItem[]).slice(0, limit).map((f) => ({
        ...f,
        status: f.status === 'todo' || f.status === 'resolved' ? f.status : 'request',
        title: f.title || '',
      }));
    } catch {
      return [];
    }
  }

  async recordTrafficEvent(params: {
    path: string;
    method: string;
    statusCode: number;
    countryCode: string;
    clientIp: string;
    userAgent: string;
  }): Promise<void> {
    const country = formatCountryName(params.countryCode);
    const { browser, os, deviceType } = parseUserAgent(params.userAgent);
    const clientIp = (params.clientIp || 'Unknown').trim().slice(0, 80);
    const cleanPath = (params.path || '/').trim().slice(0, 120);

    if (this.pool) {
      await this.pool.query(
        `INSERT INTO traffic_logs (path, method, status_code, country, client_ip, browser, os, device_type)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [cleanPath, params.method, params.statusCode, country, clientIp, browser, os, deviceType],
      );
      // Prune rows older than 30 days at most once per hour
      if (Date.now() - this.lastPruneAtMs > 60 * 60 * 1000) {
        this.lastPruneAtMs = Date.now();
        await this.pool.query(
          `DELETE FROM traffic_logs WHERE created_at < NOW() - INTERVAL '30 days'`,
        );
      }
      return;
    }

    this.memoryTrafficLogs.push({
      createdAtMs: Date.now(),
      path: cleanPath,
      country,
      clientIp,
      browser,
      os,
      deviceType,
    });
    if (this.memoryTrafficLogs.length > 5000) {
      this.memoryTrafficLogs.splice(0, this.memoryTrafficLogs.length - 5000);
    }
  }

  getUptimeSeconds(): number {
    return Math.max(0, Math.floor((Date.now() - SERVER_STARTED_AT_MS) / 1000));
  }

  async checkDatabaseHealth(): Promise<'operational' | 'degraded'> {
    if (this.pool) {
      try {
        await this.pool.query('SELECT 1');
        return 'operational';
      } catch {
        return 'degraded';
      }
    }
    try {
      await this.authStore.countUsers();
      return 'operational';
    } catch {
      return 'degraded';
    }
  }

  async getSystemStatus(): Promise<SystemStatusConfig> {
    if (this.pool) {
      const res = await this.pool.query<{ data: Partial<SystemStatusConfig> }>(
        'SELECT data FROM system_meta WHERE key = $1',
        [SYSTEM_STATUS_META_KEY],
      );
      if (res.rows.length > 0) {
        return normalizeSystemStatus(res.rows[0].data);
      }
      const defaults = createDefaultSystemStatus();
      await this.pool.query(
        'INSERT INTO system_meta (key, data, updated_at) VALUES ($1, $2::jsonb, NOW()) ON CONFLICT (key) DO NOTHING',
        [SYSTEM_STATUS_META_KEY, JSON.stringify(defaults)],
      );
      return defaults;
    }

    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      return normalizeSystemStatus(JSON.parse(raw) as Partial<SystemStatusConfig>);
    } catch {
      const defaults = createDefaultSystemStatus();
      await fs.mkdir(path.dirname(this.filePath), { recursive: true });
      await fs.writeFile(this.filePath, JSON.stringify(defaults, null, 2), 'utf8');
      return defaults;
    }
  }

  async updateSystemStatus(
    patch: Partial<{
      status: SystemStatusConfig['status'];
      statusMessage: string;
      appVersion: string;
      extensions: Partial<Record<ExtensionBrowserId, Partial<ExtensionReleaseStatus>>>;
      announcement: Partial<SystemStatusConfig['announcement']>;
    }>,
  ): Promise<SystemStatusConfig> {
    const current = await this.getSystemStatus();
    const now = new Date().toISOString();

    const nextExtensions: Record<ExtensionBrowserId, ExtensionReleaseStatus> = {
      chrome: { ...current.extensions.chrome },
      edge: { ...current.extensions.edge },
      firefox: { ...current.extensions.firefox },
    };

    if (patch.extensions) {
      for (const b of ['chrome', 'edge', 'firefox'] as ExtensionBrowserId[]) {
        const extPatch = patch.extensions[b];
        if (extPatch && typeof extPatch === 'object') {
          nextExtensions[b] = {
            ...nextExtensions[b],
            ...extPatch,
            browser: b,
            label: current.extensions[b].label,
            updatedAt: now,
          };
        }
      }
    }

    const announcementChanged =
      patch.announcement !== undefined &&
      (patch.announcement.title !== current.announcement.title ||
        patch.announcement.message !== current.announcement.message ||
        patch.announcement.displayMode !== current.announcement.displayMode ||
        (patch.announcement.enabled === true && !current.announcement.enabled));

    const next = normalizeSystemStatus({
      ...current,
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.statusMessage !== undefined ? { statusMessage: patch.statusMessage } : {}),
      ...(patch.appVersion !== undefined ? { appVersion: patch.appVersion } : {}),
      extensions: nextExtensions,
      announcement: {
        ...current.announcement,
        ...(patch.announcement ?? {}),
        id: announcementChanged ? `ann_${Date.now()}` : current.announcement.id,
      },
      updatedAt: now,
    });

    if (this.pool) {
      await this.pool.query(
        `INSERT INTO system_meta (key, data, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
        [SYSTEM_STATUS_META_KEY, JSON.stringify(next)],
      );
      return next;
    }

    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.writeFile(this.filePath, JSON.stringify(next, null, 2), 'utf8');
    return next;
  }

  async getAdminOverviewStats(range: AdminTimeRange = '7d'): Promise<AdminOverviewStats> {
    const uptimeSeconds = this.getUptimeSeconds();
    const events: AnalyticsEventLists = {
      requestMs: [],
      userCreatedMs: [],
      resumeCreatedMs: [],
      coverCreatedMs: [],
      jobAppliedMs: [],
    };
    const llmCounts = new Map<string, number>();
    const roleCounts = new Map<string, number>();
    const sourceCounts = new Map<string, number>();
    const appStatusCounts = new Map<string, number>();
    const pathCounts = new Map<string, number>();
    const countryCounts = new Map<string, number>();
    const browserCounts = new Map<string, number>();
    const osCounts = new Map<string, number>();
    const deviceCounts = new Map<string, number>();
    const ipCounts = new Map<string, number>();

    const windowMs =
      range === '24h'
        ? 24 * 60 * 60 * 1000
        : range === '7d'
          ? 7 * 24 * 60 * 60 * 1000
          : 30 * 24 * 60 * 60 * 1000;
    const cutoffMs = range === 'all' ? 0 : Date.now() - windowMs;

    const collectTrafficRows = (rows: TrafficLogEntry[]) => {
      for (const row of rows) {
        events.requestMs.push(row.createdAtMs);
        if (range === 'all' || row.createdAtMs >= cutoffMs) {
          incrementCount(pathCounts, row.path);
          incrementCount(countryCounts, row.country);
          incrementCount(browserCounts, row.browser);
          incrementCount(osCounts, row.os);
          incrementCount(deviceCounts, row.deviceType);
          incrementCount(ipCounts, row.clientIp);
        }
      }
    };

    const collectWorkspaceAnalytics = (ws: {
      profile?: Partial<UserProfile>;
      baseResumes?: BaseResumeRecord[];
      tailoredResumes?: Record<string, TailoredResume>;
      coverLetters?: Record<string, CoverLetterRecord>;
      applications?: Record<string, ApplicationRecord>;
      settings?: Partial<StoreData['settings']>;
    }) => {
      incrementCount(llmCounts, formatLlmChoiceLabel(ws.settings));

      const seenRolesForUser = new Set<string>();
      for (const r of ws.profile?.targetRoles ?? []) {
        const clean = r.trim();
        if (clean && !seenRolesForUser.has(clean.toLowerCase())) {
          seenRolesForUser.add(clean.toLowerCase());
          incrementCount(roleCounts, clean);
        }
      }
      if (seenRolesForUser.size === 0 && ws.profile?.currentTitle?.trim()) {
        incrementCount(roleCounts, ws.profile.currentTitle.trim());
      }

      for (const br of ws.baseResumes ?? []) {
        const ts = Date.parse(br.createdAt || br.updatedAt || '');
        if (Number.isFinite(ts)) events.resumeCreatedMs.push(ts);
      }
      for (const tr of Object.values(ws.tailoredResumes ?? {})) {
        const ts = Date.parse(tr.updatedAt || '');
        if (Number.isFinite(ts)) events.resumeCreatedMs.push(ts);
      }
      for (const cl of Object.values(ws.coverLetters ?? {})) {
        const ts = Date.parse(cl.updatedAt || '');
        if (Number.isFinite(ts)) events.coverCreatedMs.push(ts);
      }
      let appliedCount = 0;
      for (const app of Object.values(ws.applications ?? {})) {
        incrementCount(appStatusCounts, app.status || 'Saved');
        if (app.status && app.status !== 'Saved') {
          appliedCount += 1;
          const ts = Date.parse(app.appliedAt || app.updatedAt || '');
          if (Number.isFinite(ts)) events.jobAppliedMs.push(ts);
        }
      }
      return appliedCount;
    };

    if (this.pool) {
      const [usersRes, sessionsRes, workspacesRes, jobsRes, trafficRes] = await Promise.all([
        this.pool.query<{
          id: string;
          email: string;
          display_name: string;
          role: string;
          created_at: Date | string;
          has_active_session: boolean;
        }>(`
          SELECT u.id, u.email, u.display_name, u.role, u.created_at,
                 EXISTS (
                   SELECT 1 FROM sessions s
                   WHERE s.user_id = u.id AND s.expires_at > NOW()
                 ) AS has_active_session
          FROM users u
          ORDER BY u.created_at DESC
        `),
        this.pool.query<{ cnt: string }>(
          `SELECT COUNT(DISTINCT user_id) AS cnt FROM sessions WHERE expires_at > NOW()`,
        ),
        this.pool.query<{
          user_id: string;
          updated_at: Date | string;
          profile: Partial<UserProfile>;
          base_resumes: BaseResumeRecord[];
          tailored_resumes: Record<string, TailoredResume>;
          cover_letters: Record<string, CoverLetterRecord>;
          applications: Record<string, ApplicationRecord>;
          settings: Partial<StoreData['settings']>;
        }>(`
          SELECT user_id, updated_at, profile, base_resumes, tailored_resumes, cover_letters, applications, settings
          FROM user_workspaces
        `),
        this.pool.query<{ source_label: string; cnt: string }>(`
          SELECT COALESCE(NULLIF(data->>'atsType', ''), source, 'manual') AS source_label,
                 COUNT(*) AS cnt
          FROM jobs
          GROUP BY 1
        `),
        this.pool
          .query<{
            created_at: Date | string;
            path: string;
            country: string;
            client_ip: string;
            browser: string;
            os: string;
            device_type: string;
          }>(`
            SELECT created_at, path, country, client_ip, browser, os, device_type
            FROM traffic_logs
            WHERE created_at >= NOW() - INTERVAL '30 days'
            ORDER BY created_at DESC
            LIMIT 25000
          `)
          .catch(() => ({ rows: [] })),
      ]);

      collectTrafficRows(
        trafficRes.rows.map((r) => ({
          createdAtMs:
            r.created_at instanceof Date ? r.created_at.getTime() : Date.parse(String(r.created_at)),
          path: r.path,
          country: r.country,
          clientIp: r.client_ip,
          browser: r.browser,
          os: r.os,
          deviceType: r.device_type,
        })),
      );

      let totalJobs = 0;
      for (const row of jobsRes.rows) {
        const cnt = Number(row.cnt ?? 0);
        totalJobs += cnt;
        if (cnt > 0) {
          sourceCounts.set(row.source_label, (sourceCounts.get(row.source_label) ?? 0) + cnt);
        }
      }

      const wsByUserId = new Map<
        string,
        {
          updatedAt: string;
          baseCnt: number;
          tailoredCnt: number;
          coverCnt: number;
          appCnt: number;
        }
      >();
      let totalBaseResumes = 0;
      let totalTailoredResumes = 0;
      let totalCoverLetters = 0;
      let totalApplications = 0;
      let totalJobsApplied = 0;
      let activeUsers7d = 0;
      const sevenDaysAgoMs = Date.now() - 7 * 24 * 60 * 60 * 1000;

      for (const row of workspacesRes.rows) {
        const updatedIso =
          row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at);
        const baseList = Array.isArray(row.base_resumes) ? row.base_resumes : [];
        const tailoredMap = row.tailored_resumes && typeof row.tailored_resumes === 'object' ? row.tailored_resumes : {};
        const coverMap = row.cover_letters && typeof row.cover_letters === 'object' ? row.cover_letters : {};
        const appMap = row.applications && typeof row.applications === 'object' ? row.applications : {};

        const baseCnt = baseList.length;
        const tailoredCnt = Object.keys(tailoredMap).length;
        const coverCnt = Object.keys(coverMap).length;
        const appCnt = Object.keys(appMap).length;

        totalBaseResumes += baseCnt;
        totalTailoredResumes += tailoredCnt;
        totalCoverLetters += coverCnt;
        totalApplications += appCnt;
        totalJobsApplied += collectWorkspaceAnalytics({
          profile: row.profile,
          baseResumes: baseList,
          tailoredResumes: tailoredMap,
          coverLetters: coverMap,
          applications: appMap,
          settings: row.settings,
        });

        if (Date.parse(updatedIso) >= sevenDaysAgoMs) {
          activeUsers7d += 1;
        }
        wsByUserId.set(row.user_id, {
          updatedAt: updatedIso,
          baseCnt,
          tailoredCnt,
          coverCnt,
          appCnt,
        });
      }

      const onlineWindowMs = 60_000;
      const nowMs = Date.now();
      let onlineUsersNow = 0;

      const users: AdminUserSummary[] = usersRes.rows.map((u) => {
        const createdIso =
          u.created_at instanceof Date ? u.created_at.toISOString() : String(u.created_at);
        const createdMs = Date.parse(createdIso);
        if (Number.isFinite(createdMs)) events.userCreatedMs.push(createdMs);
        const wsKey = u.role === 'owner' ? 'owner' : u.id;
        const ws = wsByUserId.get(wsKey) ?? wsByUserId.get(u.id);
        const seenMs = this.lastSeenByUserId.get(u.id);
        const isOnline = Boolean(seenMs && nowMs - seenMs <= onlineWindowMs);
        if (isOnline) onlineUsersNow += 1;
        const lastSeenAt = seenMs ? new Date(seenMs).toISOString() : (ws?.updatedAt ?? null);
        return {
          id: u.id,
          displayName: u.display_name,
          email: u.email,
          role: u.role === 'owner' ? 'owner' : 'member',
          createdAt: createdIso,
          lastActiveAt: ws?.updatedAt ?? null,
          lastSeenAt,
          isOnline,
          hasActiveSession: Boolean(u.has_active_session),
          baseResumesCount: ws?.baseCnt ?? 0,
          tailoredResumesCount: ws?.tailoredCnt ?? 0,
          applicationsCount: ws?.appCnt ?? 0,
        };
      });

      const { timeSeries, period } = buildTimeSeriesAndPeriod(range, events);

      return {
        range,
        totalUsers: users.length,
        onlineUsersNow,
        activeSessionsUsers: Number(sessionsRes.rows[0]?.cnt ?? 0),
        activeUsers7d,
        totalBaseResumes,
        totalTailoredResumes,
        totalCoverLetters,
        totalJobs,
        totalApplications,
        totalJobsApplied,
        storageEngine: 'postgresql',
        uptimeSeconds,
        period,
        timeSeries,
        topLlmChoices: rankCounts(llmCounts),
        topTargetRoles: rankCounts(roleCounts),
        topJobSources: rankCounts(sourceCounts),
        applicationStatusBreakdown: rankCounts(appStatusCounts),
        topPaths: rankCounts(pathCounts),
        topCountries: rankCounts(countryCounts),
        topBrowsers: rankCounts(browserCounts),
        topOperatingSystems: rankCounts(osCounts),
        topDeviceTypes: rankCounts(deviceCounts),
        topClientIps: rankCounts(ipCounts),
        users,
      };
    }

    // SQLite / local mode aggregation
    collectTrafficRows(this.memoryTrafficLogs);
    const sqliteAuth = this.authStore as AuthStore;
    const rawUsers =
      typeof sqliteAuth.listUsersWithActiveSession === 'function'
        ? sqliteAuth.listUsersWithActiveSession()
        : [];
    const sevenDaysAgoMs = Date.now() - 7 * 24 * 60 * 60 * 1000;

    let totalBaseResumes = 0;
    let totalTailoredResumes = 0;
    let totalCoverLetters = 0;
    let totalJobs = 0;
    let totalApplications = 0;
    let totalJobsApplied = 0;
    let activeUsers7d = 0;
    let activeSessionsUsers = 0;
    let onlineUsersNow = 0;
    const onlineWindowMs = 60_000;
    const nowMs = Date.now();

    const users: AdminUserSummary[] = [];
    for (const u of rawUsers) {
      if (u.hasActiveSession) activeSessionsUsers += 1;
      const createdMs = Date.parse(u.createdAt);
      if (Number.isFinite(createdMs)) events.userCreatedMs.push(createdMs);
      const seenMs = this.lastSeenByUserId.get(u.id);
      const isOnline = Boolean(seenMs && nowMs - seenMs <= onlineWindowMs);
      if (isOnline) onlineUsersNow += 1;

      const userStore = await this.storeManager.getStoreForUser(u);
      const data = await userStore.read();
      const baseCnt = Array.isArray(data.baseResumes) ? data.baseResumes.length : 0;
      const tailoredCnt = Object.keys(data.tailoredResumes ?? {}).length;
      const coverCnt = Object.keys(data.coverLetters ?? {}).length;
      const jobsList = Array.isArray(data.jobs) ? data.jobs : [];
      const jobsCnt = jobsList.length;
      const appsCnt = Object.keys(data.applications ?? {}).length;
      const lastActiveAt = data.profile?.updatedAt || u.createdAt;

      for (const j of jobsList) {
        incrementCount(sourceCounts, j.atsType || j.source || 'manual');
      }

      totalBaseResumes += baseCnt;
      totalTailoredResumes += tailoredCnt;
      totalCoverLetters += coverCnt;
      totalJobs += jobsCnt;
      totalApplications += appsCnt;
      totalJobsApplied += collectWorkspaceAnalytics({
        profile: data.profile,
        baseResumes: data.baseResumes,
        tailoredResumes: data.tailoredResumes,
        coverLetters: data.coverLetters,
        applications: data.applications,
        settings: data.settings,
      });

      if (Date.parse(lastActiveAt) >= sevenDaysAgoMs) {
        activeUsers7d += 1;
      }

      users.push({
        id: u.id,
        displayName: u.displayName,
        email: u.email,
        role: u.role,
        createdAt: u.createdAt,
        lastActiveAt,
        lastSeenAt: seenMs ? new Date(seenMs).toISOString() : lastActiveAt,
        isOnline,
        hasActiveSession: u.hasActiveSession,
        baseResumesCount: baseCnt,
        tailoredResumesCount: tailoredCnt,
        applicationsCount: appsCnt,
      });
    }

    const { timeSeries, period } = buildTimeSeriesAndPeriod(range, events);

    return {
      range,
      totalUsers: users.length,
      onlineUsersNow,
      activeSessionsUsers,
      activeUsers7d,
      totalBaseResumes,
      totalTailoredResumes,
      totalCoverLetters,
      totalJobs,
      totalApplications,
      totalJobsApplied,
      storageEngine: 'sqlite',
      uptimeSeconds,
      period,
      timeSeries,
      topLlmChoices: rankCounts(llmCounts),
      topTargetRoles: rankCounts(roleCounts),
      topJobSources: rankCounts(sourceCounts),
      applicationStatusBreakdown: rankCounts(appStatusCounts),
      topPaths: rankCounts(pathCounts),
      topCountries: rankCounts(countryCounts),
      topBrowsers: rankCounts(browserCounts),
      topOperatingSystems: rankCounts(osCounts),
      topDeviceTypes: rankCounts(deviceCounts),
      topClientIps: rankCounts(ipCounts),
      users,
    };
  }
}
