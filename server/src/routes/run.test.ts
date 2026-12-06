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
import {
  finalizeRun,
  getRevival,
  getRun,
  openDb,
  recordRevivalAnswer,
  setRevivalQuestion,
  type Db,
} from '../db';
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

async function buildApp(database: Db, logLines?: string[]): Promise<FastifyInstance> {
  const logger = logLines && {
    level: 'trace',
    stream: { write: (line: string) => void logLines.push(line) },
  };
  const instance = Fastify(logger ? { logger } : {});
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

/** Each clientRunId gets its own email unless one is given. */
async function start(
  clientRunId: string,
  nickname = 'player1',
  ip = '10.0.0.1',
  email: unknown = `${clientRunId}@test.example`,
) {
  return app.inject({
    method: 'POST',
    url: '/api/run/start',
    headers: { 'cf-connecting-ip': ip },
    payload: { clientRunId, nickname, email },
  });
}

/** Starts with a chosen email. */
async function startWithEmail(clientRunId: string, email: unknown) {
  return start(clientRunId, 'player1', '10.0.0.1', email);
}

interface FinishBody {
  floors: number;
  boosts?: number;
  misTaps?: number;
  missedWindows?: number;
  durationMs: number;
}

/** Defaults: the run ended after losing exactly maxHearts (3) hearts, no revival. */
async function finish(runId: string, body: FinishBody) {
  return app.inject({
    method: 'POST',
    url: `/api/run/${runId}/finish`,
    payload: { clientRunId: 'c', boosts: 0, misTaps: 1, missedWindows: 2, ...body },
  });
}

/** Starts a run, waits `elapsedMs` on the fake clock and finishes it. */
async function playRun(clientRunId: string, nickname: string, floors: number, elapsedMs = 40_000) {
  const started = (await start(clientRunId, nickname)).json<StartRunResponse>();
  clock += elapsedMs;
  const finished = await finish(started.runId, { floors, durationMs: elapsedMs });
  expect(finished.statusCode).toBe(200);
  return started.runId;
}

/** Gives the run a revival question and records the answer, as the quiz route will. */
function answerRevival(runId: string, correct: boolean): void {
  setRevivalQuestion(runId, 'q1', db);
  recordRevivalAnswer(runId, correct ? 0 : 1, correct, db, clock);
}

const scoring = () => appState.config.game.presets.normal.scoring;

describe('POST /api/run/start', () => {
  it('creates a run with a seed and the active preset', async () => {
    const response = await start('client-1');
    expect(response.statusCode).toBe(200);
    const body = response.json<StartRunResponse>();
    expect(body.runId).toMatch(/[0-9a-f-]{36}/);
    expect(Number.isInteger(body.seed)).toBe(true);
    expect(body.presetName).toBe(appState.config.event.activePreset);
    expect(body.preset).toEqual(appState.config.game.presets[body.presetName]);
    expect(body.preset.maxHearts).toBe(3);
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

describe('POST /api/run/start: one run per email', () => {
  const runCount = () => (db.prepare('SELECT COUNT(*) AS n FROM runs').get() as { n: number }).n;

  it('rejects a start without an email with 400', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/run/start',
      payload: { clientRunId: 'c1', nickname: 'player1' },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ code: 'bad_request', error: 'Please enter a valid email' });
    expect(runCount()).toBe(0);
  });

  it('rejects invalid emails with 400', async () => {
    for (const email of ['', '   ', 'ana', 'ana@localhost', 'a b@example.com', '@x.io', 42]) {
      const response = await startWithEmail('c1', email);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ code: 'bad_request', error: 'Please enter a valid email' });
    }
    expect(runCount()).toBe(0);
  });

  it('stores the normalized email and answers 200', async () => {
    const response = await startWithEmail('c1', '  Ana@Example.COM ');
    expect(response.statusCode).toBe(200);
    const { runId } = response.json<StartRunResponse>();
    expect(db.prepare('SELECT email FROM runs WHERE id = ?').get(runId)).toEqual({
      email: 'ana@example.com',
    });
  });

  it('answers 409 email_already_played for the same email with another clientRunId', async () => {
    expect((await startWithEmail('c1', 'ana@example.com')).statusCode).toBe(200);
    const again = await startWithEmail('c2', 'ana@example.com');
    expect(again.statusCode).toBe(409);
    expect(again.json()).toEqual({
      code: 'email_already_played',
      error:
        'This email already played tonight. One run per person, thanks for playing! Come say hi at the booth.',
    });
    expect(runCount()).toBe(1);
  });

  it('counts "  Ana@Example.COM " and "ana@example.com" as the same email', async () => {
    expect((await startWithEmail('c1', '  Ana@Example.COM ')).statusCode).toBe(200);
    expect((await startWithEmail('c2', 'ana@example.com')).statusCode).toBe(409);
    expect((await startWithEmail('c3', 'ANA@EXAMPLE.COM')).statusCode).toBe(409);
  });

  it('a repeated clientRunId returns the same run, also with a different email', async () => {
    const first = (await startWithEmail('c1', 'ana@example.com')).json<StartRunResponse>();
    const same = await startWithEmail('c1', 'ana@example.com');
    const otherEmail = await startWithEmail('c1', 'bob@example.com');
    expect(same.statusCode).toBe(200);
    expect(otherEmail.statusCode).toBe(200);
    expect(same.json<StartRunResponse>().runId).toBe(first.runId);
    expect(otherEmail.json<StartRunResponse>().runId).toBe(first.runId);
    expect(runCount()).toBe(1);
    // The stored email is the first one; bob is still free.
    expect((await startWithEmail('c2', 'bob@example.com')).statusCode).toBe(200);
  });

  it('allows the same email in a new event (after an event reset)', async () => {
    expect((await startWithEmail('c1', 'ana@example.com')).statusCode).toBe(200);
    db.prepare('UPDATE events SET archived_at = ? WHERE archived_at IS NULL').run(clock);
    expect((await startWithEmail('c2', 'ana@example.com')).statusCode).toBe(200);
  });

  it('never writes the email to the log, also not for 400 and 409', async () => {
    const logLines: string[] = [];
    await app.close();
    app = await buildApp(db, logLines);
    await startWithEmail('c1', 'Secret.Person@Example.com');
    await startWithEmail('c2', 'secret.person@example.com');
    await startWithEmail('c3', 'secret.person@nowhere');
    const runId = db.prepare("SELECT id FROM runs WHERE client_run_id = 'c1'").get() as {
      id: string;
    };
    clock += 1000;
    await finish(runId.id, { floors: 999, durationMs: 1000 }); // 422 logs a warning
    expect(logLines.length).toBeGreaterThan(0);
    expect(logLines.join('\n').toLowerCase()).not.toContain('secret.person');
  });
});

