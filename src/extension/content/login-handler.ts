import type { ExtensionMessage, PendingAutoFillEntry } from '../types.js';
import { isElementVisible, setNativeInputValue } from './dom-helpers.js';

export interface LoginFormElements {
  form: HTMLFormElement | null;
  usernameInput: HTMLInputElement;
  passwordInput: HTMLInputElement;
  submitButton: HTMLElement | null;
}

export function detectLoginForm(): LoginFormElements | null {
  const passwordInputs = Array.from(
    document.querySelectorAll<HTMLInputElement>('input[type="password"]'),
  ).filter((el) => !el.disabled && isElementVisible(el));

  if (passwordInputs.length === 0) {
    return null;
  }

  const passwordInput = passwordInputs[0];
  const form = passwordInput.closest('form');
  const scope: ParentNode = form ?? document;

  const candidateInputs = Array.from(
    scope.querySelectorAll<HTMLInputElement>(
      'input[type="email"], input[type="text"], input:not([type])',
    ),
  ).filter((el) => !el.disabled && el !== passwordInput && isElementVisible(el));

  const usernameInput =
    candidateInputs.find((el) => {
      const hint = [
        el.type,
        el.name,
        el.id,
        el.placeholder,
        el.getAttribute('autocomplete') ?? '',
        el.getAttribute('aria-label') ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return /user|email|login|account|identifier/.test(hint);
    }) ?? candidateInputs[0];

  if (!usernameInput) {
    return null;
  }

  const explicitSubmit = scope.querySelector<HTMLElement>(
    'button[type="submit"], input[type="submit"], button[data-action="login"]',
  );
  const submitButton =
    (explicitSubmit && isElementVisible(explicitSubmit) && !(explicitSubmit as HTMLButtonElement).disabled
      ? explicitSubmit
      : null) ??
    Array.from(scope.querySelectorAll<HTMLElement>('button')).find(
      (b) =>
        isElementVisible(b) &&
        !(b as HTMLButtonElement).disabled &&
        b.getAttribute('type') !== 'button' &&
        b.getAttribute('type') !== 'reset',
    ) ??
    Array.from(scope.querySelectorAll<HTMLElement>('button')).find(
      (b) => isElementVisible(b) && !(b as HTMLButtonElement).disabled,
    ) ??
    null;

  return {
    form,
    usernameInput,
    passwordInput,
    submitButton,
  };
}

export async function handleLoginGate(
  pendingEntry: PendingAutoFillEntry,
): Promise<{
  handled: boolean;
  submitted: boolean;
  error?: string;
}> {
  const loginForm = detectLoginForm();
  if (!loginForm) {
    return { handled: false, submitted: false };
  }

  // Prevent infinite retry loop if we already attempted login on this exact page
  if (pendingEntry.loginAttempted && pendingEntry.lastUrl === window.location.href) {
    return {
      handled: true,
      submitted: false,
      error: 'Login form still present after authentication attempt; verify credentials.',
    };
  }

  const credRes = (await chrome.runtime.sendMessage({
    type: 'GET_CREDENTIALS',
    url: window.location.href,
    hostname: window.location.hostname,
  } satisfies ExtensionMessage)) as {
    ok: boolean;
    site?: string;
    username?: string;
    password?: string;
    error?: string;
  };

  if (!credRes?.ok || !credRes.username || !credRes.password) {
    return {
      handled: true,
      submitted: false,
      error: credRes?.error ?? 'No credentials available for this login page',
    };
  }

  // Record login attempt in session state BEFORE triggering navigation
  await chrome.runtime
    .sendMessage({
      type: 'UPDATE_PENDING_STEP',
      loginAttempted: true,
      lastUrl: window.location.href,
    } satisfies ExtensionMessage)
    .catch(() => undefined);

  setNativeInputValue(loginForm.usernameInput, credRes.username);
  setNativeInputValue(loginForm.passwordInput, credRes.password);

  // Trigger submit without writing credentials to DOM attributes, storage, or logs
  if (loginForm.submitButton) {
    loginForm.submitButton.click();
  } else if (loginForm.form) {
    loginForm.form.requestSubmit();
  } else {
    return {
      handled: true,
      submitted: false,
      error: 'Login form has no submit control',
    };
  }

  return { handled: true, submitted: true };
}
