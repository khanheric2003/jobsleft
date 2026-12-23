import React, { useEffect, useState } from 'react';
import type { AuthUser } from '../../shared/types.js';
import { apiClient } from '../api/client.js';

interface AuthViewProps {
  hasUsers: boolean;
  onAuthenticated: (user: AuthUser) => Promise<void> | void;
  onCancel?: () => void;
}

function getInitialMode(hasUsers: boolean): 'login' | 'register' {
  const path = window.location.pathname.toLowerCase();
  if (path === '/signup' || path === '/register' || path === '/join') return 'register';
  if (path === '/login' || path === '/signin') return 'login';
  return hasUsers ? 'login' : 'register';
}

export const AuthView: React.FC<AuthViewProps> = ({
  hasUsers,
  onAuthenticated,
  onCancel,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>(() => getInitialMode(hasUsers));
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onPop = () => setMode(getInitialMode(hasUsers));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [hasUsers]);

  function switchMode(next: 'login' | 'register') {
    setMode(next);
    setError(null);
    const targetPath = next === 'login' ? '/login' : '/signup';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'register') {
        const res = await apiClient.register({
          email: email.trim(),
          password,
          displayName: displayName.trim() || undefined,
        });
        window.history.replaceState({}, '', '/');
        await onAuthenticated(res.user);
      } else {
        const res = await apiClient.login({
          email: email.trim(),
          password,
        });
        window.history.replaceState({}, '', '/');
        await onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      data-testid="auth-view"
      style={{
        minHeight: '100vh',
        background: '#ffffff',
        color: '#111827',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Top Navbar */}
      <header
        style={{
          width: '100%',
          maxWidth: 1220,
          margin: '0 auto',
          padding: '16px 32px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
        }}
      >
        <div
          style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}
          onClick={() => switchMode('login')}
        >
          <img
            src="/jobsleft-logo.png"
            alt="JobsLeft"
            style={{ width: 34, height: 34, borderRadius: 9, objectFit: 'cover' }}
          />
          <span
            style={{
              fontSize: 22,
              fontWeight: 800,
              letterSpacing: '-0.03em',
              color: '#0f172a',
            }}
          >
            JobsLeft
          </span>
        </div>

        <div className="auth-nav-actions" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <a
            href="#features"
            className="auth-nav-link"
            style={{
              textDecoration: 'none',
              color: '#4b5563',
              fontWeight: 600,
              fontSize: 13.5,
              padding: '8px 12px',
            }}
          >
            Features
          </a>
          <a
            href="#how-to-use"
            className="auth-nav-link"
            style={{
              textDecoration: 'none',
              color: '#4b5563',
              fontWeight: 600,
              fontSize: 13.5,
              padding: '8px 12px',
            }}
          >
            How to Use
          </a>
          <a
            href="#extension-setup"
            className="auth-nav-link"
            style={{
              textDecoration: 'none',
              color: '#4b5563',
              fontWeight: 600,
              fontSize: 13.5,
              padding: '8px 12px',
            }}
          >
            Extension
          </a>
          <span className="auth-nav-divider" style={{ width: 1, height: 22, background: '#e5e7eb' }} aria-hidden="true" />
          {onCancel && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onCancel}
              style={{ borderRadius: 999 }}
            >
              Back to Workspace
            </button>
          )}
          <button
            type="button"
            onClick={() => switchMode('login')}
            data-testid="auth-nav-signin"
            style={{
              border: '1.5px solid #052e22',
              background: mode === 'login' ? '#e6fbf3' : '#ffffff',
              color: '#052e22',
              fontWeight: 700,
              fontSize: 14,
              padding: '9px 22px',
              borderRadius: 999,
              cursor: 'pointer',
            }}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => switchMode('register')}
            data-testid="auth-nav-join"
            style={{
              border: 'none',
              background: '#00e599',
              color: '#052e22',
              fontWeight: 700,
              fontSize: 14,
              padding: '10px 22px',
              borderRadius: 999,
              cursor: 'pointer',
            }}
          >
            Join now
          </button>
        </div>
      </header>

      {/* Split Hero Section: Left = Headline + Form (~420px), Right = Large Editorial Illustration */}
      <main
        className="auth-hero-grid"
        style={{
          width: '100%',
          maxWidth: 1220,
          minHeight: 620,
          margin: '0 auto',
          padding: '48px 32px 48px',
          display: 'grid',
          gridTemplateColumns: 'minmax(340px, 430px) minmax(0, 1fr)',
          gap: 40,
          alignItems: 'center',
        }}
      >
        {/* Left: Headline + Auth Form (top-anchored & fixed height so headline + hero never jump) */}
        <div
          style={{
            maxWidth: 420,
            minHeight: 520,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'flex-start',
            paddingTop: 12,
          }}
        >
          <h1
            style={{
              fontSize: 'clamp(34px, 4vw, 50px)',
              fontWeight: 400,
              lineHeight: 1.15,
              letterSpacing: '-0.025em',
              color: '#1f2937',
              margin: '0 0 24px',
            }}
          >
            Welcome to your
            <br />
            job search copilot
          </h1>

          {/* Smooth sliding segmented toggle */}
          <div
            role="tablist"
            style={{
              position: 'relative',
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              background: '#f1f5f9',
              padding: 4,
              borderRadius: 999,
              marginBottom: 20,
              maxWidth: 280,
            }}
          >
            <div
              aria-hidden="true"
              style={{
                position: 'absolute',
                top: 4,
                left: 4,
                width: 'calc(50% - 4px)',
                height: 'calc(100% - 8px)',
                borderRadius: 999,
                background: '#ffffff',
                boxShadow: '0 1px 4px rgba(15, 23, 42, 0.1)',
                transform: mode === 'register' ? 'translateX(100%)' : 'translateX(0%)',
                transition: 'transform 0.24s cubic-bezier(0.4, 0, 0.2, 1)',
                pointerEvents: 'none',
              }}
            />
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              onClick={() => switchMode('login')}
              data-testid="auth-tab-login"
              style={{
                position: 'relative',
                zIndex: 1,
                border: 'none',
                borderRadius: 999,
                padding: '7px 16px',
                fontSize: 13,
                fontWeight: 700,
                cursor: 'pointer',
                background: 'transparent',
                color: mode === 'login' ? '#111827' : '#64748b',
                transition: 'color 0.2s ease',
              }}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              onClick={() => switchMode('register')}
              data-testid="auth-tab-register"
              style={{
                position: 'relative',
                zIndex: 1,
                border: 'none',
                borderRadius: 999,
                padding: '7px 16px',
                fontSize: 13,
                fontWeight: 700,
                cursor: 'pointer',
                background: 'transparent',
                color: mode === 'register' ? '#111827' : '#64748b',
                transition: 'color 0.2s ease',
              }}
            >
              Create account
            </button>
          </div>

          {!hasUsers && mode === 'register' && (
            <div
              style={{
                background: '#ecfdf5',
                border: '1px solid #a7f3d0',
                color: '#065f46',
                borderRadius: 12,
                padding: '10px 14px',
                fontSize: 12.5,
                marginBottom: 14,
              }}
            >
              <strong>First-time setup:</strong> The first account becomes the{' '}
              <strong>Owner</strong> and keeps your existing local profile, resumes, and jobs.
            </div>
          )}

          {error && (
            <div className="alert alert-error" role="alert" style={{ marginBottom: 14 }}>
              {error}
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div
              style={{
                overflow: 'hidden',
                maxHeight: mode === 'register' ? 92 : 0,
                opacity: mode === 'register' ? 1 : 0,
                marginBottom: mode === 'register' ? 0 : -12,
                transition: 'max-height 0.25s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.2s ease, margin-bottom 0.25s ease',
              }}
              aria-hidden={mode !== 'register'}
            >
              <label className="field">
                <span>Full Name</span>
                <input
                  type="text"
                  required={mode === 'register'}
                  tabIndex={mode === 'register' ? 0 : -1}
                  autoComplete="name"
                  placeholder="e.g. Alex Rivera"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  data-testid="auth-name-input"
                  style={{ padding: '11px 14px', borderRadius: 10 }}
                />
              </label>
            </div>

            <label className="field">
              <span>Username or Email</span>
              <input
                type="text"
                required
                autoComplete="username"
                placeholder="e.g. alex.rivera or you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                data-testid="auth-email-input"
                style={{ padding: '11px 14px', borderRadius: 10 }}
              />
            </label>

            <label className="field">
              <span>Password</span>
              <input
                type="password"
                required
                minLength={6}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                placeholder={mode === 'register' ? 'At least 6 characters' : 'Enter your password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                data-testid="auth-password-input"
                style={{ padding: '11px 14px', borderRadius: 10 }}
              />
            </label>

            <button
              type="submit"
              className="btn btn-mint"
              disabled={busy}
              data-testid="auth-submit-btn"
              style={{
                width: '100%',
                justifyContent: 'center',
                marginTop: 8,
                padding: '12px 18px',
                borderRadius: 999,
                fontSize: 15,
              }}
            >
              {busy
                ? mode === 'register'
                  ? 'Creating Account...'
                  : 'Signing In...'
                : mode === 'register'
                  ? 'Agree & Join JobsLeft'
                  : 'Sign in'}
            </button>
          </form>

          <p className="muted-sm" style={{ marginTop: 14, fontSize: 12.5 }}>
            {mode === 'login' ? (
              <>
                New to JobsLeft?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('register')}
                  style={{
                    border: 'none',
                    background: 'none',
                    color: '#047857',
                    fontWeight: 700,
                    cursor: 'pointer',
                    padding: 0,
                  }}
                >
                  Join now
                </button>
              </>
            ) : (
              <>
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  style={{
                    border: 'none',
                    background: 'none',
                    color: '#047857',
                    fontWeight: 700,
                    cursor: 'pointer',
                    padding: 0,
                  }}
                >
                  Sign in
                </button>
              </>
            )}
          </p>
        </div>

        {/* Right: Large Editorial Illustration */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
          }}
        >
          <img
            src="/jobsleft-hero.jpg"
            alt="Job seeker reviewing resumes and connecting with opportunities on JobsLeft"
            style={{
              width: '100%',
              maxWidth: 740,
              objectFit: 'contain',
              display: 'block',
            }}
          />
        </div>
      </main>

      {/* Slogan + Core Capabilities Pill Band (directly below Hero) */}
      <section
        style={{
          background: '#f3f4f6',
          borderTop: '1px solid #e5e7eb',
          padding: '48px 32px',
        }}
      >
        <div
          className="auth-slogan-grid"
          style={{
            maxWidth: 1220,
            margin: '0 auto',
            display: 'grid',
            gridTemplateColumns: 'minmax(300px, 440px) minmax(0, 1fr)',
            gap: 40,
            alignItems: 'center',
          }}
        >
          <div>
            <h2
              style={{
                fontSize: 'clamp(26px, 3vw, 34px)',
                fontWeight: 400,
                lineHeight: 1.2,
                letterSpacing: '-0.02em',
                color: '#111827',
                margin: '0 0 12px',
              }}
            >
              Don&apos;t let the jobs left you anymore
            </h2>
            <p
              style={{
                margin: 0,
                fontSize: 15,
                color: '#4b5563',
                lineHeight: 1.6,
              }}
            >
              Do job hunting with AI by input jobs, analyze matching score, tailored resume and
              autofill applications.
            </p>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            {[
              'Input Jobs',
              'Matching Score',
              'Competencies Matrix',
              'Tailored 1-Page Resume',
              'Strict Anti-Hallucination',
              'Cover Letter AI',
              'Autofill Applications',
              'Application Tracker',
              'Local Ollama AI',
              'Workday · Greenhouse · Lever · Ashby',
            ].map((pill) => (
              <span
                key={pill}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  padding: '10px 20px',
                  borderRadius: 999,
                  border: '1px solid #4b5563',
                  background: '#ffffff',
                  color: '#1f2937',
                  fontSize: 13.5,
                  fontWeight: 600,
                }}
              >
                {pill}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* Feature Showcase Section (Below Sign In / Create Account — Light Mint & White Theme) */}
      <section
        id="features"
        style={{
          background: 'linear-gradient(180deg, #f0fdf7 0%, #ffffff 100%)',
          borderTop: '1px solid #d1fae5',
          padding: '48px 24px',
        }}
      >
        <div style={{ maxWidth: 1128, margin: '0 auto' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 12,
              marginBottom: 24,
            }}
          >
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                <span
                  style={{
                    background: '#d1fae5',
                    color: '#065f46',
                    fontSize: 12,
                    fontWeight: 700,
                    padding: '4px 12px',
                    borderRadius: 999,
                  }}
                >
                  Self-Hosted · Privacy-First
                </span>
                <span
                  style={{
                    background: '#f1f5f9',
                    color: '#334155',
                    fontSize: 12,
                    fontWeight: 600,
                    padding: '4px 12px',
                    borderRadius: 999,
                  }}
                >
                  Local Ollama Ready
                </span>
              </div>
              <h2
                style={{
                  fontSize: 28,
                  fontWeight: 800,
                  letterSpacing: '-0.02em',
                  color: '#0f172a',
                  margin: '0 0 6px',
                }}
              >
                Everything you need to apply smarter
              </h2>
              <p className="muted-sm" style={{ margin: 0, fontSize: 14.5, maxWidth: 680 }}>
                Each user gets an isolated SQLite workspace for resumes, job boards, competency
                audits, and browser extension autofill.
              </p>
            </div>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
              gap: 18,
            }}
          >
            {[
              {
                badge: '94%',
                title: 'Multi-Dimension Match & Competencies',
                desc: 'Compare your Primary vs. Tailored resume against every JD responsibility and skill requirement.',
              },
              {
                badge: 'AI',
                title: 'Truthful Local Resume Tailoring',
                desc: 'Strict Anti-Hallucination Guard + 1-page PDF auto-fit powered by local Ollama models.',
              },
              {
                badge: 'ATS',
                title: '1-Click Extension Autofill & Tracker',
                desc: 'Auto-fill Workday, Greenhouse, Lever, and Ashby forms with your tailored PDF attached.',
              },
            ].map((item) => (
              <div
                key={item.title}
                style={{
                  background: '#ffffff',
                  border: '1px solid #d1fae5',
                  borderRadius: 16,
                  padding: '20px',
                  boxShadow: '0 4px 16px rgba(15, 23, 42, 0.04)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <div
                  style={{
                    width: 44,
                    height: 36,
                    borderRadius: 10,
                    background: '#00e599',
                    color: '#052e22',
                    fontWeight: 800,
                    fontSize: 13,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {item.badge}
                </div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 15.5, color: '#0f172a', marginBottom: 4 }}>
                    {item.title}
                  </div>
                  <div style={{ fontSize: 13.5, color: '#4b5563', lineHeight: 1.55 }}>
                    {item.desc}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Step-by-Step Instructions Section */}
      <section
        id="how-to-use"
        style={{
          background: '#f8fafc',
          borderTop: '1px solid #e5e7eb',
          padding: '48px 24px 60px',
        }}
      >
        <div style={{ maxWidth: 1128, margin: '0 auto' }}>
          <h2
            style={{
              fontSize: 26,
              fontWeight: 800,
              letterSpacing: '-0.02em',
              color: '#0f172a',
              margin: '0 0 8px',
            }}
          >
            How to use JobsLeft
          </h2>
          <p className="muted-sm" style={{ margin: '0 0 28px', fontSize: 14.5 }}>
            Get up and running in four quick steps.
          </p>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
              gap: 18,
            }}
          >
            {[
              {
                step: '1',
                title: 'Create Account & Upload Resume',
                desc: 'Sign up above to get your private workspace. Go to the Resume tab to upload your base PDF/DOCX resume and fill in your Autofill details under Profile & Settings.',
              },
              {
                step: '2',
                title: 'Import or Discover Jobs',
                desc: 'Use Find Live Jobs on the board, paste any job URL/description manually, or click "+ Add This Job" in the JobsLeft browser extension on LinkedIn, Indeed, Jobright, or career sites.',
              },
              {
                step: '3',
                title: 'Check Competencies & Tailor',
                desc: 'Open a job, run Check Competencies (AI), then click Customize Resume to align missing ATS skills with our Strict Anti-Hallucination Guard and 1-page PDF auto-fit.',
              },
              {
                step: '4',
                title: 'Autofill & Track Applications',
                desc: 'Click Job ↗ to open the application page, click Autofill in the JobsLeft extension to fill forms and attach your tailored PDF, then mark Applied to track every role.',
              },
            ].map((item) => (
              <div
                key={item.step}
                style={{
                  background: '#ffffff',
                  border: '1px solid #e5e7eb',
                  borderRadius: 16,
                  padding: '20px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: '50%',
                    background: '#e6fbf3',
                    border: '1.5px solid #00e599',
                    color: '#052e22',
                    fontWeight: 800,
                    fontSize: 13.5,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {item.step}
                </div>
                <strong style={{ fontSize: 15, color: '#0f172a' }}>{item.title}</strong>
                <p style={{ margin: 0, fontSize: 13, color: '#4b5563', lineHeight: 1.55 }}>
                  {item.desc}
                </p>
              </div>
            ))}
          </div>

          <div
            style={{
              marginTop: 22,
              background: '#ecfdf5',
              border: '1px solid #a7f3d0',
              borderRadius: 14,
              padding: '14px 18px',
              fontSize: 13,
              color: '#065f46',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 10,
            }}
          >
            <div>
              <strong>Pro Tip — Bring Your Own Ollama:</strong> By default you can use the host&apos;s
              lightweight model right away. For faster, higher-accuracy tailoring, run{' '}
              <code>ollama pull qwen2.5:14b-instruct</code> on your own machine and enter your
              Ollama API URL under <strong>Profile &amp; Settings</strong>.
            </div>
          </div>
        </div>
      </section>

      {/* Browser Extension Setup Instructions */}
      <section
        id="extension-setup"
        style={{
          background: '#ffffff',
          borderTop: '1px solid #e5e7eb',
          padding: '48px 24px 56px',
        }}
      >
        <div style={{ maxWidth: 1128, margin: '0 auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
            <span
              style={{
                background: '#e6fbf3',
                color: '#052e22',
                fontSize: 12,
                fontWeight: 700,
                padding: '4px 12px',
                borderRadius: 999,
              }}
            >
              Chrome &amp; Microsoft Edge (MV3)
            </span>
          </div>
          <h2
            style={{
              fontSize: 26,
              fontWeight: 800,
              letterSpacing: '-0.02em',
              color: '#0f172a',
              margin: '0 0 8px',
            }}
          >
            Install the JobsLeft Browser Extension
          </h2>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 14,
              marginBottom: 24,
            }}
          >
            <p className="muted-sm" style={{ margin: 0, fontSize: 14.5 }}>
              Download the companion extension or clone from GitHub in under 2 minutes to enable
              1-click job import and ATS form autofill.
            </p>
            <a
              href="/api/extension/download"
              download="jobsleft-extension.zip"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                background: '#00e599',
                color: '#052e22',
                fontWeight: 700,
                fontSize: 13.5,
                padding: '10px 18px',
                borderRadius: 999,
                textDecoration: 'none',
                boxShadow: '0 4px 12px rgba(0, 229, 153, 0.28)',
              }}
            >
              Download Extension (.zip)
            </a>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
              gap: 18,
            }}
          >
            {[
              {
                step: '1',
                title: 'Pull from GitHub',
                desc: 'Click Download Extension (.zip) above and unzip it, or clone the GitHub repository and run npm install && npm run build:extension to generate the browser extension folders under dist/extensions/.',
              },
              {
                step: '2',
                title: 'Enable Developer Mode',
                desc: 'Open chrome://extensions (Chrome) or edge://extensions (Microsoft Edge) in your browser and toggle Developer mode ON.',
              },
              {
                step: '3',
                title: 'Load Unpacked Extension',
                desc: 'Click Load unpacked, select the unzipped extension folder (or dist/extensions/v<version>/public/chrome), and pin the mint-green JobsLeft bird icon to your browser toolbar.',
              },
              {
                step: '4',
                title: 'Connect & Sign In',
                desc: 'Open the JobsLeft extension popup, set the Backend URL to this site (or http://127.0.0.1:4311), and sign in with your JobsLeft username & password.',
              },
            ].map((item) => (
              <div
                key={item.step}
                style={{
                  background: '#f8fafc',
                  border: '1px solid #e5e7eb',
                  borderRadius: 16,
                  padding: '20px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: '50%',
                    background: '#00e599',
                    color: '#052e22',
                    fontWeight: 800,
                    fontSize: 13.5,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {item.step}
                </div>
                <strong style={{ fontSize: 15, color: '#0f172a' }}>{item.title}</strong>
                <p style={{ margin: 0, fontSize: 13, color: '#4b5563', lineHeight: 1.55 }}>
                  {item.desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Bottom Closing CTA Banner with Panoramic Illustration (right above Footer) */}
      <section
        style={{
          position: 'relative',
          background: '#ffffff',
          borderTop: '1px solid #e5e7eb',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: '10%',
            left: 0,
            right: 0,
            zIndex: 2,
            maxWidth: 1128,
            margin: '0 auto',
            padding: '0 24px',
          }}
        >
          <h2
            style={{
              fontSize: 'clamp(30px, 4vw, 44px)',
              fontWeight: 400,
              letterSpacing: '-0.025em',
              color: '#0f172a',
              margin: '0 0 18px',
            }}
          >
            Try now, it&apos;s free
          </h2>
          <button
            type="button"
            className="btn btn-mint"
            onClick={() => {
              switchMode('register');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            data-testid="auth-bottom-get-started"
            style={{
              padding: '12px 28px',
              borderRadius: 999,
              fontSize: 15,
              fontWeight: 700,
            }}
          >
            Get started
          </button>
        </div>

        <img
          src="/jobsleft-cta-banner.jpg"
          alt="Professionals collaborating across a modern campus"
          style={{
            width: '100%',
            height: 'auto',
            display: 'block',
          }}
        />
      </section>

      {/* Clean Footer Bar */}
      <footer
        style={{
          background: '#ffffff',
          borderTop: '1px solid #e5e7eb',
          padding: '18px 32px',
        }}
      >
        <div
          style={{
            maxWidth: 1220,
            margin: '0 auto',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexWrap: 'wrap',
            gap: '10px 20px',
            fontSize: 12,
            color: '#4b5563',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 800, color: '#0f172a' }}>
            <img
              src="/jobsleft-logo.png"
              alt="JobsLeft"
              style={{ width: 18, height: 18, borderRadius: 4, objectFit: 'cover' }}
            />
            JobsLeft
          </span>
          <span>© 2026</span>
          <a href="#features" style={{ color: '#4b5563', textDecoration: 'none' }}>About</a>
          <a href="#features" style={{ color: '#4b5563', textDecoration: 'none' }}>Features</a>
          <a href="#how-to-use" style={{ color: '#4b5563', textDecoration: 'none' }}>How to Use</a>
          <a href="#extension-setup" style={{ color: '#4b5563', textDecoration: 'none' }}>Extension</a>
          <a href="/status" style={{ color: '#065f46', fontWeight: 600, textDecoration: 'none' }}>Status &amp; Versions</a>
          <a href="/privacy" style={{ color: '#065f46', fontWeight: 600, textDecoration: 'none' }}>Privacy Policy</a>
          <span>Self-Hosted &amp; Local Ollama</span>
          <span>Chrome, Edge &amp; Firefox Extension</span>
        </div>
        <div
          style={{
            maxWidth: 1220,
            margin: '10px auto 0',
            textAlign: 'center',
            fontSize: 11.5,
            color: '#64748b',
          }}
        >
          JobsLeft is an independent open-source portfolio project and is not affiliated with or
          endorsed by Jobright.
        </div>
      </footer>
    </div>
  );
};
