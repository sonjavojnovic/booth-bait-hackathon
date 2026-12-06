// SQLite access (better-sqlite3, WAL mode). Times are stored as ms since epoch.
// Every piece of game state lives here, so a server restart loses nothing.

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import {
  computeScore,
  computeTier,
  type BoardEntry,
  type EventConfig,
  type GameConfig,
  type PresetName,
  type Run,
  type Tier,
} from '@allnighter/shared';
import { appState } from './appState';
import { paths } from './paths';

export type Db = Database.Database;

export interface EventRow {
  id: number;
  name: string;
  started_at: number;
  archived_at: number | null;
}

/** A row of the `runs` table, exactly as SQLite returns it. */
export interface RunRow {
  id: string;
  client_run_id: string;
  event_id: number;
  nickname: string;
  seed: number;
  started_at: number;
  finished_at: number | null;
  floors: number;
  /** v1 column, no longer written (contract v2). */
  burnouts: number;
  survival_ms: number;
  /** Copy of revival_correct (NULL -> 0) made by finalizeRun. */
  correct: number | null;
  score: number;
  tier: Tier | null;
  prize_claimed: number;
  hidden: number;
  preset: PresetName;
  boosts: number;
  mis_taps: number;
  missed_windows: number;
  hearts_lost: number;
  revival_question_id: string | null;
  revival_answer: number | null;
  revival_correct: 0 | 1 | null;
  revival_answered_at: number | null;
  /**
   * Contract v3: normalized email (personal data), or NULL for older runs, deleted emails and
   * released runs. Only the admin session may show it; toRun and toBoardEntry never copy it.
   */
  email: string | null;
}

/** Columns added by contract v2 (hearts + revival). Nothing is dropped. */
const V2_COLUMNS: Record<string, string> = {
  boosts: 'INTEGER NOT NULL DEFAULT 0',
  mis_taps: 'INTEGER NOT NULL DEFAULT 0',
  missed_windows: 'INTEGER NOT NULL DEFAULT 0',
  hearts_lost: 'INTEGER NOT NULL DEFAULT 0',
  revival_question_id: 'TEXT',
  revival_answer: 'INTEGER',
  revival_correct: 'INTEGER',
  revival_answered_at: 'INTEGER',
};

