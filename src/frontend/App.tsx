import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  ApplicationRecord,
  AuthUser,
  JobPosting,
  PublicStatusResponse,
  UserProfile,
} from '../shared/types.js';
import {
  apiClient,
  type ApplicationWithJob,
  type ConfigResponse,
  type HealthResponse,
} from './api/client.js';
import { AdminView } from './components/AdminView.js';
import { AgentAutoPilotView, type AgentQueueEntry } from './components/AgentAutoPilotView.js';
import { AppInfoFooter } from './components/AppInfoFooter.js';
import { AppWalkthrough, type WalkthroughTabId } from './components/AppWalkthrough.js';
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
import { OnboardingWizard } from './components/OnboardingWizard.js';
import { OurServerView } from './components/OurServerView.js';
import { PrivacyPolicyView } from './components/PrivacyPolicyView.js';
import { ProfileSettingsView } from './components/ProfileSettingsView.js';
import {
  ResumeLibraryView,
  type BackgroundResumeUploadPayload,
  type PendingResumeUpload,
} from './components/ResumeLibraryView.js';
import { StatusPageView } from './components/StatusPageView.js';

type TabId = 'jobs' | 'resume' | 'agent' | 'tracker' | 'profile' | 'settings' | 'admin';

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
  const [isStatusRoute, setIsStatusRoute] = useState<boolean>(
    () => window.location.pathname.replace(/\/+$/, '') === '/status',
  );
  const [isServerRoute, setIsServerRoute] = useState<boolean>(
    () => window.location.pathname.replace(/\/+$/, '') === '/server',
  );
  const [publicStatus, setPublicStatus] = useState<PublicStatusResponse | null>(null);
  const [announcementDismissed, setAnnouncementDismissed] = useState(false);
  const [dismissedAnnouncementId, setDismissedAnnouncementId] = useState<string>(() => {
    try {
      return window.localStorage.getItem('jobsleft_dismissed_announcement_id') || '';
    } catch {
      return '';
    }
  });
  const [bootError, setBootError] = useState<string | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [walkthroughReplayOpen, setWalkthroughReplayOpen] = useState(false);
  const [resumeLibraryRevision, setResumeLibraryRevision] = useState(0);
  const [pendingResumeUploads, setPendingResumeUploads] = useState<PendingResumeUpload[]>([]);
  const [resumeUploadState, setResumeUploadState] = useState<{
    status: 'parsing' | 'analyzing' | 'done' | 'error';
    filename: string;
    message: string;
  } | null>(null);
  const [hasUsers, setHasUsers] = useState(false);
  const [requireAuth, setRequireAuth] = useState(false);
  const [showAuthScreen, setShowAuthScreen] = useState(false);

  const refreshPublicStatus = useCallback(async () => {
    try {
      const s = await apiClient.getPublicStatus();
      setPublicStatus(s);
    } catch {
      // Non-fatal
    }
  }, []);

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

  const refreshProfile = useCallback(async () => {
    try {
      const res = await apiClient.getProfile();
      setUserProfile(res.profile);
    } catch {
      // Ignore if unauthenticated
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
        refreshProfile(),
      ]);
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'Failed to load dashboard data');
    }
  }, [refreshHealthAndConfig, refreshJobs, refreshApplications, refreshAgentQueue, refreshProfile]);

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
      const cleanPath = window.location.pathname.replace(/\/+$/, '');
      setIsPrivacyRoute(cleanPath === '/privacy');
      setIsStatusRoute(cleanPath === '/status');
      setIsServerRoute(cleanPath === '/server');
      const next = parseJobRouteFromLocation();
      setDetailJobId(next.jobId);
      setDetailSection(next.section);
      if (next.jobId) {
        setActiveTab('jobs');
        setSelectedJobId(next.jobId);
      }
    };
    window.addEventListener('popstate', onPopState);
    void refreshPublicStatus();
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

  if (isStatusRoute) {
    return (
      <StatusPageView
        onBack={() => {
          window.history.pushState({}, '', '/');
          setIsStatusRoute(false);
        }}
      />
    );
  }

  if (isServerRoute) {
    return (
      <OurServerView
        onBack={() => {
          window.history.pushState({}, '', '/');
          setIsServerRoute(false);
        }}
        onOpenStatus={() => {
          window.history.pushState({}, '', '/status');
          setIsServerRoute(false);
          setIsStatusRoute(true);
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

  const shouldShowOnboarding = Boolean(
    authUser &&
      userProfile &&
      userProfile.onboardingCompleted !== true &&
      (!userProfile.targetRoles || userProfile.targetRoles.length === 0) &&
      (!userProfile.workExperience || userProfile.workExperience.length === 0),
  );

  const shouldShowWalkthrough = Boolean(
    !shouldShowOnboarding &&
      (walkthroughReplayOpen ||
        (authUser &&
          userProfile &&
          userProfile.onboardingCompleted === true &&
          userProfile.walkthroughCompleted === false)),
  );

  async function handleFinishWalkthrough() {
    setWalkthroughReplayOpen(false);
    if (userProfile && userProfile.walkthroughCompleted !== true) {
      setUserProfile({ ...userProfile, walkthroughCompleted: true });
      try {
        const res = await apiClient.updateProfile({ walkthroughCompleted: true });
        setUserProfile(res.profile);
      } catch {
        // Keep dismissed locally even if network hiccups
      }
    }
  }

  function startBackgroundResumeUpload(
    payload: BackgroundResumeUploadPayload & { file?: File },
  ) {
    const id = `upload_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const startedAt = new Date().toISOString();
    const displayName =
      payload.name?.trim() ||
      payload.sourceFilename?.replace(/\.[^.]+$/, '') ||
      payload.file?.name.replace(/\.[^.]+$/, '') ||
      payload.projectFilePath?.split('/').pop()?.replace(/\.[^.]+$/, '') ||
      'Uploaded Resume';

    setPendingResumeUploads((prev) => [
      {
        id,
        name: displayName,
        targetJobTitles: payload.targetJobTitles || '',
        createdAt: startedAt,
        isPrimary: payload.setPrimary,
        stage: 'parsing',
      },
      ...prev,
    ]);
    setResumeUploadState({
      status: 'parsing',
      filename: displayName,
      message: `Parsing "${displayName}" in the background… You can keep browsing while we structure your resume.`,
    });

    const analyzeTimer = window.setTimeout(() => {
      setPendingResumeUploads((prev) =>
        prev.map((item) => (item.id === id ? { ...item, stage: 'analyzing' } : item)),
      );
      setResumeUploadState((prev) =>
        prev && prev.filename === displayName && prev.status === 'parsing'
          ? {
              status: 'analyzing',
              filename: displayName,
              message: `Analyzing "${displayName}" — extracting skills, experience & updating job fit…`,
            }
          : prev,
      );
    }, 1200);

    void (async () => {
      try {
        let rawText = payload.rawText;
        let fileBase64 = payload.fileBase64;
        const sourceFilename = payload.sourceFilename || payload.file?.name;

        if (payload.file && !rawText && !fileBase64) {
          const isPlainText = /\.(txt|md)$/i.test(payload.file.name);
          if (isPlainText) {
            rawText = await payload.file.text();
          } else {
            fileBase64 = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () =>
                resolve(typeof reader.result === 'string' ? reader.result : '');
              reader.onerror = () => reject(new Error('Failed to read selected file'));
              reader.readAsDataURL(payload.file as File);
            });
          }
        }

        const res = await apiClient.addBaseResume({
          name: displayName,
          targetJobTitles: payload.targetJobTitles || undefined,
          rawText,
          fileBase64,
          sourceFilename,
          projectFilePath: payload.projectFilePath || undefined,
          setPrimary: payload.setPrimary,
        });

        const refreshed = await apiClient.getProfile();
        setUserProfile(refreshed.profile);
        setResumeLibraryRevision((n) => n + 1);
        await Promise.all([refreshJobs(), refreshApplications()]);
        setResumeUploadState({
          status: 'done',
          filename: res.resume.name,
          message: `"${res.resume.name}" is Ready in your Resume Library & Profile!`,
        });
      } catch (err) {
        setResumeUploadState({
          status: 'error',
          filename: displayName,
          message:
            err instanceof Error
              ? `Failed to parse "${displayName}": ${err.message}`
              : `Failed to parse "${displayName}". You can retry from the Resume tab.`,
        });
      } finally {
        window.clearTimeout(analyzeTimer);
        setPendingResumeUploads((prev) => prev.filter((item) => item.id !== id));
      }
    })();
  }

  function handleBackgroundResumeUpload(file: File, targetRoles: string[]) {
    startBackgroundResumeUpload({
      file,
      name: file.name.replace(/\.[^.]+$/, ''),
      targetJobTitles: targetRoles.join(', ') || undefined,
      sourceFilename: file.name,
      setPrimary: true,
    });
  }

  return (
    <div className="jr-layout">
      {shouldShowOnboarding && userProfile && (
        <OnboardingWizard
          profile={userProfile}
          onBackgroundResumeUpload={handleBackgroundResumeUpload}
          onComplete={async (updatedProfile) => {
            setUserProfile(updatedProfile);
            await Promise.all([refreshJobs(), refreshApplications()]);
          }}
        />
      )}
      {shouldShowWalkthrough && (
        <AppWalkthrough
          onNavigateTab={(tab: WalkthroughTabId) => {
            setDetailJobId(null);
            setActiveTab(tab);
          }}
          onFinish={handleFinishWalkthrough}
        />
      )}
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

          {authUser?.role === 'owner' && (
            <button
              type="button"
              className={`jr-nav-item ${activeTab === 'admin' ? 'active' : ''}`}
              data-testid="tab-admin"
              onClick={() => setActiveTab('admin')}
            >
              <svg
                className="jr-nav-icon"
                width={16}
                height={16}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.75}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              </svg>
              <span>Admin</span>
            </button>
          )}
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

          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ flex: 1, justifyContent: 'center' }}
              onClick={() => void loadAll()}
            >
              ↻ Refresh
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ flex: 1, justifyContent: 'center' }}
              onClick={() => setWalkthroughReplayOpen(true)}
              data-testid="replay-walkthrough-btn"
              title="Walk through JobsLeft features"
            >
              ? App Guide
            </button>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ width: '100%', justifyContent: 'center', marginTop: 6, fontSize: 11.5 }}
            onClick={() => {
              window.history.pushState({}, '', '/status');
              setIsStatusRoute(true);
            }}
            data-testid="open-status-page-btn"
          >
            ● Status &amp; Releases {publicStatus?.appVersion ? `(v${publicStatus.appVersion})` : ''}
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

        {publicStatus?.announcement?.enabled &&
          !announcementDismissed &&
          !(
            publicStatus.announcement.displayMode === 'once' &&
            dismissedAnnouncementId &&
            dismissedAnnouncementId === publicStatus.announcement.id
          ) &&
          (publicStatus.announcement.title || publicStatus.announcement.message) && (
            <div
              role="status"
              data-testid="system-announcement-banner"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
                background:
                  publicStatus.announcement.severity === 'warning'
                    ? '#fef3c7'
                    : publicStatus.announcement.severity === 'success'
                      ? 'var(--mint-soft)'
                      : '#e0f2fe',
                border:
                  publicStatus.announcement.severity === 'warning'
                    ? '1px solid #fde68a'
                    : publicStatus.announcement.severity === 'success'
                      ? '1px solid rgba(0, 204, 136, 0.35)'
                      : '1px solid #bae6fd',
                color:
                  publicStatus.announcement.severity === 'warning'
                    ? '#92400e'
                    : publicStatus.announcement.severity === 'success'
                      ? 'var(--mint-dark)'
                      : '#075985',
                borderRadius: 12,
                padding: '10px 14px',
                marginBottom: 12,
                fontSize: 13,
              }}
            >
              <div style={{ flex: 1, minWidth: 220 }}>
                {publicStatus.announcement.title && (
                  <strong style={{ marginRight: 6 }}>{publicStatus.announcement.title}:</strong>
                )}
                <span>{publicStatus.announcement.message}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {publicStatus.announcement.ctaLabel && publicStatus.announcement.ctaTab && (
                  <button
                    type="button"
                    className="btn btn-mint btn-sm"
                    onClick={() => {
                      const target = publicStatus.announcement.ctaTab;
                      if (target === 'status') {
                        window.history.pushState({}, '', '/status');
                        setIsStatusRoute(true);
                      } else if (target) {
                        setActiveTab(target);
                      }
                    }}
                  >
                    {publicStatus.announcement.ctaLabel}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setAnnouncementDismissed(true);
                    if (publicStatus.announcement.displayMode === 'once') {
                      setDismissedAnnouncementId(publicStatus.announcement.id);
                      try {
                        window.localStorage.setItem(
                          'jobsleft_dismissed_announcement_id',
                          publicStatus.announcement.id,
                        );
                      } catch {
                        // Ignore storage errors
                      }
                    }
                  }}
                  aria-label="Dismiss announcement"
                >
                  ×
                </button>
              </div>
            </div>
          )}

        {resumeUploadState && (
          <div
            role="status"
            data-testid="background-resume-upload-banner"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
              background:
                resumeUploadState.status === 'error'
                  ? '#fef2f2'
                  : resumeUploadState.status === 'done'
                    ? '#ecfdf5'
                    : '#f0f9ff',
              border:
                resumeUploadState.status === 'error'
                  ? '1px solid #fecaca'
                  : resumeUploadState.status === 'done'
                    ? '1px solid #a7f3d0'
                    : '1px solid #bae6fd',
              color:
                resumeUploadState.status === 'error'
                  ? '#991b1b'
                  : resumeUploadState.status === 'done'
                    ? '#065f46'
                    : '#0c4a6e',
              borderRadius: 12,
              padding: '10px 14px',
              marginBottom: 12,
              fontSize: 13,
            }}
          >
            <span>
              <strong>
                {resumeUploadState.status === 'parsing'
                  ? 'Parsing Resume:'
                  : resumeUploadState.status === 'analyzing'
                    ? 'Analyzing Resume:'
                    : resumeUploadState.status === 'done'
                      ? 'Resume Ready:'
                      : 'Resume Scan Failed:'}
              </strong>{' '}
              {resumeUploadState.message}
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {resumeUploadState.status === 'done' && (
                <button
                  type="button"
                  className="btn btn-mint btn-sm"
                  onClick={() => {
                    setActiveTab('profile');
                    setResumeUploadState(null);
                  }}
                >
                  View Profile →
                </button>
              )}
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setResumeUploadState(null)}
                aria-label="Dismiss resume upload notification"
              >
                ×
              </button>
            </div>
          </div>
        )}

        {activeTab === 'jobs' && (
          <JobsView
            jobs={jobs}
            defaultQuery={userProfile?.targetRoles?.[0] || ''}
            appVersion={publicStatus?.appVersion || '0.2.1'}
            onOpenPrivacy={() => {
              window.history.pushState({}, '', '/privacy');
              setIsPrivacyRoute(true);
            }}
            onOpenStatus={() => {
              window.history.pushState({}, '', '/status');
              setIsStatusRoute(true);
            }}
            onReplayWalkthrough={() => setWalkthroughReplayOpen(true)}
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
            refreshTrigger={resumeLibraryRevision}
            pendingUploads={pendingResumeUploads}
            onStartBackgroundUpload={startBackgroundResumeUpload}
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

        {activeTab === 'admin' && authUser?.role === 'owner' && (
          <AdminView
            onStatusUpdated={refreshPublicStatus}
            onOpenPublicStatus={() => {
              window.history.pushState({}, '', '/status');
              setIsStatusRoute(true);
            }}
          />
        )}

        {activeTab !== 'jobs' && (
          <AppInfoFooter
            variant="inline"
            appVersion={publicStatus?.appVersion || '0.2.1'}
            onOpenPrivacy={() => {
              window.history.pushState({}, '', '/privacy');
              setIsPrivacyRoute(true);
            }}
            onOpenStatus={() => {
              window.history.pushState({}, '', '/status');
              setIsStatusRoute(true);
            }}
            onReplayWalkthrough={() => setWalkthroughReplayOpen(true)}
          />
        )}
      </main>
    </div>
  );
};

export default App;
