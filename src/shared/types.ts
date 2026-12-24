export type JobSource = 'glassdoor' | 'indeed' | 'linkedin' | 'jobright' | 'manual';
export type AtsType = 'greenhouse' | 'lever' | 'workday' | 'ashby' | 'icims' | 'generic' | 'login-portal';
export type ApplicationStatus = 'Saved' | 'Applied' | 'Interviewing' | 'Rejected';
export type SubmissionMode = 'auto' | 'review';
export type ResumeSectionKey = 'summary' | 'skills' | 'experience' | 'education' | 'projects' | 'certifications';
export type CredentialSite = 'linkedin' | 'indeed' | 'glassdoor' | 'jobright' | 'portal';

export interface AutofillEducationItem {
  id: string;
  schoolName: string;
  accreditation: string;
  gpa?: string;
  startDate?: string;
  endDate?: string;
  currentlyStudying?: boolean;
}

export interface AutofillExperienceItem {
  id: string;
  company: string;
  jobTitle: string;
  location?: string;
  startDate?: string;
  endDate?: string;
  currentlyWorking?: boolean;
  experienceSummary?: string;
  jobDescription?: string;
}

export interface UserProfile {
  fullName: string;
  firstName: string;
  middleName?: string;
  lastName: string;
  preferredFirstName?: string;
  preferredMiddleName?: string;
  preferredLastName?: string;
  email: string;
  phoneType?: string;
  phoneCountryCode?: string;
  phone: string;
  addressLine1?: string;
  addressLine2?: string;
  location: { city: string; state: string; country: string; county?: string; postalCode?: string };
  linkedinUrl: string;
  githubUrl: string;
  portfolioUrl: string;
  education?: AutofillEducationItem[];
  workExperience?: AutofillExperienceItem[];
  skills?: string[];
  workCountries?: string[];
  usCitizen?: string;
  usAuthorized?: string;
  usSponsorship?: string;
  authorizationBasis?: string;
  disability?: string;
  veteran?: string;
  gender?: string;
  lgbtq?: string;
  hispanicLatino?: string;
  race?: string;
  sexualOrientation?: string[];
  pronouns?: string;
  workAuthorization: string;        // e.g. "Yes"
  requiresSponsorship: boolean;     // e.g. false
  yearsOfExperience: number;
  currentTitle: string;
  currentCompany: string;
  desiredSalary: string;
  salaryRangeMin?: string;
  salaryRangeMax?: string;
  exactSalary?: string;
  earliestStartDate?: string;
  noticePeriod: string;
  willingToRelocate: boolean;
  additionalInfo?: string;
  signupEmail?: string;
  targetRoles?: string[];
  onboardingCompleted?: boolean;
  walkthroughCompleted?: boolean;
  customAnswers: Record<string, string>;
  updatedAt: string;
}

export interface ExperienceItem {
  id: string;
  company: string;
  role: string;
  location?: string;
  startDate: string;
  endDate: string;
  url?: string;
  urlLabel?: string;
  bullets: string[];
}

export interface EducationItem {
  id: string;
  institution: string;
  degree: string;
  field?: string;
  location?: string;
  startDate?: string;
  graduationDate: string;
  gpa?: string;
  achievements?: string[];
  coursework?: string;
}

export interface ProjectItem {
  id: string;
  name: string;
  description: string;
  technologies: string[];
  url?: string;
  urlLabel?: string;
  startDate?: string;
  endDate?: string;
  location?: string;
  organization?: string;
}

export interface SkillCategoryGroup {
  name: string;
  items: string[];
}

export interface ResumeSections {
  summary: string;
  skills: string[];
  skillCategories?: SkillCategoryGroup[];
  experience: ExperienceItem[];
  education: EducationItem[];
  projects: ProjectItem[];
  certifications: string[];
}

export interface MasterResume extends ResumeSections {
  id: 'master';
  title: string;
  rawText: string;
  updatedAt: string;
}

export interface MatchDimensions {
  skills: number;
  experienceLevel: number;
  educationMatch: number;
  bulletAlignment: number;
  gaps: string[];
}

export interface MatchBreakdown {
  score: number;              // integer 0..100
  matchedSkills: string[];
  missingSkills: string[];
  matchedKeywords: string[];
  missingKeywords: string[];
  keywordCoverage: number;    // float 0..1
  explanation: string;
  dimensions?: MatchDimensions;
}

