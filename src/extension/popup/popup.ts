import type { JobPosting, SubmissionMode, UserProfile } from '../../shared/types.js';
import type {
  AutomationExecutionResult,
  BackendPingResult,
  ExtensionMessage,
  PageStatusResponse,
  TabReviewState,
} from '../types.js';

function requireEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing popup element #${id}`);
  }
  return el as T;
}

const connectionStatusEl = requireEl<HTMLSpanElement>('connection-status');
const openSidepanelBtn = document.getElementById('open-sidepanel-btn') as HTMLButtonElement | null;
const openDashboardBtn = requireEl<HTMLButtonElement>('open-dashboard-btn');
const addCurrentJobBtn = requireEl<HTMLButtonElement>('add-current-job-btn');
const importPageJobsBtn = requireEl<HTMLButtonElement>('import-page-jobs-btn');
const backendUrlInput = requireEl<HTMLInputElement>('backend-url-input');
const extensionTokenInput = requireEl<HTMLInputElement>('extension-token-input');
const saveBackendBtn = requireEl<HTMLButtonElement>('save-backend-btn');
const modeReviewBtn = requireEl<HTMLButtonElement>('mode-review-btn');
const modeAutoBtn = requireEl<HTMLButtonElement>('mode-auto-btn');
const jobSelect = requireEl<HTMLSelectElement>('job-select');
const targetTabSelect = requireEl<HTMLSelectElement>('target-tab-select');
const refreshTabsBtn = requireEl<HTMLButtonElement>('refresh-tabs-btn');
const openApplyBtn = requireEl<HTMLButtonElement>('open-apply-btn');
const scanFillBtn = requireEl<HTMLButtonElement>('scan-fill-btn');
const reviewPanel = requireEl<HTMLElement>('review-panel');
const reviewSummaryText = requireEl<HTMLElement>('review-summary-text');
const confirmSubmitBtn = requireEl<HTMLButtonElement>('confirm-submit-btn');
const statusLogEl = requireEl<HTMLElement>('extension-status');
const extAuthBar = document.getElementById('ext-auth-bar') as HTMLElement | null;
const extAuthSignedIn = document.getElementById('ext-auth-signed-in') as HTMLElement | null;
const extAuthUserLabel = document.getElementById('ext-auth-user-label') as HTMLElement | null;
const extLogoutBtn = document.getElementById('ext-logout-btn') as HTMLButtonElement | null;
const extAuthForm = document.getElementById('ext-auth-form') as HTMLFormElement | null;
const extLoginEmail = document.getElementById('ext-login-email') as HTMLInputElement | null;
const extLoginPassword = document.getElementById('ext-login-password') as HTMLInputElement | null;
const extLoginBtn = document.getElementById('ext-login-btn') as HTMLButtonElement | null;

const toggleAutofillInfoBtn = requireEl<HTMLButtonElement>('toggle-autofill-info-btn');
const autofillDrawer = requireEl<HTMLElement>('autofill-drawer');
const autofillChevron = requireEl<HTMLElement>('autofill-chevron');
const saveAutofillInfoBtn = requireEl<HTMLButtonElement>('save-autofill-info-btn');
const generateCustomResumeBtn = requireEl<HTMLButtonElement>('generate-custom-resume-btn');
const generateCoverLetterBtn = requireEl<HTMLButtonElement>('generate-cover-letter-btn');

let currentMode: SubmissionMode = 'review';
let activeJobId: string | null = null;
let selectedTabId: number | null = null;
let loadedProfile: UserProfile | null = null;

function setStatusLog(message: string): void {
  statusLogEl.textContent = message;
}

declare const __JOBSLEFT_DEFAULT_BACKEND_URL__: string | undefined;

const DEFAULT_BACKEND_URL =
  typeof __JOBSLEFT_DEFAULT_BACKEND_URL__ === 'string' && __JOBSLEFT_DEFAULT_BACKEND_URL__
    ? __JOBSLEFT_DEFAULT_BACKEND_URL__
    : 'https://jobsleft.khanh-bui.com';

