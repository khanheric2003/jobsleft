import { APPLICATION_STATUSES, HttpError } from '../../shared/constants.js';
import type {
  ApplicationHistoryEntry,
  ApplicationRecord,
  ApplicationStatus,
  AtsType,
  JobPosting,
  SubmissionMode,
} from '../../shared/types.js';
import type { JsonStore } from '../storage/json-store.js';

export interface UpsertApplicationInput {
  status: ApplicationStatus;
  tailoredResumeId?: string | null;
  tailoredResumeVersion?: number | null;
  submissionMode?: SubmissionMode;
  atsDetected?: AtsType | string;
  notes?: string;
  note?: string;
}

export function isValidApplicationStatus(value: unknown): value is ApplicationStatus {
  return (
    typeof value === 'string' &&
    (APPLICATION_STATUSES as readonly string[]).includes(value)
  );
}

export async function listApplications(
  store: JsonStore,
): Promise<Array<ApplicationRecord & { job?: JobPosting }>> {
  const data = await store.read();
  const jobById = new Map(data.jobs.map((j) => [j.id, j]));

  return Object.values(data.applications)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((record) => ({
      ...record,
      job: jobById.get(record.jobId),
    }));
}

export async function upsertApplication(
  store: JsonStore,
  jobId: string,
  input: UpsertApplicationInput,
): Promise<ApplicationRecord> {
  if (!isValidApplicationStatus(input.status)) {
    throw new HttpError(
      400,
      `Invalid application status: ${String(input.status)}. Must be one of ${APPLICATION_STATUSES.join(', ')}`,
      'INVALID_STATUS',
    );
  }

  return store.update((draft) => {
    const jobExists = draft.jobs.some((j) => j.id === jobId);
    if (!jobExists) {
      throw new HttpError(404, `Job not found: ${jobId}`, 'JOB_NOT_FOUND');
    }

    const now = new Date().toISOString();
    const existing = draft.applications[jobId];
    const existingTailored = draft.tailoredResumes[jobId];

    const resolvedTailoredId =
      input.tailoredResumeId !== undefined
        ? input.tailoredResumeId
        : (existing?.tailoredResumeId ?? existingTailored?.id ?? null);

    const resolvedTailoredVersion =
      input.tailoredResumeVersion !== undefined
        ? input.tailoredResumeVersion
        : (existing?.tailoredResumeVersion ?? existingTailored?.version ?? null);

    const appliedAt =
      input.status === 'Applied'
        ? (existing?.appliedAt ?? now)
        : (existing?.appliedAt ?? null);

    const historyEntry: ApplicationHistoryEntry = {
      status: input.status,
      timestamp: now,
      ...(input.note !== undefined ? { note: input.note } : {}),
      tailoredResumeId: resolvedTailoredId,
      tailoredResumeVersion: resolvedTailoredVersion,
    };

    const next: ApplicationRecord = {
      jobId,
      status: input.status,
      tailoredResumeId: resolvedTailoredId,
      tailoredResumeVersion: resolvedTailoredVersion,
      ...(input.submissionMode !== undefined
        ? { submissionMode: input.submissionMode }
        : existing?.submissionMode !== undefined
          ? { submissionMode: existing.submissionMode }
          : {}),
      ...(input.atsDetected !== undefined
        ? { atsDetected: input.atsDetected }
        : existing?.atsDetected !== undefined
          ? { atsDetected: existing.atsDetected }
          : {}),
      appliedAt,
      updatedAt: now,
      notes: input.notes !== undefined ? input.notes : (existing?.notes ?? ''),
      history: [...(existing?.history ?? []), historyEntry],
    };

    draft.applications[jobId] = next;
    return next;
  });
}
