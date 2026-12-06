import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BoardSnapshot, StartRunResponse } from '@allnighter/shared';
import { loadConfig } from '@allnighter/shared/config';
import { appState, initAppState } from '../appState';
import {
  createRunOnce,
  finalizeRun,
  finishRunOnce,
  getCurrentEvent,
  getRun,
  onBoardChange,
  openDb,
  recordRevivalAnswer,
  setRevivalQuestion,
  type Db,
} from '../db';
import { paths } from '../paths';
import adminRoutes, {
  bucketRuns,
  csvCell,
  getRevivalTopics,
  parseJoinUrl,
  parseSettingsUpdate,
  pinMatches,
  type AdminRunDetails,
  type AdminSettingsDetails,
  type AdminStatsDetails,
  type ResetDetailsResponse,
} from './admin';
import boardRoutes from './board';
import runRoutes, { apiRateLimiter } from './run';

const PIN = 'test-pin-1234';
const AUTH = { 'x-admin-pin': PIN };

let dir: string;
let dbFile: string;
let db: Db;
let app: FastifyInstance;
let clock: number;

async function buildApp(database: Db): Promise<FastifyInstance> {
  const instance = Fastify();
  const now = (): number => clock;
  await instance.register(runRoutes, {
    db: database,
    now,
    rateLimit: { maxRequests: 1e6, windowMs: 1000 },
  });
  await instance.register(boardRoutes, { db: database });
  await instance.register(adminRoutes, { db: database, now });
  await instance.ready();
  return instance;
}

function freshConfig(): void {
  initAppState(loadConfig(paths.config), { ADMIN_PIN: PIN });
}

beforeEach(async () => {
  freshConfig();
  apiRateLimiter.reset();
  clock = 1_700_000_000_000;
  dir = mkdtempSync(join(tmpdir(), 'allnighter-admin-'));
  dbFile = join(dir, 'test.db');
  db = openDb(dbFile);
  app = await buildApp(db);
});