function getBackendBaseUrl(): string {
  return (backendUrlInput.value.trim() || DEFAULT_BACKEND_URL).replace(/\/+$/, '');
}

function renderModeButtons(mode: SubmissionMode): void {
  currentMode = mode;
  const isReview = mode === 'review';
  modeReviewBtn.classList.toggle('active', isReview);
  modeReviewBtn.setAttribute('aria-pressed', String(isReview));
  modeAutoBtn.classList.toggle('active', !isReview);
  modeAutoBtn.setAttribute('aria-pressed', String(!isReview));
}

function renderReviewPanel(reviewState: TabReviewState | null): void {
  if (reviewState?.awaitingReview) {
    reviewPanel.classList.remove('hidden');
    confirmSubmitBtn.disabled = false;
    confirmSubmitBtn.textContent = 'Confirm & Submit';
    const koCount = reviewState.filledSummary?.knockoutQuestions?.length ?? 0;
    const filledCount = reviewState.filledSummary?.filledFields?.length ?? 0;
    const resumeInfo = reviewState.filledSummary?.resumeAttached
      ? `Resume: ${reviewState.filledSummary.resumeFilename ?? 'attached'}`
      : 'Resume: none';
    reviewSummaryText.textContent = `ATS: ${reviewState.atsDetected} • Filled ${filledCount} fields • ${koCount} knockout questions • ${resumeInfo}`;
  } else {
    reviewPanel.classList.add('hidden');
    confirmSubmitBtn.disabled = true;
    reviewSummaryText.textContent = '';
  }
}

function isHttpUrl(url?: string): boolean {
  return Boolean(url && (url.startsWith('http://') || url.startsWith('https://')));
}

async function getSessionReviewTabs(): Promise<Record<string, TabReviewState>> {
  try {
    if (chrome.storage?.session) {
      const data = await chrome.storage.session.get('reviewTabs');
      return (data.reviewTabs as Record<string, TabReviewState> | undefined) ?? {};
    }
  } catch {
    // Fallback below
  }
  const local = await chrome.storage.local.get('jobsrightFallbackSessionState');
  const fallback = local.jobsrightFallbackSessionState as
    | { reviewTabs?: Record<string, TabReviewState> }
    | undefined;
  return fallback?.reviewTabs ?? {};
}

async function populateTargetTabs(preferredTabId?: number | null): Promise<number | null> {
  const [allTabs, activeTabs, reviewTabs] = await Promise.all([
    chrome.tabs.query({}),
    chrome.tabs.query({ active: true, lastFocusedWindow: true }),
    getSessionReviewTabs(),
  ]);

  const httpTabs = allTabs
    .filter((t) => t.id !== undefined && isHttpUrl(t.url ?? t.pendingUrl))
    .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));

  targetTabSelect.innerHTML = '';

  if (httpTabs.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'No open HTTP(S) tabs';
    targetTabSelect.appendChild(opt);
    selectedTabId = null;
    return null;
  }

  for (const tab of httpTabs) {
    const opt = document.createElement('option');
    opt.value = String(tab.id);
    const title = (tab.title || tab.url || `Tab ${tab.id}`).slice(0, 48);
    const hasReview = tab.id !== undefined && reviewTabs[String(tab.id)]?.awaitingReview;
    opt.textContent = `${hasReview ? '[Review] ' : ''}${title}`;
    targetTabSelect.appendChild(opt);
  }

  const activeHttpTab = activeTabs.find((t) => t.id !== undefined && isHttpUrl(t.url));
  const reviewTab = httpTabs.find((t) => t.id !== undefined && reviewTabs[String(t.id)]?.awaitingReview);

  let chosenId: number | null = null;
  if (typeof preferredTabId === 'number' && httpTabs.some((t) => t.id === preferredTabId)) {
    chosenId = preferredTabId;
  } else if (activeHttpTab?.id !== undefined) {
    chosenId = activeHttpTab.id;
  } else if (reviewTab?.id !== undefined) {
    chosenId = reviewTab.id;
  } else {
    chosenId = httpTabs[0]?.id ?? null;
  }

  if (chosenId !== null) {
    targetTabSelect.value = String(chosenId);
  }
  selectedTabId = chosenId;
  return chosenId;
}

