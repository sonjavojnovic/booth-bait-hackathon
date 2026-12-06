// Owner: S5 admin. Everything under /api/admin: stats, runs, settings, reset, CSV export and
// the join link. Every route needs the PIN in the x-admin-pin header, except POST public-url
// from the launch script on this machine (127.0.0.1, no tunnel header).
//
// Admin-only data lives in two extra tables created here (prize claim times and the replies of
// one-shot POSTs such as reset). Runtime settings live in the shared `settings` table and
// override config/event.json, also after a restart.
//
// Personal data: emails appear only in the PIN-protected runs/stats responses and the CSV.
// They are never logged (the runs route, whose ?q= may hold an email, logs warnings only)
// and never passed to notifyBoard (the board snapshot comes from db.ts and has no email).

import { timingSafeEqual } from 'node:crypto';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import {
  ADMIN_PIN_HEADER,
  PRESET_NAMES,
  QUIZ_TOPICS,
  ROUTES,
  TIERS,
  type AdminRunRow,
  type AdminSettings,
  type AdminStatsResponse,
  type AllowReplayResponse,
  type DeleteEmailsResponse,
  type BoardEntry,
  type PresetName,
  type QuizConfig,
  type QuizTopic,
  type Tier,
  type TierRule,
} from '@allnighter/shared';
import type { AppConfig } from '@allnighter/shared/config';
import { appState } from '../appState';
import { clientIp } from '../clientIp';
import {
  allowReplay,
  deleteAllEmails,
  getBoardData,
  getCurrentEvent,
  getDb,
  getRunRow,
  notifyBoard,
  toRun,
  type Db,
  type EventRow,
  type RunRow,
} from '../db';
import { sendError } from './run';

// ---- Routes and types ----
// TODO(S5): mirror of client/src/admin/types.ts; move both into shared/src/protocol.ts
// (see docs/CONTRACT_REQUESTS.md "Admin v2 routes and types").

export const ADMIN_ROUTES = {
  stats: ROUTES.adminStats,
  runs: '/api/admin/runs',
  hideRun: '/api/admin/run/:id/hide',
  claimRun: '/api/admin/run/:id/claim',
  settings: ROUTES.adminSettings,
  reset: ROUTES.adminReset,
  exportCsv: '/api/admin/export.csv',
  publicUrl: '/api/admin/public-url',
  deleteEmails: ROUTES.adminDeleteEmails,
  allowReplay: ROUTES.adminAllowReplay,
  // Older contract routes, kept so client/src/net/api.ts keeps working.
  claimPrizeLegacy: ROUTES.adminClaimPrize,
  hideRunLegacy: ROUTES.adminHideRun,
} as const;

export interface AdminRunDetails extends AdminRunRow {
  /** Personal data, admin only. null: older run, deleted emails or a released run. */
  email: string | null;
  /** First 6 characters of the run id, upper case. Staff search by it. */
  shortCode: string;
  preset: PresetName;
  heartsLost: number;
  misTaps: number;
  missedWindows: number;
  boosts: number;
  survivalMs: number;
  /** When the prize was handed out, or null. */
  claimedAt: number | null;
}

export interface RunsBucket {
  /** Start of the 15-minute slot (ms since epoch). */
  start: number;
  /** Runs started in this slot. */
  count: number;
}

export interface AdminStatsDetails extends AdminStatsResponse {
  eventStartedAt: number;
  /** Distinct nicknames (case ignored). */
  players: number;
  /** Over finished runs; 0 when there are none. */
  averageScore: number;
  averageFloor: number;
  /** 0..1: share of finished runs whose revival answer was correct. */
  revivalSuccessRate: number;
  /** 12 slots of 15 minutes, oldest first, the last one contains now. */
  runsPer15Min: RunsBucket[];
  /** Tonight's leader (the board's top[0]), or null. */
  leader: BoardEntry | null;
  activePreset: PresetName;
  joinUrl: string;
}

export interface PresetSummary {
  name: PresetName;
  maxHearts: number;
  maxRevivals: number;
  litChanceStart: number;
  litChancePerFloor: number;
  litChanceMax: number;
}

export interface TopicSummary {
  topic: QuizTopic;
  /** Questions with this topic in config/quiz.json. */
  questions: number;
}

export interface AdminSettingsDetails extends AdminSettings {
  tiers: Record<Tier, TierRule>;
  revivalTopics: QuizTopic[];
  presets: PresetSummary[];
  topics: TopicSummary[];
}

export interface SettingsUpdate {
  eventName?: string;
  activePreset?: PresetName;
  tiers?: Record<Tier, TierRule>;
  revivalTopics?: QuizTopic[];
  joinUrl?: string;
}

export interface ResetDetailsRequest {
  clientRunId: string;
  /** Name of the new event. Empty = keep the current name. */
  eventName?: string;
  /** Must equal the current event name: staff type it to confirm. */
  confirm: string;
}

