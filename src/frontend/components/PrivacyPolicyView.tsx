import React from 'react';

interface PrivacyPolicyViewProps {
  onBack: () => void;
}

export const PrivacyPolicyView: React.FC<PrivacyPolicyViewProps> = ({ onBack }) => {
  return (
    <div
      style={{
        minHeight: '100vh',
        background: '#f8fafc',
        color: '#111827',
        fontFamily: "'Plus Jakarta Sans', 'Inter', system-ui, sans-serif",
      }}
    >
      <header
        style={{
          background: '#ffffff',
          borderBottom: '1px solid #e5e7eb',
          padding: '16px 32px',
        }}
      >
        <div
          style={{
            maxWidth: 920,
            margin: '0 auto',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
          }}
        >
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              onBack();
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 10,
              textDecoration: 'none',
              color: '#0f172a',
              fontWeight: 800,
              fontSize: 20,
              letterSpacing: '-0.02em',
            }}
          >
            <img
              src="/jobsleft-logo.png"
              alt="JobsLeft"
              style={{ width: 32, height: 32, borderRadius: 8, objectFit: 'cover' }}
            />
            JobsLeft
          </a>
          <button
            type="button"
            onClick={onBack}
            className="btn btn-secondary btn-sm"
            style={{ borderRadius: 999 }}
          >
            ← Back to JobsLeft
          </button>
        </div>
      </header>

      <main
        style={{
          maxWidth: 920,
          margin: '0 auto',
          padding: '40px 24px 72px',
        }}
      >
        <article
          style={{
            background: '#ffffff',
            border: '1px solid #e5e7eb',
            borderRadius: 16,
            padding: '36px 40px',
            boxShadow: '0 4px 18px rgba(15, 23, 42, 0.04)',
            lineHeight: 1.7,
          }}
        >
          <span
            style={{
              display: 'inline-block',
              background: '#e6fbf3',
              color: '#065f46',
              fontSize: 12,
              fontWeight: 700,
              padding: '4px 12px',
              borderRadius: 999,
              marginBottom: 12,
            }}
          >
            Last updated: December 2026
          </span>
          <h1
            style={{
              margin: '0 0 12px',
              fontSize: 'clamp(28px, 3.5vw, 36px)',
              fontWeight: 800,
              letterSpacing: '-0.025em',
              color: '#0f172a',
            }}
          >
            JobsLeft Privacy Policy &amp; Terms of Use
          </h1>
          <p style={{ margin: '0 0 28px', color: '#4b5563', fontSize: 15 }}>
            JobsLeft (web application and Chrome / Microsoft Edge MV3 browser extension) is a
            self-hosted, privacy-first job search copilot. This policy explains what data is
            stored, how user-imported jobs and resumes are handled, and how AI processing works.
          </p>

          <section style={{ marginBottom: 24 }}>
            <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 8px', color: '#0f172a' }}>
              1. What Data Is Stored
            </h2>
            <ul style={{ margin: 0, paddingLeft: 20, color: '#374151', fontSize: 14.5 }}>
              <li>
                <strong>Account Information:</strong> Your username/email, display name, and a
                salted <code>scrypt</code> password hash. Plaintext passwords are never stored.
              </li>
              <li>
                <strong>User Workspace Data:</strong> Resumes you upload or tailor, autofill
                profile details you enter, cover letters, and your application tracker are stored
                in your isolated account workspace (PostgreSQL on hosted deployments or local
                SQLite when self-hosted individually).
              </li>
              <li>
                <strong>Imported Jobs Stay Private:</strong> Job descriptions, URLs, and match
                analyses that you import manually or via the browser extension are scoped strictly
                to your own account and are never shared with other users or sold to third parties.
              </li>
            </ul>
          </section>

          <section style={{ marginBottom: 24 }}>
            <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 8px', color: '#0f172a' }}>
              2. AI Processing (Local Ollama &amp; Optional Commercial APIs)
            </h2>
            <ul style={{ margin: 0, paddingLeft: 20, color: '#374151', fontSize: 14.5 }}>
              <li>
                <strong>Local Ollama Mode (Default):</strong> When running in Local Ollama mode,
                your resumes, job descriptions, and tailoring prompts stay strictly between your
                browser/JobsLeft instance and <code>localhost:11434</code> (no third-party cloud
                LLM APIs receive your data).
              </li>
              <li>
                <strong>Optional Commercial LLM API Mode:</strong> If you explicitly switch to a
                Commercial LLM API (such as OpenAI, Google Gemini, Anthropic Claude, Groq, or
                OpenRouter) in Settings, your AI prompts are sent only to the provider you choose.
                Your API key is encrypted at rest using <code>AES-256-GCM</code> and is never
                returned in plaintext to the browser.
              </li>
            </ul>
          </section>

          <section style={{ marginBottom: 24 }}>
            <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 8px', color: '#0f172a' }}>
              3. Chrome &amp; Microsoft Edge Extension Permissions &amp; Website Content
            </h2>
            <ul style={{ margin: 0, paddingLeft: 20, color: '#374151', fontSize: 14.5 }}>
              <li>
                The JobsLeft extension only reads job posting pages or interacts with ATS
                application forms when you explicitly click an action (such as{' '}
                <strong>+ Add This Job</strong>, <strong>Import Jobs</strong>, or{' '}
                <strong>Autofill</strong>).
              </li>
              <li>
                In <code>chrome.storage.local</code>, the extension stores only your configured
                JobsLeft backend URL, session token, selected active job, and submission mode.
              </li>
              <li>
                The extension communicates exclusively with the JobsLeft server URL you configure
                and never sends browsing history or page content to third-party analytics or ad
                networks.
              </li>
            </ul>
          </section>

          <section style={{ marginBottom: 24 }}>
            <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 8px', color: '#0f172a' }}>
              4. No Tracking, Ads, or Data Sales
            </h2>
            <p style={{ margin: 0, color: '#374151', fontSize: 14.5 }}>
              JobsLeft contains zero third-party analytics, ad trackers, or telemetry beacons. We
              never sell, rent, or trade user data, resumes, or browsing activity.
            </p>
            <p style={{ margin: '10px 0 0', color: '#64748b', fontSize: 13 }}>
              Disclaimer: JobsLeft is an independent open-source portfolio project and is not
              affiliated with or endorsed by Jobright.
            </p>
          </section>

          <section style={{ marginBottom: 24 }}>
            <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 8px', color: '#0f172a' }}>
              5. Terms of Use
            </h2>
            <ul style={{ margin: 0, paddingLeft: 20, color: '#374151', fontSize: 14.5 }}>
              <li>
                JobsLeft is provided &ldquo;as is&rdquo; under the MIT open-source license without
                warranty of any kind.
              </li>
              <li>
                You are responsible for reviewing all AI-generated resumes, cover letters, and
                autofilled application forms before submitting them to employers.
              </li>
              <li>
                Please respect the terms of service of third-party job boards and employer portals
                when importing jobs or autofilling forms.
              </li>
            </ul>
          </section>

          <section>
            <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 8px', color: '#0f172a' }}>
              5. Data Control &amp; Deletion
            </h2>
            <p style={{ margin: 0, color: '#374151', fontSize: 14.5 }}>
              You can edit or remove your resumes, profile fields, saved jobs, and stored API keys
              at any time inside the JobsLeft dashboard. When self-hosting locally, deleting your
              local database immediately removes all stored information.
            </p>
          </section>
        </article>
      </main>
    </div>
  );
};
