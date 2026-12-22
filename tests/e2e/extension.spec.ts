import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { type BrowserContext, type Page, chromium, expect, test } from '@playwright/test';
import type { ApplicationRecord, JobPosting } from '../../src/shared/types.js';
import {
  type MockJobPortalServer,
  startMockJobPortal,
} from '../helpers/mock-job-portal.js';
import { type MockOllamaServer, startMockOllama } from '../helpers/mock-ollama.js';
import { type TestServerHandle, startTestServer } from '../helpers/test-server.js';

const extensionApiToken = 'test-extension-token';

async function connectPopupToBackend(popupPage: Page, backendUrl: string): Promise<void> {
  const urlInput = popupPage.getByTestId('backend-url-input');
  await expect(urlInput).toBeVisible();
  await urlInput.fill(backendUrl);
  await popupPage.getByLabel('Extension API token').fill(extensionApiToken);
  await popupPage.getByTestId('save-backend-btn').click();

  await expect(popupPage.getByTestId('connection-status')).toContainText(/connected/i, {
    timeout: 15_000,
  });
}

async function selectOptionMatchingText(
  selectLocator: ReturnType<Page['locator']>,
  matcher: string | RegExp,
): Promise<string> {
  const optionValue = await selectLocator.evaluate((el, pattern) => {
    const select = el as HTMLSelectElement;
    const regex =
      typeof pattern === 'object' && pattern !== null && 'source' in pattern
        ? new RegExp(
            (pattern as { source: string; flags: string }).source,
            (pattern as { flags: string }).flags,
          )
        : null;
    for (const opt of Array.from(select.options)) {
      const text = `${opt.textContent ?? ''} ${opt.value}`;
      if (regex ? regex.test(text) : text.includes(String(pattern))) {
        return opt.value;
      }
    }
    return '';
  }, matcher instanceof RegExp ? { source: matcher.source, flags: matcher.flags } : matcher);

  expect(optionValue, `Expected <select> option matching ${String(matcher)}`).not.toBe('');
  await selectLocator.selectOption(optionValue);
  return optionValue;
}

async function refreshAndSelectTargetTab(popupPage: Page, matcher: string | RegExp): Promise<void> {
  const refreshBtn = popupPage.locator('#refresh-tabs-btn');
  if ((await refreshBtn.count()) > 0) {
    await refreshBtn.click();
  } else {
    await popupPage.reload();
  }
  await selectOptionMatchingText(popupPage.getByTestId('target-tab-select'), matcher);
}

