// Sign-up before a run: nickname + email (contract v3, one run per email per event).
// Pure rules and the start call, so they are tested without a DOM. The form itself is in
// signupForm.ts.
//
// Personal data: the email is only held in memory and sent once in POST /api/run/start.
// It is never written to localStorage or sessionStorage (players may share a booth phone)
// and never logged. Only the nickname is remembered on the device.

import { ApiRequestError } from '../net/api';
import { startRunWithRetry, type StartAttempt, type StartStatus } from './runApi';
import { checkNickname, saveNickname } from './session';

/** Longest email the server accepts. */
export const EMAIL_MAX = 254;

export type EmailCheck = { ok: true; value: string } | { ok: false; error: string };

/**
 * The same simple rules as the server (server/src/email.ts): trimmed, at most 254 characters,
 * no spaces, exactly one '@' with something before it, and a domain with a dot inside it.
 * Returns the trimmed email; the server lower-cases it itself.
 */
export function checkEmail(raw: string): EmailCheck {
  const value = raw.trim();
  if (value.length === 0) return { ok: false, error: 'Enter your email' };
  if (value.length > EMAIL_MAX) return { ok: false, error: 'This email is too long' };
  if (/\s/.test(value)) return { ok: false, error: 'No spaces in the email' };
  const parts = value.split('@');
  if (parts.length !== 2) return { ok: false, error: 'An email has one @' };
  const [local, domain] = parts as [string, string];
  const domainOk = domain.includes('.') && !domain.startsWith('.') && !domain.endsWith('.');
  if (local.length === 0 || !domainOk) return { ok: false, error: 'Check your email' };
  return { ok: true, value };
}

/** START is enabled only when both fields are valid. */
export function canStart(nickname: string, email: string): boolean {
  return checkNickname(nickname).ok && checkEmail(email).ok;
}

/** A message shown on the form after a start that did not work. */
export interface FormNotice {
  /** 'friendly' is not an error (this email already played): calm colour, not red. */
  tone: 'friendly' | 'error';
  /** Where it is shown: under the email field or under the whole form. */
  field: 'email' | 'form';
  message: string;
}

const ALREADY_PLAYED = 'This email already played tonight. Thanks for playing!';

/** Maps an error from POST /api/run/start to what the form shows. */
export function startNotice(error: unknown): FormNotice {
  if (error instanceof ApiRequestError) {
    const message = error.body?.error;
    if (error.status === 409 && error.body?.code === 'email_already_played') {
      return { tone: 'friendly', field: 'email', message: message || ALREADY_PLAYED };
    }
    if (error.status === 400) {
      return { tone: 'error', field: 'email', message: message || 'Check your email' };
    }
    if (message) return { tone: 'error', field: 'form', message };
  }
  return { tone: 'error', field: 'form', message: 'Could not start. Try again.' };
}

export interface SignupInput {
  nickname: string;
  email: string;
}

/** What the start needs from outside; tests replace it with fakes. */
export interface SignupDeps {
  start: typeof startRunWithRetry;
  saveNickname: (nickname: string) => void;
}

const realDeps: SignupDeps = { start: startRunWithRetry, saveNickname };

/**
 * Saves the nickname (never the email) and sends POST /api/run/start with the trimmed email.
 * startRunWithRetry retries network errors with the same clientRunId and rejects on a
 * non-retryable answer such as 409 email_already_played or 400.
 */
export function startSignup(
  input: SignupInput,
  clientRunId: string,
  onStatus: (status: StartStatus) => void,
  deps: SignupDeps = realDeps,
): StartAttempt {
  deps.saveNickname(input.nickname);
  return deps.start(input.nickname, input.email.trim(), clientRunId, onStatus);
}
