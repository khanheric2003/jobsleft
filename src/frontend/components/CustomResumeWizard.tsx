import React, { useEffect, useMemo, useState } from 'react';
import { cloneResumeSections, dedupeKeywords, groupSkillsByCategory } from '../../shared/constants.js';
import type {
  BaseResumeRecord,
  CompetencyMatchItem,
  JobPosting,
  ResumeSections,
  ResumeStyleConfig,
  TailoredResume,
  TruthfulnessGuardSummary,
  TruthfulnessStrictness,
} from '../../shared/types.js';
import { resolveJobApplyUrl } from '../../shared/url-helper.js';
import { apiClient } from '../api/client.js';
import { DownloadIcon, SparkleIcon, ThumbsUpIcon } from './Icons.js';
import { DEFAULT_RESUME_STYLE_CONFIG, ResumeStylePanel } from './ResumeStylePanel.js';

interface CustomResumeWizardProps {
  job: JobPosting;
  initialMode?: 'wizard' | 'view';
  onClose: () => void;
  onEditBaseResume?: () => void;
  onTailoredResumeChanged?: () => Promise<void> | void;
}

type WizardStep = 1 | 2 | 'generating' | 3;

const SemiCircleGauge: React.FC<{ score10: number }> = ({ score10 }) => {
  const clamped = Math.max(0, Math.min(10, score10));
  const tier =
    clamped >= 8.0 ? 'Good' : clamped >= 6.0 ? 'Fair' : 'Poor';
  // Angle along upper semicircle from left (180 deg) to right (0 deg)
  const angleRad = Math.PI * (1 - clamped / 10);
  const cx = 60;
  const cy = 54;
  const r = 44;
  const dotX = cx + r * Math.cos(angleRad);
  const dotY = cy - r * Math.sin(angleRad);

  return (
    <div className="wiz-gauge" aria-label={`Resume score ${clamped.toFixed(1)} out of 10 (${tier})`}>
      <svg viewBox="0 0 120 68" width="112" height="64">
        <defs>
          <linearGradient id="wizGaugeGrad" x1="0%" y1="50%" x2="100%" y2="50%">
            <stop offset="0%" stopColor="#ef4444" />
            <stop offset="40%" stopColor="#f59e0b" />
            <stop offset="72%" stopColor="#38bdf8" />
            <stop offset="100%" stopColor="#10b981" />
          </linearGradient>
        </defs>
        <path
          d="M 16 54 A 44 44 0 0 1 104 54"
          fill="none"
          stroke="url(#wizGaugeGrad)"
          strokeWidth="9"
          strokeLinecap="round"
        />
        <circle cx={dotX} cy={dotY} r="5.5" fill="#ffffff" stroke="#111827" strokeWidth="2.5" />
        <text x="60" y="48" textAnchor="middle" fontSize="22" fontWeight="800" fill="#111827">
          {clamped.toFixed(1)}
        </text>
      </svg>
      <span className="wiz-gauge-tier">{tier}</span>
    </div>
  );
};

function categorizeKeywords(keywords: string[]): {
  functional: string[];
  tools: string[];
  certifications: string[];
} {
  const functional: string[] = [];
  const tools: string[] = [];
  const certifications: string[] = [];

  for (const kw of keywords) {
    const lower = kw.toLowerCase();
    if (/certif|clearance|license|aws certified|cpa|pmp|cissp/i.test(lower)) {
      certifications.push(kw);
    } else if (
      /(design|analysis|development|testing|automation|management|modeling|forecasting|architecture|engineering|communication|leadership|agile|scrum|analytics|research|security|consulting|strategy)/i.test(
        lower,
      )
    ) {
      functional.push(kw);
    } else {
      tools.push(kw);
    }
  }
  return { functional, tools, certifications };
}

