// The game's two server calls, on top of client/src/net/api.ts.
// TODO(S6 booth): when api.ts has its retry queue, the local retry loop below can go.

import type { FinishRunRequest, FinishRunResponse, StartRunResponse } from '@allnighter/shared';
import { api, ApiRequestError } from '../net/api';

export type StartStatus = 'connecting' | 'retrying';

export interface StartAttempt {
  promise: Promise<StartRunResponse>;
  cancel(): void;
}

/** Backoff between retries: 1 s, 2 s, 4 s, then 5 s forever. */
export function retryDelayMs(attempt: number): number {
  return Math.min(5000, 1000 * 2 ** attempt);
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * POST /api/run/start, retried while the network or server is down (same clientRunId,
 * so the server makes one run). Rejects only for a non-retryable error such as a bad nickname.
 */
export function startRunWithRetry(
  nickname: string,
  clientRunId: string,
  onStatus: (status: StartStatus) => void,
): StartAttempt {
  let cancelled = false;
  const run = async (): Promise<StartRunResponse> => {
    for (let attempt = 0; ; attempt++) {
      onStatus(attempt === 0 ? 'connecting' : 'retrying');
      try {
        return await api.startRun({ clientRunId, nickname });
      } catch (error) {
        const local = await devLocalStart(error);
        if (local) return local;
        const retryable = !(error instanceof ApiRequestError) || error.retryable;
        if (!retryable || cancelled) throw error;
        await sleep(retryDelayMs(attempt));
        if (cancelled) throw new Error('cancelled', { cause: error });
      }
    }
  };
  return {
    promise: run(),
    cancel: () => {
      cancelled = true;
    },
  };
}

/**
 * DEV ONLY: while the server has no run routes yet (404), play a local run so the
 * intro -> game -> quiz flow can be tested. Never used in a production build.
 * TODO(S3 server): remove once /api/run/start is merged.
 */
async function devLocalStart(error: unknown): Promise<StartRunResponse | null> {
  if (!import.meta.env.DEV) return null;
  if (!(error instanceof ApiRequestError) || error.status !== 404) return null;
  const [{ randomSeed }, game] = await Promise.all([
    import('@allnighter/shared'),
    import('../../../config/game.json'),
  ]);
  console.warn('DEV: /api/run/start not found, playing a local run (TODO S3).');
  return {
    runId: `local-${Date.now()}`,
    seed: randomSeed(),
    presetName: 'normal',
    preset: game.default.presets.normal,
    serverTime: Date.now(),
  };
}

/**
 * POST /api/run/:id/finish. Never rejects: resolves to null on failure so the game can
 * move on to the quiz with the summary. Gives up waiting after `timeoutMs`.
 */
export async function finishRun(
  runId: string,
  body: FinishRunRequest,
  timeoutMs: number,
): Promise<FinishRunResponse | null> {
  const timeout = sleep(timeoutMs).then(() => null);
  const request = api.finishRun(runId, body).catch((error: unknown) => {
    console.warn('Finish request failed; the quiz gets the summary instead.', error);
    return null;
  });
  return Promise.race([request, timeout]);
}

/** Readable message for an error from startRunWithRetry(). */
export function startErrorMessage(error: unknown): string {
  if (error instanceof ApiRequestError && error.body?.error) return error.body.error;
  return 'Could not start. Try again.';
}