describe('POST /api/run/:id/finish', () => {
  it('stores the summary and returns score, tier, rank and isLeader', async () => {
    const { runId } = (await start('client-1')).json<StartRunResponse>();
    clock += 30_000;
    const response = await finish(runId, {
      floors: 30,
      boosts: 25,
      misTaps: 1,
      missedWindows: 2,
      durationMs: 30_000,
    });
    expect(response.statusCode).toBe(200);
    const w = scoring();
    const expected = 30 * w.pointsPerFloor + 30 * w.pointsPerSecondSurvived;
    expect(response.json<FinishRunResponse>()).toEqual({
      score: expected,
      tier: 'sticker',
      rank: 1,
      isLeader: true,
      revivalCorrect: null,
      floors: 30,
      survivalMs: 30_000,
    });
    expect(getRun(runId, db)).toMatchObject({
      finishedAt: clock,
      boosts: 25,
      misTaps: 1,
      missedWindows: 2,
      heartsLost: 3,
      score: expected,
      tier: 'sticker',
    });
  });

  it('ranks a lower score below the leader', async () => {
    await playRun('c-top', 'topper', 40);
    const { runId } = (await start('c-low', 'lower')).json<StartRunResponse>();
    clock += 40_000;
    const body = (await finish(runId, { floors: 10, durationMs: 40_000 })).json();
    expect(body).toMatchObject({ rank: 2, isLeader: false });
  });

  it('is idempotent: a repeated finish returns the stored result', async () => {
    const { runId } = (await start('client-1')).json<StartRunResponse>();
    clock += 30_000;
    const first = await finish(runId, { floors: 20, durationMs: 30_000 });
    clock += 5_000;
    const second = await finish(runId, { floors: 25, durationMs: 35_000 });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual(first.json());
  });

  it('rejects implausible floors with 422', async () => {
    const { runId } = (await start('client-1')).json<StartRunResponse>();
    clock += 10_000;
    const response = await finish(runId, { floors: 500, durationMs: 10_000 });
    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ code: 'implausible' });
    expect(getRun(runId, db)?.finishedAt).toBeNull();
  });

  it('rejects a play time longer than the server saw', async () => {
    const { runId } = (await start('client-1')).json<StartRunResponse>();
    clock += 5_000;
    const response = await finish(runId, { floors: 1, durationMs: 50_000 });
    expect(response.statusCode).toBe(422);
  });

  it('rejects fewer hearts lost than maxHearts with 422', async () => {
    const { runId } = (await start('client-1')).json<StartRunResponse>();
    clock += 20_000;
    const response = await finish(runId, {
      floors: 10,
      misTaps: 1,
      missedWindows: 1,
      durationMs: 20_000,
    });
    expect(response.statusCode).toBe(422);
  });

  it('rejects more than maxHearts lost without a correct revival on record', async () => {
    const { runId } = (await start('client-1')).json<StartRunResponse>();
    answerRevival(runId, false);
    clock += 20_000;
    const response = await finish(runId, {
      floors: 10,
      misTaps: 2,
      missedWindows: 2,
      durationMs: 20_000,
    });
    expect(response.statusCode).toBe(422);
  });

  it('a recorded correct revival allows one more heart lost and adds revivalBonus', async () => {
    const { runId } = (await start('client-1')).json<StartRunResponse>();
    answerRevival(runId, true);
    clock += 20_000;
    const four = { floors: 10, misTaps: 2, missedWindows: 2, durationMs: 20_000 };
    const response = await finish(runId, four);
    expect(response.statusCode).toBe(200);
    const w = scoring();
    expect(response.json()).toMatchObject({
      revivalCorrect: 1,
      score: 10 * w.pointsPerFloor + 20 * w.pointsPerSecondSurvived + w.revivalBonus,
    });

    // But never more than maxHearts + 1.
    const other = (await start('client-2', 'player2')).json<StartRunResponse>();
    answerRevival(other.runId, true);
    clock += 20_000;
    const five = { ...four, missedWindows: 3 };
    expect((await finish(other.runId, five)).statusCode).toBe(422);
  });

  it('accepts a run that reached maxRunMs with hearts left', async () => {
    const { runId } = (await start('client-1')).json<StartRunResponse>();
    const maxRunMs = appState.config.game.presets.normal.maxRunMs;
    // The server's own clock must have seen the whole run (maxRunMs can be long: 15 min).
    clock += maxRunMs + 1000;
    const body = { floors: 50, misTaps: 0, missedWindows: 1, durationMs: maxRunMs - 1000 };
    const response = await finish(runId, body);
    expect(response.statusCode).toBe(200);
    expect(getRun(runId, db)).toMatchObject({ heartsLost: 1, survivalMs: maxRunMs - 1000 });
  });

  it('rejects a run with hearts left that did not reach maxRunMs', async () => {
    const { runId } = (await start('client-1')).json<StartRunResponse>();
    const maxRunMs = appState.config.game.presets.normal.maxRunMs;
    // The server's own clock must have seen the whole run (maxRunMs can be long: 15 min).
    clock += maxRunMs + 1000;
    const body = { floors: 50, misTaps: 0, missedWindows: 1, durationMs: maxRunMs - 1001 };
    const response = await finish(runId, body);
    expect(response.statusCode).toBe(422);
    expect(getRun(runId, db)?.finishedAt).toBeNull();
  });

  it('returns 404 for an unknown run and 400 for a bad body', async () => {
    expect((await finish('nope', { floors: 1, durationMs: 1 })).statusCode).toBe(404);
    const { runId } = (await start('client-1')).json<StartRunResponse>();
    expect((await finish(runId, { floors: -1, durationMs: 1 })).statusCode).toBe(400);
    const noMisTaps = await app.inject({
      method: 'POST',
      url: `/api/run/${runId}/finish`,
      payload: { clientRunId: 'c', floors: 1, boosts: 0, missedWindows: 3, durationMs: 1 },
    });
    expect(noMisTaps.statusCode).toBe(400);
  });
});

