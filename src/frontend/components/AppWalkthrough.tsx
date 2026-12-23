import React, { useEffect, useRef, useState } from 'react';

export type WalkthroughTabId = 'jobs' | 'resume' | 'agent' | 'tracker' | 'profile' | 'settings';

const CopyableCommand: React.FC<{ command: string }> = ({ command }) => {
  const [copied, setCopied] = useState(false);

  function handleCopy() {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(command);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  return (
    <span
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        marginTop: 5,
        marginBottom: 3,
        padding: '6px 8px',
        borderRadius: 8,
        background: '#0f172a',
        color: '#e2e8f0',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        fontSize: 11.5,
      }}
    >
      <code style={{ overflowX: 'auto', whiteSpace: 'nowrap', flex: 1, userSelect: 'all' }}>
        {command}
      </code>
      <button
        type="button"
        onClick={handleCopy}
        style={{
          border: '1px solid rgba(255,255,255,0.2)',
          background: copied ? '#059669' : 'rgba(255,255,255,0.1)',
          color: '#ffffff',
          borderRadius: 6,
          padding: '2px 8px',
          fontSize: 11,
          fontWeight: 700,
          cursor: 'pointer',
          flexShrink: 0,
        }}
      >
        {copied ? 'Copied ✓' : 'Copy'}
      </button>
    </span>
  );
};

interface WalkthroughStep {
  id: string;
  tab: WalkthroughTabId;
  targetSelector: string;
  badge: string;
  title: string;
  description: React.ReactNode;
  tips: React.ReactNode[];
}

