import React from 'react';

interface OurServerViewProps {
  onBack?: () => void;
  onOpenStatus?: () => void;
}

export const OurServerView: React.FC<OurServerViewProps> = ({ onBack, onOpenStatus }) => {
  return (
    <div
      data-testid="our-server-page"
      style={{
        minHeight: '100vh',
        background: 'var(--bg)',
        padding: '32px 20px 64px',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
      }}
    >
      <div style={{ width: '100%', maxWidth: 860, display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <img
              src="/jobsleft-logo.png"
              alt="JobsLeft"
              style={{ width: 36, height: 36, borderRadius: 10, objectFit: 'cover' }}
            />
            <div>
              <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: '#0f172a' }}>
                Meet Our Current Server
              </h1>
              <p className="muted-sm" style={{ margin: 0 }}>
                Powering jobsleft.khanh-bui.com — PostgreSQL 16, Express API, and CPU Ollama on a
                single Raspberry Pi 5!
              </p>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {onOpenStatus && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenStatus}>
                ● Live Status
              </button>
            )}
            {onBack && (
              <button type="button" className="btn btn-mint btn-sm" onClick={onBack}>
                ← Back to JobsLeft
              </button>
            )}
          </div>
        </div>

        <section
          className="card"
          style={{
            padding: 18,
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
            alignItems: 'center',
          }}
        >
          <img
            src="/our-server.jpg"
            alt="JobsLeft Raspberry Pi 5 home server running on a desk"
            style={{
              width: '100%',
              maxHeight: '72vh',
              objectFit: 'contain',
              borderRadius: 14,
              border: '1px solid var(--border)',
              background: '#0f172a',
            }}
          />
          <div
            style={{
              width: '100%',
              background: 'var(--mint-soft)',
              border: '1px solid rgba(0, 204, 136, 0.3)',
              borderRadius: 12,
              padding: '12px 16px',
              color: '#065f46',
              fontSize: 13.5,
              lineHeight: 1.55,
            }}
          >
            <strong>Yes, this little Raspberry Pi 5 is our actual production server!</strong> It
            runs the web app, PostgreSQL database, Cloudflare Tunnel, and the shared CPU Ollama
            model all at once. That&apos;s why connecting your own local Ollama (on your PC/Mac GPU)
            or a Commercial LLM API in <strong>Settings</strong> makes resume tailoring way faster!
          </div>
        </section>
      </div>
    </div>
  );
};
