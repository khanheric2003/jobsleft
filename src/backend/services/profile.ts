import { HttpError, renderResumeText } from '../../shared/constants.js';
import type {
  EducationItem,
  ExperienceItem,
  MasterResume,
  ProjectItem,
  UserProfile,
} from '../../shared/types.js';
import type { JsonStore } from '../storage/json-store.js';
import { computeMatch } from './matcher.js';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertOptionalString(obj: Record<string, unknown>, field: string): void {
  const value = obj[field];
  if (value !== undefined && typeof value !== 'string') {
    throw new HttpError(400, `${field} must be a string`, 'VALIDATION_ERROR');
  }
}

function assertOptionalStringArray(obj: Record<string, unknown>, field: string): void {
  const value = obj[field];
  if (value === undefined) return;
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new HttpError(400, `${field} must be an array of strings`, 'VALIDATION_ERROR');
  }
}

function validateAndNormalizeExperience(raw: unknown): ExperienceItem[] {
  if (!Array.isArray(raw)) {
    throw new HttpError(400, 'experience must be an array', 'VALIDATION_ERROR');
  }
  return raw.map((item, idx) => {
    if (!isPlainObject(item)) {
      throw new HttpError(400, `experience[${idx}] must be an object`, 'VALIDATION_ERROR');
    }
    if (typeof item.company !== 'string' || typeof item.role !== 'string') {
      throw new HttpError(
        400,
        `experience[${idx}] must have string company and role`,
        'VALIDATION_ERROR',
      );
    }
    if (!Array.isArray(item.bullets) || !item.bullets.every((b) => typeof b === 'string')) {
      throw new HttpError(
        400,
        `experience[${idx}].bullets must be an array of strings`,
        'VALIDATION_ERROR',
      );
    }
    if (item.id !== undefined && typeof item.id !== 'string') {
      throw new HttpError(400, `experience[${idx}].id must be a string`, 'VALIDATION_ERROR');
    }
    if (item.location !== undefined && typeof item.location !== 'string') {
      throw new HttpError(400, `experience[${idx}].location must be a string`, 'VALIDATION_ERROR');
    }
    if (item.startDate !== undefined && typeof item.startDate !== 'string') {
      throw new HttpError(400, `experience[${idx}].startDate must be a string`, 'VALIDATION_ERROR');
    }
    if (item.endDate !== undefined && typeof item.endDate !== 'string') {
      throw new HttpError(400, `experience[${idx}].endDate must be a string`, 'VALIDATION_ERROR');
    }
    return {
      id: item.id ?? `exp_${idx + 1}`,
      company: item.company,
      role: item.role,
      ...(item.location !== undefined ? { location: item.location } : {}),
      startDate: item.startDate ?? '',
      endDate: item.endDate ?? '',
      bullets: [...item.bullets],
    };
  });
}

function validateAndNormalizeEducation(raw: unknown): EducationItem[] {
  if (!Array.isArray(raw)) {
    throw new HttpError(400, 'education must be an array', 'VALIDATION_ERROR');
  }
  return raw.map((item, idx) => {
    if (!isPlainObject(item)) {
      throw new HttpError(400, `education[${idx}] must be an object`, 'VALIDATION_ERROR');
    }
    if (typeof item.institution !== 'string' || typeof item.degree !== 'string') {
      throw new HttpError(
        400,
        `education[${idx}] must have string institution and degree`,
        'VALIDATION_ERROR',
      );
    }
    if (item.id !== undefined && typeof item.id !== 'string') {
      throw new HttpError(400, `education[${idx}].id must be a string`, 'VALIDATION_ERROR');
    }
    if (item.field !== undefined && typeof item.field !== 'string') {
      throw new HttpError(400, `education[${idx}].field must be a string`, 'VALIDATION_ERROR');
    }
    if (item.graduationDate !== undefined && typeof item.graduationDate !== 'string') {
      throw new HttpError(
        400,
        `education[${idx}].graduationDate must be a string`,
        'VALIDATION_ERROR',
      );
    }
    if (item.gpa !== undefined && typeof item.gpa !== 'string') {
      throw new HttpError(400, `education[${idx}].gpa must be a string`, 'VALIDATION_ERROR');
    }
    return {
      id: item.id ?? `edu_${idx + 1}`,
      institution: item.institution,
      degree: item.degree,
      ...(item.field !== undefined ? { field: item.field } : {}),
      graduationDate: item.graduationDate ?? '',
      ...(item.gpa !== undefined ? { gpa: item.gpa } : {}),
    };
  });
}

