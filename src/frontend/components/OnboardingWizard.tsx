import React, { useMemo, useRef, useState } from 'react';
import { ONBOARDING_ROLE_OPTIONS } from '../../shared/constants.js';
import type { UserProfile } from '../../shared/types.js';
import { apiClient } from '../api/client.js';

interface OnboardingWizardProps {
  profile: UserProfile;
  onComplete: (updatedProfile: UserProfile) => Promise<void> | void;
  onBackgroundResumeUpload?: (file: File, targetRoles: string[]) => void;
}

export const OnboardingWizard: React.FC<OnboardingWizardProps> = ({
  profile,
  onComplete,
  onBackgroundResumeUpload,
}) => {
  const [step, setStep] = useState<1 | 2>(1);
  const [roleSearch, setRoleSearch] = useState('');
  const [selectedRoles, setSelectedRoles] = useState<string[]>(profile.targetRoles ?? []);

  const [dragActive, setDragActive] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filteredGroups = useMemo(() => {
    const q = roleSearch.trim().toLowerCase();
    if (!q) return ONBOARDING_ROLE_OPTIONS;
    return ONBOARDING_ROLE_OPTIONS.map((g) => ({
      ...g,
      roles: g.roles.filter(
        (r) => r.toLowerCase().includes(q) || g.category.toLowerCase().includes(q),
      ),
    })).filter((g) => g.roles.length > 0);
  }, [roleSearch]);

  const trimmedQuery = roleSearch.trim();
  const exactRoleExists = useMemo(() => {
    if (!trimmedQuery) return true;
    const lower = trimmedQuery.toLowerCase();
    if (selectedRoles.some((r) => r.toLowerCase() === lower)) return true;
    return ONBOARDING_ROLE_OPTIONS.some((g) => g.roles.some((r) => r.toLowerCase() === lower));
  }, [trimmedQuery, selectedRoles]);

  function toggleRole(role: string) {
    setSelectedRoles((prev) =>
      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role],
    );
  }

  function addCustomRole() {
    if (!trimmedQuery) return;
    if (!selectedRoles.some((r) => r.toLowerCase() === trimmedQuery.toLowerCase())) {
      setSelectedRoles((prev) => [...prev, trimmedQuery]);
    }
    setRoleSearch('');
  }

  function handleFilePicked(file: File | null | undefined) {
    if (!file) return;
    if (!/\.(pdf|docx|txt|md)$/i.test(file.name)) {
      setError('Please upload a .pdf, .docx, .txt, or .md resume file.');
      return;
    }
    setError(null);
    setSelectedFile(file);
  }

  async function readFileAsBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        resolve(result);
      };
      reader.onerror = () => reject(new Error('Failed to read selected file'));
      reader.readAsDataURL(file);
    });
  }

  async function finishOnboarding(uploadResume: boolean) {
    setBusy(true);
    setError(null);
    setStatusMsg(null);
    try {
      // 1. Save target roles & mark onboarding completed (walkthrough starts next if not completed)
      const profRes = await apiClient.updateProfile({
        targetRoles: selectedRoles,
        onboardingCompleted: true,
        walkthroughCompleted: profile.walkthroughCompleted ?? false,
        ...(selectedRoles[0] && !profile.currentTitle ? { currentTitle: selectedRoles[0] } : {}),
      });

      // 2. Optionally upload & parse resume as Primary (in background if handler provided)
      if (uploadResume && selectedFile) {
        if (onBackgroundResumeUpload) {
          onBackgroundResumeUpload(selectedFile, selectedRoles);
          await onComplete(profRes.profile);
          return;
        }
        setStatusMsg('Scanning & parsing your resume into your Profile...');
        const isPlainText = /\.(txt|md)$/i.test(selectedFile.name);
        const rawText = isPlainText ? await selectedFile.text() : undefined;
        const fileBase64 = isPlainText ? undefined : await readFileAsBase64(selectedFile);
        await apiClient.addBaseResume({
          name: selectedFile.name.replace(/\.[^.]+$/, ''),
          targetJobTitles: selectedRoles.join(', ') || undefined,
          rawText,
          fileBase64,
          sourceFilename: selectedFile.name,
          setPrimary: true,
        });
        const refreshed = await apiClient.getProfile();
        await onComplete(refreshed.profile);
        return;
      }

      await onComplete(profRes.profile);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save onboarding settings');
    } finally {
      setBusy(false);
      setStatusMsg(null);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Welcome to JobsLeft setup"
      data-testid="onboarding-wizard-modal"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        background: 'rgba(15, 23, 42, 0.55)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: 660,
          maxHeight: '90vh',
          overflowY: 'auto',
          background: '#ffffff',
          borderRadius: 20,
          boxShadow: '0 24px 60px rgba(15, 23, 42, 0.22)',
          border: '1px solid #e5e7eb',
          padding: '28px 30px',
          display: 'flex',
          flexDirection: 'column',
          gap: 18,
        }}
      >
        {/* Top Step Indicator */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <img
              src="/jobsleft-logo.png"
              alt="JobsLeft"
              style={{ width: 30, height: 30, borderRadius: 8, objectFit: 'cover' }}
            />
            <span
              style={{
                background: '#e6fbf3',
                color: '#065f46',
                fontSize: 12,
                fontWeight: 700,
                padding: '4px 10px',
                borderRadius: 999,
              }}
            >
              Step {step} of 2
            </span>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={busy}
            onClick={() => void finishOnboarding(false)}
            data-testid="onboarding-skip-all-btn"
            style={{ borderRadius: 999 }}
          >
            Skip setup
          </button>
        </div>

        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}
        {statusMsg && (
          <div className="alert alert-success" role="status">
            {statusMsg}
          </div>
        )}

        {step === 1 ? (
          <>
            <div>
              <h2 style={{ margin: '0 0 6px', fontSize: 23, fontWeight: 800, color: '#0f172a' }}>
                What role are you looking for?
              </h2>
              <p className="muted-sm" style={{ margin: 0, fontSize: 14 }}>
                Select one or more roles below so we can tailor your Autofill questionnaire and job
                search to your industry.
              </p>
            </div>

            {/* Search bar */}
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="search"
                value={roleSearch}
                onChange={(e) => setRoleSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && trimmedQuery && !exactRoleExists) {
                    e.preventDefault();
                    addCustomRole();
                  }
                }}
                placeholder="Search roles (e.g. Financial Analyst, Software Engineer, Marketing)..."
                data-testid="onboarding-role-search"
                style={{
                  flex: 1,
                  padding: '11px 14px',
                  borderRadius: 12,
                  border: '1px solid #cbd5e1',
                  fontSize: 14,
                }}
              />
              {trimmedQuery && !exactRoleExists && (
                <button
                  type="button"
                  className="btn btn-mint btn-sm"
                  onClick={addCustomRole}
                  style={{ borderRadius: 12, whiteSpace: 'nowrap' }}
                >
                  + Add &ldquo;{trimmedQuery}&rdquo;
                </button>
              )}
            </div>

            {/* Selected roles preview */}
            {selectedRoles.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <span className="muted-sm" style={{ fontWeight: 700 }}>
                  Selected:
                </span>
                {selectedRoles.map((role) => (
                  <button
                    key={role}
                    type="button"
                    onClick={() => toggleRole(role)}
                    style={{
                      border: '1px solid #00e599',
                      background: '#e6fbf3',
                      color: '#065f46',
                      borderRadius: 999,
                      padding: '4px 11px',
                      fontSize: 12.5,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {role} ×
                  </button>
                ))}
              </div>
            )}

            {/* Clickable Role Boxes Below Search Bar */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, maxHeight: 300, overflowY: 'auto', paddingRight: 4 }}>
              {filteredGroups.map((group) => (
                <div key={group.category}>
                  <div
                    style={{
                      fontSize: 11.5,
                      fontWeight: 800,
                      textTransform: 'uppercase',
                      letterSpacing: '0.04em',
                      color: '#64748b',
                      marginBottom: 8,
                    }}
                  >
                    {group.category}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {group.roles.map((role) => {
                      const active = selectedRoles.includes(role);
                      return (
                        <button
                          key={role}
                          type="button"
                          onClick={() => toggleRole(role)}
                          data-testid={`onboarding-role-${role.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                          style={{
                            border: active ? '1.5px solid #00c282' : '1px solid #e2e8f0',
                            background: active ? '#e6fbf3' : '#f8fafc',
                            color: active ? '#052e22' : '#334155',
                            borderRadius: 10,
                            padding: '8px 13px',
                            fontSize: 13,
                            fontWeight: active ? 700 : 600,
                            cursor: 'pointer',
                            transition: 'all 0.15s ease',
                          }}
                        >
                          {active ? '✓ ' : ''}
                          {role}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setStep(2)}
                data-testid="onboarding-step1-skip"
              >
                Skip this step
              </button>
              <button
                type="button"
                className="btn btn-mint"
                onClick={() => setStep(2)}
                data-testid="onboarding-step1-next"
              >
                Next: Upload Resume →
              </button>
            </div>
          </>
        ) : (
          <>
            <div>
              <h2 style={{ margin: '0 0 6px', fontSize: 23, fontWeight: 800, color: '#0f172a' }}>
                Drop in your resume
              </h2>
              <p className="muted-sm" style={{ margin: 0, fontSize: 14 }}>
                We&apos;ll automatically parse your experience, education, and skills to set up your
                Primary Resume and pre-fill your Autofill profile.
              </p>
            </div>

            {/* Drag-and-Drop Zone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                handleFilePicked(e.dataTransfer.files?.[0]);
              }}
              onClick={() => fileInputRef.current?.click()}
              data-testid="onboarding-resume-dropzone"
              style={{
                border: dragActive ? '2px dashed #00c282' : '2px dashed #cbd5e1',
                background: dragActive ? '#ecfdf5' : '#f8fafc',
                borderRadius: 16,
                padding: '36px 24px',
                textAlign: 'center',
                cursor: 'pointer',
                transition: 'all 0.18s ease',
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.docx,.txt,.md"
                style={{ display: 'none' }}
                onChange={(e) => handleFilePicked(e.target.files?.[0])}
                data-testid="onboarding-resume-input"
              />
              <div
                aria-hidden="true"
                style={{
                  margin: '0 auto 10px',
                  color: selectedFile ? 'var(--mint-hover)' : 'var(--mint-dark)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {selectedFile ? (
                  <svg
                    width="36"
                    height="36"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                    <path d="m9 15 2 2 4-4" />
                  </svg>
                ) : (
                  <svg
                    width="36"
                    height="36"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                    <path d="M12 18v-6" />
                    <path d="m9 15 3-3 3 3" />
                  </svg>
                )}
              </div>
              {selectedFile ? (
                <div>
                  <strong style={{ color: '#065f46', fontSize: 15 }}>{selectedFile.name}</strong>
                  <div className="muted-sm" style={{ marginTop: 4 }}>
                    {(selectedFile.size / 1024).toFixed(1)} KB · Click or drop another file to replace
                  </div>
                </div>
              ) : (
                <div>
                  <strong style={{ color: '#0f172a', fontSize: 15 }}>
                    Drag &amp; drop your resume here, or click to browse
                  </strong>
                  <div className="muted-sm" style={{ marginTop: 4 }}>
                    Supports PDF, DOCX, TXT, or Markdown
                  </div>
                </div>
              )}
            </div>

            <div
              style={{
                background: 'var(--mint-soft)',
                border: '1px solid rgba(0, 204, 136, 0.35)',
                borderRadius: 12,
                padding: '10px 14px',
                fontSize: 12.5,
                color: 'var(--mint-dark)',
                lineHeight: 1.45,
              }}
            >
              <strong>Runs in the background:</strong> Clicking <strong>Upload &amp; Get Started</strong>{' '}
              closes this popup right away so you can explore the app while we parse your resume into
              your Profile and Resume Library.
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6, gap: 10 }}>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => setStep(1)}
              >
                ← Back
              </button>
              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() => void finishOnboarding(false)}
                  data-testid="onboarding-step2-skip"
                >
                  Skip for now
                </button>
                <button
                  type="button"
                  className="btn btn-mint"
                  disabled={busy || !selectedFile}
                  onClick={() => void finishOnboarding(true)}
                  data-testid="onboarding-finish-btn"
                >
                  {busy ? 'Parsing Resume...' : 'Upload & Get Started'}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
