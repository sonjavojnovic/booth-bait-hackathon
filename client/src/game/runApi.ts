// The game's server call (POST /api/run/start), on top of client/src/net/api.ts.
// The results screen (S4) sends POST /api/run/:id/finish.
// TODO(S6 booth): when api.ts has its retry queue, the local retry loop below can go.

import type { StartRunResponse } from '@allnighter/shared';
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
 * so the server makes one run). Rejects only for a non-retryable error such as a bad nickname
 * or email (400) or 409 email_already_played. The body lives in memory only: no outbox.
 */
export function startRunWithRetry(
  nickname: string,
  email: string,
  clientRunId: string,
  onStatus: (status: StartStatus) => void,
): StartAttempt {
  let cancelled = false;
  const run = async (): Promise<StartRunResponse> => {
    for (let attempt = 0; ; attempt++) {
      onStatus(attempt === 0 ? 'connecting' : 'retrying');
      try {
        return await api.startRun({ clientRunId, nickname, email });
      } catch (error) {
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

// Error messages for the form: startNotice() in signup.ts.
