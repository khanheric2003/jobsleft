import type {
  AutomationExecutionResult,
  ExtensionContextPayload,
  ExtensionMessage,
  FilledSummary,
  ResumeFilePayload,
  RunAutomationPayload,
} from '../types.js';
import type { SubmissionMode } from '../../shared/types.js';
import { detectAtsType, scanAtsPage } from './ats-detectors.js';
import { fillCurrentStep, getDomStepSignature, waitForStepTransition } from './form-filler.js';
import { detectLoginForm, handleLoginGate } from './login-handler.js';
import { injectReviewBanner, removeReviewBanner } from './review-banner.js';

declare global {
  interface Window {
    __jobsrightContentLoaded?: boolean;
  }
}

interface ActivePageSession {
  jobId: string;
  mode: SubmissionMode;
  context: ExtensionContextPayload;
  resumeFile: ResumeFilePayload | null;
  filledSummary: FilledSummary;
  awaitingReview: boolean;
}

if (!window.__jobsrightContentLoaded) {
  window.__jobsrightContentLoaded = true;

  let activeSession: ActivePageSession | null = null;
  let isSubmitting = false;

  async function executeFinalSubmit(session: ActivePageSession): Promise<AutomationExecutionResult> {
    if (isSubmitting) {
      return {
        ok: false,
        outcome: 'error',
        atsDetected: session.filledSummary.atsDetected,
        filledSummary: session.filledSummary,
        message: 'Submission already in progress',
        error: 'Submission already in progress',
      };
    }

    isSubmitting = true;
    try {
      const scan = scanAtsPage();
      const atsDetected = session.filledSummary.atsDetected || scan.atsDetected;

      if (!scan.submitButton && !scan.form) {
        return {
          ok: false,
          outcome: 'error',
          atsDetected,
          filledSummary: session.filledSummary,
          message: 'No final submit button or form found on page',
          error: 'No final submit button or form found on page',
        };
      }

      if (scan.form && !scan.form.reportValidity()) {
        return {
          ok: false,
          outcome: 'error',
          atsDetected,
          filledSummary: session.filledSummary,
          message: 'Form failed required field validation; submission aborted.',
          error: 'Form failed required field validation',
        };
      }

      // Report outcome BEFORE clicking submit in case form submission causes immediate navigation
      const outcomeRes = (await chrome.runtime.sendMessage({
        type: 'REPORT_OUTCOME',
        jobId: session.jobId,
        status: 'Applied',
        tailoredResumeId: session.context.tailoredResume.id,
        tailoredResumeVersion: session.context.tailoredResume.version,
        submissionMode: session.mode,
        atsDetected,
        note: `Submitted via extension (${session.mode} mode, ATS: ${atsDetected}, fields: ${session.filledSummary.filledFields.length})`,
      } satisfies ExtensionMessage)) as { ok: boolean; error?: string };

      if (!outcomeRes?.ok) {
        return {
          ok: false,
          outcome: 'error',
          atsDetected,
          filledSummary: session.filledSummary,
          message: outcomeRes?.error ?? 'Failed to record submission outcome',
          error: outcomeRes?.error ?? 'Failed to record submission outcome',
        };
      }

      session.awaitingReview = false;
      removeReviewBanner();

      if (scan.submitButton) {
        scan.submitButton.click();
      } else if (scan.form) {
        scan.form.requestSubmit();
      }

      return {
        ok: true,
        outcome: 'submitted',
        atsDetected,
        filledSummary: session.filledSummary,
        message: `Application submitted (${atsDetected}) with resume v${session.context.tailoredResume.version}`,
      };
    } finally {
      isSubmitting = false;
    }
  }

  async function handleJobrightBridge(): Promise<AutomationExecutionResult | null> {
    if (!window.location.hostname.toLowerCase().includes('jobright.ai')) {
      return null;
    }

    const findByText = (pattern: RegExp): HTMLElement | null => {
      const candidates = Array.from(
        document.querySelectorAll<HTMLElement>('button, a, [role="button"], span, div'),
      );
      for (const el of candidates) {
        if (el.offsetParent === null) continue;
        const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (text.length > 0 && text.length <= 45 && pattern.test(text)) {
          return el;
        }
      }
      return null;
    };

    // 1. If "Apply Without Customizing" modal is already open, click it immediately
    let skipBtn = findByText(/apply\s+without\s+customizing/i);
    if (!skipBtn) {
      // 2. Otherwise click "APPLY WITH AUTOFILL" or "APPLY NOW" to open the modal
      const applyBtn = findByText(/^apply\s+with\s+autofill$|^apply\s+now$/i);
      if (applyBtn) {
        applyBtn.click();
        const deadline = Date.now() + 2500;
        while (Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 150));
          skipBtn = findByText(/apply\s+without\s+customizing/i);
          if (skipBtn) break;
        }
      }
    }

    if (skipBtn) {
      skipBtn.click();
      return {
        ok: true,
        outcome: 'redirecting',
        atsDetected: 'generic',
        message: 'Clicked "Apply Without Customizing" on Jobright to open the company application page.',
      };
    }

    return null;
  }

  async function runAutomation(payload: RunAutomationPayload): Promise<AutomationExecutionResult> {
    const { jobId, mode, context, resumeFile, pendingEntry } = payload;

    const jobrightResult = await handleJobrightBridge();
    if (jobrightResult) {
      return jobrightResult;
    }

    // Login handler ONLY runs when triggered by active START_SCAN_AND_FILL flow
    const loginResult = await handleLoginGate(pendingEntry);
    if (loginResult.handled) {
      if (loginResult.error) {
        return {
          ok: false,
          outcome: 'error',
          message: loginResult.error,
          error: loginResult.error,
        };
      }
      if (loginResult.submitted) {
        // Brief pause in case SPA login updates DOM in-place without full reload
        const startHref = window.location.href;
        await new Promise((r) => setTimeout(r, 300));
        if (window.location.href !== startHref || detectLoginForm() !== null) {
          return {
            ok: true,
            outcome: 'authenticating',
            message: 'Submitted login credentials; awaiting redirect...',
          };
        }
      }
    }

    const initialAts = detectAtsType();
    const summary: FilledSummary = {
      atsDetected: initialAts,
      filledFields: [],
      knockoutQuestions: [],
      resumeAttached: false,
      stepCount: pendingEntry.stepCount ?? 0,
    };

    const MAX_STEPS = 8;
    let foundAnyControls = false;

    for (let stepIdx = 0; stepIdx < MAX_STEPS; stepIdx += 1) {
      const scan = scanAtsPage();
      summary.atsDetected = scan.atsDetected;

      if (!scan.hasAnyControls) {
        break;
      }
      foundAnyControls = true;

      await fillCurrentStep(scan, context, resumeFile, summary);
      summary.stepCount += 1;

      if (scan.nextButton) {
        const sig = getDomStepSignature(scan);
        const prevBtn = scan.nextButton;

        await chrome.runtime
          .sendMessage({
            type: 'UPDATE_PENDING_STEP',
            stepCount: summary.stepCount,
            lastUrl: window.location.href,
          } satisfies ExtensionMessage)
          .catch(() => undefined);

        scan.nextButton.click();

        const transitioned = await waitForStepTransition(sig, prevBtn, 3000);
        if (transitioned) {
          continue;
        }

        // If no in-place transition happened and there is no submit button yet, assume redirect pending
        const postClickScan = scanAtsPage();
        if (!postClickScan.submitButton && postClickScan.nextButton === prevBtn) {
          return {
            ok: true,
            outcome: 'redirecting',
            atsDetected: summary.atsDetected,
            filledSummary: summary,
            message: 'Advancing to next application step...',
          };
        }
      }

      break;
    }

    if (!foundAnyControls) {
      return {
        ok: false,
        outcome: 'no_form',
        atsDetected: summary.atsDetected,
        filledSummary: summary,
        message: 'No application form fields found on this page',
        error: 'No application form fields found on this page',
      };
    }

    const session: ActivePageSession = {
      jobId,
      mode,
      context,
      resumeFile,
      filledSummary: summary,
      awaitingReview: mode === 'review',
    };
    activeSession = session;

    if (mode === 'auto') {
      return executeFinalSubmit(session);
    }

    // Review-before-submit mode: persist review state and inject banner WITHOUT clicking final submit
    await chrome.runtime.sendMessage({
      type: 'UPDATE_REVIEW_STATE',
      awaitingReview: true,
      reviewState: {
        awaitingReview: true,
        jobId,
        jobTitle: context.job.title,
        company: context.job.company,
        tailoredResumeId: context.tailoredResume.id,
        tailoredResumeVersion: context.tailoredResume.version,
        mode,
        atsDetected: summary.atsDetected,
        filledSummary: summary,
      },
    } satisfies ExtensionMessage);

    injectReviewBanner(context, summary, async () => {
      if (activeSession) {
        await executeFinalSubmit(activeSession);
      }
    });

    return {
      ok: true,
      outcome: 'awaiting_review',
      atsDetected: summary.atsDetected,
      filledSummary: summary,
      message: `Paused for review (${summary.atsDetected}): filled ${summary.filledFields.length} fields. Click Confirm & Submit to finish.`,
    };
  }

  chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
    if (message.type === 'PING_CONTENT') {
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'GET_CONTENT_STATUS') {
      sendResponse({
        atsDetected: activeSession?.filledSummary.atsDetected ?? detectAtsType(),
        hasLoginForm: detectLoginForm() !== null,
        awaitingReview: activeSession?.awaitingReview ?? false,
        filledSummary: activeSession?.filledSummary ?? null,
      });
      return false;
    }

    if (message.type === 'RUN_AUTOMATION') {
      void runAutomation(message.payload)
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            ok: false,
            outcome: 'error',
            message: err instanceof Error ? err.message : String(err),
            error: err instanceof Error ? err.message : String(err),
          } satisfies AutomationExecutionResult),
        );
      return true;
    }

    if (message.type === 'EXECUTE_SUBMIT') {
      if (!activeSession) {
        sendResponse({
          ok: false,
          outcome: 'error',
          message: 'No active filled form session on this page to submit',
          error: 'No active filled form session on this page to submit',
        } satisfies AutomationExecutionResult);
        return false;
      }

      void executeFinalSubmit(activeSession)
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            ok: false,
            outcome: 'error',
            message: err instanceof Error ? err.message : String(err),
            error: err instanceof Error ? err.message : String(err),
          } satisfies AutomationExecutionResult),
        );
      return true;
    }

    return false;
  });
}
