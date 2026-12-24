import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AdminOverviewStats,
  AdminRankedItem,
  AdminTimeRange,
  AdminTimeSeriesPoint,
  AnnouncementCtaTab,
  AnnouncementDisplayMode,
  ExtensionApprovalStatus,
  ExtensionBrowserId,
  FeedbackStatus,
  ServiceHealthStatus,
  SystemStatusConfig,
  UserFeedbackItem,
} from '../../shared/types.js';
import { apiClient } from '../api/client.js';

interface AdminViewProps {
  onStatusUpdated?: () => Promise<void> | void;
  onOpenPublicStatus?: () => void;
}

type MetricSeriesKey = 'all' | 'usersRegistered' | 'resumesCreated' | 'coverLettersCreated' | 'jobsApplied';

function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hrs = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hrs}h ${mins}m`;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m ${seconds % 60}s`;
}

function formatLastSeen(iso: string | null | undefined, isOnline: boolean): string {
  if (isOnline) return 'Online';
  if (!iso) return 'Never';
  const diffMs = Date.now() - Date.parse(iso);
  if (!Number.isFinite(diffMs) || diffMs < 0) return new Date(iso).toLocaleString();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleString();
}

function formatDelta(current: number, prev: number, range: AdminTimeRange): {
  text: string;
  positive: boolean | null;
} {
  if (range === 'all') {
    return { text: 'All time', positive: null };
  }
  if (prev === 0 && current === 0) {
    return { text: '0.0%', positive: null };
  }
  if (prev === 0) {
    return { text: '↗ 100%', positive: true };
  }
  const pct = ((current - prev) / prev) * 100;
  const rounded = Math.abs(pct).toFixed(1);
  if (pct > 0) return { text: `↗ ${rounded}%`, positive: true };
  if (pct < 0) return { text: `↘ ${rounded}%`, positive: false };
  return { text: '0.0%', positive: null };
}

