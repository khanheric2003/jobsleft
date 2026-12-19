import type { ExtensionContextPayload, ExtensionMessage, FilledSummary, ResumeFilePayload } from '../types.js';
import { type AtsScanResult, type ScannedRadioGroup, scanAtsPage } from './ats-detectors.js';
import { isElementVisible, setNativeChecked, setNativeInputValue } from './dom-helpers.js';

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function resolveProfileAnswer(
  label: string,
  el: HTMLElement,
  context: ExtensionContextPayload,
): { value: string | boolean | null; fieldName: string } {
  const { profile, tailoredResume } = context;
  const normalized = label.toLowerCase();
  const inputType = el instanceof HTMLInputElement ? el.type.toLowerCase() : '';

  // Check explicit customAnswers first (longest/most-specific keys first; skip optional blank values)
  const customEntries = Object.entries(profile.customAnswers ?? {})
    .filter(([, val]) => typeof val === 'string' && val.trim().length > 0)
    .sort((a, b) => b[0].length - a[0].length);
  for (const [key, val] of customEntries) {
    const normKey = key
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (normKey && (normalized.includes(normKey) || normalized.includes(key.toLowerCase().trim()))) {
      return { value: val.trim(), fieldName: key };
    }
  }

  if (/preferred\s*first\s*name/i.test(normalized) && profile.preferredFirstName) {
    return { value: profile.preferredFirstName, fieldName: 'preferredFirstName' };
  }
  if (/preferred\s*middle\s*name/i.test(normalized) && profile.preferredMiddleName) {
    return { value: profile.preferredMiddleName, fieldName: 'preferredMiddleName' };
  }
  if (/preferred\s*last\s*name/i.test(normalized) && profile.preferredLastName) {
    return { value: profile.preferredLastName, fieldName: 'preferredLastName' };
  }
  if (/\bmiddle\s*name\b|middlename|middle_name/i.test(normalized)) {
    return { value: profile.middleName ?? '', fieldName: 'middleName' };
  }
  if (/\bfirst\s*name\b|\bgiven\s*name\b|firstname|first_name/i.test(normalized)) {
    return { value: profile.firstName, fieldName: 'firstName' };
  }
  if (/\blast\s*name\b|\bfamily\s*name\b|\bsurname\b|lastname|last_name/i.test(normalized)) {
    return { value: profile.lastName, fieldName: 'lastName' };
  }
  if (/\bfull\s*name\b|\byour\s*name\b|\bapplicant\s*name\b|\bcandidate\s*name\b|^name\b|fullname|full_name/i.test(normalized)) {
    return { value: profile.fullName, fieldName: 'fullName' };
  }
  if (inputType === 'email' || /\be-?mail\b/i.test(normalized)) {
    return { value: profile.email, fieldName: 'email' };
  }
  if (/phone\s*type/i.test(normalized)) {
    return { value: profile.phoneType || 'Mobile', fieldName: 'phoneType' };
  }
  if (/country\s*code|phone\s*code/i.test(normalized)) {
    return { value: profile.phoneCountryCode || '+1', fieldName: 'phoneCountryCode' };
  }
  if (inputType === 'tel' || /\bphone\b|\bmobile\b|\btelephone\b/i.test(normalized)) {
    return { value: profile.phone, fieldName: 'phone' };
  }
  if (/linkedin/i.test(normalized)) {
    return { value: profile.linkedinUrl, fieldName: 'linkedinUrl' };
  }
  if (/github/i.test(normalized)) {
    return { value: profile.githubUrl, fieldName: 'githubUrl' };
  }
  if (/portfolio|website|personal\s*site|homepage|\burl\b/i.test(normalized)) {
    return { value: profile.portfolioUrl, fieldName: 'portfolioUrl' };
  }
  if (/address\s*line\s*1|street\s*address/i.test(normalized) && profile.addressLine1) {
    return { value: profile.addressLine1, fieldName: 'addressLine1' };
  }
  if (/address\s*line\s*2|apt|suite/i.test(normalized)) {
    return { value: profile.addressLine2 ?? '', fieldName: 'addressLine2' };
  }
  if (/postal\s*code|zip\s*code|\bzip\b/i.test(normalized)) {
    return { value: profile.location?.postalCode ?? '', fieldName: 'postalCode' };
  }
  if (/\bcounty\b/i.test(normalized)) {
    return { value: profile.location?.county ?? '', fieldName: 'county' };
  }
  if (/\bcity\b/i.test(normalized)) {
    return { value: profile.location?.city ?? '', fieldName: 'city' };
  }
  if (/\bstate\b|\bprovince\b|\bregion\b/i.test(normalized)) {
    return { value: profile.location?.state ?? '', fieldName: 'state' };
  }
  if (/\bcountry\b/i.test(normalized)) {
    return { value: profile.location?.country ?? '', fieldName: 'country' };
  }
  if (/\blocation\b|\baddress\b|currently\s*reside|\breside\b/i.test(normalized)) {
    const loc =
      /reside/i.test(normalized)
        ? [profile.location?.city, profile.location?.state, profile.location?.country]
            .filter(Boolean)
            .join(', ')
        : profile.addressLine1 ||
          [profile.location?.city, profile.location?.state].filter(Boolean).join(', ');
    return { value: loc, fieldName: 'location' };
  }
  if (/\bschool\b|\buniversity\b|\binstitution\b/i.test(normalized)) {
    const school =
      profile.education?.[0]?.schoolName ?? tailoredResume.sections.education?.[0]?.institution ?? '';
    return { value: school, fieldName: 'schoolName' };
  }
  if (/\bdegree\b|\baccreditation\b/i.test(normalized)) {
    const deg =
      profile.education?.[0]?.accreditation ?? tailoredResume.sections.education?.[0]?.degree ?? '';
    return { value: deg, fieldName: 'degree' };
  }
  if (/\bgpa\b/i.test(normalized)) {
    const gpa = profile.education?.[0]?.gpa ?? tailoredResume.sections.education?.[0]?.gpa ?? '';
    return { value: gpa, fieldName: 'gpa' };
  }
  if (/current\s*title|job\s*title|\bheadline\b/i.test(normalized)) {
    return { value: profile.currentTitle, fieldName: 'currentTitle' };
  }
  if (/current\s*company|\bemployer\b|\borganization\b/i.test(normalized)) {
    return { value: profile.currentCompany, fieldName: 'currentCompany' };
  }
  if (/years\s*of\s*experience|total\s*experience|how\s*many\s*years/i.test(normalized)) {
    return { value: String(profile.yearsOfExperience ?? 0), fieldName: 'yearsOfExperience' };
  }
  if (/salary|compensation|desired\s*pay|expected\s*pay/i.test(normalized)) {
    return { value: profile.exactSalary || profile.desiredSalary, fieldName: 'desiredSalary' };
  }
  if (/when\s*can\s*you\s*start|start\s*date|earliest\s*start/i.test(normalized)) {
    return { value: profile.earliestStartDate || profile.noticePeriod, fieldName: 'earliestStartDate' };
  }
  if (/notice\s*period|availability/i.test(normalized)) {
    return { value: profile.noticePeriod, fieldName: 'noticePeriod' };
  }
  if (/authorization\s*basis|visa\s*type|immigration\s*status/i.test(normalized) && profile.authorizationBasis) {
    return { value: profile.authorizationBasis, fieldName: 'authorizationBasis' };
  }
  if (/sexual\s*orientation/i.test(normalized) && profile.sexualOrientation?.length) {
    return { value: profile.sexualOrientation[0], fieldName: 'sexualOrientation' };
  }
  if (/citizen/i.test(normalized) && profile.usCitizen) {
    return { value: profile.usCitizen, fieldName: 'usCitizen' };
  }
  if (/sponsor|visa|immigration|cpt\b|stem\s*opt|h-?1b|ead\s*holder/i.test(normalized)) {
    return {
      value:
        profile.customAnswers?.['immigration-related support or sponsorship'] ||
        profile.usSponsorship ||
        (profile.requiresSponsorship ? 'Yes' : 'No'),
      fieldName: 'requiresSponsorship',
    };
  }
  if (/work\s*auth|authorized\s*to\s*work|legally\s*authorized|eligible\s*to\s*work/i.test(normalized)) {
    return { value: profile.usAuthorized || profile.workAuthorization || 'Yes', fieldName: 'workAuthorization' };
  }
  if (/disability/i.test(normalized) && profile.disability) {
    return { value: profile.disability, fieldName: 'disability' };
  }
  if (/veteran|vevraa/i.test(normalized)) {
    const vetVal = profile.customAnswers?.['veteran status'] || profile.veteran;
    if (vetVal) return { value: vetVal, fieldName: 'veteran' };
  }
  if (/pronoun/i.test(normalized) && profile.pronouns) {
    return { value: profile.pronouns, fieldName: 'pronouns' };
  }
  if (/hispanic|latino/i.test(normalized) && profile.hispanicLatino) {
    return { value: profile.hispanicLatino, fieldName: 'hispanicLatino' };
  }
  if (/lgbtq/i.test(normalized) && profile.lgbtq) {
    return { value: profile.lgbtq, fieldName: 'lgbtq' };
  }
  if (/\bgender\b|please\s*select\s*your\s*gender|voluntary\s*disclosures?.*gender/i.test(normalized)) {
    const genderVal =
      profile.customAnswers?.['please select your gender'] ||
      profile.customAnswers?.['gender'] ||
      profile.gender;
    if (genderVal) return { value: genderVal, fieldName: 'gender' };
  }
  if (/\brace\b|ethnicity/i.test(normalized)) {
    const raceVal = profile.customAnswers?.['race'] || profile.race;
    if (raceVal) return { value: raceVal, fieldName: 'race' };
  }
  if (/relocat/i.test(normalized)) {
    return { value: profile.willingToRelocate ? 'Yes' : 'No', fieldName: 'willingToRelocate' };
  }
  if (/cover\s*letter/i.test(normalized)) {
    return {
      value: context.coverLetter?.content || tailoredResume.sections.summary,
      fieldName: 'coverLetter',
    };
  }
  if (/additional\s*info|anything\s*else|why\s*do\s*you|note\s*to\s*hiring|\bsummary\b/i.test(normalized)) {
    return {
      value: profile.additionalInfo || tailoredResume.sections.summary,
      fieldName: 'summary',
    };
  }
  if (/resume\s*text|paste\s*resume/i.test(normalized)) {
    return { value: tailoredResume.rawText, fieldName: 'resumeText' };
  }

  return { value: null, fieldName: '' };
}