async function refreshPageStatus(tabIdOverride?: number | null): Promise<void> {
  const tabId = tabIdOverride !== undefined ? tabIdOverride : selectedTabId;
  if (tabId === null) {
    renderReviewPanel(null);
    return;
  }

  const reviewTabs = await getSessionReviewTabs();
  const cachedReview = reviewTabs[String(tabId)] ?? null;
  if (cachedReview?.awaitingReview) {
    renderReviewPanel(cachedReview);
  }

  const status = (await chrome.runtime.sendMessage({
    type: 'GET_PAGE_STATUS',
    tabId,
  } satisfies ExtensionMessage)) as PageStatusResponse;

  if (!status?.ok) return;

  renderReviewPanel(status.reviewState);

  if (status.reviewState?.awaitingReview) {
    setStatusLog(
      `Awaiting Review (${status.reviewState.atsDetected}): filled ${status.reviewState.filledSummary.filledFields.length} fields. Click Confirm & Submit.`,
    );
  } else if (status.lastLog?.message) {
    setStatusLog(status.lastLog.message);
  } else if (status.pendingAutoFill) {
    setStatusLog(`Automation active for job ${status.pendingAutoFill.jobId}...`);
  }
}

function setFieldVal(id: string, val?: string): void {
  const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null;
  if (el) el.value = val ?? '';
}

function getFieldVal(id: string): string {
  const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null;
  return el?.value.trim() ?? '';
}

