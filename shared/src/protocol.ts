// HTTP and WebSocket contract between client and server.
// FROZEN: request changes in docs/CONTRACT_REQUESTS.md.
// Contract v2 (hearts + revival), authorized change applied 2026-12-06.
//
// Idempotency: every POST body carries `clientRunId`. Sending the same request
// twice must return the same result and must not create a second row.
// For admin POSTs, `clientRunId` is a random id made per click (crypto.randomUUID()).

import type {
  BoardEntry,
  BoardSnapshot,
  DifficultyPreset,
  PresetName,
  Question,
  Tier,
} from './types';

/** URL patterns. Replace `:id` with withId() on the client. */
export const ROUTES = {
  health: '/api/health',
  runStart: '/api/run/start',
  runFinish: '/api/run/:id/finish',
  /** GET: the run's one revival question (without the answer). */
  runRevival: '/api/run/:id/revival',
  /** POST: answer the revival question. */
  runRevivalAnswer: '/api/run/:id/revival/answer',
  board: '/api/board',
  boardWs: '/ws/board',
  adminStats: '/api/admin/stats',
  adminSettings: '/api/admin/settings',
  adminReset: '/api/admin/reset',
  adminClaimPrize: '/api/admin/claim-prize',
  adminHideRun: '/api/admin/hide-run',
} as const;

/** withId('/api/run/:id/quiz', 'abc') === '/api/run/abc/quiz' */
export function withId(route: string, id: string): string {
  return route.replace(':id', encodeURIComponent(id));
}

/** Header that carries the admin PIN on every /api/admin/* request. */
export const ADMIN_PIN_HEADER = 'x-admin-pin';

/** Base for every POST body. */
export interface IdempotentBody {
  clientRunId: string;
}

/** Body of every non-2xx response. */
export interface ApiError {
  error: string;
  code: 'bad_request' | 'not_found' | 'implausible' | 'unauthorized' | 'conflict' | 'server_error';
}

export interface HealthResponse {
  ok: true;
}

// ---- POST /api/run/start ----

export interface StartRunRequest extends IdempotentBody {
  nickname: string;
}

export interface StartRunResponse {
  runId: string;
  /** Seed for the client's spawn pattern (see createRng in random.ts). */
  seed: number;
  presetName: PresetName;
  preset: DifficultyPreset;
  /** Server clock, so the client can show a correct countdown. */
  serverTime: number;
}

// ---- POST /api/run/:id/finish ----

/**
 * The end of the run. Raw numbers from the client; the server checks them against its own
 * clock and revival record, computes score and tier, and returns them.
 * Only the results screen sends it, retrying until it gets an answer (idempotent).
 */
export interface FinishRunRequest extends IdempotentBody {
  floors: number;
  /** Air boosts given (lit windows tapped). */
  boosts: number;
  /** Taps on windows that were not lit. */
  misTaps: number;
  /** Lit windows that scrolled out of the frame untapped. */
  missedWindows: number;
  /** Active play time in ms; the revival pause is excluded. */
  durationMs: number;
}

export interface FinishRunResponse {
  /** Final score (includes the revival bonus). */
  score: number;
  tier: Tier | null;
  /** 1-based place on the current event's board. */
  rank: number;
  /** rank === 1: currently tonight's top all-nighter. */
  isLeader: boolean;
  revivalCorrect: 0 | 1 | null;
  floors: number;
  /** Active play time the server stored (durationMs). */
  survivalMs: number;
}

// ---- GET /api/run/:id/revival ----

/** The run's revival question, without correctIndex or explain. Prefetch it at run start. */
export interface RevivalQuestionResponse {
  question: Question;
}

// ---- POST /api/run/:id/revival/answer ----

/** One answer per run; repeating it returns the first result. */
export interface RevivalAnswerRequest extends IdempotentBody {
  answerIndex: number;
}

export interface RevivalAnswerResponse {
  correct: boolean;
  correctIndex: number;
  explain?: string;
  /** 1 when correct: play continues with one more heart. */
  heartsGranted: 0 | 1;
}

// ---- GET /api/board ----

export type BoardResponse = BoardSnapshot;

// ---- WS /ws/board (server -> client only) ----

export type BoardServerMessage =
  /** Sent on connect and whenever the board changes a lot (reset, hide). */
  | { type: 'snapshot'; snapshot: BoardSnapshot }
  /** Sent when a run finishes or gets its final score. */
  | { type: 'runUpdate'; entry: BoardEntry };

// ---- /api/admin/* (all need the ADMIN_PIN_HEADER) ----

export interface AdminRunRow {
  runId: string;
  nickname: string;
  score: number;
  floors: number;
  revivalCorrect: 0 | 1 | null;
  tier: Tier | null;
  prizeClaimed: boolean;
  hidden: boolean;
  startedAt: number;
  finishedAt: number | null;
}

/** GET /api/admin/stats */
export interface AdminStatsResponse {
  eventId: number;
  eventName: string;
  totalRuns: number;
  finishedRuns: number;
  revivalsAnswered: number;
  tierCounts: Record<Tier, number>;
  prizesClaimed: Record<Tier, number>;
  /** Newest first. */
  runs: AdminRunRow[];
}

/** GET /api/admin/settings */
export interface AdminSettings {
  eventName: string;
  activePreset: PresetName;
  /** Public tunnel link shown on the board. */
  joinUrl: string;
}

export type AdminSettingsResponse = AdminSettings;

/** POST /api/admin/settings: only the given fields change. */
export interface UpdateSettingsRequest extends IdempotentBody, Partial<AdminSettings> {}

export type UpdateSettingsResponse = AdminSettings;

/** POST /api/admin/reset: archives the current event and starts a new one. */
export interface ResetRequest extends IdempotentBody {
  /** Defaults to the current event name. */
  eventName?: string;
}

export interface ResetResponse {
  eventId: number;
  eventName: string;
}

/** POST /api/admin/claim-prize */
export interface ClaimPrizeRequest extends IdempotentBody {
  runId: string;
}

export interface ClaimPrizeResponse {
  runId: string;
  tier: Tier | null;
  prizeClaimed: true;
}

/** POST /api/admin/hide-run: hides (or un-hides) a run from the board, e.g. a rude nickname. */
export interface HideRunRequest extends IdempotentBody {
  runId: string;
  hidden: boolean;
}

export interface HideRunResponse {
  runId: string;
  hidden: boolean;
}
