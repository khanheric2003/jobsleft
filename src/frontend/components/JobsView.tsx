import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ApplicationRecord, JobPosting, JobSource } from '../../shared/types.js';
import { isSampleFixtureJob, resolveJobApplyUrl } from '../../shared/url-helper.js';
import { apiClient } from '../api/client.js';
import { AppInfoFooter } from './AppInfoFooter.js';
import {
  BanIcon,
  ClockIcon,
  DollarIcon,
  GlobeIcon,
  HeartIcon,
  HomeWorkIcon,
  LevelIcon,
  MapPinIcon,
  SparkleIcon,
  TrashIcon,
} from './Icons.js';
import { JobDetailView, type JobDetailSectionTab } from './JobDetailView.js';

interface JobsViewProps {
  jobs: JobPosting[];
  applicationsByJobId: Record<string, ApplicationRecord>;
  agentQueueIds?: Set<string>;
  onToggleAgentQueue?: (jobId: string) => Promise<void>;
  detailJobId: string | null;
  detailSection: JobDetailSectionTab;
  onNavigateJobDetail: (jobId: string | null, section?: JobDetailSectionTab) => void;
  onJobsUpdated: (jobs?: JobPosting[]) => Promise<void>;
  onApplicationUpdated: () => Promise<void>;
  onTailorJob: (jobId: string) => void;
  defaultQuery?: string;
  appVersion?: string;
  onOpenPrivacy?: () => void;
  onOpenStatus?: () => void;
  onReplayWalkthrough?: () => void;
}

type FeedTab = 'recommended' | 'liked' | 'applied' | 'external';

function getMatchTier(score: number): string {
  if (score >= 80) return 'STRONG MATCH';
  if (score >= 60) return 'GOOD MATCH';
  if (score >= 40) return 'FAIR MATCH';
  return 'STRETCH';
}

function getScoreColors(score: number): { bar: string; pillBg: string; pillColor: string } {
  if (score >= 80) return { bar: '#00cc88', pillBg: '#e6fbf3', pillColor: '#065f46' };
  if (score >= 60) return { bar: '#0284c7', pillBg: '#e0f2fe', pillColor: '#075985' };
  if (score >= 40) return { bar: '#d97706', pillBg: '#fef3c7', pillColor: '#92400e' };
  return { bar: '#64748b', pillBg: '#f1f5f9', pillColor: '#475569' };
}

const KNOWN_COMPANY_DOMAINS: Record<string, string> = {
  stripe: 'stripe.com',
  cloudflare: 'cloudflare.com',
  databricks: 'databricks.com',
  figma: 'figma.com',
  discord: 'discord.com',
  airbnb: 'airbnb.com',
  coinbase: 'coinbase.com',
  anthropic: 'anthropic.com',
  robinhood: 'robinhood.com',
  instacart: 'instacart.com',
  palantir: 'palantir.com',
  plaid: 'plaid.com',
  netflix: 'netflix.com',
  spotify: 'spotify.com',
  openai: 'openai.com',
  linear: 'linear.app',
  ramp: 'ramp.com',
  notion: 'notion.so',
  vercel: 'vercel.com',
  cisco: 'cisco.com',
  shopify: 'shopify.com',
  wealthsimple: 'wealthsimple.com',
  deloitte: 'deloitte.com',
  elevenlabs: 'elevenlabs.io',
  mogo: 'mogo.ca',
  solventum: 'solventum.com',
  td: 'td.com',
  atb: 'atb.com',
  avanade: 'avanade.com',
};

