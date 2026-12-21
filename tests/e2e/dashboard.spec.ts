import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import AdmZip from 'adm-zip';
import { type MockOllamaServer, startMockOllama } from '../helpers/mock-ollama.js';
import { type TestServerHandle, startTestServer } from '../helpers/test-server.js';

test.describe('Companion Web App Dashboard E2E', () => {
  let mockOllama: MockOllamaServer;
  let server: TestServerHandle;

  test.beforeEach(async () => {
    const frontendIndex = path.resolve('dist/frontend/index.html');
    if (!fs.existsSync(frontendIndex)) {
      throw new Error(
        `Built frontend not found at ${frontendIndex}. Run "npm run build:frontend" before E2E tests.`,
      );
    }

    mockOllama = await startMockOllama('llama3.2');
    server = await startTestServer({
      ollamaBaseUrl: mockOllama.baseUrl,
      ollamaModel: 'llama3.2',
      ollamaTimeoutMs: 3000,
    });
  });

  test.afterEach(async () => {
    await server.close();
    await mockOllama.close();
  });

  test('supports discovery, manual job submission, match breakdown, resume editing, Ollama chat, offline fallback, exports, and tracker', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(server.baseUrl, { waitUntil: 'networkidle' });

    // 1. Discover Jobs
    const discoverBtn = page.getByTestId('discover-jobs-btn');
    await expect(discoverBtn).toBeVisible();
    await discoverBtn.click();

    await expect(page.getByText('Northstar Fintech').first()).toBeVisible();
    await expect(page.getByText('PulseGrid').first()).toBeVisible();
    await expect(page.getByText(/Missing Skills/i).first()).toBeVisible();

    // 2. Manual Job Submission
    await page.getByTestId('manual-job-url').fill('https://beaconlabs.example.com/jobs/e2e-manual');
    await page.getByTestId('manual-job-title').fill('E2E Manual Full Stack Engineer');
    await page.getByTestId('manual-job-company').fill('BeaconE2E');
    await page
      .getByTestId('manual-job-description')
      .fill('Build web apps with TypeScript, React, Node.js, PostgreSQL, and Kubernetes.');
    await page.getByTestId('submit-job-btn').click();

    const manualCard = page
      .locator('article.job-card')
      .filter({ hasText: 'BeaconE2E' })
      .first();
    await expect(manualCard).toBeVisible();
    const cardTestId = await manualCard.getAttribute('data-testid');
    expect(cardTestId).toMatch(/^job-card-/);
    const manualJobId = cardTestId!.replace('job-card-', '');

    // Save manual job to Tracker & open Resume Editor
    await page.getByTestId(`save-tracker-${manualJobId}`).click();
    await expect(page.getByTestId(`save-tracker-${manualJobId}`)).toContainText(/In Tracker/i);
    await page.getByTestId(`tailor-job-${manualJobId}`).click();

    // 3. Direct Resume Edit -> v2
    await expect(page.getByTestId('resume-version-badge')).toHaveText('v1');
    await page
      .getByTestId('editor-summary')
      .fill('E2E manually tailored summary highlighting TypeScript, React, Node.js, and PostgreSQL.');
    await page.getByTestId('save-resume-btn').click();
    await expect(page.getByTestId('resume-version-badge')).toHaveText('v2');

    // 4. Ollama Chat: Adjust in Editor & Apply Suggestion -> v3
    await page.getByTestId('resume-mode-ollama-tab').click();
    await page.getByTestId('chat-section-select').selectOption('summary');
    await page
      .getByTestId('chat-instruction-input')
      .fill('Align my summary with this engineering role.');
    await page.getByTestId('ask-ollama-btn').click();

    const adjustBtn = page.getByTestId('adjust-suggestion-btn').first();
    await expect(adjustBtn).toBeVisible();
    await adjustBtn.click();
    // Adjusting in editor loads draft without creating a new saved version
    await page.getByTestId('resume-mode-editor-tab').click();
    await expect(page.getByTestId('unsaved-draft-badge')).toBeVisible();
    await expect(page.getByTestId('resume-version-badge')).toHaveText('v2');

    await page.getByTestId('resume-mode-ollama-tab').click();
    await page.getByTestId('apply-suggestion-btn').first().click();
    await expect(page.getByTestId('resume-version-badge')).toHaveText('v3');

    // 5. Export PDF, DOCX, TXT downloads
    const [pdfDownload] = await Promise.all([
      page.waitForEvent('download', (d) => d.suggestedFilename().endsWith('.pdf')),
      page.getByTestId('export-pdf-btn').click(),
    ]);
    const pdfPath = await pdfDownload.path();
    expect(pdfPath).toBeTruthy();
    const pdfBytes = fs.readFileSync(pdfPath!);
    expect(pdfBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    const [docxDownload] = await Promise.all([
      page.waitForEvent('download', (d) => d.suggestedFilename().endsWith('.docx')),
      page.getByTestId('export-docx-btn').click(),
    ]);
    const docxPath = await docxDownload.path();
    const docxZip = new AdmZip(fs.readFileSync(docxPath!));
    const docXml = docxZip.getEntry('word/document.xml')?.getData().toString('utf8') ?? '';
    expect(docXml).toContain('Alex Jordan');

    const [txtDownload] = await Promise.all([
      page.waitForEvent('download', (d) => d.suggestedFilename().endsWith('.txt')),
      page.getByTestId('export-txt-btn').click(),
    ]);
    const txtPath = await txtDownload.path();
    const txtText = fs.readFileSync(txtPath!, 'utf8');
    expect(txtText).toContain('SUMMARY');
    expect(txtText).toContain('SKILLS');

    // 6. Offline Ollama Fallback Banner & Profile/Settings Save
    await page.getByTestId('tab-profile').click();
    await page.getByTestId('profile-fullname').fill('Alex Jordan Updated');
    await page.getByTestId('save-profile-btn').click();
    await expect(page.getByText('Profile saved.')).toBeVisible();

    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-ollama-url').fill('http://127.0.0.1:1');
    await page.getByTestId('save-config-btn').click();
    await expect(page.getByTestId('ollama-status-badge')).toContainText(/Offline/i);

    await page.getByTestId('tab-jobs').click();
    await page.getByTestId('resume-mode-ollama-tab').click();
    await page
      .getByTestId('chat-instruction-input')
      .fill('Suggest keywords while Ollama is offline.');
    await page.getByTestId('ask-ollama-btn').click();
    await expect(page.getByTestId('ollama-fallback-banner')).toBeVisible();

    // 7. Application Tracker status, notes stability across refresh, & linked tailored resume version verification
    await page.getByTestId('tab-tracker').click();
    const statusSelect = page.getByTestId(`tracker-status-select-${manualJobId}`);
    await expect(statusSelect).toBeVisible();
    await statusSelect.selectOption('Interviewing');
    await expect(page.getByTestId(`tracker-status-badge-${manualJobId}`)).toHaveText(
      'Interviewing',
    );
    await expect(page.getByTestId(`tracker-resume-version-${manualJobId}`)).toContainText('v3');

    // Verify editing notes keeps focus/content and saves cleanly
    const notesArea = page.getByTestId(`tracker-notes-${manualJobId}`);
    await notesArea.click();
    await notesArea.fill('Drafting recruiter follow-up note');
    await expect(notesArea).toBeFocused();
    await expect(notesArea).toHaveValue('Drafting recruiter follow-up note');
    await page.getByTestId(`tracker-save-notes-${manualJobId}`).click();

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByTestId('tab-tracker').click();
    await expect(page.getByTestId(`tracker-status-select-${manualJobId}`)).toHaveValue(
      'Interviewing',
    );
    await expect(page.getByTestId(`tracker-notes-${manualJobId}`)).toHaveValue(
      'Drafting recruiter follow-up note',
    );

    await page.getByTestId('tab-profile').click();
    await expect(page.getByTestId('profile-fullname')).toHaveValue('Alex Jordan Updated');

    expect(pageErrors).toEqual([]);
  });
});