function validateAndNormalizeProjects(raw: unknown): ProjectItem[] {
  if (!Array.isArray(raw)) {
    throw new HttpError(400, 'projects must be an array', 'VALIDATION_ERROR');
  }
  return raw.map((item, idx) => {
    if (!isPlainObject(item)) {
      throw new HttpError(400, `projects[${idx}] must be an object`, 'VALIDATION_ERROR');
    }
    if (typeof item.name !== 'string' || typeof item.description !== 'string') {
      throw new HttpError(
        400,
        `projects[${idx}] must have string name and description`,
        'VALIDATION_ERROR',
      );
    }
    if (
      !Array.isArray(item.technologies) ||
      !item.technologies.every((t) => typeof t === 'string')
    ) {
      throw new HttpError(
        400,
        `projects[${idx}].technologies must be an array of strings`,
        'VALIDATION_ERROR',
      );
    }
    if (item.id !== undefined && typeof item.id !== 'string') {
      throw new HttpError(400, `projects[${idx}].id must be a string`, 'VALIDATION_ERROR');
    }
    if (item.url !== undefined && typeof item.url !== 'string') {
      throw new HttpError(400, `projects[${idx}].url must be a string`, 'VALIDATION_ERROR');
    }
    return {
      id: item.id ?? `proj_${idx + 1}`,
      name: item.name,
      description: item.description,
      technologies: [...item.technologies],
      ...(item.url !== undefined ? { url: item.url } : {}),
    };
  });
}

function validateProfilePatch(patch: unknown): asserts patch is Partial<UserProfile> {
  if (!isPlainObject(patch)) {
    throw new HttpError(400, 'Profile update body must be a JSON object', 'VALIDATION_ERROR');
  }

  const stringFields = [
    'fullName',
    'firstName',
    'middleName',
    'lastName',
    'preferredFirstName',
    'preferredMiddleName',
    'preferredLastName',
    'email',
    'phoneType',
    'phoneCountryCode',
    'phone',
    'addressLine1',
    'addressLine2',
    'linkedinUrl',
    'githubUrl',
    'portfolioUrl',
    'usCitizen',
    'usAuthorized',
    'usSponsorship',
    'authorizationBasis',
    'disability',
    'veteran',
    'gender',
    'lgbtq',
    'hispanicLatino',
    'race',
    'pronouns',
    'workAuthorization',
    'currentTitle',
    'currentCompany',
    'desiredSalary',
    'salaryRangeMin',
    'salaryRangeMax',
    'exactSalary',
    'earliestStartDate',
    'noticePeriod',
    'additionalInfo',
    'signupEmail',
  ];
  for (const field of stringFields) {
    assertOptionalString(patch, field);
  }
  assertOptionalStringArray(patch, 'skills');
  assertOptionalStringArray(patch, 'workCountries');
  assertOptionalStringArray(patch, 'sexualOrientation');
  assertOptionalStringArray(patch, 'targetRoles');

  if (
    patch.onboardingCompleted !== undefined &&
    typeof patch.onboardingCompleted !== 'boolean'
  ) {
    throw new HttpError(400, 'onboardingCompleted must be a boolean', 'VALIDATION_ERROR');
  }
  if (
    patch.walkthroughCompleted !== undefined &&
    typeof patch.walkthroughCompleted !== 'boolean'
  ) {
    throw new HttpError(400, 'walkthroughCompleted must be a boolean', 'VALIDATION_ERROR');
  }

  if (
    patch.requiresSponsorship !== undefined &&
    typeof patch.requiresSponsorship !== 'boolean'
  ) {
    throw new HttpError(400, 'requiresSponsorship must be a boolean', 'VALIDATION_ERROR');
  }
  if (patch.willingToRelocate !== undefined && typeof patch.willingToRelocate !== 'boolean') {
    throw new HttpError(400, 'willingToRelocate must be a boolean', 'VALIDATION_ERROR');
  }
  if (
    patch.yearsOfExperience !== undefined &&
    (typeof patch.yearsOfExperience !== 'number' || !Number.isFinite(patch.yearsOfExperience))
  ) {
    throw new HttpError(400, 'yearsOfExperience must be a finite number', 'VALIDATION_ERROR');
  }

  if (patch.location !== undefined) {
    if (!isPlainObject(patch.location)) {
      throw new HttpError(400, 'location must be an object', 'VALIDATION_ERROR');
    }
    assertOptionalString(patch.location, 'city');
    assertOptionalString(patch.location, 'state');
    assertOptionalString(patch.location, 'country');
    assertOptionalString(patch.location, 'county');
    assertOptionalString(patch.location, 'postalCode');
  }

  if (patch.customAnswers !== undefined) {
    if (!isPlainObject(patch.customAnswers)) {
      throw new HttpError(400, 'customAnswers must be an object of strings', 'VALIDATION_ERROR');
    }
    for (const [k, v] of Object.entries(patch.customAnswers)) {
      if (typeof v !== 'string') {
        throw new HttpError(
          400,
          `customAnswers.${k} must be a string`,
          'VALIDATION_ERROR',
        );
      }
    }
  }
}