function selectBestOption(select: HTMLSelectElement, rawDesired: string): string | null {
  const desired = rawDesired.trim().toLowerCase();
  const options = Array.from(select.options);

  const exactVal = options.find((o) => o.value.trim().toLowerCase() === desired);
  if (exactVal) return exactVal.value;

  const exactText = options.find((o) => (o.textContent ?? '').trim().toLowerCase() === desired);
  if (exactText) return exactText.value;

  if (desired === 'yes' || desired === 'true') {
    const yesOpt = options.find((o) => {
      const txt = `${o.value} ${o.textContent ?? ''}`.trim().toLowerCase();
      return txt === 'yes' || txt === 'true' || txt.startsWith('yes') || txt.includes('authorized');
    });
    if (yesOpt) return yesOpt.value;
  }

  if (desired === 'no' || desired === 'false') {
    const noOpt = options.find((o) => {
      const txt = `${o.value} ${o.textContent ?? ''}`.trim().toLowerCase();
      return txt === 'no' || txt === 'false' || txt.startsWith('no');
    });
    if (noOpt) return noOpt.value;
  }

  if (desired.length > 0) {
    const desiredWordRe = new RegExp(`\\b${escapeRegex(desired)}\\b`, 'i');
    const wordMatch = options.find((o) => {
      const text = (o.textContent ?? '').trim().toLowerCase();
      const val = o.value.trim().toLowerCase();
      if ((val && desiredWordRe.test(val)) || (text && desiredWordRe.test(text))) {
        return true;
      }
      if (val.length >= 2 && new RegExp(`\\b${escapeRegex(val)}\\b`, 'i').test(desired)) {
        return true;
      }
      if (text.length >= 2 && new RegExp(`\\b${escapeRegex(text)}\\b`, 'i').test(desired)) {
        return true;
      }
      return false;
    });
    if (wordMatch) return wordMatch.value;
  }

  if (desired.length >= 3) {
    const partial = options.find((o) => {
      const text = (o.textContent ?? '').trim().toLowerCase();
      const val = o.value.trim().toLowerCase();
      return (val && val.includes(desired)) || (text && text.includes(desired));
    });
    if (partial) return partial.value;
  }

  if (select.required) {
    const firstValid = options.find((o) => !o.disabled && o.value.trim() !== '');
    if (firstValid) return firstValid.value;
  }

  return null;
}

