import React, { useEffect, useState } from 'react';
import type { CoverLetterRecord, JobPosting, UserProfile } from '../../shared/types.js';
import { resolveJobApplyUrl } from '../../shared/url-helper.js';
import { apiClient } from '../api/client.js';
import { DownloadIcon, SparkleIcon } from './Icons.js';

interface CoverLetterWizardProps {
  job: JobPosting;
  existingCoverLetter: CoverLetterRecord | null;
  onClose: () => void;
  onCoverLetterUpdated: (cl: CoverLetterRecord) => void;
}

export const CoverLetterWizard: React.FC<CoverLetterWizardProps> = ({
  job,
  existingCoverLetter,
  onClose,
  onCoverLetterUpdated,
}) => {
  const [coverLetter, setCoverLetter] = useState<CoverLetterRecord | null>(existingCoverLetter);
  const [draft, setDraft] = useState<string>(existingCoverLetter?.content ?? '');
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [generating, setGenerating] = useState<boolean>(!existingCoverLetter?.content);
  const [rightTab, setRightTab] = useState<'ai' | 'editor'>('ai');
  const [chatInput, setChatInput] = useState('');
  const [tweaking, setTweaking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [messages, setMessages] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void apiClient
      .getProfile()
      .then((res) => {
        if (active) setProfile(res.profile);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Auto-generate immediately if no cover letter exists yet (matching Jobright flow)
  useEffect(() => {
    if (existingCoverLetter?.content) {
      setGenerating(false);
      return;
    }
    let active = true;
    setGenerating(true);
    setError(null);
    void apiClient
      .generateCoverLetter(job.id)
      .then((res) => {
        if (!active) return;
        setCoverLetter(res.coverLetter);
        setDraft(res.coverLetter.content);
        onCoverLetterUpdated(res.coverLetter);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to generate cover letter');
      })
      .finally(() => {
        if (active) setGenerating(false);
      });
    return () => {
      active = false;
    };
  }, [job.id]);

  async function handleAiTweak(instruction: string) {
    const prompt = instruction.trim();
    if (!prompt) return;
    setTweaking(true);
    setError(null);
    setMessages((prev) => [...prev, { role: 'user', text: prompt }]);
    setChatInput('');
    try {
      const res = await apiClient.generateCoverLetter(job.id, prompt);
      setCoverLetter(res.coverLetter);
      setDraft(res.coverLetter.content);
      onCoverLetterUpdated(res.coverLetter);
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: res.warning
            ? `Updated cover letter (${res.warning}).`
            : 'Updated your cover letter! Let me know if you want any more tweaks.',
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: err instanceof Error ? err.message : 'Tweak failed.' },
      ]);
    } finally {
      setTweaking(false);
    }
  }

  async function handleSaveManual() {
    setSaving(true);
    setError(null);
    try {
      const res = await apiClient.saveCoverLetter(job.id, draft);
      setCoverLetter(res.coverLetter);
      onCoverLetterUpdated(res.coverLetter);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save cover letter');
    } finally {
      setSaving(false);
    }
  }

  const displayName = (
    [
      profile?.preferredFirstName || profile?.firstName,
      profile?.middleName,
      profile?.preferredLastName || profile?.lastName,
    ]
      .filter(Boolean)
      .join(' ') ||
    profile?.fullName ||
    'Applicant'
  )
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');

  const applyHref = resolveJobApplyUrl(job, window.location.origin);
  const paragraphs = draft
    .split(/\r?\n\s*\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  return (
    <div
      className="wiz-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Generate Your Cover Letter"
      data-testid="cover-letter-wizard"
    >
      <div className="wiz-drawer">
        {/* Top Drawer Header */}
        <header className="wiz-header">
          <div className="row-wrap">
            <button
              type="button"
              className="wiz-close-btn"
              onClick={onClose}
              title="Close"
              data-testid="cl-wiz-close-btn"
            >
              ✕
            </button>
            <strong style={{ fontSize: 16 }}>Generate Your Cover Letter</strong>
            <span className="pill pill-mint-soft">Local Ollama · Unlimited</span>
          </div>
          <span className="muted-sm">
            {job.title} · {job.company}
          </span>
        </header>

        {error && (
          <div className="alert alert-error" style={{ margin: '10px 24px 0' }}>
            {error}
          </div>
        )}

        {/* Loading State (auto-generating) */}
        {generating ? (
          <div className="wiz-body wiz-loading-center">
            <div className="wiz-loading-card">
              <div style={{ marginBottom: 14, color: '#10b981' }}>
                <SparkleIcon size={28} />
              </div>
              <div className="wiz-progress-track">
                <div className="wiz-progress-bar" />
              </div>
              <h3 style={{ margin: '16px 0 6px' }}>Generating Your Cover Letter...</h3>
              <p className="muted-sm" style={{ margin: 0 }}>
                ⓘ It usually takes about 10–20 seconds to complete with local Ollama.
              </p>
            </div>
          </div>
        ) : (
          /* Split Ready View: Left 3/5 Formatted Letter Sheet + Right 2/5 AI Rewrite / Editor */
          <div className="cl-wiz-split">
            {/* Left: Formatted Document Sheet */}
            <div className="cl-wiz-sheet-wrap">
              <div className="cl-wiz-sheet">
                <div className="cl-wiz-sheet-top">
                  <button
                    type="button"
                    className="btn btn-mint btn-sm"
                    onClick={() => setRightTab('editor')}
                  >
                    ✎ Edit
                  </button>
                </div>

                <div className="cl-wiz-sender">
                  <div>{displayName}</div>
                  {profile?.phone && <div>{profile.phone}</div>}
                  {profile?.email && <div>{profile.email}</div>}
                </div>

                <div className="cl-wiz-body">
                  {paragraphs.length > 0 ? (
                    paragraphs.map((para, idx) => <p key={idx}>{para}</p>)
                  ) : (
                    <p className="muted-sm">No cover letter content yet.</p>
                  )}
                </div>

                <div className="cl-wiz-page-badge">1/1</div>
              </div>
            </div>

            {/* Right: AI Rewrite | Editor */}
            <div className="cl-wiz-right">
              <div className="wiz-review-tabs" style={{ gridTemplateColumns: '1fr 1fr' }}>
                <button
                  type="button"
                  className={`wiz-review-tab ${rightTab === 'ai' ? 'active' : ''}`}
                  onClick={() => setRightTab('ai')}
                >
                  AI Rewrite
                </button>
                <button
                  type="button"
                  className={`wiz-review-tab ${rightTab === 'editor' ? 'active' : ''}`}
                  onClick={() => setRightTab('editor')}
                >
                  Editor
                </button>
              </div>

              {rightTab === 'ai' ? (
                <div className="wiz-ai-tab">
                  <div className="cl-ready-card">
                    ✓ Your cover letter is ready! Want to tweak the tone, length, or any details? Just
                    tell me.
                  </div>

                  {messages.length > 0 && (
                    <div className="wiz-chat-log">
                      {messages.map((m, idx) => (
                        <div key={idx} className={`wiz-chat-bubble ${m.role}`}>
                          {m.text}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="wiz-quick-prompts">
                    {[
                      'Make the tone more confident and professional',
                      'Improve the opening paragraph',
                      'Make this more tailored to the job',
                    ].map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        className="wiz-prompt-pill"
                        disabled={tweaking}
                        onClick={() => void handleAiTweak(prompt)}
                      >
                        <span>{prompt}</span>
                        <span>↑</span>
                      </button>
                    ))}
                  </div>

                  <form
                    className="wiz-chat-input-box"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleAiTweak(chatInput);
                    }}
                  >
                    <textarea
                      rows={2}
                      placeholder="Tell me how you'd like to tweak your cover letter... (Press Enter to send)"
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          if (!tweaking && chatInput.trim()) {
                            void handleAiTweak(chatInput);
                          }
                        }
                      }}
                    />
                    <button
                      type="submit"
                      className="wiz-chat-send-btn"
                      disabled={tweaking || !chatInput.trim()}
                      title="Send"
                    >
                      {tweaking ? '…' : '↑'}
                    </button>
                  </form>
                </div>
              ) : (
                <div className="wiz-editor-scroll stack-sm">
                  <label className="field">
                    <span>Edit Cover Letter Text</span>
                    <textarea
                      rows={18}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      style={{ lineHeight: 1.55 }}
                    />
                  </label>
                  <div className="row-wrap">
                    <button
                      type="button"
                      className="btn btn-mint btn-sm"
                      disabled={saving}
                      onClick={() => void handleSaveManual()}
                    >
                      {saving ? 'Saving...' : 'Save Changes'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={tweaking}
                      onClick={() => void handleAiTweak('Regenerate a fresh tailored cover letter for this role.')}
                    >
                      ↻ Regenerate
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Bottom Footer: Download + APPLY NOW */}
        <footer className="wiz-footer">
          <div className="row-wrap">
            {coverLetter && (
              <a
                className="btn btn-secondary wiz-footer-btn"
                href={apiClient.getCoverLetterExportUrl(job.id, 'pdf')}
                download
              >
                <DownloadIcon size={15} /> Download
              </a>
            )}
            <a
              className="btn btn-dark wiz-footer-btn"
              href={applyHref}
              target="_blank"
              rel="noreferrer"
            >
              ⚡ APPLY NOW
            </a>
          </div>
        </footer>
      </div>
    </div>
  );
};