async function loadAutofillProfile(): Promise<void> {
  try {
    const res = (await chrome.runtime.sendMessage({
      type: 'GET_PROFILE',
    } satisfies ExtensionMessage)) as { ok: boolean; profile?: UserProfile };
    if (!res?.ok || !res.profile) return;

    loadedProfile = res.profile;
    const p = res.profile;
    setFieldVal('af-firstName', p.firstName);
    setFieldVal('af-middleName', p.middleName);
    setFieldVal('af-lastName', p.lastName);
    setFieldVal('af-preferredFirstName', p.preferredFirstName);
    setFieldVal('af-preferredLastName', p.preferredLastName);
    setFieldVal('af-email', p.email);
    setFieldVal('af-phoneCountryCode', p.phoneCountryCode || '+1');
    setFieldVal('af-phone', p.phone);
    setFieldVal('af-addressLine1', p.addressLine1);
    setFieldVal('af-city', p.location?.city);
    setFieldVal('af-state', p.location?.state);
    setFieldVal('af-country', p.location?.country);
    setFieldVal('af-postalCode', p.location?.postalCode);
    setFieldVal('af-linkedinUrl', p.linkedinUrl);
    setFieldVal('af-githubUrl', p.githubUrl);
    setFieldVal('af-portfolioUrl', p.portfolioUrl);
    setFieldVal('af-workCountries', (p.workCountries ?? []).join(', '));
    setFieldVal('af-usCitizen', p.usCitizen);
    setFieldVal('af-usAuthorized', p.usAuthorized);
    setFieldVal('af-usSponsorship', p.usSponsorship);
    setFieldVal('af-authorizationBasis', p.authorizationBasis);
    setFieldVal('af-exactSalary', p.exactSalary || p.desiredSalary);
    setFieldVal('af-earliestStartDate', p.earliestStartDate);
    setFieldVal('af-gender', p.gender);
    setFieldVal('af-lgbtq', p.lgbtq);
    setFieldVal('af-hispanicLatino', p.hispanicLatino);
    setFieldVal('af-race', p.race);
    setFieldVal('af-sexualOrientation', (p.sexualOrientation ?? []).join(', '));
    setFieldVal('af-disability', p.disability);
    setFieldVal('af-veteran', p.veteran);
    setFieldVal('af-pronouns', p.pronouns);
    setFieldVal('af-additionalInfo', p.additionalInfo);
    setFieldVal('af-signupEmail', p.signupEmail || p.email);

    const eduListEl = document.getElementById('af-education-list');
    if (eduListEl) {
      const edus = p.education ?? [];
      eduListEl.replaceChildren();
      if (edus.length === 0) {
        const emptyDiv = document.createElement('div');
        emptyDiv.className = 'muted-xs';
        emptyDiv.textContent = 'Edit in Dashboard → Profile';
        eduListEl.appendChild(emptyDiv);
      } else {
        for (let i = 0; i < edus.length; i += 1) {
          const e = edus[i];
          const card = document.createElement('div');
          card.className = 'mini-card';
          const titleEl = document.createElement('strong');
          titleEl.textContent = `Education ${i + 1}: ${e.schoolName ?? ''}`;
          const accEl = document.createElement('div');
          accEl.textContent = e.accreditation ?? '';
          const datesEl = document.createElement('div');
          datesEl.className = 'muted-xs';
          datesEl.textContent = `${e.startDate ?? ''} – ${e.endDate || (e.currentlyStudying ? 'Present' : '')}`;
          card.append(titleEl, accEl, datesEl);
          eduListEl.appendChild(card);
        }
      }
    }

    const expListEl = document.getElementById('af-experience-list');
    if (expListEl) {
      const exps = p.workExperience ?? [];
      expListEl.replaceChildren();
      if (exps.length === 0) {
        const emptyDiv = document.createElement('div');
        emptyDiv.className = 'muted-xs';
        emptyDiv.textContent = 'Edit in Dashboard → Profile';
        expListEl.appendChild(emptyDiv);
      } else {
        for (let i = 0; i < exps.length; i += 1) {
          const e = exps[i];
          const card = document.createElement('div');
          card.className = 'mini-card';
          const titleEl = document.createElement('strong');
          titleEl.textContent = `Work Experience ${i + 1}: ${e.jobTitle ?? ''} — ${e.company ?? ''}`;
          const metaEl = document.createElement('div');
          metaEl.className = 'muted-xs';
          metaEl.textContent = `${e.location ?? ''} · ${e.startDate ?? ''} – ${e.endDate || (e.currentlyWorking ? 'Present' : '')}`;
          card.append(titleEl, metaEl);
          if (e.experienceSummary) {
            const sumEl = document.createElement('div');
            sumEl.className = 'muted-xs';
            sumEl.textContent = e.experienceSummary;
            card.appendChild(sumEl);
          }
          expListEl.appendChild(card);
        }
      }
    }

    const local = await chrome.storage.local.get('signupCredentials');
    const creds = local.signupCredentials as { email?: string; password?: string } | undefined;
    if (creds?.email) setFieldVal('af-signupEmail', creds.email);
    if (creds?.password) setFieldVal('af-signupPassword', creds.password);
  } catch {
    // Backend may be offline
  }
}

async function loadJobs(): Promise<void> {
  try {
    const res = (await chrome.runtime.sendMessage({
      type: 'GET_JOBS',
    } satisfies ExtensionMessage)) as { ok: boolean; jobs?: JobPosting[]; error?: string };

    if (!res?.ok || !res.jobs) {
      jobSelect.innerHTML = '<option value="">Unable to load jobs</option>';
      return;
    }

    jobSelect.innerHTML = '';
    if (res.jobs.length === 0) {
      jobSelect.innerHTML = '<option value="">No jobs yet — add one above</option>';
      return;
    }

    for (const job of res.jobs) {
      const opt = document.createElement('option');
      opt.value = job.id;
      opt.textContent = `[${job.match.score}%] ${job.title} — ${job.company}`;
      jobSelect.appendChild(opt);
    }

    if (activeJobId && res.jobs.some((j) => j.id === activeJobId)) {
      jobSelect.value = activeJobId;
    } else {
      activeJobId = res.jobs[0].id;
      jobSelect.value = activeJobId;
      await chrome.runtime.sendMessage({
        type: 'SET_ACTIVE_JOB',
        jobId: activeJobId,
      } satisfies ExtensionMessage);
    }
  } catch (err) {
    jobSelect.innerHTML = '<option value="">Backend offline</option>';
    setStatusLog(err instanceof Error ? err.message : 'Failed to load jobs');
  }
}

