// Owner: S3 server + board. POST /api/run/start and POST /api/run/:id/finish.

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import {
  heartsLostIsPlausible,
  maxPlausibleFloors,
  randomSeed,
  ROUTES,
  type ApiError,
  type DifficultyPreset,
  type FinishRunResponse,
  type StartRunResponse,
} from '@allnighter/shared';
import { activePreset, appState } from '../appState';
import { clientIp } from '../clientIp';
import {
  finalizeRun,
  finishRunOnce,
  getCurrentEvent,
  getDb,
  getRank,
  getRunRow,
  startRunOnce,
  type Db,
  type RunRow,
} from '../db';
import { parseEmail } from '../email';
import { paths } from '../paths';

export interface RunRoutesOptions {
  db?: Db;
  /** Server clock; tests pass a fake one. */
  now?: () => number;
  /** Overrides the rate limit from config/event.json (tests). */
  rateLimit?: RateLimitSettings;
}

// ---- Errors ----

export function sendError(
  reply: FastifyReply,
  status: number,
  code: ApiError['code'],
  error: string,
): FastifyReply {
  const body: ApiError = { error, code };
  return reply.code(status).send(body);
}

// ---- Rate limiting ----

/**
 * Fixed-window counter per key (client IP). Kept in memory on purpose: losing it on restart
 * is harmless. Many students share one eduroam / carrier NAT IP, so keep the limit generous.
 */
export class RateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();

  constructor(
    public max: number,
    public windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Changes the limit and forgets all counts. */
  configure(settings: RateLimitSettings): void {
    this.max = settings.maxRequests;
    this.windowMs = settings.windowMs;
    this.reset();
  }

  /** Counts one request. Returns 0 if allowed, otherwise ms until the window resets. */
  hit(key: string): number {
    const now = this.now();
    this.sweep(now);
    let window = this.windows.get(key);
    if (!window || now - window.start >= this.windowMs) {
      window = { start: now, count: 0 };
      this.windows.set(key, window);
    }
    window.count++;
    return window.count <= this.max ? 0 : window.start + this.windowMs - now;
  }

  reset(): void {
    this.windows.clear();
  }

  /** Drops expired windows so the map cannot grow without limit. */
  private sweep(now: number): void {
    if (this.windows.size < 5000) return;
    for (const [key, window] of this.windows) {
      if (now - window.start >= this.windowMs) this.windows.delete(key);
    }
  }
}

export interface RateLimitSettings {
  /** Requests allowed per client IP in one window. */
  maxRequests: number;
  windowMs: number;
}

/**
 * Generous on purpose: a whole eduroam network or carrier NAT can share one IP. A player makes
 * only a handful of requests per run, so 300 / 10 s still stops one stuck phone flooding us.
 */
export const DEFAULT_RATE_LIMIT: RateLimitSettings = { maxRequests: 300, windowMs: 10_000 };

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

/** Checks an optional `rateLimit` value from config; anything missing or invalid uses the default. */
export function parseRateLimitSettings(value: unknown): RateLimitSettings {
  const raw = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  return {
    maxRequests: isPositiveInteger(raw.maxRequests)
      ? raw.maxRequests
      : DEFAULT_RATE_LIMIT.maxRequests,
    windowMs: isPositiveInteger(raw.windowMs) ? raw.windowMs : DEFAULT_RATE_LIMIT.windowMs,
  };
}

/**
 * Reads `rateLimit: { maxRequests, windowMs }` from config/event.json.
 * TODO(S3): the shared zod schema drops this key, so it is read here directly until the
 * contract request in docs/CONTRACT_REQUESTS.md is applied; then use appState.config.event.
 */
export function readRateLimitSettings(configDir: string = paths.config): RateLimitSettings {
  try {
    const event: unknown = JSON.parse(readFileSync(join(configDir, 'event.json'), 'utf8'));
    return parseRateLimitSettings((event as { rateLimit?: unknown } | null)?.rateLimit);
  } catch {
    return { ...DEFAULT_RATE_LIMIT };
  }
}

/** One limiter shared by the run, board and WS routes, per client IP. Set up by runRoutes. */
export const apiRateLimiter = new RateLimiter(
  DEFAULT_RATE_LIMIT.maxRequests,
  DEFAULT_RATE_LIMIT.windowMs,
);

/** Fastify onRequest hook that applies apiRateLimiter. Add it to a plugin with addHook. */
export async function rateLimitHook(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const waitMs = apiRateLimiter.hit(clientIp(request));
  if (waitMs > 0) {
    reply.header('retry-after', Math.ceil(waitMs / 1000));
    // TODO(S3): ApiError has no 'rate_limited' code; see docs/CONTRACT_REQUESTS.md.
    await sendError(reply, 429, 'bad_request', 'Too many requests, please slow down');
  }
}

// ---- Validation (pure, tested in run.test.ts) ----

export const NICKNAME_PATTERN = /^[A-Za-z0-9_-]{3,12}$/;

