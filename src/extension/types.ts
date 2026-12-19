import type {
  ApplicationStatus,
  AtsType,
  CoverLetterRecord,
  JobPosting,
  SubmissionMode,
  TailoredResume,
  UserProfile,
} from '../shared/types.js';

export interface ExtensionSettings {
  backendUrl: string;
  submissionMode: SubmissionMode;
  activeJobId: string | null;
  extensionToken: string;
  authToken?: string;
}

export interface ResumeFilePayload {
  jobId: string;
  tailoredResumeId: string;
  version: number;
  filename: string;
  mimeType: string;
  base64: string;
}

export interface ExtensionContextPayload {
  job: JobPosting;
  profile: UserProfile;
  tailoredResume: TailoredResume;
  coverLetter?: CoverLetterRecord | null;
}

export interface PendingAutoFillEntry {
  tabId: number;
  jobId: string;
  mode: SubmissionMode;
  targetUrl?: string;
  startedAt: string;
  stepCount: number;
  loginAttempted?: boolean;
  lastUrl?: string;
}

export interface FilledSummary {
  atsDetected: AtsType | string;
  filledFields: string[];
  knockoutQuestions: Array<{ question: string; answer: string }>;
  resumeAttached: boolean;
  resumeFilename?: string;
  stepCount: number;
}

export interface TabReviewState {
  tabId: number;
  awaitingReview: boolean;
  jobId: string;
  jobTitle?: string;
  company?: string;
  tailoredResumeId: string;
  tailoredResumeVersion: number;
  mode: SubmissionMode;
  atsDetected: AtsType | string;
  filledSummary: FilledSummary;
  updatedAt: string;
}

export interface TabStatusLog {
  tabId?: number;
  status: 'idle' | 'authenticating' | 'filling' | 'awaiting_review' | 'submitted' | 'error';
  message: string;
  updatedAt: string;
}

export interface BackendPingResult {
  ok: boolean;
  reachable: boolean;
  backendUrl: string;
  status?: string;
  defaultSubmissionMode?: SubmissionMode;
  activeJobId?: string | null;
  ollamaReachable?: boolean;
  error?: string;
}

export interface PageStatusResponse {
  ok: boolean;
  tabId: number | null;
  url?: string;
  pendingAutoFill: PendingAutoFillEntry | null;
  reviewState: TabReviewState | null;
  contentStatus?: {
    atsDetected?: string;
    hasLoginForm?: boolean;
    awaitingReview?: boolean;
    filledSummary?: FilledSummary | null;
  } | null;
  lastLog?: TabStatusLog | null;
  error?: string;
}

export interface RunAutomationPayload {
  jobId: string;
  mode: SubmissionMode;
  context: ExtensionContextPayload;
  resumeFile: ResumeFilePayload | null;
  pendingEntry: PendingAutoFillEntry;
}

export interface AutomationExecutionResult {
  ok: boolean;
  outcome: 'authenticating' | 'redirecting' | 'awaiting_review' | 'submitted' | 'no_form' | 'error';
  atsDetected?: AtsType | string;
  filledSummary?: FilledSummary;
  message: string;
  error?: string;
}

export type ExtensionMessage =
  | { type: 'PING_BACKEND'; backendUrl?: string; extensionToken?: string }
  | { type: 'EXTENSION_AUTH_ME' }
  | { type: 'EXTENSION_LOGIN'; email: string; password: string }
  | { type: 'EXTENSION_LOGOUT' }
  | { type: 'GET_JOBS' }
  | { type: 'GET_PROFILE' }
  | { type: 'SAVE_PROFILE'; patch: Partial<UserProfile> }
  | { type: 'ADD_CURRENT_TAB_JOB'; tabId?: number }
  | { type: 'IMPORT_PAGE_JOBS'; tabId?: number }
  | { type: 'ENRICH_JOB_DETAILS'; jobId?: string }
  | { type: 'ANSWER_OPEN_QUESTION'; jobId: string; question: string }
  | { type: 'SET_MODE'; mode: SubmissionMode }
  | { type: 'SET_ACTIVE_JOB'; jobId: string | null }
  | { type: 'SET_SETTINGS'; backendUrl?: string; extensionToken?: string }
  | { type: 'GET_PAGE_STATUS'; tabId?: number }
  | { type: 'OPEN_JOB_TAB'; jobId: string; mode?: SubmissionMode; navigate?: boolean; tabId?: number }
  | {
      type: 'START_SCAN_AND_FILL';
      tabId?: number;
      jobId?: string;
      mode?: SubmissionMode;
      navigateIfNeeded?: boolean;
    }
  | { type: 'GET_CREDENTIALS'; url?: string; hostname?: string; site?: string }
  | { type: 'UPDATE_REVIEW_STATE'; awaitingReview: boolean; reviewState?: Omit<TabReviewState, 'tabId' | 'updatedAt'> }
  | { type: 'UPDATE_PENDING_STEP'; stepCount?: number; loginAttempted?: boolean; lastUrl?: string }
  | { type: 'CONFIRM_SUBMIT'; tabId?: number }
  | {
      type: 'REPORT_OUTCOME';
      jobId: string;
      status: ApplicationStatus;
      tailoredResumeId: string | null;
      tailoredResumeVersion: number | null;
      submissionMode: SubmissionMode;
      atsDetected: AtsType | string;
      note?: string;
    }
  | { type: 'RUN_AUTOMATION'; payload: RunAutomationPayload }
  | { type: 'EXECUTE_SUBMIT' }
  | { type: 'GET_CONTENT_STATUS' }
  | { type: 'PING_CONTENT' };