/** Adds each missing column, so it is safe even if one was already added by hand. */
function addMissingColumns(db: Db, table: string, columns: Record<string, string>): void {
  const existing = new Set(
    (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name),
  );
  for (const [name, type] of Object.entries(columns)) {
    if (!existing.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
  }
}

/**
 * Each entry runs once, in order (tracked with PRAGMA user_version).
 * Only ever append new entries; never edit old ones.
 */
const MIGRATIONS: Array<string | ((db: Db) => void)> = [
  `
  CREATE TABLE events (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT    NOT NULL,
    started_at  INTEGER NOT NULL,
    archived_at INTEGER
  );

  CREATE TABLE runs (
    id            TEXT    PRIMARY KEY,
    client_run_id TEXT    NOT NULL UNIQUE,
    event_id      INTEGER NOT NULL REFERENCES events(id),
    nickname      TEXT    NOT NULL,
    seed          INTEGER NOT NULL,
    started_at    INTEGER NOT NULL,
    finished_at   INTEGER,
    floors        INTEGER NOT NULL DEFAULT 0,
    burnouts      INTEGER NOT NULL DEFAULT 0,
    survival_ms   INTEGER NOT NULL DEFAULT 0,
    correct       INTEGER,
    score         INTEGER NOT NULL DEFAULT 0,
    tier          TEXT,
    prize_claimed INTEGER NOT NULL DEFAULT 0,
    hidden        INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX runs_event_score ON runs(event_id, score DESC);

  CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // S3: remember which preset a run was started with, so the score is computed with the same
  // weights even if admin switches the preset mid-run. Index for the "recent runs" list.
  `
  ALTER TABLE runs ADD COLUMN preset TEXT NOT NULL DEFAULT 'normal';
  CREATE INDEX runs_event_finished ON runs(event_id, finished_at DESC);
  `,
  // Contract v2: hearts + revival. Additive only; the old burnouts column stays.
  (db) => addMissingColumns(db, 'runs', V2_COLUMNS),
  // Contract v3: one run per email per event. Existing rows keep email NULL. The partial
  // unique index is the race-safe backstop behind the checks in startRunOnce.
  (db) => {
    addMissingColumns(db, 'runs', { email: 'TEXT' });
    db.exec(
      `CREATE UNIQUE INDEX IF NOT EXISTS runs_event_email ON runs(event_id, email)
       WHERE email IS NOT NULL`,
    );
  },
];

/** Opens (and migrates) a database. Pass ':memory:' in tests. */
export function openDb(file: string): Db {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  migrate(db);
  return db;
}

function migrate(db: Db): void {
  const current = db.pragma('user_version', { simple: true }) as number;
  for (let version = current; version < MIGRATIONS.length; version++) {
    const migration = MIGRATIONS[version]!;
    db.transaction(() => {
      if (typeof migration === 'string') db.exec(migration);
      else migration(db);
      db.pragma(`user_version = ${version + 1}`);
    })();
  }
}

let shared: Db | undefined;

/** The app's database at data/allnighter.db, opened on first use. */
export function getDb(): Db {
  if (!shared) {
    mkdirSync(paths.data, { recursive: true });
    shared = openDb(join(paths.data, 'allnighter.db'));
  }
  return shared;
}

// ---- Prepared statements ----
// better-sqlite3 statements belong to one connection, so cache them per Db.

function prepareStatements(db: Db) {
  return {
    currentEvent: db.prepare(
      'SELECT * FROM events WHERE archived_at IS NULL ORDER BY id DESC LIMIT 1',
    ),
    insertEvent: db.prepare('INSERT INTO events (name, started_at) VALUES (?, ?)'),
    // No OR IGNORE / ON CONFLICT: that would also swallow an email clash silently.
    insertRun: db.prepare(
      `INSERT INTO runs (id, client_run_id, event_id, nickname, seed, started_at, preset, email)
       VALUES (@id, @clientRunId, @eventId, @nickname, @seed, @startedAt, @preset, @email)`,
    ),
    emailInEvent: db.prepare('SELECT 1 FROM runs WHERE event_id = ? AND email = ? LIMIT 1'),
    deleteAllEmails: db.prepare('UPDATE runs SET email = NULL WHERE email IS NOT NULL'),
    releaseEmail: db.prepare(
      'UPDATE runs SET email = NULL WHERE id = ? AND finished_at IS NULL AND email IS NOT NULL',
    ),
    runById: db.prepare('SELECT * FROM runs WHERE id = ?'),
    runByClientRunId: db.prepare('SELECT * FROM runs WHERE client_run_id = ?'),
    finishRun: db.prepare(
      `UPDATE runs
       SET finished_at = @finishedAt, floors = @floors, boosts = @boosts, mis_taps = @misTaps,
           missed_windows = @missedWindows, hearts_lost = @heartsLost, survival_ms = @survivalMs
       WHERE id = @id AND finished_at IS NULL`,
    ),
    finalizeRun: db.prepare(
      `UPDATE runs SET correct = @correct, score = @score, tier = @tier WHERE id = @id`,
    ),
    setRevivalQuestion: db.prepare(
      `UPDATE runs SET revival_question_id = ? WHERE id = ? AND revival_question_id IS NULL`,
    ),
    recordRevivalAnswer: db.prepare(
      `UPDATE runs
       SET revival_answer = @answer, revival_correct = @correct, revival_answered_at = @answeredAt
       WHERE id = @id AND revival_answered_at IS NULL AND finished_at IS NULL`,
    ),
    // Same order as topRuns: higher score first, earlier finish wins a tie.
    rankOf: db.prepare(
      `SELECT COUNT(*) + 1 AS rank FROM runs
       WHERE event_id = @eventId AND hidden = 0 AND finished_at IS NOT NULL AND id != @id
         AND (score > @score OR (score = @score AND finished_at < @finishedAt))`,
    ),
    topRuns: db.prepare(
      `SELECT * FROM runs
       WHERE event_id = ? AND hidden = 0 AND finished_at IS NOT NULL
       ORDER BY score DESC, finished_at ASC
       LIMIT ?`,
    ),
    recentRuns: db.prepare(
      `SELECT * FROM runs
       WHERE event_id = ? AND hidden = 0 AND finished_at IS NOT NULL
       ORDER BY finished_at DESC
       LIMIT ?`,
    ),
    eventCounts: db.prepare(
      `SELECT COUNT(*) AS totalRuns, COUNT(DISTINCT lower(nickname)) AS totalPlayers
       FROM runs WHERE event_id = ?`,
    ),
  };
}

type Statements = ReturnType<typeof prepareStatements>;
const statementCache = new WeakMap<Db, Statements>();

function stmts(db: Db): Statements {
  let cached = statementCache.get(db);
  if (!cached) {
    cached = prepareStatements(db);
    statementCache.set(db, cached);
  }
  return cached;
}

// ---- Events ----

/** The event that is not archived. Creates one named `defaultName` if there is none. */
export function getCurrentEvent(db: Db, defaultName: string, now = Date.now()): EventRow {
  const s = stmts(db);
  const row = s.currentEvent.get() as EventRow | undefined;
  if (row) return row;
  const info = s.insertEvent.run(defaultName, now);
  return {
    id: Number(info.lastInsertRowid),
    name: defaultName,
    started_at: now,
    archived_at: null,
  };
}

// ---- Runs ----

export function toRun(row: RunRow): Run {
  return {
    id: row.id,
    clientRunId: row.client_run_id,
    eventId: row.event_id,
    nickname: row.nickname,
    seed: row.seed,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    floors: row.floors,
    boosts: row.boosts,
    misTaps: row.mis_taps,
    missedWindows: row.missed_windows,
    heartsLost: row.hearts_lost,
    survivalMs: row.survival_ms,
    revivalCorrect: row.revival_correct,
    score: row.score,
    tier: row.tier,
    prizeClaimed: row.prize_claimed === 1,
    hidden: row.hidden === 1,
  };
}

export function getRunRow(runId: string, db: Db = getDb()): RunRow | undefined {
  return stmts(db).runById.get(runId) as RunRow | undefined;
}

/** The run with this id, or undefined. */
export function getRun(runId: string, db: Db = getDb()): Run | undefined {
  const row = getRunRow(runId, db);
  return row ? toRun(row) : undefined;
}

export interface NewRun {
  id: string;
  clientRunId: string;
  eventId: number;
  nickname: string;
  seed: number;
  startedAt: number;
  preset: PresetName;
  /** Normalized email (see email.ts). Omitted or null only in tests and older callers. */
  email?: string | null;
}

export type CreateRunResult = { kind: 'run'; row: RunRow } | { kind: 'emailTaken' };

function isUniqueError(error: unknown): error is Error & { code: string } {
  return (
    error instanceof Error && (error as { code?: unknown }).code === 'SQLITE_CONSTRAINT_UNIQUE'
  );
}

/**
 * Creates a run, in one transaction:
 * 1. a run with this clientRunId exists -> return it (idempotent retry, even if the email differs);
 * 2. else a run in this event already has this email -> emailTaken;
 * 3. else insert and return the new row.
 * The unique index runs_event_email backs up step 2 if two connections race.
 */
export function startRunOnce(run: NewRun, db: Db = getDb()): CreateRunResult {
  const s = stmts(db);
  return db.transaction((): CreateRunResult => {
    const existing = s.runByClientRunId.get(run.clientRunId) as RunRow | undefined;
    if (existing) return { kind: 'run', row: existing };
    const email = run.email ?? null;
    if (email !== null && s.emailInEvent.get(run.eventId, email)) return { kind: 'emailTaken' };
    try {
      s.insertRun.run({ ...run, email });
    } catch (error) {
      if (!isUniqueError(error)) throw error;
      if (error.message.includes('runs.email')) return { kind: 'emailTaken' };
      const raced = s.runByClientRunId.get(run.clientRunId) as RunRow | undefined;
      if (raced) return { kind: 'run', row: raced };
      throw error;
    }
    return { kind: 'run', row: s.runByClientRunId.get(run.clientRunId) as RunRow };
  })();
}

/**
 * startRunOnce for callers that expect a row (tests of other sessions create runs without an
 * email this way). Throws RunStateError('conflict') if the email already played.
 */
export function createRunOnce(run: NewRun, db: Db = getDb()): RunRow {
  const result = startRunOnce(run, db);
  if (result.kind === 'emailTaken') {
    throw new RunStateError('conflict', 'This email already played in this event');
  }
  return result.row;
}

// ---- Personal data (called by the admin session in server/src/routes/admin.ts) ----

/** Sets every stored email to NULL, in every event. Returns the number of runs changed. */
export function deleteAllEmails(db: Db = getDb()): number {
  return stmts(db).deleteAllEmails.run().changes;
}

/**
 * Frees the email of an unfinished run (a phone died mid-run), so that person can start again.
 * Finished runs keep their email because they may have a prize. Returns true if an email was
 * freed, false for an unknown or finished run or a run without an email.
 */
export function allowReplay(runId: string, db: Db = getDb()): boolean {
  return stmts(db).releaseEmail.run(runId).changes > 0;
}

/** What the finish route stores. Score and tier come later, from finalizeRun. */
export interface RunResult {
  floors: number;
  boosts: number;
  misTaps: number;
  missedWindows: number;
  heartsLost: number;
  /** Active play time (durationMs from the client). */
  survivalMs: number;
}

/**
 * Stores the summary of an unfinished run. If the run is already finished nothing changes
 * (idempotent). Returns the stored row, or undefined if the run does not exist.
 */
export function finishRunOnce(
  runId: string,
  result: RunResult,
  finishedAt: number,
  db: Db = getDb(),
): { row: RunRow; changed: boolean } | undefined {
  const s = stmts(db);
  const info = s.finishRun.run({ id: runId, finishedAt, ...result });
  const row = getRunRow(runId, db);
  return row ? { row, changed: info.changes > 0 } : undefined;
}

export class RunStateError extends Error {
  constructor(
    readonly code: 'not_found' | 'conflict' | 'finished',
    message: string,
  ) {
    super(message);
  }
}

export interface FinalizeResult {
  runId: string;
  /** 0 or 1: revival_correct with NULL counted as 0. */
  correct: number;
  /** Final score including the revival bonus. */
  score: number;
  tier: Tier | null;
}

export interface ScoringConfig {
  game: GameConfig;
  event: Pick<EventConfig, 'tiers'>;
}

/**
 * Called by the finish route after the summary is stored: copies revival_correct into correct
 * (NULL -> 0) and computes score and tier with shared/scoring.ts, in one transaction,
 * using the preset the run started with. Then tells the board to refresh.
 *
 * Idempotent: the inputs cannot change after finish, so a second call gives the same result.
 * Throws RunStateError('not_found') for an unknown run and ('conflict') for an unfinished run.
 */
export function finalizeRun(
  runId: string,
  db: Db = getDb(),
  config: ScoringConfig = appState.config,
): FinalizeResult {
  const { result, changed } = db.transaction(() => {
    const row = getRunRow(runId, db);
    if (!row) throw new RunStateError('not_found', 'Run not found');
    if (row.finished_at === null) throw new RunStateError('conflict', 'Run is not finished yet');

    const correct = row.revival_correct ?? 0;
    const preset = config.game.presets[row.preset];
    const score = computeScore(
      { floors: row.floors, survivalMs: row.survival_ms, revivalCorrect: row.revival_correct },
      preset,
    );
    const tier = computeTier(score, correct, config.event);
    const isSame = row.correct === correct && row.score === score && row.tier === tier;
    if (!isSame) stmts(db).finalizeRun.run({ id: runId, correct, score, tier });
    return { result: { runId, correct, score, tier }, changed: !isSame };
  })();
  if (changed) notifyBoard();
  return result;
}

/** 1-based place of a finished run on its event's board (hidden runs are not counted). */
export function getRank(row: RunRow, db: Db = getDb()): number {
  const found = stmts(db).rankOf.get({
    eventId: row.event_id,
    id: row.id,
    score: row.score,
    finishedAt: row.finished_at ?? row.started_at,
  }) as { rank: number };
  return found.rank;
}

// ---- Revival (used by the quiz session in server/src/routes/quiz.ts) ----

export interface RevivalRecord {
  questionId: string;
  /** The chosen option index, or null if not answered yet. */
  answer: number | null;
  correct: 0 | 1 | null;
  answeredAt: number | null;
}

function toRevivalRecord(row: RunRow): RevivalRecord | null {
  if (row.revival_question_id === null) return null;
  return {
    questionId: row.revival_question_id,
    answer: row.revival_answer,
    correct: row.revival_correct,
    answeredAt: row.revival_answered_at,
  };
}

/**
 * Picks the run's revival question once: sets it only if the run has none yet, so a
 * repeated GET (prefetch, reload) always gets the same question. Returns the stored id.
 */
export function setRevivalQuestion(runId: string, questionId: string, db: Db = getDb()): string {
  stmts(db).setRevivalQuestion.run(questionId, runId);
  const row = getRunRow(runId, db);
  if (!row) throw new RunStateError('not_found', 'Run not found');
  return row.revival_question_id!;
}

/** The run's revival question and answer, or null if no question was picked (or no run). */
export function getRevival(runId: string, db: Db = getDb()): RevivalRecord | null {
  const row = getRunRow(runId, db);
  return row ? toRevivalRecord(row) : null;
}

/**
 * Records the revival answer once (the route grades it; `correct` true grants +1 heart).
 * A repeated call returns the first record unchanged. Throws RunStateError: 'not_found',
 * 'finished' (the run already ended) or 'conflict' (no question was picked yet).
 */
export function recordRevivalAnswer(
  runId: string,
  answerIndex: number,
  correct: boolean,
  db: Db = getDb(),
  now: number = Date.now(),
): RevivalRecord {
  return db.transaction(() => {
    const row = getRunRow(runId, db);
    if (!row) throw new RunStateError('not_found', 'Run not found');
    if (row.finished_at !== null) throw new RunStateError('finished', 'Run is already finished');
    if (row.revival_question_id === null) {
      throw new RunStateError('conflict', 'No revival question for this run');
    }
    stmts(db).recordRevivalAnswer.run({
      id: runId,
      answer: answerIndex,
      correct: correct ? 1 : 0,
      answeredAt: now,
    });
    return toRevivalRecord(getRunRow(runId, db)!)!;
  })();
}

// ---- Board queries ----

export function toBoardEntry(row: RunRow): BoardEntry {
  return {
    runId: row.id,
    nickname: row.nickname,
    score: row.score,
    floors: row.floors,
    tier: row.tier,
    finishedAt: row.finished_at ?? row.started_at,
  };
}

export interface BoardData {
  top: BoardEntry[];
  recent: BoardEntry[];
  totalRuns: number;
  totalPlayers: number;
}

/** Top and recent finished, visible runs of one event plus counters. */
export function getBoardData(
  eventId: number,
  db: Db = getDb(),
  limits = { top: 10, recent: 5 },
): BoardData {
  const s = stmts(db);
  const top = (s.topRuns.all(eventId, limits.top) as RunRow[]).map(toBoardEntry);
  const recent = (s.recentRuns.all(eventId, limits.recent) as RunRow[]).map(toBoardEntry);
  const counts = s.eventCounts.get(eventId) as { totalRuns: number; totalPlayers: number };
  return { top, recent, totalRuns: counts.totalRuns, totalPlayers: counts.totalPlayers };
}

// ---- Board change notifications ----

type BoardListener = () => void;
const boardListeners = new Set<BoardListener>();

/** Subscribe to board changes (used by ws.ts). Returns an unsubscribe function. */
export function onBoardChange(listener: BoardListener): () => void {
  boardListeners.add(listener);
  return () => boardListeners.delete(listener);
}

/**
 * Tells every connected scoreboard to refresh (debounced in ws.ts).
 * Call it after anything that changes the board: a finished run, a quiz result,
 * a hidden run, an event reset or a new join link (appState.publicUrl).
 */
export function notifyBoard(): void {
  for (const listener of boardListeners) listener();
}
