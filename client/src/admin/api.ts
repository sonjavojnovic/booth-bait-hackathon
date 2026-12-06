// Small fetch wrapper for /api/admin/*. Every request carries the PIN header.
// Admin runs on the booth laptop or a staff phone on good Wi-Fi, so there is no retry queue:
// a failed click shows an error and staff simply click again (all POSTs are idempotent).

import {
  ADMIN_PIN_HEADER,
  withId,
  type AllowReplayResponse,
  type ApiError,
  type DeleteEmailsResponse,
} from '@allnighter/shared';
import {
  ADMIN_API,
  type AdminRunDetails,
  type AdminSettingsDetails,
  type AdminStatsDetails,
  type ResetDetailsResponse,
  type RunsFilter,
  type SettingsUpdate,
} from './types';

export class AdminApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 10_000;

async function send(pin: string, method: string, path: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { [ADMIN_PIN_HEADER]: pin };
  if (body !== undefined) headers['content-type'] = 'application/json';
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new AdminApiError(0, 'No connection to the server');
  }
  if (!response.ok) {
    const error = (await response.json().catch(() => null)) as ApiError | null;
    throw new AdminApiError(response.status, error?.error ?? `Request failed (${response.status})`);
  }
  return response;
}

async function json<T>(pin: string, method: string, path: string, body?: unknown): Promise<T> {
  return (await (await send(pin, method, path, body)).json()) as T;
}

const clickId = (): string => crypto.randomUUID();

export function adminApi(pin: string) {
  return {
    stats: () => json<AdminStatsDetails>(pin, 'GET', ADMIN_API.stats),
    runs: (q: string, filter: RunsFilter) =>
      json<{ runs: AdminRunDetails[] }>(
        pin,
        'GET',
        `${ADMIN_API.runs}?${new URLSearchParams({ q, filter }).toString()}`,
      ),
    allowReplay: (runId: string) =>
      json<AllowReplayResponse>(pin, 'POST', ADMIN_API.allowReplay, {
        clientRunId: clickId(),
        runId,
      }),
    /** Sends what staff typed; the server only accepts DELETE. */
    deleteEmails: (clientRunId: string, confirm: string) =>
      json<DeleteEmailsResponse>(pin, 'POST', ADMIN_API.deleteEmails, { clientRunId, confirm }),
    hideRun: (runId: string, hidden: boolean) =>
      json<AdminRunDetails>(pin, 'POST', withId(ADMIN_API.hideRun, runId), {
        clientRunId: clickId(),
        hidden,
      }),
    claimRun: (runId: string, claimed: boolean) =>
      json<AdminRunDetails>(pin, 'POST', withId(ADMIN_API.claimRun, runId), {
        clientRunId: clickId(),
        claimed,
      }),
    settings: () => json<AdminSettingsDetails>(pin, 'GET', ADMIN_API.settings),
    saveSettings: (update: SettingsUpdate) =>
      json<AdminSettingsDetails>(pin, 'PUT', ADMIN_API.settings, {
        clientRunId: clickId(),
        ...update,
      }),
    reset: (clientRunId: string, eventName: string, confirm: string) =>
      json<ResetDetailsResponse>(pin, 'POST', ADMIN_API.reset, { clientRunId, eventName, confirm }),
    exportCsv: async (): Promise<{ blob: Blob; fileName: string }> => {
      const response = await send(pin, 'GET', ADMIN_API.exportCsv);
      const disposition = response.headers.get('content-disposition') ?? '';
      const fileName = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'allnighter-runs.csv';
      return { blob: await response.blob(), fileName };
    },
  };
}

export type AdminApi = ReturnType<typeof adminApi>;