const WALKTHROUGH_STEPS: WalkthroughStep[] = [
  {
    id: 'workflow-cycle',
    tab: 'jobs',
    targetSelector: '.jr-brand',
    badge: 'Welcome to JobsLeft',
    title: 'How JobsLeft Works: The 5-Step Cycle',
    description: (
      <>
        JobsLeft is built around a fast, repeatable job-search loop so you spend less time on
        manual formatting and more time landing interviews:
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 6,
            marginTop: 10,
          }}
        >
          {['1. Scrape Jobs', '2. Analyze Fit', '3. Tailor Resume', '4. Autofill ATS', '5. Apply & Repeat'].map(
            (stage, idx, arr) => (
              <React.Fragment key={stage}>
                <span
                  style={{
                    background: 'var(--mint-soft)',
                    color: '#065f46',
                    border: '1px solid rgba(0, 204, 136, 0.35)',
                    borderRadius: 999,
                    padding: '3px 9px',
                    fontSize: 11.5,
                    fontWeight: 700,
                  }}
                >
                  {stage}
                </span>
                {idx < arr.length - 1 && (
                  <span style={{ color: '#94a3b8', fontWeight: 700, fontSize: 12 }}>→</span>
                )}
              </React.Fragment>
            ),
          )}
        </div>
      </>
    ),
    tips: [
      <>
        <strong>Scrape &amp; Collect:</strong> Pull live jobs in-app or 1-click import from
        LinkedIn, Indeed, Glassdoor, and company career pages via the browser extension.
      </>,
      <>
        <strong>Analyze &amp; Tailor:</strong> Match your resume against each job&apos;s
        requirements, see missing keywords, and tailor truthfully without hallucinations.
      </>,
      <>
        <strong>Autofill, Apply &amp; Repeat:</strong> Attach your tailored PDF, autofill the
        application form in Review-Before-Submit mode, log it in your tracker, and move to the next
        role!
      </>,
    ],
  },
  {
    id: 'jobs',
    tab: 'jobs',
    targetSelector: '[data-testid="tab-jobs"]',
    badge: 'Jobs Feed',
    title: 'Discover & Rank Live Jobs',
    description:
      'Search real openings from Greenhouse, Lever, Ashby, Remotive & Arbeitnow, or paste any external job URL from LinkedIn, Indeed, or company career pages.',
    tips: [
      'Your preferred role is pre-filled in the live search bar — click Find Live Jobs to pull matches.',
      'Click any job card to see your Match Score breakdown, missing keywords, and AI tailoring tools.',
    ],
  },
  {
    id: 'resume',
    tab: 'resume',
    targetSelector: '[data-testid="tab-resume"]',
    badge: 'Resume Library',
    title: 'Manage & Edit Your Base Resumes',
    description:
      'Upload PDF, DOCX, TXT, or Markdown resumes. Uploads run in the background (Parsing → Analyzing → Ready) so you never have to wait.',
    tips: [
      'Click any Ready resume to open the visual editor, polish bullets, or run an AI Resume Audit.',
      'Mark your best general resume as ★ PRIMARY — it drives job match scores and autofill.',
    ],
  },
  {
    id: 'agent',
    tab: 'agent',
    targetSelector: '[data-testid="tab-agent"]',
    badge: 'AI Agent · Experimental',
    title: 'Batch-Tailor Resumes & Cover Letters (Experimental)',
    description:
      'Preview feature — currently experimental and still under active development. Queue matched jobs here to experiment with batch-tailoring resumes and cover letters.',
    tips: [
      'Experimental: some workflows are still being built and refined — double-check all generated output.',
      'For the most reliable experience today, open any job in Jobs and tailor or export directly.',
    ],
  },
  {
    id: 'tracker',
    tab: 'tracker',
    targetSelector: '[data-testid="tab-tracker"]',
    badge: 'Applications',
    title: 'Track Every Application',
    description:
      'Keep all your saved, applied, interviewing, and offer-stage roles organized in one board with direct links back to each job and tailored resume.',
    tips: [
      'Clearing recommended jobs never deletes roles you have already marked as Applied.',
      'Update statuses and notes anytime as you move through interviews.',
    ],
  },
  {
    id: 'profile',
    tab: 'profile',
    targetSelector: '[data-testid="tab-profile"]',
    badge: 'Profile & Autofill',
    title: 'Industry-Tailored Autofill Profile',
    description:
      'Your contact info, education, work history, and Advanced Autofill answers live here and sync directly with the JobsLeft browser extension.',
    tips: [
      'Target Roles dynamically tailor your Advanced Autofill questions to your field (Finance, Tech, Business, etc.).',
      'Use the 1-click skill chips to preset years of experience for niche ATS questions.',
    ],
  },
  {
    id: 'settings',
    tab: 'settings',
    targetSelector: '[data-testid="tab-settings"]',
    badge: 'Settings & AI',
    title: 'Choose Your AI Engine & Extension',
    description:
      'Run AI tailoring using the shared Ollama model, connect your own local Ollama server, or plug in a Commercial LLM API (OpenAI, Gemini, Claude, Groq).',
    tips: [
      'Configure Truthfulness Strictness and connect the Chrome, Edge, or Firefox extension here.',
      'You can replay this guide anytime from the App Guide button in the sidebar.',
    ],
  },
  {
    id: 'extension-install',
    tab: 'settings',
    targetSelector: '[data-testid="open-status-page-btn"]',
    badge: 'Browser Extension',
    title: 'Download & Install the Browser Extension',
    description: (
      <>
        Install the JobsLeft extension for Chrome, Edge, or Firefox to import jobs and autofill
        applications in one click. First, check store approval status at{' '}
        <a
          href="https://jobsleft.khanh-bui.com/status"
          target="_blank"
          rel="noreferrer"
          style={{ color: '#059669', fontWeight: 700, textDecoration: 'underline' }}
        >
          jobsleft.khanh-bui.com/status
        </a>
        .
      </>
    ),
    tips: [
      <>
        <strong>If Approved:</strong> Click the store link on the Status page to install directly
        from Chrome Web Store, Edge Add-ons, or Firefox Add-ons.
      </>,
      <>
        <strong>If Pending Store Review:</strong> Download the package from{' '}
        <a
          href="https://github.com/khanheric2003/jobsleft"
          target="_blank"
          rel="noreferrer"
          style={{ color: '#052e22', fontWeight: 700, textDecoration: 'underline' }}
        >
          github.com/khanheric2003/jobsleft
        </a>{' '}
        under <code>dist/extensions/v0.1.1/public/</code> (choose <code>chrome</code>,{' '}
        <code>edge</code>, or <code>firefox</code>).
      </>,
      <>
        <strong>Chrome / Edge manual load:</strong> Open <code>chrome://extensions</code> (or{' '}
        <code>edge://extensions</code>) → turn on <strong>Developer mode</strong> → click{' '}
        <strong>Load unpacked</strong> → select the downloaded folder.
      </>,
      <>
        <strong>Firefox manual load:</strong> Open <code>about:debugging#/runtime/this-firefox</code>{' '}
        → click <strong>Load Temporary Add-on…</strong> → select <code>manifest.json</code>.
      </>,
    ],
  },
  {
    id: 'extension-usage',
    tab: 'jobs',
    targetSelector: '[data-testid="extension-sync-badge"]',
    badge: 'Extension Guide',
    title: 'How to Use the JobsLeft Extension',
    description:
      'Once installed, the extension connects automatically to jobsleft.khanh-bui.com using your active web login so your jobs, resumes, and autofill profile stay in sync.',
    tips: [
      <>
        <strong>1. Import jobs:</strong> Visit any job posting on LinkedIn, Indeed, Glassdoor, or a
        company career page and click <strong>+ Add This Job in One Click</strong> (or{' '}
        <strong>Import All Jobs From This Page</strong>).
      </>,
      <>
        <strong>2. Tailor resume:</strong> Pick the job in the side panel or dashboard to generate a
        tailored resume &amp; cover letter.
      </>,
      <>
        <strong>3. Autofill applications:</strong> On an application form, pick{' '}
        <strong>Review Before Submit</strong> (recommended) and click <strong>Autofill</strong> to
        fill your Profile &amp; Advanced Autofill answers automatically.
      </>,
      <>
        <strong>Showing Disconnected?</strong> If you are using the web version, change the URL at
        the bottom of the extension panel from <code>http://127.0.0.1:4311</code> to{' '}
        <code>https://jobsleft.khanh-bui.com</code> and click <strong>Connect</strong>.
      </>,
    ],
  },
  {
    id: 'local-ollama-tip',
    tab: 'settings',
    targetSelector: '[data-testid="tab-settings"]',
    badge: 'Pro Tip · Faster AI',
    title: 'Run Your Own Ollama Model (Recommended)',
    description: (
      <>
        The shared host default model runs on CPU and is meant for lightweight testing and safer for
        our server lol (
        <a
          href="/server"
          target="_blank"
          rel="noreferrer"
          style={{ color: '#059669', fontWeight: 700, textDecoration: 'underline' }}
        >
          this is our current server
        </a>
        ). For much faster, higher-accuracy resume tailoring and audits, we recommend running Ollama
        on your own PC/Mac (or connecting a Commercial LLM API).
      </>
    ),
    tips: [
      <>
        <strong>1. Install Ollama:</strong> Download from{' '}
        <a
          href="https://ollama.com/download"
          target="_blank"
          rel="noreferrer"
          style={{ color: '#059669', fontWeight: 700, textDecoration: 'underline' }}
        >
          ollama.com/download
        </a>{' '}
        (Windows/macOS) or run on Linux:
        <CopyableCommand command="curl -fsSL https://ollama.com/install.sh | sh" />
      </>,
      <>
        <strong>2. Download a recommended model:</strong> Best accuracy (16GB+ RAM/GPU):
        <CopyableCommand command="ollama pull qwen2.5:14b-instruct" />
        Great balance for laptops (8–16GB RAM):
        <CopyableCommand command="ollama pull qwen2.5:7b-instruct" />
        <CopyableCommand command="ollama pull llama3.1:8b" />
      </>,
      <>
        <strong>3. Connect in Settings:</strong> Run the tunnel command below, paste the generated
        URL into <strong>Settings → Ollama Base URL</strong>, and click <strong>Scan Models</strong>{' '}
        (or switch to <strong>Commercial LLM API</strong> for OpenAI, Gemini, Claude, or Groq):
        <CopyableCommand command="cloudflared tunnel --url http://127.0.0.1:11434 --http-host-header=localhost:11434" />
      </>,
      <>
        <strong>Need a refresher?</strong> Click <strong>? App Guide</strong> in the sidebar anytime
        to replay this walkthrough.
      </>,
    ],
  },
];