async function refreshExtensionAuth(): Promise<boolean> {
  try {
    const res = (await chrome.runtime.sendMessage({
      type: 'EXTENSION_AUTH_ME',
    } satisfies ExtensionMessage)) as {
      ok: boolean;
      authenticated?: boolean;
      hasUsers?: boolean;
      user?: { displayName: string; email: string } | null;
    };
    if (!res?.ok) return true;
    if (!res.hasUsers) {
      extAuthBar?.classList.add('hidden');
      return true;
    }
    extAuthBar?.classList.remove('hidden');
    if (res.authenticated && res.user) {
      extAuthSignedIn?.classList.remove('hidden');
      extAuthForm?.classList.add('hidden');
      if (extAuthUserLabel) {
        extAuthUserLabel.textContent = `Signed in: ${res.user.displayName || res.user.email}`;
      }
      return true;
    } else {
      extAuthSignedIn?.classList.add('hidden');
      extAuthForm?.classList.remove('hidden');
      jobSelect.innerHTML = '<option value="">Sign in above to load your jobs</option>';
      return false;
    }
  } catch {
    return true;
  }
}

async function pingBackend(overrideUrl?: string, overrideToken?: string): Promise<void> {
  connectionStatusEl.textContent = 'Connecting...';
  const res = (await chrome.runtime.sendMessage({
    type: 'PING_BACKEND',
    backendUrl: overrideUrl,
    extensionToken: overrideToken,
  } satisfies ExtensionMessage)) as BackendPingResult;

  if (res?.ok && res.reachable) {
    connectionStatusEl.textContent = 'Connected';
    connectionStatusEl.classList.remove('disconnected');
    connectionStatusEl.classList.add('connected');
    if (res.backendUrl) {
      backendUrlInput.value = res.backendUrl;
    }
    const authed = await refreshExtensionAuth();
    if (authed) {
      await Promise.all([loadJobs(), loadAutofillProfile()]);
    }
  } else {
    connectionStatusEl.textContent = 'Disconnected';
    connectionStatusEl.classList.remove('connected');
    connectionStatusEl.classList.add('disconnected');
    setStatusLog(`Backend unreachable: ${res?.error ?? 'Check backend URL'}`);
  }
}

async function initPopup(): Promise<void> {
  const stored = await chrome.storage.local.get([
    'backendUrl',
    'extensionToken',
    'submissionMode',
    'activeJobId',
  ]);
  backendUrlInput.value = (stored.backendUrl as string | undefined) || DEFAULT_BACKEND_URL;
  backendUrlInput.placeholder = DEFAULT_BACKEND_URL;
  extensionTokenInput.value = (stored.extensionToken as string | undefined) || '';
  const mode: SubmissionMode =
    stored.submissionMode === 'auto' || stored.submissionMode === 'review'
      ? stored.submissionMode
      : 'review';
  activeJobId = (stored.activeJobId as string | null | undefined) ?? null;

  renderModeButtons(mode);
  const tabId = await populateTargetTabs();
  await refreshPageStatus(tabId);
  await pingBackend();
}

openSidepanelBtn?.addEventListener('click', () => {
  void (async () => {
    try {
      const win = await chrome.windows.getCurrent();
      const sp = (chrome as unknown as { sidePanel?: { open?: (opts: { windowId: number }) => Promise<void> } }).sidePanel;
      const firefoxSidebar = (
        globalThis as unknown as {
          browser?: { sidebarAction?: { open?: () => Promise<void> } };
        }
      ).browser?.sidebarAction;
      if (sp?.open && win.id !== undefined) {
        await sp.open({ windowId: win.id });
        window.close();
      } else if (firefoxSidebar?.open) {
        await firefoxSidebar.open();
        window.close();
      } else {
        setStatusLog('Right-click the JobsLeft icon and choose "Open side panel" (or open Sidebar in Firefox).');
      }
    } catch (err) {
      setStatusLog(err instanceof Error ? err.message : 'Unable to open side panel');
    }
  })();
});

