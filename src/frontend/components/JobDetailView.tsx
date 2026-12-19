import React, { useEffect, useState } from 'react';
import type { ApplicationRecord, CoverLetterRecord, JobPosting } from '../../shared/types.js';
import { isSampleFixtureJob, resolveJobApplyUrl } from '../../shared/url-helper.js';
import { apiClient } from '../api/client.js';
import { CoverLetterWizard } from './CoverLetterWizard.js';
import { CustomResumeWizard } from './CustomResumeWizard.js';
import { JobFitCopilot } from './JobFitCopilot.js';
import {
  CalendarIcon,
  ClockIcon,
  DollarIcon,
  GlobeIcon,
  HeartIcon,
  HomeWorkIcon,
  InfoIcon,
  LevelIcon,
  MailIcon,
  MapPinIcon,
  SparkleIcon,
  ThumbsUpIcon,
  UsersIcon,
} from './Icons.js';
import { ResumeEditorView } from './ResumeEditorView.js';

export type JobDetailSectionTab = 'overview' | 'company' | 'resume' | 'cover-letter';

interface JobDetailViewProps {
  job: JobPosting;
  allJobs: JobPosting[];
  application?: ApplicationRecord;
  initialSection?: JobDetailSectionTab;
  onBack: () => void;
  onSelectJobId: (jobId: string) => void;
  onToggleLike: (jobId: string) => Promise<void>;
  onSaveToTracker: (jobId: string) => Promise<void>;
  onTailoredResumeChanged: () => Promise<void>;
}

function getMatchTier(score: number): string {
  if (score >= 80) return 'STRONG MATCH';
  if (score >= 60) return 'GOOD MATCH';
  if (score >= 40) return 'FAIR MATCH';
  return 'STRETCH';
}

