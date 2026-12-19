import type { AtsType } from '../../shared/types.js';
import { getControlLabelText, isElementVisible } from './dom-helpers.js';

export interface ScannedTextControl {
  kind: 'input' | 'textarea' | 'select';
  element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  label: string;
  required: boolean;
  isKnockout: boolean;
}

export interface ScannedRadioGroup {
  name: string;
  label: string;
  radios: Array<{ element: HTMLInputElement; label: string; value: string }>;
  required: boolean;
  isKnockout: boolean;
}

export interface ScannedCheckbox {
  element: HTMLInputElement;
  label: string;
  required: boolean;
  isKnockout: boolean;
}

export interface ScannedFileInput {
  element: HTMLInputElement;
  label: string;
  required: boolean;
}

export interface AtsScanResult {
  atsDetected: AtsType;
  form: HTMLFormElement | null;
  sections: string[];
  textControls: ScannedTextControl[];
  radioGroups: ScannedRadioGroup[];
  checkboxes: ScannedCheckbox[];
  fileInputs: ScannedFileInput[];
  nextButton: HTMLElement | null;
  submitButton: HTMLElement | null;
  hasAnyControls: boolean;
}

const KNOCKOUT_REGEX =
  /work\s*auth|authorized\s*to\s*work|legally\s*authorized|sponsor|visa|relocat|salary|compensation|desired\s*pay|years\s*of\s*experience|how\s*many\s*years|notice\s*period|willing\s*to|eligible|clearance/i;

export function detectAtsType(doc: Document = document, href: string = window.location.href): AtsType {
  const explicit = doc.querySelector<HTMLElement>('[data-ats]')?.getAttribute('data-ats')?.toLowerCase();
  if (
    explicit === 'greenhouse' ||
    explicit === 'lever' ||
    explicit === 'workday' ||
    explicit === 'ashby' ||
    explicit === 'icims' ||
    explicit === 'generic'
  ) {
    return explicit;
  }

  if (doc.querySelector('#application_form, .greenhouse-form, [data-greenhouse]')) {
    return 'greenhouse';
  }
  if (doc.querySelector('.application-form[data-lever], form.application-form, .lever-application')) {
    return 'lever';
  }
  if (
    doc.querySelector(
      '[data-automation-id], .workday-wizard, [data-workday], [data-uxi-widget-type]',
    )
  ) {
    return 'workday';
  }
  if (doc.querySelector('.ashby-application-form, [data-ashby]')) {
    return 'ashby';
  }
  if (doc.querySelector('#icims_content_wrapper, .iCIMS_MainWrapper, [data-icims]')) {
    return 'icims';
  }

  const lowerUrl = href.toLowerCase();
  if (lowerUrl.includes('greenhouse')) return 'greenhouse';
  if (lowerUrl.includes('lever')) return 'lever';
  if (lowerUrl.includes('workday')) return 'workday';
  if (lowerUrl.includes('ashby')) return 'ashby';
  if (lowerUrl.includes('icims')) return 'icims';

  return 'generic';
}

function isFileInputActive(el: HTMLInputElement): boolean {
  if (!el.isConnected || el.disabled) return false;
  if (el.closest('[hidden], [aria-hidden="true"]')) return false;
  // Walk ancestors up to body to ensure the enclosing wizard step/container is visible
  let parent: HTMLElement | null = el.parentElement;
  while (parent && parent !== document.body) {
    const style = window.getComputedStyle(parent);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
    parent = parent.parentElement;
  }
  return true;
}

function isKnockoutElement(el: HTMLElement, label: string): boolean {
  if (el.closest('[data-knockout]') || el.hasAttribute('data-knockout')) {
    return true;
  }
  return KNOCKOUT_REGEX.test(label);
}

function getButtonText(btn: HTMLElement): string {
  if (btn instanceof HTMLInputElement) {
    return (btn.value || btn.getAttribute('aria-label') || '').trim();
  }
  return (
    btn.textContent ||
    btn.getAttribute('aria-label') ||
    btn.getAttribute('data-automation-id') ||
    ''
  )
    .replace(/\s+/g, ' ')
    .trim();
}

const ATS_FORM_PRIORITY_SELECTORS = [
  '#application_form',
  'form.application-form',
  'form.ashby-application-form',
  'form[data-ats]',
  '#icims_content_wrapper form',
];

function selectTargetForm(): HTMLFormElement | null {
  for (const selector of ATS_FORM_PRIORITY_SELECTORS) {
    const candidate = document.querySelector<HTMLFormElement>(selector);
    if (candidate) {
      return candidate;
    }
  }

  const allForms = Array.from(document.querySelectorAll<HTMLFormElement>('form'));
  return (
    allForms.find((f) => f.getAttribute('role')?.toLowerCase() !== 'search' && isElementVisible(f)) ??
    allForms.find((f) => f.getAttribute('role')?.toLowerCase() !== 'search') ??
    allForms[0] ??
    null
  );
}

