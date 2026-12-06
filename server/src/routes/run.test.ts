import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fastifyWebsocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  maxPlausibleFloors,
  type BoardServerMessage,
  type FinishRunResponse,
  type StartRunResponse,
} from '@allnighter/shared';
import { loadConfig } from '@allnighter/shared/config';
import { appState, initAppState } from '../appState';
import { finalizeRun, getRun, openDb, type Db } from '../db';
import { paths } from '../paths';
import wsRoutes from '../ws';
import boardRoutes, { type BoardSnapshotWithPlayers } from './board';
import runRoutes, {
  apiRateLimiter,
  DEFAULT_RATE_LIMIT,
  parseRateLimitSettings,
  readRateLimitSettings,
  implausibleReason,
  isRudeNickname,
  parseStartBody,
  RateLimiter,
} from './run';

let dir: string;
let dbFile: string;
let db: Db;
let app: FastifyInstance;
let clock: number;

async function buildApp(database: Db): Promise<FastifyInstance> {
  const instance = Fastify();
  await instance.register(fastifyWebsocket);
  const now = (): number => clock;
  await instance.register(runRoutes, { db: database, now });
  await instance.register(boardRoutes, { db: database });
  await instance.register(wsRoutes, { db: database, debounceMs: 10 });
  await instance.ready();
  return instance;
}

beforeEach(async () => {
  initAppState(loadConfig(paths.config), {});
  apiRateLimiter.reset();
  clock = 1_000_000;
  dir = mkdtempSync(join(tmpdir(), 'allnighter-'));
  dbFile = join(dir, 'test.db');
  db = openDb(dbFile);
  app = await buildApp(db);
});

afterEach(async () => {
  await app.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

async function start(clientRunId: string, nickname = 'player1', ip = '10.0.0.1') {
  return app.inject({
    method: 'POST',
    url: '/api/run/start',
    headers: { 'cf-connecting-ip': ip },
    payload: { clientRunId, nickname },
  });
}

async function finish(
  runId: string,
  body: { floors: number; burnouts?: number; survivalMs: number },
) {
  return app.inject({
    method: 'POST',
    url: `/api/run/${runId}/finish`,
    payload: { clientRunId: 'c', burnouts: 0, ...body },
  });
}

/** Starts a run, waits `elapsedMs` on the fake clock and finishes it. */
async function playRun(clientRunId: string, nickname: string, floors: number, elapsedMs = 40_000) {
  const started = (await start(clientRunId, nickname)).json<StartRunResponse>();
  clock += elapsedMs;
  const finished = await finish(started.runId, { floors, survivalMs: elapsedMs });
  expect(finished.statusCode).toBe(200);
  return started.runId;
}

describe('POST /api/run/start', () => {
  it('creates a run with a seed and the active preset', async () => {
    const response = await start('client-1');
    expect(response.statusCode).toBe(200);
    const body = response.json<StartRunResponse>();
    expect(body.runId).toMatch(/[0-9a-f-]{36}/);
    expect(Number.isInteger(body.seed)).toBe(true);
    expect(body.presetName).toBe(appState.config.event.activePreset);
    expect(body.preset).toEqual(appState.config.game.presets[body.presetName]);
    expect(body.serverTime).toBe(clock);
    expect(getRun(body.runId, db)?.nickname).toBe('player1');
  });

  it('returns the same run for the same clientRunId', async () => {
    const first = (await start('client-1')).json<StartRunResponse>();
    clock += 500;
    const second = (await start('client-1', 'otherName')).json<StartRunResponse>();
    expect(second.runId).toBe(first.runId);
    expect(second.seed).toBe(first.seed);
    const count = db.prepare('SELECT COUNT(*) AS n FROM runs').get() as { n: number };
    expect(count.n).toBe(1);
  });

  it('rejects bad nicknames with 400', async () => {
    for (const nickname of ['ab', 'waytoolongnickname', 'has space', 'f0ck_sh1t']) {
      const response = await start(`id-${nickname}`, nickname);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ code: 'bad_request' });
    }
  });
});