afterEach(async () => {
  await app.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

/** A finished, finalized run in the current event, made straight in the DB. */
function addFinishedRun(
  nickname: string,
  floors: number,
  revival: 0 | 1 | null = null,
  email: string | null = null,
): string {
  const row = addUnfinishedRun(nickname, email);
  if (revival !== null) {
    setRevivalQuestion(row.id, 'q1', db);
    recordRevivalAnswer(row.id, 0, revival === 1, db, clock);
  }
  const heartsLost = 3 + (revival === 1 ? 1 : 0);
  finishRunOnce(
    row.id,
    {
      floors,
      boosts: floors,
      misTaps: heartsLost,
      missedWindows: 0,
      heartsLost,
      survivalMs: 10_000,
    },
    clock + 10_000,
    db,
  );
  finalizeRun(row.id, db);
  return row.id;
}

/** A run that started but never finished (the phone died). */
function addUnfinishedRun(nickname: string, email: string | null = null) {
  const event = getCurrentEvent(db, appState.config.event.eventName, clock);
  return createRunOnce(
    {
      id: randomUUID(),
      clientRunId: randomUUID(),
      eventId: event.id,
      nickname,
      seed: 1,
      startedAt: clock,
      preset: 'normal',
      email,
    },
    db,
  );
}

function get(url: string, headers: Record<string, string> = AUTH) {
  return app.inject({ method: 'GET', url, headers });
}

function send(method: 'POST' | 'PUT', url: string, payload: object, headers = AUTH) {
  return app.inject({ method, url, headers, payload });
}

describe('PIN', () => {
  it('rejects requests without or with a wrong PIN', async () => {
    expect((await get('/api/admin/stats', {})).statusCode).toBe(401);
    expect((await get('/api/admin/stats', { 'x-admin-pin': 'nope' })).statusCode).toBe(401);
    expect((await get('/api/admin/runs', {})).json().code).toBe('unauthorized');
    expect((await send('POST', '/api/admin/reset', {}, {} as typeof AUTH)).statusCode).toBe(401);
  });

  it('accepts the PIN from ADMIN_PIN', async () => {
    expect((await get('/api/admin/stats')).statusCode).toBe(200);
  });

  it('locks an IP out after too many wrong PINs', async () => {
    const wrong = { 'x-admin-pin': 'bad', 'cf-connecting-ip': '9.9.9.9' };
    for (let i = 0; i < 10; i++) await get('/api/admin/stats', wrong);
    const locked = await get('/api/admin/stats', { ...AUTH, 'cf-connecting-ip': '9.9.9.9' });
    expect(locked.statusCode).toBe(429);
    const other = await get('/api/admin/stats', { ...AUTH, 'cf-connecting-ip': '8.8.8.8' });
    expect(other.statusCode).toBe(200);
  });

  it('compares PINs safely', () => {
    expect(pinMatches(PIN, PIN)).toBe(true);
    expect(pinMatches('test-pin-123', PIN)).toBe(false);
    expect(pinMatches(undefined, PIN)).toBe(false);
  });
});

describe('stats', () => {
  it('counts players, runs, revival rate, tiers and the leader', async () => {
    addFinishedRun('Owl', 10, 1);
    addFinishedRun('owl', 20, 0);
    addFinishedRun('Bat', 30, null);
    const stats = (await get('/api/admin/stats')).json<AdminStatsDetails>();
    expect(stats.players).toBe(2);
    expect(stats.totalRuns).toBe(3);
    expect(stats.finishedRuns).toBe(3);
    expect(stats.revivalsAnswered).toBe(2);
    expect(stats.revivalSuccessRate).toBeCloseTo(1 / 3, 2);
    expect(stats.averageFloor).toBe(20);
    expect(stats.leader?.nickname).toBe('Bat');
    expect(stats.runsPer15Min).toHaveLength(12);
    expect(stats.runsPer15Min.at(-1)?.count).toBe(3);
    const tiered = stats.tierCounts.sticker + stats.tierCounts.badge + stats.tierCounts.plush;
    expect(tiered).toBe(3);
  });

  it('buckets start times into 15-minute slots', () => {
    const q = 15 * 60_000;
    const now = 100 * q + 5;
    const buckets = bucketRuns([now, now - q, now - q, now - 12 * q, now + q], now);
    expect(buckets.map((b) => b.count).slice(-3)).toEqual([0, 2, 1]);
    expect(buckets.reduce((sum, b) => sum + b.count, 0)).toBe(3);
  });
});

describe('runs, hide and claim', () => {
  it('searches by nickname and by short code', async () => {
    const owl = addFinishedRun('NightOwl', 5);
    addFinishedRun('Bat', 5);
    const byName = (await get('/api/admin/runs?q=owl')).json<{ runs: AdminRunDetails[] }>();
    expect(byName.runs.map((r) => r.nickname)).toEqual(['NightOwl']);
    const code = owl.slice(0, 6).toLowerCase();
    const byCode = (await get(`/api/admin/runs?q=${code}`)).json<{ runs: AdminRunDetails[] }>();
    expect(byCode.runs[0]?.runId).toBe(owl);
    expect(byCode.runs[0]?.heartsLost).toBe(3);
    const all = (await get('/api/admin/runs')).json<{ runs: AdminRunDetails[] }>();
    expect(all.runs).toHaveLength(2);
  });

  it('hiding a run removes it from the board query and tells the board', async () => {
    const id = addFinishedRun('Rude', 50);
    addFinishedRun('Nice', 10);
    let refreshes = 0;
    const stop = onBoardChange(() => refreshes++);
    const hidden = await send('POST', `/api/admin/run/${id}/hide`, {
      clientRunId: 'h1',
      hidden: true,
    });
    stop();
    expect(hidden.json<AdminRunDetails>().hidden).toBe(true);
    expect(refreshes).toBe(1);
    const board = (await get('/api/board', {})).json<BoardSnapshot>();
    expect(board.top.map((e) => e.nickname)).toEqual(['Nice']);

    await send('POST', `/api/admin/run/${id}/hide`, { clientRunId: 'h2', hidden: false });
    const again = (await get('/api/board', {})).json<BoardSnapshot>();
    expect(again.top[0]?.nickname).toBe('Rude');
  });

  it('claim toggles the prize and records the time', async () => {
    const id = addFinishedRun('Winner', 40);
    const url = `/api/admin/run/${id}/claim`;
    const claimed = (await send('POST', url, { clientRunId: 'c1', claimed: true })).json();
    expect(claimed.prizeClaimed).toBe(true);
    expect(claimed.claimedAt).toBe(clock);
    // Same request again: same result (idempotent), time unchanged.
    clock += 5000;
    const repeat = (await send('POST', url, { clientRunId: 'c1', claimed: true })).json();
    expect(repeat.claimedAt).toBe(clock - 5000);

    const undone = (await send('POST', url, { clientRunId: 'c2', claimed: false })).json();
    expect(undone.prizeClaimed).toBe(false);
    expect(undone.claimedAt).toBeNull();
    expect(getRun(id, db)?.prizeClaimed).toBe(false);
  });

  it('claim answers 404 for unknown and 409 for unfinished runs', async () => {
    const missing = await send('POST', '/api/admin/run/nope/claim', { claimed: true });
    expect(missing.statusCode).toBe(404);
    const start = await send(
      'POST',
      '/api/run/start',
      { clientRunId: 's1', nickname: 'Busy', email: 'busy@example.com' },
      {} as typeof AUTH,
    );
    const { runId } = start.json<StartRunResponse>();
    const busy = await send('POST', `/api/admin/run/${runId}/claim`, { claimed: true });
    expect(busy.statusCode).toBe(409);
  });

  it('keeps the older contract routes working', async () => {
    const id = addFinishedRun('Legacy', 5);
    const hide = await send('POST', '/api/admin/hide-run', {
      clientRunId: 'x',
      runId: id,
      hidden: true,
    });
    expect(hide.json()).toEqual({ runId: id, hidden: true });
    const claim = await send('POST', '/api/admin/claim-prize', { clientRunId: 'y', runId: id });
    expect(claim.json().prizeClaimed).toBe(true);
  });
});

describe('settings', () => {
  const newSettings = {
    clientRunId: 'set1',
    eventName: 'Hack Night',
    activePreset: 'hard',
    tiers: {
      sticker: { minScore: 0, minCorrect: 0 },
      badge: { minScore: 300, minCorrect: 0 },
      plush: { minScore: 900, minCorrect: 1 },
    },
    revivalTopics: ['ide'],
  };

  it('shows maxHearts per preset and the topics with question counts', async () => {
    const settings = (await get('/api/admin/settings')).json<AdminSettingsDetails>();
    expect(settings.presets.map((p) => p.name)).toEqual(['easy', 'normal', 'hard']);
    expect(settings.presets[0]?.maxHearts).toBeGreaterThan(0);
    expect(settings.revivalTopics).toEqual(['air', 'student-license', 'ide']);
    expect(settings.topics.find((t) => t.topic === 'ide')?.questions).toBeGreaterThan(0);
  });

  it('applies settings at once and keeps them after the DB is reopened', async () => {
    const saved = await send('PUT', '/api/admin/settings', newSettings);
    expect(saved.statusCode).toBe(200);
    expect(appState.config.event.activePreset).toBe('hard');

    // New runs use the new preset right away.
    const start = await send(
      'POST',
      '/api/run/start',
      { clientRunId: 'p1', nickname: 'Hardy', email: 'hardy@example.com' },
      {} as typeof AUTH,
    );
    expect(start.json<StartRunResponse>().presetName).toBe('hard');

    // "Restart": config files loaded again, DB reopened, routes registered again.
    await app.close();
    db.close();
    freshConfig();
    expect(appState.config.event.activePreset).toBe('normal');
    db = openDb(dbFile);
    app = await buildApp(db);

    const settings = (await get('/api/admin/settings')).json<AdminSettingsDetails>();
    expect(settings.eventName).toBe('Hack Night');
    expect(settings.activePreset).toBe('hard');
    expect(settings.tiers.badge.minScore).toBe(300);
    expect(settings.revivalTopics).toEqual(['ide']);
    expect(appState.config.event.tiers.plush.minScore).toBe(900);
    expect(getRevivalTopics(db)).toEqual(['ide']);
  });

  it('renaming the event refreshes the board', async () => {
    let refreshes = 0;
    const stop = onBoardChange(() => refreshes++);
    await send('PUT', '/api/admin/settings', { eventName: 'Renamed' });
    stop();
    expect(refreshes).toBe(1);
    expect((await get('/api/board', {})).json<BoardSnapshot>().eventName).toBe('Renamed');
  });

  it('rejects invalid settings', async () => {
    const quiz = appState.config.quiz;
    expect(parseSettingsUpdate({ activePreset: 'insane' }, quiz).ok).toBe(false);
    expect(parseSettingsUpdate({ eventName: '  ' }, quiz).ok).toBe(false);
    expect(parseSettingsUpdate({ revivalTopics: [] }, quiz).ok).toBe(false);
    expect(parseSettingsUpdate({ revivalTopics: ['cats'] }, quiz).ok).toBe(false);
    const badTier = { ...newSettings.tiers, plush: { minScore: 10, minCorrect: 2 } };
    expect(parseSettingsUpdate({ tiers: badTier }, quiz).ok).toBe(false);
    const response = await send('PUT', '/api/admin/settings', { activePreset: 'insane' });
    expect(response.statusCode).toBe(400);
  });
});

describe('reset', () => {
  it('needs the current event name typed to confirm', async () => {
    const response = await send('POST', '/api/admin/reset', {
      clientRunId: 'r0',
      eventName: 'Day 2',
      confirm: 'wrong',
    });
    expect(response.statusCode).toBe(400);
  });

  it('archives the event, keeps its runs and puts new runs in the new event', async () => {
    const oldRun = addFinishedRun('Early', 10);
    const oldEvent = getCurrentEvent(db, 'x');
    const body = { clientRunId: 'r1', eventName: 'Day 2', confirm: oldEvent.name };
    const reset = (await send('POST', '/api/admin/reset', body)).json<ResetDetailsResponse>();
    expect(reset.eventName).toBe('Day 2');
    expect(reset.archivedEventId).toBe(oldEvent.id);

    // Repeating the same click does not archive Day 2.
    const repeat = (await send('POST', '/api/admin/reset', body)).json<ResetDetailsResponse>();
    expect(repeat.eventId).toBe(reset.eventId);

    const archived = db.prepare('SELECT archived_at FROM events WHERE id = ?').get(oldEvent.id) as {
      archived_at: number | null;
    };
    expect(archived.archived_at).toBe(clock);
    expect(getRun(oldRun, db)?.eventId).toBe(oldEvent.id);

    const start = await send(
      'POST',
      '/api/run/start',
      { clientRunId: 'n1', nickname: 'Late', email: 'late@example.com' },
      {} as typeof AUTH,
    );
    expect(getRun(start.json<StartRunResponse>().runId, db)?.eventId).toBe(reset.eventId);

    const stats = (await get('/api/admin/stats')).json<AdminStatsDetails>();
    expect(stats.eventName).toBe('Day 2');
    expect(stats.totalRuns).toBe(1);
    expect((await get('/api/board', {})).json<BoardSnapshot>().top).toEqual([]);
  });
});

describe('export and join link', () => {
  it('exports the runs of the current event as CSV', async () => {
    addFinishedRun('Owl', 7, 1);
    const response = await get('/api/admin/export.csv');
    expect(response.headers['content-type']).toContain('text/csv');
    const lines = response.body.trim().split('\r\n');
    expect(lines[0]).toMatch(/^run_id,short_code,nickname,/);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(',Owl,');
  });

  it('escapes CSV cells and defuses formulas', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('-cmd')).toBe("'-cmd");
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell(null)).toBe('');
  });

  it('accepts a new join link from this machine without the PIN', async () => {
    let refreshes = 0;
    const stop = onBoardChange(() => refreshes++);
    const url = 'https://abc.trycloudflare.com';
    const response = await send('POST', '/api/admin/public-url', { url }, {} as typeof AUTH);
    stop();
    expect(response.json()).toEqual({ joinUrl: url });
    expect(appState.publicUrl).toBe(url);
    expect(refreshes).toBe(1);
    expect((await get('/api/board', {})).json<BoardSnapshot>().joinUrl).toBe(url);
  });

  it('needs the PIN for a join link that came through the tunnel', async () => {
    const viaTunnel = { 'cf-connecting-ip': '1.2.3.4' } as unknown as typeof AUTH;
    const response = await send(
      'POST',
      '/api/admin/public-url',
      { url: 'https://evil.example' },
      viaTunnel,
    );
    expect(response.statusCode).toBe(401);
    const withPin = await send('POST', '/api/admin/public-url', { url: 'https://ok.example' }, {
      ...AUTH,
      'cf-connecting-ip': '1.2.3.4',
    } as typeof AUTH);
    expect(withPin.statusCode).toBe(200);
  });

  it('validates join links', () => {
    expect(parseJoinUrl('').ok).toBe(true);
    expect(parseJoinUrl('https://x.trycloudflare.com').ok).toBe(true);
    expect(parseJoinUrl('javascript:alert(1)').ok).toBe(false);
    expect(parseJoinUrl('not a url').ok).toBe(false);
  });
});