describe('implausibleReason', () => {
  const preset = (): typeof appState.config.game.presets.normal =>
    appState.config.game.presets.normal;
  const input = { boosts: 0, misTaps: 3, missedWindows: 0, durationMs: 20_000 };

  it('allows the maximum floors plus the tolerance', () => {
    const max = maxPlausibleFloors(20_000 + 3000, preset()) + 2;
    expect(implausibleReason({ ...input, floors: max }, 20_000, preset(), 0)).toBeNull();
    expect(implausibleReason({ ...input, floors: max + 1 }, 20_000, preset(), 0)).not.toBeNull();
  });

  it('checks hearts lost against maxHearts and heartsGranted', () => {
    const lost = (n: number, granted: number) =>
      implausibleReason({ ...input, floors: 1, misTaps: n }, 20_000, preset(), granted);
    expect(lost(2, 0)).toMatch(/hearts/);
    expect(lost(3, 0)).toBeNull();
    expect(lost(4, 0)).toMatch(/hearts/);
    expect(lost(4, 1)).toBeNull();
    expect(lost(5, 1)).toMatch(/hearts/);
  });

  it('a run at the time limit may have hearts left, but not lose too many', () => {
    const maxRunMs = preset().maxRunMs;
    const atLimit = (misTaps: number, durationMs: number, granted = 0) =>
      implausibleReason(
        { ...input, floors: 1, misTaps, durationMs },
        maxRunMs + 1000,
        preset(),
        granted,
      );
    expect(atLimit(0, maxRunMs)).toBeNull();
    expect(atLimit(2, maxRunMs - 1000)).toBeNull();
    expect(atLimit(2, maxRunMs - 1001)).toMatch(/time limit not reached/);
    expect(atLimit(4, maxRunMs)).toMatch(/at most 3/);
    expect(atLimit(4, maxRunMs, 1)).toBeNull();
  });
});

