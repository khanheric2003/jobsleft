import React, { useCallback, useEffect, useState } from 'react';
import type {
  ExtensionApprovalStatus,
  PublicStatusResponse,
  ServiceHealthStatus,
} from '../../shared/types.js';
import { apiClient } from '../api/client.js';

interface StatusPageViewProps {
  onBack?: () => void;
}

function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hrs = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hrs}h ${mins}m`;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m ${seconds % 60}s`;
}

function getServiceBadge(status: ServiceHealthStatus): {
  label: string;
  bg: string;
  color: string;
  border: string;
} {
  if (status === 'operational') {
    return {
      label: 'Operational',
      bg: 'var(--mint-soft)',
      color: 'var(--mint-dark)',
      border: 'rgba(0, 204, 136, 0.35)',
    };
  }
  if (status === 'maintenance') {
    return {
      label: 'Maintenance',
      bg: '#e0f2fe',
      color: '#0369a1',
      border: '#bae6fd',
    };
  }
  return {
    label: 'Degraded',
    bg: '#fef3c7',
    color: '#92400e',
    border: '#fde68a',
  };
}

function getExtApprovalBadge(status: ExtensionApprovalStatus): {
  label: string;
  bg: string;
  color: string;
} {
  switch (status) {
    case 'approved':
      return { label: 'Approved', bg: 'var(--mint-soft)', color: 'var(--mint-dark)' };
    case 'pending_review':
      return { label: 'Pending Store Review', bg: '#fef3c7', color: '#92400e' };
    case 'rejected':
      return { label: 'Action Required', bg: '#fee2e2', color: '#991b1b' };
    default:
      return { label: 'In Development', bg: '#f1f5f9', color: '#475569' };
  }
}