function selectRadioGroup(group: ScannedRadioGroup, desiredRaw: string): string | null {
  const desired = desiredRaw.trim().toLowerCase();
  let match =
    group.radios.find((r) => r.value.trim().toLowerCase() === desired) ??
    group.radios.find((r) => r.label.trim().toLowerCase() === desired);

  if (!match && (desired === 'yes' || desired === 'true')) {
    match = group.radios.find((r) => {
      const txt = `${r.value} ${r.label}`.toLowerCase();
      return /\byes\b/.test(txt) || txt === 'true';
    });
  }

  if (!match && (desired === 'no' || desired === 'false')) {
    match = group.radios.find((r) => {
      const txt = `${r.value} ${r.label}`.toLowerCase();
      return /\bno\b/.test(txt) || txt === 'false';
    });
  }

  if (!match && desired.length > 0) {
    const desiredWordRe = new RegExp(`\\b${escapeRegex(desired)}\\b`, 'i');
    match = group.radios.find((r) => {
      const label = r.label.trim().toLowerCase();
      const val = r.value.trim().toLowerCase();
      return (val && desiredWordRe.test(val)) || (label && desiredWordRe.test(label));
    });
  }

  if (!match && desired.length >= 3) {
    match = group.radios.find((r) => {
      const label = r.label.trim().toLowerCase();
      const val = r.value.trim().toLowerCase();
      return (val && val.includes(desired)) || (label && label.includes(desired));
    });
  }

  if (!match && group.required && group.radios.length > 0) {
    match = group.radios[0];
  }

  if (match) {
    setNativeChecked(match.element, true);
    match.element.setAttribute('data-jobsright-filled', 'true');
    if (group.isKnockout) {
      match.element.setAttribute('data-jobsright-knockout', 'true');
    }
    return match.label || match.value;
  }

  return null;
}

