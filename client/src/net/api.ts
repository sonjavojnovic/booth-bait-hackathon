// Typed fetch wrapper for the API in @allnighter/shared/protocol.
// Owner after S1: S6 booth.
//
// Built for weak mobile data:
// - every request times out after REQUEST_TIMEOUT_MS (status 0, like a network error);
// - idempotent POSTs (they carry clientRunId) retry a few times with backoff + jitter,
//   and wait for Retry-After on 429;
// - POST /api/run/:id/finish goes through a persistent outbox (localStorage): it is sent again
//   after a reload or when the signal returns, until the server answers. Calling finishRun
//   again for the same run joins the delivery already running instead of sending twice;
// - the start request is NOT queued either: it carries the player's email, which must never be
//   stored in localStorage (contract v3). It retries in memory only (postIdempotent), and a 409
//   (email_already_played) fails at once like every other 4xx, so the screen can show it;
// - the revival answer is NOT queued: it is only useful live (the revival screen gives up
//   after ~8 s);
// - netStatus.ts exposes online/offline + pending count for the screens.

import {
  ADMIN_PIN_HEADER,
  ROUTES,
  withId,
  type AdminSettingsResponse,
  type AdminStatsResponse,
  type ApiError,
  type BoardResponse,
  type ClaimPrizeRequest,
  type ClaimPrizeResponse,
  type FinishRunRequest,
  type FinishRunResponse,
  type HealthResponse,
  type HideRunRequest,
  type HideRunResponse,
  type ResetRequest,
  type ResetResponse,
  type RevivalAnswerRequest,
  type RevivalAnswerResponse,
  type RevivalQuestionResponse,
  type StartRunRequest,
  type StartRunResponse,
  type UpdateSettingsRequest,
  type UpdateSettingsResponse,
} from '@allnighter/shared';
import { backoffWithJitter, parseRetryAfter } from './backoff';
import { reportPending, reportReachable } from './netStatus';
import { createOutbox, type OutboxStorage } from './outbox';

/** Longest wait for one request (connect + answer). */
export const REQUEST_TIMEOUT_MS = 5_000;
/** Tries for an idempotent POST that is not queued (1 try + 2 retries). */
const POST_ATTEMPTS = 3;

/** Thrown for any non-2xx response. `status` 0 means a network error (offline, timeout). */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly body: ApiError | null,
    /** Wait requested by the server (Retry-After on 429/503), in ms. */
    readonly retryAfterMs?: number,
  ) {
    super(body?.error ?? `Request failed (${status})`);
  }

  /** True when retrying might help: network down, timeout, rate limit or server error. */
  get retryable(): boolean {
    return isRetryableStatus(this.status);
  }
}

export function isRetryableStatus(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

function isRetryableError(error: unknown): boolean {
  return !(error instanceof ApiRequestError) || error.retryable;
}

function retryAfterOf(error: unknown): number | undefined {
  return error instanceof ApiRequestError ? error.retryAfterMs : undefined;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Like sleep, but wakes up early when the phone comes back online. */
function sleepUntilOnline(ms: number): Promise<void> {
  if (typeof window === 'undefined') return sleep(ms);
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener('online', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    window.addEventListener('online', done);
  });
}

async function request<T>(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    let response: Response;
    let text: string;
    try {
      response = await fetch(path, {
        method,
        headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
        cache: 'no-store',
      });
      text = await response.text();
    } catch {
      reportReachable(false);
      throw new ApiRequestError(0, null);
    }
    reportReachable(true);
    const data = parseJson(text);
    if (!response.ok) {
      const retryAfter = parseRetryAfter(response.headers.get('retry-after'));
      throw new ApiRequestError(response.status, data as ApiError | null, retryAfter);
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** POST with a few quick retries. Only for bodies with a clientRunId (idempotent). */
async function postIdempotent<T>(
  path: string,
  body: { clientRunId: string },
  headers: Record<string, string> = {},
  attempts = POST_ATTEMPTS,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await request<T>('POST', path, body, headers);
    } catch (error) {
      if (!isRetryableError(error) || attempt >= attempts - 1) throw error;
      await sleepUntilOnline(retryAfterOf(error) ?? backoffWithJitter(attempt));
    }
  }
}

function browserStorage(): OutboxStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // Some privacy modes throw on access.
  }
}

const outbox = createOutbox({
  storage: browserStorage(),
  send: (path, body) => request('POST', path, body),
  isRetryable: isRetryableError,
  retryAfterMs: retryAfterOf,
  sleep: sleepUntilOnline,
  onSizeChange: reportPending,
});

/** Sends what is left from an earlier page load, and again whenever the signal returns. */
function startOutbox(): void {
  if (typeof window === 'undefined') return;
  reportPending(outbox.size());
  outbox.flush();
  window.addEventListener('online', () => outbox.flush());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') outbox.flush();
  });
}
startOutbox();

const adminHeaders = (pin: string) => ({ [ADMIN_PIN_HEADER]: pin });

export const api = {
  health: () => request<HealthResponse>('GET', ROUTES.health),

  startRun: (body: StartRunRequest) => postIdempotent<StartRunResponse>(ROUTES.runStart, body),
  /** Queued in the outbox: survives a lost signal and a page reload. */
  finishRun: (runId: string, body: FinishRunRequest) =>
    outbox.send<FinishRunResponse>(withId(ROUTES.runFinish, runId), body),
  getRevival: (runId: string) =>
    request<RevivalQuestionResponse>('GET', withId(ROUTES.runRevival, runId)),
  /** One try per call, never queued: the revival screen retries within its own ~8 s. */
  answerRevival: (runId: string, body: RevivalAnswerRequest) =>
    request<RevivalAnswerResponse>('POST', withId(ROUTES.runRevivalAnswer, runId), body),

  getBoard: () => request<BoardResponse>('GET', ROUTES.board),

  admin: {
    stats: (pin: string) =>
      request<AdminStatsResponse>('GET', ROUTES.adminStats, undefined, adminHeaders(pin)),
    getSettings: (pin: string) =>
      request<AdminSettingsResponse>('GET', ROUTES.adminSettings, undefined, adminHeaders(pin)),
    updateSettings: (pin: string, body: UpdateSettingsRequest) =>
      postIdempotent<UpdateSettingsResponse>(ROUTES.adminSettings, body, adminHeaders(pin)),
    reset: (pin: string, body: ResetRequest) =>
      postIdempotent<ResetResponse>(ROUTES.adminReset, body, adminHeaders(pin)),
    claimPrize: (pin: string, body: ClaimPrizeRequest) =>
      postIdempotent<ClaimPrizeResponse>(ROUTES.adminClaimPrize, body, adminHeaders(pin)),
    hideRun: (pin: string, body: HideRunRequest) =>
      postIdempotent<HideRunResponse>(ROUTES.adminHideRun, body, adminHeaders(pin)),
  },
};

/** URL for the board WebSocket, using the page's own host (works through the tunnel). */
export function boardSocketUrl(): string {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${location.host}${ROUTES.boardWs}`;
}
