import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { getCurrentEvent, getRun, openDb } from './db';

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
      expect(db.pragma('user_version', { simple: true })).toBe(3);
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
      expect(again.pragma('user_version', { simple: true })).toBe(3);
      expect(getRun('r1', again)?.score).toBe(777);
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