async function waitForSubmissionCount(
  portal: MockJobPortalServer,
  expectedCount: number,
  timeoutMs = 15_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (portal.submissions.length >= expectedCount) {
      return;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(
    `Timed out waiting for ${expectedCount} submission(s); got ${portal.submissions.length}`,
  );
}

test.describe('Chromium MV3 Extension E2E', () => {
  let mockOllama: MockOllamaServer;
  let mockPortal: MockJobPortalServer;
  let server: TestServerHandle;
  let context: BrowserContext;
  let userDataDir: string;
  let extensionId: string;
  const jobsByAts: Record<string, JobPosting> = {};

  test.beforeAll(async () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.resolve('src/extension/manifest.json'), 'utf8'),
    ) as { version?: string };
    const extVersion = manifest.version || '0.1.0';
    const extensionPath = path.resolve(`dist/extensions/v${extVersion}/local/chrome`);
    if (!fs.existsSync(path.join(extensionPath, 'manifest.json'))) {
      execFileSync('node', ['scripts/build-extension.mjs'], { stdio: 'inherit' });
    }

    mockOllama = await startMockOllama('llama3.2');
    mockPortal = await startMockJobPortal({
      username: 'demo_applicant',
      password: 'demo_password_123',
    });
    server = await startTestServer({
      envFile: path.resolve('fixtures/test.env'),
      ollamaBaseUrl: mockOllama.baseUrl,
      extensionApiToken,
    });

    const portalSpecs = [
      { key: 'greenhouse', title: 'Greenhouse Engineer', company: 'Northstar', path: '/ats/greenhouse', atsType: 'greenhouse' },
      { key: 'lever', title: 'Lever Engineer', company: 'Atlas', path: '/ats/lever', atsType: 'lever' },
      { key: 'workday', title: 'Workday Engineer', company: 'DataForge', path: '/ats/workday', atsType: 'workday' },
      { key: 'ashby', title: 'Ashby Engineer', company: 'SignalWave', path: '/ats/ashby', atsType: 'ashby' },
      { key: 'icims', title: 'iCIMS Engineer', company: 'Looma', path: '/ats/icims', atsType: 'icims' },
      { key: 'generic', title: 'Generic Engineer', company: 'GenericCo', path: '/ats/generic', atsType: 'generic' },
      { key: 'greenhouse-multiform', title: 'Greenhouse MultiForm Engineer', company: 'NorthstarSearch', path: '/ats/greenhouse-multiform', atsType: 'greenhouse' },
      { key: 'workday-spinner', title: 'Workday Spinner Engineer', company: 'DataForgeSpinner', path: '/ats/workday-spinner', atsType: 'workday' },
      { key: 'invalid-required', title: 'Strict Required Engineer', company: 'StrictCo', path: '/ats/invalid-required', atsType: 'generic' },
      { key: 'login-gated', title: 'Portal Gated Engineer', company: 'BeaconPortal', path: '/login-gated-apply', atsType: 'login-portal' },
    ] as const;

    for (const spec of portalSpecs) {
      const res = await fetch(`${server.baseUrl}/api/jobs/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: spec.title,
          company: spec.company,
          url: `${mockPortal.baseUrl}${spec.path}`,
          applyUrl: `${mockPortal.baseUrl}${spec.path}`,
          atsType: spec.atsType,
          description: 'TypeScript, React, Node.js, PostgreSQL, Docker, AWS',
        }),
      });
      const data = (await res.json()) as { job: JobPosting };
      jobsByAts[spec.key] = data.job;
    }

    // Tailor Greenhouse resume to v2 so tests verify tailored resume version & attachment
    await fetch(`${server.baseUrl}/api/resumes/tailored/${jobsByAts.greenhouse.id}`);
    await fetch(`${server.baseUrl}/api/resumes/tailored/${jobsByAts.greenhouse.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        note: 'Tailored v2 for Greenhouse',
        sections: {
          summary: 'Tailored v2 summary for Northstar Greenhouse application.',
        },
      }),
    });

    userDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'jobsright-pw-ext-'));
    context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      headless: true,
      args: [
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`,
      ],
    });

    let [sw] = context.serviceWorkers();
    if (!sw) {
      sw = await context.waitForEvent('serviceworker', { timeout: 15_000 });
    }
    extensionId = new URL(sw.url()).host;
  });

  test.afterAll(async () => {
    await context?.close().catch(() => undefined);
    if (userDataDir) {
      await fsp.rm(userDataDir, { recursive: true, force: true }).catch(() => undefined);
    }
    await server?.close();
    await mockPortal?.close();
    await mockOllama?.close();
  });

  test('navigates via OPEN_JOB_TAB and auto-submits Greenhouse with tailored v2 resume', async () => {
    mockPortal.reset({ resetSessions: true });

    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extensionId}/popup.html`);
    await connectPopupToBackend(popupPage, server.baseUrl);

    await popupPage.getByTestId('mode-auto').click();
    await popupPage.getByTestId('job-select').selectOption(jobsByAts.greenhouse.id);

    const [openedTab] = await Promise.all([
      context.waitForEvent('page', { timeout: 15_000 }),
      popupPage.getByTestId('open-apply-btn').click(),
    ]);
    await openedTab.waitForLoadState('domcontentloaded');
    expect(openedTab.url()).toContain('/ats/greenhouse');

    await waitForSubmissionCount(mockPortal, 1, 20_000);

    const sub = mockPortal.submissions[0];
    expect(sub.ats).toBe('greenhouse');
    expect(sub.fields.first_name).toBe('Alex');
    expect(sub.fields.last_name).toBe('Jordan');
    expect(sub.fields.email).toBe('alex.jordan@example.com');
    expect(sub.fields.workAuthorization).toBe('Yes');
    expect(sub.fields.requiresSponsorship).toBe('No');
    expect(sub.file).not.toBeNull();
    expect(sub.file?.filename).toMatch(/\.pdf$/i);
    expect(Buffer.from(sub.file!.base64, 'base64').subarray(0, 5).toString('ascii')).toBe('%PDF-');

    const appsRes = await fetch(`${server.baseUrl}/api/applications`);
    const appsBody = (await appsRes.json()) as { applications: ApplicationRecord[] };
    const ghApp = appsBody.applications.find((a) => a.jobId === jobsByAts.greenhouse.id);
    expect(ghApp?.status).toBe('Applied');
    expect(ghApp?.tailoredResumeId).toBe(`tr_${jobsByAts.greenhouse.id}`);
    expect(ghApp?.tailoredResumeVersion).toBe(2);

    await openedTab.close();
    await popupPage.close();
  });

  test('authenticates on login-gated portal via .env credentials and reuses session cookie on second visit', async () => {
    mockPortal.reset({ resetSessions: true });

    const portalPage = await context.newPage();
    await portalPage.goto(`${mockPortal.baseUrl}/login-gated-apply`, {
      waitUntil: 'domcontentloaded',
    });
    expect(portalPage.url()).toContain('/login');

    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extensionId}/popup.html`);
    await connectPopupToBackend(popupPage, server.baseUrl);
    await popupPage.getByTestId('mode-auto').click();
    await popupPage.getByTestId('job-select').selectOption(jobsByAts['login-gated'].id);
    await refreshAndSelectTargetTab(popupPage, /sign in|login/i);
    await popupPage.getByTestId('scan-fill-btn').click();

    await waitForSubmissionCount(mockPortal, 1, 20_000);
    expect(mockPortal.submissions[0].ats).toBe('login-gated');
    expect(mockPortal.submissions[0].file).not.toBeNull();
    const statsAfterFirst = mockPortal.getStats();
    expect(statsAfterFirst.loginAttempts).toBe(1);
    expect(statsAfterFirst.loginPageHits).toBe(1);

    // Second visit: session cookie must bypass /login completely
    mockPortal.reset({ resetSessions: false });
    const secondPage = await context.newPage();
    await secondPage.goto(`${mockPortal.baseUrl}/login-gated-apply`, {
      waitUntil: 'domcontentloaded',
    });
    expect(secondPage.url()).toContain('/login-gated-apply');
    await expect(secondPage.getByTestId('authenticated-portal-badge')).toBeVisible();

    await popupPage.getByTestId('mode-auto').click();
    await popupPage.getByTestId('job-select').selectOption(jobsByAts['login-gated'].id);
    await refreshAndSelectTargetTab(popupPage, /protected portal/i);
    await popupPage.getByTestId('scan-fill-btn').click();

    await waitForSubmissionCount(mockPortal, 1, 15_000);
    expect(mockPortal.getStats().loginPageHits).toBe(1);

    await portalPage.close();
    await secondPage.close();
    await popupPage.close();
  });

  test('fills and auto-submits Lever, Workday multi-step, Ashby, iCIMS, and generic ATS patterns', async () => {
    const atsList = ['lever', 'workday', 'ashby', 'icims', 'generic'] as const;

    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extensionId}/popup.html`);
    await connectPopupToBackend(popupPage, server.baseUrl);

    for (const ats of atsList) {
      mockPortal.reset();
      const jobPage = await context.newPage();
      await jobPage.goto(`${mockPortal.baseUrl}/ats/${ats}`, { waitUntil: 'domcontentloaded' });

      await popupPage.getByTestId('mode-auto').click();
      await popupPage.getByTestId('job-select').selectOption(jobsByAts[ats].id);
      await refreshAndSelectTargetTab(popupPage, new RegExp(ats, 'i'));
      await popupPage.getByTestId('scan-fill-btn').click();

      await waitForSubmissionCount(mockPortal, 1, 20_000);
      const sub = mockPortal.submissions[0];
      expect(sub.ats).toBe(ats);
      expect(sub.fields.email ?? sub.fields._systemfield_email).toBe('alex.jordan@example.com');
      expect(sub.fields.workAuthorization).toBe('Yes');
      expect(sub.fields.requiresSponsorship).toBe('No');
      expect(sub.file).not.toBeNull();

      await jobPage.close();
    }

    await popupPage.close();
  });

  test('pauses before final submission in Review-before-submit mode across multi-step Workday and popup reopen', async () => {
    mockPortal.reset();

    const workdayPage = await context.newPage();
    await workdayPage.goto(`${mockPortal.baseUrl}/ats/workday`, { waitUntil: 'domcontentloaded' });

    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extensionId}/popup.html`);
    await connectPopupToBackend(popupPage, server.baseUrl);

    await popupPage.getByTestId('mode-review').click();
    await popupPage.getByTestId('job-select').selectOption(jobsByAts.workday.id);
    await refreshAndSelectTargetTab(popupPage, /workday/i);
    await popupPage.getByTestId('scan-fill-btn').click();

    // Must advance multi-step wizard to Step 3 and inject review banner WITHOUT submitting
    const reviewBanner = workdayPage.locator('#jobsright-review-banner');
    await expect(reviewBanner).toBeVisible({ timeout: 15_000 });
    await expect(workdayPage.getByTestId('banner-confirm-submit')).toBeVisible();
    await expect(workdayPage.locator('#wd-step-3')).toBeVisible();
    expect(mockPortal.submissions).toHaveLength(0);

    // Close and reopen popup; Confirm & Submit must remain available
    await popupPage.close();
    const reopenedPopup = await context.newPage();
    await reopenedPopup.goto(`chrome-extension://${extensionId}/popup.html`);
    await refreshAndSelectTargetTab(reopenedPopup, /workday/i);

    const confirmBtn = reopenedPopup.getByTestId('confirm-submit-btn');
    await expect(confirmBtn).toBeVisible({ timeout: 10_000 });
    await expect(confirmBtn).toBeEnabled();
    expect(mockPortal.submissions).toHaveLength(0);

    // Confirm submission from popup
    await confirmBtn.click();
    await waitForSubmissionCount(mockPortal, 1, 15_000);

    const sub = mockPortal.submissions[0];
    expect(sub.ats).toBe('workday');
    expect(sub.fields.firstName).toBe('Alex');
    expect(sub.fields.workAuthorization).toBe('Yes');
    expect(sub.fields.requiresSponsorship).toBe('No');
    expect(sub.file).not.toBeNull();

    const appsRes = await fetch(`${server.baseUrl}/api/applications`);
    const appsBody = (await appsRes.json()) as { applications: ApplicationRecord[] };
    const wdApp = appsBody.applications.find((a) => a.jobId === jobsByAts.workday.id);
    expect(wdApp?.status).toBe('Applied');
    expect(wdApp?.submissionMode).toBe('review');

    await workdayPage.close();
    await reopenedPopup.close();
  });

  test('detects #application_form past header search form, selects plain-label radio knockout, and submits via banner-confirm-submit', async () => {
    mockPortal.reset();

    const ghMultiPage = await context.newPage();
    await ghMultiPage.goto(`${mockPortal.baseUrl}/ats/greenhouse-multiform`, {
      waitUntil: 'domcontentloaded',
    });

    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extensionId}/popup.html`);
    await connectPopupToBackend(popupPage, server.baseUrl);

    await popupPage.getByTestId('mode-review').click();
    await popupPage.getByTestId('job-select').selectOption(jobsByAts['greenhouse-multiform'].id);
    await refreshAndSelectTargetTab(popupPage, /multi-form/i);
    await popupPage.getByTestId('scan-fill-btn').click();

    const bannerConfirm = ghMultiPage.getByTestId('banner-confirm-submit');
    await expect(bannerConfirm).toBeVisible({ timeout: 15_000 });
    expect(mockPortal.submissions).toHaveLength(0);

    // Click banner Confirm & Submit directly in review mode
    await bannerConfirm.click();
    await waitForSubmissionCount(mockPortal, 1, 15_000);

    const sub = mockPortal.submissions[0];
    expect(sub.ats).toBe('greenhouse-multiform');
    expect(sub.fields.first_name).toBe('Alex');
    expect(sub.fields.workAuthorization).toBe('Yes');
    expect(sub.file).not.toBeNull();

    const appsRes = await fetch(`${server.baseUrl}/api/applications`);
    const appsBody = (await appsRes.json()) as { applications: ApplicationRecord[] };
    const app = appsBody.applications.find((a) => a.jobId === jobsByAts['greenhouse-multiform'].id);
    expect(app?.status).toBe('Applied');

    await ghMultiPage.close();
    await popupPage.close();
  });

  test('traverses transient 300ms Workday spinner step before mounting step 2 and submits', async () => {
    mockPortal.reset();

    const wdSpinnerPage = await context.newPage();
    await wdSpinnerPage.goto(`${mockPortal.baseUrl}/ats/workday-spinner`, {
      waitUntil: 'domcontentloaded',
    });

    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extensionId}/popup.html`);
    await connectPopupToBackend(popupPage, server.baseUrl);

    await popupPage.getByTestId('mode-auto').click();
    await popupPage.getByTestId('job-select').selectOption(jobsByAts['workday-spinner'].id);
    await refreshAndSelectTargetTab(popupPage, /spinner/i);
    await popupPage.getByTestId('scan-fill-btn').click();

    await waitForSubmissionCount(mockPortal, 1, 20_000);
    const sub = mockPortal.submissions[0];
    expect(sub.ats).toBe('workday-spinner');
    expect(sub.fields.firstName).toBe('Alex');
    expect(sub.fields.workAuthorization).toBe('Yes');
    expect(sub.fields.requiresSponsorship).toBe('No');
    expect(sub.file).not.toBeNull();

    await wdSpinnerPage.close();
    await popupPage.close();
  });

  test('does not submit or mark tracker Applied when reportValidity() fails on invalid required field', async () => {
    mockPortal.reset();

    const invalidPage = await context.newPage();
    await invalidPage.goto(`${mockPortal.baseUrl}/ats/invalid-required`, {
      waitUntil: 'domcontentloaded',
    });

    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extensionId}/popup.html`);
    await connectPopupToBackend(popupPage, server.baseUrl);

    await popupPage.getByTestId('mode-review').click();
    await popupPage.getByTestId('job-select').selectOption(jobsByAts['invalid-required'].id);
    await refreshAndSelectTargetTab(popupPage, /strict validation/i);
    await popupPage.getByTestId('scan-fill-btn').click();

    const bannerConfirm = invalidPage.getByTestId('banner-confirm-submit');
    await expect(bannerConfirm).toBeVisible({ timeout: 15_000 });
    await bannerConfirm.click();

    // Give content script time to run reportValidity() and abort
    await new Promise((r) => setTimeout(r, 500));
    expect(mockPortal.submissions).toHaveLength(0);

    const appsRes = await fetch(`${server.baseUrl}/api/applications`);
    const appsBody = (await appsRes.json()) as { applications: ApplicationRecord[] };
    const app = appsBody.applications.find((a) => a.jobId === jobsByAts['invalid-required'].id);
    expect(app?.status).not.toBe('Applied');

    await invalidPage.close();
    await popupPage.close();
  });
});