export interface ExtractedJdRequirements {
  requiredSkills: string[];
  preferredSkills: string[];
  domainKeywords: string[];
  yearsRequired?: number | null;
  seniorityLevel?: 'intern' | 'new-grad' | 'junior' | 'mid' | 'senior' | 'staff' | 'unknown';
  educationRequirement?: 'bachelors' | 'masters' | 'phd' | 'none' | 'unknown';
  analyzedBy: 'ollama' | 'heuristic';
  analyzedAt: string;
}

export type AuditSeverity = 'urgent' | 'critical' | 'optional';

export interface ResumeAuditIssue {
  id: string;
  severity: AuditSeverity;
  category: 'metrics' | 'action-verb' | 'length' | 'keyword-gap' | 'alignment' | 'formatting' | 'summary';
  section: ResumeSectionKey;
  entryId?: string;
  entryLabel?: string;
  bulletIndex?: number;
  title: string;
  detail: string;
  currentText?: string;
  canAiFix: boolean;
}

export interface ResumeAuditReport {
  overallScore: number;
  tier: string;
  urgentCount: number;
  criticalCount: number;
  optionalCount: number;
  estimatedPages: number;
  dimensions: MatchDimensions;
  issues: ResumeAuditIssue[];
  analyzedAt: string;
}

export interface JobCompanyInfo {
  description?: string;
  founded?: string;
  headquarters?: string;
  size?: string;
  website?: string;
  stage?: string;
  glassdoorRating?: string;
  leadership?: Array<{ name: string; title: string }>;
  recentNews?: Array<{ source?: string; title: string; date?: string }>;
}

export interface JobScoreBreakdown {
  overall?: number;
  tier?: string;
  experienceLevel?: number;
  skill?: number;
  educationMatch?: number;
}

export interface CompetencyMatchItem {
  competency: string;
  status: 'shown' | 'partial' | 'not_shown';
  evidence: string;
}

export interface JobStructuredDetails {
  summary?: string;
  employmentType?: string;
  seniority?: string;
  experienceLevel?: string;
  locationNote?: string;
  tags?: string[];
  matchedSkillTags?: string[];
  missingSkillTags?: string[];
  scoreBreakdown?: JobScoreBreakdown;
  extractedRequirements?: ExtractedJdRequirements;
  competencyMatrix?: CompetencyMatchItem[];
  primaryCompetencyMatrix?: CompetencyMatchItem[];
  tailoredCompetencyMatrices?: Record<number, CompetencyMatchItem[]>;
  responsibilities?: string[];
  qualificationsRequired?: string[];
  qualificationsPreferred?: string[];
  benefits?: string[];
  companyInfo?: JobCompanyInfo;
}

export interface RawJobInput {
  externalId?: string;
  title?: string;
  company?: string;
  companyLogoUrl?: string;
  companyUrl?: string;
  location?: string;
  remoteType?: 'remote' | 'hybrid' | 'onsite' | 'unknown';
  salaryRange?: string;
  url: string;
  applyUrl?: string;
  atsType?: AtsType;
  description: string;
  requiredSkills?: string[];
  preferredSkills?: string[];
  postedAt?: string;
  structuredDetails?: JobStructuredDetails;
}

export interface JobPosting {
  id: string;
  source: JobSource;
  externalId?: string;
  title: string;
  company: string;
  companyLogoUrl?: string;
  companyUrl?: string;
  location: string;
  remoteType: 'remote' | 'hybrid' | 'onsite' | 'unknown';
  salaryRange?: string;
  url: string;
  applyUrl?: string;
  atsType?: AtsType;
  description: string;
  requiredSkills: string[];
  preferredSkills: string[];
  postedAt: string;
  discoveredAt: string;
  liked?: boolean;
  structuredDetails?: JobStructuredDetails;
  match: MatchBreakdown;
}

export interface SuggestedSectionEdit {
  targetSection: ResumeSectionKey;
  rationale: string;
  previewText: string;
  proposedValue: string | string[] | ExperienceItem[] | EducationItem[] | ProjectItem[];
}

export interface ResumeChatMessage {
  id: string;
  role: 'user' | 'assistant';
  targetSection: ResumeSectionKey;
  message: string;
  suggestedEdit?: SuggestedSectionEdit;
  applied?: boolean;
  fallbackUsed?: boolean;
  createdAt: string;
}

export interface TailoredResumeVersion {
  version: number;
  savedAt: string;
  note?: string;
  sections: ResumeSections;
  rawText: string;
  styleConfig?: Partial<ResumeStyleConfig>;
}

