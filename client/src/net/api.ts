// Typed fetch wrapper for the API in @allnighter/shared/protocol.
// Owner after S1: S6 booth.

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

/** Thrown for any non-2xx response. `status` 0 means a network error (offline, timeout). */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly body: ApiError | null,
  ) {
    super(body?.error ?? `Request failed (${status})`);
  }

  /** True when retrying might help (network down or server error). */
  get retryable(): boolean {
    return this.status === 0 || this.status >= 500;
  }
}

// TODO(S6 booth): failed retryable POSTs go into a retry queue here; screens show "Saving...".

async function request<T>(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiRequestError(0, null);
  }
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ApiRequestError(response.status, data as ApiError | null);
  return data as T;
}

const adminHeaders = (pin: string) => ({ [ADMIN_PIN_HEADER]: pin });

export const api = {
  health: () => request<HealthResponse>('GET', ROUTES.health),

  startRun: (body: StartRunRequest) => request<StartRunResponse>('POST', ROUTES.runStart, body),
  finishRun: (runId: string, body: FinishRunRequest) =>
    request<FinishRunResponse>('POST', withId(ROUTES.runFinish, runId), body),
  getRevival: (runId: string) =>
    request<RevivalQuestionResponse>('GET', withId(ROUTES.runRevival, runId)),
  answerRevival: (runId: string, body: RevivalAnswerRequest) =>
    request<RevivalAnswerResponse>('POST', withId(ROUTES.runRevivalAnswer, runId), body),

  getBoard: () => request<BoardResponse>('GET', ROUTES.board),

  admin: {
    stats: (pin: string) =>
      request<AdminStatsResponse>('GET', ROUTES.adminStats, undefined, adminHeaders(pin)),
    getSettings: (pin: string) =>
      request<AdminSettingsResponse>('GET', ROUTES.adminSettings, undefined, adminHeaders(pin)),
    updateSettings: (pin: string, body: UpdateSettingsRequest) =>
      request<UpdateSettingsResponse>('POST', ROUTES.adminSettings, body, adminHeaders(pin)),
    reset: (pin: string, body: ResetRequest) =>
      request<ResetResponse>('POST', ROUTES.adminReset, body, adminHeaders(pin)),
    claimPrize: (pin: string, body: ClaimPrizeRequest) =>
      request<ClaimPrizeResponse>('POST', ROUTES.adminClaimPrize, body, adminHeaders(pin)),
    hideRun: (pin: string, body: HideRunRequest) =>
      request<HideRunResponse>('POST', ROUTES.adminHideRun, body, adminHeaders(pin)),
  },
};

/** URL for the board WebSocket, using the page's own host (works through the tunnel). */
export function boardSocketUrl(): string {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${location.host}${ROUTES.boardWs}`;
}
