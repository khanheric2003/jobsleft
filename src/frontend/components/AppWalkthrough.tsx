import React, { useEffect, useRef, useState } from 'react';

export type WalkthroughTabId = 'jobs' | 'resume' | 'agent' | 'tracker' | 'profile' | 'settings';

interface WalkthroughStep {
  id: WalkthroughTabId;
  tab: WalkthroughTabId;
  targetSelector: string;
  badge: string;
  title: string;
  description: string;
  tips: string[];
}

const WALKTHROUGH_STEPS: WalkthroughStep[] = [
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
  const cardWidth = Math.min(440, viewportWidth - 32);
  const cardLeft = isNarrow
    ? Math.max(16, (viewportWidth - cardWidth) / 2)
    : Math.min(targetRect.left + targetRect.width + 20, viewportWidth - cardWidth - 16);
  const cardTop = isNarrow
    ? Math.max(24, (viewportHeight - 360) / 2)
    : Math.max(20, Math.min(targetRect.top - 16, viewportHeight - 380));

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
          background: '#ffffff',
          borderRadius: 18,
          border: '1px solid #e5e7eb',
          boxShadow: '0 24px 60px rgba(15, 23, 42, 0.24)',
          padding: '22px 24px',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          transition: 'top 0.22s ease, left 0.22s ease',
        }}
      >
        {/* Header: Step pill + Skip */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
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

        {/* Title & Description */}
        <div>
          <h3 style={{ margin: '0 0 6px', fontSize: 19, fontWeight: 800, color: '#0f172a' }}>
            {step.title}
          </h3>
          <p className="muted-sm" style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55 }}>
            {step.description}
          </p>
        </div>

        {/* Helpful tips box */}
        <ul
          style={{
            margin: 0,
            padding: '10px 14px 10px 28px',
            background: 'var(--mint-soft)',
            border: '1px solid rgba(0, 204, 136, 0.3)',
            borderRadius: 12,
            color: 'var(--mint-dark)',
            fontSize: 12.5,
            lineHeight: 1.5,
            display: 'flex',
            flexDirection: 'column',
            gap: 5,
          }}
        >
          {step.tips.map((tip) => (
            <li key={tip}>{tip}</li>
          ))}
        </ul>

        {/* Progress dots */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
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
