import type { StartRunResponse } from '@allnighter/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../../net/api';
import type { StartAttempt } from '../../game/runApi';
import { saveNickname } from '../../game/session';
import { startSignup, type SignupInput } from '../../game/signup';
import { createStorySession } from '../storySession';
import type { StoryState } from '../storyState';

/** A Storage double that records every write (as in game/__tests__/signup.test.ts). */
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

/** A mocked startRunWithRetry whose answer the test controls. */
function mockStart() {
  let resolve!: (res: StartRunResponse) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<StartRunResponse>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  const start = vi.fn((): StartAttempt => ({ promise, cancel: () => {} }));
  return { start, resolve, reject };
}

function sessionWith(start: ReturnType<typeof mockStart>['start']) {
  const changes: StoryState[] = [];
  const session = createStorySession({
    begin: (input: SignupInput) =>
      startSignup(input, 'client-1', () => {}, { start, saveNickname }).promise,
    onChange: (state) => changes.push(state),
  });
  session.dispatch({ type: 'tapRegister' });
  return { session, changes };
}

const input: SignupInput = { nickname: 'Ada', email: ' ada@example.com ' };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('story session', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('submitting twice quickly calls startRunWithRetry once', () => {
    const { start } = mockStart();
    const { session } = sessionWith(start);
    expect(session.submit(input)).toBe(true);
    expect(session.submit(input)).toBe(false);
    expect(start).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledWith('Ada', 'ada@example.com', 'client-1', expect.any(Function));
    expect(session.state.phase).toBe('kodeeEnter');
  });

  it('a 409 during the story returns to registration with the friendly message', async () => {
    const mock = mockStart();
    const { session } = sessionWith(mock.start);
    session.submit(input);
    session.dispatch({ type: 'kodeeArrived' });
    session.dispatch({ type: 'tap' });
    const message = 'This email already played tonight. Thanks for playing!';
    mock.reject(new ApiRequestError(409, { error: message, code: 'email_already_played' }));
    await flush();
    expect(session.state).toEqual({
      phase: 'registration',
      started: false,
      notice: { tone: 'friendly', field: 'email', message },
    });
    // A new submit after the failure is a new start.
    expect(session.submit(input)).toBe(true);
    expect(mock.start).toHaveBeenCalledTimes(2);
  });

  it('a successful start marks the story as started without skipping any step', async () => {
    const mock = mockStart();
    const { session } = sessionWith(mock.start);
    session.submit(input);
    mock.resolve({ runId: 'r1' } as StartRunResponse);
    await flush();
    expect(session.state).toMatchObject({ phase: 'kodeeEnter', started: true });
  });

  it('answers after dispose are ignored', async () => {
    const mock = mockStart();
    const { session, changes } = sessionWith(mock.start);
    session.submit(input);
    session.dispose();
    const before = changes.length;
    mock.reject(new ApiRequestError(400, { error: 'bad', code: 'bad_request' }));
    await flush();
    expect(changes.length).toBe(before);
  });

  it('never writes the email to localStorage or sessionStorage', async () => {
    const local = fakeStorage();
    const session = fakeStorage();
    vi.stubGlobal('localStorage', local);
    vi.stubGlobal('sessionStorage', session);
    const mock = mockStart();
    const story = sessionWith(mock.start).session;
    story.submit(input);
    mock.resolve({ runId: 'r1' } as StartRunResponse);
    await flush();

    expect([...local.data.values()]).toEqual(['Ada']);
    for (const storage of [local, session]) {
      for (const [key, value] of storage.setItem.mock.calls) {
        expect(`${key} ${value}`).not.toMatch(/ada@example\.com/i);
      }
    }
    expect(session.setItem).not.toHaveBeenCalled();
  });
});
