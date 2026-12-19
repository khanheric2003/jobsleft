import React, { useEffect, useMemo, useRef, useState } from 'react';
import { APPLICATION_STATUSES } from '../../shared/constants.js';
import type { ApplicationStatus } from '../../shared/types.js';
import { resolveJobApplyUrl } from '../../shared/url-helper.js';
import { apiClient, type ApplicationWithJob } from '../api/client.js';
import { FileTextIcon } from './Icons.js';

interface ApplicationsTrackerViewProps {
  applications: ApplicationWithJob[];
  onApplicationsUpdated: () => Promise<void> | void;
  onTailorJob: (jobId: string) => void;
  onOpenJobDetail?: (jobId: string) => void;
}

function formatAppliedDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export const ApplicationsTrackerView: React.FC<ApplicationsTrackerViewProps> = ({
  applications,
  onApplicationsUpdated,
  onTailorJob,
  onOpenJobDetail,
}) => {
  const [notesDraft, setNotesDraft] = useState<Record<string, string>>({});
  const dirtyNotesRef = useRef<Record<string, boolean>>({});
  const [statusFilter, setStatusFilter] = useState<ApplicationStatus | 'All'>('All');
  const [sortAsc, setSortAsc] = useState(false);
  const [updatingJobId, setUpdatingJobId] = useState<string | null>(null);
  const [previewApp, setPreviewApp] = useState<ApplicationWithJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setNotesDraft((prev) => {
      const next: Record<string, string> = {};
      for (const app of applications) {
        if (dirtyNotesRef.current[app.jobId] && app.jobId in prev) {
          next[app.jobId] = prev[app.jobId];
        } else {
          next[app.jobId] = app.notes ?? '';
        }
      }
      return next;
    });
  }, [applications]);

  const filteredApps = useMemo(() => {
    const list =
      statusFilter === 'All'
        ? [...applications]
        : applications.filter((a) => a.status === statusFilter);
    list.sort((a, b) => {
      const ta = new Date(a.appliedAt || a.updatedAt).getTime();
      const tb = new Date(b.appliedAt || b.updatedAt).getTime();
      return sortAsc ? ta - tb : tb - ta;
    });
    return list;
  }, [applications, statusFilter, sortAsc]);

  async function handleStatusChange(jobId: string, status: ApplicationStatus) {
    setUpdatingJobId(jobId);
    setError(null);
    setNotice(null);
    try {
      await apiClient.upsertApplication(
        jobId,
        {
          status,
          notes: notesDraft[jobId],
          note: `Status updated to ${status}`,
        },
        'PATCH',
      );
      delete dirtyNotesRef.current[jobId];
      setNotice(`Updated application status to "${status}".`);
      await onApplicationsUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update status');
    } finally {
      setUpdatingJobId(null);
    }
  }

  async function handleSaveNotes(app: ApplicationWithJob) {
    setUpdatingJobId(app.jobId);
    setError(null);
    setNotice(null);
    try {
      await apiClient.upsertApplication(
        app.jobId,
        {
          status: app.status,
          notes: notesDraft[app.jobId] ?? '',
          note: 'Updated notes',
        },
        'PATCH',
      );
      delete dirtyNotesRef.current[app.jobId];
      setNotice('Application notes saved.');
      await onApplicationsUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save notes');
    } finally {
      setUpdatingJobId(null);
    }
  }

  return (
    <div className="stack-lg">
      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="alert alert-success" role="status">
          {notice}
        </div>
      )}

      {/* View Resume PDF Modal for the applied job */}
      {previewApp && (
        <section className="card pdf-preview-panel" data-testid="tracker-resume-modal">
          <div className="row-between" style={{ marginBottom: 10 }}>
            <div>
              <h3 style={{ margin: 0 }}>
                Resume Used — {previewApp.job?.title || previewApp.jobId}
                {previewApp.tailoredResumeVersion ? ` (v${previewApp.tailoredResumeVersion})` : ''}
              </h3>
              <span className="muted-sm">{previewApp.job?.company || ''}</span>
            </div>
            <div className="row-wrap">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onTailorJob(previewApp.jobId)}
              >
                Edit Resume
              </button>
              <a
                className="btn btn-mint btn-sm"
                href={apiClient.getResumeExportUrl(
                  previewApp.jobId,
                  'pdf',
                  previewApp.tailoredResumeVersion ?? undefined,
                )}
                download
              >
                Download PDF
              </a>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setPreviewApp(null)}
              >
                Close ✕
              </button>
            </div>
          </div>
          <iframe
            title="Submitted Resume PDF"
            className="pdf-preview-iframe"
            src={apiClient.getResumeExportUrl(
              previewApp.jobId,
              'pdf',
              previewApp.tailoredResumeVersion ?? undefined,
              { inline: true },
            )}
          />
        </section>
      )}

      {/* Clean Tracker Card matching uploaded screenshot */}
      <section className="card tracker-clean-card">
        <div className="tracker-clean-header">
          <strong className="tracker-col-job">Jobs ({filteredApps.length})</strong>
          <button
            type="button"
            className="tracker-sort-btn"
            onClick={() => setSortAsc((prev) => !prev)}
          >
            Applied on {sortAsc ? '▴' : '▾'}
          </button>
          <div className="tracker-status-filter-wrap">
            <select
              className="tracker-header-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as ApplicationStatus | 'All')}
              aria-label="Filter tracker by status"
            >
              <option value="All">Status: All</option>
              {APPLICATION_STATUSES.map((st) => (
                <option key={st} value={st}>
                  Status: {st}
                </option>
              ))}
            </select>
          </div>
          <span className="tracker-col-resume-head">Resume</span>
        </div>

        {filteredApps.length === 0 ? (
          <div style={{ padding: '28px 16px', textAlign: 'center' }}>
            <p className="muted-sm">
              No tracked applications yet. Save a job from <strong>Jobs</strong> or apply through
              the Chrome extension.
            </p>
          </div>
        ) : (
          <div className="tracker-clean-rows">
            {filteredApps.map((app) => {
              const job = app.job;
              const company = job?.company || 'Company';
              const title = job?.title || app.jobId;
              const initials = company.slice(0, 2).toUpperCase();
              const applyHref = job ? resolveJobApplyUrl(job, window.location.origin) : '';
              const sourceLabel =
                job?.source && job.source !== 'manual'
                  ? job.source.charAt(0).toUpperCase() + job.source.slice(1)
                  : 'Source';

              return (
                <div
                  key={app.jobId}
                  className="tracker-clean-row"
                  data-testid={`tracker-row-${app.jobId}`}
                >
                  <div className="tracker-row-main">
                    {/* Left: Company Logo + Details */}
                    <div className="tracker-job-cell">
                      {job?.companyLogoUrl ? (
                        <img
                          src={job.companyLogoUrl}
                          alt={company}
                          className="tracker-company-logo"
                        />
                      ) : (
                        <div className="tracker-company-fallback">{initials}</div>
                      )}

                      <div className="tracker-job-info">
                        <div className="tracker-company-name">{company}</div>
                        <div className="tracker-title-line">
                          <button
                            type="button"
                            className="tracker-title-btn"
                            onClick={() =>
                              onOpenJobDetail ? onOpenJobDetail(app.jobId) : onTailorJob(app.jobId)
                            }
                          >
                            {title}
                          </button>
                          {app.submissionMode && (
                            <span className="pill pill-mint-soft">Applied with autofill</span>
                          )}
                          <span
                            className={`pill pill-status-${app.status.toLowerCase()}`}
                            data-testid={`tracker-status-badge-${app.jobId}`}
                          >
                            {app.status}
                          </span>
                          <span
                            className="pill pill-neutral-soft"
                            data-testid={`tracker-resume-version-${app.jobId}`}
                          >
                            {app.tailoredResumeVersion ? `v${app.tailoredResumeVersion}` : 'Master'}
                          </span>
                        </div>

                        <div className="tracker-meta-line">
                          <span>
                            {[job?.location, job?.remoteType !== 'unknown' ? job?.remoteType : '', job?.salaryRange]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                          <span className="tracker-inline-links">
                            <button
                              type="button"
                              className="tracker-text-link"
                              onClick={() =>
                                onOpenJobDetail ? onOpenJobDetail(app.jobId) : onTailorJob(app.jobId)
                              }
                            >
                              JobsLeft View
                            </button>
                            {job?.url && job.url.startsWith('http') && (
                              <a
                                href={job.url}
                                target="_blank"
                                rel="noreferrer"
                                className="tracker-text-link"
                              >
                                {sourceLabel} ↗
                              </a>
                            )}
                            {applyHref && (
                              <a
                                href={applyHref}
                                target="_blank"
                                rel="noreferrer"
                                className="tracker-text-link"
                              >
                                Original Post ↗
                              </a>
                            )}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Applied On Date */}
                    <div className="tracker-date-cell">
                      {formatAppliedDate(app.appliedAt || app.updatedAt)}
                    </div>

                    {/* Status Dropdown */}
                    <div className="tracker-status-cell">
                      <select
                        className="tracker-status-select"
                        data-testid={`tracker-status-select-${app.jobId}`}
                        value={app.status}
                        disabled={updatingJobId === app.jobId}
                        onChange={(e) =>
                          void handleStatusChange(app.jobId, e.target.value as ApplicationStatus)
                        }
                      >
                        {APPLICATION_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Last button: View Resume Used */}
                    <div className="tracker-resume-cell">
                      <button
                        type="button"
                        className="tracker-resume-icon-btn"
                        title="View Resume Used for This Application"
                        aria-label={`View resume for ${title}`}
                        data-testid={`tracker-view-resume-${app.jobId}`}
                        onClick={() => setPreviewApp(app)}
                      >
                        <FileTextIcon size={17} />
                      </button>
                    </div>
                  </div>

                  {/* Compact Notes Row (preserves testids & recruiter notes) */}
                  <div className="tracker-notes-row">
                    <textarea
                      rows={1}
                      className="tracker-notes-input"
                      data-testid={`tracker-notes-${app.jobId}`}
                      placeholder="Add recruiter or interview notes..."
                      value={notesDraft[app.jobId] ?? ''}
                      onChange={(e) => {
                        dirtyNotesRef.current[app.jobId] = true;
                        setNotesDraft((prev) => ({ ...prev, [app.jobId]: e.target.value }));
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      data-testid={`tracker-save-notes-${app.jobId}`}
                      disabled={updatingJobId === app.jobId}
                      onClick={() => void handleSaveNotes(app)}
                    >
                      Save Notes
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