export interface TailoredResume {
  id: string;                 // `tr_${jobId}`
  jobId: string;
  version: number;
  sections: ResumeSections;
  rawText: string;
  styleConfig?: Partial<ResumeStyleConfig>;
  versions: TailoredResumeVersion[];
  chatHistory: ResumeChatMessage[];
  updatedAt: string;
}

export interface ApplicationHistoryEntry {
  status: ApplicationStatus;
  timestamp: string;
  note?: string;
  tailoredResumeId?: string | null;
  tailoredResumeVersion?: number | null;
}

export interface ApplicationRecord {
  jobId: string;
  status: ApplicationStatus;
  tailoredResumeId: string | null;
  tailoredResumeVersion: number | null;
  submissionMode?: SubmissionMode;
  atsDetected?: AtsType | string;
  appliedAt: string | null;
  updatedAt: string;
  notes: string;
  history: ApplicationHistoryEntry[];
}

export type TruthfulnessStrictness = 'strict' | 'balanced';

export interface TruthfulnessGuardSummary {
  strictness: TruthfulnessStrictness;
  blockedCount: number;
  repairedCount: number;
  notes: string[];
}

export type LlmProviderType = 'ollama' | 'commercial';

export type CommercialLlmPreset =
  | 'openai'
  | 'gemini'
  | 'anthropic'
  | 'groq'
  | 'openrouter'
  | 'custom';

export interface StoreSettings {
  llmProvider?: LlmProviderType;
  ollamaBaseUrl?: string;
  ollamaModel?: string;
  ollamaTimeoutMs?: number;
  commercialPreset?: CommercialLlmPreset;
  commercialBaseUrl?: string;
  commercialModel?: string;
  commercialApiKeyEnc?: string;
  commercialApiKeyHint?: string;
  defaultSubmissionMode?: SubmissionMode;
  tailoringStrictness?: TruthfulnessStrictness;
  neverClaimTerms?: string[];
}

export interface ExtensionSyncState {
  lastSeenAt: string | null;
  lastEvent: string | null;
  activeJobId: string | null;
}

export interface CoverLetterRecord {
  id: string;
  jobId: string;
  content: string;
  fallbackUsed?: boolean;
  updatedAt: string;
}

export interface BaseResumeRecord {
  id: string;
  name: string;
  targetJobTitles: string;
  isPrimary: boolean;
  sourceFilename?: string;
  sections: ResumeSections;
  rawText: string;
  createdAt: string;
  updatedAt: string;
}

export type AgentQueueStatus = 'queued' | 'tailoring' | 'confirm_resume' | 'applied' | 'skipped';

export interface AgentQueueItem {
  jobId: string;
  status: AgentQueueStatus;
  tailoredResumeVersion?: number;
  note?: string;
  addedAt: string;
  updatedAt: string;
}

export interface StoreData {
  profile: UserProfile;
  masterResume: MasterResume;
  baseResumes?: BaseResumeRecord[];
  jobs: JobPosting[];
  tailoredResumes: Record<string, TailoredResume>; // keyed by jobId
  coverLetters?: Record<string, CoverLetterRecord>; // keyed by jobId
  applications: Record<string, ApplicationRecord>; // keyed by jobId
  agentQueue?: AgentQueueItem[];
  settings: StoreSettings;
  extensionSync: ExtensionSyncState;
}

export interface ResumeStyleConfig {
  template: 'standard' | 'compact' | 'centered' | 'structured' | 'split';
  presetStyle: 'classic-ats' | 'modern-accent' | 'executive-serif';
  embeddedLinks: boolean;
  accentColor: string;
  fontFamily: 'Helvetica' | 'Times-Roman' | 'Courier';
  nameSize: number;
  sectionHeaderSize: number;
  subHeaderSize: number;
  bodyTextSize: number;
  dateFormat: 'MMM YYYY' | 'MM/YYYY' | 'YYYY';
  bulletIcon: '•' | '–' | '▪' | '▸';
  hideDivider: boolean;
  headerAlignment: 'left' | 'center' | 'right';
  educationOrder: 'institution-first' | 'degree-first';
  skillsLayout: 'grouped' | 'inline' | 'two-column';
  sectionSpacing: number;
  entrySpacing: number;
  lineSpacing: number;
  topBottomMargin: number;
  sideMargin: number;
  alignJustify: boolean;
}

