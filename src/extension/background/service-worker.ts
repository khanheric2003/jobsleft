import type { JobPosting, SubmissionMode, UserProfile } from '../../shared/types.js';
import { resolveJobApplyUrl } from '../../shared/url-helper.js';
import type {
  AutomationExecutionResult,
  BackendPingResult,
  ExtensionContextPayload,
  ExtensionMessage,
  ExtensionSettings,
  PageStatusResponse,
  PendingAutoFillEntry,
  ResumeFilePayload,
  TabReviewState,
  TabStatusLog,
} from '../types.js';

declare const __JOBSLEFT_DEFAULT_BACKEND_URL__: string | undefined;

const DEFAULT_BACKEND_URL =
  typeof __JOBSLEFT_DEFAULT_BACKEND_URL__ === 'string' && __JOBSLEFT_DEFAULT_BACKEND_URL__
    ? __JOBSLEFT_DEFAULT_BACKEND_URL__
    : 'https://jobsleft.khanh-bui.com';
const DEFAULT_MODE: SubmissionMode = 'review';

const LOCAL_KEYS = {
  BACKEND_URL: 'backendUrl',
  SUBMISSION_MODE: 'submissionMode',
  ACTIVE_JOB_ID: 'activeJobId',
  EXTENSION_TOKEN: 'extensionToken',
  AUTH_TOKEN: 'authToken',
  FALLBACK_SESSION: 'jobsrightFallbackSessionState',
} as const;

const SESSION_KEYS = {
  PENDING_AUTOFILL: 'pendingAutoFillTabs',
  REVIEW_TABS: 'reviewTabs',
  TAB_LOGS: 'tabLogs',
} as const;

interface VolatileState {
  pendingAutoFillTabs: Record<string, PendingAutoFillEntry>;
  reviewTabs: Record<string, TabReviewState>;
  tabLogs: Record<string, TabStatusLog>;
}

const explicitNavigatingTabs = new Set<number>();
const activeAutomationTabs = new Set<number>();

// Serialize volatile state updates to avoid lost writes across concurrent events
let stateMutex: Promise<void> = Promise.resolve();
function withStateLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = stateMutex.then(fn, fn);
  stateMutex = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function getSessionStorageArea(): chrome.storage.StorageArea | null {
  if (typeof chrome !== 'undefined' && chrome.storage?.session) {
    return chrome.storage.session;
  }
  return null;
}

async function readVolatileState(): Promise<VolatileState> {
  const sessionArea = getSessionStorageArea();
  if (sessionArea) {
    const raw = await sessionArea.get([
      SESSION_KEYS.PENDING_AUTOFILL,
      SESSION_KEYS.REVIEW_TABS,
      SESSION_KEYS.TAB_LOGS,
    ]);
    return {
      pendingAutoFillTabs:
        (raw[SESSION_KEYS.PENDING_AUTOFILL] as Record<string, PendingAutoFillEntry> | undefined) ??
        {},
      reviewTabs:
        (raw[SESSION_KEYS.REVIEW_TABS] as Record<string, TabReviewState> | undefined) ?? {},
      tabLogs: (raw[SESSION_KEYS.TAB_LOGS] as Record<string, TabStatusLog> | undefined) ?? {},
    };
  }

  const fallback = await chrome.storage.local.get(LOCAL_KEYS.FALLBACK_SESSION);
  const stored = fallback[LOCAL_KEYS.FALLBACK_SESSION] as Partial<VolatileState> | undefined;
  return {
    pendingAutoFillTabs: stored?.pendingAutoFillTabs ?? {},
    reviewTabs: stored?.reviewTabs ?? {},
    tabLogs: stored?.tabLogs ?? {},
  };
}

async function writeVolatileState(state: VolatileState): Promise<void> {
  const sessionArea = getSessionStorageArea();
  if (sessionArea) {
    await sessionArea.set({
      [SESSION_KEYS.PENDING_AUTOFILL]: state.pendingAutoFillTabs,
      [SESSION_KEYS.REVIEW_TABS]: state.reviewTabs,
      [SESSION_KEYS.TAB_LOGS]: state.tabLogs,
    });
    return;
  }

  await chrome.storage.local.set({
    [LOCAL_KEYS.FALLBACK_SESSION]: state,
  });
}

async function updateVolatileState<T>(mutator: (state: VolatileState) => T | Promise<T>): Promise<T> {
  return withStateLock(async () => {
    const state = await readVolatileState();
    const result = await mutator(state);
    await writeVolatileState(state);
    return result;
  });
}

function normalizeBackendUrl(url?: string): string {
  const trimmed = (url ?? '').trim();
  if (!trimmed) return DEFAULT_BACKEND_URL;
  return trimmed.replace(/\/+$/, '');
}

async function getSettings(): Promise<ExtensionSettings> {
  const raw = await chrome.storage.local.get([
    LOCAL_KEYS.BACKEND_URL,
    LOCAL_KEYS.SUBMISSION_MODE,
    LOCAL_KEYS.ACTIVE_JOB_ID,
    LOCAL_KEYS.EXTENSION_TOKEN,
    LOCAL_KEYS.AUTH_TOKEN,
  ]);
  const modeRaw = raw[LOCAL_KEYS.SUBMISSION_MODE];
  const submissionMode: SubmissionMode = modeRaw === 'auto' || modeRaw === 'review' ? modeRaw : DEFAULT_MODE;
  return {
    backendUrl: normalizeBackendUrl(raw[LOCAL_KEYS.BACKEND_URL] as string | undefined),
    submissionMode,
    activeJobId: (raw[LOCAL_KEYS.ACTIVE_JOB_ID] as string | null | undefined) ?? null,
    extensionToken: (raw[LOCAL_KEYS.EXTENSION_TOKEN] as string | undefined) ?? '',
    authToken: (raw[LOCAL_KEYS.AUTH_TOKEN] as string | undefined) ?? '',
  };
}

async function setSettings(patch: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  const updateObj: Record<string, unknown> = {};
  if (patch.backendUrl !== undefined) {
    updateObj[LOCAL_KEYS.BACKEND_URL] = normalizeBackendUrl(patch.backendUrl);
  }
  if (patch.submissionMode !== undefined) {
    updateObj[LOCAL_KEYS.SUBMISSION_MODE] = patch.submissionMode;
  }
  if (patch.activeJobId !== undefined) {
    updateObj[LOCAL_KEYS.ACTIVE_JOB_ID] = patch.activeJobId;
  }
  if (patch.extensionToken !== undefined) {
    updateObj[LOCAL_KEYS.EXTENSION_TOKEN] = patch.extensionToken;
  }
  if (patch.authToken !== undefined) {
    updateObj[LOCAL_KEYS.AUTH_TOKEN] = patch.authToken;
  }
  if (Object.keys(updateObj).length > 0) {
    await chrome.storage.local.set(updateObj);
  }
  return getSettings();
}

async function backendFetch<T>(
  endpoint: string,
  init: RequestInit = {},
  overrideSettings?: { backendUrl?: string; extensionToken?: string },
): Promise<T> {
  const settings = await getSettings();
  const baseUrl = normalizeBackendUrl(overrideSettings?.backendUrl ?? settings.backendUrl);
  const token = overrideSettings?.extensionToken ?? settings.extensionToken;

  const headers = new Headers(init.headers ?? {});
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('x-extension-token', token);
  }
  if (settings.authToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${settings.authToken}`);
  }

  const response = await fetch(`${baseUrl}${endpoint}`, {
    ...init,
    headers,
  });

  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const errMsg =
      parsed && typeof parsed === 'object' && 'error' in parsed && typeof parsed.error === 'string'
        ? parsed.error
        : `HTTP ${response.status} from ${endpoint}`;
    throw new Error(errMsg);
  }

  return parsed as T;
}

function isHttpUrl(url?: string): boolean {
  if (!url) return false;
  return url.startsWith('http://') || url.startsWith('https://');
}

async function resolveTargetTabId(explicitTabId?: number): Promise<number | null> {
  if (typeof explicitTabId === 'number' && Number.isFinite(explicitTabId)) {
    try {
      const tab = await chrome.tabs.get(explicitTabId);
      if (tab.id !== undefined && isHttpUrl(tab.url ?? tab.pendingUrl)) {
        return tab.id;
      }
    } catch {
      // Tab no longer exists; fall through
    }
  }

  const activeTabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  for (const tab of activeTabs) {
    if (tab.id !== undefined && isHttpUrl(tab.url ?? tab.pendingUrl)) {
      return tab.id;
    }
  }

  const allTabs = await chrome.tabs.query({});
  const httpTabs = allTabs
    .filter((tab) => tab.id !== undefined && isHttpUrl(tab.url ?? tab.pendingUrl))
    .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));

  return httpTabs[0]?.id ?? null;
}

async function setTabLog(
  tabId: number,
  status: TabStatusLog['status'],
  message: string,
): Promise<void> {
  await updateVolatileState((state) => {
    state.tabLogs[String(tabId)] = {
      tabId,
      status,
      message,
      updatedAt: new Date().toISOString(),
    };
  });
}

async function sendToTabWithFallback<T = unknown>(tabId: number, message: ExtensionMessage): Promise<T> {
  try {
    return (await chrome.tabs.sendMessage(tabId, message)) as T;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const noReceiver =
      msg.includes('Receiving end does not exist') ||
      msg.includes('Could not establish connection') ||
      msg.includes('The message port closed');

    if (!noReceiver) {
      throw err;
    }

    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content.js'],
    });

    return (await chrome.tabs.sendMessage(tabId, message)) as T;
  }
}

function waitForTabComplete(
  tabId: number,
  options: { timeoutMs?: number; allowAlreadyComplete?: boolean } = {},
): Promise<chrome.tabs.Tab> {
  const timeoutMs = options.timeoutMs ?? 25000;
  const allowAlreadyComplete = options.allowAlreadyComplete ?? false;

  return new Promise((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    };

    const onUpdated = (updatedTabId: number, changeInfo: chrome.tabs.TabChangeInfo, tab: chrome.tabs.Tab) => {
      if (updatedTabId !== tabId) return;
      if (changeInfo.status === 'complete' && isHttpUrl(tab.url)) {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(tab);
      }
    };

    const onRemoved = (removedTabId: number) => {
      if (removedTabId !== tabId || settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Tab ${tabId} was closed before load completed`));
    };

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);

    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      chrome.tabs
        .get(tabId)
        .then((tab) => resolve(tab))
        .catch(() => reject(new Error(`Timed out waiting for tab ${tabId} to load`)));
    }, timeoutMs);

    if (allowAlreadyComplete) {
      chrome.tabs
        .get(tabId)
        .then((tab) => {
          if (!settled && tab.status === 'complete' && isHttpUrl(tab.url)) {
            settled = true;
            cleanup();
            resolve(tab);
          }
        })
        .catch(() => undefined);
    }
  });
}

async function fetchJobContextAndResume(
  jobId: string,
): Promise<{ context: ExtensionContextPayload; resumeFile: ResumeFilePayload | null }> {
  const contextRes = await backendFetch<{
    ok: true;
    job: ExtensionContextPayload['job'];
    profile: ExtensionContextPayload['profile'];
    tailoredResume: ExtensionContextPayload['tailoredResume'];
  }>(`/api/extension/context/${encodeURIComponent(jobId)}`);

  let resumeFile: ResumeFilePayload | null = null;
  try {
    const pdfRes = await backendFetch<ResumeFilePayload & { ok: true }>(
      `/api/extension/resumes/${encodeURIComponent(jobId)}/file?format=pdf`,
    );
    resumeFile = {
      jobId: pdfRes.jobId,
      tailoredResumeId: pdfRes.tailoredResumeId,
      version: pdfRes.version,
      filename: pdfRes.filename,
      mimeType: pdfRes.mimeType,
      base64: pdfRes.base64,
    };
  } catch {
    try {
      const txtRes = await backendFetch<ResumeFilePayload & { ok: true }>(
        `/api/extension/resumes/${encodeURIComponent(jobId)}/file?format=txt`,
      );
      resumeFile = {
        jobId: txtRes.jobId,
        tailoredResumeId: txtRes.tailoredResumeId,
        version: txtRes.version,
        filename: txtRes.filename,
        mimeType: txtRes.mimeType,
        base64: txtRes.base64,
      };
    } catch {
      // Fallback: synthesize plain text resume payload from tailoredResume.rawText if export endpoint is unavailable
      const rawText = contextRes.tailoredResume.rawText ?? '';
      const utf8Bytes = new TextEncoder().encode(rawText);
      let binary = '';
      for (const byte of utf8Bytes) {
        binary += String.fromCharCode(byte);
      }
      resumeFile = {
        jobId,
        tailoredResumeId: contextRes.tailoredResume.id,
        version: contextRes.tailoredResume.version,
        filename: `resume-${jobId}-v${contextRes.tailoredResume.version}.txt`,
        mimeType: 'text/plain',
        base64: btoa(binary),
      };
    }
  }

  return {
    context: {
      job: contextRes.job,
      profile: contextRes.profile,
      tailoredResume: contextRes.tailoredResume,
    },
    resumeFile,
  };
}

