import { describe, expect, it } from 'vitest';
import { getCurrentEvent, openDb } from './db';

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