function resolveCompanyLogoUrl(job: JobPosting): string | null {
  if (job.companyLogoUrl?.trim()) return job.companyLogoUrl.trim();
  const cleanName = (job.company || '').trim().toLowerCase();
  if (!cleanName) return null;
  const slug = cleanName.replace(/\b(inc|llc|ltd|corp|corporation|co|technologies|labs|ai)\b\.?/g, '').replace(/[^a-z0-9]/g, '');
  const domain =
    KNOWN_COMPANY_DOMAINS[slug] ||
    Object.entries(KNOWN_COMPANY_DOMAINS).find(([k]) => cleanName.includes(k))?.[1] ||
    (slug.length >= 2 ? `${slug}.com` : null);
  if (!domain) return null;
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`;
}

export const JobsView: React.FC<JobsViewProps> = ({
  jobs,
  applicationsByJobId,
  agentQueueIds,
  onToggleAgentQueue,
  detailJobId,
  detailSection,
  onNavigateJobDetail,
  onJobsUpdated,
  onApplicationUpdated,
  onTailorJob,
  defaultQuery,
  appVersion,
  onOpenPrivacy,
  onOpenStatus,
  onReplayWalkthrough,
}) => {
  const [feedTab, setFeedTab] = useState<FeedTab>('recommended');
  const [sourceFilter, setSourceFilter] = useState<JobSource | 'all'>('all');
  const [minScore, setMinScore] = useState<number>(0);
  const [searchQuery, setSearchQuery] = useState('');

  const [discovering, setDiscovering] = useState(false);
  const [discoveringLive, setDiscoveringLive] = useState(false);
  const [clearingRecommended, setClearingRecommended] = useState(false);
  const [failedLogoIds, setFailedLogoIds] = useState<Record<string, boolean>>({});
  const [liveQuery, setLiveQuery] = useState(defaultQuery?.trim() || '');
  const liveQueryTouchedRef = useRef(false);
  useEffect(() => {
    if (!liveQueryTouchedRef.current && defaultQuery?.trim()) {
      setLiveQuery(defaultQuery.trim());
    }
  }, [defaultQuery]);
  const [liveLocation, setLiveLocation] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [savingTrackerId, setSavingTrackerId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Manual submission form state
  const [manualUrl, setManualUrl] = useState('');
  const [manualTitle, setManualTitle] = useState('');
  const [manualCompany, setManualCompany] = useState('');
  const [manualLocation, setManualLocation] = useState('');
  const [manualDescription, setManualDescription] = useState('');

  const isJobApplied = (jobId: string): boolean => {
    const status = applicationsByJobId[jobId]?.status;
    return Boolean(status && status !== 'Saved');
  };

  const recommendedCount = useMemo(
    () => jobs.filter((j) => !isJobApplied(j.id)).length,
    [jobs, applicationsByJobId],
  );
  const likedCount = useMemo(() => jobs.filter((j) => j.liked).length, [jobs]);
  const appliedCount = useMemo(
    () => jobs.filter((j) => isJobApplied(j.id)).length,
    [jobs, applicationsByJobId],
  );
  const externalCount = useMemo(
    () => jobs.filter((j) => j.source === 'manual' && !isJobApplied(j.id)).length,
    [jobs, applicationsByJobId],
  );
  const sourceCounts = useMemo(() => {
    const counts: Record<string, number> = {
      all: jobs.length,
      jobright: 0,
      linkedin: 0,
      indeed: 0,
      glassdoor: 0,
      manual: 0,
    };
    for (const j of jobs) {
      counts[j.source] = (counts[j.source] ?? 0) + 1;
    }
    return counts;
  }, [jobs]);

  const filteredJobs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return jobs.filter((job) => {
      if (feedTab === 'recommended' && isJobApplied(job.id)) return false;
      if (feedTab === 'liked' && !job.liked) return false;
      if (feedTab === 'applied' && !isJobApplied(job.id)) return false;
      if (feedTab === 'external' && (job.source !== 'manual' || isJobApplied(job.id))) return false;
      if (sourceFilter !== 'all' && job.source !== sourceFilter) return false;
      if (job.match.score < minScore) return false;
      if (q) {
        const hay = `${job.title} ${job.company} ${job.location} ${job.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [jobs, feedTab, applicationsByJobId, sourceFilter, minScore, searchQuery]);

  const activeDetailJob = useMemo(
    () => (detailJobId ? jobs.find((j) => j.id === detailJobId) ?? null : null),
    [jobs, detailJobId],
  );

  async function handleDiscoverLive() {
    setDiscoveringLive(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiClient.discoverLiveJobs({
        query: liveQuery.trim() || undefined,
        location: liveLocation.trim() || undefined,
      });
      await onJobsUpdated(res.jobs);
      const warnSuffix =
        res.warnings.length > 0 ? ` (${res.warnings.length} board(s) skipped/offline)` : '';
      setFeedback(
        `Fetched ${res.ingestedCount} new live jobs (${res.totalJobs} total ranked by fit) from Greenhouse, Lever, Ashby, Remotive & Arbeitnow${warnSuffix}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch live jobs');
    } finally {
      setDiscoveringLive(false);
    }
  }

  async function handleClearRecommendedJobs() {
    if (recommendedCount === 0) return;
    if (
      !window.confirm(
        `Clear all ${recommendedCount} unapplied job${recommendedCount === 1 ? '' : 's'} from Recommended? Your Applied jobs and their tailored resumes will be kept.`,
      )
    ) {
      return;
    }
    setClearingRecommended(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiClient.clearRecommendedJobs();
      await onJobsUpdated(res.jobs);
      await onApplicationUpdated();
      setFeedback(
        `Cleared ${res.removedCount} recommended job${res.removedCount === 1 ? '' : 's'} (all Applied jobs were kept).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear recommended jobs');
    } finally {
      setClearingRecommended(false);
    }
  }

  async function handleDeleteJob(jobId: string) {
    try {
      const res = await apiClient.deleteJob(jobId);
      await onJobsUpdated(res.jobs);
      await onApplicationUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete job');
    }
  }

  async function handleDiscover() {
    setDiscovering(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiClient.discoverJobs();
      await onJobsUpdated(res.jobs);
      setFeedback(`Discovered ${res.ingestedCount} jobs (${res.totalJobs} total ranked by fit).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to discover jobs');
    } finally {
      setDiscovering(false);
    }
  }

  async function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!manualUrl.trim() && !manualDescription.trim()) {
      setError('Enter a job URL or job description.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiClient.submitManualJob({
        url: manualUrl.trim() || undefined,
        title: manualTitle.trim() || undefined,
        company: manualCompany.trim() || undefined,
        location: manualLocation.trim() || undefined,
        description: manualDescription.trim() || undefined,
      });
      await onJobsUpdated();
      setManualUrl('');
      setManualTitle('');
      setManualCompany('');
      setManualLocation('');
      setManualDescription('');
      setFeedback(`Added "${res.job.title}" at ${res.job.company} (${res.job.match.score}% match).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit job');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveToTracker(jobId: string) {
    setSavingTrackerId(jobId);
    setError(null);
    try {
      const existing = applicationsByJobId[jobId];
      await apiClient.upsertApplication(
        jobId,
        {
          status: existing?.status ?? 'Saved',
          note: existing ? 'Updated in tracker' : 'Saved from job board',
        },
        existing ? 'PATCH' : 'POST',
      );
      await onApplicationUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save to tracker');
    } finally {
      setSavingTrackerId(null);
    }
  }

  async function handleMarkApplied(jobId: string) {
    setSavingTrackerId(jobId);
    setError(null);
    try {
      const existing = applicationsByJobId[jobId];
      await apiClient.upsertApplication(
        jobId,
        {
          status: 'Applied',
          tailoredResumeId: `tr_${jobId}`,
          note: 'Marked as Applied from job board',
        },
        existing ? 'PATCH' : 'POST',
      );
      await onApplicationUpdated();
      setFeedback('Marked job as Applied in your Applications tracker.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to mark as applied');
    } finally {
      setSavingTrackerId(null);
    }
  }

  async function handleToggleLike(jobId: string) {
    try {
      await apiClient.toggleLikeJob(jobId);
      await onJobsUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update liked status');
    }
  }

  if (activeDetailJob) {
    return (
      <JobDetailView
        job={activeDetailJob}
        allJobs={jobs}
        application={applicationsByJobId[activeDetailJob.id]}
        initialSection={detailSection}
        onBack={() => onNavigateJobDetail(null)}
        onSelectJobId={(id) => onNavigateJobDetail(id, 'resume')}
        onToggleLike={handleToggleLike}
        onSaveToTracker={handleSaveToTracker}
        onTailoredResumeChanged={onApplicationUpdated}
      />
    );
  }

  return (
    <div className="jobs-board-page">
      {/* Top Feed Sub-tabs + Search (matching ui-sample/homescreen.png) */}
      <div className="jobs-subnav">
        <div className="subnav-tabs" role="tablist">
          <button
            type="button"
            className={`subnav-tab ${feedTab === 'recommended' ? 'active' : ''}`}
            onClick={() => setFeedTab('recommended')}
          >
            Recommended <span className="tab-count">{recommendedCount}</span>
          </button>
          <button
            type="button"
            className={`subnav-tab ${feedTab === 'liked' ? 'active' : ''}`}
            onClick={() => setFeedTab('liked')}
          >
            Liked <span className="tab-count">{likedCount}</span>
          </button>
          <button
            type="button"
            className={`subnav-tab ${feedTab === 'applied' ? 'active' : ''}`}
            onClick={() => setFeedTab('applied')}
          >
            Applied <span className="tab-count">{appliedCount}</span>
          </button>
          <button
            type="button"
            className={`subnav-tab ${feedTab === 'external' ? 'active' : ''}`}
            onClick={() => setFeedTab('external')}
          >
            External <span className="tab-count">{externalCount}</span>
          </button>
        </div>

        <div className="subnav-search">
          <input
            type="search"
            className="search-pill-input"
            placeholder="Search by title, company, or skill..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            data-testid="jobs-search-input"
          />
        </div>
      </div>

      {/* Filter Pills & Live Job Search Bar */}
      <div className="filter-pills-bar">
        <input
          type="text"
          className="filter-pill-select"
          style={{ minWidth: 180 }}
          placeholder="Role / skill (e.g. Financial Analyst, Software Engineer)"
          value={liveQuery}
          onChange={(e) => {
            liveQueryTouchedRef.current = true;
            setLiveQuery(e.target.value);
          }}
          aria-label="Live job search query"
        />
        <input
          type="text"
          className="filter-pill-select"
          style={{ width: 150 }}
          placeholder="Location (e.g. Canada)"
          value={liveLocation}
          onChange={(e) => setLiveLocation(e.target.value)}
          aria-label="Live job location filter"
        />
        <button
          type="button"
          className="btn btn-mint btn-sm"
          onClick={() => void handleDiscoverLive()}
          disabled={discoveringLive}
          data-testid="discover-live-btn"
        >
          <GlobeIcon size={14} />
          <span>{discoveringLive ? 'Fetching Live Jobs...' : 'Find Live Jobs'}</span>
        </button>

        <select
          className="filter-pill-select"
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value as JobSource | 'all')}
          data-testid="jobs-source-filter"
          aria-label="Filter by source"
        >
          <option value="all">All Sources</option>
          <option value="linkedin">LinkedIn</option>
          <option value="indeed">Indeed</option>
          <option value="glassdoor">Glassdoor</option>
          <option value="jobright">Jobright</option>
          <option value="manual">Direct ATS / Manual</option>
        </select>

        <select
          className="filter-pill-select"
          value={minScore}
          onChange={(e) => setMinScore(Number(e.target.value))}
          aria-label="Minimum match score"
        >
          <option value={0}>Any Match %</option>
          <option value={50}>50%+ Match</option>
          <option value={70}>70%+ Good Match</option>
          <option value={80}>80%+ Strong Match</option>
        </select>
      </div>

      {/* Site Source Tag Filter Pills */}
      <div className="site-tag-bar" role="group" aria-label="Filter jobs by source site">
        {(
          [
            { id: 'all', label: 'All Sites' },
            { id: 'jobright', label: 'Jobright' },
            { id: 'linkedin', label: 'LinkedIn' },
            { id: 'indeed', label: 'Indeed' },
            { id: 'glassdoor', label: 'Glassdoor' },
            { id: 'manual', label: 'Direct ATS / Manual' },
          ] as const
        ).map((tag) => (
          <button
            key={tag.id}
            type="button"
            className={`site-tag-pill ${sourceFilter === tag.id ? 'active' : ''}`}
            onClick={() => setSourceFilter(tag.id)}
            data-testid={`site-tag-${tag.id}`}
          >
            <span>{tag.label}</span>
            <span className="site-tag-count">{sourceCounts[tag.id] ?? 0}</span>
          </button>
        ))}

        {feedTab === 'recommended' && recommendedCount > 0 && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void handleClearRecommendedJobs()}
            disabled={clearingRecommended}
            data-testid="clear-recommended-btn"
            style={{
              marginLeft: 'auto',
              background: '#ecfdf5',
              color: '#065f46',
              border: '1px solid #a7f3d0',
              borderRadius: 999,
              fontWeight: 700,
              padding: '6px 14px',
            }}
          >
            {clearingRecommended ? 'Clearing...' : `Clear Recommended (${recommendedCount})`}
          </button>
        )}
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}
      {feedback && (
        <div className="alert alert-success" role="status">
          {feedback}
        </div>
      )}

      {/* Main 2-column area: Job Feed + Quick Submit Sidebar */}
      <div className="jobs-feed-layout">
        <div className="jobs-feed-list">
          {filteredJobs.length === 0 ? (
            <div className="empty-state-card">
              <h3>No jobs loaded yet</h3>
              <p className="muted-sm">
                Click <strong>Find Live Jobs</strong> above to pull real openings from
                Greenhouse, Lever, Ashby, Remotive &amp; Arbeitnow, or open LinkedIn / Indeed /
                Glassdoor / Jobright in Chrome and click{' '}
                <strong>Import All Jobs From This Page</strong> in your extension!
              </p>
            </div>
          ) : (
            filteredJobs.map((job) => {
              const app = applicationsByJobId[job.id];
              const applyHref = resolveJobApplyUrl(job, window.location.origin);
              const isDemo = isSampleFixtureJob(job);
              const initials = job.company.slice(0, 2).toUpperCase();
              const scoreColors = getScoreColors(job.match.score);

              const logoUrl = !failedLogoIds[job.id] ? resolveCompanyLogoUrl(job) : null;

              return (
                <article
                  key={job.id}
                  className="job-card job-card-modern"
                  data-testid={`job-card-${job.id}`}
                >
                  <div className="job-card-left">
                    <div className="job-card-top">
                      {logoUrl ? (
                        <img
                          src={logoUrl}
                          alt={job.company}
                          className="company-avatar-img"
                          onError={() =>
                            setFailedLogoIds((prev) => (prev[job.id] ? prev : { ...prev, [job.id]: true }))
                          }
                        />
                      ) : (
                        <div className="company-avatar">{initials}</div>
                      )}
                      <div className="job-card-header-info">
                        <div className="job-card-badges">
                          <span className="pill pill-mint-soft">{job.source}</span>
                          {job.atsType && (
                            <span className="pill pill-neutral-soft">{job.atsType}</span>
                          )}
                          {isDemo && (
                            <span className="pill pill-warn-soft">Demo ATS</span>
                          )}
                          {app && (
                            <span className={`pill pill-status-${app.status.toLowerCase()}`}>
                              {app.status}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          className="job-title-link"
                          onClick={() => onNavigateJobDetail(job.id, 'overview')}
                          data-testid={`open-job-detail-${job.id}`}
                        >
                          {job.title}
                        </button>
                        <div className="job-company-line">{job.company}</div>
                      </div>

                      {/* Compact Top-Right Match Score Pill + Horizontal Progress Bar */}
                      <div
                        className="match-score-compact"
                        onClick={() => onNavigateJobDetail(job.id, 'overview')}
                        role="button"
                        tabIndex={0}
                        title="Click for full match breakdown"
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') onNavigateJobDetail(job.id, 'overview');
                        }}
                      >
                        <div className="match-score-compact-top">
                          <span className="match-score-pct">{job.match.score}%</span>
                          <span
                            className="match-score-tier-pill"
                            style={{
                              background: scoreColors.pillBg,
                              color: scoreColors.pillColor,
                            }}
                          >
                            {getMatchTier(job.match.score)}
                          </span>
                        </div>
                        <div className="match-score-bar-track">
                          <div
                            className="match-score-bar-fill"
                            style={{
                              width: `${Math.min(100, Math.max(0, job.match.score))}%`,
                              background: scoreColors.bar,
                            }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="job-meta-two-col">
                      <span className="meta-icon-item">
                        <MapPinIcon size={15} />
                        <span>{job.location}</span>
                      </span>
                      <span className="meta-icon-item">
                        <ClockIcon size={15} />
                        <span>{job.structuredDetails?.employmentType || 'Full-time'}</span>
                      </span>
                      <span className="meta-icon-item">
                        <HomeWorkIcon size={15} />
                        <span style={{ textTransform: 'capitalize' }}>
                          {job.remoteType === 'unknown' ? 'Onsite / Remote' : job.remoteType}
                        </span>
                      </span>
                      <span className="meta-icon-item">
                        <LevelIcon size={15} />
                        <span>
                          {job.structuredDetails?.seniority ||
                            job.structuredDetails?.experienceLevel ||
                            'Entry / Mid Level'}
                        </span>
                      </span>
                      {job.salaryRange && (
                        <span className="meta-icon-item">
                          <DollarIcon size={15} />
                          <span>{job.salaryRange}</span>
                        </span>
                      )}
                    </div>

                    <div className="job-skills-compact">
                      {job.match.matchedSkills.slice(0, 5).map((skill) => (
                        <span key={skill} className="chip chip-matched">
                          ✓ {skill}
                        </span>
                      ))}
                      {job.match.missingSkills.length > 0 && (
                        <span className="missing-skills-inline">
                          <strong className="missing-label">Missing Skills:</strong>{' '}
                          {job.match.missingSkills.slice(0, 4).join(', ')}
                        </span>
                      )}
                    </div>

                    <div className="job-card-actions">
                      <button
                        type="button"
                        className="btn-icon-circle"
                        title="Remove job"
                        onClick={() => void handleDeleteJob(job.id)}
                        aria-label={`Remove ${job.title}`}
                      >
                        <BanIcon size={15} />
                      </button>

                      <button
                        type="button"
                        className={`btn-icon-circle ${job.liked ? 'liked' : ''}`}
                        onClick={() => void handleToggleLike(job.id)}
                        title={job.liked ? 'Unlike' : 'Like job'}
                        data-testid={`like-job-${job.id}`}
                      >
                        <HeartIcon size={15} filled={Boolean(job.liked)} />
                      </button>

                      <button
                        type="button"
                        className="btn btn-secondary btn-sm btn-pill"
                        onClick={() => void handleSaveToTracker(job.id)}
                        disabled={savingTrackerId === job.id}
                        data-testid={`save-tracker-${job.id}`}
                      >
                        {app ? `In Tracker (${app.status})` : '+ Save'}
                      </button>

                      <button
                        type="button"
                        className={`btn btn-sm btn-pill ${
                          app?.status === 'Applied' ? 'btn-mint' : 'btn-secondary'
                        }`}
                        onClick={() => void handleMarkApplied(job.id)}
                        disabled={savingTrackerId === job.id}
                        data-testid={`mark-applied-${job.id}`}
                      >
                        {app?.status === 'Applied' ? '✓ Applied' : 'Mark Applied'}
                      </button>

                      <button
                        type="button"
                        className="btn btn-secondary btn-sm btn-pill"
                        onClick={() => onTailorJob(job.id)}
                        data-testid={`tailor-job-${job.id}`}
                      >
                        <SparkleIcon size={14} />
                        <span>Customize Resume</span>
                      </button>

                      {onToggleAgentQueue && (
                        <button
                          type="button"
                          className={`btn btn-sm btn-pill ${
                            agentQueueIds?.has(job.id) ? 'btn-dark' : 'btn-secondary'
                          }`}
                          onClick={() => void onToggleAgentQueue(job.id)}
                          data-testid={`queue-agent-${job.id}`}
                        >
                          {agentQueueIds?.has(job.id) ? '✓ In Agent' : '+ Agent Queue'}
                        </button>
                      )}

                      <div className="job-card-right-actions">
                        {job.url && job.url.startsWith('http') && (
                          <a
                            href={job.url}
                            target="_blank"
                            rel="noreferrer"
                            className="btn btn-secondary btn-sm btn-pill"
                            title={`Open on ${job.source}`}
                            data-testid={`source-link-${job.id}`}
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
                          className="btn btn-mint btn-sm btn-pill"
                          title={`Open direct origin job link: ${applyHref}`}
                          data-testid={`apply-now-${job.id}`}
                        >
                          Job ↗
                        </a>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>

        {/* Right Sidebar: Add External Job Posting */}
        <aside className="jobs-right-rail">
          <div className="rail-card">
            <h3>Add External Job</h3>
            <p className="muted-sm">
              Paste a job URL &amp; description from LinkedIn, Indeed, Glassdoor, or any company
              career page to rank fit, customize your resume, and autofill.
            </p>
            <form onSubmit={(e) => void handleManualSubmit(e)} className="stack-sm">
              <label className="field-label">
                Job URL
                <input
                  type="url"
                  className="input"
                  placeholder="https://boards.greenhouse.io/..."
                  value={manualUrl}
                  onChange={(e) => setManualUrl(e.target.value)}
                  data-testid="manual-job-url"
                />
              </label>
              <label className="field-label">
                Job Title
                <input
                  type="text"
                  className="input"
                  placeholder="e.g. Full-Stack Software Engineer"
                  value={manualTitle}
                  onChange={(e) => setManualTitle(e.target.value)}
                  data-testid="manual-job-title"
                />
              </label>
              <label className="field-label">
                Company
                <input
                  type="text"
                  className="input"
                  placeholder="e.g. ServiceRocket"
                  value={manualCompany}
                  onChange={(e) => setManualCompany(e.target.value)}
                  data-testid="manual-job-company"
                />
              </label>
              <label className="field-label">
                Location
                <input
                  type="text"
                  className="input"
                  placeholder="e.g. Edmonton, AB / Remote"
                  value={manualLocation}
                  onChange={(e) => setManualLocation(e.target.value)}
                />
              </label>
              <label className="field-label">
                Job Description
                <textarea
                  className="textarea"
                  rows={4}
                  placeholder="Paste requirements & skills..."
                  value={manualDescription}
                  onChange={(e) => setManualDescription(e.target.value)}
                  data-testid="manual-job-description"
                />
              </label>
              <button
                type="submit"
                className="btn btn-mint"
                disabled={submitting}
                data-testid="submit-job-btn"
              >
                {submitting ? 'Adding...' : '+ Add Job & Compute Fit'}
              </button>
            </form>

            <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ width: '100%' }}
                onClick={() => void handleDiscover()}
                disabled={discovering}
                data-testid="discover-jobs-btn"
              >
                {discovering ? 'Loading...' : 'Load Offline Test Fixtures'}
              </button>
            </div>
          </div>

          <AppInfoFooter
            variant="rail"
            appVersion={appVersion}
            onOpenPrivacy={onOpenPrivacy}
            onOpenStatus={onOpenStatus}
            onReplayWalkthrough={onReplayWalkthrough}
          />
        </aside>
      </div>
    </div>
  );
};