async function dispatchAutomationToTab(
  tabId: number,
  pendingEntry: PendingAutoFillEntry,
): Promise<AutomationExecutionResult> {
  if (activeAutomationTabs.has(tabId)) {
    return {
      ok: true,
      outcome: 'redirecting',
      message: 'Automation already in progress on tab',
    };
  }

  activeAutomationTabs.add(tabId);
  try {
    const tab = await chrome.tabs.get(tabId);
    const currentUrl = tab.url ?? '';
    await setTabLog(tabId, 'filling', `Scanning and filling ${currentUrl || 'page'}...`);

    const { context, resumeFile } = await fetchJobContextAndResume(pendingEntry.jobId);

    const updatedPending = await updateVolatileState((state) => {
      const existing = state.pendingAutoFillTabs[String(tabId)] ?? pendingEntry;
      existing.lastUrl = currentUrl;
      state.pendingAutoFillTabs[String(tabId)] = existing;
      return { ...existing };
    });

    let result: AutomationExecutionResult;
    try {
      result = await sendToTabWithFallback<AutomationExecutionResult>(tabId, {
        type: 'RUN_AUTOMATION',
        payload: {
          jobId: pendingEntry.jobId,
          mode: pendingEntry.mode,
          context,
          resumeFile,
          pendingEntry: updatedPending,
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // If the page started navigating mid-message (e.g. login redirect), keep pendingAutoFillTabs intact
      if (
        msg.includes('message channel closed') ||
        msg.includes('The message port closed') ||
        msg.includes('Receiving end does not exist')
      ) {
        await setTabLog(tabId, 'authenticating', 'Page is navigating; awaiting next step...');
        return {
          ok: true,
          outcome: 'redirecting',
          message: 'Page navigating; continuing automation after load',
        };
      }
      throw err;
    }

    if (result.outcome === 'authenticating' || result.outcome === 'redirecting') {
      await setTabLog(
        tabId,
        result.outcome === 'authenticating' ? 'authenticating' : 'filling',
        result.message,
      );
    } else if (result.outcome === 'awaiting_review') {
      await updateVolatileState((state) => {
        delete state.pendingAutoFillTabs[String(tabId)];
      });
      await setTabLog(tabId, 'awaiting_review', result.message);
    } else if (result.outcome === 'submitted') {
      await updateVolatileState((state) => {
        delete state.pendingAutoFillTabs[String(tabId)];
        delete state.reviewTabs[String(tabId)];
      });
      await setTabLog(tabId, 'submitted', result.message);
    } else if (result.outcome === 'error' || result.outcome === 'no_form') {
      await updateVolatileState((state) => {
        delete state.pendingAutoFillTabs[String(tabId)];
      });
      await setTabLog(tabId, 'error', result.error ?? result.message);
    }

    return result;
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    await updateVolatileState((state) => {
      delete state.pendingAutoFillTabs[String(tabId)];
    });
    await setTabLog(tabId, 'error', errorMessage);
    return {
      ok: false,
      outcome: 'error',
      message: errorMessage,
      error: errorMessage,
    };
  } finally {
    activeAutomationTabs.delete(tabId);
  }
}

function urlsMatchTarget(currentUrl: string | undefined, targetUrl: string): boolean {
  if (!currentUrl || !isHttpUrl(currentUrl)) return false;
  try {
    const a = new URL(currentUrl);
    const b = new URL(targetUrl);
    return a.origin === b.origin && a.pathname.replace(/\/+$/, '') === b.pathname.replace(/\/+$/, '');
  } catch {
    return currentUrl === targetUrl;
  }
}

async function handlePingBackend(msg: Extract<ExtensionMessage, { type: 'PING_BACKEND' }>): Promise<BackendPingResult> {
  const settings = await getSettings();
  const backendUrl = normalizeBackendUrl(msg.backendUrl ?? settings.backendUrl);
  const extensionToken = msg.extensionToken ?? settings.extensionToken;

  if (msg.backendUrl !== undefined || msg.extensionToken !== undefined) {
    await setSettings({
      backendUrl,
      extensionToken,
    });
  }

  try {
    const health = await backendFetch<{
      ok: boolean;
      status: string;
      ollama?: { reachable: boolean };
    }>('/api/health', {}, { backendUrl, extensionToken });

    const hb = await backendFetch<{
      ok: boolean;
      defaultSubmissionMode: SubmissionMode;
      activeJobId: string | null;
    }>(
      '/api/extension/heartbeat',
      {
        method: 'POST',
        body: JSON.stringify({
          activeJobId: settings.activeJobId,
          event: 'ping',
        }),
      },
      { backendUrl, extensionToken },
    );

    return {
      ok: true,
      reachable: true,
      backendUrl,
      status: health.status,
      defaultSubmissionMode: hb.defaultSubmissionMode,
      activeJobId: hb.activeJobId,
      ollamaReachable: health.ollama?.reachable ?? false,
    };
  } catch (err) {
    return {
      ok: false,
      reachable: false,
      backendUrl,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function handleOpenJobTab(
  msg: Extract<ExtensionMessage, { type: 'OPEN_JOB_TAB' }>,
): Promise<{ ok: boolean; tabId?: number; url?: string; automation?: AutomationExecutionResult; error?: string }> {
  const settings = await getSettings();
  const mode = msg.mode ?? settings.submissionMode;
  await setSettings({ activeJobId: msg.jobId, submissionMode: mode });

  const { context } = await fetchJobContextAndResume(msg.jobId);
  const targetUrl = resolveJobApplyUrl(context.job, settings.backendUrl);
  if (!isHttpUrl(targetUrl)) {
    return { ok: false, error: `Job ${msg.jobId} does not have a valid HTTP(S) URL` };
  }

  let tabId: number;
  if (typeof msg.tabId === 'number') {
    explicitNavigatingTabs.add(msg.tabId);
    const waitPromise = waitForTabComplete(msg.tabId);
    try {
      await chrome.tabs.update(msg.tabId, { url: targetUrl, active: true });
      await waitPromise;
    } finally {
      explicitNavigatingTabs.delete(msg.tabId);
    }
    tabId = msg.tabId;
  } else {
    const created = await chrome.tabs.create({ url: targetUrl, active: true });
    if (created.id === undefined) {
      return { ok: false, error: 'Failed to create browser tab' };
    }
    tabId = created.id;
    explicitNavigatingTabs.add(tabId);
    try {
      await waitForTabComplete(tabId, { allowAlreadyComplete: true });
    } finally {
      explicitNavigatingTabs.delete(tabId);
    }
  }

  if (msg.navigate === false) {
    return { ok: true, tabId, url: targetUrl };
  }

  const pendingEntry: PendingAutoFillEntry = {
    tabId,
    jobId: msg.jobId,
    mode,
    targetUrl,
    startedAt: new Date().toISOString(),
    stepCount: 0,
    loginAttempted: false,
  };

  await updateVolatileState((state) => {
    delete state.reviewTabs[String(tabId)];
    state.pendingAutoFillTabs[String(tabId)] = pendingEntry;
  });

  await backendFetch('/api/extension/heartbeat', {
    method: 'POST',
    body: JSON.stringify({ activeJobId: msg.jobId, event: 'open_job_tab' }),
  }).catch(() => undefined);

  const automation = await dispatchAutomationToTab(tabId, pendingEntry);
  return { ok: automation.ok, tabId, url: targetUrl, automation, error: automation.error };
}

async function handleStartScanAndFill(
  msg: Extract<ExtensionMessage, { type: 'START_SCAN_AND_FILL' }>,
): Promise<{ ok: boolean; tabId?: number; automation?: AutomationExecutionResult; error?: string }> {
  const settings = await getSettings();
  const jobId = msg.jobId ?? settings.activeJobId;
  const mode = msg.mode ?? settings.submissionMode;

  if (!jobId) {
    return { ok: false, error: 'No active job selected' };
  }

  await setSettings({ activeJobId: jobId, submissionMode: mode });

  let tabId = await resolveTargetTabId(msg.tabId);
  const { context } = await fetchJobContextAndResume(jobId);
  const targetUrl = resolveJobApplyUrl(context.job, settings.backendUrl);

  if (tabId === null) {
    if (msg.navigateIfNeeded && isHttpUrl(targetUrl)) {
      return handleOpenJobTab({
        type: 'OPEN_JOB_TAB',
        jobId,
        mode,
        navigate: true,
      });
    }
    return { ok: false, error: 'No target HTTP(S) tab found' };
  }

  if (msg.navigateIfNeeded && isHttpUrl(targetUrl)) {
    const tab = await chrome.tabs.get(tabId);
    if (!urlsMatchTarget(tab.url, targetUrl)) {
      explicitNavigatingTabs.add(tabId);
      const waitPromise = waitForTabComplete(tabId);
      try {
        await chrome.tabs.update(tabId, { url: targetUrl });
        await waitPromise;
      } finally {
        explicitNavigatingTabs.delete(tabId);
      }
    }
  }

  const pendingEntry: PendingAutoFillEntry = {
    tabId,
    jobId,
    mode,
    targetUrl,
    startedAt: new Date().toISOString(),
    stepCount: 0,
    loginAttempted: false,
  };

  await updateVolatileState((state) => {
    delete state.reviewTabs[String(tabId)];
    state.pendingAutoFillTabs[String(tabId)] = pendingEntry;
  });

  await backendFetch('/api/extension/heartbeat', {
    method: 'POST',
    body: JSON.stringify({ activeJobId: jobId, event: 'start_scan_and_fill' }),
  }).catch(() => undefined);

  const automation = await dispatchAutomationToTab(tabId, pendingEntry);
  return {
    ok: automation.ok,
    tabId,
    automation,
    error: automation.error,
  };
}

async function handleGetPageStatus(
  msg: Extract<ExtensionMessage, { type: 'GET_PAGE_STATUS' }>,
): Promise<PageStatusResponse> {
  const tabId = await resolveTargetTabId(msg.tabId);
  if (tabId === null) {
    return {
      ok: true,
      tabId: null,
      pendingAutoFill: null,
      reviewState: null,
      contentStatus: null,
      lastLog: null,
    };
  }

  const [tab, state] = await Promise.all([
    chrome.tabs.get(tabId).catch(() => null),
    readVolatileState(),
  ]);

  const key = String(tabId);
  const pendingAutoFill = state.pendingAutoFillTabs[key] ?? null;
  let reviewState = state.reviewTabs[key] ?? null;
  const lastLog = state.tabLogs[key] ?? null;

  let contentStatus: PageStatusResponse['contentStatus'] = null;
  if (tab && isHttpUrl(tab.url)) {
    try {
      contentStatus = await chrome.tabs.sendMessage(tabId, {
        type: 'GET_CONTENT_STATUS',
      } satisfies ExtensionMessage);
      if (contentStatus?.awaitingReview && contentStatus.filledSummary && !reviewState) {
        const settings = await getSettings();
        reviewState = {
          tabId,
          awaitingReview: true,
          jobId: settings.activeJobId ?? '',
          tailoredResumeId: settings.activeJobId ? `tr_${settings.activeJobId}` : '',
          tailoredResumeVersion: 1,
          mode: settings.submissionMode,
          atsDetected: contentStatus.atsDetected ?? 'generic',
          filledSummary: contentStatus.filledSummary,
          updatedAt: new Date().toISOString(),
        };
      }
    } catch {
      // Content script not injected or page unreachable; rely on session storage state
    }
  }

  return {
    ok: true,
    tabId,
    url: tab?.url,
    pendingAutoFill,
    reviewState,
    contentStatus,
    lastLog,
  };
}

async function handleGetCredentials(
  msg: Extract<ExtensionMessage, { type: 'GET_CREDENTIALS' }>,
  sender: chrome.runtime.MessageSender,
): Promise<{ ok: boolean; site?: string; username?: string; password?: string; error?: string }> {
  const senderTabId = sender.tab?.id;
  if (senderTabId === undefined) {
    return { ok: false, error: 'GET_CREDENTIALS must originate from an active tab' };
  }

  const state = await readVolatileState();
  const pending = state.pendingAutoFillTabs[String(senderTabId)];
  if (!pending) {
    return { ok: false, error: 'Tab does not have an active scan-and-fill session' };
  }

  const targetUrl = msg.url ?? sender.tab?.url;
  let hostname = msg.hostname;
  if (!hostname && targetUrl) {
    try {
      hostname = new URL(targetUrl).hostname;
    } catch {
      hostname = undefined;
    }
  }

  try {
    const res = await backendFetch<{
      ok: true;
      site: string;
      username: string;
      password: string;
    }>('/api/extension/credentials', {
      method: 'POST',
      body: JSON.stringify({
        url: targetUrl,
        hostname,
        site: msg.site,
      }),
    });
    return res;
  } catch (err) {
    // Fallback to locally stored sign-up credentials in chrome.storage.local (e.g. Workday/Taleo)
    try {
      const local = await chrome.storage.local.get('signupCredentials');
      const creds = local.signupCredentials as { email?: string; password?: string } | undefined;
      if (creds?.email && creds?.password) {
        return {
          ok: true,
          site: 'local-signup',
          username: creds.email,
          password: creds.password,
        };
      }
    } catch {
      // Ignore storage error
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function handleConfirmSubmit(
  msg: Extract<ExtensionMessage, { type: 'CONFIRM_SUBMIT' }>,
): Promise<{ ok: boolean; tabId?: number; result?: AutomationExecutionResult; error?: string }> {
  const tabId = await resolveTargetTabId(msg.tabId);
  if (tabId === null) {
    return { ok: false, error: 'No target tab found for confirmation' };
  }

  try {
    const result = await sendToTabWithFallback<AutomationExecutionResult>(tabId, {
      type: 'EXECUTE_SUBMIT',
    });

    if (result.outcome === 'submitted') {
      await updateVolatileState((state) => {
        delete state.reviewTabs[String(tabId)];
        delete state.pendingAutoFillTabs[String(tabId)];
      });
      await setTabLog(tabId, 'submitted', result.message);
    }

    return { ok: result.ok, tabId, result, error: result.error };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    await setTabLog(tabId, 'error', error);
    return { ok: false, tabId, error };
  }
}

async function handleReportOutcome(
  msg: Extract<ExtensionMessage, { type: 'REPORT_OUTCOME' }>,
  sender: chrome.runtime.MessageSender,
): Promise<{ ok: boolean; application?: unknown; error?: string }> {
  const tabId = sender.tab?.id;
  try {
    const res = await backendFetch<{ ok: true; application: unknown }>('/api/extension/outcome', {
      method: 'POST',
      body: JSON.stringify({
        jobId: msg.jobId,
        status: msg.status,
        tailoredResumeId: msg.tailoredResumeId,
        tailoredResumeVersion: msg.tailoredResumeVersion,
        submissionMode: msg.submissionMode,
        atsDetected: msg.atsDetected,
        note: msg.note,
      }),
    });

    if (tabId !== undefined) {
      await updateVolatileState((state) => {
        delete state.reviewTabs[String(tabId)];
        delete state.pendingAutoFillTabs[String(tabId)];
      });
      await setTabLog(
        tabId,
        'submitted',
        `Reported ${msg.status} (${msg.atsDetected}) for job ${msg.jobId}`,
      );
    }

    return res;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// Resume automation automatically after login redirects or redirect-based multi-step ATS flows
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete') return;
  if (!isHttpUrl(tab.url)) return;
  if (explicitNavigatingTabs.has(tabId)) return;

  void (async () => {
    const state = await readVolatileState();
    const pending = state.pendingAutoFillTabs[String(tabId)];
    if (!pending) return;

    // Small settle delay so document_idle content script listeners finish registering
    await new Promise((r) => setTimeout(r, 120));
    const latestState = await readVolatileState();
    const stillPending = latestState.pendingAutoFillTabs[String(tabId)];
    if (!stillPending || explicitNavigatingTabs.has(tabId)) return;

    await dispatchAutomationToTab(tabId, stillPending);
  })();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  explicitNavigatingTabs.delete(tabId);
  activeAutomationTabs.delete(tabId);
  void updateVolatileState((state) => {
    delete state.pendingAutoFillTabs[String(tabId)];
    delete state.reviewTabs[String(tabId)];
    delete state.tabLogs[String(tabId)];
  });
});

chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, sendResponse) => {
  void (async () => {
    switch (message.type) {
      case 'PING_BACKEND':
        return handlePingBackend(message);

      case 'EXTENSION_AUTH_ME': {
        return backendFetch<{
          ok: true;
          authenticated: boolean;
          hasUsers: boolean;
          user: { id: string; email: string; displayName: string; role: string } | null;
        }>('/api/auth/me');
      }

      case 'EXTENSION_LOGIN': {
        const res = await backendFetch<{
          ok: true;
          user: { id: string; email: string; displayName: string; role: string };
          token: string;
        }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email: message.email, password: message.password }),
        });
        if (res.token) {
          await setSettings({ authToken: res.token, activeJobId: null });
        }
        return res;
      }

      case 'EXTENSION_LOGOUT': {
        try {
          await backendFetch('/api/auth/logout', { method: 'POST' });
        } catch {
          // Ignore network error on logout
        }
        await setSettings({ authToken: '', activeJobId: null });
        return { ok: true };
      }

      case 'GET_JOBS': {
        const [jobsRes, appsRes] = await Promise.all([
          backendFetch<{ ok: true; jobs: JobPosting[] }>('/api/jobs'),
          backendFetch<{
            ok: true;
            applications: Array<{ jobId: string; status: string }>;
          }>('/api/applications').catch(() => ({ ok: true as const, applications: [] })),
        ]);
        const appliedIds = new Set(
          (appsRes.applications ?? [])
            .filter((a) => a.status && a.status !== 'Saved')
            .map((a) => a.jobId),
        );
        return {
          ok: true,
          jobs: (jobsRes.jobs ?? []).filter((j) => !appliedIds.has(j.id)),
        };
      }

      case 'GET_PROFILE': {
        const res = await backendFetch<{ ok: true; profile: UserProfile }>('/api/profile');
        return res;
      }

      case 'SAVE_PROFILE': {
        const res = await backendFetch<{ ok: true; profile: UserProfile }>('/api/profile', {
          method: 'PUT',
          body: JSON.stringify(message.patch),
        });
        return res;
      }

      case 'ADD_CURRENT_TAB_JOB': {
        const tabId = await resolveTargetTabId(message.tabId);
        if (tabId === null) {
          return { ok: false, error: 'No active HTTP(S) tab found to capture.' };
        }
        const tab = await chrome.tabs.get(tabId);
        let scraped: {
          title?: string;
          company?: string;
          companyLogoUrl?: string;
          companyUrl?: string;
          location?: string;
          description?: string;
          url?: string;
          applyUrl?: string;
          source?: 'linkedin' | 'indeed' | 'glassdoor' | 'jobright' | 'manual';
          structuredDetails?: Record<string, unknown>;
        } = {
          title: tab.title ?? 'Captured Job',
          url: tab.url ?? '',
          description: '',
        };

        // If on jobright.ai, listen for a newly opened external apply tab when clicking
        // "APPLY WITH AUTOFILL" -> "Apply Without Customizing"
        let capturedExternalUrl: string | null = null;
        const isJobright = (tab.url ?? '').toLowerCase().includes('jobright.ai');
        let tabCreatedListener: ((created: chrome.tabs.Tab) => void) | null = null;
        let tabUpdatedListener:
          | ((updatedTabId: number, changeInfo: chrome.tabs.TabChangeInfo) => void)
          | null = null;
        const watchedNewTabIds = new Set<number>();

        if (isJobright) {
          tabCreatedListener = (created: chrome.tabs.Tab) => {
            if (created.id !== undefined) {
              watchedNewTabIds.add(created.id);
            }
            const candidate = created.pendingUrl || created.url || '';
            if (isHttpUrl(candidate) && !candidate.toLowerCase().includes('jobright.ai')) {
              capturedExternalUrl = candidate;
            }
          };
          tabUpdatedListener = (updatedTabId: number, changeInfo: chrome.tabs.TabChangeInfo) => {
            if (!watchedNewTabIds.has(updatedTabId)) return;
            const candidate = changeInfo.url || '';
            if (isHttpUrl(candidate) && !candidate.toLowerCase().includes('jobright.ai')) {
              capturedExternalUrl = candidate;
            }
          };
          chrome.tabs.onCreated.addListener(tabCreatedListener);
          chrome.tabs.onUpdated.addListener(tabUpdatedListener);
        }

        try {
          const [execResult] = await chrome.scripting.executeScript({
            target: { tabId },
            func: async () => {
              const host = window.location.hostname.toLowerCase();
              const extNoiseRe =
                /add this job to view your match score|tailor your resume|ask orion|apply with autofill|jobsleft|jobright/i;
              const linkedInParts = host.includes('linkedin.com')
                ? (document.title || '')
                    .replace(/\s*\|\s*LinkedIn\s*$/i, '')
                    .split(/\s*\|\s*/)
                    .map((s) => s.trim())
                    .filter(Boolean)
                : [];
              const validH1 =
                Array.from(document.querySelectorAll('h1'))
                  .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
                  .find((t) => t.length >= 2 && t.length <= 140 && !extNoiseRe.test(t)) || '';
              const h1 =
                (host.includes('linkedin.com')
                  ? document
                      .querySelector(
                        '.job-details-jobs-unified-top-card__job-title h1, .top-card-layout__title, h1.t-24',
                      )
                      ?.textContent?.replace(/\s+/g, ' ')
                      .trim() ||
                    validH1 ||
                    linkedInParts[0]
                  : validH1) || document.title.replace(/\s*\|\s*LinkedIn\s*$/i, '').trim();
              const metaCompany =
                (host.includes('linkedin.com')
                  ? document
                      .querySelector(
                        '.job-details-jobs-unified-top-card__company-name a, .job-details-jobs-unified-top-card__company-name, .topcard__org-name-link, a[href*="/company/"]',
                      )
                      ?.textContent?.replace(/\s+/g, ' ')
                      .trim() || linkedInParts[1]
                  : '') ||
                document.querySelector('meta[property="og:site_name"]')?.getAttribute('content') ||
                host.replace(/^www\./, '');
              const linkedInDescEl = host.includes('linkedin.com')
                ? document.querySelector<HTMLElement>(
                    '#job-details, .jobs-description__content, .jobs-box__html-content, .show-more-less-html__markup',
                  )
                : null;
              const mainText = linkedInDescEl?.innerText?.trim()
                ? linkedInDescEl.innerText
                    .replace(/\r\n/g, '\n')
                    .replace(/\n{3,}/g, '\n\n')
                    .trim()
                    .slice(0, 5000)
                : (document.querySelector('main')?.innerText || document.body?.innerText || '')
                    .replace(/\r\n/g, '\n')
                    .split('\n')
                    .map((l) => l.trim())
                    .filter((l) => l && !extNoiseRe.test(l))
                    .join('\n')
                    .replace(/\n{3,}/g, '\n\n')
                    .trim()
                    .slice(0, 5000);

              let applyUrl = window.location.href;
              let company = metaCompany;
              let companyLogoUrl = '';
              let companyUrl = '';
              let location = '';
              let source: 'linkedin' | 'indeed' | 'glassdoor' | 'jobright' | 'manual' = 'manual';
              let structuredDetails: Record<string, unknown> | undefined;

              if (host.includes('linkedin.com')) source = 'linkedin';
              else if (host.includes('indeed.com')) source = 'indeed';
              else if (host.includes('glassdoor.')) source = 'glassdoor';
              else if (host.includes('jobright.ai')) source = 'jobright';

              // Extract company logo image from DOM (works on Jobright, LinkedIn, Indeed, Glassdoor)
              const logoImg =
                document.querySelector<HTMLImageElement>('img[alt="company-logo"]') ||
                document.querySelector<HTMLImageElement>('img[src*="company-logo"]') ||
                document.querySelector<HTMLImageElement>('img[src*="media.licdn.com/dms/image"]') ||
                document.querySelector<HTMLImageElement>('img[alt*="logo" i]');
              if (logoImg?.src && logoImg.src.startsWith('http')) {
                companyLogoUrl = logoImg.src;
              }

              // Helper to extract <li> bullets under any heading matching pattern
              const extractBulletsUnderHeading = (headingRe: RegExp): string[] => {
                const headings = Array.from(document.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, p, div, span'));
                for (const h of headings) {
                  const txt = (h.textContent ?? '').trim();
                  if (txt.length > 0 && txt.length < 40 && headingRe.test(txt)) {
                    let container: HTMLElement | null = h.parentElement;
                    for (let depth = 0; depth < 3 && container; depth += 1) {
                      const lis = Array.from(container.querySelectorAll('li'))
                        .map((li) => (li.textContent ?? '').replace(/\s+/g, ' ').trim())
                        .filter((t) => t.length > 4);
                      if (lis.length > 0) return Array.from(new Set(lis));
                      container = container.parentElement;
                    }
                  }
                }
                return [];
              };

              // Parse structured sections from the page text (works great on Jobright & standard career pages)
              const rawLines = (document.querySelector('main')?.innerText || document.body?.innerText || '')
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter(Boolean);

              const extractSectionLines = (headingRe: RegExp, stopRe: RegExp): string[] => {
                const startIdx = rawLines.findIndex((l) => headingRe.test(l));
                if (startIdx < 0) return [];
                const collected: string[] = [];
                for (let i = startIdx + 1; i < rawLines.length; i += 1) {
                  if (stopRe.test(rawLines[i])) break;
                  if (rawLines[i].length > 2) collected.push(rawLines[i]);
                }
                return collected;
              };

              // Fix: never treat UI buttons like "Share", "Report Issue", "Overview" as company name
              const badCompanyRe = /^(share|report issue|original job post|overview|company|apply|save|back|close|early applicant|jobright|insider connection|\d+\+?\s*applicants?)$/i;
              const isValidComp = (s?: string | null): boolean =>
                Boolean(s && s.trim().length >= 2 && s.trim().length <= 65 && !badCompanyRe.test(s.trim()));

              const exactCompEl =
                document.querySelector<HTMLElement>('[class*="index_company-name"]') ||
                document.querySelector<HTMLElement>('[class*="company-name"]');
              if (isValidComp(exactCompEl?.textContent)) {
                company = exactCompEl!.textContent!.trim();
              } else {
                // Match "CompanyName · 2 weeks ago" or "Insider Connection @CompanyName"
                const dotLine = rawLines.find((l) => /^.+\s*·\s*\d+\s*(minute|hour|day|week|month)s?\s*ago$/i.test(l));
                const dotComp = dotLine ? dotLine.split('·')[0].trim() : '';
                const insiderLine = rawLines.find((l) => /insider\s+connection\s+@(.+)/i.test(l));
                const insiderComp = insiderLine?.match(/insider\s+connection\s+@(.+)/i)?.[1]?.trim() ?? '';
                const hiringLine = rawLines.find((l) => /^([A-Z][A-Za-z0-9 &.,'-]{1,50})\s+is\s+hiring\b/.test(l));
                const hiringComp = hiringLine?.match(/^([A-Z][A-Za-z0-9 &.,'-]{1,50})\s+is\s+hiring\b/)?.[1]?.trim() ?? '';

                if (isValidComp(dotComp)) company = dotComp;
                else if (isValidComp(insiderComp)) company = insiderComp;
                else if (isValidComp(hiringComp)) company = hiringComp;
              }

              if (host.includes('jobright.ai')) {
                const headingStop = /^(Responsibilities|Qualification|Qualifications|Benefits|Company|Insider Connection|Funding|Leadership Team|Recent News|Find Any Email|AI Tools)$/i;

                const domResp = extractBulletsUnderHeading(/^Responsibilities$/i);
                const responsibilities =
                  domResp.length > 0
                    ? domResp
                    : extractSectionLines(/^Responsibilities$/i, headingStop);

                const qualAll = extractSectionLines(/^Qualifications?$/i, /^(Benefits|Company|Funding|Leadership Team|Recent News|AI Tools)$/i);
                const reqIdx = qualAll.findIndex((l) => /^Required$/i.test(l));
                const prefIdx = qualAll.findIndex((l) => /^Preferred$/i.test(l));
                const domReq = extractBulletsUnderHeading(/^Required$/i);
                const domPref = extractBulletsUnderHeading(/^Preferred$/i);
                const qualificationsRequired =
                  domReq.length > 0
                    ? domReq
                    : reqIdx >= 0
                      ? qualAll.slice(reqIdx + 1, prefIdx > reqIdx ? prefIdx : undefined)
                      : qualAll.filter((l) => l.length > 25);
                const qualificationsPreferred =
                  domPref.length > 0
                    ? domPref
                    : prefIdx >= 0
                      ? qualAll.slice(prefIdx + 1)
                      : [];

                const domBen = extractBulletsUnderHeading(/^Benefits$/i);
                const benefits =
                  domBen.length > 0
                    ? domBen
                    : extractSectionLines(/^Benefits$/i, /^(Company|Funding|Leadership Team|Recent News|AI Tools)$/i);

                const companyLines = extractSectionLines(/^Company$/i, /^(Recent News|AI Tools)$/i);
                const newsLines = extractSectionLines(/^Recent News$/i, /^(AI Tools)$/);

                const founded = companyLines.find((l) => /^Founded in/i.test(l));
                const size = companyLines.find((l) => /employees/i.test(l));
                const websiteText = companyLines.find((l) => /^https?:\/\//i.test(l));
                const companyAnchor = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href^="http"]')).find(
                  (a) =>
                    !a.href.includes('jobright.ai') &&
                    !a.href.includes('linkedin.com') &&
                    !a.href.includes('twitter.com') &&
                    !a.href.includes('x.com') &&
                    !a.href.includes('crunchbase.com') &&
                    !a.href.includes('glassdoor.com') &&
                    a.textContent &&
                    /^(https?:\/\/|www\.)/i.test(a.textContent.trim()),
                );
                const website = companyAnchor?.href || websiteText;
                if (website) companyUrl = website;

                const stageIdx = companyLines.findIndex((l) => /^Current Stage$/i.test(l));
                const stage = stageIdx >= 0 ? companyLines[stageIdx + 1] : undefined;
                const glassdoorIdx = companyLines.findIndex((l) => /^Glassdoor$/i.test(l));
                const glassdoorRating =
                  glassdoorIdx >= 0 && /^\d(\.\d)?$/.test(companyLines[glassdoorIdx + 1] ?? '')
                    ? companyLines[glassdoorIdx + 1]
                    : undefined;
                const companyDesc = companyLines.find(
                  (l) =>
                    l.length > 40 &&
                    !/^Founded|^http|employees/i.test(l),
                );

                // If company name still looks generic, take first short line under Company section
                if (
                  (!company || company.toLowerCase().includes('jobright')) &&
                  companyLines[0] &&
                  companyLines[0].length < 60
                ) {
                  company = companyLines[0];
                }

                // Extract leadership pairs under "Leadership Team"
                const leadership: Array<{ name: string; title: string }> = [];
                const leadIdx = companyLines.findIndex((l) => /^Leadership Team$/i.test(l));
                if (leadIdx >= 0) {
                  const sub = companyLines
                    .slice(leadIdx + 1)
                    .filter((l) => !/^(leader-logo|linkedin)$/i.test(l));
                  for (let i = 0; i + 1 < sub.length; i += 2) {
                    leadership.push({ name: sub[i], title: sub[i + 1] });
                  }
                }

                // Extract recent news triples (source, title, date)
                const recentNews: Array<{ source?: string; title: string; date?: string }> = [];
                for (let i = 0; i < newsLines.length; i += 1) {
                  if (/^\d{4}-\d{2}-\d{2}$/.test(newsLines[i]) && i >= 2) {
                    recentNews.push({
                      source: newsLines[i - 2],
                      title: newsLines[i - 1],
                      date: newsLines[i],
                    });
                  }
                }

                // Extract company name & metadata near top
                const postedIdx = rawLines.findIndex((l) => /ago$/i.test(l));
                if (
                  (!company || company.toLowerCase().includes('jobright')) &&
                  postedIdx > 0 &&
                  rawLines[postedIdx - 1].length < 60
                ) {
                  company = rawLines[postedIdx - 1].replace(/^·\s*/, '');
                }
                const empType = rawLines.find((l) => /^(Full-time|Part-time|Contract|Internship)/i.test(l));
                const seniority = rawLines.find((l) => /^(New Grad|Entry Level|Mid Level|Senior|Staff|Intern)/i.test(l));
                const expLvl = rawLines.find((l) => /^\d+\+?\s*years?\s*exp/i.test(l));
                const locLine = rawLines.find((l) =>
                  /^(Canada|United States|Remote|Ontario|Alberta|British Columbia|Toronto|Vancouver|Edmonton|Calgary|Montreal|New York|San Francisco|Seattle)/i.test(l),
                );
                if (locLine) location = locLine;

                const summaryLine = rawLines.find(
                  (l) => l.length > 80 && l.toLowerCase().includes(company.toLowerCase()),
                );

                // Extract Jobright exact score breakdown (Overall %, Tier, Experience Level %, Skill %, Education Match %)
                const parsePctNear = (labelRe: RegExp): number | undefined => {
                  const idx = rawLines.findIndex((l) => labelRe.test(l));
                  if (idx < 0) return undefined;
                  const sameLine = rawLines[idx].match(/(\d{1,3})\s*%/);
                  if (sameLine) return Number(sameLine[1]);
                  const nextLine = rawLines[idx + 1]?.match(/^(\d{1,3})\s*%$/);
                  if (nextLine) return Number(nextLine[1]);
                  return undefined;
                };
                const tierIdx = rawLines.findIndex((l) =>
                  /^(STRONG|GREAT|GOOD|FAIR|POOR)\s+MATCH$/i.test(l),
                );
                let overallScore: number | undefined;
                let matchTier: string | undefined;
                if (tierIdx >= 0) {
                  matchTier = rawLines[tierIdx].toUpperCase();
                  const prevPct = rawLines[tierIdx - 1]?.match(/^(\d{1,3})\s*%$/);
                  if (prevPct) overallScore = Number(prevPct[1]);
                }
                const expLevelScore = parsePctNear(/^Experience Level$/i);
                const skillScore = parsePctNear(/^Skill$/i);
                const eduMatchScore = parsePctNear(/^Education Match$/i);
                const scoreBreakdown =
                  overallScore !== undefined ||
                  expLevelScore !== undefined ||
                  skillScore !== undefined ||
                  eduMatchScore !== undefined
                    ? {
                        overall: overallScore,
                        tier: matchTier,
                        experienceLevel: expLevelScore,
                        skill: skillScore,
                        educationMatch: eduMatchScore,
                      }
                    : undefined;

                // Extract Qualification skill tags using Jobright's check/good SVG icon
                const matchedSkillTags: string[] = [];
                const missingSkillTags: string[] = [];
                const qualHeading = Array.from(
                  document.querySelectorAll<HTMLElement>('h1, h2, h3, h4, div, span'),
                ).find((el) => /^Qualifications?$/i.test((el.textContent ?? '').trim()));
                if (qualHeading) {
                  let qualContainer: HTMLElement | null = qualHeading.parentElement;
                  for (let d = 0; d < 3 && qualContainer; d += 1) {
                    const candidateTags = Array.from(
                      qualContainer.querySelectorAll<HTMLElement>('button, span, div, a'),
                    ).filter((el) => {
                      if (el.offsetParent === null) return false;
                      const txt = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
                      if (txt.length < 2 || txt.length > 42) return false;
                      if (/^(Qualification|Required|Preferred|Represents|Find out|Benefits|Responsibilities)/i.test(txt)) {
                        return false;
                      }
                      // Leaf-like pill tag (no block children or only svg/span)
                      const childEls = Array.from(el.children);
                      const hasOnlyInlineOrSvg = childEls.every((c) =>
                        ['SVG', 'SPAN', 'I', 'IMG'].includes(c.tagName.toUpperCase()),
                      );
                      const hasCheckSvg = Boolean(
                        el.querySelector('svg[aria-label="check"], use[href*="#good"]'),
                      );
                      const cls = (el.className || '').toString().toLowerCase();
                      const looksLikeTag =
                        hasCheckSvg ||
                        cls.includes('tag') ||
                        cls.includes('skill') ||
                        cls.includes('chip') ||
                        cls.includes('badge');
                      return hasOnlyInlineOrSvg && looksLikeTag;
                    });
                    if (candidateTags.length > 0) {
                      const seenTags = new Set<string>();
                      for (const tagEl of candidateTags) {
                        const label = (tagEl.textContent ?? '').replace(/\s+/g, ' ').trim();
                        const key = label.toLowerCase();
                        if (!label || seenTags.has(key)) continue;
                        seenTags.add(key);
                        const hasCheck = Boolean(
                          tagEl.querySelector('svg[aria-label="check"], use[href*="#good"]'),
                        );
                        if (hasCheck) {
                          matchedSkillTags.push(label);
                        } else {
                          missingSkillTags.push(label);
                        }
                      }
                      break;
                    }
                    qualContainer = qualContainer.parentElement;
                  }
                }

                structuredDetails = {
                  summary: summaryLine,
                  employmentType: empType,
                  seniority,
                  experienceLevel: expLvl,
                  ...(matchedSkillTags.length > 0 ? { matchedSkillTags } : {}),
                  ...(missingSkillTags.length > 0 ? { missingSkillTags } : {}),
                  ...(scoreBreakdown ? { scoreBreakdown } : {}),
                  responsibilities,
                  qualificationsRequired,
                  qualificationsPreferred,
                  benefits,
                  companyInfo: {
                    description: companyDesc,
                    founded,
                    size,
                    website,
                    stage,
                    glassdoorRating,
                    leadership,
                    recentNews,
                  },
                };

                // Try "Original Job Post" link first
                const origLink = Array.from(document.querySelectorAll<HTMLAnchorElement>('a')).find(
                  (a) => /original\s+job\s+post/i.test(a.textContent ?? '') && a.href,
                );
                if (origLink?.href && !origLink.href.toLowerCase().includes('jobright.ai')) {
                  applyUrl = origLink.href;
                } else {
                  const findBtn = (pattern: RegExp): HTMLElement | null => {
                    const els = Array.from(
                      document.querySelectorAll<HTMLElement>('button, a, [role="button"], span, div'),
                    );
                    for (const el of els) {
                      if (el.offsetParent === null) continue;
                      const txt = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
                      if (txt.length > 0 && txt.length <= 45 && pattern.test(txt)) {
                        return el;
                      }
                    }
                    return null;
                  };

                  let skipBtn = findBtn(/apply\s+without\s+customizing/i);
                  if (!skipBtn) {
                    const applyBtn = findBtn(/^apply\s+with\s+autofill$|^apply\s+now$/i);
                    if (applyBtn) {
                      applyBtn.click();
                      const deadline = Date.now() + 2500;
                      while (Date.now() < deadline) {
                        await new Promise((r) => setTimeout(r, 150));
                        skipBtn = findBtn(/apply\s+without\s+customizing/i);
                        if (skipBtn) break;
                      }
                    }
                  }

                  if (skipBtn) {
                    const anchor =
                      skipBtn instanceof HTMLAnchorElement ? skipBtn : skipBtn.closest('a');
                    if (anchor?.href && !anchor.href.toLowerCase().includes('jobright.ai')) {
                      applyUrl = anchor.href;
                    } else {
                      skipBtn.click();
                      await new Promise((r) => setTimeout(r, 900));
                    }
                  }
                }
              }

              return {
                title: h1.slice(0, 140),
                company: company.slice(0, 80),
                companyLogoUrl: companyLogoUrl || undefined,
                companyUrl: companyUrl || undefined,
                location,
                description: mainText,
                url: window.location.href,
                applyUrl,
                source,
                structuredDetails,
              };
            },
          });
          if (execResult?.result) {
            scraped = execResult.result;
          }
        } catch {
          // Use basic tab metadata
        } finally {
          if (tabCreatedListener) chrome.tabs.onCreated.removeListener(tabCreatedListener);
          if (tabUpdatedListener) chrome.tabs.onUpdated.removeListener(tabUpdatedListener);
        }

        const resolvedApplyUrl = capturedExternalUrl || scraped.applyUrl || scraped.url || tab.url;
        const res = await backendFetch<{ ok: true; job: JobPosting }>('/api/jobs/submit', {
          method: 'POST',
          body: JSON.stringify({
            title: scraped.title || tab.title || 'Captured Job',
            company: scraped.company || 'External Company',
            companyLogoUrl: scraped.companyLogoUrl,
            companyUrl: scraped.companyUrl,
            location: scraped.location || undefined,
            url: scraped.url || tab.url,
            applyUrl: resolvedApplyUrl,
            source: scraped.source,
            description: scraped.description || `Job captured from ${tab.url}`,
            structuredDetails: scraped.structuredDetails,
          }),
        });
        await setSettings({ activeJobId: res.job.id });
        return res;
      }

      case 'IMPORT_PAGE_JOBS': {
        const tabId = await resolveTargetTabId(message.tabId);
        if (tabId === null) {
          return { ok: false, error: 'No active HTTP(S) tab found.' };
        }
        const [execResult] = await chrome.scripting.executeScript({
          target: { tabId },
          func: async () => {
            const host = window.location.hostname.toLowerCase();
            const origin = window.location.origin;
            const results: Array<{
              title: string;
              company: string;
              companyLogoUrl?: string;
              location: string;
              url: string;
              applyUrl: string;
              description: string;
              salaryRange?: string;
              source: 'linkedin' | 'indeed' | 'glassdoor' | 'jobright' | 'manual';
            }> = [];
            const seen = new Set<string>();

            const toAbs = (href?: string | null): string => {
              if (!href) return '';
              try {
                return new URL(href, origin).href;
              } catch {
                return '';
              }
            };

            const pushJob = (item: (typeof results)[number]) => {
              const title = item.title.replace(/\s+/g, ' ').trim();
              const url = item.url.trim();
              if (!title || title.length < 3 || !url || seen.has(url)) return;
              seen.add(url);
              results.push({
                ...item,
                title: title.slice(0, 140),
                company: item.company.replace(/\s+/g, ' ').trim().slice(0, 80) || 'Company',
                location: item.location.replace(/\s+/g, ' ').trim().slice(0, 80) || 'Remote / Unspecified',
                description: item.description.replace(/\s+/g, ' ').trim().slice(0, 2000),
              });
            };

            if (host.includes('linkedin.com')) {
              const EXTENSION_NOISE_RE =
                /add this job to view your match score|tailor your resume|ask orion|apply with autofill|jobsleft|jobright|insider connection|early applicant|be an early applicant/i;

              // Auto-expand LinkedIn left rail: only scroll the left rail and click a left-rail "See more jobs" <button>
              const clickShowMoreIfPresent = (scope: ParentNode): boolean => {
                const btns = Array.from(scope.querySelectorAll<HTMLButtonElement>('button'));
                const showMore = btns.find((b) => {
                  const txt = (b.textContent || '').replace(/\s+/g, ' ').trim();
                  return /^(see more jobs|show more jobs|load more jobs)$/i.test(txt);
                });
                if (showMore) {
                  showMore.click();
                  return true;
                }
                return false;
              };

              const scrollLinkedInRail = async () => {
                // Find the scrollable left-rail list container (tall narrow scrollable element on the left half)
                const scrollables = Array.from(document.querySelectorAll<HTMLElement>('div, ul, section')).filter(
                  (el) => {
                    const st = window.getComputedStyle(el);
                    if (st.overflowY !== 'auto' && st.overflowY !== 'scroll') return false;
                    const rect = el.getBoundingClientRect();
                    return rect.left < window.innerWidth * 0.45 && rect.width >= 240 && rect.width <= 680 && el.scrollHeight > el.clientHeight + 80;
                  },
                );
                const rail = scrollables.sort((a, b) => b.scrollHeight - a.scrollHeight)[0];
                if (rail) {
                  for (let step = 0; step < 4; step += 1) {
                    rail.scrollTop = Math.min(rail.scrollHeight, rail.scrollTop + 700);
                    await new Promise((r) => setTimeout(r, 220));
                    if (clickShowMoreIfPresent(rail)) {
                      await new Promise((r) => setTimeout(r, 500));
                    }
                  }
                  rail.scrollTop = 0;
                  await new Promise((r) => setTimeout(r, 150));
                }
              };

              await scrollLinkedInRail();

              const extractLinkedInJobId = (el: Element | null, href?: string | null): string => {
                if (href) {
                  const m =
                    href.match(/\/jobs\/view\/(\d+)/) ||
                    href.match(/[?&](?:currentJobId|jobId)=(\d+)/);
                  if (m?.[1]) return m[1];
                }
                if (el) {
                  const attrCandidates = [
                    el.getAttribute('data-occludable-job-id'),
                    el.getAttribute('data-job-id'),
                    el.getAttribute('data-entity-urn'),
                    el.getAttribute('data-chameleon-result-urn'),
                    el.closest('[data-occludable-job-id]')?.getAttribute('data-occludable-job-id'),
                    el.closest('[data-job-id]')?.getAttribute('data-job-id'),
                    el.closest('[data-entity-urn]')?.getAttribute('data-entity-urn'),
                    el.querySelector('[data-occludable-job-id]')?.getAttribute('data-occludable-job-id'),
                    el.querySelector('[data-job-id]')?.getAttribute('data-job-id'),
                    el.querySelector('[data-entity-urn*="jobPosting"]')?.getAttribute('data-entity-urn'),
                    el.querySelector('[data-chameleon-result-urn*="jobPosting"]')?.getAttribute('data-chameleon-result-urn'),
                  ];
                  for (const attr of attrCandidates) {
                    const m = (attr || '').match(/(\d{7,12})/);
                    if (m?.[1]) return m[1];
                  }
                  const htmlMatch = (el.outerHTML || '').match(
                    /(?:jobPosting[:/]|jobs\/view\/|currentJobId=|data-occludable-job-id="|data-job-id=")(\d{7,12})/i,
                  );
                  if (htmlMatch?.[1]) return htmlMatch[1];
                }
                return '';
              };

              const cleanLinkedInTitle = (raw: string): string => {
                const cleaned = raw.replace(/\s+/g, ' ').trim();
                if (!cleaned || EXTENSION_NOISE_RE.test(cleaned)) return '';
                // LinkedIn often duplicates title text for visually-hidden accessibility spans
                const half = Math.floor(cleaned.length / 2);
                if (cleaned.length >= 10 && cleaned.length % 2 === 0) {
                  const a = cleaned.slice(0, half).trim();
                  const b = cleaned.slice(half).trim();
                  if (a && a === b) return a;
                }
                const words = cleaned.split(' ');
                if (words.length >= 4 && words.length % 2 === 0) {
                  const mid = words.length / 2;
                  const firstHalf = words.slice(0, mid).join(' ');
                  const secondHalf = words.slice(mid).join(' ');
                  if (firstHalf === secondHalf) return firstHalf;
                }
                return cleaned.replace(/\s+with verification$/i, '').trim();
              };

              const getCleanTextWithoutHidden = (el: Element | null): string => {
                if (!el) return '';
                const clone = el.cloneNode(true) as Element;
                clone
                  .querySelectorAll('.visually-hidden, .sr-only, [id*="jobright"], [class*="jobright"]')
                  .forEach((n) => n.remove());
                return (clone.textContent || '').replace(/\s+/g, ' ').trim();
              };

              const parseLinkedInCard = (card: Element, fallbackLink?: HTMLAnchorElement | null) => {
                const linkEl =
                  fallbackLink ||
                  card.querySelector<HTMLAnchorElement>(
                    'a.job-card-list__title--link, a.job-card-list__title, a.job-card-container__link, a.base-card__full-link, a[href*="/jobs/view/"], a[href*="currentJobId="]',
                  );
                const rawHref = linkEl?.getAttribute('href') || '';
                const jobId = extractLinkedInJobId(card, rawHref);
                // Always canonicalize LinkedIn URLs by jobId to eliminate query-param duplicates
                const url = jobId
                  ? `https://www.linkedin.com/jobs/view/${jobId}/`
                  : rawHref && (rawHref.includes('/jobs/view/') || rawHref.includes('currentJobId='))
                    ? toAbs(rawHref.split('?')[0])
                    : '';
                if (!url) return;

                const titleCandidates = [
                  linkEl?.querySelector('span[aria-hidden="true"]'),
                  linkEl?.querySelector('strong'),
                  linkEl,
                  card.querySelector('h3.base-search-card__title, h3, strong'),
                ];
                let title = '';
                for (const cand of titleCandidates) {
                  const t = cleanLinkedInTitle(getCleanTextWithoutHidden(cand ?? null));
                  if (t && t.length >= 3 && t.length <= 120) {
                    title = t;
                    break;
                  }
                }
                if (!title && linkEl?.getAttribute('aria-label')) {
                  title = cleanLinkedInTitle(linkEl.getAttribute('aria-label') || '');
                }

                let company = getCleanTextWithoutHidden(
                  card.querySelector(
                    '.artdeco-entity-lockup__subtitle, .job-card-container__primary-description, .base-search-card__subtitle, .job-card-container__company-name, h4',
                  ),
                );
                if (EXTENSION_NOISE_RE.test(company)) company = '';

                let location = getCleanTextWithoutHidden(
                  card.querySelector(
                    '.artdeco-entity-lockup__caption, .job-card-container__metadata-item, .job-search-card__location',
                  ),
                );
                if (EXTENSION_NOISE_RE.test(location)) location = '';

                // Fallback for LinkedIn SDUI/React cards with obfuscated class names: parse clean lines
                if (!title || !company || !location) {
                  const cleanCard = card.cloneNode(true) as Element;
                  cleanCard
                    .querySelectorAll('.visually-hidden, .sr-only, [id*="jobright"], [class*="jobright"], button')
                    .forEach((n) => n.remove());
                  const lines = (cleanCard.textContent || '')
                    .split(/\r?\n/)
                    .map((l) => l.replace(/\s+/g, ' ').trim())
                    .filter(
                      (l) =>
                        l.length >= 2 &&
                        l.length <= 120 &&
                        !EXTENSION_NOISE_RE.test(l) &&
                        !/^(Promoted|Easy Apply|Actively recruiting|Viewed|Saved|Applied|Dismiss|Save|Show more|Verified)$/i.test(l) &&
                        !/^\d+\s+(day|hour|week|month|minute)s?\s+ago$/i.test(l),
                    );
                  const deduped: string[] = [];
                  for (const line of lines) {
                    const norm = cleanLinkedInTitle(line);
                    if (norm && !deduped.some((d) => d.toLowerCase() === norm.toLowerCase())) {
                      deduped.push(norm);
                    }
                  }
                  if (!title && deduped[0]) title = deduped[0];
                  if (!company) {
                    const compLine = deduped.find((l) => l.toLowerCase() !== title.toLowerCase());
                    if (compLine) company = compLine;
                  }
                  if (!location) {
                    const locLine = deduped.find(
                      (l) =>
                        l.toLowerCase() !== title.toLowerCase() &&
                        l.toLowerCase() !== company.toLowerCase(),
                    );
                    if (locLine) location = locLine;
                  }
                }

                // Strip LinkedIn "Company · Location" inline separator if combined
                if (company.includes(' · ')) {
                  const [cPart, lPart] = company.split(' · ');
                  company = cPart.trim();
                  if (!location && lPart) location = lPart.trim();
                }

                const logoImg = card.querySelector<HTMLImageElement>(
                  'img[src*="company-logo"], img.ivm-view-attr__img--centered, img.EntityPhoto-square-4, img[alt*="logo" i]',
                );
                const companyLogoUrl =
                  logoImg?.src && /^https?:\/\//i.test(logoImg.src) ? logoImg.src : undefined;

                if (title && !EXTENSION_NOISE_RE.test(title)) {
                  pushJob({
                    title,
                    company,
                    location,
                    url,
                    applyUrl: url,
                    ...(companyLogoUrl ? { companyLogoUrl } : {}),
                    description: `${title} at ${company || 'Company'} (${location || 'See posting'}) — imported from LinkedIn`,
                    source: 'linkedin',
                  });
                }
              };

              // Pass 1: Known LinkedIn card containers (classic Ember + scaffold + SDUI React)
              const cards = document.querySelectorAll(
                '[data-occludable-job-id], [data-job-id], [data-view-name="job-card"], [data-entity-urn*="jobPosting"], [data-chameleon-result-urn*="jobPosting"], .job-card-container, .jobs-search-results__list-item, li.scaffold-layout__list-item, .base-card',
              );
              cards.forEach((card) => parseLinkedInCard(card));

              // Pass 2: ALWAYS scan all /jobs/view/, currentJobId=, and jobId= links on the page too
              const links = document.querySelectorAll<HTMLAnchorElement>(
                'a[href*="/jobs/view/"], a[href*="currentJobId="], a[href*="jobId="]',
              );
              links.forEach((link) => {
                const container =
                  link.closest('li, article, [role="listitem"], [data-occludable-job-id], [data-job-id]') ||
                  link.parentElement?.parentElement ||
                  link;
                parseLinkedInCard(container, link);
              });

              // Pass 3: Scan left-rail list items & div cards (handles obfuscated React/SDUI cards with Dismiss button or company logo)
              const dismissCards: HTMLElement[] = [];
              const seenCardEls = new Set<Element>();
              const collectCard = (el: Element | null) => {
                if (!el || seenCardEls.has(el)) return;
                seenCardEls.add(el);
                if (el instanceof HTMLElement) dismissCards.push(el);
                parseLinkedInCard(el);
              };

              document.querySelectorAll('ul li, [role="list"] [role="listitem"]').forEach((li) => {
                if (
                  li.querySelector('a[href*="/jobs/"], button[aria-label*="Dismiss" i], img[src*="company-logo"]')
                ) {
                  collectCard(li);
                }
              });

              // Also anchor on every Dismiss (×) button in the left job list (works even when LinkedIn uses pure <div> cards)
              document
                .querySelectorAll<HTMLButtonElement>(
                  'button[aria-label*="Dismiss" i], button[aria-label*="Hide" i]',
                )
                .forEach((btn) => {
                  let node: HTMLElement | null = btn.parentElement;
                  for (let depth = 0; depth < 6 && node; depth += 1) {
                    const rect = node.getBoundingClientRect();
                    if (
                      rect.width >= 200 &&
                      rect.width <= 620 &&
                      rect.height >= 65 &&
                      rect.height <= 280 &&
                      node.querySelector('img')
                    ) {
                      collectCard(node);
                      break;
                    }
                    node = node.parentElement;
                  }
                });

              // Pass 4: If LinkedIn's React SDUI hid job IDs behind onClick handlers (so static scan found <= 1 job),
              // click each visible left-rail card briefly to read its currentJobId + right-pane details!
              if (results.length <= 1 && dismissCards.length > 1) {
                const readActiveDetailPane = (): {
                  jobId: string;
                  title: string;
                  company: string;
                  location: string;
                  description: string;
                } => {
                  const jobId = extractLinkedInJobId(document.body, window.location.href);
                  const docParts = (document.title || '')
                    .replace(/\s*\|\s*LinkedIn\s*$/i, '')
                    .split(/\s*\|\s*/)
                    .map((s) => s.trim())
                    .filter(Boolean);
                  const h1 =
                    document
                      .querySelector(
                        '.job-details-jobs-unified-top-card__job-title h1, .top-card-layout__title, h1.t-24',
                      )
                      ?.textContent?.replace(/\s+/g, ' ')
                      .trim() ||
                    Array.from(document.querySelectorAll('h1'))
                      .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
                      .find((t) => t.length >= 2 && t.length <= 140 && !EXTENSION_NOISE_RE.test(t)) ||
                    docParts[0] ||
                    '';
                  const company =
                    document
                      .querySelector(
                        '.job-details-jobs-unified-top-card__company-name a, .job-details-jobs-unified-top-card__company-name, .topcard__org-name-link, a[href*="/company/"]',
                      )
                      ?.textContent?.replace(/\s+/g, ' ')
                      .trim() ||
                    docParts[1] ||
                    '';
                  const location =
                    document
                      .querySelector(
                        '.job-details-jobs-unified-top-card__bullet, .topcard__flavor--bullet',
                      )
                      ?.textContent?.replace(/\s+/g, ' ')
                      .trim() || '';
                  const descEl = document.querySelector<HTMLElement>(
                    '#job-details, .jobs-description__content, .jobs-box__html-content, .show-more-less-html__markup',
                  );
                  const description = descEl?.innerText?.trim()
                    ? descEl.innerText.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 5000)
                    : `${h1} at ${company} — imported from LinkedIn`;
                  return { jobId, title: cleanLinkedInTitle(h1), company, location, description };
                };

                const maxClicks = Math.min(dismissCards.length, 15);
                for (let idx = 0; idx < maxClicks; idx += 1) {
                  if (!window.location.pathname.includes('/jobs')) break;
                  const cardEl = dismissCards[idx];
                  const prevHref = window.location.href;
                  // NEVER click company/people/alumni links — only click a /jobs/ link, strong/h3 title, or the card itself
                  const safeJobLink = cardEl.querySelector<HTMLAnchorElement>(
                    'a[href*="/jobs/view/"], a[href*="currentJobId="]',
                  );
                  const clickTarget =
                    safeJobLink ||
                    cardEl.querySelector<HTMLElement>('strong, h3') ||
                    cardEl;
                  clickTarget.click();
                  const deadline = Date.now() + 650;
                  while (Date.now() < deadline && window.location.href === prevHref) {
                    await new Promise((r) => setTimeout(r, 80));
                  }
                  if (!window.location.pathname.includes('/jobs')) break;
                  await new Promise((r) => setTimeout(r, 120));
                  const active = readActiveDetailPane();
                  if (active.jobId && active.title) {
                    const url = `https://www.linkedin.com/jobs/view/${active.jobId}/`;
                    const logoImg = cardEl.querySelector<HTMLImageElement>(
                      'img[src*="company-logo"], img.ivm-view-attr__img--centered, img',
                    );
                    const companyLogoUrl =
                      logoImg?.src && /^https?:\/\//i.test(logoImg.src) ? logoImg.src : undefined;
                    pushJob({
                      title: active.title,
                      company: active.company,
                      location: active.location,
                      url,
                      applyUrl: url,
                      ...(companyLogoUrl ? { companyLogoUrl } : {}),
                      description: active.description,
                      source: 'linkedin',
                    });
                  }
                }
              }

              // Pass 3: Single open job detail pane fallback
              if (results.length === 0) {
                const docTitleParts = (document.title || '')
                  .replace(/\s*\|\s*LinkedIn\s*$/i, '')
                  .split(/\s*\|\s*/)
                  .map((s) => s.trim())
                  .filter(Boolean);
                const rawH1 =
                  Array.from(document.querySelectorAll('h1'))
                    .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
                    .find((t) => t.length >= 3 && !EXTENSION_NOISE_RE.test(t)) || '';
                const heading = rawH1 || docTitleParts[0] || '';
                const jobId = extractLinkedInJobId(document.body, window.location.href);
                const url = jobId ? `https://www.linkedin.com/jobs/view/${jobId}/` : window.location.href;
                if (heading && /\/jobs\//i.test(window.location.pathname)) {
                  const company =
                    document
                      .querySelector(
                        '.job-details-jobs-unified-top-card__company-name, .topcard__org-name-link, a[href*="/company/"]',
                      )
                      ?.textContent?.replace(/\s+/g, ' ')
                      .trim() ||
                    docTitleParts[1] ||
                    '';
                  const location =
                    document
                      .querySelector(
                        '.job-details-jobs-unified-top-card__bullet, .topcard__flavor--bullet',
                      )
                      ?.textContent?.replace(/\s+/g, ' ')
                      .trim() || '';
                  pushJob({
                    title: cleanLinkedInTitle(heading),
                    company,
                    location,
                    url,
                    applyUrl: url,
                    description:
                      document
                        .querySelector('.jobs-description__content, .show-more-less-html__markup, main')
                        ?.textContent?.replace(/\s+/g, ' ')
                        .trim()
                        .slice(0, 2000) || `${heading} at ${company} — imported from LinkedIn`,
                    source: 'linkedin',
                  });
                }
              }
            } else if (host.includes('indeed.com')) {
              const cards = document.querySelectorAll(
                '.job_seen_beacon, .resultContent, [data-jk], li .cardOutline',
              );
              cards.forEach((card) => {
                const linkEl = card.querySelector<HTMLAnchorElement>(
                  'h2.jobTitle a, a.jcs-JobTitle, a[data-jk]',
                );
                const title = linkEl?.textContent?.trim() || '';
                const company =
                  card.querySelector('[data-testid="company-name"], .companyName')?.textContent?.trim() || '';
                const location =
                  card.querySelector('[data-testid="text-location"], .companyLocation')?.textContent?.trim() || '';
                const salary =
                  card.querySelector('.salary-snippet-container, [data-testid="attribute_snippet_testid"]')?.textContent?.trim() ||
                  undefined;
                const snippet =
                  card.querySelector('.job-snippet, [data-testid="jobsnippet_footer"]')?.textContent?.trim() || '';
                const url = toAbs(linkEl?.getAttribute('href'));
                pushJob({
                  title,
                  company,
                  location,
                  url,
                  applyUrl: url,
                  salaryRange: salary,
                  description: snippet || `${title} at ${company} (${location}) — imported from Indeed`,
                  source: 'indeed',
                });
              });
            } else if (host.includes('glassdoor.')) {
              const cards = document.querySelectorAll(
                '[data-test="jobListing"], li.JobsList_jobListItem__wjTHv, article',
              );
              cards.forEach((card) => {
                const linkEl = card.querySelector<HTMLAnchorElement>(
                  'a[data-test="job-title"], a[href*="/job-listing/"], a[href*="/partner/jobListing"]',
                );
                const title = linkEl?.textContent?.trim() || '';
                const company =
                  card.querySelector('[data-test="emp-name"], .EmployerProfile_compactEmployerName__LE242')?.textContent?.trim() || '';
                const location =
                  card.querySelector('[data-test="emp-location"], .JobCard_location__rCz3x')?.textContent?.trim() || '';
                const salary =
                  card.querySelector('[data-test="detailSalary"]')?.textContent?.trim() || undefined;
                const url = toAbs(linkEl?.getAttribute('href'));
                pushJob({
                  title,
                  company,
                  location,
                  url,
                  applyUrl: url,
                  salaryRange: salary,
                  description: `${title} at ${company} (${location}) — imported from Glassdoor`,
                  source: 'glassdoor',
                });
              });
            } else if (host.includes('jobright.ai')) {
              const links = document.querySelectorAll<HTMLAnchorElement>('a[href*="/jobs/info/"]');
              links.forEach((linkEl) => {
                const card =
                  linkEl.closest('[class*="job-card"], [class*="jobCard"], [class*="index_job-card"], [class*="index_job"], article, li') ??
                  linkEl.parentElement?.parentElement ??
                  linkEl.parentElement;
                const titleEl =
                  card?.querySelector<HTMLElement>('[class*="index_job-title"], h2[class*="job-title"], h2, h3') ??
                  linkEl;
                const title = titleEl?.textContent?.trim() || linkEl.textContent?.trim() || '';
                const logoEl =
                  card?.querySelector<HTMLImageElement>('img[alt="company-logo"]') ||
                  card?.querySelector<HTMLImageElement>('img[src*="company-logo"]') ||
                  card?.querySelector<HTMLImageElement>('img[src*="media.licdn.com"]') ||
                  card?.querySelector<HTMLImageElement>('img');
                const companyLogoUrl =
                  logoEl?.src && logoEl.src.startsWith('http') ? logoEl.src : undefined;

                // Use Jobright's exact .index_company-name__* element first
                const exactCompanyEl =
                  card?.querySelector<HTMLElement>('[class*="index_company-name"]') ||
                  card?.querySelector<HTMLElement>('[class*="company-name"]');
                let company = exactCompanyEl?.textContent?.trim() || '';

                const cardLines = (card?.textContent ?? '')
                  .split(/\r?\n/)
                  .map((s) => s.trim())
                  .filter(Boolean);
                if (!company) {
                  const titleIdx = cardLines.findIndex((l) => l === title || l.includes(title));
                  if (titleIdx >= 0 && cardLines[titleIdx + 1]) {
                    company = cardLines[titleIdx + 1].split('/')[0].trim();
                  }
                }

                const locLine = cardLines.find((l) =>
                  /^(Canada|United States|Remote|Hybrid|Onsite|Ontario|Alberta|Calgary|Edmonton|Toronto|Vancouver|Montreal|San Francisco|New York|Seattle)/i.test(l),
                );
                const salaryLine = cardLines.find((l) => /\$[\d,]+|CA\$[\d,]+/i.test(l));
                const text = card?.textContent?.replace(/\s+/g, ' ').trim() || '';
                const url = toAbs(linkEl.getAttribute('href'));
                pushJob({
                  title,
                  company: company || 'Company',
                  companyLogoUrl,
                  location: locLine || 'See posting',
                  salaryRange: salaryLine,
                  url,
                  applyUrl: url,
                  description: text.slice(0, 1500) || `${title} at ${company}`,
                  source: 'jobright',
                });
              });
            } else {
              // Generic career board (Greenhouse, Lever, Ashby, Workday, etc.)
              const links = document.querySelectorAll<HTMLAnchorElement>(
                'a[href*="/jobs/"], a[href*="/job/"], a[href*="greenhouse.io"], a[href*="lever.co"], a[href*="ashbyhq.com"]',
              );
              links.forEach((linkEl) => {
                const title = linkEl.textContent?.trim() || '';
                const url = toAbs(linkEl.getAttribute('href'));
                if (title.length < 4 || title.length > 120) return;
                pushJob({
                  title,
                  company: host.replace(/^www\./, ''),
                  location: 'See posting',
                  url,
                  applyUrl: url,
                  description: `${title} at ${host}`,
                  source: 'manual',
                });
              });
            }

            return results.slice(0, 50);
          },
        });

        const scrapedJobs = execResult?.result ?? [];
        if (scrapedJobs.length === 0) {
          return {
            ok: false,
            error:
              'No job cards detected on this tab. Open a LinkedIn, Indeed, Glassdoor, Jobright, or company careers search page and try again.',
          };
        }

        const res = await backendFetch<{
          ok: true;
          ingestedCount: number;
          totalJobs: number;
          jobs: JobPosting[];
        }>('/api/jobs/import-bulk', {
          method: 'POST',
          body: JSON.stringify({ jobs: scrapedJobs }),
        });

        // Automatically open & scrape full details + direct origin link in fast batches of 3 background tabs
        const importedUrls = new Set(scrapedJobs.map((j) => j.url.toLowerCase()));
        const jobsToEnrich = res.jobs
          .filter((j) => importedUrls.has(j.url.toLowerCase()))
          .slice(0, 15);

        const enrichOne = async (job: JobPosting): Promise<boolean> => {
          if (!isHttpUrl(job.url)) return false;
          const bgTab = await chrome.tabs.create({ url: job.url, active: false });
          if (bgTab.id === undefined) return false;
          const bgTabId = bgTab.id;
          let capturedExternalUrl: string | null = null;
          const openedChildTabs: number[] = [];

          const onCreated = (created: chrome.tabs.Tab) => {
            if (created.id !== undefined && created.id !== bgTabId && created.openerTabId === bgTabId) {
              openedChildTabs.push(created.id);
              const cand = created.pendingUrl || created.url || '';
              if (isHttpUrl(cand) && !cand.toLowerCase().includes('jobright.ai')) {
                capturedExternalUrl = cand;
              }
            }
          };
          const onUpdated = (uTabId: number, changeInfo: chrome.tabs.TabChangeInfo) => {
            if (!openedChildTabs.includes(uTabId)) return;
            const cand = changeInfo.url || '';
            if (isHttpUrl(cand) && !cand.toLowerCase().includes('jobright.ai')) {
              capturedExternalUrl = cand;
            }
          };

          chrome.tabs.onCreated.addListener(onCreated);
          chrome.tabs.onUpdated.addListener(onUpdated);

          try {
            await waitForTabComplete(bgTabId, { timeoutMs: 12000, allowAlreadyComplete: true });
            const [execRes] = await chrome.scripting.executeScript({
              target: { tabId: bgTabId },
              func: async () => {
                // Wait swiftly for SPA hydration (up to 3s, exits as soon as content appears)
                const hydrateDeadline = Date.now() + 3000;
                while (Date.now() < hydrateDeadline) {
                  const bodyLen = (document.body?.innerText ?? '').trim().length;
                  if (document.querySelector('h1') && bodyLen > 400) break;
                  await new Promise((r) => setTimeout(r, 150));
                }

                const host = window.location.hostname.toLowerCase();
                const extNoiseRe =
                  /add this job to view your match score|tailor your resume|ask orion|apply with autofill|jobsleft|jobright/i;
                const linkedInTitleParts = host.includes('linkedin.com')
                  ? (document.title || '')
                      .replace(/\s*\|\s*LinkedIn\s*$/i, '')
                      .split(/\s*\|\s*/)
                      .map((s) => s.trim())
                      .filter(Boolean)
                  : [];
                const validH1 =
                  Array.from(document.querySelectorAll('h1'))
                    .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
                    .find((t) => t.length >= 2 && t.length <= 140 && !extNoiseRe.test(t)) || '';
                const h1 =
                  (host.includes('linkedin.com')
                    ? document
                        .querySelector(
                          '.job-details-jobs-unified-top-card__job-title h1, .top-card-layout__title, h1.t-24',
                        )
                        ?.textContent?.replace(/\s+/g, ' ')
                        .trim() ||
                      validH1 ||
                      linkedInTitleParts[0]
                    : validH1) ||
                  document.title.replace(/\s*\|\s*LinkedIn\s*$/i, '').trim();
                const logoImg =
                  document.querySelector<HTMLImageElement>('img[alt="company-logo"]') ||
                  document.querySelector<HTMLImageElement>('img[src*="company-logo"]') ||
                  document.querySelector<HTMLImageElement>('img[src*="media.licdn.com/dms/image"]') ||
                  document.querySelector<HTMLImageElement>('img[alt*="logo" i]');
                const companyLogoUrl =
                  logoImg?.src && logoImg.src.startsWith('http') ? logoImg.src : undefined;

                const badCompRe = /^(share|report issue|original job post|overview|company|apply|save|back|close|early applicant|jobright|linkedin|\d+\+?\s*applicants?)$/i;
                const okComp = (s?: string | null): boolean =>
                  Boolean(
                    s &&
                      s.trim().length >= 2 &&
                      s.trim().length <= 65 &&
                      !badCompRe.test(s.trim()) &&
                      !extNoiseRe.test(s.trim()),
                  );

                let company = '';
                if (host.includes('linkedin.com')) {
                  const liCompEl = document.querySelector<HTMLElement>(
                    '.job-details-jobs-unified-top-card__company-name a, .job-details-jobs-unified-top-card__company-name, .topcard__org-name-link, a[href*="/company/"]',
                  );
                  if (okComp(liCompEl?.textContent)) {
                    company = liCompEl!.textContent!.replace(/\s+/g, ' ').trim();
                  } else if (okComp(linkedInTitleParts[1])) {
                    company = linkedInTitleParts[1];
                  }
                }
                const exactEl = !company
                  ? document.querySelector<HTMLElement>('[class*="index_company-name"], [class*="company-name"]')
                  : null;
                if (!company && okComp(exactEl?.textContent)) {
                  company = exactEl!.textContent!.trim();
                }
                if (!company) {
                  const fullTextLines = (document.querySelector('main')?.innerText || document.body?.innerText || '')
                    .split(/\r?\n/)
                    .map((l) => l.trim())
                    .filter(Boolean);
                  const dotLine = fullTextLines.find((l) => /^.+\s*·\s*\d+\s*(minute|hour|day|week|month)s?\s*ago$/i.test(l));
                  const dotComp = dotLine ? dotLine.split('·')[0].trim() : '';
                  const insiderLine = fullTextLines.find((l) => /insider\s+connection\s+@(.+)/i.test(l));
                  const insiderComp = insiderLine?.match(/insider\s+connection\s+@(.+)/i)?.[1]?.trim() ?? '';
                  const hiringLine = fullTextLines.find((l) => /^([A-Z][A-Za-z0-9 &.,'-]{1,50})\s+is\s+hiring\b/.test(l));
                  const hiringComp = hiringLine?.match(/^([A-Z][A-Za-z0-9 &.,'-]{1,50})\s+is\s+hiring\b/)?.[1]?.trim() ?? '';
                  if (okComp(dotComp)) company = dotComp;
                  else if (okComp(insiderComp)) company = insiderComp;
                  else if (okComp(hiringComp)) company = hiringComp;
                }

                const extractBullets = (headingRe: RegExp): string[] => {
                  const headings = Array.from(
                    document.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, p, div, span'),
                  );
                  for (const h of headings) {
                    const txt = (h.textContent ?? '').trim();
                    if (txt.length > 0 && txt.length < 40 && headingRe.test(txt)) {
                      let container: HTMLElement | null = h.parentElement;
                      for (let d = 0; d < 3 && container; d += 1) {
                        const lis = Array.from(container.querySelectorAll('li'))
                          .map((li) => (li.textContent ?? '').replace(/\s+/g, ' ').trim())
                          .filter((t) => t.length > 4);
                        if (lis.length > 0) return Array.from(new Set(lis));
                        container = container.parentElement;
                      }
                    }
                  }
                  return [];
                };

                const rawLines = (document.querySelector('main')?.innerText || document.body?.innerText || '')
                  .split(/\r?\n/)
                  .map((l) => l.trim())
                  .filter(Boolean);

                const extractLines = (headingRe: RegExp, stopRe: RegExp): string[] => {
                  const idx = rawLines.findIndex((l) => headingRe.test(l));
                  if (idx < 0) return [];
                  const out: string[] = [];
                  for (let i = idx + 1; i < rawLines.length; i += 1) {
                    if (stopRe.test(rawLines[i])) break;
                    if (rawLines[i].length > 2) out.push(rawLines[i]);
                  }
                  return out;
                };

                const stopRe =
                  /^(Responsibilities|Qualification|Qualifications|Benefits|Company|Insider Connection|Funding|Leadership Team|Recent News|Find Any Email|AI Tools)$/i;

                const responsibilities =
                  extractBullets(/^Responsibilities$/i).length > 0
                    ? extractBullets(/^Responsibilities$/i)
                    : extractLines(/^Responsibilities$/i, stopRe);

                const qualAll = extractLines(
                  /^Qualifications?$/i,
                  /^(Benefits|Company|Funding|Leadership Team|Recent News|AI Tools)$/i,
                );
                const reqIdx = qualAll.findIndex((l) => /^Required$/i.test(l));
                const prefIdx = qualAll.findIndex((l) => /^Preferred$/i.test(l));
                const domReq = extractBullets(/^Required$/i);
                const domPref = extractBullets(/^Preferred$/i);
                const qualificationsRequired =
                  domReq.length > 0
                    ? domReq
                    : reqIdx >= 0
                      ? qualAll.slice(reqIdx + 1, prefIdx > reqIdx ? prefIdx : undefined)
                      : qualAll.filter((l) => l.length > 25);
                const qualificationsPreferred =
                  domPref.length > 0 ? domPref : prefIdx >= 0 ? qualAll.slice(prefIdx + 1) : [];

                const benefits =
                  extractBullets(/^Benefits$/i).length > 0
                    ? extractBullets(/^Benefits$/i)
                    : extractLines(/^Benefits$/i, /^(Company|Funding|Leadership Team|Recent News|AI Tools)$/i);

                const companyLines = extractLines(/^Company$/i, /^(Recent News|AI Tools)$/i);
                const newsLines = extractLines(/^Recent News$/i, /^(AI Tools)$/);

                if ((!company || company.toLowerCase().includes('jobright')) && companyLines[0] && companyLines[0].length < 60) {
                  company = companyLines[0];
                }

                const companyAnchor = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href^="http"]')).find(
                  (a) =>
                    !a.href.includes('jobright.ai') &&
                    !a.href.includes('linkedin.com') &&
                    !a.href.includes('twitter.com') &&
                    !a.href.includes('x.com') &&
                    !a.href.includes('crunchbase.com') &&
                    !a.href.includes('glassdoor.com') &&
                    a.textContent &&
                    /^(https?:\/\/|www\.)/i.test(a.textContent.trim()),
                );
                const website = companyAnchor?.href || companyLines.find((l) => /^https?:\/\//i.test(l));

                const locLine = rawLines.find((l) =>
                  /^(Canada|United States|Remote|Ontario|Alberta|British Columbia|Toronto|Vancouver|Edmonton|Calgary|Montreal|New York|San Francisco|Seattle)/i.test(l),
                );

                const leadership: Array<{ name: string; title: string }> = [];
                const leadIdx = companyLines.findIndex((l) => /^Leadership Team$/i.test(l));
                if (leadIdx >= 0) {
                  const sub = companyLines
                    .slice(leadIdx + 1)
                    .filter((l) => !/^(leader-logo|linkedin)$/i.test(l));
                  for (let i = 0; i + 1 < sub.length; i += 2) {
                    leadership.push({ name: sub[i], title: sub[i + 1] });
                  }
                }

                const recentNews: Array<{ source?: string; title: string; date?: string }> = [];
                for (let i = 0; i < newsLines.length; i += 1) {
                  if (/^\d{4}-\d{2}-\d{2}$/.test(newsLines[i]) && i >= 2) {
                    recentNews.push({
                      source: newsLines[i - 2],
                      title: newsLines[i - 1],
                      date: newsLines[i],
                    });
                  }
                }

                let applyUrl = '';
                if (host.includes('jobright.ai')) {
                  const origLink = Array.from(document.querySelectorAll<HTMLAnchorElement>('a')).find(
                    (a) => /original\s+job\s+post/i.test(a.textContent ?? '') && a.href,
                  );
                  if (origLink?.href && !origLink.href.toLowerCase().includes('jobright.ai')) {
                    applyUrl = origLink.href;
                  } else {
                    const findBtn = (pattern: RegExp): HTMLElement | null => {
                      const els = Array.from(
                        document.querySelectorAll<HTMLElement>('button, a, [role="button"], span, div'),
                      );
                      for (const el of els) {
                        if (el.offsetParent === null) continue;
                        const txt = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
                        if (txt.length > 0 && txt.length <= 45 && pattern.test(txt)) {
                          return el;
                        }
                      }
                      return null;
                    };

                    let skipBtn = findBtn(/apply\s+without\s+customizing/i);
                    if (!skipBtn) {
                      const applyBtn = findBtn(/^apply\s+with\s+autofill$|^apply\s+now$/i);
                      if (applyBtn) {
                        applyBtn.click();
                        const deadline = Date.now() + 2000;
                        while (Date.now() < deadline) {
                          await new Promise((r) => setTimeout(r, 120));
                          skipBtn = findBtn(/apply\s+without\s+customizing/i);
                          if (skipBtn) break;
                        }
                      }
                    }

                    if (skipBtn) {
                      const anchor =
                        skipBtn instanceof HTMLAnchorElement ? skipBtn : skipBtn.closest('a');
                      if (anchor?.href && !anchor.href.toLowerCase().includes('jobright.ai')) {
                        applyUrl = anchor.href;
                      } else {
                        skipBtn.click();
                        await new Promise((r) => setTimeout(r, 900));
                      }
                    }
                  }
                }

                const extractCleanDescription = (): string => {
                  if (host.includes('linkedin.com')) {
                    const descEl = document.querySelector<HTMLElement>(
                      '#job-details, .jobs-description__content, .jobs-box__html-content, .show-more-less-html__markup',
                    );
                    if (descEl?.innerText?.trim()) {
                      return descEl.innerText
                        .replace(/\r\n/g, '\n')
                        .replace(/\n{3,}/g, '\n\n')
                        .trim()
                        .slice(0, 5000);
                    }
                    const aboutIdx = rawLines.findIndex((l) => /^About the job$/i.test(l));
                    if (aboutIdx >= 0) {
                      return rawLines
                        .slice(aboutIdx + 1)
                        .filter((l) => !/^(Show more|Show less|Set alert for similar jobs|See how you compare)/i.test(l))
                        .join('\n')
                        .slice(0, 5000);
                    }
                  }
                  const rawMain = document.querySelector('main')?.innerText || document.body?.innerText || '';
                  return rawMain
                    .replace(/\r\n/g, '\n')
                    .split('\n')
                    .map((l) => l.trim())
                    .filter((l) => l && !extNoiseRe.test(l))
                    .join('\n')
                    .replace(/\n{3,}/g, '\n\n')
                    .trim()
                    .slice(0, 5000);
                };
                const mainText = extractCleanDescription();

                // Extract Jobright exact score breakdown & Qualification check/missing skill tags
                const parsePctNear = (labelRe: RegExp): number | undefined => {
                  const idx = rawLines.findIndex((l) => labelRe.test(l));
                  if (idx < 0) return undefined;
                  const sameLine = rawLines[idx].match(/(\d{1,3})\s*%/);
                  if (sameLine) return Number(sameLine[1]);
                  const nextLine = rawLines[idx + 1]?.match(/^(\d{1,3})\s*%$/);
                  if (nextLine) return Number(nextLine[1]);
                  return undefined;
                };
                const tierIdx = rawLines.findIndex((l) =>
                  /^(STRONG|GREAT|GOOD|FAIR|POOR)\s+MATCH$/i.test(l),
                );
                let overallScore: number | undefined;
                let matchTier: string | undefined;
                if (tierIdx >= 0) {
                  matchTier = rawLines[tierIdx].toUpperCase();
                  const prevPct = rawLines[tierIdx - 1]?.match(/^(\d{1,3})\s*%$/);
                  if (prevPct) overallScore = Number(prevPct[1]);
                }
                const expLevelScore = parsePctNear(/^Experience Level$/i);
                const skillScore = parsePctNear(/^Skill$/i);
                const eduMatchScore = parsePctNear(/^Education Match$/i);
                const scoreBreakdown =
                  overallScore !== undefined ||
                  expLevelScore !== undefined ||
                  skillScore !== undefined ||
                  eduMatchScore !== undefined
                    ? {
                        overall: overallScore,
                        tier: matchTier,
                        experienceLevel: expLevelScore,
                        skill: skillScore,
                        educationMatch: eduMatchScore,
                      }
                    : undefined;

                const matchedSkillTags: string[] = [];
                const missingSkillTags: string[] = [];
                const qualHeading = Array.from(
                  document.querySelectorAll<HTMLElement>('h1, h2, h3, h4, div, span'),
                ).find((el) => /^Qualifications?$/i.test((el.textContent ?? '').trim()));
                if (qualHeading) {
                  let qualContainer: HTMLElement | null = qualHeading.parentElement;
                  for (let d = 0; d < 3 && qualContainer; d += 1) {
                    const candidateTags = Array.from(
                      qualContainer.querySelectorAll<HTMLElement>('button, span, div, a'),
                    ).filter((el) => {
                      if (el.offsetParent === null) return false;
                      const txt = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
                      if (txt.length < 2 || txt.length > 42) return false;
                      if (/^(Qualification|Required|Preferred|Represents|Find out|Benefits|Responsibilities)/i.test(txt)) {
                        return false;
                      }
                      const childEls = Array.from(el.children);
                      const hasOnlyInlineOrSvg = childEls.every((c) =>
                        ['SVG', 'SPAN', 'I', 'IMG'].includes(c.tagName.toUpperCase()),
                      );
                      const hasCheckSvg = Boolean(
                        el.querySelector('svg[aria-label="check"], use[href*="#good"]'),
                      );
                      const cls = (el.className || '').toString().toLowerCase();
                      const looksLikeTag =
                        hasCheckSvg ||
                        cls.includes('tag') ||
                        cls.includes('skill') ||
                        cls.includes('chip') ||
                        cls.includes('badge');
                      return hasOnlyInlineOrSvg && looksLikeTag;
                    });
                    if (candidateTags.length > 0) {
                      const seenTags = new Set<string>();
                      for (const tagEl of candidateTags) {
                        const label = (tagEl.textContent ?? '').replace(/\s+/g, ' ').trim();
                        const key = label.toLowerCase();
                        if (!label || seenTags.has(key)) continue;
                        seenTags.add(key);
                        const hasCheck = Boolean(
                          tagEl.querySelector('svg[aria-label="check"], use[href*="#good"]'),
                        );
                        if (hasCheck) matchedSkillTags.push(label);
                        else missingSkillTags.push(label);
                      }
                      break;
                    }
                    qualContainer = qualContainer.parentElement;
                  }
                }

                const salaryRange = rawLines.find((l) => /\$[\d,]+K?\/yr|CA\$[\d,]+/i.test(l));

                return {
                  title: h1.slice(0, 140),
                  company,
                  companyLogoUrl,
                  companyUrl: website,
                  location: locLine,
                  salaryRange,
                  description: mainText,
                  applyUrl,
                  structuredDetails: {
                    employmentType: rawLines.find((l) => /^(Full-time|Part-time|Contract|Internship)/i.test(l)),
                    seniority: rawLines.find((l) => /^(New Grad|Entry Level|Mid Level|Senior|Staff|Intern)/i.test(l)),
                    experienceLevel: rawLines.find((l) => /^\d+\+?\s*years?\s*exp/i.test(l)),
                    ...(matchedSkillTags.length > 0 ? { matchedSkillTags } : {}),
                    ...(missingSkillTags.length > 0 ? { missingSkillTags } : {}),
                    ...(scoreBreakdown ? { scoreBreakdown } : {}),
                    responsibilities,
                    qualificationsRequired,
                    qualificationsPreferred,
                    benefits,
                    companyInfo: {
                      description: companyLines.find(
                        (l) => l.length > 40 && !/^Founded|^http|employees/i.test(l),
                      ),
                      founded: companyLines.find((l) => /^Founded in/i.test(l)),
                      size: companyLines.find((l) => /employees/i.test(l)),
                      website,
                      stage: (() => {
                        const idx = companyLines.findIndex((l) => /^Current Stage$/i.test(l));
                        return idx >= 0 ? companyLines[idx + 1] : undefined;
                      })(),
                      glassdoorRating: (() => {
                        const idx = companyLines.findIndex((l) => /^Glassdoor$/i.test(l));
                        return idx >= 0 && /^\d(\.\d)?$/.test(companyLines[idx + 1] ?? '')
                          ? companyLines[idx + 1]
                          : undefined;
                      })(),
                      leadership,
                      recentNews,
                    },
                  },
                };
              },
            });

            const detail = execRes?.result;
            const resolvedApplyUrl =
              capturedExternalUrl ||
              (detail?.applyUrl && !detail.applyUrl.toLowerCase().includes('jobright.ai')
                ? detail.applyUrl
                : job.applyUrl || job.url);

            await backendFetch('/api/jobs/submit', {
              method: 'POST',
              body: JSON.stringify({
                title: detail?.title || job.title,
                company: detail?.company || job.company,
                companyLogoUrl: detail?.companyLogoUrl || job.companyLogoUrl,
                companyUrl: detail?.companyUrl || job.companyUrl,
                location: detail?.location || job.location,
                salaryRange: detail?.salaryRange || job.salaryRange,
                url: job.url,
                applyUrl: resolvedApplyUrl,
                source: job.source,
                description: detail?.description || job.description,
                structuredDetails: detail?.structuredDetails,
              }),
            });
            return true;
          } catch {
            return false;
          } finally {
            chrome.tabs.onCreated.removeListener(onCreated);
            chrome.tabs.onUpdated.removeListener(onUpdated);
            void chrome.tabs.remove(bgTabId).catch(() => undefined);
            for (const cid of openedChildTabs) {
              void chrome.tabs.remove(cid).catch(() => undefined);
            }
          }
        };

        let enrichedCount = 0;
        const BATCH_SIZE = 3;
        for (let i = 0; i < jobsToEnrich.length; i += BATCH_SIZE) {
          const batch = jobsToEnrich.slice(i, i + BATCH_SIZE);
          const outcomes = await Promise.all(batch.map((job) => enrichOne(job)));
          enrichedCount += outcomes.filter(Boolean).length;
        }

        return {
          ok: true,
          ingestedCount: res.ingestedCount,
          enrichedCount,
          totalFound: scrapedJobs.length,
          totalJobs: res.totalJobs,
        };
      }

      case 'ENRICH_JOB_DETAILS': {
        const settings = await getSettings();
        const targetJobId = message.jobId ?? settings.activeJobId;
        if (!targetJobId) {
          return { ok: false, error: 'No job selected to enrich.' };
        }
        const details = await backendFetch<{ ok: true; job: JobPosting }>(
          `/api/jobs/${encodeURIComponent(targetJobId)}`,
        );
        const sourceUrl = details.job.url;
        if (!isHttpUrl(sourceUrl)) {
          return { ok: false, error: 'Selected job does not have an HTTP(S) source URL.' };
        }

        // Open source job page in a background tab using user's signed-in Chrome session
        const bgTab = await chrome.tabs.create({ url: sourceUrl, active: false });
        if (bgTab.id === undefined) {
          return { ok: false, error: 'Failed to open background tab.' };
        }
        const bgTabId = bgTab.id;
        let capturedExternalUrl: string | null = null;
        const openedChildTabs: number[] = [];

        const onCreated = (created: chrome.tabs.Tab) => {
          if (created.id !== undefined && created.id !== bgTabId) {
            openedChildTabs.push(created.id);
          }
          const candidate = created.pendingUrl || created.url || '';
          if (isHttpUrl(candidate) && !candidate.toLowerCase().includes('jobright.ai')) {
            capturedExternalUrl = candidate;
          }
        };
        const onUpdated = (uTabId: number, changeInfo: chrome.tabs.TabChangeInfo) => {
          if (!openedChildTabs.includes(uTabId)) return;
          const candidate = changeInfo.url || '';
          if (isHttpUrl(candidate) && !candidate.toLowerCase().includes('jobright.ai')) {
            capturedExternalUrl = candidate;
          }
        };

        chrome.tabs.onCreated.addListener(onCreated);
        chrome.tabs.onUpdated.addListener(onUpdated);

        try {
          await waitForTabComplete(bgTabId, { timeoutMs: 15000, allowAlreadyComplete: true });
          // Allow SPA (Next.js / React) to hydrate full job details
          await new Promise((r) => setTimeout(r, 2200));

          const [execResult] = await chrome.scripting.executeScript({
            target: { tabId: bgTabId },
            func: async () => {
              const host = window.location.hostname.toLowerCase();
              const h1 = document.querySelector('h1')?.textContent?.trim() || document.title;
              const logoImg =
                document.querySelector<HTMLImageElement>('img[alt="company-logo"]') ||
                document.querySelector<HTMLImageElement>('img[src*="company-logo"]') ||
                document.querySelector<HTMLImageElement>('img[src*="media.licdn.com/dms/image"]') ||
                document.querySelector<HTMLImageElement>('img[alt*="logo" i]');
              const companyLogoUrl =
                logoImg?.src && logoImg.src.startsWith('http') ? logoImg.src : undefined;

              let company = '';
              if (logoImg) {
                const headerRow = logoImg.closest('div');
                const rowText = (headerRow?.textContent ?? '')
                  .split(/[·\n]/)
                  .map((s) => s.trim())
                  .filter((s) => s.length > 1 && !/ago$|applicant|logo/i.test(s));
                if (rowText[0] && rowText[0].length < 60) {
                  company = rowText[0];
                }
              }

              const extractBulletsUnderHeading = (headingRe: RegExp): string[] => {
                const headings = Array.from(
                  document.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, p, div, span'),
                );
                for (const h of headings) {
                  const txt = (h.textContent ?? '').trim();
                  if (txt.length > 0 && txt.length < 40 && headingRe.test(txt)) {
                    let container: HTMLElement | null = h.parentElement;
                    for (let depth = 0; depth < 3 && container; depth += 1) {
                      const lis = Array.from(container.querySelectorAll('li'))
                        .map((li) => (li.textContent ?? '').replace(/\s+/g, ' ').trim())
                        .filter((t) => t.length > 4);
                      if (lis.length > 0) return Array.from(new Set(lis));
                      container = container.parentElement;
                    }
                  }
                }
                return [];
              };

              const rawLines = (document.querySelector('main')?.innerText || document.body?.innerText || '')
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter(Boolean);

              const extractSectionLines = (headingRe: RegExp, stopRe: RegExp): string[] => {
                const startIdx = rawLines.findIndex((l) => headingRe.test(l));
                if (startIdx < 0) return [];
                const collected: string[] = [];
                for (let i = startIdx + 1; i < rawLines.length; i += 1) {
                  if (stopRe.test(rawLines[i])) break;
                  if (rawLines[i].length > 2) collected.push(rawLines[i]);
                }
                return collected;
              };

              const headingStop =
                /^(Responsibilities|Qualification|Qualifications|Benefits|Company|Insider Connection|Funding|Leadership Team|Recent News|Find Any Email|AI Tools)$/i;

              const responsibilities =
                extractBulletsUnderHeading(/^Responsibilities$/i).length > 0
                  ? extractBulletsUnderHeading(/^Responsibilities$/i)
                  : extractSectionLines(/^Responsibilities$/i, headingStop);

              const qualAll = extractSectionLines(
                /^Qualifications?$/i,
                /^(Benefits|Company|Funding|Leadership Team|Recent News|AI Tools)$/i,
              );
              const reqIdx = qualAll.findIndex((l) => /^Required$/i.test(l));
              const prefIdx = qualAll.findIndex((l) => /^Preferred$/i.test(l));
              const domReq = extractBulletsUnderHeading(/^Required$/i);
              const domPref = extractBulletsUnderHeading(/^Preferred$/i);
              const qualificationsRequired =
                domReq.length > 0
                  ? domReq
                  : reqIdx >= 0
                    ? qualAll.slice(reqIdx + 1, prefIdx > reqIdx ? prefIdx : undefined)
                    : qualAll.filter((l) => l.length > 25);
              const qualificationsPreferred =
                domPref.length > 0 ? domPref : prefIdx >= 0 ? qualAll.slice(prefIdx + 1) : [];

              const benefits =
                extractBulletsUnderHeading(/^Benefits$/i).length > 0
                  ? extractBulletsUnderHeading(/^Benefits$/i)
                  : extractSectionLines(/^Benefits$/i, /^(Company|Funding|Leadership Team|Recent News|AI Tools)$/i);

              const companyLines = extractSectionLines(/^Company$/i, /^(Recent News|AI Tools)$/i);
              const newsLines = extractSectionLines(/^Recent News$/i, /^(AI Tools)$/);

              if ((!company || company.toLowerCase().includes('jobright')) && companyLines[0] && companyLines[0].length < 60) {
                company = companyLines[0];
              }

              const companyAnchor = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href^="http"]')).find(
                (a) =>
                  !a.href.includes('jobright.ai') &&
                  !a.href.includes('linkedin.com') &&
                  !a.href.includes('twitter.com') &&
                  !a.href.includes('x.com') &&
                  !a.href.includes('crunchbase.com') &&
                  !a.href.includes('glassdoor.com') &&
                  a.textContent &&
                  /^(https?:\/\/|www\.)/i.test(a.textContent.trim()),
              );
              const website = companyAnchor?.href || companyLines.find((l) => /^https?:\/\//i.test(l));

              const leadership: Array<{ name: string; title: string }> = [];
              const leadIdx = companyLines.findIndex((l) => /^Leadership Team$/i.test(l));
              if (leadIdx >= 0) {
                const sub = companyLines
                  .slice(leadIdx + 1)
                  .filter((l) => !/^(leader-logo|linkedin)$/i.test(l));
                for (let i = 0; i + 1 < sub.length; i += 2) {
                  leadership.push({ name: sub[i], title: sub[i + 1] });
                }
              }

              const recentNews: Array<{ source?: string; title: string; date?: string }> = [];
              for (let i = 0; i < newsLines.length; i += 1) {
                if (/^\d{4}-\d{2}-\d{2}$/.test(newsLines[i]) && i >= 2) {
                  recentNews.push({
                    source: newsLines[i - 2],
                    title: newsLines[i - 1],
                    date: newsLines[i],
                  });
                }
              }

              let applyUrl = '';
              if (host.includes('jobright.ai')) {
                const origLink = Array.from(document.querySelectorAll<HTMLAnchorElement>('a')).find(
                  (a) => /original\s+job\s+post/i.test(a.textContent ?? '') && a.href,
                );
                if (origLink?.href && !origLink.href.toLowerCase().includes('jobright.ai')) {
                  applyUrl = origLink.href;
                } else {
                  const findBtn = (pattern: RegExp): HTMLElement | null => {
                    const els = Array.from(
                      document.querySelectorAll<HTMLElement>('button, a, [role="button"], span, div'),
                    );
                    for (const el of els) {
                      if (el.offsetParent === null) continue;
                      const txt = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
                      if (txt.length > 0 && txt.length <= 45 && pattern.test(txt)) {
                        return el;
                      }
                    }
                    return null;
                  };

                  let skipBtn = findBtn(/apply\s+without\s+customizing/i);
                  if (!skipBtn) {
                    const applyBtn = findBtn(/^apply\s+with\s+autofill$|^apply\s+now$/i);
                    if (applyBtn) {
                      applyBtn.click();
                      const deadline = Date.now() + 2500;
                      while (Date.now() < deadline) {
                        await new Promise((r) => setTimeout(r, 150));
                        skipBtn = findBtn(/apply\s+without\s+customizing/i);
                        if (skipBtn) break;
                      }
                    }
                  }

                  if (skipBtn) {
                    const anchor =
                      skipBtn instanceof HTMLAnchorElement ? skipBtn : skipBtn.closest('a');
                    if (anchor?.href && !anchor.href.toLowerCase().includes('jobright.ai')) {
                      applyUrl = anchor.href;
                    } else {
                      skipBtn.click();
                      await new Promise((r) => setTimeout(r, 1200));
                    }
                  }
                }
              }

              const mainText = (document.querySelector('main')?.innerText || document.body?.innerText || '')
                .replace(/\s+/g, ' ')
                .trim()
                .slice(0, 4000);

              return {
                title: h1.slice(0, 140),
                company,
                companyLogoUrl,
                companyUrl: website,
                description: mainText,
                applyUrl,
                structuredDetails: {
                  employmentType: rawLines.find((l) => /^(Full-time|Part-time|Contract|Internship)/i.test(l)),
                  seniority: rawLines.find((l) => /^(New Grad|Entry Level|Mid Level|Senior|Staff|Intern)/i.test(l)),
                  experienceLevel: rawLines.find((l) => /^\d+\+?\s*years?\s*exp/i.test(l)),
                  responsibilities,
                  qualificationsRequired,
                  qualificationsPreferred,
                  benefits,
                  companyInfo: {
                    description: companyLines.find(
                      (l) => l.length > 40 && !/^Founded|^http|employees/i.test(l),
                    ),
                    founded: companyLines.find((l) => /^Founded in/i.test(l)),
                    size: companyLines.find((l) => /employees/i.test(l)),
                    website,
                    stage: (() => {
                      const idx = companyLines.findIndex((l) => /^Current Stage$/i.test(l));
                      return idx >= 0 ? companyLines[idx + 1] : undefined;
                    })(),
                    glassdoorRating: (() => {
                      const idx = companyLines.findIndex((l) => /^Glassdoor$/i.test(l));
                      return idx >= 0 && /^\d(\.\d)?$/.test(companyLines[idx + 1] ?? '')
                        ? companyLines[idx + 1]
                        : undefined;
                    })(),
                    leadership,
                    recentNews,
                  },
                },
              };
            },
          });

          const scraped = execResult?.result;
          const resolvedApplyUrl =
            capturedExternalUrl ||
            (scraped?.applyUrl && !scraped.applyUrl.toLowerCase().includes('jobright.ai')
              ? scraped.applyUrl
              : details.job.applyUrl || sourceUrl);

          const updated = await backendFetch<{ ok: true; job: JobPosting }>('/api/jobs/submit', {
            method: 'POST',
            body: JSON.stringify({
              title: scraped?.title || details.job.title,
              company: scraped?.company || details.job.company,
              companyLogoUrl: scraped?.companyLogoUrl || details.job.companyLogoUrl,
              companyUrl: scraped?.companyUrl || details.job.companyUrl,
              location: details.job.location,
              url: sourceUrl,
              applyUrl: resolvedApplyUrl,
              source: details.job.source,
              description: scraped?.description || details.job.description,
              structuredDetails: scraped?.structuredDetails,
            }),
          });

          return updated;
        } finally {
          chrome.tabs.onCreated.removeListener(onCreated);
          chrome.tabs.onUpdated.removeListener(onUpdated);
          void chrome.tabs.remove(bgTabId).catch(() => undefined);
          for (const childId of openedChildTabs) {
            void chrome.tabs.remove(childId).catch(() => undefined);
          }
        }
      }

      case 'SET_MODE': {
        const updated = await setSettings({ submissionMode: message.mode });
        return { ok: true, submissionMode: updated.submissionMode };
      }

      case 'SET_ACTIVE_JOB': {
        const updated = await setSettings({ activeJobId: message.jobId });
        await backendFetch('/api/extension/heartbeat', {
          method: 'POST',
          body: JSON.stringify({ activeJobId: message.jobId, event: 'set_active_job' }),
        }).catch(() => undefined);
        return { ok: true, activeJobId: updated.activeJobId };
      }

      case 'SET_SETTINGS': {
        const updated = await setSettings({
          backendUrl: message.backendUrl,
          extensionToken: message.extensionToken,
        });
        return { ok: true, settings: updated };
      }

      case 'GET_PAGE_STATUS':
        return handleGetPageStatus(message);

      case 'OPEN_JOB_TAB':
        return handleOpenJobTab(message);

      case 'START_SCAN_AND_FILL':
        return handleStartScanAndFill(message);

      case 'GET_CREDENTIALS':
        return handleGetCredentials(message, sender);

      case 'ANSWER_OPEN_QUESTION': {
        try {
          const res = await backendFetch<{ ok: true; answer: string; fallbackUsed: boolean }>(
            '/api/extension/answer-question',
            {
              method: 'POST',
              body: JSON.stringify({
                jobId: message.jobId,
                question: message.question,
              }),
            },
          );
          return res;
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      }

      case 'UPDATE_REVIEW_STATE': {
        const tabId = sender.tab?.id;
        if (tabId === undefined) {
          return { ok: false, error: 'Missing sender tab id' };
        }
        await updateVolatileState((state) => {
          if (message.awaitingReview && message.reviewState) {
            state.reviewTabs[String(tabId)] = {
              ...message.reviewState,
              tabId,
              awaitingReview: true,
              updatedAt: new Date().toISOString(),
            };
          } else {
            delete state.reviewTabs[String(tabId)];
          }
        });
        return { ok: true };
      }

      case 'UPDATE_PENDING_STEP': {
        const tabId = sender.tab?.id;
        if (tabId === undefined) {
          return { ok: false, error: 'Missing sender tab id' };
        }
        await updateVolatileState((state) => {
          const entry = state.pendingAutoFillTabs[String(tabId)];
          if (entry) {
            if (message.stepCount !== undefined) entry.stepCount = message.stepCount;
            if (message.loginAttempted !== undefined) entry.loginAttempted = message.loginAttempted;
            if (message.lastUrl !== undefined) entry.lastUrl = message.lastUrl;
          }
        });
        return { ok: true };
      }

      case 'CONFIRM_SUBMIT':
        return handleConfirmSubmit(message);

      case 'REPORT_OUTCOME':
        return handleReportOutcome(message, sender);

      default:
        return { ok: false, error: `Unknown message type` };
    }
  })()
    .then((res) => sendResponse(res))
    .catch((err) =>
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }),
    );

  return true;
});

// Always open the full-height right Side Panel when clicking the JobsLeft toolbar icon
const sidePanelApi = (
  chrome as unknown as {
    sidePanel?: {
      setPanelBehavior?: (opts: { openPanelOnActionClick: boolean }) => Promise<void>;
    };
  }
).sidePanel;

if (sidePanelApi?.setPanelBehavior) {
  void sidePanelApi.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => undefined);
  chrome.runtime.onInstalled.addListener(() => {
    void sidePanelApi.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => undefined);
  });
}