export async function getProfile(store: JsonStore): Promise<UserProfile> {
  const data = await store.read();
  return data.profile;
}

export async function updateProfile(
  store: JsonStore,
  patch: Partial<UserProfile>,
): Promise<UserProfile> {
  validateProfilePatch(patch);

  return store.update((draft) => {
    const now = new Date().toISOString();
    const current = draft.profile;
    const next: UserProfile = {
      ...current,
      ...patch,
      location: patch.location
        ? { ...current.location, ...patch.location }
        : current.location,
      customAnswers: patch.customAnswers
        ? { ...current.customAnswers, ...patch.customAnswers }
        : current.customAnswers,
      updatedAt: now,
    };

    if (!patch.fullName && (patch.firstName !== undefined || patch.lastName !== undefined)) {
      next.fullName = `${next.firstName} ${next.lastName}`.trim();
    }

    draft.profile = next;
    return next;
  });
}

export async function getMasterResume(store: JsonStore): Promise<MasterResume> {
  const data = await store.read();
  return data.masterResume;
}

export async function updateMasterResume(
  store: JsonStore,
  patch: Partial<MasterResume>,
): Promise<MasterResume> {
  if (!isPlainObject(patch)) {
    throw new HttpError(400, 'Master resume update body must be a JSON object', 'VALIDATION_ERROR');
  }

  assertOptionalString(patch, 'title');
  assertOptionalString(patch, 'rawText');
  assertOptionalString(patch, 'summary');
  assertOptionalStringArray(patch, 'skills');
  assertOptionalStringArray(patch, 'certifications');

  const validatedExperience =
    patch.experience !== undefined ? validateAndNormalizeExperience(patch.experience) : undefined;
  const validatedEducation =
    patch.education !== undefined ? validateAndNormalizeEducation(patch.education) : undefined;
  const validatedProjects =
    patch.projects !== undefined ? validateAndNormalizeProjects(patch.projects) : undefined;

  return store.update((draft) => {
    const now = new Date().toISOString();
    const current = draft.masterResume;

    const hasSectionChange =
      patch.title !== undefined ||
      patch.summary !== undefined ||
      patch.skills !== undefined ||
      validatedExperience !== undefined ||
      validatedEducation !== undefined ||
      validatedProjects !== undefined ||
      patch.certifications !== undefined;

    const next: MasterResume = {
      ...current,
      id: 'master',
      title: patch.title ?? current.title,
      summary: patch.summary ?? current.summary,
      skills: patch.skills ? [...patch.skills] : current.skills,
      experience: validatedExperience ?? current.experience,
      education: validatedEducation ?? current.education,
      projects: validatedProjects ?? current.projects,
      certifications: patch.certifications ? [...patch.certifications] : current.certifications,
      rawText:
        !hasSectionChange && typeof patch.rawText === 'string'
          ? patch.rawText
          : current.rawText,
      updatedAt: now,
    };

    if (hasSectionChange || !next.rawText) {
      next.rawText = renderResumeText(next, next.title);
    }

    draft.masterResume = next;
    draft.jobs = draft.jobs.map((job) => ({
      ...job,
      match: computeMatch(next, job),
    }));

    return next;
  });
}