extAuthForm?.addEventListener('submit', (e) => {
  e.preventDefault();
  const email = extLoginEmail?.value.trim() ?? '';
  const password = extLoginPassword?.value ?? '';
  if (!email || !password) return;
  if (extLoginBtn) {
    extLoginBtn.disabled = true;
    extLoginBtn.textContent = 'Signing in...';
  }
  void chrome.runtime
    .sendMessage({
      type: 'EXTENSION_LOGIN',
      email,
      password,
    } satisfies ExtensionMessage)
    .then(async (res: { ok: boolean; error?: string }) => {
      if (res?.ok) {
        if (extLoginPassword) extLoginPassword.value = '';
        setStatusLog('Signed in! Loading your jobs & autofill profile...');
        await refreshExtensionAuth();
        await Promise.all([loadJobs(), loadAutofillProfile()]);
      } else {
        setStatusLog(`Sign in failed: ${res?.error ?? 'Invalid credentials'}`);
      }
    })
    .finally(() => {
      if (extLoginBtn) {
        extLoginBtn.disabled = false;
        extLoginBtn.textContent = 'Sign In';
      }
    });
});

extLogoutBtn?.addEventListener('click', () => {
  void chrome.runtime
    .sendMessage({ type: 'EXTENSION_LOGOUT' } satisfies ExtensionMessage)
    .then(async () => {
      setStatusLog('Signed out.');
      await refreshExtensionAuth();
    });
});

openDashboardBtn.addEventListener('click', () => {
  void chrome.tabs.create({ url: getBackendBaseUrl() });
});

addCurrentJobBtn.addEventListener('click', () => {
  addCurrentJobBtn.disabled = true;
  setStatusLog('Capturing job from current tab...');
  void chrome.runtime
    .sendMessage({
      type: 'ADD_CURRENT_TAB_JOB',
      tabId: selectedTabId ?? undefined,
    } satisfies ExtensionMessage)
    .then(async (res: { ok: boolean; job?: JobPosting; error?: string }) => {
      if (res?.ok && res.job) {
        activeJobId = res.job.id;
        await loadJobs();
        setStatusLog(`Added "${res.job.title}" (${res.job.match.score}% match).`);
      } else {
        setStatusLog(`Error: ${res?.error ?? 'Could not capture job'}`);
      }
    })
    .finally(() => {
      addCurrentJobBtn.disabled = false;
    });
});

importPageJobsBtn.addEventListener('click', () => {
  importPageJobsBtn.disabled = true;
  setStatusLog('Importing jobs & scraping full details + direct origin links in background tabs...');
  void chrome.runtime
    .sendMessage({
      type: 'IMPORT_PAGE_JOBS',
      tabId: selectedTabId ?? undefined,
    } satisfies ExtensionMessage)
    .then(
      async (res: {
        ok: boolean;
        ingestedCount?: number;
        enrichedCount?: number;
        totalFound?: number;
        error?: string;
      }) => {
        if (res?.ok) {
          await loadJobs();
          setStatusLog(
            `Imported ${res.totalFound ?? 0} jobs & scraped full details + origin links for ${res.enrichedCount ?? 0} jobs!`,
          );
        } else {
          setStatusLog(`Import error: ${res?.error ?? 'No jobs found on this page'}`);
        }
      },
    )
    .finally(() => {
      importPageJobsBtn.disabled = false;
    });
});

toggleAutofillInfoBtn.addEventListener('click', () => {
  const isHidden = autofillDrawer.classList.toggle('hidden');
  autofillChevron.textContent = isHidden ? '›' : '⌄';
});