export function attachResumeFile(
  fileInput: HTMLInputElement,
  resumeFile: ResumeFilePayload,
): boolean {
  try {
    const binary = atob(resumeFile.base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const file = new File([bytes], resumeFile.filename, {
      type: resumeFile.mimeType || 'application/pdf',
    });
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file);
    fileInput.files = dataTransfer.files;
    fileInput.dispatchEvent(new Event('input', { bubbles: true }));
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    fileInput.setAttribute('data-jobsright-filled', 'true');
    return (fileInput.files?.length ?? 0) > 0;
  } catch {
    return false;
  }
}

function toBooleanAnswer(value: string | boolean): boolean {
  if (typeof value === 'boolean') return value;
  const norm = value.trim().toLowerCase();
  return norm === 'yes' || norm === 'true' || norm === '1' || norm === 'y';
}

function isOpenEndedQuestion(label: string, el: HTMLElement): boolean {
  if (el instanceof HTMLTextAreaElement) return true;
  const norm = label.trim();
  if (norm.includes('?') && norm.length >= 25) return true;
  if (/what'?s\s+something|worked\s+really\s+hard|why\s+are\s+you|tell\s+us|describe\s+a|seeking\s+new|leave\s+your\s+last/i.test(norm)) {
    return true;
  }
  return false;
}

