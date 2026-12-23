import type {
  AdminOverviewStats,
  AdminTimeRange,
  AgentQueueItem,
  AgentQueueStatus,
  ApiErrorResponse,
  ApplicationRecord,
  ApplicationStatus,
  AtsType,
  AuthUser,
  BaseResumeRecord,
  CommercialLlmPreset,
  CompetencyMatchItem,
  ConfiguredSitesStatus,
  CoverLetterRecord,
  ExtensionBrowserId,
  ExtensionReleaseStatus,
  ExtensionSyncState,
  ExtractedJdRequirements,
  FeedbackCategory,
  FeedbackStatus,
  JobPosting,
  JobSource,
  LlmProviderType,
  MasterResume,
  MatchBreakdown,
  PublicStatusResponse,
  ResumeAuditIssue,
  ResumeAuditReport,
  ResumeChatMessage,
  ResumeSectionKey,
  ResumeSections,
  ResumeStyleConfig,
  SubmissionMode,
  SuggestedSectionEdit,
  SystemStatusConfig,
  TailoredResume,
  TruthfulnessGuardSummary,
  TruthfulnessStrictness,
  UserFeedbackItem,
  UserProfile,
} from '../../shared/types.js';

export interface HealthResponse {
  ok: true;
  status: string;
  port: number;
  dataDir: string;
  ollama: {
    provider?: LlmProviderType;
    providerLabel?: string;
    reachable: boolean;
    baseUrl: string;
    model: string;
    error?: string;
  };
  extensionSync: ExtensionSyncState;
}

export interface OllamaModelInfo {
  name: string;
  sizeBytes?: number;
  parameterSize?: string;
}

export interface CommercialPresetInfo {
  id: CommercialLlmPreset;
  label: string;
  baseUrl: string;
  defaultModel: string;
  suggestedModels: string[];
  keyPlaceholder: string;
}

export interface ConfigResponse {
  ok: true;
  llmProvider?: LlmProviderType;
  ollamaBaseUrl: string;
  ollamaModel: string;
  ollamaTimeoutMs: number;
  commercialPreset?: CommercialLlmPreset;
  commercialBaseUrl?: string;
  commercialModel?: string;
  hasCommercialApiKey?: boolean;
  commercialApiKeyHint?: string;
  commercialPresets?: CommercialPresetInfo[];
  defaultSubmissionMode: SubmissionMode;
  tailoringStrictness?: TruthfulnessStrictness;
  neverClaimTerms?: string[];
  usingHostDefaultModel?: boolean;
  hostDefaultModel?: string;
  hostDefaultBaseUrl?: string;
  recommendedLocalModels?: string[];
  availableModels?: OllamaModelInfo[];
  configuredSites: ConfiguredSitesStatus;
  ollamaStatus: {
    reachable: boolean;
    error?: string;
    models?: OllamaModelInfo[];
  };
}

export interface UpdateConfigInput {
  llmProvider?: LlmProviderType;
  ollamaBaseUrl?: string;
  ollamaModel?: string;
  ollamaTimeoutMs?: number;
  commercialPreset?: CommercialLlmPreset;
  commercialBaseUrl?: string;
  commercialModel?: string;
  commercialApiKey?: string;
  clearCommercialApiKey?: boolean;
  defaultSubmissionMode?: SubmissionMode;
  tailoringStrictness?: TruthfulnessStrictness;
  neverClaimTerms?: string[];
  resetOllamaToHostDefault?: boolean;
}

export interface DiscoverJobsInput {
  sources?: JobSource[];
}

export interface DiscoverJobsResponse {
  ok: true;
  ingestedCount: number;
  totalJobs: number;
  jobs: JobPosting[];
}

export interface SubmitManualJobInput {
  title?: string;
  company?: string;
  url?: string;
  applyUrl?: string;
  description?: string;
  location?: string;
  requiredSkills?: string[];
  preferredSkills?: string[];
  atsType?: AtsType;
}

export interface ChatTailorResponse {
  ok: true;
  fallbackUsed: boolean;
  warning?: string;
  suggestion: SuggestedSectionEdit;
  chatEntry: ResumeChatMessage;
  tailoredResume: TailoredResume;
}