saveAutofillInfoBtn.addEventListener('click', () => {
  saveAutofillInfoBtn.disabled = true;
  const firstName = getFieldVal('af-firstName');
  const lastName = getFieldVal('af-lastName');
  const patch: Partial<UserProfile> = {
    firstName,
    middleName: getFieldVal('af-middleName'),
    lastName,
    fullName: `${firstName} ${lastName}`.trim() || loadedProfile?.fullName || '',
    preferredFirstName: getFieldVal('af-preferredFirstName'),
    preferredLastName: getFieldVal('af-preferredLastName'),
    email: getFieldVal('af-email'),
    phoneCountryCode: getFieldVal('af-phoneCountryCode'),
    phone: getFieldVal('af-phone'),
    addressLine1: getFieldVal('af-addressLine1'),
    location: {
      city: getFieldVal('af-city'),
      state: getFieldVal('af-state'),
      country: getFieldVal('af-country'),
      postalCode: getFieldVal('af-postalCode'),
    },
    linkedinUrl: getFieldVal('af-linkedinUrl'),
    githubUrl: getFieldVal('af-githubUrl'),
    portfolioUrl: getFieldVal('af-portfolioUrl'),
    workCountries: getFieldVal('af-workCountries')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    usCitizen: getFieldVal('af-usCitizen'),
    usAuthorized: getFieldVal('af-usAuthorized'),
    usSponsorship: getFieldVal('af-usSponsorship'),
    authorizationBasis: getFieldVal('af-authorizationBasis'),
    exactSalary: getFieldVal('af-exactSalary'),
    desiredSalary: getFieldVal('af-exactSalary'),
    earliestStartDate: getFieldVal('af-earliestStartDate'),
    gender: getFieldVal('af-gender'),
    lgbtq: getFieldVal('af-lgbtq'),
    hispanicLatino: getFieldVal('af-hispanicLatino'),
    race: getFieldVal('af-race'),
    sexualOrientation: getFieldVal('af-sexualOrientation')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    disability: getFieldVal('af-disability'),
    veteran: getFieldVal('af-veteran'),
    pronouns: getFieldVal('af-pronouns'),
    additionalInfo: getFieldVal('af-additionalInfo'),
    signupEmail: getFieldVal('af-signupEmail'),
  };

  const signupEmail = getFieldVal('af-signupEmail');
  const signupPassword = getFieldVal('af-signupPassword');

  void Promise.all([
    chrome.runtime.sendMessage({ type: 'SAVE_PROFILE', patch } satisfies ExtensionMessage),
    chrome.storage.local.set({
      signupCredentials: { email: signupEmail, password: signupPassword },
    }),
  ])
    .then(() => {
      setStatusLog('Autofill Information saved & synced.');
    })
    .catch((err) => {
      setStatusLog(`Save failed: ${err instanceof Error ? err.message : String(err)}`);
    })
    .finally(() => {
      saveAutofillInfoBtn.disabled = false;
    });
});

generateCustomResumeBtn.addEventListener('click', () => {
  const jobId = jobSelect.value || activeJobId || '';
  const url = jobId
    ? `${getBackendBaseUrl()}/jobs/info/${encodeURIComponent(jobId)}?section=resume`
    : `${getBackendBaseUrl()}/?tab=resume`;
  void chrome.tabs.create({ url });
});

generateCoverLetterBtn.addEventListener('click', () => {
  const jobId = jobSelect.value || activeJobId || '';
  const url = jobId
    ? `${getBackendBaseUrl()}/jobs/info/${encodeURIComponent(jobId)}?section=cover-letter`
    : `${getBackendBaseUrl()}/?tab=jobs`;
  void chrome.tabs.create({ url });
});

saveBackendBtn.addEventListener('click', () => {
  void pingBackend(backendUrlInput.value.trim(), extensionTokenInput.value.trim());
});

for (const input of [backendUrlInput, extensionTokenInput]) {
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      void pingBackend(backendUrlInput.value.trim(), extensionTokenInput.value.trim());
    }
  });
}

modeReviewBtn.addEventListener('click', () => {
  renderModeButtons('review');
  void chrome.runtime.sendMessage({ type: 'SET_MODE', mode: 'review' } satisfies ExtensionMessage);
});

modeAutoBtn.addEventListener('click', () => {
  renderModeButtons('auto');
  void chrome.runtime.sendMessage({ type: 'SET_MODE', mode: 'auto' } satisfies ExtensionMessage);
});