export interface ResetDetailsResponse {
  eventId: number;
  eventName: string;
  archivedEventId: number;
}

// ---- Admin tables (created here, never dropped) ----

export function ensureAdminTables(db: Db): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS admin_prize_claims (
      run_id     TEXT PRIMARY KEY REFERENCES runs(id),
      claimed_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS admin_requests (
      client_run_id TEXT PRIMARY KEY,
      kind          TEXT    NOT NULL,
      response      TEXT    NOT NULL,
      created_at    INTEGER NOT NULL
    );
  `);
}

// ---- Settings table ----

export const SETTING_KEYS = {
  eventName: 'eventName',
  activePreset: 'activePreset',
  tiers: 'tiers',
  revivalTopics: 'revivalTopics',
} as const;

function readSetting(db: Db, key: string): unknown {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    { value: string } | undefined;
  if (!row) return undefined;
  try {
    return JSON.parse(row.value) as unknown;
  } catch {
    return undefined;
  }
}

function writeSetting(db: Db, key: string, value: unknown): void {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(key, JSON.stringify(value));
}

/** Settings stored by admin. Invalid stored values are ignored (the config file wins). */
export function readStoredSettings(db: Db, quiz: QuizConfig): SettingsUpdate {
  const stored: SettingsUpdate = {};
  for (const key of Object.values(SETTING_KEYS)) {
    const value = readSetting(db, key);
    if (value === undefined) continue;
    // Each key on its own, so one broken value does not drop the others.
    const parsed = parseSettingsUpdate({ [key]: value }, quiz);
    if (parsed.ok) Object.assign(stored, parsed.value);
  }
  return stored;
}

/** Copies stored settings over the loaded config, so they survive restarts. */
export function applyStoredSettings(db: Db, config: AppConfig): void {
  const stored = readStoredSettings(db, config.quiz);
  if (stored.eventName) config.event.eventName = stored.eventName;
  if (stored.activePreset) config.event.activePreset = stored.activePreset;
  if (stored.tiers) config.event.tiers = stored.tiers;
}

/**
 * Topics the revival question may come from (setting key `revivalTopics`).
 * For S4's quiz route: pick the question only from these. All topics when not set.
 */
export function getRevivalTopics(db: Db = getDb(), quiz: QuizConfig = appState.config.quiz) {
  return readStoredSettings(db, quiz).revivalTopics ?? [...QUIZ_TOPICS];
}

// ---- Validation (pure, tested) ----

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export const EVENT_NAME_MAX = 60;

export function parseEventName(value: unknown): Parsed<string> {
  const name = typeof value === 'string' ? value.trim() : '';
  if (name.length < 1 || name.length > EVENT_NAME_MAX) {
    return { ok: false, error: `Event name: 1-${EVENT_NAME_MAX} characters` };
  }
  return { ok: true, value: name };
}

function parseTiers(value: unknown): Parsed<Record<Tier, TierRule>> {
  if (!isObject(value)) return { ok: false, error: 'tiers must be an object' };
  const tiers = {} as Record<Tier, TierRule>;
  for (const tier of TIERS) {
    const rule = value[tier];
    if (!isObject(rule)) return { ok: false, error: `tiers.${tier} is missing` };
    const { minScore, minCorrect } = rule;
    if (typeof minScore !== 'number' || !Number.isInteger(minScore) || minScore < 0) {
      return { ok: false, error: `tiers.${tier}.minScore must be a whole number >= 0` };
    }
    if (minCorrect !== 0 && minCorrect !== 1) {
      return { ok: false, error: `tiers.${tier}.minCorrect must be 0 or 1` };
    }
    tiers[tier] = { minScore, minCorrect };
  }
  return { ok: true, value: tiers };
}

function parseRevivalTopics(value: unknown, quiz: QuizConfig): Parsed<QuizTopic[]> {
  if (!Array.isArray(value)) return { ok: false, error: 'revivalTopics must be a list' };
  const known = new Set<string>(QUIZ_TOPICS);
  if (!value.every((topic) => typeof topic === 'string' && known.has(topic))) {
    return { ok: false, error: `revivalTopics: only ${QUIZ_TOPICS.join(', ')}` };
  }
  const topics = QUIZ_TOPICS.filter((topic) => value.includes(topic));
  if (!quiz.questions.some((q) => topics.includes(q.topic))) {
    return { ok: false, error: 'Pick at least one topic that has questions' };
  }
  return { ok: true, value: topics };
}

/** '' clears the link. Otherwise an http(s) URL of at most 300 characters. */
export function parseJoinUrl(value: unknown): Parsed<string> {
  if (typeof value !== 'string') return { ok: false, error: 'url must be a string' };
  const url = value.trim();
  if (url === '') return { ok: true, value: '' };
  if (url.length > 300) return { ok: false, error: 'url is too long' };
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, error: 'url must start with https://' };
    }
  } catch {
    return { ok: false, error: 'url is not a valid link' };
  }
  return { ok: true, value: url };
}

/** Checks a settings update. Only the given fields are returned; unknown keys are ignored. */
export function parseSettingsUpdate(body: unknown, quiz: QuizConfig): Parsed<SettingsUpdate> {
  if (!isObject(body)) return { ok: false, error: 'Body must be a JSON object' };
  const update: SettingsUpdate = {};
  if (body.eventName !== undefined) {
    const name = parseEventName(body.eventName);
    if (!name.ok) return name;
    update.eventName = name.value;
  }
  if (body.activePreset !== undefined) {
    if (!PRESET_NAMES.includes(body.activePreset as PresetName)) {
      return { ok: false, error: `activePreset must be one of ${PRESET_NAMES.join(', ')}` };
    }
    update.activePreset = body.activePreset as PresetName;
  }
  if (body.tiers !== undefined) {
    const tiers = parseTiers(body.tiers);
    if (!tiers.ok) return tiers;
    update.tiers = tiers.value;
  }
  if (body.revivalTopics !== undefined) {
    const topics = parseRevivalTopics(body.revivalTopics, quiz);
    if (!topics.ok) return topics;
    update.revivalTopics = topics.value;
  }
  if (body.joinUrl !== undefined) {
    const url = parseJoinUrl(body.joinUrl);
    if (!url.ok) return url;
    update.joinUrl = url.value;
  }
  return { ok: true, value: update };
}

export function parseResetBody(body: unknown): Parsed<ResetDetailsRequest> {
  if (!isObject(body)) return { ok: false, error: 'Body must be a JSON object' };
  const { clientRunId, eventName, confirm } = body;
  if (typeof clientRunId !== 'string' || clientRunId.length < 1 || clientRunId.length > 64) {
    return { ok: false, error: 'clientRunId must be a string of 1-64 characters' };
  }
  if (typeof confirm !== 'string') {
    return { ok: false, error: 'Type the current event name to confirm' };
  }
  if (eventName !== undefined && typeof eventName !== 'string') {
    return { ok: false, error: 'eventName must be a string' };
  }
  return { ok: true, value: { clientRunId, eventName, confirm } };
}

function parseClientRunId(value: unknown): string | null {
  return typeof value === 'string' && value.length >= 1 && value.length <= 64 ? value : null;
}

export function parseClientRunIdAndRunId(
  body: unknown,
): Parsed<{ clientRunId: string; runId: string }> {
  if (!isObject(body)) return { ok: false, error: 'Body must be a JSON object' };
  const clientRunId = parseClientRunId(body.clientRunId);
  if (!clientRunId) return { ok: false, error: 'clientRunId must be a string of 1-64 characters' };
  if (typeof body.runId !== 'string' || body.runId.length === 0) {
    return { ok: false, error: 'runId is missing' };
  }
  return { ok: true, value: { clientRunId, runId: body.runId } };
}

/** Returns the clientRunId when staff typed DELETE exactly. */
export function parseDeleteEmailsBody(body: unknown): Parsed<string> {
  if (!isObject(body)) return { ok: false, error: 'Body must be a JSON object' };
  const clientRunId = parseClientRunId(body.clientRunId);
  if (!clientRunId) return { ok: false, error: 'clientRunId must be a string of 1-64 characters' };
  if (body.confirm !== 'DELETE') return { ok: false, error: 'Type DELETE to confirm' };
  return { ok: true, value: clientRunId };
}

// ---- PIN check ----

/** Constant-time compare, so the PIN cannot be guessed from response times. */
export function pinMatches(given: unknown, expected: string): boolean {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Wrong PINs allowed per IP before a short lockout. */
export const PIN_FAILURES_MAX = 10;
export const PIN_LOCKOUT_MS = 5 * 60_000;

/** Counts wrong PINs per IP. In memory on purpose: a restart simply forgets them. */
export class PinGuard {
  private readonly failures = new Map<string, { start: number; count: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  isLockedOut(ip: string): boolean {
    const entry = this.current(ip);
    return entry !== undefined && entry.count >= PIN_FAILURES_MAX;
  }

  recordFailure(ip: string): void {
    const entry = this.current(ip) ?? { start: this.now(), count: 0 };
    entry.count++;
    this.failures.set(ip, entry);
  }

  private current(ip: string): { start: number; count: number } | undefined {
    const entry = this.failures.get(ip);
    if (entry && this.now() - entry.start >= PIN_LOCKOUT_MS) {
      this.failures.delete(ip);
      return undefined;
    }
    return entry;
  }
}

const LOCAL_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * True for a request made on this machine directly (the launch script), not through the
 * Cloudflare tunnel (which adds CF-Connecting-IP) or another proxy (X-Forwarded-For).
 */
export function isDirectLocalRequest(request: FastifyRequest): boolean {
  const headers = request.headers;
  if (headers['cf-connecting-ip'] !== undefined) return false;
  if (headers['x-forwarded-for'] !== undefined) return false;
  return LOCAL_ADDRESSES.has(request.socket.remoteAddress ?? '');
}

declare module 'fastify' {
  interface FastifyContextConfig {
    /** The route also accepts direct local requests without the PIN. */
    localWithoutPin?: boolean;
  }
}

// ---- Stats ----

export const BUCKET_MS = 15 * 60_000;
export const BUCKET_COUNT = 12;

/** Counts start times into 12 slots of 15 minutes ending with the slot that contains `now`. */
export function bucketRuns(
  startTimes: number[],
  now: number,
  bucketMs = BUCKET_MS,
  count = BUCKET_COUNT,
): RunsBucket[] {
  const lastStart = Math.floor(now / bucketMs) * bucketMs;
  const firstStart = lastStart - (count - 1) * bucketMs;
  const buckets = Array.from({ length: count }, (_, i) => ({
    start: firstStart + i * bucketMs,
    count: 0,
  }));
  for (const time of startTimes) {
    const index = Math.floor((time - firstStart) / bucketMs);
    const bucket = buckets[index];
    if (bucket) bucket.count++;
  }
  return buckets;
}

function emptyTierRecord(): Record<Tier, number> {
  return { sticker: 0, badge: 0, plush: 0 };
}

interface EventTotals {
  totalRuns: number;
  players: number;
  finishedRuns: number;
  revivalsAnswered: number;
  averageScore: number | null;
  averageFloor: number | null;
  revivalSuccessRate: number | null;
}

function eventTotals(db: Db, eventId: number): EventTotals {
  return db
    .prepare(
      `SELECT COUNT(*) AS totalRuns,
              COUNT(DISTINCT COALESCE('email:' || email, 'nick:' || lower(nickname)))
                AS players,
              COALESCE(SUM(finished_at IS NOT NULL), 0) AS finishedRuns,
              COALESCE(SUM(finished_at IS NOT NULL AND revival_correct IS NOT NULL), 0)
                AS revivalsAnswered,
              AVG(CASE WHEN finished_at IS NOT NULL THEN score END) AS averageScore,
              AVG(CASE WHEN finished_at IS NOT NULL THEN floors END) AS averageFloor,
              AVG(CASE WHEN finished_at IS NOT NULL THEN (correct = 1) END) AS revivalSuccessRate
       FROM runs WHERE event_id = ?`,
    )
    .get(eventId) as EventTotals;
}

function tierTotals(db: Db, eventId: number) {
  const rows = db
    .prepare(
      `SELECT tier, COUNT(*) AS earned, SUM(prize_claimed) AS claimed
       FROM runs WHERE event_id = ? AND finished_at IS NOT NULL AND tier IS NOT NULL
       GROUP BY tier`,
    )
    .all(eventId) as { tier: Tier; earned: number; claimed: number }[];
  const tierCounts = emptyTierRecord();
  const prizesClaimed = emptyTierRecord();
  for (const row of rows) {
    if (!(row.tier in tierCounts)) continue;
    tierCounts[row.tier] = row.earned;
    prizesClaimed[row.tier] = row.claimed;
  }
  return { tierCounts, prizesClaimed };
}

function recentStartTimes(db: Db, eventId: number, since: number): number[] {
  const rows = db
    .prepare('SELECT started_at FROM runs WHERE event_id = ? AND started_at >= ?')
    .all(eventId, since) as { started_at: number }[];
  return rows.map((row) => row.started_at);
}

function round(value: number | null, digits: number): number {
  const factor = 10 ** digits;
  return value === null ? 0 : Math.round(value * factor) / factor;
}

export function buildStats(db: Db, now = Date.now()): AdminStatsDetails {
  const event = currentEvent(db, now);
  const totals = eventTotals(db, event.id);
  const since = now - BUCKET_COUNT * BUCKET_MS;
  return {
    eventId: event.id,
    eventName: event.name,
    eventStartedAt: event.started_at,
    totalRuns: totals.totalRuns,
    players: totals.players,
    finishedRuns: totals.finishedRuns,
    revivalsAnswered: totals.revivalsAnswered,
    averageScore: round(totals.averageScore, 0),
    averageFloor: round(totals.averageFloor, 1),
    revivalSuccessRate: round(totals.revivalSuccessRate, 3),
    ...tierTotals(db, event.id),
    runsPer15Min: bucketRuns(recentStartTimes(db, event.id, since), now),
    leader: getBoardData(event.id, db, { top: 1, recent: 0 }).top[0] ?? null,
    activePreset: appState.config.event.activePreset,
    joinUrl: appState.publicUrl,
    runs: listRuns(db, event.id, { limit: 20 }),
  };
}

// ---- Runs ----

export function shortCode(runId: string): string {
  return runId.slice(0, 6).toUpperCase();
}

type RunWithClaim = RunRow & { claimed_at: number | null };

function toAdminRun(row: RunWithClaim): AdminRunDetails {
  const run = toRun(row);
  return {
    runId: run.id,
    shortCode: shortCode(run.id),
    nickname: run.nickname,
    email: row.email,
    score: run.score,
    floors: run.floors,
    revivalCorrect: run.revivalCorrect,
    tier: run.tier,
    prizeClaimed: run.prizeClaimed,
    hidden: run.hidden,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    preset: row.preset,
    heartsLost: run.heartsLost,
    misTaps: run.misTaps,
    missedWindows: run.missedWindows,
    boosts: run.boosts,
    survivalMs: run.survivalMs,
    claimedAt: row.claimed_at,
  };
}

function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (char) => `\\${char}`);
}

const RUNS_WITH_CLAIM = `
  SELECT runs.*, admin_prize_claims.claimed_at AS claimed_at
  FROM runs LEFT JOIN admin_prize_claims ON admin_prize_claims.run_id = runs.id`;

/** 'winners': finished runs with a tier, plus the current leader (staff contact them). */
export type RunsFilter = 'all' | 'winners';

export function parseRunsFilter(value: unknown): RunsFilter {
  return value === 'winners' ? 'winners' : 'all';
}

export interface ListRunsOptions {
  /** Part of a nickname or email, or the start of a short code. */
  q?: string;
  filter?: RunsFilter;
  limit?: number;
}

/** Newest runs of an event, optionally searched and filtered. */
export function listRuns(db: Db, eventId: number, options: ListRunsOptions = {}) {
  const search = (options.q ?? '').trim().slice(0, 64);
  const winnersOnly = options.filter === 'winners' ? 1 : 0;
  const leaderId = winnersOnly
    ? (getBoardData(eventId, db, { top: 1, recent: 0 }).top[0]?.runId ?? '')
    : '';
  const rows = db
    .prepare(
      `${RUNS_WITH_CLAIM}
       WHERE runs.event_id = @eventId
         AND (@search = ''
              OR runs.nickname LIKE @contains ESCAPE '\\'
              OR runs.email LIKE @contains ESCAPE '\\'
              OR upper(substr(runs.id, 1, 6)) LIKE upper(@prefix) ESCAPE '\\')
         AND (@winnersOnly = 0
              OR (runs.finished_at IS NOT NULL AND (runs.tier IS NOT NULL OR runs.id = @leaderId)))
       ORDER BY runs.started_at DESC
       LIMIT @limit`,
    )
    .all({
      eventId,
      search,
      contains: `%${escapeLike(search)}%`,
      prefix: `${escapeLike(search)}%`,
      winnersOnly,
      leaderId,
      limit: options.limit ?? 100,
    }) as RunWithClaim[];
  return rows.map(toAdminRun);
}

function getAdminRun(db: Db, runId: string): AdminRunDetails | undefined {
  const row = db.prepare(`${RUNS_WITH_CLAIM} WHERE runs.id = ?`).get(runId) as
    RunWithClaim | undefined;
  return row ? toAdminRun(row) : undefined;
}

/** Hides or shows a run on the board. Returns undefined for an unknown run. */
export function setRunHidden(db: Db, runId: string, hidden: boolean) {
  const info = db.prepare('UPDATE runs SET hidden = ? WHERE id = ?').run(hidden ? 1 : 0, runId);
  if (info.changes === 0) return undefined;
  notifyBoard();
  return getAdminRun(db, runId);
}

export type ClaimResult =
  { ok: true; run: AdminRunDetails } | { ok: false; code: 'not_found' | 'conflict' };

/** Marks the prize as handed out (with the time) or takes the mark back. Finished runs only. */
export function setPrizeClaimed(db: Db, runId: string, claimed: boolean, now = Date.now()) {
  return db.transaction((): ClaimResult => {
    const row = getRunRow(runId, db);
    if (!row) return { ok: false, code: 'not_found' };
    if (row.finished_at === null) return { ok: false, code: 'conflict' };
    const wasClaimed = row.prize_claimed === 1;
    if (wasClaimed !== claimed) {
      db.prepare('UPDATE runs SET prize_claimed = ? WHERE id = ?').run(claimed ? 1 : 0, runId);
      db.prepare(
        `INSERT INTO admin_prize_claims (run_id, claimed_at) VALUES (?, ?)
         ON CONFLICT(run_id) DO UPDATE SET claimed_at = excluded.claimed_at`,
      ).run(runId, claimed ? now : null);
    }
    return { ok: true, run: getAdminRun(db, runId)! };
  })();
}

// ---- Events ----

function currentEvent(db: Db, now = Date.now()): EventRow {
  return getCurrentEvent(db, appState.config.event.eventName, now);
}

/** Archives the current event and starts a new one. Never deletes anything. */
export function resetEvent(db: Db, newName: string, now = Date.now()): ResetDetailsResponse {
  return db.transaction(() => {
    const old = currentEvent(db, now);
    db.prepare('UPDATE events SET archived_at = ? WHERE id = ?').run(now, old.id);
    const info = db
      .prepare('INSERT INTO events (name, started_at) VALUES (?, ?)')
      .run(newName, now);
    writeSetting(db, SETTING_KEYS.eventName, newName);
    return { eventId: Number(info.lastInsertRowid), eventName: newName, archivedEventId: old.id };
  })();
}

function storedReply<T>(db: Db, clientRunId: string, kind: string): T | undefined {
  const row = db
    .prepare('SELECT response FROM admin_requests WHERE client_run_id = ? AND kind = ?')
    .get(clientRunId, kind) as { response: string } | undefined;
  return row ? (JSON.parse(row.response) as T) : undefined;
}

function storeReply(db: Db, clientRunId: string, kind: string, response: unknown): void {
  db.prepare(
    `INSERT OR IGNORE INTO admin_requests (client_run_id, kind, response, created_at)
     VALUES (?, ?, ?, ?)`,
  ).run(clientRunId, kind, JSON.stringify(response), Date.now());
}

/** The current event name must be typed exactly (spaces around it and case are ignored). */
export function confirmMatches(typed: string, eventName: string): boolean {
  return typed.trim().toLowerCase() === eventName.trim().toLowerCase();
}

// ---- Settings ----

function presetSummaries(config: AppConfig): PresetSummary[] {
  return PRESET_NAMES.map((name) => {
    const p = config.game.presets[name];
    return {
      name,
      maxHearts: p.maxHearts,
      maxRevivals: p.maxRevivals,
      litChanceStart: p.litChanceStart,
      litChancePerFloor: p.litChancePerFloor,
      litChanceMax: p.litChanceMax,
    };
  });
}

function topicSummaries(quiz: QuizConfig): TopicSummary[] {
  return QUIZ_TOPICS.map((topic) => ({
    topic,
    questions: quiz.questions.filter((q) => q.topic === topic).length,
  }));
}

export function buildSettings(db: Db): AdminSettingsDetails {
  const config = appState.config;
  return {
    eventName: currentEvent(db).name,
    activePreset: config.event.activePreset,
    joinUrl: appState.publicUrl,
    tiers: config.event.tiers,
    revivalTopics: getRevivalTopics(db, config.quiz),
    presets: presetSummaries(config),
    topics: topicSummaries(config.quiz),
  };
}

/** Saves the update, applies it to new runs right away and refreshes the board if needed. */
export function applySettings(db: Db, update: SettingsUpdate): void {
  const event = appState.config.event;
  let boardChanged = false;
  db.transaction(() => {
    if (update.eventName !== undefined) {
      const current = currentEvent(db);
      db.prepare('UPDATE events SET name = ? WHERE id = ?').run(update.eventName, current.id);
      writeSetting(db, SETTING_KEYS.eventName, update.eventName);
      boardChanged ||= current.name !== update.eventName;
    }
    if (update.activePreset !== undefined) {
      writeSetting(db, SETTING_KEYS.activePreset, update.activePreset);
    }
    if (update.tiers !== undefined) writeSetting(db, SETTING_KEYS.tiers, update.tiers);
    if (update.revivalTopics !== undefined) {
      writeSetting(db, SETTING_KEYS.revivalTopics, update.revivalTopics);
    }
  })();
  if (update.eventName !== undefined) event.eventName = update.eventName;
  if (update.activePreset !== undefined) event.activePreset = update.activePreset;
  if (update.tiers !== undefined) event.tiers = update.tiers;
  if (update.joinUrl !== undefined) boardChanged ||= setJoinUrl(update.joinUrl);
  if (boardChanged) notifyBoard();
}

/** Runtime only: after a restart the link comes from PUBLIC_URL or the launch script again. */
function setJoinUrl(url: string): boolean {
  if (appState.publicUrl === url) return false;
  appState.publicUrl = url;
  return true;
}

// ---- CSV ----

const CSV_COLUMNS: Array<[string, (run: AdminRunDetails) => string | number | null]> = [
  ['run_id', (r) => r.runId],
  ['short_code', (r) => r.shortCode],
  ['nickname', (r) => r.nickname],
  ['email', (r) => r.email],
  ['started_at', (r) => new Date(r.startedAt).toISOString()],
  ['finished_at', (r) => (r.finishedAt === null ? '' : new Date(r.finishedAt).toISOString())],
  ['preset', (r) => r.preset],
  ['floors', (r) => r.floors],
  ['boosts', (r) => r.boosts],
  ['mis_taps', (r) => r.misTaps],
  ['missed_windows', (r) => r.missedWindows],
  ['hearts_lost', (r) => r.heartsLost],
  ['survival_s', (r) => Math.floor(r.survivalMs / 1000)],
  ['revival_correct', (r) => r.revivalCorrect],
  ['score', (r) => r.score],
  ['tier', (r) => r.tier],
  ['prize_claimed', (r) => (r.prizeClaimed ? 1 : 0)],
  ['claimed_at', (r) => (r.claimedAt === null ? '' : new Date(r.claimedAt).toISOString())],
  ['hidden', (r) => (r.hidden ? 1 : 0)],
];

/** One CSV cell. Quotes when needed and defuses spreadsheet formulas (=, +, -, @). */
export function csvCell(value: string | number | null): string {
  let text = value === null ? '' : String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function runsToCsv(runs: AdminRunDetails[]): string {
  const lines = [CSV_COLUMNS.map(([name]) => name).join(',')];
  for (const run of runs) lines.push(CSV_COLUMNS.map(([, get]) => csvCell(get(run))).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

function allRunsOldestFirst(db: Db, eventId: number): AdminRunDetails[] {
  const rows = db
    .prepare(`${RUNS_WITH_CLAIM} WHERE runs.event_id = ? ORDER BY runs.started_at ASC`)
    .all(eventId) as RunWithClaim[];
  return rows.map(toAdminRun);
}

function csvFileName(eventName: string, now: number): string {
  const safe = eventName.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'event';
  return `allnighter-${safe}-${new Date(now).toISOString().slice(0, 10)}.csv`;
}

// ---- Plugin ----

export interface AdminRoutesOptions {
  db?: Db;
  now?: () => number;
}

function parseBoolField(body: unknown, key: string): boolean | null {
  if (!isObject(body)) return null;
  const value = body[key];
  return typeof value === 'boolean' ? value : null;
}

function runIdFromBody(body: unknown): string | null {
  if (!isObject(body)) return null;
  return typeof body.runId === 'string' && body.runId.length > 0 ? body.runId : null;
}

const adminRoutes: FastifyPluginAsync<AdminRoutesOptions> = async (app, options) => {
  const db = (): Db => options.db ?? getDb();
  const now = options.now ?? Date.now;
  const guard = new PinGuard(now);

  ensureAdminTables(db());
  applyStoredSettings(db(), appState.config);

  // Encapsulated plugin: this hook runs only for the admin routes below.
  app.addHook('onRequest', async (request, reply) => {
    if (request.routeOptions.config.localWithoutPin && isDirectLocalRequest(request)) return;
    const ip = clientIp(request);
    if (guard.isLockedOut(ip)) {
      reply.header('retry-after', Math.ceil(PIN_LOCKOUT_MS / 1000));
      return sendError(reply, 429, 'unauthorized', 'Too many wrong PINs, wait 5 minutes');
    }
    if (!pinMatches(request.headers[ADMIN_PIN_HEADER], appState.config.event.adminPin)) {
      guard.recordFailure(ip);
      return sendError(reply, 401, 'unauthorized', 'Wrong or missing admin PIN');
    }
  });

  app.get(ADMIN_ROUTES.stats, async () => buildStats(db(), now()));

  // logLevel 'warn': Fastify logs each request URL at info level, and ?q= may hold an email.
  app.get<{ Querystring: { q?: string; filter?: string } }>(
    ADMIN_ROUTES.runs,
    { logLevel: 'warn' },
    async (request) => {
      const q = typeof request.query.q === 'string' ? request.query.q : '';
      const filter = parseRunsFilter(request.query.filter);
      return { runs: listRuns(db(), currentEvent(db(), now()).id, { q, filter }) };
    },
  );

  app.post(ADMIN_ROUTES.allowReplay, async (request, reply) => {
    const parsed = parseClientRunIdAndRunId(request.body);
    if (!parsed.ok) return sendError(reply, 400, 'bad_request', parsed.error);
    const { clientRunId, runId } = parsed.value;
    const repeated = storedReply<AllowReplayResponse>(db(), clientRunId, 'allow-replay');
    if (repeated) return repeated;
    if (!getRunRow(runId, db())) return sendError(reply, 404, 'not_found', 'Run not found');

    const response: AllowReplayResponse = db().transaction(() => {
      const result = { runId, released: allowReplay(runId, db()) };
      storeReply(db(), clientRunId, 'allow-replay', result);
      return result;
    })();
    request.log.info({ runId, released: response.released }, 'allow replay');
    return response;
  });

  app.post(ADMIN_ROUTES.deleteEmails, async (request, reply) => {
    const parsed = parseDeleteEmailsBody(request.body);
    if (!parsed.ok) return sendError(reply, 400, 'bad_request', parsed.error);
    const repeated = storedReply<DeleteEmailsResponse>(db(), parsed.value, 'delete-emails');
    if (repeated) return repeated;

    const response: DeleteEmailsResponse = db().transaction(() => {
      const result = { cleared: deleteAllEmails(db()) };
      storeReply(db(), parsed.value, 'delete-emails', result);
      return result;
    })();
    request.log.info({ cleared: response.cleared }, 'all emails deleted');
    return response;
  });

  const hide = (reply: FastifyReply, runId: string | null, hidden: boolean | null) => {
    if (!runId || hidden === null) {
      return sendError(reply, 400, 'bad_request', 'Send { clientRunId, hidden: true|false }');
    }
    const run = setRunHidden(db(), runId, hidden);
    if (!run) return sendError(reply, 404, 'not_found', 'Run not found');
    return run;
  };

  const claim = (reply: FastifyReply, runId: string | null, claimed: boolean | null) => {
    if (!runId || claimed === null) {
      return sendError(reply, 400, 'bad_request', 'Send { clientRunId, claimed: true|false }');
    }
    const result = setPrizeClaimed(db(), runId, claimed, now());
    if (result.ok) return result.run;
    if (result.code === 'not_found') return sendError(reply, 404, 'not_found', 'Run not found');
    return sendError(reply, 409, 'conflict', 'The run is not finished yet');
  };

  app.post<{ Params: { id: string } }>(ADMIN_ROUTES.hideRun, async (request, reply) =>
    hide(reply, request.params.id, parseBoolField(request.body, 'hidden')),
  );

  app.post<{ Params: { id: string } }>(ADMIN_ROUTES.claimRun, async (request, reply) =>
    claim(reply, request.params.id, parseBoolField(request.body, 'claimed')),
  );

  // Older contract routes (HideRunRequest / ClaimPrizeRequest in shared/src/protocol.ts).
  app.post(ADMIN_ROUTES.hideRunLegacy, async (request, reply) => {
    const run = await hide(
      reply,
      runIdFromBody(request.body),
      parseBoolField(request.body, 'hidden'),
    );
    return 'runId' in run ? { runId: run.runId, hidden: run.hidden } : run;
  });
  app.post(ADMIN_ROUTES.claimPrizeLegacy, async (request, reply) => {
    const run = await claim(reply, runIdFromBody(request.body), true);
    return 'runId' in run ? { runId: run.runId, tier: run.tier, prizeClaimed: true } : run;
  });

  app.get(ADMIN_ROUTES.settings, async () => buildSettings(db()));

  const updateSettings = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = parseSettingsUpdate(request.body, appState.config.quiz);
    if (!parsed.ok) return sendError(reply, 400, 'bad_request', parsed.error);
    applySettings(db(), parsed.value);
    request.log.info({ changed: Object.keys(parsed.value) }, 'admin settings changed');
    return buildSettings(db());
  };
  app.put(ADMIN_ROUTES.settings, updateSettings);
  app.post(ADMIN_ROUTES.settings, updateSettings); // contract: POST /api/admin/settings

  app.post(ADMIN_ROUTES.reset, async (request, reply) => {
    const parsed = parseResetBody(request.body);
    if (!parsed.ok) return sendError(reply, 400, 'bad_request', parsed.error);
    const { clientRunId, confirm } = parsed.value;
    const repeated = storedReply<ResetDetailsResponse>(db(), clientRunId, 'reset');
    if (repeated) return repeated;

    const current = currentEvent(db(), now());
    if (!confirmMatches(confirm, current.name)) {
      return sendError(reply, 400, 'bad_request', `Type "${current.name}" to confirm`);
    }
    const typedName = parsed.value.eventName?.trim() ?? '';
    const name = parseEventName(typedName === '' ? current.name : typedName);
    if (!name.ok) return sendError(reply, 400, 'bad_request', name.error);

    const result = db().transaction(() => {
      const created = resetEvent(db(), name.value, now());
      storeReply(db(), clientRunId, 'reset', created);
      return created;
    })();
    appState.config.event.eventName = result.eventName;
    notifyBoard();
    request.log.info({ archived: result.archivedEventId, eventId: result.eventId }, 'event reset');
    return result;
  });

  app.get(ADMIN_ROUTES.exportCsv, async (_request, reply) => {
    const event = currentEvent(db(), now());
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="${csvFileName(event.name, now())}"`)
      .send(runsToCsv(allRunsOldestFirst(db(), event.id)));
  });

  app.post(
    ADMIN_ROUTES.publicUrl,
    { config: { localWithoutPin: true } },
    async (request, reply) => {
      const url = parseJoinUrl(isObject(request.body) ? request.body.url : undefined);
      if (!url.ok) return sendError(reply, 400, 'bad_request', url.error);
      if (setJoinUrl(url.value)) {
        notifyBoard();
        request.log.info({ joinUrl: url.value }, 'join link changed');
      }
      return { joinUrl: appState.publicUrl };
    },
  );
};

export default adminRoutes;
