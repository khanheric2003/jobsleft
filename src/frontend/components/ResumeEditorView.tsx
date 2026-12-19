import React, { useEffect, useMemo, useState } from 'react';
import { cloneResumeSections, dedupeKeywords } from '../../shared/constants.js';
import type {
  AuditSeverity,
  BaseResumeRecord,
  EducationItem,
  ExperienceItem,
  JobPosting,
  ProjectItem,
  ResumeAuditIssue,
  ResumeAuditReport,
  ResumeSections,
  ResumeStyleConfig,
  SuggestedSectionEdit,
  TailoredResume,
} from '../../shared/types.js';
import { resolveJobApplyUrl } from '../../shared/url-helper.js';
import { apiClient } from '../api/client.js';
import { ColumnsIcon, EyeIcon, SparkleIcon, TargetIcon } from './Icons.js';
import { OllamaChatPanel } from './OllamaChatPanel.js';
import { DEFAULT_RESUME_STYLE_CONFIG, ResumeStylePanel } from './ResumeStylePanel.js';

interface ResumeEditorViewProps {
  jobs: JobPosting[];
  selectedJobId: string | null;
  onSelectJobId: (jobId: string) => void;
  onTailoredResumeChanged?: () => Promise<void> | void;
}

function makeItemId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export const ResumeEditorView: React.FC<ResumeEditorViewProps> = ({
  jobs,
  selectedJobId,
  onSelectJobId,
  onTailoredResumeChanged,
}) => {
  const effectiveJobId = selectedJobId || jobs[0]?.id || '';

  const [tailoredResume, setTailoredResume] = useState<TailoredResume | null>(null);
  const [draftSections, setDraftSections] = useState<ResumeSections | null>(null);
  const [skillsText, setSkillsText] = useState('');
  const [certificationsText, setCertificationsText] = useState('');
  const [saveNote, setSaveNote] = useState('');
  const [exportVersion, setExportVersion] = useState<number | undefined>(undefined);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveBanner, setSaveBanner] = useState<string | null>(null);
  const [skillInsertMode, setSkillInsertMode] = useState<
    'skills-only' | 'skills-and-experience' | 'skills-and-projects'
  >('skills-and-experience');
  const [selectedMissingSkills, setSelectedMissingSkills] = useState<string[]>([]);
  const [applyingBatchSkills, setApplyingBatchSkills] = useState(false);
  const [auditReport, setAuditReport] = useState<ResumeAuditReport | null>(null);
  const [baselineScore, setBaselineScore] = useState<number | null>(null);
  const [auditing, setAuditing] = useState(false);
  const [fixingIssueId, setFixingIssueId] = useState<string | null>(null);
  const [auditSeverityFilter, setAuditSeverityFilter] = useState<AuditSeverity | 'all' | null>(null);
  const [styleConfig, setStyleConfig] = useState<ResumeStyleConfig>(DEFAULT_RESUME_STYLE_CONFIG);
  const [editorModeTab, setEditorModeTab] = useState<'editor' | 'style' | 'ollama'>('editor');
  const [showPdfCompare, setShowPdfCompare] = useState(false);
  const [comparePrevVersion, setComparePrevVersion] = useState<number>(1);
  const [livePdfUrl, setLivePdfUrl] = useState<string | null>(null);
  const [compareHighlightedPdfUrl, setCompareHighlightedPdfUrl] = useState<string | null>(null);
  const [renderingPreview, setRenderingPreview] = useState(false);
  const [baseResumes, setBaseResumes] = useState<BaseResumeRecord[]>([]);
  const [selectedBaseId, setSelectedBaseId] = useState('');
  const [loadingBase, setLoadingBase] = useState(false);

  useEffect(() => {
    void apiClient
      .listBaseResumes()
      .then((res) => {
        setBaseResumes(res.resumes);
        const primary = res.resumes.find((r) => r.isPrimary) ?? res.resumes[0];
        if (primary) setSelectedBaseId(primary.id);
      })
      .catch(() => undefined);
  }, []);

  async function handleLoadFromBaseResume(baseId: string) {
    if (!effectiveJobId || !baseId) return;
    setSelectedBaseId(baseId);
    setLoadingBase(true);
    setError(null);
    try {
      const res = await apiClient.loadTailoredFromBase(effectiveJobId, baseId);
      syncDraftFromResume(res.tailoredResume);
      setSaveBanner(`Loaded base resume into editor as v${res.tailoredResume.version}.`);
      if (onTailoredResumeChanged) await onTailoredResumeChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load base resume');
    } finally {
      setLoadingBase(false);
    }
  }

  const selectedJob = useMemo(
    () => jobs.find((j) => j.id === effectiveJobId) ?? null,
    [jobs, effectiveJobId],
  );

  function syncDraftFromResume(tr: TailoredResume) {
    const cloned = cloneResumeSections(tr.sections);
    setTailoredResume(tr);
    setDraftSections(cloned);
    setSkillsText(cloned.skills.join(', '));
    setCertificationsText(cloned.certifications.join('\n'));
    setExportVersion(tr.version);
    setHasUnsavedChanges(false);
  }

  useEffect(() => {
    if (!effectiveJobId) {
      setTailoredResume(null);
      setDraftSections(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setSaveBanner(null);

    apiClient
      .getTailoredResume(effectiveJobId)
      .then((res) => {
        if (!cancelled) {
          syncDraftFromResume(res.tailoredResume);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load tailored resume');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [effectiveJobId]);

  useEffect(() => {
    if (!draftSections || !effectiveJobId) return;
    const controller = new AbortController();
    let activeUrl: string | null = null;

    const timer = window.setTimeout(() => {
      setRenderingPreview(true);
      fetch('/api/resumes/preview-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          jobId: effectiveJobId,
          version: exportVersion ?? tailoredResume?.version ?? 1,
          sections: draftSections,
          styleConfig,
        }),
      })
        .then(async (res) => {
          if (!res.ok) return;
          const blob = await res.blob();
          activeUrl = URL.createObjectURL(blob);
          setLivePdfUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return activeUrl;
          });
        })
        .catch(() => {
          // Ignore aborted preview requests while typing/dragging sliders
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setRenderingPreview(false);
          }
        });
    }, 320);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [draftSections, styleConfig, effectiveJobId, exportVersion, tailoredResume?.version]);

  // Render change-highlighted PDF for Compare Prev vs New PDF modal
  useEffect(() => {
    if (!showPdfCompare || !draftSections || !effectiveJobId || !tailoredResume) return;
    const prevSnapshot = tailoredResume.versions.find((v) => v.version === comparePrevVersion);
    const diffBaseSections = prevSnapshot?.sections;
    const controller = new AbortController();

    const timer = window.setTimeout(() => {
      fetch('/api/resumes/preview-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          jobId: effectiveJobId,
          version: exportVersion ?? tailoredResume.version ?? 1,
          sections: draftSections,
          diffBaseSections,
          styleConfig,
        }),
      })
        .then(async (res) => {
          if (!res.ok) return;
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          setCompareHighlightedPdfUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return url;
          });
        })
        .catch(() => {});
    }, 150);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    showPdfCompare,
    comparePrevVersion,
    draftSections,
    styleConfig,
    effectiveJobId,
    exportVersion,
    tailoredResume,
  ]);

  // Live debounced ATS Audit + Re-Analyze against draftSections
  useEffect(() => {
    if (!draftSections || !effectiveJobId) return;
    const timer = window.setTimeout(() => {
      setAuditing(true);
      void apiClient
        .auditResume({
          jobId: effectiveJobId,
          sections: draftSections,
          styleConfig,
        })
        .then((res) => {
          setAuditReport(res.audit);
          setBaselineScore((prev) => (prev === null ? res.audit.overallScore : prev));
        })
        .catch(() => undefined)
        .finally(() => setAuditing(false));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [draftSections, styleConfig, effectiveJobId]);

  useEffect(() => {
    setBaselineScore(null);
    setAuditReport(null);
    setAuditSeverityFilter(null);
  }, [effectiveJobId]);

  async function handleReAnalyzeNow() {
    if (!draftSections || !effectiveJobId) return;
    setAuditing(true);
    setError(null);
    try {
      const res = await apiClient.auditResume({
        jobId: effectiveJobId,
        sections: draftSections,
        styleConfig,
      });
      setAuditReport(res.audit);
      if (baselineScore === null) setBaselineScore(res.audit.overallScore);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Re-Analyze failed');
    } finally {
      setAuditing(false);
    }
  }

  async function handleApplyAuditFix(issue: ResumeAuditIssue) {
    if (!draftSections || !effectiveJobId) return;
    setFixingIssueId(issue.id);
    setError(null);
    try {
      const res = await apiClient.applyAuditAiFix({
        jobId: effectiveJobId,
        sections: draftSections,
        issue,
        styleConfig,
      });
      setDraftSections(res.updatedSections);
      setSkillsText(res.updatedSections.skills.join(', '));
      setCertificationsText(res.updatedSections.certifications.join('\n'));
      setAuditReport(res.audit);
      setHasUnsavedChanges(true);
      setSaveBanner(
        res.warning
          ? `${res.rationale} (${res.warning})`
          : `${res.rationale} Review the live PDF & click "Save Changes".`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI Fix failed');
    } finally {
      setFixingIssueId(null);
    }
  }

  function toggleMissingSkillSelection(skill: string) {
    setSelectedMissingSkills((prev) =>
      prev.includes(skill) ? prev.filter((s) => s !== skill) : [...prev, skill],
    );
  }

  async function handleApproveSelectedSkills() {
    if (!draftSections || !effectiveJobId || selectedMissingSkills.length === 0) return;
    setError(null);

    const existingLower = new Set(draftSections.skills.map((s) => s.trim().toLowerCase()));
    const newSkills = selectedMissingSkills.filter((s) => !existingLower.has(s.trim().toLowerCase()));
    const updatedSkills = [...draftSections.skills, ...newSkills];
    const approvedList = [...selectedMissingSkills];

    setSkillsText(updatedSkills.join(', '));
    updateDraft((prev) => ({
      ...prev,
      skills: updatedSkills,
    }));
    setSelectedMissingSkills([]);

    if (skillInsertMode === 'skills-only') {
      setSaveBanner(
        `Added ${approvedList.length} skill(s) (${approvedList.join(', ')}) to Skills section. Click "Save Changes" to update PDF preview & exports.`,
      );
      return;
    }

    setApplyingBatchSkills(true);
    const targetSection = skillInsertMode === 'skills-and-projects' ? 'projects' : 'experience';
    const targetLabel = targetSection === 'projects' ? 'Projects' : 'Experience';
    setSaveBanner(
      `Added ${approvedList.join(', ')} to Skills. Rewriting best-fitting ${targetLabel} bullets with Ollama...`,
    );
    try {
      const res = await apiClient.chatTailorResume(effectiveJobId, {
        targetSection,
        instruction: `Incorporate ALL of these approved missing ATS skills into the most relevant ${targetLabel.toLowerCase()} bullet points: ${approvedList.join(', ')}. Keep the exact same resume format, structure, names, dates, and truthful achievements while naturally weaving these keywords into the best-fitting bullets for the ${selectedJob?.title ?? 'target'} role.`,
      });
      setTailoredResume(res.tailoredResume);
      if (res.suggestion) {
        handleAdjustInEditor(res.suggestion);
        setSkillsText(updatedSkills.join(', '));
        setDraftSections((prev) => (prev ? { ...prev, skills: updatedSkills } : prev));
        setHasUnsavedChanges(true);
      }
      setSaveBanner(
        res.fallbackUsed
          ? `Added ${approvedList.length} skill(s) to Skills and updated ${targetLabel} using local fallback (Ollama offline). Review & click "Save Changes".`
          : `Added ${approvedList.length} skill(s) to Skills and rewrote best-fitting ${targetLabel} bullets with Ollama. Review & click "Save Changes".`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to rewrite ${targetLabel.toLowerCase()} for selected skills`);
    } finally {
      setApplyingBatchSkills(false);
    }
  }

  const atsJobSkills = useMemo(() => {
    if (!selectedJob) return { missing: [] as string[], matched: [] as string[] };
    const currentSkillsLower = new Set(
      (draftSections?.skills ?? []).map((s) => s.trim().toLowerCase()),
    );
    const currentTextLower = [
      draftSections?.summary ?? '',
      ...(draftSections?.skills ?? []),
      ...(draftSections?.experience ?? []).flatMap((e) => [e.role, e.company, ...e.bullets]),
    ]
      .join(' ')
      .toLowerCase();

    const allTargetSkills = dedupeKeywords([
      ...(selectedJob.structuredDetails?.matchedSkillTags ?? []),
      ...(selectedJob.structuredDetails?.missingSkillTags ?? []),
      ...(selectedJob.structuredDetails?.extractedRequirements?.requiredSkills ?? []),
      ...(selectedJob.structuredDetails?.extractedRequirements?.preferredSkills ?? []),
      ...selectedJob.match.missingSkills,
      ...selectedJob.match.matchedSkills,
      ...selectedJob.requiredSkills,
    ]);

    const matched: string[] = [];
    const missing: string[] = [];
    for (const skill of allTargetSkills) {
      const lower = skill.toLowerCase();
      if (currentSkillsLower.has(lower) || currentTextLower.includes(lower)) {
        matched.push(skill);
      } else {
        missing.push(skill);
      }
    }
    return { missing, matched };
  }, [selectedJob, draftSections]);

  function handleAdjustInEditor(suggestion: SuggestedSectionEdit) {
    if (!draftSections) return;

    const next = cloneResumeSections(draftSections);
    switch (suggestion.targetSection) {
      case 'summary':
        if (typeof suggestion.proposedValue === 'string') {
          next.summary = suggestion.proposedValue;
        }
        break;
      case 'skills':
        if (Array.isArray(suggestion.proposedValue)) {
          const list = suggestion.proposedValue.map((s) => String(s).trim()).filter(Boolean);
          next.skills = list;
          setSkillsText(list.join(', '));
        }
        break;
      case 'certifications':
        if (Array.isArray(suggestion.proposedValue)) {
          const list = suggestion.proposedValue.map((s) => String(s).trim()).filter(Boolean);
          next.certifications = list;
          setCertificationsText(list.join('\n'));
        }
        break;
      case 'experience':
        if (Array.isArray(suggestion.proposedValue)) {
          next.experience = suggestion.proposedValue as ExperienceItem[];
        }
        break;
      case 'education':
        if (Array.isArray(suggestion.proposedValue)) {
          next.education = suggestion.proposedValue as EducationItem[];
        }
        break;
      case 'projects':
        if (Array.isArray(suggestion.proposedValue)) {
          next.projects = suggestion.proposedValue as ProjectItem[];
        }
        break;
    }

    setDraftSections(next);
    setHasUnsavedChanges(true);
    setSaveBanner(
      `Loaded suggested "${suggestion.targetSection}" into draft editor. Edit as needed and click "Save Changes".`,
    );
  }

  async function handleSaveChanges(event: React.FormEvent) {
    event.preventDefault();
    if (!effectiveJobId || !draftSections) return;

    setSaving(true);
    setError(null);
    setSaveBanner(null);

    try {
      const normalizedSkills = skillsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const normalizedCerts = certificationsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);

      const sectionsToSave: ResumeSections = {
        ...draftSections,
        skills: normalizedSkills,
        certifications: normalizedCerts,
      };

      const res = await apiClient.saveTailoredResume(effectiveJobId, {
        sections: sectionsToSave,
        note: saveNote.trim() || 'Manual edit from dashboard',
        createNewVersion: true,
      });

      syncDraftFromResume(res.tailoredResume);
      setSaveNote('');
      setSaveBanner(`Saved tailored resume as v${res.tailoredResume.version}.`);
      if (onTailoredResumeChanged) {
        await onTailoredResumeChanged();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save tailored resume');
    } finally {
      setSaving(false);
    }
  }

  function updateDraft(updater: (prev: ResumeSections) => ResumeSections) {
    setDraftSections((prev) => {
      if (!prev) return prev;
      return updater(prev);
    });
    setHasUnsavedChanges(true);
  }

  if (jobs.length === 0) {
    return (
      <div className="card empty-state">
        <h2>Resume Editor &amp; Ollama Chat</h2>
        <p className="muted">
          No jobs loaded yet. Go to <strong>Jobs &amp; Discovery</strong> and discover or submit a
          job first so you can tailor a resume for it.
        </p>
      </div>
    );
  }

  return (
    <div className="view-stack">
      <section className="card">
        <div className="editor-toolbar">
          <label className="field field-grow">
            <span>Tailoring Resume For Job</span>
            <select
              data-testid="resume-job-select"
              value={effectiveJobId}
              onChange={(e) => onSelectJobId(e.target.value)}
            >
              {jobs.map((job) => (
                <option key={job.id} value={job.id}>
                  {job.title} — {job.company} ({job.match.score}/100)
                </option>
              ))}
            </select>
          </label>

          {tailoredResume && (
            <div className="resume-toolbar-stack" style={{ width: '100%' }}>
              <div className="toolbar-field-row">
                <label className="field">
                  <span className="row-wrap">
                    <span>Export Version</span>
                    <span className="version-badge badge-version" data-testid="resume-version-badge">
                      v{tailoredResume.version}
                    </span>
                  </span>
                  <select
                    data-testid="export-version-select"
                    value={exportVersion ?? tailoredResume.version}
                    onChange={(e) => setExportVersion(Number(e.target.value))}
                  >
                    {tailoredResume.versions.map((ver) => (
                      <option key={ver.version} value={ver.version}>
                        v{ver.version} ({new Date(ver.savedAt).toLocaleTimeString()})
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {baseResumes.length > 0 && (
                <div className="toolbar-field-row">
                  <label className="field">
                    <span>Base Resume</span>
                    <select
                      data-testid="base-resume-select"
                      value={selectedBaseId}
                      disabled={loadingBase}
                      onChange={(e) => void handleLoadFromBaseResume(e.target.value)}
                    >
                      {baseResumes.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} {b.isPrimary ? '(Primary)' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}

              <div className="export-buttons">
                <button
                  type="button"
                  className={`btn btn-sm ${showPdfCompare ? 'btn-mint' : 'btn-secondary'}`}
                  data-testid="toggle-pdf-compare-btn"
                  onClick={() => {
                    setShowPdfCompare((prev) => !prev);
                    if (tailoredResume.version > 1) {
                      setComparePrevVersion(tailoredResume.version - 1);
                    } else {
                      setComparePrevVersion(1);
                    }
                  }}
                >
                  <ColumnsIcon size={14} />
                  <span>{showPdfCompare ? 'Back to Live Preview' : 'Compare Prev vs New PDF'}</span>
                </button>
                <a
                  className="btn btn-secondary btn-sm"
                  data-testid="export-pdf-btn"
                  href={apiClient.getResumeExportUrl(
                    effectiveJobId,
                    'pdf',
                    exportVersion ?? tailoredResume.version,
                    {
                      style: styleConfig.presetStyle,
                      embeddedLinks: styleConfig.embeddedLinks,
                      styleConfig,
                    },
                  )}
                  download
                >
                  Export PDF
                </a>
                <a
                  className="btn btn-secondary btn-sm"
                  data-testid="export-docx-btn"
                  href={apiClient.getResumeExportUrl(
                    effectiveJobId,
                    'docx',
                    exportVersion ?? tailoredResume.version,
                  )}
                  download
                >
                  Export DOCX
                </a>
                <a
                  className="btn btn-secondary btn-sm"
                  data-testid="export-txt-btn"
                  href={apiClient.getResumeExportUrl(
                    effectiveJobId,
                    'txt',
                    exportVersion ?? tailoredResume.version,
                  )}
                  download
                >
                  Export TXT
                </a>
                {selectedJob && (
                  <a
                    className="btn btn-mint btn-sm"
                    data-testid="resume-apply-now-btn"
                    href={resolveJobApplyUrl(selectedJob, window.location.origin)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Apply Now ↗
                  </a>
                )}
              </div>
            </div>
          )}
        </div>

        {selectedJob && (
          <div className="job-context-strip">
            <span>
              <strong>Target Role:</strong> {selectedJob.title} at {selectedJob.company}
            </span>
            {selectedJob.match.missingSkills.length > 0 && (
              <span>
                <strong>Missing Skills:</strong>{' '}
                {selectedJob.match.missingSkills.join(', ')}
              </span>
            )}
          </div>
        )}
      </section>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      {saveBanner && (
        <div className="alert alert-success" role="status" data-testid="resume-save-banner">
          {saveBanner}
        </div>
      )}

      {loading && (
        <div className="card">
          <p className="muted">Loading tailored resume...</p>
        </div>
      )}

      {/* Full-Width ATS Missing Skills + Live Audit & Re-Analyze Box */}
      {!loading && tailoredResume && draftSections && selectedJob && (
        <section className="card ats-skills-popup ats-skills-fullwidth" data-testid="ats-missing-skills-panel">
          {auditReport && (
            <div className="ats-audit-bar" data-testid="ats-audit-bar">
              <div className="row-wrap">
                <div className="ats-live-score-chip">
                  <strong>{auditReport.overallScore}%</strong>
                  <span className="muted-sm">{auditReport.tier}</span>
                  {baselineScore !== null && auditReport.overallScore !== baselineScore && (
                    <span
                      className={`score-delta-badge ${
                        auditReport.overallScore > baselineScore ? 'delta-up' : 'delta-down'
                      }`}
                    >
                      {auditReport.overallScore > baselineScore ? '+' : ''}
                      {auditReport.overallScore - baselineScore}%
                    </span>
                  )}
                </div>
                <span className="muted-sm">
                  Skills {auditReport.dimensions.skills}% · Exp {auditReport.dimensions.experienceLevel}% · Edu {auditReport.dimensions.educationMatch}% · Bullets {auditReport.dimensions.bulletAlignment}% · ~{auditReport.estimatedPages}p
                </span>
              </div>

              <div className="row-wrap">
                <button
                  type="button"
                  className={`audit-pill audit-pill-urgent ${auditSeverityFilter === 'urgent' ? 'active' : ''}`}
                  onClick={() =>
                    setAuditSeverityFilter((prev) => (prev === 'urgent' ? null : 'urgent'))
                  }
                  data-testid="audit-urgent-btn"
                >
                  <strong>{auditReport.urgentCount}</strong> URGENT FIX
                </button>
                <button
                  type="button"
                  className={`audit-pill audit-pill-critical ${auditSeverityFilter === 'critical' ? 'active' : ''}`}
                  onClick={() =>
                    setAuditSeverityFilter((prev) => (prev === 'critical' ? null : 'critical'))
                  }
                  data-testid="audit-critical-btn"
                >
                  <strong>{auditReport.criticalCount}</strong> CRITICAL FIX
                </button>
                <button
                  type="button"
                  className={`audit-pill audit-pill-optional ${auditSeverityFilter === 'optional' ? 'active' : ''}`}
                  onClick={() =>
                    setAuditSeverityFilter((prev) => (prev === 'optional' ? null : 'optional'))
                  }
                  data-testid="audit-optional-btn"
                >
                  <strong>{auditReport.optionalCount}</strong> OPTIONAL FIX
                </button>
                <button
                  type="button"
                  className="btn btn-dark btn-sm"
                  disabled={auditing}
                  onClick={() => void handleReAnalyzeNow()}
                  data-testid="reanalyze-ats-btn"
                >
                  {auditing ? 'Analyzing...' : '↻ Re-Analyze'}
                </button>
              </div>
            </div>
          )}

          {auditReport && auditSeverityFilter && (
            <div className="audit-drawer" data-testid="audit-issues-drawer">
              <div className="row-between" style={{ marginBottom: 8 }}>
                <strong style={{ fontSize: 13 }}>
                  {auditSeverityFilter.toUpperCase()} Diagnostics (Experience, Projects &amp; Summary)
                </strong>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setAuditSeverityFilter(null)}
                >
                  Hide ✕
                </button>
              </div>
              {(() => {
                const filtered = auditReport.issues.filter(
                  (i) => auditSeverityFilter === 'all' || i.severity === auditSeverityFilter,
                );
                if (filtered.length === 0) {
                  return <div className="muted-sm">No {auditSeverityFilter} issues detected — great job!</div>;
                }
                return (
                  <div className="stack-xs">
                    {filtered.map((issue) => (
                      <div key={issue.id} className="audit-issue-row">
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="row-wrap" style={{ gap: 6 }}>
                            <span className={`audit-dot audit-dot-${issue.severity}`} />
                            <strong style={{ fontSize: 13 }}>{issue.title}</strong>
                            <span className="pill pill-neutral-soft">{issue.section}</span>
                          </div>
                          <div className="muted-sm" style={{ marginTop: 2 }}>
                            {issue.detail}
                          </div>
                          {issue.currentText && (
                            <div className="audit-current-quote">“{issue.currentText}”</div>
                          )}
                        </div>
                        {issue.canAiFix && (
                          <button
                            type="button"
                            className="btn btn-mint btn-sm"
                            disabled={fixingIssueId !== null}
                            onClick={() => void handleApplyAuditFix(issue)}
                            data-testid={`ai-fix-${issue.id}`}
                          >
                            <SparkleIcon size={13} />{' '}
                            {fixingIssueId === issue.id ? 'Fixing...' : 'AI Fix'}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
          )}

          <div className="row-between" style={{ marginBottom: 10 }}>
            <div className="row-wrap">
              <h3 style={{ margin: 0 }} className="meta-icon-item">
                <TargetIcon size={16} />
                <span>ATS Missing Skills</span>
              </h3>
              <span className="pill pill-warn-soft">
                {atsJobSkills.missing.length} missing
              </span>
              <span className="pill pill-mint-soft">
                {atsJobSkills.matched.length} covered
              </span>
            </div>

            <div className="ats-mode-switch ats-mode-inline" role="radiogroup" aria-label="Skill insertion mode">
              <button
                type="button"
                className={`ats-mode-btn ${skillInsertMode === 'skills-only' ? 'active' : ''}`}
                onClick={() => setSkillInsertMode('skills-only')}
                data-testid="ats-mode-skills-only"
              >
                Skills Only
              </button>
              <button
                type="button"
                className={`ats-mode-btn ${skillInsertMode === 'skills-and-experience' ? 'active' : ''}`}
                onClick={() => setSkillInsertMode('skills-and-experience')}
                data-testid="ats-mode-skills-experience"
              >
                <span className="meta-icon-item" style={{ justifyContent: 'center' }}>
                  <SparkleIcon size={13} />
                  <span>Skills + Experience</span>
                </span>
              </button>
              <button
                type="button"
                className={`ats-mode-btn ${skillInsertMode === 'skills-and-projects' ? 'active' : ''}`}
                onClick={() => setSkillInsertMode('skills-and-projects')}
                data-testid="ats-mode-skills-projects"
              >
                <span className="meta-icon-item" style={{ justifyContent: 'center' }}>
                  <SparkleIcon size={13} />
                  <span>Skills + Projects</span>
                </span>
              </button>
            </div>
          </div>

          {atsJobSkills.missing.length > 0 ? (
            <>
              <div className="row-between" style={{ marginBottom: 8 }}>
                <span className="muted-sm">
                  Check skills to include, then click Approve to add all at once and update the live PDF:
                </span>
                <div className="row-wrap">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setSelectedMissingSkills([...atsJobSkills.missing])}
                  >
                    Select All
                  </button>
                  {selectedMissingSkills.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setSelectedMissingSkills([])}
                    >
                      Clear
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-mint btn-sm"
                    disabled={applyingBatchSkills || selectedMissingSkills.length === 0}
                    onClick={() => void handleApproveSelectedSkills()}
                    data-testid="approve-selected-skills-btn"
                  >
                    {applyingBatchSkills
                      ? 'Applying & Rewriting with Ollama...'
                      : `Approve & Apply Selected (${selectedMissingSkills.length})`}
                  </button>
                </div>
              </div>

              <div className="ats-skill-chips">
                {atsJobSkills.missing.map((skill) => {
                  const checked = selectedMissingSkills.includes(skill);
                  return (
                    <label
                      key={skill}
                      className={`ats-missing-check-pill ${checked ? 'checked' : ''}`}
                      data-testid={`check-missing-skill-${skill.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={applyingBatchSkills}
                        onChange={() => toggleMissingSkillSelection(skill)}
                      />
                      <span>{skill}</span>
                    </label>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="alert alert-success" style={{ margin: '4px 0 0' }}>
              All detected ATS skills for this job are covered in your resume!
            </div>
          )}

          {atsJobSkills.matched.length > 0 && (
            <div className="row-wrap" style={{ marginTop: 10 }}>
              <span className="muted-sm" style={{ fontWeight: 700 }}>
                Covered:
              </span>
              {atsJobSkills.matched.map((skill) => (
                <span key={skill} className="chip chip-matched">
                  ✓ {skill}
                </span>
              ))}
            </div>
          )}
        </section>
      )}

      {showPdfCompare && tailoredResume && (
        <section className="card pdf-preview-panel" data-testid="pdf-compare-panel">
          <div className="row-between" style={{ marginBottom: 12 }}>
            <div className="row-wrap">
              <ColumnsIcon size={16} />
              <h3 style={{ margin: 0 }}>Compare Previous vs. Newly Generated PDF</h3>
              <label className="field-inline">
                <span>Previous</span>
                <select
                  value={comparePrevVersion}
                  onChange={(e) => setComparePrevVersion(Number(e.target.value))}
                  data-testid="compare-prev-version-select"
                >
                  {tailoredResume.versions.map((ver) => (
                    <option key={ver.version} value={ver.version}>
                      v{ver.version} ({ver.note || 'Snapshot'})
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowPdfCompare(false)}
            >
              Close Compare ✕
            </button>
          </div>
          <div className="pdf-compare-grid">
            <div className="pdf-compare-col">
              <div className="pdf-compare-label">
                Previous Resume (v{comparePrevVersion})
              </div>
              <iframe
                key={`prev-${effectiveJobId}-${comparePrevVersion}-${JSON.stringify(styleConfig)}`}
                title="Previous Resume PDF"
                className="pdf-preview-iframe"
                src={apiClient.getResumeExportUrl(effectiveJobId, 'pdf', comparePrevVersion, {
                  style: styleConfig.presetStyle,
                  embeddedLinks: styleConfig.embeddedLinks,
                  styleConfig,
                  inline: true,
                })}
              />
            </div>
            <div className="pdf-compare-col">
              <div className="pdf-compare-label pdf-compare-label-new" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span>Newly Generated Resume (Changes Highlighted)</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, fontWeight: 600 }}>
                  <span style={{ display: 'inline-block', width: 12, height: 12, borderRadius: 3, background: '#fef08a', border: '1px solid #eab308' }} />
                  Changed / Added
                </span>
              </div>
              <iframe
                title="Newly Generated Resume PDF"
                className="pdf-preview-iframe"
                src={
                  compareHighlightedPdfUrl ||
                  livePdfUrl ||
                  apiClient.getResumeExportUrl(
                    effectiveJobId,
                    'pdf',
                    exportVersion ?? tailoredResume.version,
                    {
                      style: styleConfig.presetStyle,
                      embeddedLinks: styleConfig.embeddedLinks,
                      styleConfig,
                      inline: true,
                    },
                  )
                }
              />
            </div>
          </div>
        </section>
      )}

      {/* 2/5 Left (Editor | Style | Ollama AI) + 3/5 Right (Mandatory Always-On Live PDF Preview) */}
      {!loading && tailoredResume && draftSections && (
        <div className="editor-split-2-3">
          <div className="card editor-form">
            <div
              className="ats-mode-switch"
              style={{ gridTemplateColumns: '1fr 1fr 1fr', marginBottom: 14 }}
              role="tablist"
            >
              <button
                type="button"
                className={`ats-mode-btn ${editorModeTab === 'editor' ? 'active' : ''}`}
                onClick={() => setEditorModeTab('editor')}
                data-testid="resume-mode-editor-tab"
              >
                Editor
              </button>
              <button
                type="button"
                className={`ats-mode-btn ${editorModeTab === 'style' ? 'active' : ''}`}
                onClick={() => setEditorModeTab('style')}
                data-testid="resume-mode-style-tab"
              >
                Style
              </button>
              <button
                type="button"
                className={`ats-mode-btn ${editorModeTab === 'ollama' ? 'active' : ''}`}
                onClick={() => setEditorModeTab('ollama')}
                data-testid="resume-mode-ollama-tab"
              >
                Ollama AI
              </button>
            </div>

            {editorModeTab === 'style' ? (
              <ResumeStylePanel config={styleConfig} onChange={setStyleConfig} />
            ) : editorModeTab === 'ollama' ? (
              <OllamaChatPanel
                jobId={effectiveJobId}
                tailoredResume={tailoredResume}
                onTailoredResumeUpdated={(next) => {
                  syncDraftFromResume(next);
                  if (onTailoredResumeChanged) {
                    void onTailoredResumeChanged();
                  }
                }}
                onAdjustInEditor={handleAdjustInEditor}
              />
            ) : (
            <form onSubmit={handleSaveChanges}>
            <div className="card-header-compact">
              <div className="row-between">
                <h3>Direct Resume Editor</h3>
                {hasUnsavedChanges && (
                  <span className="badge-warning" data-testid="unsaved-draft-badge">
                    Unsaved Draft Changes
                  </span>
                )}
              </div>
              <p className="muted small">
                Modify any section below and click Save Changes to create an immutable new tailored
                version for the extension and exports.
              </p>
            </div>

            <label className="field">
              <span>Summary</span>
              <textarea
                rows={4}
                data-testid="editor-summary"
                value={draftSections.summary}
                onChange={(e) => {
                  const val = e.target.value;
                  updateDraft((prev) => ({ ...prev, summary: val }));
                }}
              />
            </label>

            <label className="field">
              <span>Skills (comma-separated)</span>
              <input
                type="text"
                data-testid="editor-skills-input"
                value={skillsText}
                onChange={(e) => {
                  const val = e.target.value;
                  setSkillsText(val);
                  const parsed = val
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean);
                  updateDraft((prev) => ({ ...prev, skills: parsed }));
                }}
              />
            </label>

            <div className="section-block">
              <div className="row-between">
                <h4>Experience</h4>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() =>
                    updateDraft((prev) => ({
                      ...prev,
                      experience: [
                        ...prev.experience,
                        {
                          id: makeItemId('exp'),
                          company: '',
                          role: '',
                          location: '',
                          startDate: '',
                          endDate: '',
                          bullets: [''],
                        },
                      ],
                    }))
                  }
                >
                  + Add Experience
                </button>
              </div>

              {draftSections.experience.map((exp, idx) => (
                <div key={exp.id || idx} className="subcard" data-testid={`editor-exp-${idx}`}>
                  <div className="form-grid">
                    <label className="field">
                      <span>Role</span>
                      <input
                        type="text"
                        value={exp.role}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateDraft((prev) => ({
                            ...prev,
                            experience: prev.experience.map((item, i) =>
                              i === idx ? { ...item, role: val } : item,
                            ),
                          }));
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>Company</span>
                      <input
                        type="text"
                        value={exp.company}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateDraft((prev) => ({
                            ...prev,
                            experience: prev.experience.map((item, i) =>
                              i === idx ? { ...item, company: val } : item,
                            ),
                          }));
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>Start Date</span>
                      <input
                        type="text"
                        value={exp.startDate}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateDraft((prev) => ({
                            ...prev,
                            experience: prev.experience.map((item, i) =>
                              i === idx ? { ...item, startDate: val } : item,
                            ),
                          }));
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>End Date</span>
                      <input
                        type="text"
                        value={exp.endDate}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateDraft((prev) => ({
                            ...prev,
                            experience: prev.experience.map((item, i) =>
                              i === idx ? { ...item, endDate: val } : item,
                            ),
                          }));
                        }}
                      />
                    </label>
                  </div>
                  <div className="form-grid">
                    <label className="field">
                      <span>Location (optional)</span>
                      <input
                        type="text"
                        value={exp.location ?? ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateDraft((prev) => ({
                            ...prev,
                            experience: prev.experience.map((item, i) =>
                              i === idx ? { ...item, location: val } : item,
                            ),
                          }));
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>Link Label (e.g. Website link, Paper link)</span>
                      <input
                        type="text"
                        placeholder="Website link"
                        value={exp.urlLabel ?? ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateDraft((prev) => ({
                            ...prev,
                            experience: prev.experience.map((item, i) =>
                              i === idx ? { ...item, urlLabel: val } : item,
                            ),
                          }));
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>Link URL (clickable embedded link)</span>
                      <input
                        type="url"
                        placeholder="https://..."
                        value={exp.url ?? ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateDraft((prev) => ({
                            ...prev,
                            experience: prev.experience.map((item, i) =>
                              i === idx ? { ...item, url: val } : item,
                            ),
                          }));
                        }}
                      />
                    </label>
                  </div>
                  <label className="field">
                    <span>Bullets (one per line)</span>
                    <textarea
                      rows={3}
                      value={exp.bullets.join('\n')}
                      onChange={(e) => {
                        const bullets = e.target.value.split('\n');
                        updateDraft((prev) => ({
                          ...prev,
                          experience: prev.experience.map((item, i) =>
                            i === idx ? { ...item, bullets } : item,
                          ),
                        }));
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn btn-danger-outline btn-sm"
                    onClick={() =>
                      updateDraft((prev) => ({
                        ...prev,
                        experience: prev.experience.filter((_, i) => i !== idx),
                      }))
                    }
                  >
                    Remove Experience
                  </button>
                </div>
              ))}
            </div>

            <div className="section-block">
              <div className="row-between">
                <h4>Projects</h4>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() =>
                    updateDraft((prev) => ({
                      ...prev,
                      projects: [
                        ...prev.projects,
                        {
                          id: makeItemId('proj'),
                          name: '',
                          description: '',
                          technologies: [],
                          url: '',
                        },
                      ],
                    }))
                  }
                >
                  + Add Project
                </button>
              </div>

              {draftSections.projects.map((proj, idx) => (
                <div key={proj.id || idx} className="subcard">
                  <div className="form-grid">
                    <label className="field">
                      <span>Project Name</span>
                      <input
                        type="text"
                        value={proj.name}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateDraft((prev) => ({
                            ...prev,
                            projects: prev.projects.map((item, i) =>
                              i === idx ? { ...item, name: val } : item,
                            ),
                          }));
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>URL (optional)</span>
                      <input
                        type="text"
                        value={proj.url ?? ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateDraft((prev) => ({
                            ...prev,
                            projects: prev.projects.map((item, i) =>
                              i === idx ? { ...item, url: val } : item,
                            ),
                          }));
                        }}
                      />
                    </label>
                  </div>
                  <div className="form-grid-2">
                    <label className="field">
                      <span>Link Label (embedded text, e.g. GitHub)</span>
                      <input
                        type="text"
                        placeholder="GitHub"
                        value={proj.urlLabel ?? ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateDraft((prev) => ({
                            ...prev,
                            projects: prev.projects.map((item, i) =>
                              i === idx ? { ...item, urlLabel: val } : item,
                            ),
                          }));
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>Association / Organization (optional)</span>
                      <input
                        type="text"
                        placeholder="e.g. University of Alberta"
                        value={proj.organization ?? ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateDraft((prev) => ({
                            ...prev,
                            projects: prev.projects.map((item, i) =>
                              i === idx ? { ...item, organization: val } : item,
                            ),
                          }));
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>Start Date</span>
                      <input
                        type="text"
                        placeholder="e.g. Jan 2024"
                        value={proj.startDate ?? ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateDraft((prev) => ({
                            ...prev,
                            projects: prev.projects.map((item, i) =>
                              i === idx ? { ...item, startDate: val } : item,
                            ),
                          }));
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>End Date</span>
                      <input
                        type="text"
                        placeholder="e.g. Sep 2025 or Present"
                        value={proj.endDate ?? ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateDraft((prev) => ({
                            ...prev,
                            projects: prev.projects.map((item, i) =>
                              i === idx ? { ...item, endDate: val } : item,
                            ),
                          }));
                        }}
                      />
                    </label>
                  </div>
                  <label className="field">
                    <span>Technologies (comma-separated)</span>
                    <input
                      type="text"
                      value={proj.technologies.join(', ')}
                      onChange={(e) => {
                        const technologies = e.target.value
                          .split(',')
                          .map((s) => s.trim())
                          .filter(Boolean);
                        updateDraft((prev) => ({
                          ...prev,
                          projects: prev.projects.map((item, i) =>
                            i === idx ? { ...item, technologies } : item,
                          ),
                        }));
                      }}
                    />
                  </label>
                  <label className="field">
                    <span>Description</span>
                    <textarea
                      rows={2}
                      value={proj.description}
                      onChange={(e) => {
                        const val = e.target.value;
                        updateDraft((prev) => ({
                          ...prev,
                          projects: prev.projects.map((item, i) =>
                            i === idx ? { ...item, description: val } : item,
                          ),
                        }));
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn btn-danger-outline btn-sm"
                    onClick={() =>
                      updateDraft((prev) => ({
                        ...prev,
                        projects: prev.projects.filter((_, i) => i !== idx),
                      }))
                    }
                  >
                    Remove Project
                  </button>
                </div>
              ))}
            </div>

            <div className="section-block">
              <div className="row-between">
                <h4>Education</h4>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() =>
                    updateDraft((prev) => ({
                      ...prev,
                      education: [
                        ...prev.education,
                        {
                          id: makeItemId('edu'),
                          institution: '',
                          degree: '',
                          field: '',
                          graduationDate: '',
                          gpa: '',
                        },
                      ],
                    }))
                  }
                >
                  + Add Education
                </button>
              </div>

              {draftSections.education.map((edu, idx) => (
                <div key={edu.id || idx} className="subcard">
                  <div className="form-grid">
                    <label className="field">
                      <span>Institution</span>
                      <input
                        type="text"
                        value={edu.institution}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateDraft((prev) => ({
                            ...prev,
                            education: prev.education.map((item, i) =>
                              i === idx ? { ...item, institution: val } : item,
                            ),
                          }));
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>Degree</span>
                      <input
                        type="text"
                        value={edu.degree}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateDraft((prev) => ({
                            ...prev,
                            education: prev.education.map((item, i) =>
                              i === idx ? { ...item, degree: val } : item,
                            ),
                          }));
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>Field of Study</span>
                      <input
                        type="text"
                        value={edu.field ?? ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateDraft((prev) => ({
                            ...prev,
                            education: prev.education.map((item, i) =>
                              i === idx ? { ...item, field: val } : item,
                            ),
                          }));
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>Graduation Date</span>
                      <input
                        type="text"
                        value={edu.graduationDate}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateDraft((prev) => ({
                            ...prev,
                            education: prev.education.map((item, i) =>
                              i === idx ? { ...item, graduationDate: val } : item,
                            ),
                          }));
                        }}
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    className="btn btn-danger-outline btn-sm"
                    onClick={() =>
                      updateDraft((prev) => ({
                        ...prev,
                        education: prev.education.filter((_, i) => i !== idx),
                      }))
                    }
                  >
                    Remove Education
                  </button>
                </div>
              ))}
            </div>

            <label className="field">
              <span>Publications &amp; Certifications (Title: optional description, one per line)</span>
              <textarea
                rows={3}
                data-testid="editor-certifications"
                value={certificationsText}
                onChange={(e) => {
                  const val = e.target.value;
                  setCertificationsText(val);
                  const parsed = val
                    .split('\n')
                    .map((s) => s.trim())
                    .filter(Boolean);
                  updateDraft((prev) => ({ ...prev, certifications: parsed }));
                }}
              />
            </label>

            <label className="field">
              <span>Version Note (optional)</span>
              <input
                type="text"
                data-testid="save-note-input"
                placeholder="e.g., Tailored summary and added Kubernetes keyword"
                value={saveNote}
                onChange={(e) => setSaveNote(e.target.value)}
              />
            </label>

            <div className="actions-row">
              <button
                type="submit"
                className="btn btn-primary"
                data-testid="save-resume-btn"
                disabled={saving}
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>

            <div className="version-history" data-testid="version-history-list">
              <h4>Version History ({tailoredResume.versions.length})</h4>
              <ul className="history-list">
                {[...tailoredResume.versions].reverse().map((ver) => (
                  <li key={ver.version} className="history-item">
                    <span>
                      <strong>v{ver.version}</strong> — {ver.note || 'Saved snapshot'}
                    </span>
                    <span className="muted small">
                      {new Date(ver.savedAt).toLocaleString()}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </form>
            )}
          </div>

          {/* Mandatory Always-On Real-Time Live PDF Preview (3/5 width) */}
          <aside className="card live-pdf-pane" data-testid="pdf-preview-panel">
            <div className="row-between" style={{ marginBottom: 10 }}>
              <div className="row-wrap">
                <EyeIcon size={15} />
                <h3 style={{ margin: 0 }}>
                  Live Resume Preview (v{exportVersion ?? tailoredResume.version})
                </h3>
                {renderingPreview && <span className="pill pill-neutral-soft">Updating...</span>}
                {!renderingPreview && hasUnsavedChanges && (
                  <span className="pill pill-warn-soft">Live Draft (Unsaved)</span>
                )}
              </div>
              <span className="muted-sm">
                {styleConfig.template} · {styleConfig.fontFamily}
              </span>
            </div>
            {livePdfUrl ? (
              <iframe
                title="Real-Time Tailored Resume PDF Preview"
                className="pdf-preview-iframe pdf-preview-live"
                src={livePdfUrl}
              />
            ) : (
              <div className="pdf-preview-placeholder">Rendering live PDF preview...</div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
};