describe('finalizeRun', () => {
  it('computes score and tier from the stored revival result and is idempotent', async () => {
    const runId = await playRun('client-1', 'player1', 60, 50_000);
    const w = scoring();
    const expected = 60 * w.pointsPerFloor + 50 * w.pointsPerSecondSurvived;
    const result = finalizeRun(runId, db);
    expect(result).toEqual({ runId, correct: 0, score: expected, tier: 'badge' });
    expect(getRun(runId, db)).toMatchObject({ revivalCorrect: null, score: expected });
    expect(finalizeRun(runId, db)).toEqual(result);
  });

  it('plush needs a correct revival answer', async () => {
    const { runId } = (await start('client-1')).json<StartRunResponse>();
    answerRevival(runId, true);
    clock += 60_000;
    const floors = maxPlausibleFloors(60_000, appState.config.game.presets.normal);
    const body = { floors, misTaps: 4, missedWindows: 0, durationMs: 60_000 };
    const response = (await finish(runId, body)).json<FinishRunResponse>();
    const plush = appState.config.event.tiers.plush;
    expect(response.score).toBeGreaterThanOrEqual(plush.minScore);
    expect(response.tier).toBe('plush');
  });

  it('refuses unknown and unfinished runs', async () => {
    expect(() => finalizeRun('nope', db)).toThrow(/not found/);
    const { runId } = (await start('client-1')).json<StartRunResponse>();
    expect(() => finalizeRun(runId, db)).toThrow(/not finished/);
  });
});

