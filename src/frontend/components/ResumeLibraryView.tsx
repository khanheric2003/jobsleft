import React, { useCallback, useEffect, useState } from 'react';
import type { BaseResumeRecord } from '../../shared/types.js';
import { apiClient } from '../api/client.js';
import { BaseResumeEditor } from './BaseResumeEditor.js';

export type ResumeUploadStage = 'parsing' | 'analyzing';

export interface PendingResumeUpload {
  id: string;
  name: string;
  targetJobTitles: string;
  createdAt: string;
  isPrimary?: boolean;
  stage: ResumeUploadStage;
}

export interface BackgroundResumeUploadPayload {
  name?: string;
  targetJobTitles?: string;
  rawText?: string;
  fileBase64?: string;
  sourceFilename?: string;
  projectFilePath?: string;
  setPrimary?: boolean;
}

interface ResumeLibraryViewProps {
  onLibraryChanged?: () => Promise<void> | void;
  pendingUploads?: PendingResumeUpload[];
  refreshTrigger?: number;
  onStartBackgroundUpload?: (payload: BackgroundResumeUploadPayload) => void;
}

function formatRelativeDate(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 2) return 'Just now';
  if (mins < 60) return `${mins} mins ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hours ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days} days ago`;
  return new Date(iso).toLocaleDateString();
}