describe('personal data (email)', () => {
  it('shows the email in runs and CSV only with the PIN', async () => {
    addFinishedRun('Owl', 5, null, 'owl@uni.example');
    expect((await get('/api/admin/runs', {})).statusCode).toBe(401);
    expect((await get('/api/admin/export.csv', {})).statusCode).toBe(401);
    expect((await get('/api/admin/stats', {})).body).not.toContain('owl@uni.example');

    const runs = (await get('/api/admin/runs')).json<{ runs: AdminRunDetails[] }>();
    expect(runs.runs[0]?.email).toBe('owl@uni.example');
    const csv = (await get('/api/admin/export.csv')).body.split('\r\n');
    expect(csv[0]).toMatch(/^run_id,short_code,nickname,email,started_at,/);
    expect(csv[1]).toContain(',Owl,owl@uni.example,');
  });

  it('never puts the email on the board', async () => {
    addFinishedRun('Owl', 5, null, 'owl@uni.example');
    const board = await get('/api/board', {});
    expect(board.body).not.toContain('owl@uni.example');
  });

  it('searches by email', async () => {
    addFinishedRun('Owl', 5, null, 'night.owl@uni.example');
    addFinishedRun('Bat', 5, null, 'bat@other.example');
    const found = (await get('/api/admin/runs?q=night.owl')).json<{ runs: AdminRunDetails[] }>();
    expect(found.runs.map((r) => r.nickname)).toEqual(['Owl']);
    const domain = (await get('/api/admin/runs?q=OTHER.example')).json<{
      runs: AdminRunDetails[];
    }>();
    expect(domain.runs.map((r) => r.nickname)).toEqual(['Bat']);
  });

  it('filters prize winners: finished runs with a tier, plus the leader', async () => {
    const tiers = appState.config.event.tiers;
    tiers.sticker = { minScore: 100, minCorrect: 0 };
    tiers.badge = { minScore: 1000, minCorrect: 0 };
    tiers.plush = { minScore: 2000, minCorrect: 1 };
    addFinishedRun('Low', 1);
    addFinishedRun('Mid', 20);
    addUnfinishedRun('Busy', 'busy@uni.example');
    const all = (await get('/api/admin/runs')).json<{ runs: AdminRunDetails[] }>();
    expect(all.runs).toHaveLength(3);
    const winners = (await get('/api/admin/runs?filter=winners')).json<{
      runs: AdminRunDetails[];
    }>();
    expect(winners.runs.map((r) => r.nickname)).toEqual(['Mid']);

    // Nobody reached a tier: the leader is still listed.
    tiers.sticker = { minScore: 5000, minCorrect: 0 };
    tiers.badge = { minScore: 6000, minCorrect: 0 };
    tiers.plush = { minScore: 7000, minCorrect: 1 };
    const only = addFinishedRun('Top', 30);
    const leader = (await get('/api/admin/runs?filter=winners')).json<{
      runs: AdminRunDetails[];
    }>();
    expect(leader.runs.map((r) => r.runId)).toContain(only);
  });

  it('counts players by email, by nickname for runs without one', async () => {
    addFinishedRun('Owl', 5, null, 'a@uni.example');
    addFinishedRun('Owl', 5, null, 'b@uni.example');
    addFinishedRun('Old', 5);
    addFinishedRun('old', 5);
    const stats = (await get('/api/admin/stats')).json<AdminStatsDetails>();
    expect(stats.players).toBe(3);
  });

  it('delete-emails needs the PIN and DELETE, clears every event and returns the count', async () => {
    addFinishedRun('Owl', 5, null, 'owl@uni.example');
    const oldEvent = getCurrentEvent(db, 'x');
    await send('POST', '/api/admin/reset', { clientRunId: 'r', confirm: oldEvent.name });
    addFinishedRun('Bat', 5, null, 'bat@uni.example');
    addFinishedRun('Cat', 5);

    const noPin = await send(
      'POST',
      '/api/admin/delete-emails',
      {
        clientRunId: 'd0',
        confirm: 'DELETE',
      },
      {} as typeof AUTH,
    );
    expect(noPin.statusCode).toBe(401);
    const lower = await send('POST', '/api/admin/delete-emails', {
      clientRunId: 'd1',
      confirm: 'delete',
    });
    expect(lower.statusCode).toBe(400);

    const body = { clientRunId: 'd2', confirm: 'DELETE' };
    const done = await send('POST', '/api/admin/delete-emails', body);
    expect(done.json()).toEqual({ cleared: 2 });
    const left = db.prepare('SELECT COUNT(*) AS n FROM runs WHERE email IS NOT NULL').get() as {
      n: number;
    };
    expect(left.n).toBe(0);
    // The same click again answers the same (idempotent).
    expect((await send('POST', '/api/admin/delete-emails', body)).json()).toEqual({ cleared: 2 });
    // Runs, scores and the board stay.
    expect((await get('/api/admin/runs')).json<{ runs: AdminRunDetails[] }>().runs).toHaveLength(2);
  });

  it('allow-replay frees an unfinished run and refuses a finished one', async () => {
    const busy = addUnfinishedRun('Busy', 'busy@uni.example');
    const done = addFinishedRun('Done', 5, null, 'done@uni.example');

    const noPin = await send(
      'POST',
      '/api/admin/allow-replay',
      {
        clientRunId: 'a0',
        runId: busy.id,
      },
      {} as typeof AUTH,
    );
    expect(noPin.statusCode).toBe(401);

    const released = await send('POST', '/api/admin/allow-replay', {
      clientRunId: 'a1',
      runId: busy.id,
    });
    expect(released.json()).toEqual({ runId: busy.id, released: true });
    const retry = await send('POST', '/api/admin/allow-replay', {
      clientRunId: 'a1',
      runId: busy.id,
    });
    expect(retry.json()).toEqual({ runId: busy.id, released: true });

    // The same email can start again in this event.
    const again = await send(
      'POST',
      '/api/run/start',
      { clientRunId: 'again', nickname: 'Busy', email: 'busy@uni.example' },
      {} as typeof AUTH,
    );
    expect(again.statusCode).toBe(200);

    const refused = await send('POST', '/api/admin/allow-replay', {
      clientRunId: 'a2',
      runId: done,
    });
    expect(refused.json()).toEqual({ runId: done, released: false });
    expect(getRun(done, db)?.finishedAt).not.toBeNull();
    const row = db.prepare('SELECT email FROM runs WHERE id = ?').get(done) as { email: string };
    expect(row.email).toBe('done@uni.example');

    const missing = await send('POST', '/api/admin/allow-replay', {
      clientRunId: 'a3',
      runId: 'nope',
    });
    expect(missing.statusCode).toBe(404);
  });
});