describe('POST /api/run/:id/finish', () => {
  it('stores the result and computes the score on the server', async () => {
    const { runId } = (await start('client-1')).json<StartRunResponse>();
    clock += 30_000;
    const response = await finish(runId, { floors: 30, burnouts: 1, survivalMs: 30_000 });
    expect(response.statusCode).toBe(200);
    const w = appState.config.game.presets.normal.scoring;
    const expected = 30 * w.pointsPerFloor + 30 * w.pointsPerSecondSurvived - w.burnoutPenalty;
    expect(response.json<FinishRunResponse>()).toEqual({
      runId,
      score: expected,
      floors: 30,
      burnouts: 1,
      survivalMs: 30_000,
    });
    expect(getRun(runId, db)?.finishedAt).toBe(clock);
  });

  it('is idempotent: a repeated finish returns the first result', async () => {
    const { runId } = (await start('client-1')).json<StartRunResponse>();
    clock += 30_000;
    const first = await finish(runId, { floors: 20, survivalMs: 30_000 });
    clock += 5_000;
    const second = await finish(runId, { floors: 25, survivalMs: 35_000 });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual(first.json());
  });

  it('rejects implausible floors with 422', async () => {
    const { runId } = (await start('client-1')).json<StartRunResponse>();
    clock += 10_000;
    const response = await finish(runId, { floors: 500, survivalMs: 10_000 });
    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ code: 'implausible' });
    expect(getRun(runId, db)?.finishedAt).toBeNull();
  });

  it('rejects a survival time longer than the server saw', async () => {
    const { runId } = (await start('client-1')).json<StartRunResponse>();
    clock += 5_000;
    const response = await finish(runId, { floors: 1, survivalMs: 50_000 });
    expect(response.statusCode).toBe(422);
  });

  it('returns 404 for an unknown run and 400 for a bad body', async () => {
    expect((await finish('nope', { floors: 1, survivalMs: 1 })).statusCode).toBe(404);
    const { runId } = (await start('client-1')).json<StartRunResponse>();
    expect((await finish(runId, { floors: -1, survivalMs: 1 })).statusCode).toBe(400);
  });
});

describe('implausibleReason', () => {
  const preset = (): typeof appState.config.game.presets.normal =>
    appState.config.game.presets.normal;

  it('allows the maximum plus the tolerance', () => {
    const max = maxPlausibleFloors(20_000 + 3000, preset()) + 2;
    expect(
      implausibleReason({ floors: max, burnouts: 0, survivalMs: 20_000 }, 20_000, preset()),
    ).toBeNull();
    expect(
      implausibleReason({ floors: max + 1, burnouts: 0, survivalMs: 20_000 }, 20_000, preset()),
    ).not.toBeNull();
  });
});

describe('finalizeRun', () => {
  it('computes the final score and tier and is idempotent', async () => {
    const runId = await playRun('client-1', 'player1', 60, 50_000);
    const result = finalizeRun(runId, 3, db);
    const w = appState.config.game.presets.normal.scoring;
    const expected =
      60 * w.pointsPerFloor + 50 * w.pointsPerSecondSurvived + 3 * w.pointsPerCorrectAnswer;
    expect(result).toEqual({ runId, correct: 3, score: expected, tier: 'badge' });
    expect(getRun(runId, db)).toMatchObject({ correct: 3, score: expected, tier: 'badge' });
    expect(finalizeRun(runId, 0, db)).toEqual(result);
  });

  it('refuses unknown and unfinished runs', async () => {
    expect(() => finalizeRun('nope', 1, db)).toThrow(/not found/);
    const { runId } = (await start('client-1')).json<StartRunResponse>();
    expect(() => finalizeRun(runId, 1, db)).toThrow(/not finished/);
  });
});

describe('GET /api/board', () => {
  it('lists finished, visible runs, highest score first, max 10', async () => {
    for (let i = 0; i < 12; i++) await playRun(`c-${i}`, `player${i}`, i * 5);
    const unfinished = (await start('c-unfinished', 'slowpoke')).json<StartRunResponse>();
    const hiddenId = await playRun('c-hidden', 'hidden1', 70);
    db.prepare('UPDATE runs SET hidden = 1 WHERE id = ?').run(hiddenId);

    const response = await app.inject({ method: 'GET', url: '/api/board' });
    const board = response.json<BoardSnapshotWithPlayers>();
    expect(board.top).toHaveLength(10);
    expect(board.top.map((e) => e.nickname)).toEqual(
      [11, 10, 9, 8, 7, 6, 5, 4, 3, 2].map((i) => `player${i}`),
    );
    expect(board.top.some((e) => e.runId === unfinished.runId || e.runId === hiddenId)).toBe(false);
    expect(board.recent[0]?.nickname).toBe('player11');
    expect(board.totalRuns).toBe(14);
    expect(board.totalPlayers).toBe(14);
    expect(board.eventName).toBe(appState.config.event.eventName);
  });

  it('includes the current joinUrl from appState', async () => {
    appState.publicUrl = 'https://example.trycloudflare.com';
    const board = (await app.inject({ method: 'GET', url: '/api/board' })).json();
    expect(board.joinUrl).toBe('https://example.trycloudflare.com');
  });
});