export function scanAtsPage(): AtsScanResult {
  const atsDetected = detectAtsType();

  const form = selectTargetForm();

  const root: ParentNode = form ?? document.body ?? document;

  const sections: string[] = [];
  root
    .querySelectorAll<HTMLElement>('section, fieldset, [data-step], [data-section], h2, h3, legend')
    .forEach((sec) => {
      if (!isElementVisible(sec)) return;
      const heading =
        sec.matches('h2, h3, legend')
          ? sec.textContent?.trim()
          : sec.querySelector('h2, h3, legend, .section-title')?.textContent?.trim() ||
            sec.getAttribute('data-section') ||
            sec.getAttribute('aria-label');
      if (heading && !sections.includes(heading)) {
        sections.push(heading);
      }
    });

  const textControls: ScannedTextControl[] = [];
  const radioMap = new Map<string, ScannedRadioGroup>();
  const checkboxes: ScannedCheckbox[] = [];
  const fileInputs: ScannedFileInput[] = [];

  const inputs = Array.from(
    root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      'input, textarea, select',
    ),
  );

  for (const el of inputs) {
    if (el.disabled) continue;

    if (el instanceof HTMLInputElement && el.type === 'file') {
      if (isFileInputActive(el)) {
        fileInputs.push({
          element: el,
          label: getControlLabelText(el) || 'Resume Upload',
          required: el.required || el.getAttribute('aria-required') === 'true',
        });
      }
      continue;
    }

    if (
      el instanceof HTMLInputElement &&
      (el.type === 'hidden' || el.type === 'submit' || el.type === 'button' || el.type === 'reset')
    ) {
      continue;
    }

    if (!isElementVisible(el)) continue;

    if (el instanceof HTMLInputElement && el.type === 'radio') {
      const groupKey =
        el.name ||
        el.closest('[data-knockout], fieldset, [role="radiogroup"]')?.getAttribute('id') ||
        `radio_${radioMap.size}`;
      let group = radioMap.get(groupKey);
      if (!group) {
        const container = el.closest('[data-knockout], fieldset, [role="radiogroup"], .field, .form-group');
        const nonRadioLabel = container
          ? Array.from(container.querySelectorAll('label')).find(
              (l) => !l.querySelector('input[type="radio"]'),
            )
          : undefined;
        const containerLabel =
          container?.querySelector('legend, .question-label, label.question')?.textContent?.trim() ||
          nonRadioLabel?.textContent?.trim() ||
          container?.querySelector('p, span')?.textContent?.trim() ||
          container?.getAttribute('aria-label') ||
          groupKey;
        group = {
          name: groupKey,
          label: containerLabel,
          radios: [],
          required: el.required || el.getAttribute('aria-required') === 'true',
          isKnockout: isKnockoutElement(el, containerLabel),
        };
        radioMap.set(groupKey, group);
      }
      const escapedId = el.id
        ? typeof CSS !== 'undefined' && CSS.escape
          ? CSS.escape(el.id)
          : el.id
        : '';
      const optionLabel =
        el.closest('label')?.textContent?.trim() ||
        (escapedId ? document.querySelector(`label[for="${escapedId}"]`)?.textContent?.trim() : '') ||
        el.value;
      group.radios.push({
        element: el,
        label: optionLabel || el.value,
        value: el.value,
      });
      if (el.required) group.required = true;
      continue;
    }

    if (el instanceof HTMLInputElement && el.type === 'checkbox') {
      const label = getControlLabelText(el);
      checkboxes.push({
        element: el,
        label,
        required: el.required || el.getAttribute('aria-required') === 'true',
        isKnockout: isKnockoutElement(el, label),
      });
      continue;
    }

    const label = getControlLabelText(el);
    const kind =
      el instanceof HTMLTextAreaElement
        ? 'textarea'
        : el instanceof HTMLSelectElement
          ? 'select'
          : 'input';
    textControls.push({
      kind,
      element: el,
      label,
      required: el.required || el.getAttribute('aria-required') === 'true',
      isKnockout: isKnockoutElement(el, label),
    });
  }

  const buttons = Array.from(
    root.querySelectorAll<HTMLElement>(
      'button, input[type="submit"], input[type="button"], [role="button"]',
    ),
  ).filter((btn) => {
    if (!isElementVisible(btn)) return false;
    if ((btn as HTMLButtonElement | HTMLInputElement).disabled) return false;
    if (btn.closest('#jobsright-review-banner')) return false;
    return true;
  });

  let nextButton: HTMLElement | null = null;
  let submitButton: HTMLElement | null = null;

  for (const btn of buttons) {
    const text = getButtonText(btn).toLowerCase();
    const action = (btn.getAttribute('data-action') ?? '').toLowerCase();
    const autoId = (btn.getAttribute('data-automation-id') ?? '').toLowerCase();

    if (/^(back|previous|prev|cancel)$/.test(text) || action === 'back' || action === 'prev') {
      continue;
    }

    if (
      action === 'next' ||
      autoId.includes('next') ||
      /\b(next|continue|save & continue|save and continue|proceed)\b/.test(text)
    ) {
      if (!nextButton) nextButton = btn;
      continue;
    }

    if (
      action === 'submit' ||
      autoId.includes('submit') ||
      /\b(submit|apply|send application|complete application|finish)\b/.test(text) ||
      (btn instanceof HTMLButtonElement && btn.type === 'submit') ||
      (btn instanceof HTMLInputElement && btn.type === 'submit')
    ) {
      if (!submitButton) submitButton = btn;
    }
  }

  const radioGroups = Array.from(radioMap.values());
  const hasAnyControls =
    textControls.length > 0 ||
    radioGroups.length > 0 ||
    checkboxes.length > 0 ||
    fileInputs.length > 0 ||
    submitButton !== null ||
    nextButton !== null;

  return {
    atsDetected,
    form,
    sections,
    textControls,
    radioGroups,
    checkboxes,
    fileInputs,
    nextButton,
    submitButton,
    hasAnyControls,
  };
}