export const JobDetailView: React.FC<JobDetailViewProps> = ({
  job,
  allJobs,
  application,
  initialSection = 'overview',
  onBack,
  onSelectJobId,
  onToggleLike,
  onSaveToTracker,
  onTailoredResumeChanged,
}) => {
  const [sectionTab, setSectionTab] = useState<JobDetailSectionTab>(initialSection);
  const [coverLetter, setCoverLetter] = useState<CoverLetterRecord | null>(null);
  const [coverDraft, setCoverDraft] = useState('');
  const [coverInstruction, setCoverInstruction] = useState('');
  const [showFitAnalysis, setShowFitAnalysis] = useState(false);
  const [generatingCover, setGeneratingCover] = useState(false);
  const [savingCover, setSavingCover] = useState(false);
  const [coverNotice, setCoverNotice] = useState<string | null>(null);
  const [coverWarning, setCoverWarning] = useState<string | null>(null);
  const [liveJob, setLiveJob] = useState<JobPosting>(job);
  const [existingTailored, setExistingTailored] = useState<{ version: number; updatedAt: string } | null>(null);
  const [tailoredVersions, setTailoredVersions] = useState<
    Array<{ version: number; savedAt: string; note?: string }>
  >([]);
  const [selectedTailoredVersion, setSelectedTailoredVersion] = useState<number | null>(null);
  const [competencyViewMode, setCompetencyViewMode] = useState<'tailored' | 'primary'>('primary');
  const [analyzingJd, setAnalyzingJd] = useState(false);
  const [analyzingComp, setAnalyzingComp] = useState(false);
  const [jdNotice, setJdNotice] = useState<string | null>(null);
  const [showCustomWizard, setShowCustomWizard] = useState(false);
  const [showCoverWizard, setShowCoverWizard] = useState(false);

  useEffect(() => {
    setLiveJob(job);
    setJdNotice(null);
  }, [job]);

  useEffect(() => {
    setSectionTab(initialSection);
  }, [initialSection, job.id]);

  async function handleAnalyzeJd() {
    setAnalyzingJd(true);
    setJdNotice(null);
    try {
      const res = await apiClient.analyzeJobJd(liveJob.id);
      setLiveJob(res.job);
      setJdNotice(
        res.warning ||
          `Extracted ${res.extractedRequirements.requiredSkills.length} required & ${res.extractedRequirements.preferredSkills.length} preferred skills (${res.extractedRequirements.analyzedBy}).`,
      );
      await onTailoredResumeChanged();
    } catch (err) {
      setJdNotice(err instanceof Error ? err.message : 'JD analysis failed');
    } finally {
      setAnalyzingJd(false);
    }
  }

  async function handleAnalyzeCompetencies() {
    setAnalyzingComp(true);
    setJdNotice(null);
    try {
      const target: 'primary' | 'tailored' = existingTailored ? competencyViewMode : 'primary';
      const ver =
        target === 'tailored'
          ? selectedTailoredVersion ?? existingTailored?.version
          : undefined;
      const res = await apiClient.analyzeJobCompetencies(liveJob.id, target, ver);
      setLiveJob(res.job);
      if (res.warning) setJdNotice(res.warning);
      await onTailoredResumeChanged();
    } catch (err) {
      setJdNotice(err instanceof Error ? err.message : 'Competency analysis failed');
    } finally {
      setAnalyzingComp(false);
    }
  }

  useEffect(() => {
    let active = true;
    setCoverNotice(null);
    setCoverWarning(null);
    void Promise.all([apiClient.getCoverLetter(job.id), apiClient.getJobDetails(job.id)])
      .then(([clRes, detRes]) => {
        if (!active) return;
        setCoverLetter(clRes.coverLetter);
        setCoverDraft(clRes.coverLetter?.content ?? '');
        if (detRes.tailoredResume && detRes.tailoredResume.version > 1) {
          const versionsDesc = (detRes.tailoredResume.versions ?? [])
            .filter((v) => v.version > 1)
            .map((v) => ({ version: v.version, savedAt: v.savedAt, note: v.note }))
            .sort((a, b) => b.version - a.version);
          setExistingTailored({
            version: detRes.tailoredResume.version,
            updatedAt: detRes.tailoredResume.updatedAt,
          });
          setTailoredVersions(versionsDesc);
          setSelectedTailoredVersion(detRes.tailoredResume.version);
          setCompetencyViewMode('tailored');
        } else {
          setExistingTailored(null);
          setTailoredVersions([]);
          setSelectedTailoredVersion(null);
          setCompetencyViewMode('primary');
        }
      })
      .catch(() => {
        // Ignore initial load error
      });
    return () => {
      active = false;
    };
  }, [job.id]);

  async function handleGenerateCoverLetter() {
    setGeneratingCover(true);
    setCoverNotice(null);
    setCoverWarning(null);
    try {
      const res = await apiClient.generateCoverLetter(job.id, coverInstruction.trim() || undefined);
      setCoverLetter(res.coverLetter);
      setCoverDraft(res.coverLetter.content);
      if (res.warning) {
        setCoverWarning(res.warning);
      } else {
        setCoverNotice('Cover letter generated with local Ollama.');
      }
    } catch (err) {
      setCoverWarning(err instanceof Error ? err.message : 'Failed to generate cover letter');
    } finally {
      setGeneratingCover(false);
    }
  }

  async function handleSaveCoverLetter() {
    setSavingCover(true);
    setCoverNotice(null);
    try {
      const res = await apiClient.saveCoverLetter(job.id, coverDraft);
      setCoverLetter(res.coverLetter);
      setCoverNotice('Cover letter saved and synced for autofill.');
    } catch (err) {
      setCoverWarning(err instanceof Error ? err.message : 'Failed to save cover letter');
    } finally {
      setSavingCover(false);
    }
  }

  const applyHref = resolveJobApplyUrl(liveJob, window.location.origin);
  const isDemo = isSampleFixtureJob(liveJob);
  const sd = liveJob.structuredDetails;
  const hasTailoredToggle = Boolean(existingTailored || sd?.primaryCompetencyMatrix?.length);
  const activeTailoredVer = selectedTailoredVersion ?? existingTailored?.version ?? null;
  const primaryMatrix = sd?.primaryCompetencyMatrix ?? (!existingTailored ? sd?.competencyMatrix : undefined);
  const tailoredMatrix =
    activeTailoredVer !== null
      ? sd?.tailoredCompetencyMatrices?.[activeTailoredVer] ??
        (activeTailoredVer === existingTailored?.version ? sd?.competencyMatrix : undefined)
      : existingTailored
        ? sd?.competencyMatrix
        : undefined;
  const displayedCompetencies =
    hasTailoredToggle && competencyViewMode === 'primary'
      ? primaryMatrix
      : hasTailoredToggle && competencyViewMode === 'tailored'
        ? tailoredMatrix
        : sd?.competencyMatrix;
  const primaryShownCount = primaryMatrix ? primaryMatrix.filter((c) => c.status === 'shown').length : null;
  const tailoredShownCount = tailoredMatrix ? tailoredMatrix.filter((c) => c.status === 'shown').length : null;
  const companyInfo = sd?.companyInfo;
  const totalSkills = liveJob.match.matchedSkills.length + liveJob.match.missingSkills.length;
  const skillPct =
    totalSkills > 0 ? Math.round((liveJob.match.matchedSkills.length / totalSkills) * 100) : liveJob.match.score;
  const keywordPct = Math.round((liveJob.match.keywordCoverage ?? 0) * 100);
  const initials = liveJob.company.slice(0, 2).toUpperCase();

  return (
    <div className="job-detail-layout" data-testid="job-detail-view">
      {/* Main Job Column */}
      <div className="job-detail-main">
        <div className="job-detail-topbar">
          <div className="row-wrap">
            <button
              type="button"
              className="btn-icon-circle"
              onClick={onBack}
              aria-label="Back to jobs"
              data-testid="job-detail-back-btn"
            >
              ✕
            </button>
            <span className="pill pill-mint-soft">{job.source.toUpperCase()}</span>
            {job.atsType && <span className="pill pill-neutral-soft">ATS: {job.atsType}</span>}
            {sd?.seniority && <span className="pill pill-neutral-soft">{sd.seniority}</span>}
            {isDemo && <span className="pill pill-warn-soft">Demo ATS</span>}
          </div>

          <div className="row-wrap">
            <button
              type="button"
              className={`btn-icon-circle ${job.liked ? 'liked' : ''}`}
              onClick={() => void onToggleLike(job.id)}
              title={job.liked ? 'Remove from Liked' : 'Like job'}
              data-testid={`detail-like-${job.id}`}
            >
              <HeartIcon size={15} filled={Boolean(job.liked)} />
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void onSaveToTracker(job.id)}
              data-testid={`detail-save-tracker-${job.id}`}
            >
              {application ? `In Tracker (${application.status})` : 'Save to Tracker'}
            </button>
            <button
              type="button"
              className={`btn btn-sm ${application?.status === 'Applied' ? 'btn-mint' : 'btn-secondary'}`}
              onClick={async () => {
                await apiClient.upsertApplication(job.id, {
                  status: 'Applied',
                  tailoredResumeId: existingTailored ? `tr_${job.id}` : undefined,
                  tailoredResumeVersion: existingTailored?.version,
                });
                await onTailoredResumeChanged();
              }}
              data-testid={`detail-mark-applied-${job.id}`}
            >
              {application?.status === 'Applied' ? '✓ Applied' : 'Mark Applied'}
            </button>
            {job.url && job.url.startsWith('http') && (
              <a
                href={job.url}
                target="_blank"
                rel="noreferrer"
                className="btn btn-secondary btn-sm"
                data-testid="detail-source-link-btn"
              >
                {job.source === 'manual'
                  ? 'Source'
                  : job.source.charAt(0).toUpperCase() + job.source.slice(1)}{' '}
                ↗
              </a>
            )}
            <a
              href={applyHref}
              target="_blank"
              rel="noreferrer"
              className="btn btn-dark btn-sm"
              data-testid="detail-apply-now-btn"
            >
              Job ↗
            </a>
          </div>
        </div>

        {/* Sub-tabs inside /jobs/info/:jobId (matching ui-sample/specific-job-view.png) */}
        <div className="jobs-subnav" style={{ marginBottom: 14 }}>
          <div className="subnav-tabs" role="tablist">
            <button
              type="button"
              className={`subnav-tab ${sectionTab === 'overview' ? 'active' : ''}`}
              onClick={() => setSectionTab('overview')}
            >
              Overview
            </button>
            <button
              type="button"
              className={`subnav-tab ${sectionTab === 'company' ? 'active' : ''}`}
              onClick={() => setSectionTab('company')}
            >
              Company
            </button>
            <button
              type="button"
              className={`subnav-tab ${sectionTab === 'resume' ? 'active' : ''}`}
              onClick={() => setSectionTab('resume')}
              data-testid="job-detail-tab-resume"
            >
              <SparkleIcon size={14} />
              <span>Customize Resume</span>
            </button>
            <button
              type="button"
              className={`subnav-tab ${sectionTab === 'cover-letter' ? 'active' : ''}`}
              onClick={() => setSectionTab('cover-letter')}
              data-testid="job-detail-tab-cover-letter"
            >
              <MailIcon size={14} />
              <span>Cover Letter</span>
            </button>
          </div>

          <a href={applyHref} target="_blank" rel="noreferrer" className="link-subtle muted-sm">
            Original Job Post ↗
          </a>
        </div>

        {/* Inline Customize Resume right inside /jobs/info/:jobId */}
        {sectionTab === 'resume' && (
          <div data-testid="inline-resume-editor">
            <ResumeEditorView
              jobs={allJobs}
              selectedJobId={job.id}
              onSelectJobId={onSelectJobId}
              onTailoredResumeChanged={onTailoredResumeChanged}
            />
          </div>
        )}

        {/* Inline Cover Letter Builder */}
        {sectionTab === 'cover-letter' && (
          <div className="job-detail-card" data-testid="cover-letter-panel">
            <div className="panel-header-row" style={{ marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>Cover Letter — {job.title} @ {job.company}</h3>
              <div className="row-wrap">
                <a
                  className="btn btn-secondary btn-sm"
                  href={apiClient.getCoverLetterExportUrl(job.id, 'pdf')}
                  download
                >
                  Download PDF
                </a>
                <a
                  className="btn btn-secondary btn-sm"
                  href={apiClient.getCoverLetterExportUrl(job.id, 'docx')}
                  download
                >
                  Download DOCX
                </a>
                <a
                  className="btn btn-secondary btn-sm"
                  href={apiClient.getCoverLetterExportUrl(job.id, 'txt')}
                  download
                >
                  Download TXT
                </a>
              </div>
            </div>

            <div className="row-wrap" style={{ marginBottom: 10 }}>
              <input
                type="text"
                className="input flex-1"
                placeholder="Optional instruction for Ollama (e.g., highlight my React, NLP research, or internships)"
                value={coverInstruction}
                onChange={(e) => setCoverInstruction(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-mint btn-sm"
                onClick={() => void handleGenerateCoverLetter()}
                disabled={generatingCover}
                data-testid="generate-cover-letter-btn"
              >
                <SparkleIcon size={14} />
                <span>{generatingCover ? 'Generating...' : 'Generate with Ollama'}</span>
              </button>
            </div>

            {coverWarning && <div className="alert alert-warn">{coverWarning}</div>}
            {coverNotice && <div className="alert alert-success">{coverNotice}</div>}

            <textarea
              className="textarea"
              rows={12}
              value={coverDraft}
              onChange={(e) => setCoverDraft(e.target.value)}
              placeholder="Click 'Generate with Ollama' or write your tailored cover letter here..."
              data-testid="cover-letter-textarea"
            />
            <div className="row-between" style={{ marginTop: 12 }}>
              <span className="muted-sm">
                {coverLetter
                  ? `Last saved: ${new Date(coverLetter.updatedAt).toLocaleTimeString()}`
                  : 'Not saved yet'}
              </span>
              <div className="row-wrap">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void handleSaveCoverLetter()}
                  disabled={savingCover || !coverDraft.trim()}
                  data-testid="save-cover-letter-btn"
                >
                  {savingCover ? 'Saving...' : 'Save Cover Letter'}
                </button>
                <a href={applyHref} target="_blank" rel="noreferrer" className="btn btn-mint btn-sm">
                  Apply Now ↗
                </a>
              </div>
            </div>
          </div>
        )}

        {/* Company Tab (matching Jobright Company section) */}
        {sectionTab === 'company' && (
          <div className="job-detail-card stack-lg">
            <div className="company-row">
              {job.companyLogoUrl ? (
                <img src={job.companyLogoUrl} alt={job.company} className="company-avatar-img" />
              ) : (
                <div className="company-avatar">{initials}</div>
              )}
              <div>
                <h2 className="job-detail-title" style={{ marginBottom: 2 }}>{job.company}</h2>
                {companyInfo?.glassdoorRating && (
                  <span className="pill pill-mint-soft">Glassdoor ★ {companyInfo.glassdoorRating}</span>
                )}
              </div>
            </div>

            {companyInfo?.description && <p className="description-body">{companyInfo.description}</p>}

            <div className="job-meta-grid">
              {companyInfo?.founded && (
                <span className="meta-icon-item">
                  <CalendarIcon size={14} />
                  <span>{companyInfo.founded}</span>
                </span>
              )}
              {companyInfo?.headquarters && (
                <span className="meta-icon-item">
                  <MapPinIcon size={14} />
                  <span>{companyInfo.headquarters}</span>
                </span>
              )}
              {companyInfo?.size && (
                <span className="meta-icon-item">
                  <UsersIcon size={14} />
                  <span>{companyInfo.size}</span>
                </span>
              )}
              {companyInfo?.stage && (
                <span className="meta-icon-item">
                  <LevelIcon size={14} />
                  <span>Stage: {companyInfo.stage}</span>
                </span>
              )}
              {(companyInfo?.website || job.companyUrl) && (
                <a
                  href={companyInfo?.website || job.companyUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="link-subtle meta-icon-item"
                >
                  <GlobeIcon size={14} />
                  <span>{companyInfo?.website || job.companyUrl}</span>
                </a>
              )}
            </div>

            {companyInfo?.leadership && companyInfo.leadership.length > 0 && (
              <div>
                <h3>Leadership Team</h3>
                <div className="form-grid">
                  {companyInfo.leadership.map((leader, i) => (
                    <div key={i} className="subcard">
                      <strong>{leader.name}</strong>
                      <div className="muted-sm">{leader.title}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {companyInfo?.recentNews && companyInfo.recentNews.length > 0 && (
              <div>
                <h3>Recent News</h3>
                <div className="stack-sm">
                  {companyInfo.recentNews.map((item, i) => (
                    <div key={i} className="subcard">
                      <div className="muted-sm">
                        {item.source ? `${item.source} · ` : ''}
                        {item.date ?? ''}
                      </div>
                      <strong>{item.title}</strong>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {!companyInfo && (
              <p className="muted-sm">
                Import this job directly from a Jobright job detail page with{' '}
                <strong>+ Add This Job In One Click</strong> to capture Company overview, Leadership
                Team, and Recent News automatically.
              </p>
            )}
          </div>
        )}

        {/* Overview Tab (matching ui-sample/specific-job-view.png) */}
        {sectionTab === 'overview' && (
          <div className="job-detail-card">
            <div className="job-detail-header">
              <div className="job-detail-title-group">
                <div className="company-row">
                  {job.companyLogoUrl ? (
                    <img src={job.companyLogoUrl} alt={job.company} className="company-avatar-img" />
                  ) : (
                    <div className="company-avatar">{initials}</div>
                  )}
                  <span className="company-name-bold">{job.company}</span>
                  {(companyInfo?.website || job.companyUrl) && (
                    <a
                      href={companyInfo?.website || job.companyUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="pill pill-neutral-soft meta-icon-item"
                      style={{ textDecoration: 'none' }}
                    >
                      <GlobeIcon size={12} />
                      <span>Company Site ↗</span>
                    </a>
                  )}
                  <span className="muted-dot">·</span>
                  <span className="muted-sm">
                    {job.postedAt ? new Date(job.postedAt).toLocaleDateString() : 'Recently posted'}
                  </span>
                </div>
                <h2 className="job-detail-title">{job.title}</h2>
                <div className="job-meta-two-col">
                  <span className="meta-icon-item">
                    <MapPinIcon size={15} />
                    <span>{job.location}</span>
                  </span>
                  <span className="meta-icon-item">
                    <ClockIcon size={15} />
                    <span>{sd?.employmentType || 'Full-time'}</span>
                  </span>
                  <span className="meta-icon-item">
                    <HomeWorkIcon size={15} />
                    <span style={{ textTransform: 'capitalize' }}>
                      {job.remoteType === 'unknown' ? 'Onsite / Remote' : job.remoteType}
                    </span>
                  </span>
                  <span className="meta-icon-item">
                    <LevelIcon size={15} />
                    <span>{sd?.seniority || sd?.experienceLevel || 'Entry / Mid Level'}</span>
                  </span>
                  {job.salaryRange && (
                    <span className="meta-icon-item">
                      <DollarIcon size={15} />
                      <span>{job.salaryRange}</span>
                    </span>
                  )}
                </div>
                {sd?.locationNote && (
                  <p className="muted-sm meta-icon-item" style={{ marginTop: 8 }}>
                    <InfoIcon size={14} />
                    <span>{sd.locationNote}</span>
                  </p>
                )}
              </div>

              <div className="detail-match-box">
                <div className="detail-match-top">
                  <span className="detail-match-pct">
                    {liveJob.structuredDetails?.scoreBreakdown?.overall ?? liveJob.match.score}%
                  </span>
                  <span className="detail-match-tier">
                    {liveJob.structuredDetails?.scoreBreakdown?.tier ||
                      getMatchTier(liveJob.structuredDetails?.scoreBreakdown?.overall ?? liveJob.match.score)}
                  </span>
                </div>
                <div className="detail-match-bars">
                  {liveJob.structuredDetails?.scoreBreakdown &&
                  (liveJob.structuredDetails.scoreBreakdown.experienceLevel !== undefined ||
                    liveJob.structuredDetails.scoreBreakdown.skill !== undefined ||
                    liveJob.structuredDetails.scoreBreakdown.educationMatch !== undefined) ? (
                    <>
                      <div className="detail-match-row">
                        <span>Experience Level</span>
                        <strong>{liveJob.structuredDetails.scoreBreakdown.experienceLevel ?? '—'}%</strong>
                      </div>
                      <div className="detail-match-row">
                        <span>Skill</span>
                        <strong>{liveJob.structuredDetails.scoreBreakdown.skill ?? skillPct}%</strong>
                      </div>
                      <div className="detail-match-row">
                        <span>Education Match</span>
                        <strong>{liveJob.structuredDetails.scoreBreakdown.educationMatch ?? '—'}%</strong>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="detail-match-row">
                        <span>Skill Match</span>
                        <strong>{liveJob.match.dimensions?.skills ?? skillPct}%</strong>
                      </div>
                      <div className="detail-match-row">
                        <span>Experience Level</span>
                        <strong>{liveJob.match.dimensions?.experienceLevel ?? '—'}%</strong>
                      </div>
                      <div className="detail-match-row">
                        <span>Education Match</span>
                        <strong>{liveJob.match.dimensions?.educationMatch ?? '—'}%</strong>
                      </div>
                      <div className="detail-match-row">
                        <span>Bullet Alignment</span>
                        <strong>{liveJob.match.dimensions?.bulletAlignment ?? keywordPct}%</strong>
                      </div>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ width: '100%', marginTop: 8 }}
                  disabled={analyzingJd}
                  onClick={() => void handleAnalyzeJd()}
                  data-testid="analyze-jd-ai-btn"
                >
                  <SparkleIcon size={13} />{' '}
                  {analyzingJd
                    ? 'Analyzing JD...'
                    : liveJob.structuredDetails?.extractedRequirements?.analyzedBy === 'ollama'
                      ? 'Re-Analyze JD (AI)'
                      : 'Analyze JD with AI'}
                </button>
              </div>
            </div>

            {jdNotice && (
              <div className="alert alert-success" style={{ marginTop: 10 }}>
                {jdNotice}
              </div>
            )}

            {liveJob.match.dimensions?.gaps && liveJob.match.dimensions.gaps.length > 0 && (
              <div className="subcard" style={{ marginTop: 12 }}>
                <strong style={{ fontSize: 12 }}>ATS Gap Breakdown</strong>
                <ul style={{ margin: '6px 0 0 18px', padding: 0, fontSize: 13 }}>
                  {liveJob.match.dimensions.gaps.map((g, i) => (
                    <li key={i}>{g}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Hirecarta-Style Competencies in Job Description vs Your Profile Matrix */}
            <div className="comp-matrix-card" data-testid="competency-matrix-panel">
              <div className="row-between" style={{ marginBottom: 10, gap: 10, flexWrap: 'wrap' }}>
                <div>
                  <strong style={{ fontSize: 14 }}>Competencies in the Job Description vs. Your Profile</strong>
                  <div className="muted-sm" style={{ fontSize: 12 }}>
                    Checks whether your actual resume bullets, projects, and education prove each JD responsibility.
                  </div>
                </div>
                <div className="row-wrap" style={{ gap: 8 }}>
                  {hasTailoredToggle && (
                    <div
                      role="tablist"
                      aria-label="Competency resume comparison"
                      data-testid="competency-resume-toggle"
                      style={{
                        display: 'inline-flex',
                        background: '#f1f5f9',
                        borderRadius: 999,
                        padding: 3,
                        border: '1px solid #e2e8f0',
                      }}
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={competencyViewMode === 'primary'}
                        onClick={() => setCompetencyViewMode('primary')}
                        data-testid="competency-toggle-primary"
                        style={{
                          border: 'none',
                          borderRadius: 999,
                          padding: '4px 10px',
                          fontSize: 12,
                          fontWeight: 600,
                          cursor: 'pointer',
                          background: competencyViewMode === 'primary' ? '#111827' : 'transparent',
                          color: competencyViewMode === 'primary' ? '#ffffff' : '#475569',
                        }}
                      >
                        Primary Resume
                        {primaryMatrix && primaryMatrix.length > 0
                          ? ` (${primaryShownCount}/${primaryMatrix.length})`
                          : ''}
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={competencyViewMode === 'tailored'}
                        onClick={() => setCompetencyViewMode('tailored')}
                        data-testid="competency-toggle-tailored"
                        style={{
                          border: 'none',
                          borderRadius: 999,
                          padding: '4px 10px',
                          fontSize: 12,
                          fontWeight: 600,
                          cursor: 'pointer',
                          background: competencyViewMode === 'tailored' ? '#10b981' : 'transparent',
                          color: competencyViewMode === 'tailored' ? '#ffffff' : '#475569',
                        }}
                      >
                        Tailored Resume{activeTailoredVer ? ` (v${activeTailoredVer})` : ''}
                        {tailoredMatrix && tailoredMatrix.length > 0
                          ? ` (${tailoredShownCount}/${tailoredMatrix.length})`
                          : ''}
                      </button>
                    </div>
                  )}
                  {hasTailoredToggle && competencyViewMode === 'tailored' && tailoredVersions.length > 1 && (
                    <select
                      aria-label="Select tailored resume version for competencies"
                      data-testid="competency-version-select"
                      value={activeTailoredVer ?? ''}
                      onChange={(e) => setSelectedTailoredVersion(Number(e.target.value))}
                      style={{
                        borderRadius: 999,
                        padding: '4px 10px',
                        fontSize: 12,
                        fontWeight: 600,
                        border: '1px solid #cbd5e1',
                        background: '#ffffff',
                        color: '#111827',
                        cursor: 'pointer',
                      }}
                    >
                      {tailoredVersions.map((v) => (
                        <option key={v.version} value={v.version}>
                          v{v.version}
                          {v.version === existingTailored?.version ? ' (Latest)' : ''}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    className="btn btn-dark btn-sm"
                    disabled={analyzingComp}
                    onClick={() => void handleAnalyzeCompetencies()}
                    data-testid="analyze-competencies-btn"
                  >
                    <SparkleIcon size={13} />{' '}
                    {analyzingComp
                      ? 'Evaluating...'
                      : displayedCompetencies?.length
                        ? '↻ Re-Check Competencies'
                        : 'Check Competencies (AI)'}
                  </button>
                </div>
              </div>

              {displayedCompetencies && displayedCompetencies.length > 0 ? (
                <div className="comp-matrix-table">
                  <div className="comp-matrix-head">
                    <span>Competencies in the job description</span>
                    <span>
                      {hasTailoredToggle
                        ? competencyViewMode === 'primary'
                          ? 'Your profile (Primary Resume)'
                          : `Your profile (Tailored v${activeTailoredVer ?? 2})`
                        : 'Your profile'}
                    </span>
                  </div>
                  {displayedCompetencies.map((row, i) => (
                    <div key={i} className="comp-matrix-row">
                      <div className="comp-matrix-jd">{row.competency}</div>
                      <div className={`comp-matrix-ev comp-status-${row.status}`}>
                        {row.status === 'shown' && '✓ '}
                        {row.status === 'partial' && '◐ '}
                        {row.evidence}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="muted-sm" style={{ fontSize: 12.5 }}>
                  Click <strong>Check Competencies (AI)</strong> to evaluate each JD requirement against your{' '}
                  {hasTailoredToggle && competencyViewMode === 'primary'
                    ? 'Primary Resume'
                    : hasTailoredToggle
                      ? 'Tailored Resume'
                      : 'resume'}{' '}
                  and auto-format raw LinkedIn/Indeed descriptions into structured sections.
                </div>
              )}
            </div>

            {sd?.summary && <p className="description-body" style={{ marginTop: 14 }}>{sd.summary}</p>}

            {sd?.tags && sd.tags.length > 0 && (
              <div className="row-wrap" style={{ marginTop: 10 }}>
                {sd.tags.map((tag) => (
                  <span key={tag} className="pill pill-mint-soft">
                    {tag}
                  </span>
                ))}
              </div>
            )}

            <div className="detail-skills-section">
              <div className="skills-row">
                <span className="skills-label">Matched Skills:</span>
                {job.match.matchedSkills.length > 0 ? (
                  job.match.matchedSkills.map((s) => (
                    <span key={s} className="chip chip-matched">
                      ✓ {s}
                    </span>
                  ))
                ) : (
                  <span className="muted-sm">None yet</span>
                )}
              </div>
              {job.match.missingSkills.length > 0 && (
                <div className="skills-row">
                  <span className="skills-label">Missing Skills:</span>
                  {job.match.missingSkills.map((s) => (
                    <span key={s} className="chip chip-missing">
                      + {s}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {showFitAnalysis && (
              <div className="fit-analysis-card" data-testid="fit-analysis-panel">
                <h3>Fit Analysis &amp; Tailoring Suggestions</h3>
                <p className="muted-sm">{job.match.explanation}</p>
                <div className="fit-grid">
                  <div>
                    <strong>Strengths ({job.match.matchedSkills.length})</strong>
                    <p className="muted-sm">
                      {job.match.matchedSkills.join(', ') || 'Highlight relevant projects in your resume.'}
                    </p>
                  </div>
                  <div>
                    <strong>Gaps to Address ({job.match.missingSkills.length})</strong>
                    <p className="muted-sm">
                      {job.match.missingSkills.join(', ') || 'Strong alignment across listed skills!'}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {sd?.responsibilities && sd.responsibilities.length > 0 && (
              <div className="detail-description">
                <h3>Responsibilities</h3>
                <ul className="detail-bullets">
                  {sd.responsibilities.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}

            {((sd?.qualificationsRequired && sd.qualificationsRequired.length > 0) ||
              (sd?.qualificationsPreferred && sd.qualificationsPreferred.length > 0)) && (
              <div className="detail-description">
                <h3>Qualification</h3>
                {sd.qualificationsRequired && sd.qualificationsRequired.length > 0 && (
                  <>
                    <h4>Required</h4>
                    <ul className="detail-bullets">
                      {sd.qualificationsRequired.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </>
                )}
                {sd.qualificationsPreferred && sd.qualificationsPreferred.length > 0 && (
                  <>
                    <h4>Preferred</h4>
                    <ul className="detail-bullets">
                      {sd.qualificationsPreferred.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}

            {sd?.benefits && sd.benefits.length > 0 && (
              <div className="detail-description">
                <h3>Benefits</h3>
                <ul className="detail-bullets">
                  {sd.benefits.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}

            {(!sd?.responsibilities || sd.responsibilities.length === 0) && (
              <div className="detail-description">
                <h3>Role Overview &amp; Requirements</h3>
                <p className="description-body">{job.description}</p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Right AI Tools Column (matching ui-sample/specific-job-view.png) */}
      <aside className="ai-tools-sidebar">
        <div className="ai-tools-heading">AI Tools</div>

        <button
          type="button"
          className={`ai-tool-card ai-tool-card-primary ${showCustomWizard ? 'active' : ''}`}
          onClick={() => setShowCustomWizard(true)}
          data-testid="detail-customize-resume-btn"
        >
          <div className="ai-tool-icon">
            <SparkleIcon size={18} />
          </div>
          <div className="ai-tool-title">
            {existingTailored ? 'View Custom Resume' : 'Build Custom Resume'}
          </div>
          <div className="ai-tool-desc">
            {existingTailored
              ? `Updated ${new Date(existingTailored.updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`
              : '3-step AI resume tailoring, keyword alignment & highlighted PDF'}
          </div>
        </button>

        <button
          type="button"
          className={`ai-tool-card ${showCoverWizard ? 'active' : ''}`}
          onClick={() => setShowCoverWizard(true)}
          data-testid="detail-build-cover-letter-btn"
        >
          <div className="ai-tool-icon">
            <MailIcon size={18} />
          </div>
          <div className="ai-tool-title">
            {coverLetter ? 'View Cover Letter' : 'Build Cover Letter'}
          </div>
          <div className="ai-tool-desc">
            {coverLetter
              ? `Updated ${new Date(coverLetter.updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`
              : 'Make your application stand out'}
          </div>
        </button>

        <button
          type="button"
          className={`ai-tool-card ${showFitAnalysis ? 'active' : ''}`}
          onClick={() => setShowFitAnalysis((prev) => !prev)}
          data-testid="detail-analyze-fit-btn"
        >
          <div className="ai-tool-icon">
            <ThumbsUpIcon size={18} />
          </div>
          <div className="ai-tool-title">Analyze How Well You Fit</div>
          <div className="ai-tool-desc">Understand your strength &amp; weakness</div>
        </button>
      </aside>

      {showCustomWizard && (
        <CustomResumeWizard
          job={liveJob}
          initialMode={existingTailored ? 'view' : 'wizard'}
          onClose={() => setShowCustomWizard(false)}
          onTailoredResumeChanged={async () => {
            await onTailoredResumeChanged();
            const det = await apiClient.getJobDetails(liveJob.id).catch(() => null);
            if (det?.job) {
              setLiveJob(det.job);
            }
            if (det?.tailoredResume && det.tailoredResume.version > 1) {
              const versionsDesc = (det.tailoredResume.versions ?? [])
                .filter((v) => v.version > 1)
                .map((v) => ({ version: v.version, savedAt: v.savedAt, note: v.note }))
                .sort((a, b) => b.version - a.version);
              setExistingTailored({
                version: det.tailoredResume.version,
                updatedAt: det.tailoredResume.updatedAt,
              });
              setTailoredVersions(versionsDesc);
              setSelectedTailoredVersion(det.tailoredResume.version);
              setCompetencyViewMode('tailored');
            }
          }}
        />
      )}

      {showCoverWizard && (
        <CoverLetterWizard
          job={liveJob}
          existingCoverLetter={coverLetter}
          onClose={() => setShowCoverWizard(false)}
          onCoverLetterUpdated={(cl) => {
            setCoverLetter(cl);
            setCoverDraft(cl.content);
          }}
        />
      )}

      {showFitAnalysis && (
        <JobFitCopilot
          job={liveJob}
          onClose={() => setShowFitAnalysis(false)}
        />
      )}
    </div>
  );
};