export interface ApiErrorResponse {
  ok: false;
  error: string;
  code?: string;
}

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  role: 'owner' | 'member';
  createdAt: string;
}

export type ServiceHealthStatus = 'operational' | 'degraded' | 'maintenance';
export type ExtensionApprovalStatus =
  | 'approved'
  | 'pending_review'
  | 'in_development'
  | 'rejected';
export type ExtensionBrowserId = 'chrome' | 'edge' | 'firefox';

export interface ExtensionReleaseStatus {
  browser: ExtensionBrowserId;
  label: string;
  approvalStatus: ExtensionApprovalStatus;
  submittedVersion: string;
  approvedVersion: string;
  storeUrl: string;
  notes: string;
  updatedAt: string;
}

export type AnnouncementDisplayMode = 'once' | 'always';
export type AnnouncementCtaTab = '' | 'settings' | 'profile' | 'resume' | 'jobs' | 'status';

export interface SystemAnnouncement {
  id: string;
  enabled: boolean;
  severity: 'info' | 'success' | 'warning';
  displayMode: AnnouncementDisplayMode;
  title: string;
  message: string;
  ctaLabel?: string;
  ctaTab?: AnnouncementCtaTab;
}

export interface SystemStatusConfig {
  status: ServiceHealthStatus;
  statusMessage: string;
  appVersion: string;
  extensions: Record<ExtensionBrowserId, ExtensionReleaseStatus>;
  announcement: SystemAnnouncement;
  updatedAt: string;
}

export interface PublicStatusResponse extends SystemStatusConfig {
  ok: true;
  service: string;
  uptimeSeconds: number;
  checkedAt: string;
  components: {
    api: ServiceHealthStatus;
    database: ServiceHealthStatus;
    hostOllama: ServiceHealthStatus;
  };
}

export interface AdminUserSummary {
  id: string;
  displayName: string;
  email: string;
  role: 'owner' | 'member';
  createdAt: string;
  lastActiveAt: string | null;
  lastSeenAt: string | null;
  isOnline: boolean;
  hasActiveSession: boolean;
  baseResumesCount: number;
  tailoredResumesCount: number;
  applicationsCount: number;
}

export type AdminTimeRange = '24h' | '7d' | '30d' | 'all';

export interface AdminTimeSeriesPoint {
  bucketKey: string;
  label: string;
  requests: number;
  usersRegistered: number;
  resumesCreated: number;
  coverLettersCreated: number;
  jobsApplied: number;
}

export interface AdminRankedItem {
  label: string;
  count: number;
}

export interface AdminPeriodSummary {
  requests: number;
  usersRegistered: number;
  resumesCreated: number;
  coverLettersCreated: number;
  jobsApplied: number;
  prevRequests: number;
  prevUsersRegistered: number;
  prevResumesCreated: number;
  prevCoverLettersCreated: number;
  prevJobsApplied: number;
}

export type FeedbackCategory = 'bug' | 'feature' | 'general';
export type FeedbackStatus = 'request' | 'todo' | 'resolved';

export interface UserFeedbackItem {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  category: FeedbackCategory;
  status: FeedbackStatus;
  title: string;
  message: string;
  imageDataUrl?: string;
  page: string;
  createdAt: string;
}

export interface AdminOverviewStats {
  range: AdminTimeRange;
  totalUsers: number;
  onlineUsersNow: number;
  activeSessionsUsers: number;
  activeUsers7d: number;
  totalBaseResumes: number;
  totalTailoredResumes: number;
  totalCoverLetters: number;
  totalJobs: number;
  totalApplications: number;
  totalJobsApplied: number;
  storageEngine: 'postgresql' | 'sqlite';
  uptimeSeconds: number;
  period: AdminPeriodSummary;
  timeSeries: AdminTimeSeriesPoint[];
  topLlmChoices: AdminRankedItem[];
  topTargetRoles: AdminRankedItem[];
  topJobSources: AdminRankedItem[];
  applicationStatusBreakdown: AdminRankedItem[];
  topPaths: AdminRankedItem[];
  topCountries: AdminRankedItem[];
  topBrowsers: AdminRankedItem[];
  topOperatingSystems: AdminRankedItem[];
  topDeviceTypes: AdminRankedItem[];
  topClientIps: AdminRankedItem[];
  users: AdminUserSummary[];
}

export interface ConfiguredSitesStatus {
  linkedin: boolean;
  indeed: boolean;
  glassdoor: boolean;
  jobright: boolean;
  portal: boolean;
}
