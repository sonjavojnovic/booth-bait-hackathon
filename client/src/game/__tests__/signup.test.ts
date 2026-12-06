import type { StartRunResponse } from '@allnighter/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../../net/api';
import type { StartAttempt } from '../runApi';
import { saveNickname } from '../session';
import { canStart, checkEmail, EMAIL_MAX, startNotice, startSignup } from '../signup';

describe('checkEmail (same rules as the server)', () => {
  it('accepts simple emails and trims spaces around them', () => {
    expect(checkEmail('ada@example.com')).toEqual({ ok: true, value: 'ada@example.com' });
    expect(checkEmail('  Ada.L+tag@uni.ac.rs \n')).toEqual({
      ok: true,
      value: 'Ada.L+tag@uni.ac.rs',
    });
  });

  it('rejects empty, spaces, a missing or second @, and a domain without an inner dot', () => {
    for (const bad of [
      '',
      '   ',
      'ada',
      'ada@',
      '@example.com',
      'ada@example',
      'ada@.example.com',
      'ada@example.com.',
      'a da@example.com',
      'ada@exa mple.com',
      'ada@@example.com',
      'a@b@example.com',
    ]) {
      expect(checkEmail(bad).ok, bad).toBe(false);
    }
  });

  it('rejects emails longer than 254 characters', () => {
    const domain = '@example.com';
    expect(checkEmail('a'.repeat(EMAIL_MAX - domain.length) + domain).ok).toBe(true);
    expect(checkEmail('a'.repeat(EMAIL_MAX - domain.length + 1) + domain).ok).toBe(false);
  });

  it('gives a short message for the inline error', () => {
    const check = checkEmail('ada@example');
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.error.length).toBeLessThan(30);
  });
});

describe('canStart', () => {
  it('needs a valid nickname (3-12 characters) and a valid email', () => {
    expect(canStart('Ada', 'ada@example.com')).toBe(true);
    expect(canStart('Ad', 'ada@example.com')).toBe(false);
    expect(canStart('thirteen char', 'ada@example.com')).toBe(false);
    expect(canStart('Ada', 'ada@example')).toBe(false);
    expect(canStart('Ada', '')).toBe(false);
  });
});

describe('startNotice', () => {
  it('409 email_already_played: the server message as is, friendly, under the email', () => {
    const message = 'This email already played tonight. Come say hi at the booth!';
    const error = new ApiRequestError(409, { error: message, code: 'email_already_played' });
    expect(startNotice(error)).toEqual({ tone: 'friendly', field: 'email', message });
  });

  it('400: the server message under the email field, as an error', () => {
    const error = new ApiRequestError(400, { error: 'email is not valid', code: 'bad_request' });
    expect(startNotice(error)).toEqual({
      tone: 'error',
      field: 'email',
      message: 'email is not valid',
    });
  });

  it('a 409 with another code is not treated as "already played"', () => {
    const error = new ApiRequestError(409, { error: 'conflict', code: 'conflict' });
    expect(startNotice(error).tone).toBe('error');
  });

  it('anything else: a general message under the form', () => {
    expect(startNotice(new Error('boom'))).toEqual({
      tone: 'error',
      field: 'form',
      message: 'Could not start. Try again.',
    });
  });
});

/** A Storage double that records every write. */
function fakeStorage() {
  const data = new Map<string, string>();
  return {
    getItem: vi.fn((key: string) => data.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => void data.set(key, String(value))),
    removeItem: vi.fn((key: string) => void data.delete(key)),
    clear: vi.fn(() => data.clear()),
    key: vi.fn(() => null),
    get length() {
      return data.size;
    },
    data,
  };
}

describe('startSignup and personal data', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends the trimmed email, saves only the nickname, and never stores the email', async () => {
    const local = fakeStorage();
    const session = fakeStorage();
    vi.stubGlobal('localStorage', local);
    vi.stubGlobal('sessionStorage', session);
    const response = { runId: 'r1' } as StartRunResponse;
    const start = vi.fn((): StartAttempt => ({
      promise: Promise.resolve(response),
      cancel: () => {},
    }));

    const attempt = startSignup(
      { nickname: 'Ada', email: '  ada@example.com ' },
      'client-1',
      () => {},
      { start, saveNickname },
    );
    await expect(attempt.promise).resolves.toBe(response);

    expect(start).toHaveBeenCalledWith('Ada', 'ada@example.com', 'client-1', expect.any(Function));
    expect([...local.data.values()]).toEqual(['Ada']);
    for (const storage of [local, session]) {
      for (const [key, value] of storage.setItem.mock.calls) {
        expect(`${key} ${value}`).not.toMatch(/ada@example\.com/i);
      }
    }
    expect(session.setItem).not.toHaveBeenCalled();
  });
});