async function trySelectComboboxOption(
  input: HTMLInputElement,
  profile: ExtensionContextPayload['profile'],
): Promise<void> {
  const isCombo =
    input.getAttribute('role') === 'combobox' ||
    input.getAttribute('aria-autocomplete') !== null ||
    /start\s*typing/i.test(input.placeholder ?? '');
  if (!isCombo) return;

  input.focus();
  await new Promise((r) => setTimeout(r, 260));

  const candidates = [
    profile.location?.city,
    profile.location?.state,
    profile.location?.country,
  ]
    .filter((s): s is string => Boolean(s && s.trim()))
    .map((s) => s.toLowerCase());

  const options = Array.from(
    document.querySelectorAll<HTMLElement>('[role="option"], [role="listbox"] li, [class*="option"]'),
  ).filter((el) => isElementVisible(el) && (el.textContent ?? '').trim().length > 0);

  if (options.length === 0) return;

  const best =
    options.find((opt) => {
      const txt = (opt.textContent ?? '').toLowerCase();
      return candidates.some((c) => txt.includes(c));
    }) ?? options[0];

  best.click();
}

function fillYesNoButtonGroups(
  root: ParentNode,
  context: ExtensionContextPayload,
  pushField: (name: string) => void,
  pushKnockout: (question: string, answer: string) => void,
): void {
  // Match buttons, clickable labels, ARIA radios/buttons, and LinkedIn/Workday/Ashby selectable options
  const clickables = Array.from(
    root.querySelectorAll<HTMLElement>(
      'button, [role="radio"], [role="button"], label, [data-test-text-selectable-option__label]',
    ),
  ).filter((el) => {
    if (!isElementVisible(el)) return false;
    if (el instanceof HTMLButtonElement && el.disabled) return false;
    const txt = (el.textContent ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    return txt === 'yes' || txt === 'no';
  });

  const visitedContainers = new Set<Element>();

  for (const el of clickables) {
    const txt = (el.textContent ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (txt !== 'yes') continue;

    // Walk up 1-3 levels to find the smallest container holding both a "Yes" and a "No" option
    let groupContainer: HTMLElement | null = el.parentElement;
    let yesOption: HTMLElement | null = null;
    let noOption: HTMLElement | null = null;

    for (let depth = 0; depth < 3 && groupContainer; depth += 1) {
      const options = Array.from(
        groupContainer.querySelectorAll<HTMLElement>(
          'button, [role="radio"], [role="button"], label, [data-test-text-selectable-option__label]',
        ),
      ).filter((c) => isElementVisible(c) && !(c instanceof HTMLButtonElement && c.disabled));
      const y = options.find((c) => (c.textContent ?? '').replace(/\s+/g, ' ').trim().toLowerCase() === 'yes');
      const n = options.find((c) => (c.textContent ?? '').replace(/\s+/g, ' ').trim().toLowerCase() === 'no');
      if (y && n && y !== n) {
        yesOption = y;
        noOption = n;
        break;
      }
      groupContainer = groupContainer.parentElement;
    }

    if (!groupContainer || !yesOption || !noOption || visitedContainers.has(groupContainer)) {
      continue;
    }
    visitedContainers.add(groupContainer);

    const fieldContainer =
      groupContainer.closest('fieldset, [class*="field"], [class*="question"], [data-test-form-element], section') ??
      groupContainer.parentElement;
    const labelText = (
      fieldContainer?.querySelector('legend, label:not([for]), p, h3, h4, span[aria-hidden="true"], [class*="label"]')?.textContent ??
      fieldContainer?.textContent ??
      ''
    )
      .replace(/\b(yes|no)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 220);

    if (!labelText) continue;

    const resolved = resolveProfileAnswer(labelText, yesOption, context);
    let desired: 'yes' | 'no' | null = null;
    if (resolved.value !== null) {
      desired = toBooleanAnswer(resolved.value) ? 'yes' : 'no';
    } else if (/authorized\s*to\s*work\s*in\s*canada|legally\s*authorized.*canada/i.test(labelText)) {
      const inCanada =
        /canada/i.test(context.profile.location?.country || '') ||
        (context.profile.workCountries ?? []).some((c) => /canada/i.test(c));
      desired = inCanada ? 'yes' : 'no';
    } else if (/authorized\s*to\s*work|legally\s*authorized|eligible/i.test(labelText)) {
      desired = 'yes';
    } else if (/commut|on-?site|in-?person|relocat/i.test(labelText)) {
      desired = context.profile.willingToRelocate !== false ? 'yes' : 'no';
    } else if (/sponsor|visa/i.test(labelText)) {
      desired = context.profile.requiresSponsorship ? 'yes' : 'no';
    } else if (/18\s*years|of\s*legal\s*age/i.test(labelText)) {
      desired = 'yes';
    }

    if (!desired) continue;
    const targetEl = desired === 'yes' ? yesOption : noOption;
    targetEl.click();

    // If the clickable option is a <label> tied to a radio input, also check the underlying radio cleanly
    let linkedRadio: HTMLInputElement | null = null;
    if (targetEl instanceof HTMLLabelElement) {
      if (targetEl.htmlFor) {
        const byId = document.getElementById(targetEl.htmlFor);
        if (byId instanceof HTMLInputElement && byId.type === 'radio') linkedRadio = byId;
      }
      if (!linkedRadio) {
        linkedRadio = targetEl.querySelector<HTMLInputElement>('input[type="radio"]');
      }
    }
    if (linkedRadio && !linkedRadio.checked) {
      setNativeChecked(linkedRadio, true);
    }

    targetEl.setAttribute('data-jobsright-filled', 'true');
    targetEl.setAttribute('data-jobsright-knockout', 'true');
    pushKnockout(labelText, desired === 'yes' ? 'Yes' : 'No');
    pushField(resolved.fieldName || labelText);
  }
}

export async function fillCurrentStep(
  scan: AtsScanResult,
  context: ExtensionContextPayload,
  resumeFile: ResumeFilePayload | null,
  summary: FilledSummary,
): Promise<void> {
  const pushField = (name: string) => {
    if (name && !summary.filledFields.includes(name)) {
      summary.filledFields.push(name);
    }
  };

  const pushKnockout = (question: string, answer: string) => {
    const existing = summary.knockoutQuestions.find((q) => q.question === question);
    if (!existing) {
      summary.knockoutQuestions.push({ question, answer });
    }
  };

  for (const ctrl of scan.textControls) {
    const openEnded = isOpenEndedQuestion(ctrl.label, ctrl.element);
    const resolved = resolveProfileAnswer(ctrl.label, ctrl.element, context);
    let valueStr = resolved.value !== null ? String(resolved.value) : '';

    // For open-ended essay questions without a direct standard profile answer, draft via local Ollama
    if (
      openEnded &&
      (!resolved.fieldName || resolved.fieldName === 'summary') &&
      !/cover\s*letter/i.test(ctrl.label) &&
      ctrl.label.trim().length >= 20
    ) {
      try {
        const res = (await chrome.runtime.sendMessage({
          type: 'ANSWER_OPEN_QUESTION',
          jobId: context.job.id,
          question: ctrl.label,
        } satisfies ExtensionMessage)) as { ok?: boolean; answer?: string };
        if (res?.ok && res.answer) {
          valueStr = res.answer;
        }
      } catch {
        // Keep fallback valueStr
      }
    }

    if (!valueStr && ctrl.required) {
      if (ctrl.kind === 'select') {
        valueStr = '';
      } else if (ctrl.element instanceof HTMLInputElement && ctrl.element.type === 'number') {
        valueStr = String(context.profile.yearsOfExperience ?? 1);
      } else if (openEnded) {
        valueStr = context.profile.additionalInfo || context.tailoredResume.sections.summary;
      } else {
        valueStr = context.profile.fullName;
      }
    }

    if (ctrl.kind === 'select' && ctrl.element instanceof HTMLSelectElement) {
      const chosen = selectBestOption(ctrl.element, valueStr);
      if (chosen !== null) {
        setNativeInputValue(ctrl.element, chosen);
        ctrl.element.setAttribute('data-jobsright-filled', 'true');
        if (ctrl.isKnockout) {
          ctrl.element.setAttribute('data-jobsright-knockout', 'true');
          pushKnockout(ctrl.label, chosen);
        }
        pushField(resolved.fieldName || ctrl.label);
      }
      continue;
    }

    if (valueStr) {
      setNativeInputValue(ctrl.element, valueStr);
      if (ctrl.element instanceof HTMLInputElement) {
        await trySelectComboboxOption(ctrl.element, context.profile);
      }
      ctrl.element.setAttribute('data-jobsright-filled', 'true');
      if (ctrl.isKnockout) {
        ctrl.element.setAttribute('data-jobsright-knockout', 'true');
        pushKnockout(ctrl.label, valueStr);
      }
      pushField(resolved.fieldName || ctrl.label);
    }
  }

async function fillCustomDropdowns(
  root: ParentNode,
  context: ExtensionContextPayload,
  pushField: (name: string) => void,
  pushKnockout: (question: string, answer: string) => void,
): Promise<void> {
  const triggers = Array.from(
    root.querySelectorAll<HTMLElement>(
      '[role="combobox"], [aria-haspopup="listbox"], button[aria-expanded], [class*="select__control"], [class*="Select-control"]',
    ),
  ).filter((el) => {
    if (!isElementVisible(el)) return false;
    if (el instanceof HTMLSelectElement) return false;
    if (el.getAttribute('data-jobsright-filled') === 'true') return false;
    return true;
  });

  const findVisibleOptions = (): HTMLElement[] =>
    Array.from(
      document.querySelectorAll<HTMLElement>(
        '[role="option"], [role="listbox"] li, [role="listbox"] button, [class*="select__option"], [class*="Select-option"], [class*="dropdown"] li, [class*="menu"] [role="menuitem"]',
      ),
    ).filter((opt) => isElementVisible(opt) && (opt.textContent ?? '').trim().length > 0);

  const pickBestOptionEl = (options: HTMLElement[], desiredRaw: string): HTMLElement | null => {
    const desired = desiredRaw.trim().toLowerCase();
    if (!desired) return null;

    const exact = options.find((o) => (o.textContent ?? '').trim().toLowerCase() === desired);
    if (exact) return exact;

    if (desired === 'yes' || desired === 'true') {
      const yesOpt = options.find((o) => /^\s*yes\b/i.test(o.textContent ?? ''));
      if (yesOpt) return yesOpt;
    }
    if (desired === 'no' || desired === 'false') {
      const noOpt = options.find((o) => /^\s*no\b/i.test(o.textContent ?? ''));
      if (noOpt) return noOpt;
    }

    const tokens = desired
      .split(/[,\s/]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2);
    const partial = options.find((o) => {
      const txt = (o.textContent ?? '').toLowerCase();
      return txt.includes(desired) || tokens.some((t) => txt.includes(t));
    });
    return partial ?? null;
  };

  for (const trigger of triggers) {
    const container =
      trigger.closest('[class*="field"], [class*="question"], fieldset, section, label') ??
      trigger.parentElement?.parentElement ??
      trigger.parentElement;
    const labelText = (
      trigger.getAttribute('aria-label') ||
      container?.querySelector('label, legend, [class*="label"]')?.textContent ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200);

    if (!labelText) continue;

    const resolved = resolveProfileAnswer(labelText, trigger, context);
    const desired = resolved.value !== null ? String(resolved.value).trim() : '';
    if (!desired) continue;

    // Open the custom dropdown
    trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    trigger.click();

    const innerInput =
      trigger instanceof HTMLInputElement
        ? trigger
        : trigger.querySelector<HTMLInputElement>('input');
    if (innerInput && isElementVisible(innerInput)) {
      const searchHint = desired.split(',')[0].trim();
      setNativeInputValue(innerInput, searchHint);
    }

    // Wait briefly for React/Ashby/Workday listbox options to mount
    let options: HTMLElement[] = [];
    const deadline = Date.now() + 450;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 90));
      options = findVisibleOptions();
      if (options.length > 0) break;
    }

    const best = pickBestOptionEl(options, desired);
    if (best) {
      best.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      best.click();
      trigger.setAttribute('data-jobsright-filled', 'true');
      const chosenText = (best.textContent ?? '').trim();
      if (/authorized|sponsor|visa|citizen|disability|veteran|gender|race|reside/i.test(labelText)) {
        pushKnockout(labelText, chosenText);
      }
      pushField(resolved.fieldName || labelText);
      await new Promise((r) => setTimeout(r, 80));
    } else {
      // Close dropdown cleanly if no option matched
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    }
  }
}

  // Click modern React/Ashby Yes/No button-group toggles
  fillYesNoButtonGroups(scan.form ?? document, context, pushField, pushKnockout);

  // Open and select matching options in custom React / Ashby / Workday dropdown menus
  await fillCustomDropdowns(scan.form ?? document, context, pushField, pushKnockout);

  for (const group of scan.radioGroups) {
    const resolved = resolveProfileAnswer(group.label, group.radios[0]?.element, context);
    const desired =
      resolved.value !== null
        ? String(resolved.value)
        : group.isKnockout
          ? 'Yes'
          : '';
    if (!desired && !group.required) continue;

    const chosen = selectRadioGroup(group, desired);
    if (chosen !== null) {
      if (group.isKnockout) {
        pushKnockout(group.label, chosen);
      }
      pushField(resolved.fieldName || group.label || group.name);
    }
  }

  for (const cb of scan.checkboxes) {
    const resolved = resolveProfileAnswer(cb.label, cb.element, context);
    let desired: boolean | null = null;
    if (resolved.value !== null) {
      desired = toBooleanAnswer(resolved.value);
    } else if (
      cb.required ||
      /agree|consent|terms|privacy|certify|acknowledge|confirm/i.test(cb.label)
    ) {
      desired = true;
    }

    if (desired !== null) {
      setNativeChecked(cb.element, desired);
      cb.element.setAttribute('data-jobsright-filled', 'true');
      if (cb.isKnockout) {
        cb.element.setAttribute('data-jobsright-knockout', 'true');
        pushKnockout(cb.label, desired ? 'Checked' : 'Unchecked');
      }
      pushField(resolved.fieldName || cb.label);
    }
  }

  if (resumeFile && scan.fileInputs.length > 0) {
    for (const fileCtrl of scan.fileInputs) {
      const ok = attachResumeFile(fileCtrl.element, resumeFile);
      if (ok) {
        summary.resumeAttached = true;
        summary.resumeFilename = resumeFile.filename;
        pushField('resumeFile');
      }
    }
  }
}