/** Small, deliberately simple list. Admin can still hide a run from the board. */
const BLOCKED_WORDS = [
  'fuck',
  'shit',
  'cunt',
  'bitch',
  'nigg',
  'fag',
  'whore',
  'slut',
  'rape',
  'nazi',
  'hitler',
  'penis',
  'pussy',
  'cock',
  'dick',
  'porn',
  'kys',
];

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't' };

/** True if the nickname contains a blocked word, also with digits as letters ("sh1t"). */
export function isRudeNickname(nickname: string): boolean {
  const plain = nickname.toLowerCase().replace(/[_-]/g, '');
  const unleet = plain.replace(/[013457]/g, (digit) => LEET[digit] ?? digit);
  return BLOCKED_WORDS.some((word) => plain.includes(word) || unleet.includes(word));
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

function isObject(body: unknown): body is Record<string, unknown> {
  return typeof body === 'object' && body !== null;
}

function parseClientRunId(value: unknown): string | null {
  return typeof value === 'string' && value.length >= 1 && value.length <= 64 ? value : null;
}

export interface StartInput {
  clientRunId: string;
  nickname: string;
  /** Normalized (trimmed, lower case). Personal data: never log it. */
  email: string;
}

export const INVALID_EMAIL_MESSAGE = 'Please enter a valid email';
export const EMAIL_ALREADY_PLAYED_MESSAGE =
  'This email already played tonight. One run per person, thanks for playing! Come say hi at the booth.';

export function parseStartBody(body: unknown): Parsed<StartInput> {
  if (!isObject(body)) return { ok: false, error: 'Body must be a JSON object' };
  const clientRunId = parseClientRunId(body.clientRunId);
  if (!clientRunId) return { ok: false, error: 'clientRunId must be a string of 1-64 characters' };
  const nickname = typeof body.nickname === 'string' ? body.nickname.trim() : '';
  if (!NICKNAME_PATTERN.test(nickname)) {
    return { ok: false, error: 'Nickname: 3-12 letters, digits, _ or -' };
  }
  if (isRudeNickname(nickname)) return { ok: false, error: 'Please pick another nickname' };
  const email = parseEmail(body.email);
  if (!email) return { ok: false, error: INVALID_EMAIL_MESSAGE };
  return { ok: true, value: { clientRunId, nickname, email } };
}

export interface FinishInput {
  floors: number;
  boosts: number;
  misTaps: number;
  missedWindows: number;
  /** Active play time; the revival pause is excluded. */
  durationMs: number;
}

const FINISH_COUNTS = ['floors', 'boosts', 'misTaps', 'missedWindows'] as const;

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function parseFinishBody(body: unknown): Parsed<FinishInput> {
  if (!isObject(body)) return { ok: false, error: 'Body must be a JSON object' };
  if (!parseClientRunId(body.clientRunId)) {
    return { ok: false, error: 'clientRunId must be a string of 1-64 characters' };
  }
  for (const key of FINISH_COUNTS) {
    if (!isNonNegativeNumber(body[key]))
      return { ok: false, error: `${key} must be a number >= 0` };
  }
  if (!isNonNegativeNumber(body.durationMs)) {
    return { ok: false, error: 'durationMs must be a number >= 0' };
  }
  const count = (key: (typeof FINISH_COUNTS)[number]): number => Math.floor(body[key] as number);
  return {
    ok: true,
    value: {
      floors: count('floors'),
      boosts: count('boosts'),
      misTaps: count('misTaps'),
      missedWindows: count('missedWindows'),
      durationMs: Math.round(body.durationMs),
    },
  };
}

// ---- Plausibility ----

/** Network and clock slack added to the server's elapsed time. */
export const PLAUSIBILITY_SLACK_MS = 3000;
/** Extra floors allowed on top of maxPlausibleFloors (rounding, frame timing). */
export const PLAUSIBILITY_SLACK_FLOORS = 2;

/** A run whose play time is within this of maxRunMs ended on the time limit. */
export const TIME_LIMIT_SLACK_MS = 1000;

/** True when the run ended because the time limit was reached, not because hearts ran out. */
export function reachedTimeLimit(durationMs: number, preset: DifficultyPreset): boolean {
  return durationMs >= preset.maxRunMs - TIME_LIMIT_SLACK_MS;
}

/**
 * Hearts rule. A run normally ends at 0 hearts, so it lost between maxHearts and
 * maxHearts + heartsGranted. A run that reached the time limit may have hearts left,
 * so only the upper bound applies to it.
 */
export function heartsReason(
  heartsLost: number,
  durationMs: number,
  preset: DifficultyPreset,
  heartsGranted: number,
): string | null {
  const most = preset.maxHearts + heartsGranted;
  if (reachedTimeLimit(durationMs, preset)) {
    return heartsLost <= most ? null : `hearts lost ${heartsLost}, at most ${most}`;
  }
  if (heartsLostIsPlausible(heartsLost, preset.maxHearts, heartsGranted)) return null;
  return `hearts lost ${heartsLost}, expected ${preset.maxHearts}..${most} (time limit not reached)`;
}

/** Hearts a correct revival gave, from the server's own record (never from the client). */
export function heartsGrantedFor(run: RunRow, preset: DifficultyPreset): number {
  return Math.min(preset.maxRevivals, run.revival_correct === 1 ? 1 : 0);
}

/**
 * Returns a reason if the result cannot come from a real run, otherwise null.
 * `elapsedMs` is the server's own time since start (it includes the revival pause, so it is
 * always at least the active play time).
 */
export function implausibleReason(
  input: FinishInput,
  elapsedMs: number,
  preset: DifficultyPreset,
  heartsGranted: number,
): string | null {
  const allowedMs = elapsedMs + PLAUSIBILITY_SLACK_MS;
  const maxFloors = maxPlausibleFloors(allowedMs, preset) + PLAUSIBILITY_SLACK_FLOORS;
  if (input.floors > maxFloors) return `floors ${input.floors} > ${maxFloors} possible`;
  if (input.durationMs > allowedMs) return 'durationMs is longer than the run';
  if (input.durationMs > preset.maxRunMs + PLAUSIBILITY_SLACK_MS) {
    return 'durationMs is longer than maxRunMs';
  }
  const heartsLost = input.misTaps + input.missedWindows;
  return heartsReason(heartsLost, input.durationMs, preset, heartsGranted);
}

// ---- Responses ----

function toFinishResponse(row: RunRow, db: Db): FinishRunResponse {
  const rank = getRank(row, db);
  return {
    score: row.score,
    tier: row.tier,
    rank,
    isLeader: rank === 1,
    revivalCorrect: row.revival_correct,
    floors: row.floors,
    survivalMs: row.survival_ms,
  };
}

// ---- Routes ----

const runRoutes: FastifyPluginAsync<RunRoutesOptions> = async (app, options) => {
  const db = (): Db => options.db ?? getDb();
  const now = options.now ?? Date.now;

  const limit = options.rateLimit ?? readRateLimitSettings();
  apiRateLimiter.configure(limit);
  app.log.info({ rateLimit: limit }, 'rate limit per client IP');
  app.addHook('onRequest', rateLimitHook);

  app.post(ROUTES.runStart, async (request, reply) => {
    const parsed = parseStartBody(request.body);
    if (!parsed.ok) return sendError(reply, 400, 'bad_request', parsed.error);

    const startedAt = now();
    const event = getCurrentEvent(db(), appState.config.event.eventName, startedAt);
    const { name } = activePreset();
    const created = startRunOnce(
      {
        id: randomUUID(),
        clientRunId: parsed.value.clientRunId,
        eventId: event.id,
        nickname: parsed.value.nickname,
        seed: randomSeed(),
        startedAt,
        preset: name,
        email: parsed.value.email,
      },
      db(),
    );
    // Never log the email: the 409 body and log line carry no personal data.
    if (created.kind === 'emailTaken') {
      return sendError(reply, 409, 'email_already_played', EMAIL_ALREADY_PLAYED_MESSAGE);
    }
    const row = created.row;
    // A repeated start returns the stored run, including its original preset and seed.
    const response: StartRunResponse = {
      runId: row.id,
      seed: row.seed,
      presetName: row.preset,
      preset: appState.config.game.presets[row.preset],
      serverTime: startedAt,
    };
    return response;
  });

  app.post<{ Params: { id: string } }>(ROUTES.runFinish, async (request, reply) => {
    const parsed = parseFinishBody(request.body);
    if (!parsed.ok) return sendError(reply, 400, 'bad_request', parsed.error);

    const run = getRunRow(request.params.id, db());
    if (!run) return sendError(reply, 404, 'not_found', 'Run not found');
    // Idempotent: a repeated finish returns the stored result (rank is the current one).
    if (run.finished_at !== null) return toFinishResponse(run, db());

    const finishedAt = now();
    const preset = appState.config.game.presets[run.preset];
    const granted = heartsGrantedFor(run, preset);
    const reason = implausibleReason(parsed.value, finishedAt - run.started_at, preset, granted);
    if (reason) {
      request.log.warn({ runId: run.id, reason }, 'implausible run rejected');
      return sendError(reply, 422, 'implausible', 'This result is not possible');
    }

    const row = storeFinishedRun(run.id, parsed.value, finishedAt, db());
    if (!row) return sendError(reply, 404, 'not_found', 'Run not found');
    return toFinishResponse(row, db());
  });
};

/** Stores the summary and computes score + tier (finalizeRun) in one transaction. */
function storeFinishedRun(
  runId: string,
  input: FinishInput,
  finishedAt: number,
  db: Db,
): RunRow | undefined {
  return db.transaction(() => {
    const { durationMs, ...counts } = input;
    const result = { ...counts, heartsLost: input.misTaps + input.missedWindows };
    const stored = finishRunOnce(runId, { ...result, survivalMs: durationMs }, finishedAt, db);
    if (!stored) return undefined;
    finalizeRun(runId, db); // also notifies the board
    return getRunRow(runId, db);
  })();
}

export default runRoutes;