export const ResumeLibraryView: React.FC<ResumeLibraryViewProps> = ({
  onLibraryChanged,
  pendingUploads = [],
  refreshTrigger = 0,
  onStartBackgroundUpload,
}) => {
  const [resumes, setResumes] = useState<BaseResumeRecord[]>([]);
  const [localPendingUploads, setLocalPendingUploads] = useState<PendingResumeUpload[]>([]);
  const [editingResumeId, setEditingResumeId] = useState<string | null>(null);
  const [projectFiles, setProjectFiles] = useState<
    Array<{ folder: string; filename: string; relativePath: string }>
  >([]);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newTargets, setNewTargets] = useState('');
  const [newRawText, setNewRawText] = useState('');
  const [selectedProjectFile, setSelectedProjectFile] = useState('');
  const [uploadedFilename, setUploadedFilename] = useState('');
  const [uploadedFileBase64, setUploadedFileBase64] = useState('');
  const [setPrimaryOnAdd, setSetPrimaryOnAdd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadLibrary = useCallback(async () => {
    try {
      const res = await apiClient.listBaseResumes();
      setResumes(res.resumes);
      setProjectFiles(res.projectFiles);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load resume library');
    }
  }, []);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary, refreshTrigger]);

  async function handleFileInput(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadedFilename(file.name);
    if (!newName.trim()) {
      setNewName(file.name.replace(/\.[^.]+$/, ''));
    }
    if (/\.(txt|md|json)$/i.test(file.name)) {
      const text = await file.text();
      setNewRawText(text);
      setUploadedFileBase64('');
    } else {
      // Read PDF / DOCX binary as base64 so backend extracts & parses all sections
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(file);
      });
      setUploadedFileBase64(dataUrl);
    }
  }

  async function handleAddResume(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const displayName =
      newName.trim() ||
      uploadedFilename.replace(/\.[^.]+$/, '') ||
      selectedProjectFile.split('/').pop()?.replace(/\.[^.]+$/, '') ||
      'Uploaded Resume';

    const payload: BackgroundResumeUploadPayload = {
      name: newName.trim() || undefined,
      targetJobTitles: newTargets.trim() || undefined,
      rawText: newRawText.trim() || undefined,
      fileBase64: uploadedFileBase64 || undefined,
      sourceFilename: uploadedFilename || undefined,
      projectFilePath: selectedProjectFile || undefined,
      setPrimary: setPrimaryOnAdd,
    };

    // Preferred path: run upload/parsing in the background via App.tsx so user can keep navigating
    if (onStartBackgroundUpload) {
      setShowAddForm(false);
      setNewName('');
      setNewTargets('');
      setNewRawText('');
      setSelectedProjectFile('');
      setUploadedFilename('');
      setUploadedFileBase64('');
      setSetPrimaryOnAdd(false);
      onStartBackgroundUpload(payload);
      setNotice(
        `Started parsing "${displayName}" in the background — you can keep browsing while it moves from Parsing → Analyzing → Ready.`,
      );
      return;
    }

    // Fallback path if mounted standalone without App.tsx background handler
    setBusy(true);
    const pendingId = `pending_${Date.now()}`;
    setLocalPendingUploads((prev) => [
      {
        id: pendingId,
        name: displayName,
        targetJobTitles: newTargets.trim(),
        createdAt: new Date().toISOString(),
        isPrimary: setPrimaryOnAdd,
        stage: 'parsing',
      },
      ...prev,
    ]);
    const stageTimer = window.setTimeout(() => {
      setLocalPendingUploads((prev) =>
        prev.map((p) => (p.id === pendingId ? { ...p, stage: 'analyzing' } : p)),
      );
    }, 1200);
    try {
      const res = await apiClient.addBaseResume(payload);
      await loadLibrary();
      if (onLibraryChanged) await onLibraryChanged();
      setShowAddForm(false);
      setNewName('');
      setNewTargets('');
      setNewRawText('');
      setSelectedProjectFile('');
      setUploadedFilename('');
      setUploadedFileBase64('');
      setSetPrimaryOnAdd(false);
      const stats = res.parsedStats;
      const engine =
        res.parsedBy === 'ollama'
          ? 'AI (Ollama)'
          : res.parsedBy === 'deterministic'
            ? 'Local Parser'
            : '';
      setNotice(
        stats
          ? `Scanned & saved "${res.resume.name}"${engine ? ` via ${engine}` : ''} (${stats.experienceCount} experience, ${stats.projectsCount} projects, ${stats.skillsCount} skills, ${stats.educationCount} education).`
          : `Added "${res.resume.name}" to your Resume Library.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add resume');
    } finally {
      window.clearTimeout(stageTimer);
      setLocalPendingUploads((prev) => prev.filter((p) => p.id !== pendingId));
      setBusy(false);
    }
  }

  async function handleSetPrimary(id: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await apiClient.setPrimaryBaseResume(id);
      setResumes(res.resumes);
      if (onLibraryChanged) await onLibraryChanged();
      setNotice('Updated primary resume and recomputed job match scores.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to set primary resume');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await apiClient.deleteBaseResume(id);
      setResumes(res.resumes);
      if (onLibraryChanged) await onLibraryChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete resume');
    } finally {
      setBusy(false);
    }
  }

  const activeEditingResume = editingResumeId
    ? resumes.find((r) => r.id === editingResumeId) ?? null
    : null;

  if (activeEditingResume) {
    return (
      <BaseResumeEditor
        key={activeEditingResume.id}
        resume={activeEditingResume}
        canDelete={resumes.length > 1}
        onBack={() => setEditingResumeId(null)}
        onSaved={async (_updated, allResumes) => {
          setResumes(allResumes);
          if (onLibraryChanged) await onLibraryChanged();
        }}
        onSetPrimary={async (id) => {
          await handleSetPrimary(id);
        }}
        onDeleted={async (id) => {
          await handleDelete(id);
          setEditingResumeId(null);
        }}
      />
    );
  }

  return (
    <section className="card resume-library-card" data-testid="resume-library-view">
      <div className="row-between" style={{ marginBottom: 14 }}>
        <div className="row-wrap">
          <span className="resume-hex-badge" aria-hidden="true">
            A
          </span>
          <strong>
            You have {resumes.length} resume{resumes.length === 1 ? '' : 's'} saved.
          </strong>
        </div>
        <button
          type="button"
          className="btn btn-mint btn-sm"
          onClick={() => setShowAddForm((prev) => !prev)}
          data-testid="add-base-resume-btn"
        >
          {showAddForm ? 'Close' : '+ Add Resume'}
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      {showAddForm && (
        <form onSubmit={(e) => void handleAddResume(e)} className="subcard stack-sm" style={{ marginBottom: 16 }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: 12,
              alignItems: 'end',
            }}
          >
            <label className="field" style={{ margin: 0 }}>
              <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                Resume Name
              </span>
              <input
                type="text"
                placeholder="e.g. Financial_Analyst_Resume_2026"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                style={{ width: '100%', height: 38 }}
              />
            </label>
            <label className="field" style={{ margin: 0 }}>
              <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                Target Job Titles
              </span>
              <input
                type="text"
                placeholder="e.g. Financial Analyst, Business Analyst"
                value={newTargets}
                onChange={(e) => setNewTargets(e.target.value)}
                style={{ width: '100%', height: 38 }}
              />
            </label>
            <label className="field" style={{ margin: 0 }}>
              <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                Upload File (.pdf, .docx, .txt, .md)
              </span>
              <input
                type="file"
                accept=".pdf,.txt,.md,.json,.docx"
                onChange={(e) => void handleFileInput(e)}
                style={{ width: '100%', height: 38, padding: '6px 10px', lineHeight: '24px' }}
              />
            </label>
            {projectFiles.length > 0 && (
              <label className="field" style={{ margin: 0 }}>
                <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  Import From Project Folder
                </span>
                <select
                  value={selectedProjectFile}
                  style={{ width: '100%', height: 38 }}
                  onChange={(e) => {
                    setSelectedProjectFile(e.target.value);
                    if (e.target.value && !newName.trim()) {
                      const base = e.target.value.split('/').pop()?.replace(/\.[^.]+$/, '') ?? '';
                      setNewName(base);
                    }
                  }}
                >
                  <option value="">Select a project file...</option>
                  {projectFiles.map((f) => (
                    <option key={f.relativePath} value={f.relativePath}>
                      {f.relativePath}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <label className="field">
            <span>Optional Resume Text (paste to extract keywords)</span>
            <textarea
              rows={3}
              placeholder="Paste text or leave blank to clone your current Master Resume sections..."
              value={newRawText}
              onChange={(e) => setNewRawText(e.target.value)}
            />
          </label>
          <div className="row-between">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={setPrimaryOnAdd}
                onChange={(e) => setSetPrimaryOnAdd(e.target.checked)}
              />
              <span>Set as ★ PRIMARY resume</span>
            </label>
            <button type="submit" className="btn btn-mint btn-sm" disabled={busy}>
              {busy ? 'Saving...' : 'Save to Resume Library'}
            </button>
          </div>
        </form>
      )}

      <div style={{ overflowX: 'auto' }}>
        <table className="tracker-table resume-library-table">
          <thead>
            <tr>
              <th>Resume</th>
              <th>Status</th>
              <th>Target Job Title</th>
              <th>Last Modified</th>
              <th>Created</th>
              <th style={{ textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {[...pendingUploads, ...localPendingUploads].map((pending) => (
              <tr
                key={pending.id}
                data-testid={`pending-resume-row-${pending.id}`}
                style={{ opacity: 0.9, background: '#f8fafc' }}
              >
                <td>
                  <div className="row-wrap">
                    <span className="resume-hex-badge">A</span>
                    <span style={{ fontWeight: 700, color: '#0f172a' }}>{pending.name}</span>
                    {pending.isPrimary && <span className="pill pill-mint-soft">★ PRIMARY</span>}
                  </div>
                </td>
                <td>
                  {pending.stage === 'analyzing' ? (
                    <span
                      className="pill"
                      style={{ background: '#e0f2fe', color: '#0369a1', fontWeight: 700 }}
                    >
                      Analyzing
                    </span>
                  ) : (
                    <span className="pill pill-warn-soft">Parsing</span>
                  )}
                </td>
                <td className="muted-sm">{pending.targetJobTitles || '—'}</td>
                <td className="muted-sm">{formatRelativeDate(pending.createdAt)}</td>
                <td className="muted-sm">{formatRelativeDate(pending.createdAt)}</td>
                <td style={{ textAlign: 'right' }}>
                  <span className="muted-sm" style={{ fontSize: 12 }}>
                    {pending.stage === 'analyzing' ? 'Analyzing sections...' : 'Parsing document...'}
                  </span>
                </td>
              </tr>
            ))}
            {resumes.map((r) => (
              <tr
                key={r.id}
                className="resume-library-row-clickable"
                onClick={() => setEditingResumeId(r.id)}
                data-testid={`base-resume-row-${r.id}`}
              >
                <td>
                  <div className="row-wrap">
                    <span className="resume-hex-badge">A</span>
                    <button
                      type="button"
                      className="resume-row-title-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingResumeId(r.id);
                      }}
                    >
                      {r.name}
                    </button>
                    {r.isPrimary && <span className="pill pill-mint-soft">★ PRIMARY</span>}
                  </div>
                </td>
                <td>
                  <span className="pill pill-mint-soft">Ready</span>
                </td>
                <td className="muted-sm">{r.targetJobTitles || '—'}</td>
                <td className="muted-sm">{formatRelativeDate(r.updatedAt)}</td>
                <td className="muted-sm">{formatRelativeDate(r.createdAt)}</td>
                <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                  <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={busy}
                      onClick={() => setEditingResumeId(r.id)}
                    >
                      Edit
                    </button>
                    {!r.isPrimary && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={busy}
                        onClick={() => void handleSetPrimary(r.id)}
                      >
                        Set Primary
                      </button>
                    )}
                    {resumes.length > 1 && (
                      <button
                        type="button"
                        className="btn btn-danger-outline btn-sm"
                        disabled={busy}
                        onClick={() => void handleDelete(r.id)}
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
};
