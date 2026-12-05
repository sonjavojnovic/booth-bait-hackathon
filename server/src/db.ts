// SQLite access (better-sqlite3, WAL mode). Times are stored as ms since epoch.

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { paths } from './paths';

export type Db = Database.Database;

export interface EventRow {
  id: number;
  name: string;
  started_at: number;
  archived_at: number | null;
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

/** The event that is not archived. Creates one named `defaultName` if there is none. */
export function getCurrentEvent(db: Db, defaultName: string): EventRow {
  const row = db
    .prepare('SELECT * FROM events WHERE archived_at IS NULL ORDER BY id DESC LIMIT 1')
    .get() as EventRow | undefined;
  if (row) return row;
  const startedAt = Date.now();
  const info = db
    .prepare('INSERT INTO events (name, started_at) VALUES (?, ?)')
    .run(defaultName, startedAt);
  return {
    id: Number(info.lastInsertRowid),
    name: defaultName,
    started_at: startedAt,
    archived_at: null,
  };
}