interface TargetRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface AppWalkthroughProps {
  onNavigateTab: (tab: WalkthroughTabId) => void;
  onFinish: () => Promise<void> | void;
}

export const AppWalkthrough: React.FC<AppWalkthroughProps> = ({ onNavigateTab, onFinish }) => {
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<TargetRect | null>(null);
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280,
  );
  const [viewportHeight, setViewportHeight] = useState(() =>
    typeof window !== 'undefined' ? window.innerHeight : 800,
  );

  const step = WALKTHROUGH_STEPS[stepIndex];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === WALKTHROUGH_STEPS.length - 1;
  const onNavigateTabRef = useRef(onNavigateTab);
  onNavigateTabRef.current = onNavigateTab;

  // Switch the dashboard tab to match the current walkthrough step
  useEffect(() => {
    onNavigateTabRef.current(step.tab);
  }, [step.tab]);

  // Track the bounding rect of the highlighted sidebar item
  useEffect(() => {
    function measure() {
      setViewportWidth(window.innerWidth);
      setViewportHeight(window.innerHeight);
      const el = document.querySelector(step.targetSelector);
      if (el) {
        const rect = el.getBoundingClientRect();
        setTargetRect({
          top: rect.top,
          left: rect.left,
          width: rect.width,
          height: rect.height,
        });
      } else {
        setTargetRect(null);
      }
    }

    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [step.targetSelector]);

  // Allow Escape key to skip/close cleanly
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void onFinish();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onFinish]);

  const isNarrow = viewportWidth < 760 || !targetRect;
  const cardWidth = Math.min(480, viewportWidth - 32);
  const cardLeft = isNarrow
    ? Math.max(16, (viewportWidth - cardWidth) / 2)
    : Math.min(targetRect.left + targetRect.width + 20, viewportWidth - cardWidth - 16);
  const estimatedMaxHeight = Math.min(540, viewportHeight - 40);
  const cardTop = isNarrow
    ? Math.max(20, Math.floor((viewportHeight - estimatedMaxHeight) / 2))
    : Math.max(20, Math.min(targetRect.top - 16, viewportHeight - estimatedMaxHeight - 20));
  const cardMaxHeight = Math.max(280, viewportHeight - cardTop - 20);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`JobsLeft App Walkthrough — ${step.title}`}
      data-testid="app-walkthrough-modal"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1100,
        pointerEvents: 'auto',
      }}
    >
      {/* Dimmed Backdrop (using spotlight box-shadow cutout when targetRect is available) */}
      {targetRect && !isNarrow ? (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            top: targetRect.top - 4,
            left: targetRect.left - 4,
            width: targetRect.width + 8,
            height: targetRect.height + 8,
            borderRadius: 12,
            border: '2px solid var(--mint)',
            boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.52), 0 0 0 6px rgba(0, 229, 153, 0.22)',
            transition: 'all 0.22s ease',
            pointerEvents: 'none',
          }}
        />
      ) : (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.52)',
            backdropFilter: 'blur(2px)',
          }}
        />
      )}

      {/* Floating Walkthrough Instruction Card */}
      <div
        style={{
          position: 'fixed',
          top: cardTop,
          left: cardLeft,
          width: cardWidth,
          maxHeight: cardMaxHeight,
          overflow: 'hidden',
          background: '#ffffff',
          borderRadius: 18,
          border: '1px solid #e5e7eb',
          boxShadow: '0 24px 60px rgba(15, 23, 42, 0.24)',
          padding: '20px 22px',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          transition: 'top 0.22s ease, left 0.22s ease',
        }}
      >
        {/* Header: Step pill + Skip (pinned) */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span
              style={{
                background: 'var(--mint-soft)',
                color: 'var(--mint-dark)',
                fontSize: 11.5,
                fontWeight: 800,
                padding: '4px 10px',
                borderRadius: 999,
              }}
            >
              Step {stepIndex + 1} of {WALKTHROUGH_STEPS.length}
            </span>
            <span style={{ fontSize: 12, fontWeight: 700, color: '#64748b' }}>{step.badge}</span>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void onFinish()}
            data-testid="walkthrough-skip-btn"
            style={{ borderRadius: 999 }}
          >
            Skip tutorial
          </button>
        </div>

        {/* Scrollable Middle Body so Back / Next buttons are NEVER covered */}
        <div
          style={{
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            paddingRight: 2,
          }}
        >
          {/* Title & Description */}
          <div>
            <h3 style={{ margin: '0 0 6px', fontSize: 18.5, fontWeight: 800, color: '#0f172a' }}>
              {step.title}
            </h3>
            <p className="muted-sm" style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5 }}>
              {step.description}
            </p>
          </div>

          {/* Helpful tips box */}
          <ul
            style={{
              margin: 0,
              padding: '10px 14px 10px 26px',
              background: 'var(--mint-soft)',
              border: '1px solid rgba(0, 204, 136, 0.3)',
              borderRadius: 12,
              color: 'var(--mint-dark)',
              fontSize: 12.5,
              lineHeight: 1.48,
              display: 'flex',
              flexDirection: 'column',
              gap: 5,
            }}
          >
            {step.tips.map((tip, idx) => (
              <li key={`${step.id}-tip-${idx}`}>{tip}</li>
            ))}
          </ul>
        </div>

        {/* Progress dots (pinned) */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, flexShrink: 0 }}>
          {WALKTHROUGH_STEPS.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              aria-label={`Go to step ${idx + 1}: ${s.badge}`}
              onClick={() => setStepIndex(idx)}
              style={{
                width: idx === stepIndex ? 22 : 8,
                height: 8,
                borderRadius: 999,
                border: 'none',
                padding: 0,
                cursor: 'pointer',
                background: idx === stepIndex ? 'var(--mint-hover)' : '#cbd5e1',
                transition: 'all 0.18s ease',
              }}
            />
          ))}
        </div>

        {/* Navigation Footer */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={isFirst}
            onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
            data-testid="walkthrough-back-btn"
          >
            ← Back
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {!isLast ? (
              <button
                type="button"
                className="btn btn-mint btn-sm"
                onClick={() => setStepIndex((i) => Math.min(WALKTHROUGH_STEPS.length - 1, i + 1))}
                data-testid="walkthrough-next-btn"
              >
                Next →
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-mint btn-sm"
                onClick={() => void onFinish()}
                data-testid="walkthrough-finish-btn"
              >
                Finish Tour ✓
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