describe('WS /ws/board', () => {
  it('sends a snapshot on connect and after a finished run', async () => {
    // Queue every message from the very start, so the first snapshot cannot be missed.
    const queue: BoardServerMessage[] = [];
    const waiters: ((m: BoardServerMessage) => void)[] = [];
    const ws = await app.injectWS(
      '/ws/board',
      {},
      {
        onInit: (socket) =>
          socket.on('message', (data: Buffer) => {
            const message = JSON.parse(data.toString()) as BoardServerMessage;
            const waiter = waiters.shift();
            if (waiter) waiter(message);
            else queue.push(message);
          }),
      },
    );
    const nextMessage = (): Promise<BoardServerMessage> =>
      queue.length > 0
        ? Promise.resolve(queue.shift()!)
        : new Promise((resolve) => waiters.push(resolve));

    const first = await nextMessage();
    expect(first.type === 'snapshot' && first.snapshot.top).toEqual([]);

    await playRun('client-ws', 'liveplayer', 10);
    const update = await nextMessage();
    expect(update.type === 'snapshot' && update.snapshot.top[0]?.nickname).toBe('liveplayer');
    ws.terminate();
  });
});

describe('persistence', () => {
  it('keeps runs after the database is closed and reopened', async () => {
    const runId = await playRun('client-1', 'survivor', 25);
    finalizeRun(runId, 2, db);
    const before = getRun(runId, db);
    await app.close();
    db.close();

    db = openDb(dbFile);
    app = await buildApp(db);
    expect(getRun(runId, db)).toEqual(before);
    const board = (await app.inject({ method: 'GET', url: '/api/board' })).json();
    expect(board.top[0].nickname).toBe('survivor');
    // Start is still idempotent after a restart.
    expect((await start('client-1')).json<StartRunResponse>().runId).toBe(runId);
  });
});

describe('rate limiting', () => {
  it('RateLimiter allows max requests per window per key', () => {
    let now = 0;
    const limiter = new RateLimiter(3, 1000, () => now);
    expect([1, 2, 3].map(() => limiter.hit('a'))).toEqual([0, 0, 0]);
    expect(limiter.hit('a')).toBeGreaterThan(0);
    expect(limiter.hit('b')).toBe(0);
    now = 1000;
    expect(limiter.hit('a')).toBe(0);
  });

  it('defaults to at least 300 requests per 10 s', () => {
    expect(DEFAULT_RATE_LIMIT.maxRequests).toBeGreaterThanOrEqual(300);
    expect(DEFAULT_RATE_LIMIT.windowMs).toBe(10_000);
  });

  it('reads rateLimit from event.json and falls back to the default', () => {
    writeFileSync(
      join(dir, 'event.json'),
      JSON.stringify({ rateLimit: { maxRequests: 500, windowMs: 5000 } }),
    );
    expect(readRateLimitSettings(dir)).toEqual({ maxRequests: 500, windowMs: 5000 });
    writeFileSync(join(dir, 'event.json'), JSON.stringify({ eventName: 'x' }));
    expect(readRateLimitSettings(dir)).toEqual(DEFAULT_RATE_LIMIT);
    expect(readRateLimitSettings(join(dir, 'missing'))).toEqual(DEFAULT_RATE_LIMIT);
    expect(parseRateLimitSettings({ maxRequests: -1, windowMs: 'soon' })).toEqual(
      DEFAULT_RATE_LIMIT,
    );
  });

  it('uses the configured limit (real config/event.json)', () => {
    expect(apiRateLimiter.max).toBe(readRateLimitSettings().maxRequests);
  });

  it('answers 429 per CF-Connecting-IP, not per socket IP', async () => {
    for (let i = 0; i < apiRateLimiter.max; i++) {
      const r = await app.inject({
        method: 'GET',
        url: '/api/board',
        headers: { 'cf-connecting-ip': '1.1.1.1' },
      });
      expect(r.statusCode).toBe(200);
    }
    const blocked = await app.inject({
      method: 'GET',
      url: '/api/board',
      headers: { 'cf-connecting-ip': '1.1.1.1' },
    });
    expect(blocked.statusCode).toBe(429);
    const other = await app.inject({
      method: 'GET',
      url: '/api/board',
      headers: { 'cf-connecting-ip': '2.2.2.2' },
    });
    expect(other.statusCode).toBe(200);
  });
});

describe('nickname validation', () => {
  it('accepts normal names and trims spaces', () => {
    expect(parseStartBody({ clientRunId: 'x', nickname: '  Night_Owl-7 ' })).toEqual({
      ok: true,
      value: { clientRunId: 'x', nickname: 'Night_Owl-7' },
    });
  });

  it('catches rude words, also with digits for letters', () => {
    expect(isRudeNickname('sh1tlord')).toBe(true);
    expect(isRudeNickname('F_U_C_K')).toBe(true);
    expect(isRudeNickname('coder42')).toBe(false);
  });
});