export const CustomResumeWizard: React.FC<CustomResumeWizardProps> = ({
  job,
  initialMode = 'wizard',
  onClose,
  onEditBaseResume,
  onTailoredResumeChanged,
}) => {
  const [step, setStep] = useState<WizardStep>(initialMode === 'view' ? 3 : 1);
  const [isViewMode, setIsViewMode] = useState<boolean>(initialMode === 'view');
  const [openAccordion, setOpenAccordion] = useState<
    'personal' | 'summary' | 'education' | 'experience' | 'projects' | 'skills' | 'certs' | null
  >('summary');
  const [openSubEntryId, setOpenSubEntryId] = useState<string | null>(null);
  const [fixingBulletKey, setFixingBulletKey] = useState<string | null>(null);
  const [baseResumes, setBaseResumes] = useState<BaseResumeRecord[]>([]);
  const [selectedBaseId, setSelectedBaseId] = useState<string>('');
  const [tailoredResume, setTailoredResume] = useState<TailoredResume | null>(null);
  const [draftSections, setDraftSections] = useState<ResumeSections | null>(null);
  const [beforeSections, setBeforeSections] = useState<ResumeSections | null>(null);

  // Step 2 configuration
  const [enhanceSummary, setEnhanceSummary] = useState(true);
  const [enhanceSkills, setEnhanceSkills] = useState(true);
  const [enhanceExperience, setEnhanceExperience] = useState(true);
  const [experienceMode, setExperienceMode] = useState<'quick' | 'full'>('full');
  const [enhanceProjects, setEnhanceProjects] = useState(true);
  const [selectedKeywords, setSelectedKeywords] = useState<string[]>([]);
  const [customKeywords, setCustomKeywords] = useState<string[]>([]);
  const [customKeywordInput, setCustomKeywordInput] = useState('');
  const [competencies, setCompetencies] = useState<CompetencyMatchItem[]>(
    () => job.structuredDetails?.competencyMatrix ?? [],
  );
  const [scanningCompetencies, setScanningCompetencies] = useState(false);
  const [selectedCompetencies, setSelectedCompetencies] = useState<string[]>([]);
  const [competencyNotes, setCompetencyNotes] = useState<Record<string, string>>({});
  const [unbridgeableGaps, setUnbridgeableGaps] = useState<
    Array<{ competency: string; reason: string }>
  >([]);
  const [strictness, setStrictness] = useState<TruthfulnessStrictness>('strict');
  const [guardrailSummary, setGuardrailSummary] = useState<TruthfulnessGuardSummary | null>(null);

  // Step 3 Review state
  const [reviewTab, setReviewTab] = useState<'ai' | 'editor' | 'style'>(
    initialMode === 'view' ? 'editor' : 'ai',
  );
  const [scoreBefore, setScoreBefore] = useState<number>(() =>
    Number(((job.structuredDetails?.scoreBreakdown?.overall ?? job.match.score) / 10).toFixed(1)),
  );
  const [scoreAfter, setScoreAfter] = useState<number>(() =>
    Number(((job.structuredDetails?.scoreBreakdown?.overall ?? job.match.score) / 10).toFixed(1)),
  );
  const [changesSummary, setChangesSummary] = useState<string[]>([]);
  const [highlightChanges, setHighlightChanges] = useState(initialMode !== 'view');
  const [styleConfig, setStyleConfig] = useState<ResumeStyleConfig>(DEFAULT_RESUME_STYLE_CONFIG);
  const [livePdfUrl, setLivePdfUrl] = useState<string | null>(null);
  const [renderingPdf, setRenderingPdf] = useState(false);

  // Step 3 AI Rewrite chat
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [chatMessages, setChatMessages] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [fittingOnePage, setFittingOnePage] = useState(false);
  const [recheckingNew, setRecheckingNew] = useState(false);
  const [showRecheckDetails, setShowRecheckDetails] = useState(
    () => (job.structuredDetails?.competencyMatrix?.length ?? 0) > 0,
  );
  const [styleSavedNotice, setStyleSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([
      apiClient.listBaseResumes(),
      apiClient.getTailoredResume(job.id),
      apiClient.getJobDetails(job.id),
      apiClient.getConfig().catch(() => null),
    ])
      .then(([libRes, trRes, detRes, cfgRes]) => {
        if (!active) return;
        if (cfgRes?.tailoringStrictness === 'balanced' || cfgRes?.tailoringStrictness === 'strict') {
          setStrictness(cfgRes.tailoringStrictness);
        }
        setBaseResumes(libRes.resumes);
        const primary = libRes.resumes.find((r) => r.isPrimary) ?? libRes.resumes[0];
        if (trRes.tailoredResume.version > 1) {
          setSelectedBaseId(`tailored:${trRes.tailoredResume.version}`);
        } else if (primary) {
          setSelectedBaseId(primary.id);
        }
        setTailoredResume(trRes.tailoredResume);
        if (trRes.tailoredResume.styleConfig) {
          setStyleConfig({
            ...DEFAULT_RESUME_STYLE_CONFIG,
            ...trRes.tailoredResume.styleConfig,
          });
        }
        if (detRes.job.structuredDetails?.competencyMatrix?.length) {
          setCompetencies(detRes.job.structuredDetails.competencyMatrix);
          setShowRecheckDetails(true);
        }
        const cloned = cloneResumeSections(trRes.tailoredResume.sections);
        setDraftSections(cloned);
        setBeforeSections(cloneResumeSections(cloned));
        // Compute live score for already-tailored resume without re-running Ollama
        if (initialMode === 'view') {
          void apiClient
            .auditResume({
              jobId: job.id,
              sections: cloned,
              styleConfig: trRes.tailoredResume.styleConfig,
            })
            .then((aRes) => {
              if (active) setScoreAfter(Number((aRes.audit.overallScore / 10).toFixed(1)));
            })
            .catch(() => {});
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load resume data');
      });
    return () => {
      active = false;
    };
  }, [job.id]);

  // Auto-scan competencies if not already cached on this job
  useEffect(() => {
    const existing = job.structuredDetails?.competencyMatrix;
    if (existing && existing.length > 0) {
      setCompetencies(existing);
      return;
    }
    let active = true;
    setScanningCompetencies(true);
    void apiClient
      .analyzeJobCompetencies(job.id)
      .then((res) => {
        if (!active) return;
        setCompetencies(res.competencies);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setScanningCompetencies(false);
      });
    return () => {
      active = false;
    };
  }, [job.id]);

  const missingOrPartialCompetencies = useMemo(
    () => competencies.filter((c) => c.status !== 'shown'),
    [competencies],
  );
  const shownCompetenciesCount = useMemo(
    () => competencies.filter((c) => c.status === 'shown').length,
    [competencies],
  );

  const generatedTailoredVersions = useMemo(
    () =>
      (tailoredResume?.versions ?? [])
        .filter((v) => v.version > 1)
        .slice()
        .sort((a, b) => b.version - a.version),
    [tailoredResume],
  );

  const selectedTailoredVersionObj = useMemo(() => {
    if (!selectedBaseId.startsWith('tailored:')) return null;
    const verNum = Number(selectedBaseId.slice('tailored:'.length));
    return generatedTailoredVersions.find((v) => v.version === verNum) ?? null;
  }, [selectedBaseId, generatedTailoredVersions]);

  const activeBase = useMemo(
    () =>
      selectedTailoredVersionObj
        ? null
        : baseResumes.find((b) => b.id === selectedBaseId) ?? baseResumes[0] ?? null,
    [baseResumes, selectedBaseId, selectedTailoredVersionObj],
  );

  const selectedSourceSections = useMemo(
    () => selectedTailoredVersionObj?.sections ?? activeBase?.sections ?? draftSections,
    [selectedTailoredVersionObj, activeBase, draftSections],
  );

  const selectedSourceLabel = useMemo(() => {
    if (selectedTailoredVersionObj) {
      const isLatest = selectedTailoredVersionObj.version === tailoredResume?.version;
      return `Tailored v${selectedTailoredVersionObj.version}${isLatest ? ' (Latest)' : ''}`;
    }
    return activeBase?.name || 'Primary Resume';
  }, [selectedTailoredVersionObj, tailoredResume?.version, activeBase]);

  // Compute matched vs missing ATS keywords (uses live draftSections on Step 3, selectedSourceSections on Steps 1-2)
  const keywordAnalysis = useMemo(() => {
    const sections = step === 3 ? draftSections ?? selectedSourceSections : selectedSourceSections;
    const corpus = [
      sections?.summary ?? '',
      ...(sections?.skills ?? []),
      ...(sections?.experience ?? []).flatMap((e) => [e.role, e.company, ...e.bullets]),
      ...(sections?.projects ?? []).flatMap((p) => [p.name, p.description, ...(p.technologies ?? [])]),
    ]
      .join(' ')
      .toLowerCase();

    const pool = dedupeKeywords([
      ...(job.structuredDetails?.matchedSkillTags ?? []),
      ...(job.structuredDetails?.missingSkillTags ?? []),
      ...(job.structuredDetails?.extractedRequirements?.requiredSkills ?? []),
      ...(job.structuredDetails?.extractedRequirements?.preferredSkills ?? []),
      ...job.match.matchedSkills,
      ...job.match.missingSkills,
      ...job.requiredSkills,
    ]);

    const matched: string[] = [];
    const missing: string[] = [];
    for (const kw of pool) {
      if (corpus.includes(kw.toLowerCase())) matched.push(kw);
      else missing.push(kw);
    }
    return { matched, missing, total: pool.length };
  }, [selectedSourceSections, draftSections, job, step]);

  const allSelectableMissing = useMemo(
    () => dedupeKeywords([...keywordAnalysis.missing, ...customKeywords]),
    [keywordAnalysis.missing, customKeywords],
  );

  const groupedMissing = useMemo(
    () => categorizeKeywords(allSelectableMissing),
    [allSelectableMissing],
  );

  const domainTags = useMemo(() => {
    const tags = [
      ...(job.structuredDetails?.tags ?? []),
      ...(job.structuredDetails?.extractedRequirements?.domainKeywords ?? []),
    ];
    return Array.from(new Set(tags)).slice(0, 8);
  }, [job]);

  const candidateRoles = useMemo(() => {
    const exps = selectedSourceSections?.experience ?? [];
    return exps
      .slice(0, 2)
      .map((e) => e.role)
      .filter(Boolean)
      .join(' / ');
  }, [selectedSourceSections]);

  // Live PDF preview on Step 3 (with diff highlights when highlightChanges is enabled)
  useEffect(() => {
    if (step !== 3 || !draftSections) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setRenderingPdf(true);
      fetch('/api/resumes/preview-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          jobId: job.id,
          version: tailoredResume?.version ?? 1,
          sections: draftSections,
          styleConfig,
          ...(highlightChanges && beforeSections ? { diffBaseSections: beforeSections } : {}),
        }),
      })
        .then(async (res) => {
          if (!res.ok) return;
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          setLivePdfUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return url;
          });
        })
        .catch(() => {})
        .finally(() => {
          if (!controller.signal.aborted) setRenderingPdf(false);
        });
    }, 250);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [step, draftSections, beforeSections, highlightChanges, styleConfig, job.id, tailoredResume?.version]);

  function toggleKeyword(kw: string) {
    setSelectedKeywords((prev) =>
      prev.includes(kw) ? prev.filter((k) => k !== kw) : [...prev, kw],
    );
  }

  function handleAddCustomKeyword() {
    const trimmed = customKeywordInput.trim();
    if (!trimmed) return;
    if (!customKeywords.some((k) => k.toLowerCase() === trimmed.toLowerCase())) {
      setCustomKeywords((prev) => [...prev, trimmed]);
    }
    if (!selectedKeywords.some((k) => k.toLowerCase() === trimmed.toLowerCase())) {
      setSelectedKeywords((prev) => [...prev, trimmed]);
    }
    setCustomKeywordInput('');
  }

  async function handleGenerateCustomResume() {
    setError(null);
    setStep('generating');
    try {
      const filteredNotes: Record<string, string> = {};
      for (const comp of selectedCompetencies) {
        const note = (competencyNotes[comp] ?? '').trim();
        if (note) filteredNotes[comp] = note;
      }
      const res = await apiClient.generateCustomResume(job.id, {
        ...(selectedTailoredVersionObj
          ? { sourceTailoredVersion: selectedTailoredVersionObj.version }
          : { baseResumeId: selectedBaseId || undefined }),
        enhanceSections: {
          summary: enhanceSummary,
          skills: enhanceSkills,
          experience: enhanceExperience,
          experienceMode,
          projects: enhanceProjects,
        },
        selectedKeywords,
        selectedCompetencies,
        strictness,
        ...(Object.keys(filteredNotes).length > 0 ? { competencyNotes: filteredNotes } : {}),
      });
      setTailoredResume(res.tailoredResume);
      setBeforeSections(res.beforeSections);
      setDraftSections(cloneResumeSections(res.tailoredResume.sections));
      setScoreBefore(res.scoreBefore);
      setScoreAfter(res.scoreAfter);
      setChangesSummary(res.changesSummary);
      if (res.verifiedCompetencies && res.verifiedCompetencies.length > 0) {
        setCompetencies(res.verifiedCompetencies);
        setShowRecheckDetails(true);
      }
      setUnbridgeableGaps(res.unbridgeableGaps ?? []);
      setGuardrailSummary(res.guardrailSummary ?? null);
      setHighlightChanges(true);
      setReviewTab('ai');
      setStep(3);
      if (onTailoredResumeChanged) await onTailoredResumeChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate custom resume');
      setStep(2);
    }
  }

  async function handleQuickAiTweak(instruction: string) {
    const text = instruction.trim();
    if (!text || !draftSections) return;
    setChatBusy(true);
    setError(null);
    setChatMessages((prev) => [...prev, { role: 'user', text }]);
    setChatInput('');

    const targetSection: 'summary' | 'skills' | 'experience' | 'projects' | 'education' | 'certifications' =
      /summary/i.test(text)
        ? 'summary'
        : /(skill|language|frontend|backend|database|cloud|devops|tool|framework|stack|c\/c\+\+|c\+\+|cpp|python|typescript|javascript|sql|docker|react)/i.test(
              text,
            )
          ? 'skills'
          : /(certif|publication|paper|award)/i.test(text)
            ? 'certifications'
            : /(education|degree|gpa|university|school)/i.test(text)
              ? 'education'
              : /project/i.test(text)
                ? 'projects'
                : 'experience';

    try {
      // Persist any unsaved local draft edits first so Ollama edits the latest live resume
      await apiClient.saveTailoredResume(job.id, {
        sections: draftSections,
        styleConfig,
        createNewVersion: false,
      });
      const res = await apiClient.chatTailorResume(job.id, {
        targetSection,
        instruction: text,
      });
      if (res.suggestion) {
        const applied = await apiClient.applyResumeSuggestion(job.id, {
          chatMessageId: res.chatEntry.id,
          suggestedEdit: res.suggestion,
          note: `AI Rewrite: ${text.slice(0, 50)}`,
        });
        setTailoredResume(applied.tailoredResume);
        setDraftSections(cloneResumeSections(applied.tailoredResume.sections));
        const auditRes = await apiClient.auditResume({
          jobId: job.id,
          sections: applied.tailoredResume.sections,
          styleConfig,
        });
        setScoreAfter(Number((auditRes.audit.overallScore / 10).toFixed(1)));
        setChatMessages((prev) => [
          ...prev,
          { role: 'assistant', text: res.suggestion?.rationale || `Updated ${targetSection} section.` },
        ]);
        if (onTailoredResumeChanged) await onTailoredResumeChanged();
      }
    } catch (err) {
      setChatMessages((prev) => [
        ...prev,
        { role: 'assistant', text: err instanceof Error ? err.message : 'AI tweak failed.' },
      ]);
    } finally {
      setChatBusy(false);
    }
  }

  async function handleFixSingleBullet(
    section: 'experience' | 'projects',
    entryId: string,
    entryLabel: string,
    bulletIndex: number,
    currentText: string,
  ) {
    if (!draftSections) return;
    const key = `${section}_${entryId}_${bulletIndex}`;
    setFixingBulletKey(key);
    setError(null);
    try {
      const res = await apiClient.applyAuditAiFix({
        jobId: job.id,
        sections: draftSections,
        styleConfig,
        issue: {
          id: `manual_fix_${key}`,
          severity: 'critical',
          category: 'alignment',
          section,
          entryId,
          entryLabel,
          bulletIndex,
          title: `Strengthen & align bullet for ${job.title}`,
          detail: `Rewrite ONLY this single bullet point to be sharper, action-verb led, quantified, and aligned with ${job.title} at ${job.company}. Do not merge with other bullets.`,
          currentText,
          canAiFix: true,
        },
      });
      setDraftSections(res.updatedSections);
      setScoreAfter(Number((res.audit.overallScore / 10).toFixed(1)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rewrite bullet');
    } finally {
      setFixingBulletKey(null);
    }
  }

  async function handleSaveStep3Edits() {
    if (!draftSections) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiClient.saveTailoredResume(job.id, {
        sections: draftSections,
        styleConfig,
        note: 'Manual edit in Custom Resume Wizard',
        createNewVersion: true,
      });
      setTailoredResume(res.tailoredResume);
      if (onTailoredResumeChanged) await onTailoredResumeChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save edits');
    } finally {
      setSaving(false);
    }
  }

  async function handlePersistStyleConfig(nextStyle: ResumeStyleConfig, noticeText?: string) {
    setStyleConfig(nextStyle);
    setStyleSavedNotice(null);
    try {
      const res = await apiClient.saveTailoredResume(job.id, {
        styleConfig: nextStyle,
        createNewVersion: false,
      });
      setTailoredResume(res.tailoredResume);
      if (noticeText) setStyleSavedNotice(noticeText);
    } catch {
      // Keep local style even if background save fails
    }
  }

  async function handleFitToOnePage() {
    if (!draftSections) return;
    setFittingOnePage(true);
    setError(null);
    setStyleSavedNotice(null);
    try {
      const res = await fetch('/api/resumes/fit-one-page', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sections: draftSections,
          styleConfig,
        }),
      });
      if (!res.ok) throw new Error('Failed to auto-fit to one page');
      const data = (await res.json()) as { ok: true; styleConfig: ResumeStyleConfig; pages: number };
      await handlePersistStyleConfig(
        data.styleConfig,
        `Saved optimal 1-page layout (${data.styleConfig.bodyTextSize}pt, ${data.styleConfig.topBottomMargin}pt margin) for this version.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Auto-fit failed');
    } finally {
      setFittingOnePage(false);
    }
  }

  async function handleRecheckKeywordsAndCompetencies() {
    if (!draftSections) return;
    setRecheckingNew(true);
    setError(null);
    try {
      // Save current draft first so /competencies evaluates the exact live version
      const saved = await apiClient.saveTailoredResume(job.id, {
        sections: draftSections,
        styleConfig,
        createNewVersion: false,
      });
      setTailoredResume(saved.tailoredResume);

      const [compRes, auditRes] = await Promise.all([
        apiClient.analyzeJobCompetencies(job.id, 'tailored'),
        apiClient.auditResume({ jobId: job.id, sections: draftSections, styleConfig }),
      ]);
      setCompetencies(compRes.competencies);
      setScoreAfter(Number((auditRes.audit.overallScore / 10).toFixed(1)));
      setShowRecheckDetails(true);
      if (onTailoredResumeChanged) await onTailoredResumeChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Re-check failed');
    } finally {
      setRecheckingNew(false);
    }
  }

  const applyHref = resolveJobApplyUrl(job, window.location.origin);
  const currentScore10 = step === 3 ? scoreAfter : scoreBefore;
  const initials = job.company.slice(0, 2).toUpperCase();

  return (
    <div className="wiz-backdrop" role="dialog" aria-modal="true" aria-label="Generate Your Custom Resume" data-testid="custom-resume-wizard">
      <div className="wiz-drawer">
        {/* Top Drawer Header */}
        <header className="wiz-header">
          <div className="row-wrap">
            <button type="button" className="wiz-close-btn" onClick={onClose} title="Close" data-testid="wiz-close-btn">
              ✕
            </button>
            <strong style={{ fontSize: 16 }}>
              {isViewMode && step === 3 ? 'View Your Tailored Resume' : 'Generate Your Custom Resume'}
            </strong>
            {isViewMode && step === 3 && tailoredResume?.updatedAt ? (
              <span className="pill pill-neutral-soft">
                Last updated {new Date(tailoredResume.updatedAt).toLocaleDateString()}
              </span>
            ) : (
              <span className="pill pill-mint-soft">Local Ollama · Unlimited</span>
            )}
          </div>
          <div className="row-wrap">
            <span className="pill pill-neutral-soft">Custom Mode</span>
          </div>
        </header>

        {/* 3-Step Progress Stepper */}
        {step !== 3 && (
          <div className="wiz-stepper">
            <div className={`wiz-step-item ${step === 1 ? 'active' : 'done'}`}>
              <span className="wiz-step-num">1</span>
              <span>See Your Difference</span>
            </div>
            <div className="wiz-step-line" />
            <div className={`wiz-step-item ${step === 2 || step === 'generating' ? 'active' : ''}`}>
              <span className="wiz-step-num">2</span>
              <span>Align Your Resume</span>
            </div>
            <div className="wiz-step-line" />
            <div className="wiz-step-item">
              <span className="wiz-step-num">3</span>
              <span>Review Your New Resume</span>
            </div>
          </div>
        )}

        {error && (
          <div className="alert alert-error" style={{ margin: '10px 24px 0' }}>
            {error}
          </div>
        )}

        {/* STEP 1: See Your Difference */}
        {step === 1 && (
          <div className="wiz-body">
            <div className="wiz-step1-hero">
              <div>
                <h2 className="wiz-headline">
                  {currentScore10 >= 8
                    ? 'Your Resume is a Strong Match — Ready to Fine-Tune'
                    : currentScore10 >= 6
                      ? "Your Resume is a Partial Match — Let's Make It Great"
                      : "Your Resume Needs a Boost — Let's Align It"}
                </h2>
                <div className="wiz-info-banner">
                  ⓘ{' '}
                  {keywordAnalysis.missing.length > 0
                    ? `You're on the right track, but ${keywordAnalysis.missing.length} ATS keywords are still missing.`
                    : 'All detected ATS keywords are covered — you can still polish your summary and bullets.'}
                </div>
              </div>
              <SemiCircleGauge score10={currentScore10} />
            </div>

            <div className="wiz-diff-table">
              {/* Row: Overview */}
              <div className="wiz-diff-row">
                <div className="wiz-diff-label">Overview</div>
                <div className="wiz-diff-icon" />
                <div className="wiz-diff-content wiz-diff-split">
                  <div className="row-wrap" style={{ flexWrap: 'nowrap' }}>
                    {job.companyLogoUrl ? (
                      <img src={job.companyLogoUrl} alt={job.company} className="wiz-company-logo" />
                    ) : (
                      <div className="wiz-company-logo wiz-logo-fallback">{initials}</div>
                    )}
                    <div>
                      <div className="muted-sm">{job.company}</div>
                      <strong>{job.title}</strong>
                    </div>
                  </div>
                  <div className="wiz-base-picker">
                    <div>
                      <div className="muted-sm">Your resume</div>
                      <strong style={{ fontSize: 13 }}>{selectedSourceLabel}</strong>
                    </div>
                    {baseResumes.length + generatedTailoredVersions.length > 1 && (
                      <select
                        className="wiz-select-pill"
                        value={selectedBaseId}
                        onChange={(e) => setSelectedBaseId(e.target.value)}
                        data-testid="wiz-resume-source-select"
                      >
                        {generatedTailoredVersions.length > 0 && (
                          <optgroup label="Tailored for This Job">
                            {generatedTailoredVersions.map((v) => (
                              <option key={`tailored:${v.version}`} value={`tailored:${v.version}`}>
                                Tailored v{v.version}
                                {v.version === tailoredResume?.version ? ' (Latest)' : ''}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        <optgroup label="Base Resumes">
                          {baseResumes.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.name}
                            </option>
                          ))}
                        </optgroup>
                      </select>
                    )}
                  </div>
                </div>
              </div>

              {/* Row: Job Title */}
              <div className="wiz-diff-row">
                <div className="wiz-diff-label">Job Title</div>
                <div className="wiz-diff-icon">
                  <span className="wiz-status-circle ok">✓</span>
                </div>
                <div className="wiz-diff-content wiz-diff-split">
                  <div>{job.title}</div>
                  <div className="muted-sm">{candidateRoles || 'Software Engineer'}</div>
                </div>
              </div>

              {/* Row: Industry Experience */}
              {domainTags.length > 0 && (
                <div className="wiz-diff-row">
                  <div className="wiz-diff-label">Industry Experience</div>
                  <div className="wiz-diff-icon">
                    <span className="wiz-status-circle warn">!</span>
                  </div>
                  <div className="wiz-diff-content">
                    <div className="row-wrap">
                      {domainTags.map((tag) => (
                        <span key={tag} className="wiz-kw-chip">
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Row: ATS Job Keywords */}
              <div className="wiz-diff-row">
                <div className="wiz-diff-label">
                  ATS Job Keywords ({keywordAnalysis.matched.length}/{keywordAnalysis.total})
                </div>
                <div className="wiz-diff-icon">
                  <span
                    className={`wiz-status-circle ${keywordAnalysis.missing.length === 0 ? 'ok' : 'warn'}`}
                  >
                    {keywordAnalysis.missing.length === 0 ? '✓' : '!'}
                  </span>
                </div>
                <div className="wiz-diff-content">
                  <div className="row-wrap">
                    {keywordAnalysis.matched.map((kw) => (
                      <span key={kw} className="wiz-kw-chip matched">
                        <ThumbsUpIcon size={12} /> {kw}
                      </span>
                    ))}
                    {keywordAnalysis.missing.map((kw) => (
                      <span key={kw} className="wiz-kw-chip">
                        {kw}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              {/* Row: JD Competencies */}
              <div className="wiz-diff-row">
                <div className="wiz-diff-label">
                  JD Competencies{' '}
                  {competencies.length > 0 ? `(${shownCompetenciesCount}/${competencies.length})` : ''}
                </div>
                <div className="wiz-diff-icon">
                  <span
                    className={`wiz-status-circle ${
                      competencies.length > 0 && missingOrPartialCompetencies.length === 0 ? 'ok' : 'warn'
                    }`}
                  >
                    {competencies.length > 0 && missingOrPartialCompetencies.length === 0 ? '✓' : '!'}
                  </span>
                </div>
                <div className="wiz-diff-content muted-sm">
                  {scanningCompetencies
                    ? 'Scanning job description competencies against your resume with Ollama...'
                    : competencies.length === 0
                      ? 'No competencies extracted yet.'
                      : missingOrPartialCompetencies.length === 0
                        ? 'All extracted JD competencies are shown in your resume!'
                        : `${missingOrPartialCompetencies.length} of ${competencies.length} JD competencies are missing or partial — you can check which ones to fix in Step 2.`}
                </div>
              </div>

              {/* Row: Summary */}
              <div className="wiz-diff-row">
                <div className="wiz-diff-label">Summary</div>
                <div className="wiz-diff-icon">
                  <span className="wiz-status-circle warn">!</span>
                </div>
                <div className="wiz-diff-content muted-sm">
                  Your current summary can be tailored to highlight {job.title} alignment and top quantified impact.
                </div>
              </div>
            </div>
          </div>
        )}

        {/* STEP 2: Align Your Resume */}
        {step === 2 && (
          <div className="wiz-body">
            <div className="wiz-step2-grid">
              {/* Left: 1. Choose sections to enhance */}
              <div className="wiz-panel">
                <h3 className="wiz-panel-title">1. Choose sections to enhance</h3>
                <div className="stack-sm">
                  <label className="wiz-section-check">
                    <input
                      type="checkbox"
                      checked={enhanceSummary}
                      onChange={(e) => setEnhanceSummary(e.target.checked)}
                    />
                    <span>Summary</span>
                  </label>

                  <label className="wiz-section-check">
                    <input
                      type="checkbox"
                      checked={enhanceSkills}
                      onChange={(e) => setEnhanceSkills(e.target.checked)}
                    />
                    <span>Skills</span>
                  </label>

                  <div className="wiz-section-group">
                    <label className="wiz-section-check" style={{ border: 'none', padding: 0 }}>
                      <input
                        type="checkbox"
                        checked={enhanceExperience}
                        onChange={(e) => setEnhanceExperience(e.target.checked)}
                      />
                      <span>Work Experience</span>
                    </label>
                    {enhanceExperience && (
                      <div className="wiz-radio-stack">
                        <label className="wiz-radio-row">
                          <input
                            type="radio"
                            name="exp-mode"
                            checked={experienceMode === 'quick'}
                            onChange={() => setExperienceMode('quick')}
                          />
                          <span>Quick Edit (First 2 key experiences)</span>
                        </label>
                        <label className="wiz-radio-row">
                          <input
                            type="radio"
                            name="exp-mode"
                            checked={experienceMode === 'full'}
                            onChange={() => setExperienceMode('full')}
                          />
                          <span>Full Edit (All experiences with longer processing time)</span>
                        </label>
                      </div>
                    )}
                  </div>

                  <label className="wiz-section-check">
                    <input
                      type="checkbox"
                      checked={enhanceProjects}
                      onChange={(e) => setEnhanceProjects(e.target.checked)}
                    />
                    <span>Projects</span>
                  </label>

                  <div className="wiz-section-group" style={{ marginTop: 6 }} data-testid="wiz-strictness-picker">
                    <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6, color: '#111827' }}>
                      Truthfulness Guard (Anti-Hallucination)
                    </div>
                    <div className="wiz-radio-stack">
                      <label className="wiz-radio-row" style={{ alignItems: 'flex-start' }}>
                        <input
                          type="radio"
                          name="truthfulness-mode"
                          checked={strictness === 'strict'}
                          onChange={() => setStrictness('strict')}
                          data-testid="wiz-strictness-strict"
                          style={{ marginTop: 3 }}
                        />
                        <span>
                          <strong>Strict (No Exaggeration)</strong>
                          <span className="muted-sm" style={{ display: 'block', fontSize: 11.5 }}>
                            Blocks unverified tools/clouds (e.g. AWS), invented metrics, and unverified process claims (e.g. rollback procedures).
                          </span>
                        </span>
                      </label>
                      <label className="wiz-radio-row" style={{ alignItems: 'flex-start' }}>
                        <input
                          type="radio"
                          name="truthfulness-mode"
                          checked={strictness === 'balanced'}
                          onChange={() => setStrictness('balanced')}
                          data-testid="wiz-strictness-balanced"
                          style={{ marginTop: 3 }}
                        />
                        <span>
                          <strong>Balanced (Truthful Reframing)</strong>
                          <span className="muted-sm" style={{ display: 'block', fontSize: 11.5 }}>
                            Allows light JD wording alignment while still hard-blocking unverified tech/clouds and fake metrics.
                          </span>
                        </span>
                      </label>
                    </div>
                  </div>
                </div>
              </div>

              {/* Right: 2. Add missing ATS job keywords */}
              <div className="wiz-panel">
                <div className="row-between" style={{ marginBottom: 12 }}>
                  <h3 className="wiz-panel-title" style={{ margin: 0 }}>
                    2. Add missing ATS job keywords ({selectedKeywords.length}/{allSelectableMissing.length})
                  </h3>
                  <button
                    type="button"
                    className="wiz-link-btn"
                    onClick={() => {
                      if (selectedKeywords.length === allSelectableMissing.length) {
                        setSelectedKeywords([]);
                      } else {
                        setSelectedKeywords([...allSelectableMissing]);
                      }
                    }}
                  >
                    {selectedKeywords.length === allSelectableMissing.length && allSelectableMissing.length > 0
                      ? 'Unselect all'
                      : 'Select all'}
                  </button>
                </div>

                {allSelectableMissing.length === 0 ? (
                  <p className="muted-sm">All detected ATS keywords are already in your resume! You can still add custom keywords below.</p>
                ) : (
                  <div className="stack-md">
                    {groupedMissing.functional.length > 0 && (
                      <div>
                        <div className="wiz-kw-cat-title">Functional Skills</div>
                        <div className="wiz-kw-check-grid">
                          {groupedMissing.functional.map((kw) => (
                            <label key={kw} className="wiz-kw-check-pill">
                              <input
                                type="checkbox"
                                checked={selectedKeywords.includes(kw)}
                                onChange={() => toggleKeyword(kw)}
                              />
                              <span>{kw}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    )}

                    {groupedMissing.tools.length > 0 && (
                      <div>
                        <div className="wiz-kw-cat-title">Tools &amp; Technologies</div>
                        <div className="wiz-kw-check-grid">
                          {groupedMissing.tools.map((kw) => (
                            <label key={kw} className="wiz-kw-check-pill">
                              <input
                                type="checkbox"
                                checked={selectedKeywords.includes(kw)}
                                onChange={() => toggleKeyword(kw)}
                              />
                              <span>{kw}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    )}

                    {groupedMissing.certifications.length > 0 && (
                      <div>
                        <div className="wiz-kw-cat-title">Certifications / Clearances</div>
                        <div className="wiz-kw-check-grid">
                          {groupedMissing.certifications.map((kw) => (
                            <label key={kw} className="wiz-kw-check-pill">
                              <input
                                type="checkbox"
                                checked={selectedKeywords.includes(kw)}
                                onChange={() => toggleKeyword(kw)}
                              />
                              <span>{kw}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="wiz-add-kw-row">
                  <input
                    type="text"
                    placeholder="Add Keywords..."
                    value={customKeywordInput}
                    onChange={(e) => setCustomKeywordInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddCustomKeyword();
                      }
                    }}
                  />
                  <button type="button" className="btn btn-secondary btn-sm" onClick={handleAddCustomKeyword}>
                    + Add
                  </button>
                </div>
              </div>
            </div>

            {/* Section 3: Fix Missing & Partial JD Competencies */}
            <div className="wiz-panel" style={{ marginTop: 16 }}>
              <div className="row-between" style={{ marginBottom: 10 }}>
                <h3 className="wiz-panel-title" style={{ margin: 0 }}>
                  3. Fix missing or partial JD competencies ({selectedCompetencies.length}/
                  {missingOrPartialCompetencies.length})
                </h3>
                {missingOrPartialCompetencies.length > 0 && (
                  <button
                    type="button"
                    className="wiz-link-btn"
                    onClick={() => {
                      if (selectedCompetencies.length === missingOrPartialCompetencies.length) {
                        setSelectedCompetencies([]);
                      } else {
                        setSelectedCompetencies(
                          missingOrPartialCompetencies.map((c) => c.competency),
                        );
                      }
                    }}
                  >
                    {selectedCompetencies.length === missingOrPartialCompetencies.length
                      ? 'Unselect all'
                      : 'Select all'}
                  </button>
                )}
              </div>

              {scanningCompetencies ? (
                <p className="muted-sm">Scanning job competencies with local Ollama...</p>
              ) : missingOrPartialCompetencies.length === 0 ? (
                <p className="muted-sm">All detected JD competencies are already shown in your resume!</p>
              ) : (
                <div className="stack-xs">
                  {missingOrPartialCompetencies.map((item, idx) => {
                    const checked = selectedCompetencies.includes(item.competency);
                    return (
                      <div key={idx} className="stack-xs">
                        <label className="wiz-section-check" style={{ alignItems: 'flex-start' }}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedCompetencies((prev) =>
                                prev.includes(item.competency)
                                  ? prev.filter((c) => c !== item.competency)
                                  : [...prev, item.competency],
                              )
                            }
                            style={{ marginTop: 3 }}
                          />
                          <div style={{ flex: 1 }}>
                            <div style={{ fontWeight: 500, color: '#111827' }}>{item.competency}</div>
                            <div
                              className={`comp-status-${item.status}`}
                              style={{ fontSize: 11.5, marginTop: 2 }}
                            >
                              {item.status === 'partial' ? `◐ Partial: ${item.evidence}` : '✕ Not shown'}
                            </div>
                          </div>
                        </label>
                        {checked && (
                          <input
                            type="text"
                            value={competencyNotes[item.competency] ?? ''}
                            onChange={(e) =>
                              setCompetencyNotes((prev) => ({
                                ...prev,
                                [item.competency]: e.target.value,
                              }))
                            }
                            placeholder="Optional truthful context (e.g. built in coursework or side project)..."
                            style={{
                              marginLeft: 26,
                              fontSize: 12,
                              padding: '5px 10px',
                              borderRadius: 6,
                              border: '1px solid #cbd5e1',
                              background: '#ffffff',
                            }}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* STEP 2.5: Generating Loading Screen */}
        {step === 'generating' && (
          <div className="wiz-body wiz-loading-center">
            <div className="wiz-loading-card">
              <div className="wiz-progress-track">
                <div className="wiz-progress-bar" />
              </div>
              <h3 style={{ margin: '16px 0 6px' }}>Finalizing Your New Resume...</h3>
              <p className="muted-sm" style={{ margin: 0 }}>
                ⓘ Running closed-loop Balanced Truthful Alignment: mapping competencies to bullets, rewriting with Ollama, and verifying against the JD.
              </p>
            </div>
          </div>
        )}

        {/* STEP 3: Review Your New Resume (AI Rewrite | Editor | Style + Highlighted Live PDF) */}
        {step === 3 && draftSections && (
          <div className="wiz-step3-split">
            {/* Left 2/5 Panel */}
            <div className="wiz-step3-left">
              <div className="wiz-review-tabs">
                <button
                  type="button"
                  className={`wiz-review-tab ${reviewTab === 'ai' ? 'active' : ''}`}
                  onClick={() => setReviewTab('ai')}
                >
                  <SparkleIcon size={14} /> AI Rewrite
                </button>
                <button
                  type="button"
                  className={`wiz-review-tab ${reviewTab === 'editor' ? 'active' : ''}`}
                  onClick={() => setReviewTab('editor')}
                >
                  Editor
                </button>
                <button
                  type="button"
                  className={`wiz-review-tab ${reviewTab === 'style' ? 'active' : ''}`}
                  onClick={() => setReviewTab('style')}
                >
                  Style
                </button>
              </div>

              {reviewTab === 'ai' && (
                <div className="wiz-ai-tab">
                  <div className="wiz-score-jump-card">
                    <div>
                      <SparkleIcon size={16} />
                      <div className="wiz-score-jump-text">
                        {scoreAfter > scoreBefore
                          ? `Great! Your score jumped from ${scoreBefore.toFixed(1)} to ${scoreAfter.toFixed(1)}`
                          : `Your tailored resume is ready (${scoreAfter.toFixed(1)} / 10)`}
                      </div>
                    </div>
                    <SemiCircleGauge score10={scoreAfter} />
                  </div>

                  <div className="wiz-changes-box">
                    <strong>See What&apos;s Changed</strong>
                    <ul>
                      {changesSummary.map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                  </div>

                  {guardrailSummary && (
                    <div
                      className="subcard stack-xs"
                      style={{
                        background: '#ecfdf5',
                        borderColor: '#a7f3d0',
                      }}
                      data-testid="wiz-guardrail-summary"
                    >
                      <strong style={{ fontSize: 12.5, color: '#065f46' }}>
                        ✓ Truthfulness Guard ({guardrailSummary.strictness === 'strict' ? 'Strict' : 'Balanced'}):{' '}
                        {guardrailSummary.blockedCount === 0 && guardrailSummary.repairedCount === 0
                          ? '0 unverified claims detected'
                          : `Protected against ${guardrailSummary.blockedCount + guardrailSummary.repairedCount} exaggeration${guardrailSummary.blockedCount + guardrailSummary.repairedCount === 1 ? '' : 's'}`}
                      </strong>
                      {guardrailSummary.notes.length > 0 && (
                        <ul style={{ margin: '4px 0 0', paddingLeft: 16, fontSize: 11.5, color: '#065f46' }}>
                          {guardrailSummary.notes.map((n, idx) => (
                            <li key={idx}>{n}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {unbridgeableGaps.length > 0 && (
                    <div
                      className="subcard stack-xs"
                      style={{
                        background: '#fffbeb',
                        borderColor: '#fde68a',
                      }}
                      data-testid="wiz-unbridgeable-gaps"
                    >
                      <strong style={{ fontSize: 12.5, color: '#92400e' }}>
                        Honest Gaps Kept Unfabricated ({unbridgeableGaps.length})
                      </strong>
                      <p className="muted-sm" style={{ margin: 0, fontSize: 11.5, color: '#78350f' }}>
                        Balanced Truthful Alignment did not invent experience for tools/domains absent from your resume. Address these in your Cover Letter or add a truthful note in Step 2:
                      </p>
                      <ul style={{ margin: '4px 0 0', paddingLeft: 16, fontSize: 11.5, color: '#78350f' }}>
                        {unbridgeableGaps.map((g, idx) => (
                          <li key={idx}>
                            <strong>{g.competency}</strong> — {g.reason}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Live Re-Check Keywords & Competencies Against New Tailored Version */}
                  <div className="subcard stack-xs">
                    <div className="row-between">
                      <strong style={{ fontSize: 12.5 }}>
                        Verify New Version ({shownCompetenciesCount}/{competencies.length} competencies)
                      </strong>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={recheckingNew}
                        onClick={() => void handleRecheckKeywordsAndCompetencies()}
                        data-testid="wiz-recheck-btn"
                      >
                        {recheckingNew ? 'Checking...' : '↻ Re-Check Keywords & Competencies'}
                      </button>
                    </div>
                    {styleSavedNotice && (
                      <div className="muted-sm" style={{ color: '#047857', fontSize: 11.5 }}>
                        ✓ {styleSavedNotice}
                      </div>
                    )}
                    {showRecheckDetails && (
                      <div className="stack-xs" style={{ marginTop: 4 }}>
                        <div className="row-wrap" style={{ gap: 4 }}>
                          {keywordAnalysis.matched.slice(0, 12).map((kw) => (
                            <span key={kw} className="wiz-kw-chip matched" style={{ fontSize: 11 }}>
                              ✓ {kw}
                            </span>
                          ))}
                          {keywordAnalysis.missing.slice(0, 8).map((kw) => (
                            <span key={kw} className="wiz-kw-chip" style={{ fontSize: 11 }}>
                              + {kw}
                            </span>
                          ))}
                        </div>
                        {competencies.length > 0 && (
                          <div className="stack-xs" style={{ maxHeight: 160, overflowY: 'auto' }}>
                            {competencies.map((c, idx) => (
                              <div
                                key={idx}
                                style={{
                                  fontSize: 11.5,
                                  padding: '5px 8px',
                                  borderRadius: 6,
                                  background: '#f8fafc',
                                  border: '1px solid #eef2f7',
                                }}
                              >
                                <div style={{ color: '#111827' }}>{c.competency}</div>
                                <div className={`comp-status-${c.status}`} style={{ fontWeight: 600 }}>
                                  {c.status === 'shown' ? '✓ ' : c.status === 'partial' ? '◐ ' : '✕ '}
                                  {c.evidence}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {chatMessages.length > 0 && (
                    <div className="wiz-chat-log">
                      {chatMessages.map((m, idx) => (
                        <div key={idx} className={`wiz-chat-bubble ${m.role}`}>
                          {m.text}
                        </div>
                      ))}
                    </div>
                  )}

                  <form
                    className="wiz-chat-input-box"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleQuickAiTweak(chatInput);
                    }}
                  >
                    <textarea
                      rows={2}
                      placeholder="Tell me how you'd like to tweak your resume... (Press Enter to send)"
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          if (!chatBusy && chatInput.trim()) {
                            void handleQuickAiTweak(chatInput);
                          }
                        }
                      }}
                    />
                    <button
                      type="submit"
                      className="wiz-chat-send-btn"
                      disabled={chatBusy || !chatInput.trim()}
                      title="Send"
                    >
                      {chatBusy ? '…' : '↑'}
                    </button>
                  </form>
                </div>
              )}

              {reviewTab === 'editor' && (
                <div className="wiz-editor-scroll stack-sm">
                  {/* Saved Keywords & Competencies Verification Bar in View/Editor Mode */}
                  <div className="subcard stack-xs" style={{ flexShrink: 0 }}>
                    <div className="row-between">
                      <strong style={{ fontSize: 12.5 }}>
                        Checks ({keywordAnalysis.matched.length}/{keywordAnalysis.total} keywords ·{' '}
                        {shownCompetenciesCount}/{competencies.length} competencies)
                      </strong>
                      <div className="row-wrap" style={{ gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setShowRecheckDetails((prev) => !prev)}
                        >
                          {showRecheckDetails ? 'Hide' : 'Show'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-dark btn-sm"
                          disabled={recheckingNew}
                          onClick={() => void handleRecheckKeywordsAndCompetencies()}
                        >
                          {recheckingNew ? 'Checking...' : '↻ Re-Check'}
                        </button>
                      </div>
                    </div>
                    {showRecheckDetails && (
                      <div className="stack-xs" style={{ marginTop: 4 }}>
                        <div className="row-wrap" style={{ gap: 4 }}>
                          {keywordAnalysis.matched.slice(0, 12).map((kw) => (
                            <span key={kw} className="wiz-kw-chip matched" style={{ fontSize: 11 }}>
                              ✓ {kw}
                            </span>
                          ))}
                          {keywordAnalysis.missing.slice(0, 8).map((kw) => (
                            <span key={kw} className="wiz-kw-chip" style={{ fontSize: 11 }}>
                              + {kw}
                            </span>
                          ))}
                        </div>
                        {competencies.length > 0 && (
                          <div className="stack-xs" style={{ maxHeight: 150, overflowY: 'auto' }}>
                            {competencies.map((c, idx) => (
                              <div
                                key={idx}
                                style={{
                                  fontSize: 11.5,
                                  padding: '5px 8px',
                                  borderRadius: 6,
                                  background: '#f8fafc',
                                  border: '1px solid #eef2f7',
                                }}
                              >
                                <div style={{ color: '#111827' }}>{c.competency}</div>
                                <div className={`comp-status-${c.status}`} style={{ fontWeight: 600 }}>
                                  {c.status === 'shown' ? '✓ ' : c.status === 'partial' ? '◐ ' : '✕ '}
                                  {c.evidence}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="wiz-note-banner">
                    <div>
                      <strong>Note:</strong> Edits here apply only to this tailored resume. For major
                      updates like editing experiences across all jobs, update your Base Resume.
                    </div>
                    {onEditBaseResume && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        style={{ width: '100%', marginTop: 8, background: '#ffffff' }}
                        onClick={onEditBaseResume}
                      >
                        Edit Base Resume
                      </button>
                    )}
                  </div>

                  {/* Accordion: Summary */}
                  <div className="wiz-acc-card">
                    <button
                      type="button"
                      className="wiz-acc-header"
                      onClick={() => setOpenAccordion((prev) => (prev === 'summary' ? null : 'summary'))}
                    >
                      <span>Summary</span>
                      <span>{openAccordion === 'summary' ? '⌃' : '⌄'}</span>
                    </button>
                    {openAccordion === 'summary' && (
                      <div className="wiz-acc-body">
                        <textarea
                          rows={6}
                          className="wiz-acc-textarea"
                          value={draftSections.summary}
                          onChange={(e) =>
                            setDraftSections({ ...draftSections, summary: e.target.value })
                          }
                        />
                      </div>
                    )}
                  </div>

                  {/* Accordion: EDUCATION */}
                  <div className="wiz-acc-card">
                    <button
                      type="button"
                      className="wiz-acc-header"
                      onClick={() =>
                        setOpenAccordion((prev) => (prev === 'education' ? null : 'education'))
                      }
                    >
                      <span>EDUCATION</span>
                      <span>{openAccordion === 'education' ? '⌃' : '⌄'}</span>
                    </button>
                    {openAccordion === 'education' && (
                      <div className="wiz-acc-body stack-xs">
                        {draftSections.education.map((edu, idx) => (
                          <div key={edu.id} className="subcard stack-xs">
                            <input
                              type="text"
                              value={edu.institution}
                              placeholder="Institution"
                              onChange={(e) =>
                                setDraftSections({
                                  ...draftSections,
                                  education: draftSections.education.map((item, i) =>
                                    i === idx ? { ...item, institution: e.target.value } : item,
                                  ),
                                })
                              }
                            />
                            <input
                              type="text"
                              value={edu.degree}
                              placeholder="Degree"
                              onChange={(e) =>
                                setDraftSections({
                                  ...draftSections,
                                  education: draftSections.education.map((item, i) =>
                                    i === idx ? { ...item, degree: e.target.value } : item,
                                  ),
                                })
                              }
                            />
                            <input
                              type="text"
                              value={edu.field ?? ''}
                              placeholder="Field of Study"
                              onChange={(e) =>
                                setDraftSections({
                                  ...draftSections,
                                  education: draftSections.education.map((item, i) =>
                                    i === idx ? { ...item, field: e.target.value } : item,
                                  ),
                                })
                              }
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Accordion: EXPERIENCE (Jobright nested entry cards + individual bullet boxes + 1-click Fix) */}
                  <div className="wiz-acc-card">
                    <button
                      type="button"
                      className="wiz-acc-header"
                      onClick={() =>
                        setOpenAccordion((prev) => (prev === 'experience' ? null : 'experience'))
                      }
                    >
                      <span>EXPERIENCE ({draftSections.experience.length})</span>
                      <span>{openAccordion === 'experience' ? '⌃' : '⌄'}</span>
                    </button>
                    {openAccordion === 'experience' && (
                      <div className="wiz-acc-body stack-sm">
                        {draftSections.experience.map((exp, idx) => {
                          const isExpanded =
                            openSubEntryId === exp.id || (openSubEntryId === null && idx === 0);
                          return (
                            <div key={exp.id} className="wiz-sub-card">
                              <button
                                type="button"
                                className="wiz-sub-header"
                                onClick={() =>
                                  setOpenSubEntryId((prev) => (prev === exp.id ? '__none__' : exp.id))
                                }
                              >
                                <span>{exp.company || 'Experience'}</span>
                                <span>{isExpanded ? '⌃' : '⌄'}</span>
                              </button>
                              {isExpanded && (
                                <div className="wiz-sub-body">
                                  <input
                                    type="text"
                                    className="wiz-field-input"
                                    placeholder="Company"
                                    value={exp.company}
                                    onChange={(e) =>
                                      setDraftSections({
                                        ...draftSections,
                                        experience: draftSections.experience.map((item, i) =>
                                          i === idx ? { ...item, company: e.target.value } : item,
                                        ),
                                      })
                                    }
                                  />
                                  <input
                                    type="text"
                                    className="wiz-field-input"
                                    placeholder="Role / Title"
                                    value={exp.role}
                                    onChange={(e) =>
                                      setDraftSections({
                                        ...draftSections,
                                        experience: draftSections.experience.map((item, i) =>
                                          i === idx ? { ...item, role: e.target.value } : item,
                                        ),
                                      })
                                    }
                                  />
                                  <div className="wiz-date-pair">
                                    <input
                                      type="text"
                                      className="wiz-field-input"
                                      placeholder="Start Date"
                                      value={exp.startDate}
                                      onChange={(e) =>
                                        setDraftSections({
                                          ...draftSections,
                                          experience: draftSections.experience.map((item, i) =>
                                            i === idx ? { ...item, startDate: e.target.value } : item,
                                          ),
                                        })
                                      }
                                    />
                                    <span className="muted-sm">→</span>
                                    <input
                                      type="text"
                                      className="wiz-field-input"
                                      placeholder="End Date"
                                      value={exp.endDate}
                                      onChange={(e) =>
                                        setDraftSections({
                                          ...draftSections,
                                          experience: draftSections.experience.map((item, i) =>
                                            i === idx ? { ...item, endDate: e.target.value } : item,
                                          ),
                                        })
                                      }
                                    />
                                  </div>
                                  <input
                                    type="text"
                                    className="wiz-field-input"
                                    placeholder="Location..."
                                    value={exp.location ?? ''}
                                    onChange={(e) =>
                                      setDraftSections({
                                        ...draftSections,
                                        experience: draftSections.experience.map((item, i) =>
                                          i === idx ? { ...item, location: e.target.value } : item,
                                        ),
                                      })
                                    }
                                  />
                                  <div className="wiz-date-pair">
                                    <input
                                      type="text"
                                      className="wiz-field-input"
                                      placeholder="Link Label (Website link)"
                                      value={exp.urlLabel ?? ''}
                                      onChange={(e) =>
                                        setDraftSections({
                                          ...draftSections,
                                          experience: draftSections.experience.map((item, i) =>
                                            i === idx ? { ...item, urlLabel: e.target.value } : item,
                                          ),
                                        })
                                      }
                                    />
                                    <span className="muted-sm">🔗</span>
                                    <input
                                      type="url"
                                      className="wiz-field-input"
                                      placeholder="https://..."
                                      value={exp.url ?? ''}
                                      onChange={(e) =>
                                        setDraftSections({
                                          ...draftSections,
                                          experience: draftSections.experience.map((item, i) =>
                                            i === idx ? { ...item, url: e.target.value } : item,
                                          ),
                                        })
                                      }
                                    />
                                  </div>

                                  {exp.bullets.map((bullet, bIdx) => {
                                    const bKey = `experience_${exp.id}_${bIdx}`;
                                    return (
                                      <div key={bIdx} className="wiz-bullet-box">
                                        <span className="muted-sm" style={{ paddingTop: 2 }}>•</span>
                                        <textarea
                                          rows={3}
                                          value={bullet}
                                          placeholder="Describe achievement & metrics..."
                                          onChange={(e) => {
                                            const nextBullets = [...exp.bullets];
                                            nextBullets[bIdx] = e.target.value;
                                            setDraftSections({
                                              ...draftSections,
                                              experience: draftSections.experience.map((item, i) =>
                                                i === idx ? { ...item, bullets: nextBullets } : item,
                                              ),
                                            });
                                          }}
                                        />
                                        <div className="wiz-bullet-actions">
                                          <button
                                            type="button"
                                            className="wiz-bullet-fix-btn"
                                            disabled={fixingBulletKey !== null}
                                            onClick={() =>
                                              void handleFixSingleBullet(
                                                'experience',
                                                exp.id,
                                                exp.company,
                                                bIdx,
                                                bullet,
                                              )
                                            }
                                            title="AI Rewrite this bullet only"
                                          >
                                            {fixingBulletKey === bKey ? '…' : '✨ Fix'}
                                          </button>
                                          <button
                                            type="button"
                                            className="bre-chip-x"
                                            title="Delete bullet"
                                            onClick={() => {
                                              const nextBullets = exp.bullets.filter((_, i) => i !== bIdx);
                                              setDraftSections({
                                                ...draftSections,
                                                experience: draftSections.experience.map((item, i) =>
                                                  i === idx ? { ...item, bullets: nextBullets } : item,
                                                ),
                                              });
                                            }}
                                          >
                                            ×
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}

                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    style={{ alignSelf: 'flex-start' }}
                                    onClick={() =>
                                      setDraftSections({
                                        ...draftSections,
                                        experience: draftSections.experience.map((item, i) =>
                                          i === idx ? { ...item, bullets: [...item.bullets, ''] } : item,
                                        ),
                                      })
                                    }
                                  >
                                    + Bullet Points
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}

                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{ alignSelf: 'flex-start' }}
                          onClick={() => {
                            const newId = `exp_${Date.now()}`;
                            setDraftSections({
                              ...draftSections,
                              experience: [
                                ...draftSections.experience,
                                {
                                  id: newId,
                                  company: 'New Experience',
                                  role: '',
                                  startDate: '',
                                  endDate: 'Present',
                                  bullets: [''],
                                },
                              ],
                            });
                            setOpenSubEntryId(newId);
                          }}
                        >
                          + Experience
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Accordion: PROJECTS (Jobright nested entry cards + individual bullet boxes + 1-click Fix) */}
                  <div className="wiz-acc-card">
                    <button
                      type="button"
                      className="wiz-acc-header"
                      onClick={() =>
                        setOpenAccordion((prev) => (prev === 'projects' ? null : 'projects'))
                      }
                    >
                      <span>PROJECTS ({draftSections.projects.length})</span>
                      <span>{openAccordion === 'projects' ? '⌃' : '⌄'}</span>
                    </button>
                    {openAccordion === 'projects' && (
                      <div className="wiz-acc-body stack-sm">
                        {draftSections.projects.map((proj, idx) => {
                          const isExpanded =
                            openSubEntryId === proj.id || (openSubEntryId === null && idx === 0);
                          const projLines = proj.description
                            ? proj.description.split(/\r?\n/)
                            : [''];
                          return (
                            <div key={proj.id} className="wiz-sub-card">
                              <button
                                type="button"
                                className="wiz-sub-header"
                                onClick={() =>
                                  setOpenSubEntryId((prev) => (prev === proj.id ? '__none__' : proj.id))
                                }
                              >
                                <span>{proj.name || 'Project'}</span>
                                <span>{isExpanded ? '⌃' : '⌄'}</span>
                              </button>
                              {isExpanded && (
                                <div className="wiz-sub-body">
                                  <input
                                    type="text"
                                    className="wiz-field-input"
                                    placeholder="Project Name"
                                    value={proj.name}
                                    onChange={(e) =>
                                      setDraftSections({
                                        ...draftSections,
                                        projects: draftSections.projects.map((item, i) =>
                                          i === idx ? { ...item, name: e.target.value } : item,
                                        ),
                                      })
                                    }
                                  />
                                  <div className="wiz-date-pair">
                                    <input
                                      type="text"
                                      className="wiz-field-input"
                                      placeholder="Link Label (GitHub)"
                                      value={proj.urlLabel ?? ''}
                                      onChange={(e) =>
                                        setDraftSections({
                                          ...draftSections,
                                          projects: draftSections.projects.map((item, i) =>
                                            i === idx ? { ...item, urlLabel: e.target.value } : item,
                                          ),
                                        })
                                      }
                                    />
                                    <span className="muted-sm">🔗</span>
                                    <input
                                      type="url"
                                      className="wiz-field-input"
                                      placeholder="https://github.com/..."
                                      value={proj.url ?? ''}
                                      onChange={(e) =>
                                        setDraftSections({
                                          ...draftSections,
                                          projects: draftSections.projects.map((item, i) =>
                                            i === idx ? { ...item, url: e.target.value } : item,
                                          ),
                                        })
                                      }
                                    />
                                  </div>
                                  <div className="wiz-date-pair">
                                    <input
                                      type="text"
                                      className="wiz-field-input"
                                      placeholder="Start Date (Jun 2026)"
                                      value={proj.startDate ?? ''}
                                      onChange={(e) =>
                                        setDraftSections({
                                          ...draftSections,
                                          projects: draftSections.projects.map((item, i) =>
                                            i === idx ? { ...item, startDate: e.target.value } : item,
                                          ),
                                        })
                                      }
                                    />
                                    <span className="muted-sm">→</span>
                                    <input
                                      type="text"
                                      className="wiz-field-input"
                                      placeholder="End Date (Present)"
                                      value={proj.endDate ?? ''}
                                      onChange={(e) =>
                                        setDraftSections({
                                          ...draftSections,
                                          projects: draftSections.projects.map((item, i) =>
                                            i === idx ? { ...item, endDate: e.target.value } : item,
                                          ),
                                        })
                                      }
                                    />
                                  </div>
                                  <input
                                    type="text"
                                    className="wiz-field-input"
                                    placeholder="Location..."
                                    value={proj.location ?? ''}
                                    onChange={(e) =>
                                      setDraftSections({
                                        ...draftSections,
                                        projects: draftSections.projects.map((item, i) =>
                                          i === idx ? { ...item, location: e.target.value } : item,
                                        ),
                                      })
                                    }
                                  />
                                  <input
                                    type="text"
                                    className="wiz-field-input"
                                    placeholder="Organization..."
                                    value={proj.organization ?? ''}
                                    onChange={(e) =>
                                      setDraftSections({
                                        ...draftSections,
                                        projects: draftSections.projects.map((item, i) =>
                                          i === idx ? { ...item, organization: e.target.value } : item,
                                        ),
                                      })
                                    }
                                  />

                                  {projLines.map((line, lIdx) => {
                                    const bKey = `projects_${proj.id}_${lIdx}`;
                                    return (
                                      <div key={lIdx} className="wiz-bullet-box">
                                        <span className="muted-sm" style={{ paddingTop: 2 }}>•</span>
                                        <textarea
                                          rows={3}
                                          value={line}
                                          placeholder="Describe project architecture & impact..."
                                          onChange={(e) => {
                                            const updated = [...projLines];
                                            updated[lIdx] = e.target.value;
                                            setDraftSections({
                                              ...draftSections,
                                              projects: draftSections.projects.map((item, i) =>
                                                i === idx
                                                  ? { ...item, description: updated.join('\n') }
                                                  : item,
                                              ),
                                            });
                                          }}
                                        />
                                        <div className="wiz-bullet-actions">
                                          <button
                                            type="button"
                                            className="wiz-bullet-fix-btn"
                                            disabled={fixingBulletKey !== null}
                                            onClick={() =>
                                              void handleFixSingleBullet(
                                                'projects',
                                                proj.id,
                                                proj.name,
                                                lIdx,
                                                line,
                                              )
                                            }
                                            title="AI Rewrite this project bullet only"
                                          >
                                            {fixingBulletKey === bKey ? '…' : '✨ Fix'}
                                          </button>
                                          <button
                                            type="button"
                                            className="bre-chip-x"
                                            title="Delete bullet"
                                            onClick={() => {
                                              const updated = projLines.filter((_, i) => i !== lIdx);
                                              setDraftSections({
                                                ...draftSections,
                                                projects: draftSections.projects.map((item, i) =>
                                                  i === idx
                                                    ? { ...item, description: updated.join('\n') }
                                                    : item,
                                                ),
                                              });
                                            }}
                                          >
                                            ×
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}

                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    style={{ alignSelf: 'flex-start' }}
                                    onClick={() =>
                                      setDraftSections({
                                        ...draftSections,
                                        projects: draftSections.projects.map((item, i) =>
                                          i === idx
                                            ? { ...item, description: [...projLines, ''].join('\n') }
                                            : item,
                                        ),
                                      })
                                    }
                                  >
                                    + Bullet Points
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}

                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{ alignSelf: 'flex-start' }}
                          onClick={() => {
                            const newId = `proj_${Date.now()}`;
                            setDraftSections({
                              ...draftSections,
                              projects: [
                                ...draftSections.projects,
                                {
                                  id: newId,
                                  name: 'New Project',
                                  description: '',
                                  technologies: [],
                                  urlLabel: 'GitHub',
                                  url: '',
                                  startDate: '',
                                  endDate: 'Present',
                                },
                              ],
                            });
                            setOpenSubEntryId(newId);
                          }}
                        >
                          + Projects
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Accordion: TECHNICAL SKILLS */}
                  <div className="wiz-acc-card">
                    <button
                      type="button"
                      className="wiz-acc-header"
                      onClick={() => setOpenAccordion((prev) => (prev === 'skills' ? null : 'skills'))}
                    >
                      <span>TECHNICAL SKILLS</span>
                      <span>{openAccordion === 'skills' ? '⌃' : '⌄'}</span>
                    </button>
                    {openAccordion === 'skills' && (
                      <div className="wiz-acc-body stack-xs">
                        {(() => {
                          const rows = groupSkillsByCategory(draftSections.skills);

                          const updateCategorySkills = (catLabel: string, rawText: string) => {
                            const editedItems = rawText
                              .split(',')
                              .map((s) => s.trim())
                              .filter(Boolean);
                            const rebuilt: string[] = [];
                            for (const row of rows) {
                              if (row.label === catLabel) {
                                rebuilt.push(...editedItems);
                              } else {
                                rebuilt.push(...row.items);
                              }
                            }
                            setDraftSections({
                              ...draftSections,
                              skills: rebuilt,
                            });
                          };

                          return (
                            <>
                              {rows.map((row) => (
                                <div
                                  key={row.label}
                                  className="wiz-bullet-box"
                                  style={{ flexDirection: 'column', gap: 4, padding: '8px 10px' }}
                                >
                                  <div
                                    style={{
                                      fontSize: 12,
                                      fontWeight: 700,
                                      color: '#111827',
                                    }}
                                  >
                                    {row.label}
                                  </div>
                                  <textarea
                                    rows={2}
                                    style={{ width: '100%' }}
                                    value={row.items.join(', ')}
                                    onChange={(e) => updateCategorySkills(row.label, e.target.value)}
                                    placeholder={`Enter ${row.label.toLowerCase()} separated by commas...`}
                                  />
                                </div>
                              ))}
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                style={{ alignSelf: 'flex-start' }}
                                onClick={() => {
                                  const next = window.prompt('Add skill(s) (comma-separated):');
                                  if (!next || !next.trim()) return;
                                  const toAdd = next
                                    .split(',')
                                    .map((s) => s.trim())
                                    .filter(Boolean);
                                  if (toAdd.length === 0) return;
                                  setDraftSections({
                                    ...draftSections,
                                    skills: [...draftSections.skills, ...toAdd],
                                  });
                                }}
                              >
                                + Add Skill
                              </button>
                            </>
                          );
                        })()}
                      </div>
                    )}
                  </div>

                  {/* Accordion: PUBLICATIONS & CERTIFICATIONS */}
                  <div className="wiz-acc-card">
                    <button
                      type="button"
                      className="wiz-acc-header"
                      onClick={() => setOpenAccordion((prev) => (prev === 'certs' ? null : 'certs'))}
                    >
                      <span>PUBLICATIONS &amp; CERTIFICATIONS</span>
                      <span>{openAccordion === 'certs' ? '⌃' : '⌄'}</span>
                    </button>
                    {openAccordion === 'certs' && (
                      <div className="wiz-acc-body stack-xs">
                        {draftSections.certifications.map((cert, cIdx) => (
                          <div
                            key={cIdx}
                            className="wiz-bullet-box"
                            style={{ alignItems: 'flex-start', padding: '8px 10px' }}
                          >
                            <textarea
                              rows={2}
                              style={{ flex: 1 }}
                              value={cert}
                              placeholder="Title: brief description of publication or certification..."
                              onChange={(e) => {
                                const nextCerts = [...draftSections.certifications];
                                nextCerts[cIdx] = e.target.value;
                                setDraftSections({
                                  ...draftSections,
                                  certifications: nextCerts,
                                });
                              }}
                            />
                            <button
                              type="button"
                              className="bre-chip-x"
                              title="Remove entry"
                              onClick={() =>
                                setDraftSections({
                                  ...draftSections,
                                  certifications: draftSections.certifications.filter((_, i) => i !== cIdx),
                                })
                              }
                            >
                              ×
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{ alignSelf: 'flex-start' }}
                          onClick={() =>
                            setDraftSections({
                              ...draftSections,
                              certifications: [...draftSections.certifications, ''],
                            })
                          }
                        >
                          + Add Publication / Certification
                        </button>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    className="btn btn-mint btn-sm"
                    disabled={saving}
                    onClick={() => void handleSaveStep3Edits()}
                  >
                    {saving ? 'Saving...' : 'Save Edits'}
                  </button>
                </div>
              )}

              {reviewTab === 'style' && (
                <div className="wiz-editor-scroll stack-sm">
                  <ResumeStylePanel
                    config={styleConfig}
                    onChange={(nextCfg) => setStyleConfig(nextCfg)}
                  />
                  <button
                    type="button"
                    className="btn btn-mint btn-sm"
                    onClick={() =>
                      void handlePersistStyleConfig(styleConfig, 'Saved style settings for this version.')
                    }
                  >
                    Save Style for This Version
                  </button>
                  {styleSavedNotice && (
                    <div className="muted-sm" style={{ color: '#047857', fontSize: 12 }}>
                      ✓ {styleSavedNotice}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right 3/5 Live Highlighted PDF Preview */}
            <div className="wiz-step3-right">
              <div className="wiz-pdf-toolbar">
                <span className="wiz-pdf-filename">
                  {activeBase?.name || 'Tailored_Resume'}_{job.title.slice(0, 28)}
                </span>
                <div className="row-wrap">
                  <label className="wiz-toggle-label">
                    <input
                      type="checkbox"
                      checked={highlightChanges}
                      onChange={(e) => setHighlightChanges(e.target.checked)}
                    />
                    <span>Highlight Changes</span>
                  </label>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={fittingOnePage}
                    onClick={() => void handleFitToOnePage()}
                  >
                    {fittingOnePage ? 'Fitting...' : 'Fit to one page'}
                  </button>
                </div>
              </div>
              {renderingPdf && <div className="muted-sm" style={{ padding: '4px 12px' }}>Updating live PDF...</div>}
              {livePdfUrl ? (
                <iframe
                  title="Custom Tailored Resume Preview"
                  className="wiz-pdf-iframe"
                  src={livePdfUrl}
                />
              ) : (
                <div className="pdf-preview-placeholder">Rendering tailored PDF...</div>
              )}
            </div>
          </div>
        )}

        {/* Bottom Footer CTA Bar */}
        <footer className="wiz-footer">
          {step === 1 && (
            <button
              type="button"
              className="btn btn-mint wiz-primary-cta"
              onClick={() => setStep(2)}
              data-testid="wiz-step1-next-btn"
            >
              Improve My Resume for This Job
            </button>
          )}

          {step === 2 && (
            <div className="row-wrap">
              <button
                type="button"
                className="wiz-circle-back"
                onClick={() => setStep(1)}
                title="Back"
              >
                ←
              </button>
              <button
                type="button"
                className="btn btn-mint wiz-primary-cta"
                onClick={() => void handleGenerateCustomResume()}
                data-testid="wiz-generate-btn"
              >
                Generate My New Resume
              </button>
            </div>
          )}

          {step === 'generating' && (
            <div className="row-wrap">
              <button type="button" className="btn btn-mint wiz-primary-cta" disabled>
                Generating...
              </button>
            </div>
          )}

          {step === 3 && tailoredResume && (
            <div className="row-wrap">
              {!isViewMode && (
                <button
                  type="button"
                  className="wiz-circle-back"
                  onClick={() => setStep(2)}
                  title="Back to Align Your Resume"
                >
                  ←
                </button>
              )}
              <a
                className="btn btn-secondary wiz-footer-btn"
                href={apiClient.getResumeExportUrl(job.id, 'pdf', tailoredResume.version, {
                  style: styleConfig.presetStyle,
                  embeddedLinks: styleConfig.embeddedLinks,
                  styleConfig,
                })}
                download
              >
                <DownloadIcon size={15} /> Download Resume
              </a>
              <button
                type="button"
                className="btn btn-mint wiz-footer-btn"
                onClick={() => {
                  setIsViewMode(false);
                  setStep(1);
                }}
              >
                Regenerate
              </button>
              <a
                className="btn btn-dark wiz-footer-btn"
                href={applyHref}
                target="_blank"
                rel="noreferrer"
              >
                ⚡ APPLY NOW
              </a>
            </div>
          )}
        </footer>
      </div>
    </div>
  );
};