export function getDomStepSignature(scan: AtsScanResult): string {
  const controlLabels = scan.textControls.map((c) => c.label).join('|');
  const radioLabels = scan.radioGroups.map((r) => r.label).join('|');
  const fileLabels = scan.fileInputs.map((f) => f.label).join('|');
  const hasSubmit = scan.submitButton ? '1' : '0';
  const hasNext = scan.nextButton ? '1' : '0';
  return `${window.location.href}::${scan.sections.join(',')}::${controlLabels}::${radioLabels}::${fileLabels}::${hasNext}:${hasSubmit}`;
}

export async function waitForStepTransition(
  previousSignature: string,
  previousNextButton: HTMLElement | null,
  timeoutMs = 3000,
): Promise<boolean> {
  const start = Date.now();
  const initialHref = window.location.href;
  while (Date.now() - start < timeoutMs) {
    await new Promise((r) => setTimeout(r, 100));
    if (window.location.href !== initialHref) {
      return true;
    }
    const nextScan = scanAtsPage();
    const nextSignature = getDomStepSignature(nextScan);
    const hasChanged =
      nextSignature !== previousSignature ||
      (previousNextButton !== null && !previousNextButton.isConnected);
    if (!hasChanged) {
      continue;
    }
    const hasVisibleControls =
      nextScan.hasAnyControls ||
      Array.from(
        document.querySelectorAll<HTMLElement>(
          'input:not([type="hidden"]), select, textarea, button',
        ),
      ).some(
        (el) =>
          !el.closest('#jobsright-review-banner') &&
          !(el as HTMLButtonElement | HTMLInputElement).disabled &&
          isElementVisible(el),
      );
    if (hasVisibleControls) {
      return true;
    }
  }
  return false;
}
