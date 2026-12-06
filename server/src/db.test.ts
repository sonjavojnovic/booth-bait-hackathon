import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import {
  allowReplay,
  createRunOnce,
  deleteAllEmails,
  finishRunOnce,
  getCurrentEvent,
  getRun,
  getRunRow,
  openDb,
  RunStateError,
  startRunOnce,
  type Db,
  type NewRun,
} from './db';

describe('db', () => {
  it('creates the tables', () => {
    const db = openDb(':memory:');
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((r) => (r as { name: string }).name);
    expect(tables).toEqual(expect.arrayContaining(['events', 'runs', 'settings']));
  });

  it('creates the current event once and then reuses it', () => {
    const db = openDb(':memory:');
    const first = getCurrentEvent(db, 'Test Event');
    const second = getCurrentEvent(db, 'Other Name');
    expect(second.id).toBe(first.id);
    expect(second.name).toBe('Test Event');
  });
});

// The schema exactly as migration 1 created it (S1), to test upgrading an old database file.
const V1_SCHEMA = `
  CREATE TABLE events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
    started_at INTEGER NOT NULL, archived_at INTEGER
  );
  CREATE TABLE runs (
    id TEXT PRIMARY KEY, client_run_id TEXT NOT NULL UNIQUE,
    event_id INTEGER NOT NULL REFERENCES events(id), nickname TEXT NOT NULL,
    seed INTEGER NOT NULL, started_at INTEGER NOT NULL, finished_at INTEGER,
    floors INTEGER NOT NULL DEFAULT 0, burnouts INTEGER NOT NULL DEFAULT 0,
    survival_ms INTEGER NOT NULL DEFAULT 0, correct INTEGER,
    score INTEGER NOT NULL DEFAULT 0, tier TEXT,
    prize_claimed INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX runs_event_score ON runs(event_id, score DESC);
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

describe('migrations', () => {
  it('upgrades a v1 database file without losing rows', () => {
    const dir = mkdtempSync(join(tmpdir(), 'allnighter-v1-'));
    const file = join(dir, 'old.db');
    try {
      const old = new Database(file);
      old.exec(V1_SCHEMA);
      old.prepare("INSERT INTO events (name, started_at) VALUES ('Old', 1)").run();
      old
        .prepare(
          `INSERT INTO runs (id, client_run_id, event_id, nickname, seed, started_at,
             finished_at, floors, burnouts, survival_ms, correct, score, tier)
           VALUES ('r1', 'c1', 1, 'veteran', 7, 1000, 61000, 42, 2, 60000, 3, 777, 'badge')`,
        )
        .run();
      old.pragma('user_version = 1');
      old.close();

      const db = openDb(file);
      expect(db.pragma('user_version', { simple: true })).toBe(4);
      const columns = (db.prepare('PRAGMA table_info(runs)').all() as { name: string }[]).map(
        (c) => c.name,
      );
      expect(columns).toEqual(
        expect.arrayContaining([
          'burnouts',
          'preset',
          'boosts',
          'mis_taps',
          'missed_windows',
          'hearts_lost',
          'revival_question_id',
          'revival_answer',
          'revival_correct',
          'revival_answered_at',
          'email',
        ]),
      );
      expect(getRun('r1', db)).toMatchObject({
        nickname: 'veteran',
        floors: 42,
        score: 777,
        tier: 'badge',
        boosts: 0,
        heartsLost: 0,
        revivalCorrect: null,
      });
      const oldBurnouts = db.prepare("SELECT burnouts FROM runs WHERE id = 'r1'").get();
      expect(oldBurnouts).toEqual({ burnouts: 2 });
      db.close();

      // Opening again runs nothing twice.
      const again = openDb(file);
      expect(again.pragma('user_version', { simple: true })).toBe(4);
      expect(getRun('r1', again)?.score).toBe(777);
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// A database as contract v2 left it (user_version 3): v1 schema plus migrations 2 and 3.
const V2_SCHEMA = `${V1_SCHEMA}
  ALTER TABLE runs ADD COLUMN preset TEXT NOT NULL DEFAULT 'normal';
  CREATE INDEX runs_event_finished ON runs(event_id, finished_at DESC);
  ALTER TABLE runs ADD COLUMN boosts INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE runs ADD COLUMN mis_taps INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE runs ADD COLUMN missed_windows INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE runs ADD COLUMN hearts_lost INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE runs ADD COLUMN revival_question_id TEXT;
  ALTER TABLE runs ADD COLUMN revival_answer INTEGER;
  ALTER TABLE runs ADD COLUMN revival_correct INTEGER;
  ALTER TABLE runs ADD COLUMN revival_answered_at INTEGER;