describe('revival helpers', () => {
  it('setRevivalQuestion keeps the first question', async () => {
    const { runId } = (await start('client-1')).json<StartRunResponse>();
    expect(getRevival(runId, db)).toBeNull();
    expect(setRevivalQuestion(runId, 'q2', db)).toBe('q2');
    expect(setRevivalQuestion(runId, 'q3', db)).toBe('q2');
    expect(getRevival(runId, db)).toEqual({
      questionId: 'q2',
      answer: null,
      correct: null,
      answeredAt: null,
    });
  });

  it('recordRevivalAnswer writes only once', async () => {
    const { runId } = (await start('client-1')).json<StartRunResponse>();
    setRevivalQuestion(runId, 'q1', db);
    const first = recordRevivalAnswer(runId, 2, true, db, 5000);
    expect(first).toEqual({ questionId: 'q1', answer: 2, correct: 1, answeredAt: 5000 });
    expect(recordRevivalAnswer(runId, 0, false, db, 6000)).toEqual(first);
  });

  it('recordRevivalAnswer refuses a finished run, an unknown run and a run without question', async () => {
    const runId = await playRun('client-1', 'player1', 10);
    expect(() => recordRevivalAnswer(runId, 0, true, db)).toThrow(
      expect.objectContaining({ code: 'finished' }),
    );
    expect(() => recordRevivalAnswer('nope', 0, true, db)).toThrow(
      expect.objectContaining({ code: 'not_found' }),
    );
    const fresh = (await start('client-2', 'player2')).json<StartRunResponse>();
    expect(() => recordRevivalAnswer(fresh.runId, 0, true, db)).toThrow(
      expect.objectContaining({ code: 'conflict' }),
    );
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

describe('email privacy on the board', () => {
  const EMAIL = 'Private.Player@Example.com';

  it('GET /api/board and the WS snapshot never contain an email', async () => {
    const raw: string[] = [];
    let resolveNext: (() => void) | undefined;
    const ws = await app.injectWS(
      '/ws/board',
      {},
      {
        onInit: (socket) =>
          socket.on('message', (data: Buffer) => {
            raw.push(data.toString());
            resolveNext?.();
          }),
      },
    );
    const waitForMessages = async (count: number): Promise<void> => {
      while (raw.length < count) await new Promise<void>((resolve) => (resolveNext = resolve));
    };
    await waitForMessages(1);

    const started = (await startWithEmail('c-private', EMAIL)).json<StartRunResponse>();
    clock += 40_000;
    expect((await finish(started.runId, { floors: 20, durationMs: 40_000 })).statusCode).toBe(200);
    await waitForMessages(2);
    ws.terminate();

    const board = (await app.inject({ method: 'GET', url: '/api/board' })).body;
    expect(JSON.parse(board).top[0].runId).toBe(started.runId);
    for (const json of [board, ...raw]) {
      expect(json).not.toMatch(/"email"/i);
      expect(json).not.toContain('@');
    }
    expect(raw.at(-1)).toContain(started.runId);
  });
});

describe('persistence', () => {
  it('keeps runs after the database is closed and reopened', async () => {
    const runId = await playRun('client-1', 'survivor', 25);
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
    expect(
      parseStartBody({ clientRunId: 'x', nickname: '  Night_Owl-7 ', email: ' A@B.io ' }),
    ).toEqual({
      ok: true,
      value: { clientRunId: 'x', nickname: 'Night_Owl-7', email: 'a@b.io' },
    });
  });

  it('catches rude words, also with digits for letters', () => {
    expect(isRudeNickname('sh1tlord')).toBe(true);
    expect(isRudeNickname('F_U_C_K')).toBe(true);
    expect(isRudeNickname('coder42')).toBe(false);
  });
});
