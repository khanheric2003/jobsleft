import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { ApplicationRecord, AuthUser, JobPosting } from '../shared/types.js';
import {
  apiClient,
  type ApplicationWithJob,
  type ConfigResponse,
  type HealthResponse,
} from './api/client.js';
import { AgentAutoPilotView, type AgentQueueEntry } from './components/AgentAutoPilotView.js';
import { ApplicationsTrackerView } from './components/ApplicationsTrackerView.js';
import { AuthView } from './components/AuthView.js';
import {
  BarChartIcon,
  BriefcaseIcon,
  FileTextIcon,
  SettingsIcon,
  SparkleIcon,
  UserIcon,
} from './components/Icons.js';
import type { JobDetailSectionTab } from './components/JobDetailView.js';
import { JobsView } from './components/JobsView.js';
import { PrivacyPolicyView } from './components/PrivacyPolicyView.js';
import { ProfileSettingsView } from './components/ProfileSettingsView.js';
import { ResumeLibraryView } from './components/ResumeLibraryView.js';

type TabId = 'jobs' | 'resume' | 'agent' | 'tracker' | 'profile' | 'settings';

function parseJobRouteFromLocation(): {
  jobId: string | null;
  section: JobDetailSectionTab;
} {
  const match = window.location.pathname.match(/^\/jobs\/info\/([^/]+)\/?$/);
  const params = new URLSearchParams(window.location.search);
  const rawSec = params.get('section');
  const section: JobDetailSectionTab =
    rawSec === 'company' || rawSec === 'resume' || rawSec === 'cover-letter'
      ? rawSec
      : 'overview';
  if (match?.[1]) {
    return { jobId: decodeURIComponent(match[1]), section };
  }
  return { jobId: null, section: 'overview' };
}

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabId>('jobs');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [config, setConfig] = useState<ConfigResponse | null>(null);
  const [jobs, setJobs] = useState<JobPosting[]>([]);
  const [applications, setApplications] = useState<ApplicationWithJob[]>([]);
  const [agentQueue, setAgentQueue] = useState<AgentQueueEntry[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [detailJobId, setDetailJobId] = useState<string | null>(
    () => parseJobRouteFromLocation().jobId,
  );
  const [detailSection, setDetailSection] = useState<JobDetailSectionTab>(
    () => parseJobRouteFromLocation().section,
  );
  const [isPrivacyRoute, setIsPrivacyRoute] = useState<boolean>(
    () => window.location.pathname.replace(/\/+$/, '') === '/privacy',
  );
  const [bootError, setBootError] = useState<string | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [hasUsers, setHasUsers] = useState(false);
  const [requireAuth, setRequireAuth] = useState(false);
  const [showAuthScreen, setShowAuthScreen] = useState(false);
  const [ollamaTipDismissed, setOllamaTipDismissed] = useState(false);

  const refreshHealthAndConfig = useCallback(async () => {
    try {
      const [h, c] = await Promise.all([apiClient.getHealth(), apiClient.getConfig()]);
      setHealth(h);
      setConfig(c);
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'Unable to reach companion backend');
    }
  }, []);

  const refreshJobs = useCallback(async (updatedJobs?: JobPosting[]) => {
    if (updatedJobs) {
      setJobs(updatedJobs);
      if (updatedJobs.length > 0) {
        setSelectedJobId((prev) =>
          prev && updatedJobs.some((j) => j.id === prev) ? prev : updatedJobs[0].id,
        );
      }
      return;
    }
    const res = await apiClient.listJobs();
    setJobs(res.jobs);
    if (res.jobs.length > 0) {
      setSelectedJobId((prev) =>
        prev && res.jobs.some((j) => j.id === prev) ? prev : res.jobs[0].id,
      );
    }
  }, []);

  const refreshApplications = useCallback(async () => {
    const res = await apiClient.listApplications();
    setApplications(res.applications);
  }, []);

  const refreshAgentQueue = useCallback(async () => {
    try {
      const res = await apiClient.listAgentQueue();
      setAgentQueue(res.queue);
    } catch {
      // Ignore if backend restarting
    }
  }, []);

  const loadAll = useCallback(async () => {
    setBootError(null);
    try {
      await Promise.all([
        refreshHealthAndConfig(),
        refreshJobs(),
        refreshApplications(),
        refreshAgentQueue(),
      ]);
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'Failed to load dashboard data');
    }
  }, [refreshHealthAndConfig, refreshJobs, refreshApplications, refreshAgentQueue]);

  useEffect(() => {
    // Support deep links from Chrome extension or /jobs/info/:jobId
    const route = parseJobRouteFromLocation();
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab') as TabId | null;
    const jobParam = params.get('jobId');

    if (route.jobId) {
      setActiveTab('jobs');
      setDetailJobId(route.jobId);
      setDetailSection(route.section);
      setSelectedJobId(route.jobId);
    } else {
      if (tabParam && ['jobs', 'resume', 'agent', 'tracker', 'profile', 'settings'].includes(tabParam)) {
        setActiveTab(tabParam);
      }
      if (jobParam) {
        setSelectedJobId(jobParam);
      }
    }

    const onPopState = () => {
      setIsPrivacyRoute(window.location.pathname.replace(/\/+$/, '') === '/privacy');
      const next = parseJobRouteFromLocation();
      setDetailJobId(next.jobId);
      setDetailSection(next.section);
      if (next.jobId) {
        setActiveTab('jobs');
        setSelectedJobId(next.jobId);
      }
    };
    window.addEventListener('popstate', onPopState);
    void apiClient
      .getAuthMe()
      .then((me) => {
        setAuthUser(me.user);
        setHasUsers(me.hasUsers);
        const mustAuth = Boolean(me.requireAuth ?? me.hasUsers);
        setRequireAuth(mustAuth);
        setAuthChecked(true);
        if (!mustAuth || me.authenticated) {
          void loadAll();
        }
      })
      .catch(() => {
        setAuthChecked(true);
        void loadAll();
      });
    return () => window.removeEventListener('popstate', onPopState);
  }, [loadAll]);

  useEffect(() => {
    if (!authChecked || ((requireAuth || hasUsers) && !authUser) || showAuthScreen) return;
    const timer = window.setInterval(() => {
      void refreshHealthAndConfig();
      void refreshApplications();
    }, 10000);
    return () => window.clearInterval(timer);
  }, [authChecked, hasUsers, authUser, showAuthScreen, refreshHealthAndConfig, refreshApplications]);

  async function handleAuthenticated(user: AuthUser) {
    setAuthUser(user);
    setHasUsers(true);
    setShowAuthScreen(false);
    setDetailJobId(null);
    setSelectedJobId(null);
    setJobs([]);
    setApplications([]);
    setAgentQueue([]);
    await loadAll();
  }

  async function handleLogout() {
    try {
      await apiClient.logout();
    } catch {
      // Ignore network errors on logout
    }
    setAuthUser(null);
    setJobs([]);
    setApplications([]);
    setAgentQueue([]);
    setDetailJobId(null);
    setSelectedJobId(null);
    setShowAuthScreen(false);
  }

  const applicationsByJobId = useMemo(() => {
    const map: Record<string, ApplicationRecord> = {};
    for (const app of applications) {
      map[app.jobId] = app;
    }
    return map;
  }, [applications]);

  const agentQueueIds = useMemo(
    () => new Set(agentQueue.map((item) => item.jobId)),
    [agentQueue],
  );

  async function handleToggleAgentQueue(jobId: string) {
    if (agentQueueIds.has(jobId)) {
      await apiClient.removeFromAgentQueue(jobId);
    } else {
      await apiClient.addToAgentQueue(jobId);
    }
    await refreshAgentQueue();
  }

  function navigateToJobDetail(jobId: string | null, section: JobDetailSectionTab = 'overview') {
    setDetailJobId(jobId);
    setDetailSection(section);
    if (jobId) {
      setSelectedJobId(jobId);
      setActiveTab('jobs');
      const qs = section !== 'overview' ? `?section=${section}` : '';
      window.history.pushState({}, '', `/jobs/info/${encodeURIComponent(jobId)}${qs}`);
    } else {
      window.history.pushState({}, '', '/');
    }
  }

  function handleTailorJob(jobId: string) {
    // Stay inside Jobs section at /jobs/info/:jobId?section=resume
    navigateToJobDetail(jobId, 'resume');
  }

  const ollamaReachable = health?.ollama?.reachable ?? config?.ollamaStatus?.reachable ?? false;
  const sync = health?.extensionSync;

  if (isPrivacyRoute) {
    return (
      <PrivacyPolicyView
        onBack={() => {
          window.history.pushState({}, '', '/');
          setIsPrivacyRoute(false);
        }}
      />
    );
  }

  if (!authChecked) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <span className="muted-sm">Loading JobsLeft...</span>
      </div>
    );
  }

  if (((requireAuth || hasUsers) && !authUser) || showAuthScreen) {
    return (
      <AuthView
        hasUsers={hasUsers}
        onAuthenticated={handleAuthenticated}
        onCancel={!requireAuth && !hasUsers && showAuthScreen ? () => setShowAuthScreen(false) : undefined}
      />
    );
  }

  return (
    <div className="jr-layout">
      {/* Left Sidebar (matching ui-sample/homescreen.png) */}
      <aside className="jr-sidebar">
        <div className="jr-brand" onClick={() => navigateToJobDetail(null)}>
          <span className="jr-brand-icon" aria-hidden="true" style={{ background: 'transparent', padding: 0, overflow: 'hidden' }}>
            <img
              src="/jobsleft-logo.png"
              alt="JobsLeft"
              width={32}
              height={32}
              style={{ display: 'block', width: '100%', height: '100%', objectFit: 'cover', borderRadius: 8 }}
            />
          </span>
          <span className="jr-brand-name">JobsLeft</span>
        </div>

        <nav className="jr-sidebar-nav" aria-label="Primary Dashboard Navigation">
          <button
            type="button"
            className={`jr-nav-item ${activeTab === 'jobs' ? 'active' : ''}`}
            data-testid="tab-jobs"
            onClick={() => setActiveTab('jobs')}
          >
            <BriefcaseIcon className="jr-nav-icon" />
            <span>Jobs</span>
            <span className="jr-nav-badge">{jobs.length}</span>
          </button>

          <button
            type="button"
            className={`jr-nav-item ${activeTab === 'resume' ? 'active' : ''}`}
            data-testid="tab-resume"
            onClick={() => setActiveTab('resume')}
          >
            <FileTextIcon className="jr-nav-icon" />
            <span>Resume</span>
          </button>

          <button
            type="button"
            className={`jr-nav-item ${activeTab === 'agent' ? 'active' : ''}`}
            data-testid="tab-agent"
            onClick={() => setActiveTab('agent')}
          >
            <SparkleIcon className="jr-nav-icon" />
            <span>Agent</span>
            {agentQueue.length > 0 && <span className="jr-nav-badge">{agentQueue.length}</span>}
          </button>

          <button
            type="button"
            className={`jr-nav-item ${activeTab === 'tracker' ? 'active' : ''}`}
            data-testid="tab-tracker"
            onClick={() => setActiveTab('tracker')}
          >
            <BarChartIcon className="jr-nav-icon" />
            <span>Applications</span>
            <span className="jr-nav-badge">{applications.length}</span>
          </button>

          <button
            type="button"
            className={`jr-nav-item ${activeTab === 'profile' ? 'active' : ''}`}
            data-testid="tab-profile"
            onClick={() => setActiveTab('profile')}
          >
            <UserIcon className="jr-nav-icon" />
            <span>Profile</span>
          </button>

          <button
            type="button"
            className={`jr-nav-item ${activeTab === 'settings' ? 'active' : ''}`}
            data-testid="tab-settings"
            onClick={() => setActiveTab('settings')}
          >
            <SettingsIcon className="jr-nav-icon" />
            <span>Settings</span>
          </button>
        </nav>

        <div className="jr-sidebar-footer">
          <div className="jr-status-stack">
            <div
              className={`status-pill-header ${health?.ok ? 'pill-ok' : 'pill-err'}`}
              data-testid="companion-health-badge"
            >
              <span className="status-dot" />
              <span>Companion: {health?.ok ? 'Online' : 'Offline'}</span>
            </div>

            <div
              className={`status-pill-header ${ollamaReachable ? 'pill-ok' : 'pill-warn'}`}
              data-testid="ollama-status-badge"
              title={health?.ollama?.error || config?.ollamaStatus?.error || ''}
            >
              <span className="status-dot" />
              <span>
                {health?.ollama?.providerLabel || 'Ollama'} ({health?.ollama?.model || config?.ollamaModel || 'llama3.2'}):{' '}
                {ollamaReachable ? (health?.ollama?.provider === 'commercial' ? 'Ready' : 'Connected') : 'Offline'}
              </span>
            </div>

            <div
              className="status-pill-header pill-neutral"
              data-testid="extension-sync-badge"
            >
              <span>
                Extension:{' '}
                {sync?.lastSeenAt
                  ? `${sync.lastEvent || 'Synced'}`
                  : 'Ready'}
              </span>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ width: '100%', marginTop: 8 }}
            onClick={() => void loadAll()}
          >
            ↻ Refresh Data
          </button>

          {authUser ? (
            <div
              data-testid="sidebar-user-card"
              style={{
                marginTop: 10,
                padding: '8px 10px',
                borderRadius: 10,
                background: '#f8fafc',
                border: '1px solid #e5e7eb',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <div
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: '50%',
                    background: 'var(--mint)',
                    color: 'var(--mint-dark)',
                    fontWeight: 800,
                    fontSize: 12,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  {(authUser.displayName || authUser.email).slice(0, 1).toUpperCase()}
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: '#111827',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {authUser.displayName}
                  </div>
                  <div
                    style={{
                      fontSize: 10.5,
                      color: '#6b7280',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {authUser.email}
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ width: '100%', justifyContent: 'center', fontSize: 12 }}
                onClick={() => void handleLogout()}
                data-testid="logout-btn"
              >
                Log Out
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-mint btn-sm"
              style={{ width: '100%', justifyContent: 'center', marginTop: 8 }}
              onClick={() => setShowAuthScreen(true)}
              data-testid="open-auth-btn"
            >
              Sign In / Create Account
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="jr-main">
        {bootError && (
          <div className="alert alert-error" role="alert">
            {bootError}
          </div>
        )}

        {config?.usingHostDefaultModel && !ollamaTipDismissed && activeTab !== 'settings' && (
          <div
            data-testid="host-model-tip-banner"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
              background: '#ecfdf5',
              border: '1px solid #a7f3d0',
              color: '#065f46',
              borderRadius: 12,
              padding: '10px 14px',
              marginBottom: 14,
              fontSize: 12.5,
            }}
          >
            <div>
              <strong>Using host&apos;s default model ({config.ollamaModel}):</strong> For faster,
              higher-accuracy resume tailoring &amp; competency checks, we recommend running your own{' '}
              <strong>Ollama</strong> model (e.g. <code>qwen2.5:14b-instruct</code>) and entering
              your Ollama API URL in Settings.
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                type="button"
                className="btn btn-mint btn-sm"
                onClick={() => setActiveTab('settings')}
              >
                Connect My Ollama →
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setOllamaTipDismissed(true)}
                aria-label="Dismiss tip"
              >
                ✕
              </button>
            </div>
          </div>
        )}

        {activeTab === 'jobs' && (
          <JobsView
            jobs={jobs}
            applicationsByJobId={applicationsByJobId}
            agentQueueIds={agentQueueIds}
            onToggleAgentQueue={handleToggleAgentQueue}
            detailJobId={detailJobId}
            detailSection={detailSection}
            onNavigateJobDetail={navigateToJobDetail}
            onJobsUpdated={refreshJobs}
            onApplicationUpdated={refreshApplications}
            onTailorJob={handleTailorJob}
          />
        )}

        {activeTab === 'agent' && (
          <AgentAutoPilotView
            jobs={jobs}
            queue={agentQueue}
            onRefreshQueue={refreshAgentQueue}
            onRefreshApplications={refreshApplications}
            onOpenJobDetail={(jobId) => navigateToJobDetail(jobId, 'overview')}
          />
        )}

        {activeTab === 'resume' && (
          <ResumeLibraryView
            onLibraryChanged={async () => {
              await refreshJobs();
              await refreshApplications();
            }}
          />
        )}

        {activeTab === 'tracker' && (
          <ApplicationsTrackerView
            applications={applications}
            onApplicationsUpdated={refreshApplications}
            onTailorJob={handleTailorJob}
            onOpenJobDetail={(jobId) => navigateToJobDetail(jobId, 'overview')}
          />
        )}

        {activeTab === 'profile' && (
          <ProfileSettingsView
            mode="profile"
            config={config}
            extensionSync={health?.extensionSync ?? null}
            onConfigUpdated={refreshHealthAndConfig}
            onMasterResumeUpdated={async () => {
              await refreshJobs();
              await refreshApplications();
            }}
          />
        )}

        {activeTab === 'settings' && (
          <ProfileSettingsView
            mode="settings"
            config={config}
            extensionSync={health?.extensionSync ?? null}
            onConfigUpdated={refreshHealthAndConfig}
            onMasterResumeUpdated={async () => {
              await refreshJobs();
              await refreshApplications();
            }}
          />
        )}
      </main>
    </div>
  );
};

export default App;