`;

describe('migration 4 (contract v3: email)', () => {
  it('upgrades a v2 database file without losing rows; old runs have no email', () => {
    const dir = mkdtempSync(join(tmpdir(), 'allnighter-v2-'));
    const file = join(dir, 'v2.db');
    try {
      const old = new Database(file);
      old.exec(V2_SCHEMA);
      old.prepare("INSERT INTO events (name, started_at) VALUES ('Old', 1)").run();
      const insert = old.prepare(
        `INSERT INTO runs (id, client_run_id, event_id, nickname, seed, started_at, finished_at,
           floors, survival_ms, score, tier, hearts_lost, revival_correct)
         VALUES (?, ?, 1, ?, 7, 1000, 61000, 30, 60000, 400, 'sticker', 3, 0)`,
      );
      insert.run('r1', 'c1', 'first');
      insert.run('r2', 'c2', 'second');
      old.pragma('user_version = 3');
      old.close();

      const db = openDb(file);
      expect(db.pragma('user_version', { simple: true })).toBe(4);
      expect(getRunRow('r1', db)).toMatchObject({ nickname: 'first', score: 400, email: null });
      expect(getRunRow('r2', db)).toMatchObject({
        nickname: 'second',
        hearts_lost: 3,
        email: null,
      });
      expect(db.prepare('SELECT COUNT(*) AS n FROM runs').get()).toEqual({ n: 2 });
      const index = db
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'runs_event_email'")
        .get() as { sql: string } | undefined;
      expect(index?.sql).toMatch(/UNIQUE INDEX/);
      db.close();

      const again = openDb(file);
      expect(again.pragma('user_version', { simple: true })).toBe(4);
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('one run per email', () => {
  let counter = 0;
  function newRun(db: Db, email: string | null, extra: Partial<NewRun> = {}): NewRun {
    counter += 1;
    return {
      id: `run-${counter}`,
      clientRunId: `client-${counter}`,
      eventId: getCurrentEvent(db, 'Test').id,
      nickname: 'tester',
      seed: 1,
      startedAt: 1000,
      preset: 'normal',
      email,
      ...extra,
    };
  }

  it('creates a run, then refuses the same email in the same event', () => {
    const db = openDb(':memory:');
    const first = startRunOnce(newRun(db, 'ana@example.com'), db);
    expect(first).toMatchObject({ kind: 'run', row: { email: 'ana@example.com' } });
    expect(startRunOnce(newRun(db, 'ana@example.com'), db)).toEqual({ kind: 'emailTaken' });
    expect(db.prepare('SELECT COUNT(*) AS n FROM runs').get()).toEqual({ n: 1 });
  });

  it('returns the first run for a repeated clientRunId, even with another email', () => {
    const db = openDb(':memory:');
    const run = newRun(db, 'ana@example.com');
    const first = startRunOnce(run, db);
    const retry = startRunOnce({ ...run, id: 'other-id', email: 'bob@example.com' }, db);
    expect(retry).toEqual(first);
  });

  it('allows the same email again in a new event', () => {
    const db = openDb(':memory:');
    expect(startRunOnce(newRun(db, 'ana@example.com'), db).kind).toBe('run');
    db.prepare('UPDATE events SET archived_at = 5').run();
    expect(startRunOnce(newRun(db, 'ana@example.com'), db).kind).toBe('run');
  });

  it('allows any number of runs without an email', () => {
    const db = openDb(':memory:');
    expect(startRunOnce(newRun(db, null), db).kind).toBe('run');
    expect(startRunOnce(newRun(db, null), db).kind).toBe('run');
  });

  it('the unique index backs up the check if another connection inserts in between', () => {
    const db = openDb(':memory:');
    const run = newRun(db, 'ana@example.com', { clientRunId: 'race-client' });
    // Simulate a second connection: a row with the same email appears right before our insert,
    // after the explicit email check already passed.
    db.exec(
      `CREATE TEMP TRIGGER race BEFORE INSERT ON runs WHEN NEW.client_run_id = 'race-client'
       BEGIN
         INSERT INTO runs (id, client_run_id, event_id, nickname, seed, started_at, email)
         VALUES ('other', 'other-client', NEW.event_id, 'other', 1, 1, NEW.email);
       END`,
    );
    expect(startRunOnce(run, db)).toEqual({ kind: 'emailTaken' });
  });

  it('createRunOnce returns the row and throws RunStateError for a taken email', () => {
    const db = openDb(':memory:');
    expect(createRunOnce(newRun(db, 'ana@example.com'), db).email).toBe('ana@example.com');
    expect(() => createRunOnce(newRun(db, 'ana@example.com'), db)).toThrow(RunStateError);
  });

  it('deleteAllEmails clears every email in every event and returns the count', () => {
    const db = openDb(':memory:');
    startRunOnce(newRun(db, 'a@example.com'), db);
    startRunOnce(newRun(db, 'b@example.com'), db);
    startRunOnce(newRun(db, null), db);
    db.prepare('UPDATE events SET archived_at = 5').run();
    startRunOnce(newRun(db, 'a@example.com'), db);

    expect(deleteAllEmails(db)).toBe(3);
    expect(db.prepare('SELECT COUNT(*) AS n FROM runs WHERE email IS NOT NULL').get()).toEqual({
      n: 0,
    });
    expect(deleteAllEmails(db)).toBe(0);
    // Freed: the same email can play again in the current event.
    expect(startRunOnce(newRun(db, 'a@example.com'), db).kind).toBe('run');
  });

  it('allowReplay frees an unfinished run, and refuses a finished one', () => {
    const db = openDb(':memory:');
    const unfinished = newRun(db, 'dead@example.com');
    startRunOnce(unfinished, db);
    const finished = newRun(db, 'done@example.com');
    startRunOnce(finished, db);
    const result = { floors: 1, boosts: 0, misTaps: 3, missedWindows: 0, heartsLost: 3 };
    finishRunOnce(finished.id, { ...result, survivalMs: 1000 }, 2000, db);

    expect(allowReplay(unfinished.id, db)).toBe(true);
    expect(getRunRow(unfinished.id, db)?.email).toBeNull();
    expect(allowReplay(unfinished.id, db)).toBe(false);
    expect(startRunOnce(newRun(db, 'dead@example.com'), db).kind).toBe('run');

    expect(allowReplay(finished.id, db)).toBe(false);
    expect(getRunRow(finished.id, db)?.email).toBe('done@example.com');
    expect(allowReplay('no-such-run', db)).toBe(false);
  });
});
