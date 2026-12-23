import React, { useState } from 'react';
import type { FeedbackCategory } from '../../shared/types.js';
import { apiClient } from '../api/client.js';

interface AppInfoFooterProps {
  variant?: 'rail' | 'inline';
  appVersion?: string;
  onOpenPrivacy?: () => void;
  onOpenStatus?: () => void;
  onReplayWalkthrough?: () => void;
}

type InfoModalType = 'about' | 'help' | 'feedback' | null;

export const AppInfoFooter: React.FC<AppInfoFooterProps> = ({
  variant = 'inline',
  appVersion = '0.2.1',
  onOpenPrivacy,
  onOpenStatus,
  onReplayWalkthrough,
}) => {
  const [activeModal, setActiveModal] = useState<InfoModalType>(null);
  const [fbCategory, setFbCategory] = useState<FeedbackCategory>('general');
  const [fbTitle, setFbTitle] = useState('');
  const [fbMessage, setFbMessage] = useState('');
  const [fbImageDataUrl, setFbImageDataUrl] = useState<string>('');
  const [fbImageName, setFbImageName] = useState<string>('');
  const [fbBusy, setFbBusy] = useState(false);
  const [fbDone, setFbDone] = useState<string | null>(null);
  const [fbError, setFbError] = useState<string | null>(null);

  const MAX_TITLE_CHARS = 100;
  const MAX_DESC_CHARS = 1000;
  const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB

  function handleFeedbackImagePick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!/^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) {
      setFbError('Please attach a PNG, JPEG, or WebP image.');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setFbError('Image must be 2 MB or smaller.');
      return;
    }
    setFbError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setFbImageDataUrl(reader.result);
        setFbImageName(file.name);
      }
    };
    reader.onerror = () => setFbError('Unable to read selected image.');
    reader.readAsDataURL(file);
  }

  async function handleSubmitFeedback(e: React.FormEvent) {
    e.preventDefault();
    if (fbTitle.trim().length < 3 || fbMessage.trim().length < 3) return;
    setFbBusy(true);
    setFbError(null);
    setFbDone(null);
    try {
      await apiClient.submitFeedback({
        category: fbCategory,
        title: fbTitle.trim().slice(0, MAX_TITLE_CHARS),
        message: fbMessage.trim().slice(0, MAX_DESC_CHARS),
        imageDataUrl: fbImageDataUrl || undefined,
        page: typeof window !== 'undefined' ? window.location.pathname : '/',
      });
      setFbTitle('');
      setFbMessage('');
      setFbImageDataUrl('');
      setFbImageName('');
      setFbDone('Thank you! Your feedback has been submitted (labeled as Request).');
    } catch (err) {
      setFbError(err instanceof Error ? err.message : 'Unable to send feedback right now');
    } finally {
      setFbBusy(false);
    }
  }

  function openPrivacy() {
    if (onOpenPrivacy) {
      onOpenPrivacy();
    } else {
      window.location.href = '/privacy';
    }
  }

  function openStatus() {
    if (onOpenStatus) {
      onOpenStatus();
    } else {
      window.location.href = '/status';
    }
  }

  const linkStyle: React.CSSProperties = {
    border: 'none',
    background: 'transparent',
    padding: '2px 4px',
    fontSize: 12,
    fontWeight: 500,
    color: '#64748b',
    cursor: 'pointer',
    textDecoration: 'none',
    fontFamily: 'inherit',
  };

  return (
    <>
      {variant === 'rail' ? (
        <footer
          data-testid="jobs-rail-info-footer"
          style={{
            position: 'sticky',
            top: 18,
            marginTop: 14,
            padding: '14px 12px',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'center',
              gap: '4px 10px',
            }}
          >
            <button type="button" style={linkStyle} onClick={() => setActiveModal('about')}>
              About
            </button>
            <button type="button" style={linkStyle} onClick={() => setActiveModal('help')}>
              Help Center
            </button>
            <button type="button" style={linkStyle} onClick={openPrivacy}>
              Privacy &amp; Terms
            </button>
            <button
              type="button"
              style={linkStyle}
              onClick={() => {
                setFbDone(null);
                setFbError(null);
                setActiveModal('feedback');
              }}
              data-testid="open-feedback-btn"
            >
              Feedback
            </button>
            <button type="button" style={linkStyle} onClick={openStatus}>
              Status
            </button>
          </div>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 11.5,
              color: '#475569',
              fontWeight: 700,
            }}
          >
            <img
              src="/jobsleft-logo.png"
              alt="JobsLeft"
              style={{ width: 16, height: 16, borderRadius: 4, objectFit: 'cover' }}
            />
            <span>JobsLeft v{appVersion} · © 2026</span>
          </div>
          <div style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.4, maxWidth: 260 }}>
            Independent open-source portfolio project. Not affiliated with or endorsed by Jobright.
          </div>
        </footer>
      ) : (
        <footer
          data-testid="app-inline-info-footer"
          style={{
            marginTop: 28,
            padding: '14px 4px 6px',
            borderTop: '1px solid var(--border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
            fontSize: 12,
            color: '#64748b',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 12px' }}>
            <button type="button" style={linkStyle} onClick={() => setActiveModal('about')}>
              About
            </button>
            <button type="button" style={linkStyle} onClick={() => setActiveModal('help')}>
              Help Center
            </button>
            <button type="button" style={linkStyle} onClick={openPrivacy}>
              Privacy &amp; Terms
            </button>
            <button
              type="button"
              style={linkStyle}
              onClick={() => {
                setFbDone(null);
                setFbError(null);
                setActiveModal('feedback');
              }}
            >
              Feedback
            </button>
            <button type="button" style={linkStyle} onClick={openStatus}>
              Status
            </button>
          </div>
          <span style={{ fontSize: 11.5, color: '#94a3b8' }}>
            JobsLeft v{appVersion} · Independent open-source project, not affiliated with Jobright.
          </span>
        </footer>
      )}

      {/* Shared Modal Overlay for About / Help Center / Feedback */}
      {activeModal && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setActiveModal(null)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1200,
            background: 'rgba(15, 23, 42, 0.5)',
            backdropFilter: 'blur(3px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 18,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: 520,
              maxHeight: '86vh',
              overflowY: 'auto',
              background: '#ffffff',
              borderRadius: 18,
              border: '1px solid #e5e7eb',
              boxShadow: '0 24px 60px rgba(15, 23, 42, 0.24)',
              padding: '22px 24px',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
          >
            {activeModal === 'about' && (
              <>
                <div className="row-between">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <img
                      src="/jobsleft-logo.png"
                      alt="JobsLeft"
                      style={{ width: 32, height: 32, borderRadius: 8, objectFit: 'cover' }}
                    />
                    <div>
                      <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>About JobsLeft</h3>
                      <span className="muted-sm">Version {appVersion} · Open Source</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setActiveModal(null)}
                  >
                    Close
                  </button>
                </div>
                <p className="muted-sm" style={{ margin: 0, fontSize: 13.5, lineHeight: 1.6 }}>
                  JobsLeft is a privacy-first, self-hosted job search copilot built with React,
                  TypeScript, Express, PostgreSQL, and local Ollama / Commercial LLM APIs. Import
                  openings across industries, tailor resumes truthfully without hallucinations, and
                  autofill ATS forms with the Chrome, Edge, and Firefox extension.
                </p>
                <div
                  style={{
                    background: 'var(--mint-soft)',
                    border: '1px solid rgba(0, 204, 136, 0.3)',
                    borderRadius: 12,
                    padding: '10px 14px',
                    fontSize: 12.5,
                    color: '#065f46',
                  }}
                >
                  <strong>Disclaimer:</strong> JobsLeft is an independent open-source portfolio
                  project and is not affiliated with or endorsed by Jobright.
                </div>
                <div className="row-wrap" style={{ gap: 8 }}>
                  <a
                    href="https://github.com/khanheric2003/jobsleft"
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-mint btn-sm"
                  >
                    View on GitHub ↗
                  </a>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setActiveModal(null);
                      openStatus();
                    }}
                  >
                    System Status &amp; Releases
                  </button>
                </div>
              </>
            )}

            {activeModal === 'help' && (
              <>
                <div className="row-between">
                  <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>Help Center</h3>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setActiveModal(null)}
                  >
                    Close
                  </button>
                </div>
                <div className="stack-sm" style={{ fontSize: 13, lineHeight: 1.55 }}>
                  <div className="subcard">
                    <strong>Extension shows &ldquo;Disconnected&rdquo;?</strong>
                    <p className="muted-sm" style={{ margin: '4px 0 0' }}>
                      If you are using the web app, change the Backend URL at the bottom of the
                      extension panel from <code>http://127.0.0.1:4311</code> to{' '}
                      <code>https://jobsleft.khanh-bui.com</code> and click <strong>Connect</strong>.
                    </p>
                  </div>
                  <div className="subcard">
                    <strong>Want faster AI resume tailoring?</strong>
                    <p className="muted-sm" style={{ margin: '4px 0 0' }}>
                      Open <strong>Settings</strong> to connect your own local Ollama model (e.g.{' '}
                      <code>qwen2.5:14b-instruct</code>) or plug in a Commercial LLM API key
                      (OpenAI, Gemini, Claude, Groq).
                    </p>
                  </div>
                  <div className="subcard">
                    <strong>Where do I download the browser extension?</strong>
                    <p className="muted-sm" style={{ margin: '4px 0 0' }}>
                      Check store approval status at{' '}
                      <a
                        href="https://jobsleft.khanh-bui.com/status"
                        target="_blank"
                        rel="noreferrer"
                        style={{ color: '#059669', fontWeight: 700 }}
                      >
                        jobsleft.khanh-bui.com/status
                      </a>
                      . If pending store review, download from{' '}
                      <a
                        href="https://github.com/khanheric2003/jobsleft"
                        target="_blank"
                        rel="noreferrer"
                        style={{ color: '#059669', fontWeight: 700 }}
                      >
                        GitHub
                      </a>{' '}
                      (<code>dist/extensions/v0.1.1/public/</code>).
                    </p>
                  </div>
                </div>
                <div className="row-wrap" style={{ gap: 8 }}>
                  {onReplayWalkthrough && (
                    <button
                      type="button"
                      className="btn btn-mint btn-sm"
                      onClick={() => {
                        setActiveModal(null);
                        onReplayWalkthrough();
                      }}
                    >
                      Launch Interactive App Guide
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setFbDone(null);
                      setFbError(null);
                      setActiveModal('feedback');
                    }}
                  >
                    Send Feedback / Report Bug
                  </button>
                </div>
              </>
            )}

            {activeModal === 'feedback' && (
              <form onSubmit={(e) => void handleSubmitFeedback(e)} className="stack-sm">
                <div className="row-between">
                  <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>Send Feedback</h3>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setActiveModal(null)}
                  >
                    Close
                  </button>
                </div>
                <p className="muted-sm" style={{ margin: 0, fontSize: 13 }}>
                  Found a bug or have a feature idea? Send it directly to the JobsLeft maintainer.
                </p>
                {fbError && <div className="alert alert-error">{fbError}</div>}
                {fbDone && <div className="alert alert-success">{fbDone}</div>}
                <label className="field">
                  <span>Category</span>
                  <select
                    value={fbCategory}
                    onChange={(e) => setFbCategory(e.target.value as FeedbackCategory)}
                    data-testid="feedback-category-select"
                  >
                    <option value="general">General Feedback</option>
                    <option value="bug">Bug Report</option>
                    <option value="feature">Feature Request</option>
                  </select>
                </label>
                <label className="field">
                  <span style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
                    <span>Title *</span>
                    <span className="muted-sm" style={{ fontWeight: 500 }}>
                      {fbTitle.length} / {MAX_TITLE_CHARS}
                    </span>
                  </span>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={MAX_TITLE_CHARS}
                    placeholder="Short summary (e.g. Resume PDF export margin issue)"
                    value={fbTitle}
                    onChange={(e) => setFbTitle(e.target.value.slice(0, MAX_TITLE_CHARS))}
                    data-testid="feedback-title-input"
                  />
                </label>
                <label className="field">
                  <span style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
                    <span>Description *</span>
                    <span className="muted-sm" style={{ fontWeight: 500 }}>
                      {fbMessage.length} / {MAX_DESC_CHARS}
                    </span>
                  </span>
                  <textarea
                    rows={4}
                    required
                    minLength={3}
                    maxLength={MAX_DESC_CHARS}
                    placeholder="Describe what happened, steps to reproduce, or your feature idea..."
                    value={fbMessage}
                    onChange={(e) => setFbMessage(e.target.value.slice(0, MAX_DESC_CHARS))}
                    data-testid="feedback-message-input"
                  />
                </label>
                <div className="field">
                  <span>Attach 1 Screenshot / Picture (optional · PNG, JPEG, WebP · max 2 MB)</span>
                  {fbImageDataUrl ? (
                    <div
                      className="subcard"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        padding: '8px 10px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                        <img
                          src={fbImageDataUrl}
                          alt="Feedback attachment preview"
                          style={{
                            width: 48,
                            height: 48,
                            objectFit: 'cover',
                            borderRadius: 8,
                            border: '1px solid var(--border)',
                            flexShrink: 0,
                          }}
                        />
                        <span
                          className="muted-sm"
                          style={{
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {fbImageName || 'Attached image'}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-danger-outline btn-sm"
                        onClick={() => {
                          setFbImageDataUrl('');
                          setFbImageName('');
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  ) : (
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleFeedbackImagePick}
                      data-testid="feedback-image-input"
                      style={{ padding: '6px 10px' }}
                    />
                  )}
                </div>
                <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <a
                    href="https://github.com/khanheric2003/jobsleft/issues"
                    target="_blank"
                    rel="noreferrer"
                    className="muted-sm"
                    style={{ textDecoration: 'underline' }}
                  >
                    Or open a GitHub Issue ↗
                  </a>
                  <button
                    type="submit"
                    className="btn btn-mint btn-sm"
                    disabled={fbBusy || fbTitle.trim().length < 3 || fbMessage.trim().length < 3}
                    data-testid="feedback-submit-btn"
                  >
                    {fbBusy ? 'Sending…' : 'Submit Feedback'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
};
