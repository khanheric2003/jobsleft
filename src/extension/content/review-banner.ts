import type { ExtensionContextPayload, FilledSummary } from '../types.js';

const BANNER_ID = 'jobsright-review-banner';
const STYLE_ID = 'jobsright-review-style';

function ensureReviewStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    [data-jobsright-filled="true"] {
      outline: 2px solid #2563eb !important;
      outline-offset: 1px !important;
      background-color: rgba(239, 246, 255, 0.75) !important;
    }
    [data-jobsright-knockout="true"] {
      outline: 2px solid #d97706 !important;
      outline-offset: 2px !important;
      background-color: rgba(254, 243, 199, 0.85) !important;
    }
    #${BANNER_ID} {
      position: fixed;
      bottom: 16px;
      right: 16px;
      z-index: 2147483647;
      max-width: 420px;
      width: calc(100% - 32px);
      background: #0f172a;
      color: #f8fafc;
      border: 1px solid #334155;
      border-radius: 10px;
      box-shadow: 0 12px 32px rgba(15, 23, 42, 0.35);
      padding: 14px 16px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 13px;
      line-height: 1.45;
    }
    #${BANNER_ID} .jr-banner-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 8px;
    }
    #${BANNER_ID} .jr-banner-title {
      font-weight: 700;
      font-size: 14px;
      color: #93c5fd;
    }
    #${BANNER_ID} .jr-banner-badge {
      background: #f59e0b;
      color: #0f172a;
      font-weight: 700;
      font-size: 11px;
      padding: 2px 8px;
      border-radius: 999px;
      text-transform: uppercase;
    }
    #${BANNER_ID} .jr-banner-meta {
      color: #cbd5e1;
      margin-bottom: 8px;
    }
    #${BANNER_ID} .jr-banner-knockouts {
      background: #1e293b;
      border-radius: 6px;
      padding: 8px 10px;
      margin-bottom: 10px;
      max-height: 120px;
      overflow-y: auto;
    }
    #${BANNER_ID} .jr-banner-actions {
      display: flex;
      gap: 8px;
      justify-content: flex-end;
    }
    #${BANNER_ID} button {
      cursor: pointer;
      border-radius: 6px;
      padding: 7px 14px;
      font-size: 13px;
      font-weight: 600;
      border: none;
    }
    #${BANNER_ID} .jr-confirm-btn {
      background: #22c55e;
      color: #052e16;
    }
    #${BANNER_ID} .jr-confirm-btn:hover {
      background: #4ade80;
    }
    #${BANNER_ID} .jr-dismiss-btn {
      background: #334155;
      color: #e2e8f0;
    }
  `;
  (document.head ?? document.documentElement).appendChild(style);
}

export function removeReviewBanner(): void {
  document.getElementById(BANNER_ID)?.remove();
}

export function injectReviewBanner(
  context: ExtensionContextPayload,
  summary: FilledSummary,
  onConfirm: () => Promise<void>,
): void {
  ensureReviewStyles();
  removeReviewBanner();

  const banner = document.createElement('div');
  banner.id = BANNER_ID;
  banner.setAttribute('data-testid', 'jobsright-review-banner');

  const header = document.createElement('div');
  header.className = 'jr-banner-header';

  const title = document.createElement('span');
  title.className = 'jr-banner-title';
  title.textContent = 'JobsLeft Review Mode';

  const badge = document.createElement('span');
  badge.className = 'jr-banner-badge';
  badge.textContent = `Paused • ${String(summary.atsDetected).toUpperCase()}`;

  header.append(title, badge);

  const meta = document.createElement('div');
  meta.className = 'jr-banner-meta';
  const resumeNote = summary.resumeAttached
    ? `Resume attached: ${summary.resumeFilename ?? 'tailored resume'}`
    : 'No file upload detected';
  meta.textContent = `${context.job.title} @ ${context.job.company} — Filled ${summary.filledFields.length} fields. ${resumeNote}.`;

  banner.append(header, meta);

  if (summary.knockoutQuestions.length > 0) {
    const koBox = document.createElement('div');
    koBox.className = 'jr-banner-knockouts';
    const koTitle = document.createElement('div');
    koTitle.style.fontWeight = '600';
    koTitle.style.marginBottom = '4px';
    koTitle.style.color = '#fcd34d';
    koTitle.textContent = `Knockout Questions (${summary.knockoutQuestions.length}):`;
    koBox.appendChild(koTitle);

    for (const kq of summary.knockoutQuestions) {
      const row = document.createElement('div');
      row.textContent = `• ${kq.question}: ${kq.answer}`;
      koBox.appendChild(row);
    }
    banner.appendChild(koBox);
  }

  const actions = document.createElement('div');
  actions.className = 'jr-banner-actions';

  const dismissBtn = document.createElement('button');
  dismissBtn.type = 'button';
  dismissBtn.className = 'jr-dismiss-btn';
  dismissBtn.textContent = 'Hide Banner';
  dismissBtn.addEventListener('click', () => {
    removeReviewBanner();
  });

  const confirmBtn = document.createElement('button');
  confirmBtn.type = 'button';
  confirmBtn.className = 'jr-confirm-btn';
  confirmBtn.setAttribute('data-testid', 'banner-confirm-submit');
  confirmBtn.textContent = 'Confirm & Submit';
  confirmBtn.addEventListener('click', () => {
    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Submitting...';
    void onConfirm().finally(() => {
      if (banner.isConnected) {
        confirmBtn.disabled = false;
        confirmBtn.textContent = 'Confirm & Submit';
      }
    });
  });

  actions.append(dismissBtn, confirmBtn);
  banner.appendChild(actions);

  (document.body ?? document.documentElement).appendChild(banner);
}
