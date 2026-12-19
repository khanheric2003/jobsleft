import React, { useMemo, useRef, useState } from 'react';
import type { AgentQueueItem, JobPosting } from '../../shared/types.js';
import { resolveJobApplyUrl } from '../../shared/url-helper.js';
import { apiClient } from '../api/client.js';
import { CustomResumeWizard } from './CustomResumeWizard.js';
import { DownloadIcon, SparkleIcon } from './Icons.js';

export type AgentQueueEntry = AgentQueueItem & { job: JobPosting };

interface AgentAutoPilotViewProps {
  jobs: JobPosting[];
  queue: AgentQueueEntry[];
  onRefreshQueue: () => Promise<void>;
  onRefreshApplications: () => Promise<void>;
  onOpenJobDetail: (jobId: string) => void;
}

export const AgentAutoPilotView: React.FC<AgentAutoPilotViewProps> = ({
  jobs,
  queue,
  onRefreshQueue,
  onRefreshApplications,
  onOpenJobDetail,
}) => {
  const [running, setRunning] = useState(false);
  const [currentJobLabel, setCurrentJobLabel] = useState<string | null>(null);
  const [showQueuePopover, setShowQueuePopover] = useState(false);
  const [showAllMatches, setShowAllMatches] = useState(false);
  const [filterText, setFilterText] = useState('');
  const [promptInput, setPromptInput] = useState('');
  const [tweakJob, setTweakJob] = useState<JobPosting | null>(null);
  const [previewPdfUrl, setPreviewPdfUrl] = useState<string | null>(null);
  const [previewTitle, setPreviewTitle] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const stopRequestedRef = useRef(false);

  const queuedIds = useMemo(() => new Set(queue.map((q) => q.jobId)), [queue]);
  const pendingCount = useMemo(
    () => queue.filter((q) => q.status === 'queued').length,
    [queue],
  );
  const confirmCount = useMemo(
    () => queue.filter((q) => q.status === 'confirm_resume').length,
    [queue],
  );

  const suggestedMatches = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return jobs
      .filter((j) => !queuedIds.has(j.id))
      .filter((j) =>
        !q
          ? true
          : j.title.toLowerCase().includes(q) ||
            j.company.toLowerCase().includes(q) ||
            j.location.toLowerCase().includes(q),
      )
      .sort(
        (a, b) =>
          (b.structuredDetails?.scoreBreakdown?.overall ?? b.match.score) -
          (a.structuredDetails?.scoreBreakdown?.overall ?? a.match.score),
      );
  }, [jobs, queuedIds, filterText]);

  const visibleMatches = showAllMatches ? suggestedMatches.slice(0, 12) : suggestedMatches.slice(0, 3);

  async function handleStartAutoPilot() {
    if (running) {
      stopRequestedRef.current = true;
      setRunning(false);
      setCurrentJobLabel(null);
      return;
    }

    const toProcess = queue.filter((q) => q.status === 'queued');
    if (toProcess.length === 0) return;

    stopRequestedRef.current = false;
    setRunning(true);
    setError(null);

    try {
      for (let i = 0; i < toProcess.length; i += 1) {
        if (stopRequestedRef.current) break;
        const item = toProcess[i];
        setCurrentJobLabel(
          `Generating Custom Resume for ${item.job.company} (${i + 1}/${toProcess.length})...`,
        );
        await apiClient.updateAgentQueueItem(item.jobId, { status: 'tailoring' });
        await onRefreshQueue();

        try {
          const res = await apiClient.generateCustomResume(item.jobId, {
            enhanceSections: {
              summary: true,
              skills: true,
              experience: true,
              experienceMode: 'quick',
              projects: true,
            },
            selectedKeywords: item.job.match.missingSkills.slice(0, 6),
          });
          await apiClient.updateAgentQueueItem(item.jobId, {
            status: 'confirm_resume',
            tailoredResumeVersion: res.tailoredResume.version,
          });
          await onRefreshQueue();
        } catch (err) {
          setError(err instanceof Error ? err.message : `Failed tailoring ${item.job.title}`);
          await apiClient.updateAgentQueueItem(item.jobId, { status: 'queued' });
          await onRefreshQueue();
        }
      }
    } finally {
      setRunning(false);
      setCurrentJobLabel(null);
    }
  }

  async function handleApproveAndApply(item: AgentQueueEntry) {
    const version = item.tailoredResumeVersion ?? 1;
    try {
      await apiClient.upsertApplication(item.jobId, {
        status: 'Applied',
        tailoredResumeId: `tr_${item.jobId}`,
        tailoredResumeVersion: version,
        note: 'Confirmed & launched via JobsLeft Agent Auto-Pilot',
      });
      await apiClient.updateAgentQueueItem(item.jobId, { status: 'applied' });
      await Promise.all([onRefreshQueue(), onRefreshApplications()]);
      const applyHref = resolveJobApplyUrl(item.job, window.location.origin);
      window.open(applyHref, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to launch application');
    }
  }

  async function handleAddJob(jobId: string) {
    try {
      await apiClient.addToAgentQueue(jobId);
      await onRefreshQueue();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add job to queue');
    }
  }

  async function handleRemoveJob(jobId: string) {
    try {
      await apiClient.removeFromAgentQueue(jobId);
      await onRefreshQueue();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove job from queue');
    }
  }

  const todayStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const statusPillLabel = running
    ? 'Running'
    : confirmCount > 0
      ? 'Action Required'
      : 'Standby';
  const statusSummaryText = running
    ? currentJobLabel || 'Auto-Pilot Running...'
    : queue.length === 0
      ? 'No Jobs Queued. Add jobs below or from the Jobs board.'
      : pendingCount > 0
        ? `${pendingCount} Job${pendingCount === 1 ? '' : 's'} Added. Awaiting Application Start.`
        : `${confirmCount} Custom Resume${confirmCount === 1 ? '' : 's'} Ready to Confirm.`;

  return (
    <div className="agent-page" data-testid="agent-autopilot-view">
      {/* Top Floating Centered Status Pill (matching Jobright Agent screenshot) */}
      <div className="agent-top-bar">
        <img src="/jobsleft-logo.png" alt="JobsLeft Agent" className="agent-avatar-logo" />
        <div className="agent-status-pill">
          <span className={`agent-state-chip ${running ? 'running' : confirmCount > 0 ? 'warn' : ''}`}>
            ● {statusPillLabel}
          </span>
          <span className="agent-status-text">{statusSummaryText}</span>
          <button
            type="button"
            className="agent-start-btn"
            disabled={!running && pendingCount === 0}
            onClick={() => void handleStartAutoPilot()}
            data-testid="agent-start-btn"
          >
            {running ? '⏸ Pause' : '▶ Start'}
          </button>
        </div>

        <button
          type="button"
          className="agent-queue-icon-btn"
          onClick={() => setShowQueuePopover((prev) => !prev)}
          title="View Agent Queue"
          data-testid="agent-queue-toggle-btn"
        >
          <span>☰</span>
          {queue.length > 0 && <span className="agent-queue-count-badge">{queue.length}</span>}
        </button>
      </div>

      {/* Collapsible Queue Drawer */}
      {showQueuePopover && (
        <div className="agent-queue-popover">
          <div className="row-between" style={{ marginBottom: 8 }}>
            <strong style={{ fontSize: 13 }}>Agent Queue ({queue.length})</strong>
            <button
              type="button"
              className="wiz-close-btn"
              onClick={() => setShowQueuePopover(false)}
            >
              ✕
            </button>
          </div>
          {queue.length === 0 ? (
            <div className="muted-sm">Queue is empty. Add jobs from the Jobs board or below.</div>
          ) : (
            <div className="stack-xs">
              {queue.map((item) => (
                <div key={item.jobId} className="agent-queue-mini-row">
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 12 }}>{item.job.title}</div>
                    <div className="muted-sm" style={{ fontSize: 11 }}>
                      {item.job.company} · <strong>{item.status.replace('_', ' ')}</strong>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="bre-chip-x"
                    title="Remove from queue"
                    onClick={() => void handleRemoveJob(item.jobId)}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="alert alert-error" style={{ maxWidth: 720, margin: '8px auto 0' }}>
          {error}
        </div>
      )}

      {/* Centered Conversational Auto-Pilot Feed */}
      <div className="agent-feed">
        {/* Timeline Action Cards for Queued / Tailored Jobs */}
        {queue
          .filter((item) => item.status !== 'queued')
          .map((item) => {
            const ver = item.tailoredResumeVersion ?? 1;
            const exportPdfHref = apiClient.getResumeExportUrl(item.jobId, 'pdf', ver);
            const inlinePdfHref = apiClient.getResumeExportUrl(item.jobId, 'pdf', ver, {
              inline: true,
            });
            const resumeDisplayName = `Khanh Dao Duy Bui_${item.job.title.slice(0, 32)}_${todayStamp}`;
            return (
              <div key={item.jobId} className="agent-timeline-block">
                <div className="agent-step-chip">
                  <span className="agent-tl-dot done" />
                  <SparkleIcon size={13} />
                  <span>
                    Generate Custom Resume — <strong>{item.job.company}</strong>
                  </span>
                  <span>{item.status === 'tailoring' ? '…' : '✓'}</span>
                </div>

                {item.status !== 'tailoring' && (
                  <div
                    className={`agent-confirm-card ${item.status === 'applied' ? 'applied' : ''}`}
                  >
                    <div className="row-between" style={{ marginBottom: 8 }}>
                      <strong style={{ fontSize: 13 }}>
                        {item.status === 'applied'
                          ? '✓ Resume Confirmed & Application Launched'
                          : 'Confirm Custom Resume'}
                      </strong>
                      <span
                        className={`agent-action-tag ${item.status === 'applied' ? 'done' : 'req'}`}
                      >
                        {item.status === 'applied' ? '● Applied' : '● Action Required'}
                      </span>
                    </div>

                    <div className="agent-resume-file-pill">{resumeDisplayName}</div>

                    <div className="agent-confirm-actions">
                      <button
                        type="button"
                        className="wiz-link-btn"
                        onClick={() => {
                          setPreviewTitle(resumeDisplayName);
                          setPreviewPdfUrl(inlinePdfHref);
                        }}
                      >
                        View Resume
                      </button>
                      <button
                        type="button"
                        className="btn btn-dark btn-sm"
                        onClick={() => setTweakJob(item.job)}
                      >
                        I Want To Tweak It
                      </button>
                      <a className="btn btn-dark btn-sm" href={exportPdfHref} download>
                        <DownloadIcon size={13} /> Download
                      </a>
                      {item.status !== 'applied' && (
                        <button
                          type="button"
                          className="btn btn-mint btn-sm"
                          onClick={() => void handleApproveAndApply(item)}
                        >
                          Approve &amp; Apply ↗
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}

        {/* Welcome Bubble */}
        <div className="agent-welcome-bubble">
          Welcome back! I&apos;m ready to tailor resumes and auto-pilot your applications for your top job
          matches.
        </div>

        {/* Suggested Matches Card */}
        <div className="agent-matches-card">
          <div className="agent-matches-intro">
            Here are {suggestedMatches.length} matching roles from your job board ready to add to your
            Agent Queue:
          </div>

          <div className="stack-sm">
            {visibleMatches.map((job) => {
              const score = job.structuredDetails?.scoreBreakdown?.overall ?? job.match.score;
              const initials = job.company.slice(0, 2).toUpperCase();
              return (
                <div key={job.id} className="agent-job-mini-card">
                  <div className="row-between" style={{ alignItems: 'flex-start', gap: 10 }}>
                    <div
                      className="row-wrap"
                      style={{ flexWrap: 'nowrap', cursor: 'pointer' }}
                      onClick={() => onOpenJobDetail(job.id)}
                    >
                      {job.companyLogoUrl ? (
                        <img src={job.companyLogoUrl} alt={job.company} className="wiz-company-logo" />
                      ) : (
                        <div className="wiz-company-logo wiz-logo-fallback">{initials}</div>
                      )}
                      <div>
                        <div className="muted-sm" style={{ fontSize: 11 }}>
                          {job.company} · {job.source}
                        </div>
                        <strong style={{ fontSize: 14 }}>{job.title}</strong>
                      </div>
                    </div>
                    <div className="row-wrap">
                      <span className="agent-score-pill">{score}%</span>
                      <button
                        type="button"
                        className="btn btn-mint btn-sm"
                        onClick={() => void handleAddJob(job.id)}
                        data-testid={`agent-add-${job.id}`}
                      >
                        + Queue
                      </button>
                    </div>
                  </div>
                  <div className="row-wrap" style={{ marginTop: 8, gap: 6 }}>
                    {job.location && <span className="wiz-kw-chip">{job.location}</span>}
                    {job.salaryRange && <span className="wiz-kw-chip">{job.salaryRange}</span>}
                    <span className="wiz-kw-chip">{job.remoteType}</span>
                  </div>
                </div>
              );
            })}
          </div>

          {suggestedMatches.length > 3 && (
            <div style={{ textAlign: 'center', marginTop: 12 }}>
              <button
                type="button"
                className="btn btn-dark"
                style={{ borderRadius: 999, padding: '8px 28px' }}
                onClick={() => setShowAllMatches((prev) => !prev)}
              >
                {showAllMatches ? 'Show Less' : `View All (${suggestedMatches.length})`}
              </button>
            </div>
          )}
        </div>

        {/* Quick Prompts */}
        <div className="wiz-quick-prompts" style={{ marginTop: 6 }}>
          <button
            type="button"
            className="wiz-prompt-pill"
            onClick={() => setShowAllMatches(true)}
          >
            <span>Show me more matches</span>
            <span>↑</span>
          </button>
          {pendingCount > 0 && (
            <button
              type="button"
              className="wiz-prompt-pill"
              onClick={() => void handleStartAutoPilot()}
            >
              <span>Start auto-pilot on {pendingCount} queued job(s)</span>
              <span>↑</span>
            </button>
          )}
        </div>
      </div>

      {/* Bottom Floating Prompt Input */}
      <form
        className="agent-bottom-input"
        onSubmit={(e) => {
          e.preventDefault();
          setFilterText(promptInput);
        }}
      >
        <input
          type="text"
          placeholder="Tell me what jobs you want to filter or queue (e.g. Python, Calgary, AI)..."
          value={promptInput}
          onChange={(e) => {
            setPromptInput(e.target.value);
            if (!e.target.value.trim()) setFilterText('');
          }}
        />
        <div className="agent-bottom-bar-row">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              setPromptInput('');
              setFilterText('');
            }}
          >
            Filters {filterText ? `(${filterText})` : ''}
          </button>
          <button type="submit" className="agent-send-circle" title="Filter matches">
            ↑
          </button>
        </div>
      </form>

      {/* Tweak Resume Wizard */}
      {tweakJob && (
        <CustomResumeWizard
          job={tweakJob}
          onClose={() => setTweakJob(null)}
          onTailoredResumeChanged={async () => {
            await onRefreshQueue();
            await onRefreshApplications();
          }}
        />
      )}

      {/* View Resume PDF Modal */}
      {previewPdfUrl && (
        <div className="wiz-backdrop" onClick={() => setPreviewPdfUrl(null)}>
          <div
            className="wiz-drawer"
            style={{ width: 'min(780px, 92vw)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <header className="wiz-header">
              <strong>{previewTitle}</strong>
              <button
                type="button"
                className="wiz-close-btn"
                onClick={() => setPreviewPdfUrl(null)}
              >
                ✕
              </button>
            </header>
            <iframe
              title="Agent Resume Preview"
              src={previewPdfUrl}
              style={{ flex: 1, width: '100%', border: 'none' }}
            />
          </div>
        </div>
      )}
    </div>
  );
};
