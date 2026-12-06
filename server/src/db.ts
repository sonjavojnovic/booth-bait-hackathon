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
  burnouts: number;
  survival_ms: number;
  correct: number | null;
  score: number;
  tier: Tier | null;
  prize_claimed: number;
  hidden: number;
  preset: PresetName;
}

/** Each entry runs once, in order. Only ever append new entries; never edit old ones. */
const MIGRATIONS: string[] = [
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
    db.transaction(() => {
      db.exec(MIGRATIONS[version]!);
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
    insertRunIfNew: db.prepare(
      `INSERT INTO runs (id, client_run_id, event_id, nickname, seed, started_at, preset)
       VALUES (@id, @clientRunId, @eventId, @nickname, @seed, @startedAt, @preset)
       ON CONFLICT(client_run_id) DO NOTHING`,
    ),
    runById: db.prepare('SELECT * FROM runs WHERE id = ?'),
    runByClientRunId: db.prepare('SELECT * FROM runs WHERE client_run_id = ?'),
    finishRun: db.prepare(
      `UPDATE runs
       SET finished_at = @finishedAt, floors = @floors, burnouts = @burnouts,
           survival_ms = @survivalMs, score = @score
       WHERE id = @id AND finished_at IS NULL`,
    ),
    finalizeRun: db.prepare(
      `UPDATE runs SET correct = @correct, score = @score, tier = @tier
       WHERE id = @id AND correct IS NULL`,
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
    burnouts: row.burnouts,
    survivalMs: row.survival_ms,
    correct: row.correct,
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
}

/**
 * Inserts the run unless a run with the same clientRunId exists, then returns the stored row.
 * Calling it twice with the same clientRunId returns the first run (idempotent).
 */
export function createRunOnce(run: NewRun, db: Db = getDb()): RunRow {
  const s = stmts(db);
  s.insertRunIfNew.run(run);
  return s.runByClientRunId.get(run.clientRunId) as RunRow;
}

export interface RunResult {
  floors: number;
  burnouts: number;
  survivalMs: number;
  /** Score before the quiz bonus. */
  score: number;
}

/**
 * Stores the result of an unfinished run. If the run is already finished nothing changes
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
    readonly code: 'not_found' | 'conflict',
    message: string,
  ) {
    super(message);
  }
}

export interface FinalizeResult {
  runId: string;
  correct: number;
  /** Final score including the quiz bonus. */
  score: number;
  tier: Tier | null;
}

export interface ScoringConfig {
  game: GameConfig;
  event: Pick<EventConfig, 'tiers'>;
}

/**
 * Called by the quiz route: stores the number of correct answers and the final score and tier,
 * computed with shared/scoring.ts, in one transaction. Then tells the board to refresh.
 *
 * Idempotent: if the run already has a quiz result, the stored result is returned unchanged.
 * Throws RunStateError('not_found') for an unknown run and ('conflict') for an unfinished run.
 */
export function finalizeRun(
  runId: string,
  correct: number,
  db: Db = getDb(),
  config: ScoringConfig = appState.config,
): FinalizeResult {
  const { result, changed } = db.transaction(() => {
    const row = getRunRow(runId, db);
    if (!row) throw new RunStateError('not_found', 'Run not found');
    if (row.finished_at === null) throw new RunStateError('conflict', 'Run is not finished yet');
    if (row.correct !== null) return { result: toFinalizeResult(row), changed: false };

    const preset = config.game.presets[row.preset];
    const safeCorrect = Math.max(0, Math.floor(correct));
    const score = computeScore(
      {
        floors: row.floors,
        burnouts: row.burnouts,
        survivalMs: row.survival_ms,
        correct: safeCorrect,
      },
      preset,
    );
    const tier = computeTier(score, safeCorrect, config.event);
    stmts(db).finalizeRun.run({ id: runId, correct: safeCorrect, score, tier });
    return { result: { runId, correct: safeCorrect, score, tier }, changed: true };
  })();
  if (changed) notifyBoard();
  return result;
}

function toFinalizeResult(row: RunRow): FinalizeResult {
  return { runId: row.id, correct: row.correct ?? 0, score: row.score, tier: row.tier };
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