jobSelect.addEventListener('change', () => {
  activeJobId = jobSelect.value || null;
  void chrome.runtime.sendMessage({
    type: 'SET_ACTIVE_JOB',
    jobId: activeJobId,
  } satisfies ExtensionMessage);
});

targetTabSelect.addEventListener('change', () => {
  const val = Number(targetTabSelect.value);
  selectedTabId = Number.isFinite(val) && targetTabSelect.value !== '' ? val : null;
  void refreshPageStatus(selectedTabId);
});

refreshTabsBtn.addEventListener('click', () => {
  void populateTargetTabs(selectedTabId).then((id) => refreshPageStatus(id));
});

openApplyBtn.addEventListener('click', () => {
  const jobId = jobSelect.value || activeJobId;
  if (!jobId) {
    setStatusLog('Select a job first.');
    return;
  }

  openApplyBtn.disabled = true;
  setStatusLog('Opening job page and running scan & fill...');

  void chrome.runtime
    .sendMessage({
      type: 'OPEN_JOB_TAB',
      jobId,
      mode: currentMode,
      navigate: true,
    } satisfies ExtensionMessage)
    .then(async (res: { ok: boolean; tabId?: number; automation?: AutomationExecutionResult; error?: string }) => {
      if (res?.tabId !== undefined) {
        await populateTargetTabs(res.tabId);
        await refreshPageStatus(res.tabId);
      }
      if (res?.automation?.message) {
        setStatusLog(res.automation.message);
      } else if (res?.error) {
        setStatusLog(`Error: ${res.error}`);
      }
    })
    .finally(() => {
      openApplyBtn.disabled = false;
    });
});

scanFillBtn.addEventListener('click', () => {
  const jobId = jobSelect.value || activeJobId;
  if (!jobId) {
    setStatusLog('Select a job first.');
    return;
  }

  const tabId =
    targetTabSelect.value !== '' && Number.isFinite(Number(targetTabSelect.value))
      ? Number(targetTabSelect.value)
      : selectedTabId ?? undefined;

  scanFillBtn.disabled = true;
  setStatusLog(`Scanning and filling tab ${tabId ?? 'active'}...`);

  void chrome.runtime
    .sendMessage({
      type: 'START_SCAN_AND_FILL',
      tabId,
      jobId,
      mode: currentMode,
      navigateIfNeeded: false,
    } satisfies ExtensionMessage)
    .then(async (res: { ok: boolean; tabId?: number; automation?: AutomationExecutionResult; error?: string }) => {
      if (res?.tabId !== undefined) {
        await populateTargetTabs(res.tabId);
        await refreshPageStatus(res.tabId);
      }
      if (res?.automation?.message) {
        setStatusLog(res.automation.message);
      } else if (res?.error) {
        setStatusLog(`Error: ${res.error}`);
      }
    })
    .finally(() => {
      scanFillBtn.disabled = false;
    });
});

confirmSubmitBtn.addEventListener('click', () => {
  const tabId =
    targetTabSelect.value !== '' && Number.isFinite(Number(targetTabSelect.value))
      ? Number(targetTabSelect.value)
      : selectedTabId ?? undefined;

  confirmSubmitBtn.disabled = true;
  confirmSubmitBtn.textContent = 'Submitting...';
  setStatusLog('Confirming and submitting application...');

  void chrome.runtime
    .sendMessage({
      type: 'CONFIRM_SUBMIT',
      tabId,
    } satisfies ExtensionMessage)
    .then(async (res: { ok: boolean; tabId?: number; result?: AutomationExecutionResult; error?: string }) => {
      if (res?.result?.message) {
        setStatusLog(res.result.message);
      } else if (res?.error) {
        setStatusLog(`Error: ${res.error}`);
      }
      await refreshPageStatus(res?.tabId ?? tabId ?? null);
    });
});

chrome.storage.onChanged.addListener((changes) => {
  if (changes.reviewTabs || changes.tabLogs || changes.pendingAutoFillTabs) {
    void refreshPageStatus(selectedTabId);
  }
});

document.addEventListener('DOMContentLoaded', () => {
  void initPopup();
});