/** Crisp inline SVG area sparkline matching Cloudflare Analytics KPI cards */
const SparklineChart: React.FC<{
  values: number[];
  stroke?: string;
  fill?: string;
}> = ({ values, stroke = '#00b87a', fill = 'rgba(0, 229, 153, 0.14)' }) => {
  const width = 320;
  const height = 46;
  const padY = 4;
  const pts = values.length > 1 ? values : [0, values[0] ?? 0];
  const maxVal = Math.max(1, ...pts);
  const coords = pts.map((v, idx) => {
    const x = (idx / Math.max(1, pts.length - 1)) * width;
    const y = height - padY - (v / maxVal) * (height - padY * 2);
    return { x, y };
  });
  const linePath = coords
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${width} ${height} L 0 ${height} Z`;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      style={{ width: '100%', height: 46, display: 'block', marginTop: 8 }}
      aria-hidden="true"
    >
      <path d={areaPath} fill={fill} />
      <path d={linePath} fill="none" stroke={stroke} strokeWidth={1.75} vectorEffect="non-scaling-stroke" />
    </svg>
  );
};

/** Cloudflare-style ranked leaderboard card with numbered badges & proportional background bars */
const RankedBarCard: React.FC<{
  title: string;
  subtitle?: string;
  items: AdminRankedItem[];
  emptyText: string;
  barColor?: string;
}> = ({
  title,
  subtitle,
  items,
  emptyText,
  barColor = 'rgba(37, 99, 235, 0.13)',
}) => {
  const maxCount = Math.max(1, ...items.map((i) => i.count));
  return (
    <section className="card" style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div>
        <div style={{ fontSize: 13.5, fontWeight: 700, color: '#475569' }}>{title}</div>
        {subtitle && (
          <div className="muted-sm" style={{ fontSize: 11.5, marginTop: 2 }}>
            {subtitle}
          </div>
        )}
      </div>

      {items.length === 0 ? (
        <div className="muted-sm" style={{ padding: '12px 0' }}>
          {emptyText}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {items.map((item, idx) => {
            const pct = Math.max(4, Math.round((item.count / maxCount) * 100));
            return (
              <div
                key={`${item.label}-${idx}`}
                style={{
                  position: 'relative',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '7px 10px',
                  borderRadius: 8,
                  overflow: 'hidden',
                }}
              >
                <div
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    inset: '0 auto 0 0',
                    width: `${pct}%`,
                    background: barColor,
                    borderRadius: 8,
                    transition: 'width 0.3s ease',
                  }}
                />
                <div
                  style={{
                    position: 'relative',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    minWidth: 0,
                    flex: 1,
                  }}
                >
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: '#64748b',
                      width: 18,
                      textAlign: 'right',
                      flexShrink: 0,
                    }}
                  >
                    {idx + 1}
                  </span>
                  <span
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: '#0f172a',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                    title={item.label}
                  >
                    {item.label}
                  </span>
                </div>
                <span
                  style={{
                    position: 'relative',
                    fontSize: 13,
                    fontWeight: 700,
                    color: '#0f172a',
                    flexShrink: 0,
                  }}
                >
                  {item.count.toLocaleString()}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};

/** Full-width Activity Over Time line chart with dashed gridlines & X/Y labels */
const ActivityOverTimeChart: React.FC<{
  series: AdminTimeSeriesPoint[];
  selectedMetric: MetricSeriesKey;
  onSelectMetric: (m: MetricSeriesKey) => void;
}> = ({ series, selectedMetric, onSelectMetric }) => {
  const width = 880;
  const height = 220;
  const padLeft = 42;
  const padRight = 18;
  const padTop = 16;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const seriesDefs: Array<{
    key: Exclude<MetricSeriesKey, 'all'>;
    label: string;
    color: string;
    total: number;
  }> = [
    {
      key: 'usersRegistered',
      label: 'Users Registered',
      color: '#00b87a',
      total: series.reduce((a, b) => a + b.usersRegistered, 0),
    },
    {
      key: 'resumesCreated',
      label: 'Resumes Created',
      color: '#2563eb',
      total: series.reduce((a, b) => a + b.resumesCreated, 0),
    },
    {
      key: 'coverLettersCreated',
      label: 'Cover Letters',
      color: '#8b5cf6',
      total: series.reduce((a, b) => a + b.coverLettersCreated, 0),
    },
    {
      key: 'jobsApplied',
      label: 'Jobs Applied',
      color: '#f59e0b',
      total: series.reduce((a, b) => a + b.jobsApplied, 0),
    },
  ];

  const activeDefs =
    selectedMetric === 'all'
      ? seriesDefs
      : seriesDefs.filter((d) => d.key === selectedMetric);

  const maxY = Math.max(
    4,
    ...series.flatMap((pt) => activeDefs.map((d) => pt[d.key])),
  );
  const niceMaxY = Math.ceil(maxY / 4) * 4;
  const yTicks = [0, niceMaxY * 0.25, niceMaxY * 0.5, niceMaxY * 0.75, niceMaxY];

  const xStep = series.length > 1 ? plotW / (series.length - 1) : plotW;
  const labelStride = Math.max(1, Math.ceil(series.length / 6));

  return (
    <section className="card" style={{ padding: '20px 22px' }} data-testid="admin-activity-chart">
      <div
        className="row-between"
        style={{ flexWrap: 'wrap', gap: 10, marginBottom: 14 }}
      >
        <div>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#334155' }}>Activity over time</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginTop: 8 }}>
            {seriesDefs.map((def) => {
              const dimmed = selectedMetric !== 'all' && selectedMetric !== def.key;
              return (
                <button
                  key={def.key}
                  type="button"
                  onClick={() =>
                    onSelectMetric(selectedMetric === def.key ? 'all' : def.key)
                  }
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    border: 'none',
                    background: 'transparent',
                    padding: 0,
                    cursor: 'pointer',
                    opacity: dimmed ? 0.4 : 1,
                    fontSize: 13,
                  }}
                >
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: '50%',
                      background: def.color,
                      display: 'inline-block',
                    }}
                  />
                  <span style={{ color: '#475569', fontWeight: 600 }}>{def.label}</span>
                  <strong style={{ color: '#0f172a' }}>{def.total}</strong>
                </button>
              );
            })}
          </div>
        </div>

        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: '#64748b' }}>
          <span>Series</span>
          <select
            value={selectedMetric}
            onChange={(e) => onSelectMetric(e.target.value as MetricSeriesKey)}
            style={{
              padding: '6px 10px',
              borderRadius: 8,
              border: '1px solid #cbd5e1',
              background: '#ffffff',
              fontSize: 12.5,
              fontWeight: 600,
              color: '#0f172a',
            }}
          >
            <option value="all">All Metrics</option>
            <option value="usersRegistered">Users Registered</option>
            <option value="resumesCreated">Resumes Created</option>
            <option value="coverLettersCreated">Cover Letters</option>
            <option value="jobsApplied">Jobs Applied</option>
          </select>
        </label>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }}
      >
        {/* Horizontal dashed gridlines & Y ticks */}
        {yTicks.map((tick) => {
          const y = padTop + plotH - (tick / niceMaxY) * plotH;
          return (
            <g key={tick}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="#e2e8f0"
                strokeDasharray="4 4"
                strokeWidth={1}
              />
              <text
                x={padLeft - 8}
                y={y + 4}
                textAnchor="end"
                fontSize={11}
                fill="#64748b"
              >
                {Math.round(tick)}
              </text>
            </g>
          );
        })}

        {/* Lines for each active metric */}
        {activeDefs.map((def) => {
          if (series.length === 0) return null;
          const pts = series.map((pt, idx) => {
            const x = padLeft + idx * xStep;
            const y = padTop + plotH - (pt[def.key] / niceMaxY) * plotH;
            return { x, y, val: pt[def.key], label: pt.label };
          });
          const d = pts
            .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
            .join(' ');
          return (
            <g key={def.key}>
              <path d={d} fill="none" stroke={def.color} strokeWidth={2.2} strokeLinejoin="round" />
              {pts.map((p, idx) =>
                p.val > 0 ? (
                  <circle key={idx} cx={p.x} cy={p.y} r={3.2} fill={def.color}>
                    <title>{`${p.label} — ${def.label}: ${p.val}`}</title>
                  </circle>
                ) : null,
              )}
            </g>
          );
        })}

        {/* X-axis labels */}
        {series.map((pt, idx) => {
          if (idx % labelStride !== 0 && idx !== series.length - 1) return null;
          const x = padLeft + idx * xStep;
          return (
            <text
              key={pt.bucketKey}
              x={x}
              y={height - 8}
              textAnchor="middle"
              fontSize={11}
              fill="#64748b"
            >
              {pt.label}
            </text>
          );
        })}
      </svg>
    </section>
  );
};

export const AdminView: React.FC<AdminViewProps> = ({ onStatusUpdated, onOpenPublicStatus }) => {
  const [adminTab, setAdminTab] = useState<'stats' | 'status' | 'users' | 'feedback'>('stats');
  const [timeRange, setTimeRange] = useState<AdminTimeRange>('7d');
  const [selectedMetric, setSelectedMetric] = useState<MetricSeriesKey>('all');
  const [stats, setStats] = useState<AdminOverviewStats | null>(null);
  const [feedbackList, setFeedbackList] = useState<UserFeedbackItem[]>([]);
  const [feedbackFilter, setFeedbackFilter] = useState<'all' | FeedbackStatus>('all');
  const [updatingFeedbackId, setUpdatingFeedbackId] = useState<string | null>(null);
  const [statusDraft, setStatusDraft] = useState<SystemStatusConfig | null>(null);
  const [userSearch, setUserSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async (rangeToLoad: AdminTimeRange) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.getAdminOverview(rangeToLoad);
      setStats(res.stats);
      setFeedbackList(res.feedback ?? []);
      setStatusDraft((prev) => prev ?? res.systemStatus);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin overview');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview(timeRange);
  }, [loadOverview, timeRange]);

  const filteredUsers = useMemo(() => {
    const list = stats?.users ?? [];
    const q = userSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (u) =>
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q),
    );
  }, [stats, userSearch]);

  async function handleSaveStatus(e: React.FormEvent) {
    e.preventDefault();
    if (!statusDraft) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.updateAdminStatus({
        status: statusDraft.status,
        statusMessage: statusDraft.statusMessage,
        appVersion: statusDraft.appVersion,
        extensions: {
          chrome: statusDraft.extensions.chrome,
          edge: statusDraft.extensions.edge,
          firefox: statusDraft.extensions.firefox,
        },
        announcement: statusDraft.announcement,
      });
      setStatusDraft(res.systemStatus);
      if (onStatusUpdated) await onStatusUpdated();
      setNotice('Published updated system status, extension versions, and announcements!');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save system status');
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdateFeedbackStatus(id: string, nextStatus: FeedbackStatus) {
    setUpdatingFeedbackId(id);
    setError(null);
    try {
      const res = await apiClient.updateAdminFeedbackStatus(id, nextStatus);
      setFeedbackList((prev) => prev.map((f) => (f.id === id ? res.feedback : f)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update feedback status');
    } finally {
      setUpdatingFeedbackId(null);
    }
  }

  function updateExtField(
    browser: ExtensionBrowserId,
    field: 'approvalStatus' | 'submittedVersion' | 'approvedVersion' | 'storeUrl' | 'notes',
    value: string,
  ) {
    if (!statusDraft) return;
    setStatusDraft({
      ...statusDraft,
      extensions: {
        ...statusDraft.extensions,
        [browser]: {
          ...statusDraft.extensions[browser],
          [field]: value,
        },
      },
    });
  }

  if (loading && !stats) {
    return (
      <section className="card" style={{ padding: 24 }}>
        <span className="muted-sm">Loading Admin Dashboard…</span>
      </section>
    );
  }

  const kpiCards = stats
    ? [
        {
          title: 'Total Requests',
          value: stats.period.requests,
          subTotal: 'Excluding health/config polling',
          delta: formatDelta(stats.period.requests, stats.period.prevRequests, timeRange),
          values: stats.timeSeries.map((p) => p.requests),
          stroke: '#0ea5e9',
          fill: 'rgba(14, 165, 233, 0.14)',
        },
        {
          title: 'Users Registered',
          value: stats.period.usersRegistered,
          subTotal: `${stats.totalUsers} total · ${stats.onlineUsersNow} online now`,
          delta: formatDelta(stats.period.usersRegistered, stats.period.prevUsersRegistered, timeRange),
          values: stats.timeSeries.map((p) => p.usersRegistered),
          stroke: '#00b87a',
          fill: 'rgba(0, 229, 153, 0.14)',
        },
        {
          title: 'Resumes Created',
          value: stats.period.resumesCreated,
          subTotal: `${stats.totalBaseResumes} base · ${stats.totalTailoredResumes} tailored total`,
          delta: formatDelta(stats.period.resumesCreated, stats.period.prevResumesCreated, timeRange),
          values: stats.timeSeries.map((p) => p.resumesCreated),
          stroke: '#2563eb',
          fill: 'rgba(37, 99, 235, 0.12)',
        },
        {
          title: 'Cover Letters Created',
          value: stats.period.coverLettersCreated,
          subTotal: `${stats.totalCoverLetters} generated all time`,
          delta: formatDelta(
            stats.period.coverLettersCreated,
            stats.period.prevCoverLettersCreated,
            timeRange,
          ),
          values: stats.timeSeries.map((p) => p.coverLettersCreated),
          stroke: '#8b5cf6',
          fill: 'rgba(139, 92, 246, 0.12)',
        },
        {
          title: 'Jobs Applied',
          value: stats.period.jobsApplied,
          subTotal: `${stats.totalJobsApplied} applied · ${stats.totalJobs} tracked`,
          delta: formatDelta(stats.period.jobsApplied, stats.period.prevJobsApplied, timeRange),
          values: stats.timeSeries.map((p) => p.jobsApplied),
          stroke: '#f59e0b',
          fill: 'rgba(245, 158, 11, 0.14)',
        },
      ]
    : [];

  return (
    <div className="stack-md" data-testid="admin-dashboard-view">
      {/* Cloudflare-style Top Control Bar: Segmented Tabs + Time Range Selector */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
          padding: '12px 16px',
          background: '#ffffff',
          border: '1px solid var(--border)',
          borderRadius: 14,
        }}
      >
        {/* Segmented Pill Tabs */}
        <div
          role="tablist"
          aria-label="Admin sections"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 2,
            background: '#f1f5f9',
            padding: 4,
            borderRadius: 10,
            border: '1px solid #e2e8f0',
          }}
        >
          {(
            [
              { id: 'stats', label: 'Statistics & Analytics' },
              { id: 'status', label: 'Status, Extensions & Announcements' },
              { id: 'users', label: `Registered Users (${stats?.totalUsers ?? 0})` },
              { id: 'feedback', label: `Feedback (${feedbackList.length})` },
            ] as const
          ).map((tab) => {
            const active = adminTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setAdminTab(tab.id)}
                data-testid={`admin-subtab-${tab.id}`}
                style={{
                  border: active ? '1px solid #e2e8f0' : '1px solid transparent',
                  background: active ? '#ffffff' : 'transparent',
                  color: active ? '#0f172a' : '#64748b',
                  fontWeight: active ? 700 : 600,
                  fontSize: 13,
                  padding: '6px 14px',
                  borderRadius: 8,
                  cursor: 'pointer',
                  boxShadow: active ? '0 1px 3px rgba(15, 23, 42, 0.08)' : 'none',
                  transition: 'all 0.15s ease',
                  whiteSpace: 'nowrap',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Right Controls: Time Range Selector + Public Status + Refresh */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {adminTab === 'stats' && (
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                background: '#ffffff',
                border: '1px solid #cbd5e1',
                borderRadius: 9,
                padding: '0 10px',
                height: 34,
              }}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#475569"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="3" y="4" width="18" height="18" rx="2" />
                <line x1="16" y1="2" x2="16" y2="6" />
                <line x1="8" y1="2" x2="8" y2="6" />
                <line x1="3" y1="10" x2="21" y2="10" />
              </svg>
              <select
                aria-label="Analytics time range"
                value={timeRange}
                onChange={(e) => setTimeRange(e.target.value as AdminTimeRange)}
                data-testid="admin-time-range-select"
                style={{
                  border: 'none',
                  outline: 'none',
                  background: 'transparent',
                  fontSize: 13,
                  fontWeight: 600,
                  color: '#0f172a',
                  cursor: 'pointer',
                }}
              >
                <option value="24h">Last 24 hours</option>
                <option value="7d">Last 7 days</option>
                <option value="30d">Last 30 days</option>
                <option value="all">All time</option>
              </select>
            </div>
          )}

          {onOpenPublicStatus && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onOpenPublicStatus}
              style={{ borderRadius: 9, height: 34 }}
            >
              /status ↗
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void loadOverview(timeRange)}
            disabled={loading}
            style={{ borderRadius: 9, height: 34 }}
          >
            ↻
          </button>
        </div>
      </div>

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

      {/* TAB 1: STATISTICS & ANALYTICS */}
      {stats && adminTab === 'stats' && (
        <>
          {/* 4 Sparkline KPI Cards (2x2 grid) */}
          <section
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
              gap: 14,
            }}
          >
            {kpiCards.map((kpi) => (
              <div
                key={kpi.title}
                className="card"
                style={{
                  padding: '18px 20px 0',
                  display: 'flex',
                  flexDirection: 'column',
                  overflow: 'hidden',
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 600, color: '#64748b' }}>{kpi.title}</div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginTop: 6 }}>
                  <strong style={{ fontSize: 28, fontWeight: 800, color: '#0f172a', lineHeight: 1.1 }}>
                    {kpi.value.toLocaleString()}
                  </strong>
                  <span
                    style={{
                      fontSize: 12.5,
                      fontWeight: 700,
                      color:
                        kpi.delta.positive === true
                          ? '#059669'
                          : kpi.delta.positive === false
                            ? '#dc2626'
                            : '#64748b',
                    }}
                  >
                    {kpi.delta.text}
                  </span>
                </div>
                <div className="muted-sm" style={{ fontSize: 11.5, marginTop: 3 }}>
                  {kpi.subTotal}
                </div>
                <div style={{ margin: '6px -20px 0' }}>
                  <SparklineChart values={kpi.values} stroke={kpi.stroke} fill={kpi.fill} />
                </div>
              </div>
            ))}
          </section>

          {/* Compact Runtime Strip */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 10,
              padding: '10px 16px',
              background: '#ffffff',
              border: '1px solid var(--border)',
              borderRadius: 12,
              fontSize: 12.5,
              color: '#475569',
            }}
          >
            <span>
              <strong>Online Now:</strong> {stats.onlineUsersNow} / {stats.totalUsers} users
              ({stats.activeUsers7d} active in last 7d)
            </span>
            <span>
              <strong>Storage:</strong> {stats.storageEngine.toUpperCase()} ·{' '}
              <strong>Uptime:</strong> {formatUptime(stats.uptimeSeconds)} ·{' '}
              <strong>Version:</strong> v{statusDraft?.appVersion || '0.2.0'}
            </span>
          </div>

          {/* Full-width Activity Over Time Chart */}
          <ActivityOverTimeChart
            series={stats.timeSeries}
            selectedMetric={selectedMetric}
            onSelectMetric={setSelectedMetric}
          />

          {/* Ranked Leaderboards (2x2 grid like Cloudflare Top Paths / Top Browsers) */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
              gap: 14,
            }}
          >
            <RankedBarCard
              title="Top user LLM choices"
              subtitle="Configured AI provider & model across user workspaces"
              items={stats.topLlmChoices}
              emptyText="No LLM settings recorded yet."
              barColor="rgba(37, 99, 235, 0.13)"
            />
            <RankedBarCard
              title="Top target job roles"
              subtitle="Preferred positions selected during onboarding or in Profile"
              items={stats.topTargetRoles}
              emptyText="No target roles selected yet."
              barColor="rgba(37, 99, 235, 0.13)"
            />
            <RankedBarCard
              title="Top job sources & ATS"
              subtitle="Distribution of discovered and imported jobs"
              items={stats.topJobSources}
              emptyText="No jobs tracked yet."
              barColor="rgba(37, 99, 235, 0.13)"
            />
            <RankedBarCard
              title="Application status breakdown"
              subtitle="Pipeline stages across all tracked applications"
              items={stats.applicationStatusBreakdown}
              emptyText="No applications logged yet."
              barColor="rgba(37, 99, 235, 0.13)"
            />
          </div>

          {/* Traffic & Visitor Analytics Leaderboards (Cloudflare-style) */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
              gap: 14,
            }}
          >
            <RankedBarCard
              title="Top paths"
              subtitle="Most visited routes & API endpoints in selected range"
              items={stats.topPaths}
              emptyText="No traffic recorded in this time range yet."
              barColor="rgba(37, 99, 235, 0.13)"
            />
            <RankedBarCard
              title="Top countries"
              subtitle="Detected via Cloudflare CF-IPCountry header"
              items={stats.topCountries}
              emptyText="Country data populates automatically behind Cloudflare Tunnel."
              barColor="rgba(37, 99, 235, 0.13)"
            />
            <RankedBarCard
              title="Top browsers"
              subtitle="Parsed from visitor User-Agent headers"
              items={stats.topBrowsers}
              emptyText="No browser traffic recorded yet."
              barColor="rgba(37, 99, 235, 0.13)"
            />
            <RankedBarCard
              title="Top operating systems"
              subtitle="Desktop & mobile OS breakdown"
              items={stats.topOperatingSystems}
              emptyText="No OS traffic recorded yet."
              barColor="rgba(37, 99, 235, 0.13)"
            />
            <RankedBarCard
              title="Top device types"
              subtitle="Desktop, Mobile, Tablet & Bot traffic"
              items={stats.topDeviceTypes}
              emptyText="No device traffic recorded yet."
              barColor="rgba(37, 99, 235, 0.13)"
            />
            <RankedBarCard
              title="Top client IPs"
              subtitle="Detected via Cloudflare CF-Connecting-IP (owner-only)"
              items={stats.topClientIps}
              emptyText="No client IPs recorded yet."
              barColor="rgba(37, 99, 235, 0.13)"
            />
          </div>
        </>
      )}

      {/* TAB 2: STATUS, EXTENSIONS & ANNOUNCEMENTS */}
      {statusDraft && adminTab === 'status' && (
        <form onSubmit={(e) => void handleSaveStatus(e)} className="card stack-md">
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h3 style={{ margin: '0 0 2px', fontSize: 16, fontWeight: 800 }}>
                Public Status, App Version &amp; Browser Extensions
              </h3>
              <p className="muted-sm" style={{ margin: 0 }}>
                Updates <code>GET /api/status</code> and <code>/status</code> immediately for all
                users.
              </p>
            </div>
            <button
              type="submit"
              className="btn btn-mint btn-sm"
              disabled={saving}
              data-testid="admin-save-status-btn"
            >
              {saving ? 'Publishing…' : 'Save & Publish Status'}
            </button>
          </div>

          <div className="form-grid">
            <label className="field">
              <span>Web App Status</span>
              <select
                value={statusDraft.status}
                onChange={(e) =>
                  setStatusDraft({
                    ...statusDraft,
                    status: e.target.value as ServiceHealthStatus,
                  })
                }
                data-testid="admin-service-status-select"
              >
                <option value="operational">Operational</option>
                <option value="degraded">Degraded Performance</option>
                <option value="maintenance">Scheduled Maintenance</option>
              </select>
            </label>
            <label className="field">
              <span>Current Web App Version</span>
              <input
                type="text"
                value={statusDraft.appVersion}
                onChange={(e) => setStatusDraft({ ...statusDraft, appVersion: e.target.value })}
                placeholder="e.g. 0.2.0"
                data-testid="admin-app-version-input"
              />
            </label>
            <label className="field" style={{ gridColumn: '1 / -1' }}>
              <span>Public Status Message</span>
              <input
                type="text"
                value={statusDraft.statusMessage}
                onChange={(e) => setStatusDraft({ ...statusDraft, statusMessage: e.target.value })}
                placeholder="e.g. All systems operational."
              />
            </label>
          </div>

          {/* Browser Extension Approval & Version Tracker */}
          <div>
            <h4 className="subsection-heading" style={{ marginTop: 4 }}>
              Browser Extensions (Chrome, Edge, Firefox)
            </h4>
            <div className="stack-sm">
              {(['chrome', 'edge', 'firefox'] as const).map((browser) => {
                const ext = statusDraft.extensions[browser];
                return (
                  <div key={browser} className="subcard">
                    <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 8 }}>
                      {ext.label}
                    </div>
                    <div className="form-grid">
                      <label className="field">
                        <span>Store Approval Status</span>
                        <select
                          value={ext.approvalStatus}
                          onChange={(e) =>
                            updateExtField(
                              browser,
                              'approvalStatus',
                              e.target.value as ExtensionApprovalStatus,
                            )
                          }
                          data-testid={`admin-ext-status-${browser}`}
                        >
                          <option value="approved">Approved</option>
                          <option value="pending_review">Pending Store Review</option>
                          <option value="in_development">In Development</option>
                          <option value="rejected">Rejected / Action Required</option>
                        </select>
                      </label>
                      <label className="field">
                        <span>Submitted Version</span>
                        <input
                          type="text"
                          value={ext.submittedVersion}
                          onChange={(e) =>
                            updateExtField(browser, 'submittedVersion', e.target.value)
                          }
                          placeholder="e.g. 0.1.1"
                          data-testid={`admin-ext-submitted-${browser}`}
                        />
                      </label>
                      <label className="field">
                        <span>Approved Version</span>
                        <input
                          type="text"
                          value={ext.approvedVersion}
                          onChange={(e) =>
                            updateExtField(browser, 'approvedVersion', e.target.value)
                          }
                          placeholder="Leave blank if not approved yet"
                        />
                      </label>
                      <label className="field">
                        <span>Store Listing URL (optional)</span>
                        <input
                          type="url"
                          value={ext.storeUrl}
                          onChange={(e) => updateExtField(browser, 'storeUrl', e.target.value)}
                          placeholder="https://..."
                        />
                      </label>
                      <label className="field" style={{ gridColumn: '1 / -1' }}>
                        <span>Status Note</span>
                        <input
                          type="text"
                          value={ext.notes}
                          onChange={(e) => updateExtField(browser, 'notes', e.target.value)}
                          placeholder="e.g. Submitted v0.1.1 for review"
                        />
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* User-facing Announcement Banner */}
          <div className="subcard stack-sm">
            <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <strong style={{ fontSize: 13.5 }}>User Announcement Banner</strong>
              <div className="row-wrap" style={{ gap: 10 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() =>
                    setStatusDraft({
                      ...statusDraft,
                      announcement: {
                        ...statusDraft.announcement,
                        enabled: true,
                        severity: 'success',
                        displayMode: 'once',
                        title: "Using host's default Ollama model",
                        message:
                          'For faster, higher-accuracy resume tailoring & competency checks, we recommend running your own Ollama model (e.g. qwen2.5:14b-instruct) and entering your Ollama API URL in Settings.',
                        ctaLabel: 'Connect My Ollama →',
                        ctaTab: 'settings',
                      },
                    })
                  }
                >
                  Use &ldquo;Connect My Ollama&rdquo; Template
                </button>
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={statusDraft.announcement.enabled}
                    onChange={(e) =>
                      setStatusDraft({
                        ...statusDraft,
                        announcement: {
                          ...statusDraft.announcement,
                          enabled: e.target.checked,
                        },
                      })
                    }
                  />
                  <span>Show banner to all users</span>
                </label>
              </div>
            </div>
            <div className="form-grid">
              <label className="field">
                <span>Severity / Theme</span>
                <select
                  value={statusDraft.announcement.severity}
                  onChange={(e) =>
                    setStatusDraft({
                      ...statusDraft,
                      announcement: {
                        ...statusDraft.announcement,
                        severity: e.target.value as 'info' | 'success' | 'warning',
                      },
                    })
                  }
                >
                  <option value="info">Info (Blue)</option>
                  <option value="success">Success / Tip (Mint)</option>
                  <option value="warning">Warning / Maintenance (Amber)</option>
                </select>
              </label>
              <label className="field">
                <span>Display Frequency</span>
                <select
                  value={statusDraft.announcement.displayMode ?? 'once'}
                  onChange={(e) =>
                    setStatusDraft({
                      ...statusDraft,
                      announcement: {
                        ...statusDraft.announcement,
                        displayMode: e.target.value as AnnouncementDisplayMode,
                      },
                    })
                  }
                  data-testid="admin-announcement-mode-select"
                >
                  <option value="once">One-time (stays hidden after user dismisses)</option>
                  <option value="always">Repeated (shows on every visit/login)</option>
                </select>
              </label>
              <label className="field">
                <span>Title</span>
                <input
                  type="text"
                  value={statusDraft.announcement.title}
                  onChange={(e) =>
                    setStatusDraft({
                      ...statusDraft,
                      announcement: {
                        ...statusDraft.announcement,
                        title: e.target.value,
                      },
                    })
                  }
                  placeholder="e.g. Chrome Extension v0.1.1 Approved!"
                />
              </label>
              <label className="field">
                <span>Optional Button Label</span>
                <input
                  type="text"
                  value={statusDraft.announcement.ctaLabel ?? ''}
                  onChange={(e) =>
                    setStatusDraft({
                      ...statusDraft,
                      announcement: {
                        ...statusDraft.announcement,
                        ctaLabel: e.target.value,
                      },
                    })
                  }
                  placeholder="e.g. Connect My Ollama →"
                />
              </label>
              <label className="field">
                <span>Button Destination</span>
                <select
                  value={statusDraft.announcement.ctaTab ?? ''}
                  onChange={(e) =>
                    setStatusDraft({
                      ...statusDraft,
                      announcement: {
                        ...statusDraft.announcement,
                        ctaTab: e.target.value as AnnouncementCtaTab,
                      },
                    })
                  }
                >
                  <option value="">No button</option>
                  <option value="settings">Settings</option>
                  <option value="profile">Profile</option>
                  <option value="resume">Resume Library</option>
                  <option value="jobs">Jobs Feed</option>
                  <option value="status">Public /status Page</option>
                </select>
              </label>
              <label className="field" style={{ gridColumn: '1 / -1' }}>
                <span>Message</span>
                <input
                  type="text"
                  value={statusDraft.announcement.message}
                  onChange={(e) =>
                    setStatusDraft({
                      ...statusDraft,
                      announcement: {
                        ...statusDraft.announcement,
                        message: e.target.value,
                      },
                    })
                  }
                  placeholder="Announcement details shown on the dashboard and /status page"
                />
              </label>
            </div>
          </div>
        </form>
      )}

      {/* TAB 3: REGISTERED USERS */}
      {stats && adminTab === 'users' && (
        <section className="card stack-sm">
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h3 style={{ margin: '0 0 2px', fontSize: 16, fontWeight: 800 }}>
                Registered Users ({stats.totalUsers})
              </h3>
              <p className="muted-sm" style={{ margin: 0 }}>
                Read-only usage overview per account (passwords and resume contents stay private).
              </p>
            </div>
            <input
              type="search"
              className="search-pill-input"
              style={{ maxWidth: 260 }}
              placeholder="Filter users by name or email..."
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
            />
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table className="tracker-table">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  <th>Cookie</th>
                  <th>Last Seen</th>
                  <th>Resumes (Base / Tailored)</th>
                  <th>Applications</th>
                  <th>Joined</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <div style={{ fontWeight: 700 }}>{u.displayName}</div>
                      <div className="muted-sm" style={{ fontSize: 12 }}>
                        {u.email}
                      </div>
                    </td>
                    <td>
                      <span
                        className={`pill ${u.role === 'owner' ? 'pill-mint-soft' : 'pill-neutral-soft'}`}
                      >
                        {u.role}
                      </span>
                    </td>
                    <td>
                      <span
                        className={`pill ${u.hasActiveSession ? 'pill-mint-soft' : 'pill-neutral-soft'}`}
                      >
                        {u.hasActiveSession ? 'Valid' : 'None'}
                      </span>
                    </td>
                    <td
                      title={u.lastSeenAt ? new Date(u.lastSeenAt).toLocaleString() : ''}
                    >
                      {u.isOnline ? (
                        <span className="pill pill-mint-soft">● Online</span>
                      ) : (
                        <span className="muted-sm">
                          {formatLastSeen(u.lastSeenAt, u.isOnline)}
                        </span>
                      )}
                    </td>
                    <td>
                      {u.baseResumesCount} / {u.tailoredResumesCount}
                    </td>
                    <td>{u.applicationsCount}</td>
                    <td className="muted-sm">{new Date(u.createdAt).toLocaleDateString()}</td>
                  </tr>
                ))}
                {filteredUsers.length === 0 && (
                  <tr>
                    <td colSpan={7} className="muted-sm" style={{ textAlign: 'center', padding: 18 }}>
                      No matching users found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 4: USER FEEDBACK */}
      {adminTab === 'feedback' && (
        <section className="card stack-sm" data-testid="admin-feedback-list">
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h3 style={{ margin: '0 0 2px', fontSize: 16, fontWeight: 800 }}>
                User Feedback ({feedbackList.length})
              </h3>
              <p className="muted-sm" style={{ margin: 0 }}>
                Triage incoming bug reports and feature requests: <strong>Request</strong> →{' '}
                <strong>To Do</strong> → <strong>Resolved</strong>.
              </p>
            </div>
            <div className="row-wrap" style={{ gap: 6 }}>
              {(
                [
                  { id: 'all', label: `All (${feedbackList.length})` },
                  {
                    id: 'request',
                    label: `Request (${feedbackList.filter((f) => f.status === 'request').length})`,
                  },
                  {
                    id: 'todo',
                    label: `To Do (${feedbackList.filter((f) => f.status === 'todo').length})`,
                  },
                  {
                    id: 'resolved',
                    label: `Resolved (${feedbackList.filter((f) => f.status === 'resolved').length})`,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  className={`btn btn-sm ${feedbackFilter === tab.id ? 'btn-mint' : 'btn-secondary'}`}
                  onClick={() => setFeedbackFilter(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {feedbackList.filter((f) => feedbackFilter === 'all' || f.status === feedbackFilter)
            .length === 0 ? (
            <div className="muted-sm" style={{ padding: '16px 0' }}>
              No feedback items match this filter.
            </div>
          ) : (
            <div className="stack-sm">
              {feedbackList
                .filter((f) => feedbackFilter === 'all' || f.status === feedbackFilter)
                .map((fb) => {
                  const statusStyle =
                    fb.status === 'resolved'
                      ? { bg: 'var(--mint-soft)', color: '#065f46', label: 'Resolved' }
                      : fb.status === 'todo'
                        ? { bg: '#e0f2fe', color: '#0369a1', label: 'To Do' }
                        : { bg: '#fef3c7', color: '#92400e', label: 'Request' };
                  return (
                    <div key={fb.id} className="subcard">
                      <div
                        className="row-between"
                        style={{ marginBottom: 8, flexWrap: 'wrap', gap: 8 }}
                      >
                        <div className="row-wrap" style={{ gap: 8 }}>
                          <span
                            className="pill"
                            style={{
                              background: statusStyle.bg,
                              color: statusStyle.color,
                              fontWeight: 700,
                            }}
                          >
                            {statusStyle.label}
                          </span>
                          <span
                            className={`pill ${
                              fb.category === 'bug'
                                ? 'pill-warn-soft'
                                : fb.category === 'feature'
                                  ? 'pill-mint-soft'
                                  : 'pill-neutral-soft'
                            }`}
                          >
                            {fb.category.toUpperCase()}
                          </span>
                          <strong style={{ fontSize: 13 }}>{fb.userName || 'User'}</strong>
                          {fb.userEmail && (
                            <span className="muted-sm" style={{ fontSize: 12 }}>
                              ({fb.userEmail})
                            </span>
                          )}
                        </div>
                        <div className="row-wrap" style={{ gap: 8, alignItems: 'center' }}>
                          <span className="muted-sm" style={{ fontSize: 11.5 }}>
                            {new Date(fb.createdAt).toLocaleString()} · {fb.page}
                          </span>
                          <select
                            aria-label={`Label status for ${fb.title || fb.id}`}
                            value={fb.status}
                            disabled={updatingFeedbackId === fb.id}
                            onChange={(e) =>
                              void handleUpdateFeedbackStatus(
                                fb.id,
                                e.target.value as FeedbackStatus,
                              )
                            }
                            data-testid={`admin-feedback-status-${fb.id}`}
                            style={{
                              padding: '4px 8px',
                              borderRadius: 8,
                              border: '1px solid #cbd5e1',
                              fontSize: 12,
                              fontWeight: 600,
                              background: '#ffffff',
                            }}
                          >
                            <option value="request">Request</option>
                            <option value="todo">To Do</option>
                            <option value="resolved">Resolved</option>
                          </select>
                        </div>
                      </div>
                      {fb.title && (
                        <div
                          style={{
                            fontWeight: 800,
                            fontSize: 14.5,
                            color: '#0f172a',
                            marginBottom: 4,
                          }}
                        >
                          {fb.title}
                        </div>
                      )}
                      <p
                        style={{
                          margin: 0,
                          fontSize: 13.5,
                          color: '#334155',
                          whiteSpace: 'pre-wrap',
                          lineHeight: 1.5,
                        }}
                      >
                        {fb.message}
                      </p>
                      {fb.imageDataUrl && (
                        <div style={{ marginTop: 10 }}>
                          <a
                            href={fb.imageDataUrl}
                            target="_blank"
                            rel="noreferrer"
                            title="Open attached screenshot full-size"
                          >
                            <img
                              src={fb.imageDataUrl}
                              alt={`Attachment for ${fb.title || 'feedback'}`}
                              style={{
                                maxWidth: 260,
                                maxHeight: 180,
                                borderRadius: 10,
                                border: '1px solid var(--border)',
                                objectFit: 'contain',
                                background: '#ffffff',
                              }}
                            />
                          </a>
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