export const StatusPageView: React.FC<StatusPageViewProps> = ({ onBack }) => {
  const [data, setData] = useState<PublicStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.getPublicStatus();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach JobsLeft status API');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const overallBadge = getServiceBadge(data?.status ?? 'operational');
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://jobsleft.khanh-bui.com';

  return (
    <div
      data-testid="public-status-page"
      style={{
        minHeight: '100vh',
        background: 'var(--bg)',
        padding: '32px 20px 64px',
      }}
    >
      <div style={{ maxWidth: 880, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 20 }}>
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <img
              src="/jobsleft-logo.png"
              alt="JobsLeft"
              style={{ width: 38, height: 38, borderRadius: 10, objectFit: 'cover' }}
            />
            <div>
              <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: '#0f172a' }}>
                JobsLeft System Status &amp; Releases
              </h1>
              <p className="muted-sm" style={{ margin: 0 }}>
                Live service health, web app version, and browser extension store approval status
              </p>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadStatus()}>
              ↻ Refresh
            </button>
            {onBack && (
              <button type="button" className="btn btn-mint btn-sm" onClick={onBack}>
                ← Back to JobsLeft
              </button>
            )}
          </div>
        </div>

        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}

        {loading && !data ? (
          <div className="card" style={{ padding: 28, textAlign: 'center' }}>
            <span className="muted-sm">Checking live status…</span>
          </div>
        ) : data ? (
          <>
            {/* Announcement Banner if enabled */}
            {data.announcement.enabled && (data.announcement.title || data.announcement.message) && (
              <div
                style={{
                  background:
                    data.announcement.severity === 'warning'
                      ? '#fef3c7'
                      : data.announcement.severity === 'success'
                        ? 'var(--mint-soft)'
                        : '#e0f2fe',
                  border:
                    data.announcement.severity === 'warning'
                      ? '1px solid #fde68a'
                      : data.announcement.severity === 'success'
                        ? '1px solid rgba(0, 204, 136, 0.35)'
                        : '1px solid #bae6fd',
                  color:
                    data.announcement.severity === 'warning'
                      ? '#92400e'
                      : data.announcement.severity === 'success'
                        ? 'var(--mint-dark)'
                        : '#075985',
                  borderRadius: 14,
                  padding: '14px 18px',
                }}
              >
                {data.announcement.title && (
                  <div style={{ fontWeight: 800, fontSize: 14.5, marginBottom: 4 }}>
                    {data.announcement.title}
                  </div>
                )}
                {data.announcement.message && (
                  <div style={{ fontSize: 13.5, lineHeight: 1.5 }}>{data.announcement.message}</div>
                )}
              </div>
            )}

            {/* Hero Status Card */}
            <section
              className="card"
              style={{
                padding: '22px 24px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 16,
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
                  <span
                    style={{
                      background: overallBadge.bg,
                      color: overallBadge.color,
                      border: `1px solid ${overallBadge.border}`,
                      borderRadius: 999,
                      padding: '4px 12px',
                      fontSize: 12.5,
                      fontWeight: 800,
                    }}
                  >
                    ● {overallBadge.label}
                  </span>
                  <span className="pill pill-neutral-soft">Web App v{data.appVersion}</span>
                </div>
                <div style={{ fontSize: 15, fontWeight: 700, color: '#0f172a' }}>
                  {data.statusMessage}
                </div>
                <div className="muted-sm" style={{ marginTop: 4 }}>
                  Uptime: {formatUptime(data.uptimeSeconds)} · Last checked:{' '}
                  {new Date(data.checkedAt).toLocaleString()}
                </div>
              </div>
            </section>

            {/* Core Components */}
            <section className="card" style={{ padding: '20px 24px' }}>
              <h2 style={{ margin: '0 0 14px', fontSize: 16, fontWeight: 800, color: '#0f172a' }}>
                Core Services
              </h2>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                  gap: 12,
                }}
              >
                {(
                  [
                    { name: 'Web & REST API', status: data.components.api },
                    { name: 'Database Storage', status: data.components.database },
                    { name: 'Shared Host Ollama', status: data.components.hostOllama },
                  ] as const
                ).map((comp) => {
                  const b = getServiceBadge(comp.status);
                  return (
                    <div
                      key={comp.name}
                      style={{
                        border: '1px solid var(--border)',
                        borderRadius: 12,
                        padding: '12px 14px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        background: '#ffffff',
                      }}
                    >
                      <span style={{ fontWeight: 700, fontSize: 13.5 }}>{comp.name}</span>
                      <span
                        style={{
                          background: b.bg,
                          color: b.color,
                          borderRadius: 999,
                          padding: '3px 10px',
                          fontSize: 11.5,
                          fontWeight: 700,
                        }}
                      >
                        {b.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Browser Extensions Approval & Versions */}
            <section className="card" style={{ padding: '20px 24px' }}>
              <h2 style={{ margin: '0 0 6px', fontSize: 16, fontWeight: 800, color: '#0f172a' }}>
                Browser Extension Releases &amp; Store Approvals
              </h2>
              <p className="muted-sm" style={{ margin: '0 0 14px' }}>
                Track which browser stores have approved JobsLeft and the latest submitted version.
              </p>
              <div style={{ overflowX: 'auto' }}>
                <table className="tracker-table">
                  <thead>
                    <tr>
                      <th>Browser</th>
                      <th>Store Status</th>
                      <th>Submitted Version</th>
                      <th>Approved Version</th>
                      <th>Notes</th>
                      <th style={{ textAlign: 'right' }}>Store</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(['chrome', 'edge', 'firefox'] as const).map((browserKey) => {
                      const ext = data.extensions[browserKey];
                      const badge = getExtApprovalBadge(ext.approvalStatus);
                      return (
                        <tr key={browserKey}>
                          <td style={{ fontWeight: 700 }}>{ext.label}</td>
                          <td>
                            <span
                              className="pill"
                              style={{
                                background: badge.bg,
                                color: badge.color,
                                fontWeight: 700,
                              }}
                            >
                              {badge.label}
                            </span>
                          </td>
                          <td>
                            <code>v{ext.submittedVersion || '—'}</code>
                          </td>
                          <td>
                            {ext.approvedVersion ? (
                              <code>v{ext.approvedVersion}</code>
                            ) : (
                              <span className="muted-sm">Not approved yet</span>
                            )}
                          </td>
                          <td className="muted-sm">{ext.notes || '—'}</td>
                          <td style={{ textAlign: 'right' }}>
                            {ext.storeUrl ? (
                              <a
                                href={ext.storeUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="btn btn-secondary btn-sm"
                              >
                                Open Store ↗
                              </a>
                            ) : (
                              <span className="muted-sm">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Programmatic Status Check Endpoint */}
            <section className="card" style={{ padding: '18px 24px' }}>
              <strong style={{ fontSize: 13.5, display: 'block', marginBottom: 6 }}>
                Programmatic Status &amp; Version Check API
              </strong>
              <p className="muted-sm" style={{ margin: '0 0 8px' }}>
                Query this public JSON endpoint anytime from scripts, uptime monitors, or browser extensions:
              </p>
              <code
                style={{
                  display: 'block',
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: '#0f172a',
                  color: '#e2e8f0',
                  fontSize: 12.5,
                  overflowX: 'auto',
                }}
              >
                curl {origin}/api/status
              </code>
            </section>

            <p className="muted-sm" style={{ textAlign: 'center', margin: '4px 0 0', fontSize: 12 }}>
              JobsLeft is an independent open-source portfolio project and is not affiliated with or
              endorsed by Jobright.
            </p>
          </>
        ) : null}
      </div>
    </div>
  );
};