export type ApplicationWithJob = ApplicationRecord & { job?: JobPosting };

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers,
  });

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    const text = await response.text().catch(() => '');
    throw new ApiClientError(
      text || `Request failed with status ${response.status}`,
      response.status,
    );
  }

  const data = (await response.json()) as T | ApiErrorResponse;
  if (!response.ok || (typeof data === 'object' && data !== null && 'ok' in data && (data as { ok: boolean }).ok === false)) {
    const err = data as ApiErrorResponse;
    throw new ApiClientError(
      err.error || `Request failed with status ${response.status}`,
      response.status,
      err.code,
    );
  }

  return data as T;
}

export const apiClient = {
  getAuthMe(): Promise<{
    ok: true;
    authenticated: boolean;
    hasUsers: boolean;
    requireAuth?: boolean;
    user: AuthUser | null;
  }> {
    return requestJson('/api/auth/me');
  },

  register(payload: {
    email: string;
    password: string;
    displayName?: string;
  }): Promise<{ ok: true; user: AuthUser; token: string }> {
    return requestJson('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  login(payload: {
    email: string;
    password: string;
  }): Promise<{ ok: true; user: AuthUser; token: string }> {
    return requestJson('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  logout(): Promise<{ ok: true }> {
    return requestJson('/api/auth/logout', {
      method: 'POST',
    });
  },

  getHealth(): Promise<HealthResponse> {
    return requestJson<HealthResponse>('/api/health');
  },

  getConfig(): Promise<ConfigResponse> {
    return requestJson<ConfigResponse>('/api/config');
  },

  updateConfig(input: UpdateConfigInput): Promise<ConfigResponse> {
    return requestJson<ConfigResponse>('/api/config', {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },

  listOllamaModels(baseUrl?: string): Promise<{
    ok: true;
    baseUrl: string;
    reachable: boolean;
    models: OllamaModelInfo[];
    error?: string;
  }> {
    const qs = baseUrl?.trim() ? `?baseUrl=${encodeURIComponent(baseUrl.trim())}` : '';
    return requestJson(`/api/config/ollama-models${qs}`);
  },

  testCommercialLlm(input: {
    commercialPreset?: CommercialLlmPreset;
    commercialBaseUrl?: string;
    commercialModel?: string;
    commercialApiKey?: string;
  }): Promise<{ ok: true; reachable: boolean; error?: string }> {
    return requestJson('/api/config/test-commercial-llm', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  getProfile(): Promise<{ ok: true; profile: UserProfile }> {
    return requestJson<{ ok: true; profile: UserProfile }>('/api/profile');
  },

  updateProfile(patch: Partial<UserProfile>): Promise<{ ok: true; profile: UserProfile }> {
    return requestJson<{ ok: true; profile: UserProfile }>('/api/profile', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
  },

  getMasterResume(): Promise<{ ok: true; resume: MasterResume }> {
    return requestJson<{ ok: true; resume: MasterResume }>('/api/resume/master');
  },

  updateMasterResume(patch: Partial<MasterResume>): Promise<{ ok: true; resume: MasterResume }> {
    return requestJson<{ ok: true; resume: MasterResume }>('/api/resume/master', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
  },

  listJobs(params?: {
    source?: JobSource | 'all';
    minScore?: number;
    q?: string;
  }): Promise<{ ok: true; jobs: JobPosting[] }> {
    const qs = new URLSearchParams();
    if (params?.source && params.source !== 'all') {
      qs.set('source', params.source);
    }
    if (typeof params?.minScore === 'number' && Number.isFinite(params.minScore) && params.minScore > 0) {
      qs.set('minScore', String(params.minScore));
    }
    if (params?.q && params.q.trim()) {
      qs.set('q', params.q.trim());
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ ok: true; jobs: JobPosting[] }>(`/api/jobs${suffix}`);
  },

  discoverJobs(input: DiscoverJobsInput = {}): Promise<DiscoverJobsResponse> {
    return requestJson<DiscoverJobsResponse>('/api/jobs/discover', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  discoverLiveJobs(input: {
    query?: string;
    location?: string;
    greenhouseBoards?: string[];
    leverBoards?: string[];
    ashbyBoards?: string[];
  } = {}): Promise<
    DiscoverJobsResponse & { sourcesQueried: string[]; warnings: string[] }
  > {
    return requestJson('/api/jobs/discover-live', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  clearAllJobs(): Promise<{ ok: true; jobs: JobPosting[] }> {
    return requestJson('/api/jobs', { method: 'DELETE' });
  },

  clearRecommendedJobs(): Promise<{ ok: true; removedCount: number; jobs: JobPosting[] }> {
    return requestJson('/api/jobs/recommended', { method: 'DELETE' });
  },

  clearDemoJobs(): Promise<{ ok: true; removedCount: number; jobs: JobPosting[] }> {
    return requestJson('/api/jobs/demo', { method: 'DELETE' });
  },

  deleteJob(jobId: string): Promise<{ ok: true; jobs: JobPosting[] }> {
    return requestJson(`/api/jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE' });
  },

  submitManualJob(input: SubmitManualJobInput): Promise<{ ok: true; job: JobPosting }> {
    return requestJson<{ ok: true; job: JobPosting }>('/api/jobs/submit', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  getJobDetails(jobId: string): Promise<{
    ok: true;
    job: JobPosting;
    tailoredResume: TailoredResume | null;
    application: ApplicationRecord | null;
    coverLetter?: CoverLetterRecord | null;
  }> {
    return requestJson(`/api/jobs/${encodeURIComponent(jobId)}`);
  },

  toggleLikeJob(jobId: string, liked?: boolean): Promise<{ ok: true; job: JobPosting }> {
    return requestJson<{ ok: true; job: JobPosting }>(
      `/api/jobs/${encodeURIComponent(jobId)}/like`,
      {
        method: 'POST',
        body: JSON.stringify(liked !== undefined ? { liked } : {}),
      },
    );
  },

  analyzeJobJd(jobId: string): Promise<{
    ok: true;
    job: JobPosting;
    extractedRequirements: ExtractedJdRequirements;
    fallbackUsed: boolean;
    warning?: string;
  }> {
    return requestJson(`/api/jobs/${encodeURIComponent(jobId)}/analyze-jd`, {
      method: 'POST',
    });
  },

  analyzeJobCompetencies(
    jobId: string,
    target?: 'primary' | 'tailored',
    version?: number,
  ): Promise<{
    ok: true;
    job: JobPosting;
    target: 'primary' | 'tailored';
    version?: number;
    competencies: CompetencyMatchItem[];
    fallbackUsed: boolean;
    warning?: string;
  }> {
    return requestJson(`/api/jobs/${encodeURIComponent(jobId)}/competencies`, {
      method: 'POST',
      body: JSON.stringify({
        ...(target ? { target } : {}),
        ...(typeof version === 'number' ? { version } : {}),
      }),
    });
  },

  askJobFitChat(
    jobId: string,
    payload: {
      message: string;
      history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    },
  ): Promise<{ ok: true; reply: string; fallbackUsed: boolean; warning?: string }> {
    return requestJson(`/api/jobs/${encodeURIComponent(jobId)}/fit-chat`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listAgentQueue(): Promise<{
    ok: true;
    queue: Array<AgentQueueItem & { job: JobPosting }>;
  }> {
    return requestJson('/api/agent/queue');
  },

  addToAgentQueue(jobId: string): Promise<{ ok: true; count: number }> {
    return requestJson('/api/agent/queue', {
      method: 'POST',
      body: JSON.stringify({ jobId }),
    });
  },

  updateAgentQueueItem(
    jobId: string,
    patch: { status?: AgentQueueStatus; note?: string; tailoredResumeVersion?: number },
  ): Promise<{ ok: true; item: AgentQueueItem }> {
    return requestJson(`/api/agent/queue/${encodeURIComponent(jobId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  removeFromAgentQueue(jobId: string): Promise<{ ok: true }> {
    return requestJson(`/api/agent/queue/${encodeURIComponent(jobId)}`, {
      method: 'DELETE',
    });
  },

  auditResume(payload: {
    jobId?: string;
    sections: ResumeSections;
    styleConfig?: Partial<ResumeStyleConfig>;
  }): Promise<{ ok: true; audit: ResumeAuditReport; match?: MatchBreakdown }> {
    return requestJson('/api/resumes/audit', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  applyAuditAiFix(payload: {
    jobId?: string;
    sections: ResumeSections;
    issue: ResumeAuditIssue;
    styleConfig?: Partial<ResumeStyleConfig>;
  }): Promise<{
    ok: true;
    updatedSections: ResumeSections;
    rationale: string;
    fallbackUsed: boolean;
    warning?: string;
    audit: ResumeAuditReport;
    match?: MatchBreakdown;
  }> {
    return requestJson('/api/resumes/audit/fix', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  generateCustomResume(
    jobId: string,
    payload: {
      baseResumeId?: string;
      sourceTailoredVersion?: number;
      enhanceSections: {
        summary: boolean;
        skills: boolean;
        experience: boolean;
        experienceMode: 'quick' | 'full';
        projects: boolean;
      };
      selectedKeywords: string[];
      selectedCompetencies?: string[];
      competencyNotes?: Record<string, string>;
      strictness?: TruthfulnessStrictness;
    },
  ): Promise<{
    ok: true;
    tailoredResume: TailoredResume;
    beforeSections: ResumeSections;
    scoreBefore: number;
    scoreAfter: number;
    matchBefore: MatchBreakdown;
    matchAfter: MatchBreakdown;
    auditAfter: ResumeAuditReport;
    verifiedCompetencies?: CompetencyMatchItem[];
    unbridgeableGaps?: Array<{ competency: string; reason: string }>;
    guardrailSummary?: TruthfulnessGuardSummary;
    changesSummary: string[];
    fallbackUsed: boolean;
  }> {
    return requestJson(`/api/resumes/tailored/${encodeURIComponent(jobId)}/generate-custom`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getCoverLetter(jobId: string): Promise<{ ok: true; coverLetter: CoverLetterRecord | null }> {
    return requestJson(`/api/cover-letters/${encodeURIComponent(jobId)}`);
  },

  saveCoverLetter(
    jobId: string,
    content: string,
  ): Promise<{ ok: true; coverLetter: CoverLetterRecord }> {
    return requestJson(`/api/cover-letters/${encodeURIComponent(jobId)}`, {
      method: 'PUT',
      body: JSON.stringify({ content }),
    });
  },

  generateCoverLetter(
    jobId: string,
    instruction?: string,
  ): Promise<{
    ok: true;
    coverLetter: CoverLetterRecord;
    fallbackUsed: boolean;
    warning?: string;
  }> {
    return requestJson(`/api/cover-letters/${encodeURIComponent(jobId)}/generate`, {
      method: 'POST',
      body: JSON.stringify({ instruction }),
    });
  },

  getCoverLetterExportUrl(jobId: string, format: 'pdf' | 'docx' | 'txt'): string {
    return `/api/cover-letters/${encodeURIComponent(jobId)}/export?format=${format}`;
  },

  listBaseResumes(): Promise<{
    ok: true;
    resumes: BaseResumeRecord[];
    projectFiles: Array<{ folder: string; filename: string; relativePath: string }>;
  }> {
    return requestJson('/api/resumes/library');
  },

  addBaseResume(body: {
    name?: string;
    targetJobTitles?: string;
    rawText?: string;
    fileBase64?: string;
    sourceFilename?: string;
    projectFilePath?: string;
    setPrimary?: boolean;
  }): Promise<{
    ok: true;
    resume: BaseResumeRecord;
    parsedBy?: 'ollama' | 'deterministic' | 'none';
    parsedStats?: {
      experienceCount: number;
      projectsCount: number;
      skillsCount: number;
      educationCount: number;
      certificationsCount: number;
    };
  }> {
    return requestJson('/api/resumes/library', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  setPrimaryBaseResume(id: string): Promise<{ ok: true; resumes: BaseResumeRecord[] }> {
    return requestJson(`/api/resumes/library/${encodeURIComponent(id)}/primary`, {
      method: 'PATCH',
    });
  },

  updateBaseResume(
    id: string,
    payload: {
      name?: string;
      targetJobTitles?: string;
      sections?: Partial<ResumeSections>;
      rawText?: string;
    },
  ): Promise<{ ok: true; resume: BaseResumeRecord; resumes: BaseResumeRecord[] }> {
    return requestJson(`/api/resumes/library/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  deleteBaseResume(id: string): Promise<{ ok: true; resumes: BaseResumeRecord[] }> {
    return requestJson(`/api/resumes/library/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  loadTailoredFromBase(
    jobId: string,
    baseId: string,
  ): Promise<{ ok: true; tailoredResume: TailoredResume }> {
    return requestJson(
      `/api/resumes/tailored/${encodeURIComponent(jobId)}/from-base/${encodeURIComponent(baseId)}`,
      { method: 'POST' },
    );
  },

  getTailoredResume(jobId: string): Promise<{ ok: true; tailoredResume: TailoredResume }> {
    return requestJson<{ ok: true; tailoredResume: TailoredResume }>(
      `/api/resumes/tailored/${encodeURIComponent(jobId)}`,
    );
  },

  saveTailoredResume(
    jobId: string,
    body: {
      sections?: Partial<ResumeSections>;
      rawText?: string;
      note?: string;
      createNewVersion?: boolean;
      styleConfig?: Partial<ResumeStyleConfig>;
    },
  ): Promise<{ ok: true; tailoredResume: TailoredResume }> {
    return requestJson<{ ok: true; tailoredResume: TailoredResume }>(
      `/api/resumes/tailored/${encodeURIComponent(jobId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
      },
    );
  },

  chatTailorResume(
    jobId: string,
    body: { targetSection: ResumeSectionKey; instruction: string },
  ): Promise<ChatTailorResponse> {
    return requestJson<ChatTailorResponse>(
      `/api/resumes/tailored/${encodeURIComponent(jobId)}/chat`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  },

  applyResumeSuggestion(
    jobId: string,
    body: {
      chatMessageId?: string;
      suggestedEdit?: SuggestedSectionEdit;
      note?: string;
    },
  ): Promise<{ ok: true; tailoredResume: TailoredResume }> {
    return requestJson<{ ok: true; tailoredResume: TailoredResume }>(
      `/api/resumes/tailored/${encodeURIComponent(jobId)}/apply-suggestion`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  },

  getResumeExportUrl(
    jobId: string,
    format: 'pdf' | 'docx' | 'txt',
    version?: number,
    options?: {
      style?: 'classic-ats' | 'modern-accent' | 'executive-serif';
      embeddedLinks?: boolean;
      styleConfig?: Partial<ResumeStyleConfig>;
      inline?: boolean;
    },
  ): string {
    const qs = new URLSearchParams({ format });
    if (typeof version === 'number') {
      qs.set('version', String(version));
    }
    if (options?.style) {
      qs.set('style', options.style);
    }
    if (options?.embeddedLinks === false) {
      qs.set('links', 'full');
    }
    if (options?.styleConfig) {
      qs.set('styleConfig', JSON.stringify(options.styleConfig));
    }
    if (options?.inline) {
      qs.set('inline', '1');
    }
    return `/api/resumes/tailored/${encodeURIComponent(jobId)}/export?${qs.toString()}`;
  },

  listApplications(): Promise<{ ok: true; applications: ApplicationWithJob[] }> {
    return requestJson<{ ok: true; applications: ApplicationWithJob[] }>('/api/applications');
  },

  upsertApplication(
    jobId: string,
    body: {
      status: ApplicationStatus;
      tailoredResumeId?: string | null;
      tailoredResumeVersion?: number | null;
      submissionMode?: SubmissionMode;
      atsDetected?: string;
      notes?: string;
      note?: string;
    },
    method: 'POST' | 'PATCH' = 'PATCH',
  ): Promise<{ ok: true; application: ApplicationRecord }> {
    return requestJson<{ ok: true; application: ApplicationRecord }>(
      `/api/applications/${encodeURIComponent(jobId)}`,
      {
        method,
        body: JSON.stringify(body),
      },
    );
  },

  getPublicStatus(): Promise<PublicStatusResponse> {
    return requestJson<PublicStatusResponse>('/api/status');
  },

  getAdminOverview(range: AdminTimeRange = '7d'): Promise<{
    ok: true;
    stats: AdminOverviewStats;
    systemStatus: SystemStatusConfig;
    feedback?: UserFeedbackItem[];
  }> {
    return requestJson(`/api/admin/overview?range=${encodeURIComponent(range)}`);
  },

  submitFeedback(payload: {
    category: FeedbackCategory;
    title: string;
    message: string;
    imageDataUrl?: string;
    page?: string;
  }): Promise<{ ok: true; feedback: UserFeedbackItem }> {
    return requestJson('/api/feedback', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateAdminFeedbackStatus(
    id: string,
    status: FeedbackStatus,
  ): Promise<{ ok: true; feedback: UserFeedbackItem }> {
    return requestJson(`/api/admin/feedback/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },

  updateAdminStatus(patch: {
    status?: SystemStatusConfig['status'];
    statusMessage?: string;
    appVersion?: string;
    extensions?: Partial<Record<ExtensionBrowserId, Partial<ExtensionReleaseStatus>>>;
    announcement?: Partial<SystemStatusConfig['announcement']>;
  }): Promise<{ ok: true; systemStatus: SystemStatusConfig }> {
    return requestJson('/api/admin/status', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
  },
};
