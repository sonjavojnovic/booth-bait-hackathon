// Load test: N simulated players + 3 board screens against a running server.
//
//   npm run loadtest                                  # 50 players vs http://localhost:8080
//   npm run loadtest -- --url https://x.trycloudflare.com
//   npm run loadtest -- --flaky                       # drop 30% of requests, prove no duplicates
//   npm run loadtest -- --players 80 --ramp 20000 --boards 3
//
// Each player: POST start -> GET revival -> (60%) POST revival answer -> waits its "play time" ->
// POST finish with a summary that passes the server's plausibility and hearts checks.
// Every request is retried with the same clientRunId until it gets an answer (like the phone's
// outbox). --flaky drops 30% of requests: half before they are sent, half AFTER the server
// handled them (the answer is thrown away), so the retry is a true duplicate.
//
// Checks: every player finished, board totalRuns grew by exactly N (no duplicate runs), every
// repeated request got the same answer, and the board WebSockets saw the final count.
// On localhost each player sends its own CF-Connecting-IP (like phones behind the tunnel),
// so the per-IP rate limit sees 50 phones. Through the tunnel all players share this laptop's
// IP: keep --ramp long enough (default 20 s) to stay under 300 requests / 10 s.
//
// NOTE: runs are written to the real database (data/allnighter.db) under nicknames "LT....".
// Run it before the event, then reset the day (npm run reset-day).

import { randomBytes } from 'node:crypto';
import {
  maxPlausibleFloors,
  ROUTES,
  withId,
  type BoardSnapshot,
  type FinishRunResponse,
  type RevivalAnswerResponse,
  type RevivalQuestionResponse,
  type StartRunResponse,
} from '@allnighter/shared';

// ---- Options ----

interface Options {
  url: string;
  players: number;
  boards: number;
  flaky: boolean;
  rampMs: number;
  maxInFlight: number;
  answerShare: number;
  spoofIps: boolean;
  timeoutMs: number;
}

function parseOptions(argv: string[]): Options {
  const value = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
  };
  const num = (name: string, fallback: number) => {
    const n = Number(value(name));
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  const url = (value('url') ?? 'http://localhost:8080').replace(/\/+$/, '');
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(url);
  return {
    url,
    players: Math.round(num('players', 50)),
    boards: Math.round(num('boards', 3)),
    flaky: argv.includes('--flaky'),
    rampMs: num('ramp', 20_000),
    // Quick tunnels cap around 200 concurrent requests: stay well below.
    maxInFlight: Math.min(140, Math.round(num('max-in-flight', 100))),
    answerShare: 0.6,
    spoofIps: local && !argv.includes('--same-ip'),
    timeoutMs: num('timeout', 120_000),
  };
}

const opts = parseOptions(process.argv.slice(2));
const TAG = randomBytes(3).toString('hex').slice(0, 4);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const rand = (min: number, max: number) => min + Math.random() * (max - min);

// ---- Request layer: concurrency limit, flaky drops, stats ----

class Semaphore {
  private active = 0;
  private waiting: Array<() => void> = [];
  peak = 0;
  constructor(private readonly max: number) {}
  async acquire(): Promise<void> {
    if (this.active >= this.max) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.active += 1;
    this.peak = Math.max(this.peak, this.active);
  }
  release(): void {
    this.active -= 1;
    this.waiting.shift()?.();
  }
}

const inFlight = new Semaphore(opts.maxInFlight);
const stats = {
  sent: 0,
  answered: 0,
  droppedBefore: 0,
  droppedAfter: 0,
  networkErrors: 0,
  rateLimited: 0,
  serverErrors: 0,
  latencies: [] as number[],
};

class DroppedError extends Error {}

interface Answer<T> {
  status: number;
  data: T;
  retryAfterMs?: number;
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown, ip?: string) {
  await inFlight.acquire();
  try {
    if (opts.flaky && Math.random() < 0.15) {
      stats.droppedBefore += 1;
      throw new DroppedError('dropped before sending');
    }
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (ip) headers['cf-connecting-ip'] = ip;
    stats.sent += 1;
    const t0 = performance.now();
    const response = await fetch(`${opts.url}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await response.text();
    stats.latencies.push(performance.now() - t0);
    stats.answered += 1;
    // 0.15 / 0.85: another 15% of all requests lose their answer after the server handled them.
    if (opts.flaky && Math.random() < 0.15 / 0.85) {
      stats.droppedAfter += 1;
      throw new DroppedError('answer dropped');
    }
    const retryAfter = Number(response.headers.get('retry-after'));
    return {
      status: response.status,
      data: (text ? JSON.parse(text) : null) as T,
      retryAfterMs: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : undefined,
    } satisfies Answer<T>;
  } finally {
    inFlight.release();
  }
}

/** Retries like the phone does (same body) until a non-retryable answer or the deadline. */
async function untilAnswered<T>(send: () => Promise<Answer<T>>, deadline: number) {
  for (let attempt = 0; ; attempt++) {
    try {
      const answer = await send();
      if (answer.status === 429) stats.rateLimited += 1;
      if (answer.status >= 500) stats.serverErrors += 1;
      if (answer.status !== 429 && answer.status < 500) return answer;
      await sleep(answer.retryAfterMs ?? backoff(attempt));
    } catch (error) {
      if (!(error instanceof DroppedError)) stats.networkErrors += 1;
      await sleep(backoff(attempt));
    }
    if (Date.now() > deadline) throw new Error('gave up: deadline passed');
  }
}

function backoff(attempt: number): number {
  const cap = Math.min(5000, 300 * 2 ** attempt);
  return cap / 2 + Math.random() * (cap / 2);
}

// ---- One player ----

interface PlayerResult {
  ok: boolean;
  error?: string;
  runId?: string;
  duplicateMismatch?: string;
  revived?: boolean;
}

async function play(index: number): Promise<PlayerResult> {
  await sleep(Math.random() * opts.rampMs);
  const deadline = Date.now() + opts.timeoutMs;
  const clientRunId = `lt-${TAG}-${index}`;
  const nickname = `LT${TAG}_${index}`;
  const ip = opts.spoofIps ? `10.77.${index >> 8}.${index & 255}` : undefined;
  const runIds = new Set<string>();

  try {
    const start = await untilAnswered(
      () => call<StartRunResponse>('POST', ROUTES.runStart, { clientRunId, nickname }, ip),
      deadline,
    );
    if (start.status !== 200) return { ok: false, error: `start ${start.status}` };
    const startedAt = Date.now();
    const { runId, preset } = start.data;
    runIds.add(runId);
    // Same clientRunId again must give the same run.
    const again = await untilAnswered(
      () => call<StartRunResponse>('POST', ROUTES.runStart, { clientRunId, nickname }, ip),
      deadline,
    );
    runIds.add(again.data.runId);

    const revival = await untilAnswered(
      () => call<RevivalQuestionResponse>('GET', withId(ROUTES.runRevival, runId), undefined, ip),
      deadline,
    );
    if (revival.status !== 200) return { ok: false, error: `revival ${revival.status}` };

    let heartsGranted = 0;
    let duplicateMismatch: string | undefined;
    if (Math.random() < opts.answerShare) {
      const body = {
        clientRunId: `revival-${runId}`,
        answerIndex: Math.floor(Math.random() * revival.data.question.options.length),
      };
      const answer = () =>
        call<RevivalAnswerResponse>('POST', withId(ROUTES.runRevivalAnswer, runId), body, ip);
      const first = await untilAnswered(answer, deadline);
      if (first.status !== 200) return { ok: false, error: `answer ${first.status}` };
      heartsGranted = first.data.heartsGranted;
      const second = await untilAnswered(answer, deadline);
      if (second.data.heartsGranted !== heartsGranted) duplicateMismatch = 'revival answer changed';
    }

    // "Play": stay in the run for 2-6 s, then send a plausible summary.
    const durationMs = Math.round(rand(2000, 6000));
    await sleep(Math.max(0, startedAt + durationMs - Date.now()));
    const heartsLost = preset.maxHearts + heartsGranted;
    const misTaps = Math.floor(Math.random() * (heartsLost + 1));
    const floors = Math.floor(maxPlausibleFloors(durationMs, preset) * rand(0.3, 0.9));
    const summary = {
      clientRunId,
      floors,
      boosts: floors,
      misTaps,
      missedWindows: heartsLost - misTaps,
      durationMs,
    };
    const finish = () =>
      call<FinishRunResponse>('POST', withId(ROUTES.runFinish, runId), summary, ip);
    const result = await untilAnswered(finish, deadline);
    if (result.status !== 200) {
      return { ok: false, error: `finish ${result.status} ${JSON.stringify(result.data)}` };
    }
    const repeat = await untilAnswered(finish, deadline);
    if (repeat.data.score !== result.data.score) duplicateMismatch = 'finish score changed';
    if (runIds.size !== 1) duplicateMismatch = 'start gave two runIds';
    return { ok: true, runId, duplicateMismatch, revived: heartsGranted === 1 };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
}

// ---- Board screens (WebSocket, reconnecting like the real board) ----

class BoardWatcher {
  totalRuns = -1;
  messages = 0;
  reconnects = 0;
  private socket: WebSocket | null = null;
  private closed = false;

  constructor(private readonly url: string) {
    this.connect();
  }

  private connect(): void {
    if (this.closed) return;
    const socket = new WebSocket(this.url);
    this.socket = socket;
    socket.addEventListener('message', (event) => {
      this.messages += 1;
      const message = JSON.parse(String(event.data)) as {
        type: string;
        snapshot?: BoardSnapshot;
      };
      if (message.type === 'snapshot' && message.snapshot) {
        this.totalRuns = message.snapshot.totalRuns;
      }
    });
    // Node's WebSocket does not always fire 'close' after a failed connect (server down),
    // so reconnect on 'error' or 'close', and give up on a connect that hangs for 3 s.
    let retried = false;
    const retry = () => {
      if (retried || this.closed || this.socket !== socket) return;
      retried = true;
      this.reconnects += 1;
      try {
        socket.close();
      } catch {
        // Already closed.
      }
      setTimeout(() => this.connect(), 1000);
    };
    socket.addEventListener('close', retry);
    socket.addEventListener('error', retry);
    setTimeout(() => {
      if (socket.readyState !== WebSocket.OPEN) retry();
    }, 3000);
  }

  close(): void {
    this.closed = true;
    this.socket?.close();
  }
}

// ---- Main ----

async function boardTotal(): Promise<number> {
  const answer = await untilAnswered(
    () => call<BoardSnapshot>('GET', ROUTES.board),
    Date.now() + 60_000,
  );
  return answer.data.totalRuns;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

async function main(): Promise<void> {
  console.log(
    `Load test ${TAG}: ${opts.players} players, ${opts.boards} boards, ${opts.url}` +
      `${opts.flaky ? ', FLAKY (30% dropped)' : ''}, ramp ${opts.rampMs / 1000} s` +
      `${opts.spoofIps ? ', one IP per player' : ', shared IP'}`,
  );
  const flaky = opts.flaky;
  opts.flaky = false; // Measure the board without drops.
  const before = await boardTotal();
  opts.flaky = flaky;
  const wsUrl = `${opts.url.replace(/^http/, 'ws')}${ROUTES.boardWs}`;
  const boards = Array.from({ length: opts.boards }, () => new BoardWatcher(wsUrl));

  const t0 = Date.now();
  const results = await Promise.all(Array.from({ length: opts.players }, (_, i) => play(i)));
  const elapsed = (Date.now() - t0) / 1000;

  opts.flaky = false;
  const after = await boardTotal();
  const expected = before + opts.players;
  const boardDeadline = Date.now() + 10_000;
  while (boards.some((b) => b.totalRuns !== expected) && Date.now() < boardDeadline) {
    await sleep(250);
  }
  boards.forEach((b) => b.close());

  const finished = results.filter((r) => r.ok);
  const failed = results.filter((r) => !r.ok);
  const mismatches = results.filter((r) => r.duplicateMismatch);
  const uniqueRuns = new Set(finished.map((r) => r.runId)).size;
  const checks: Array<[string, boolean, string]> = [
    ['all players finished', failed.length === 0, `${finished.length}/${opts.players}`],
    ['unique runs', uniqueRuns === opts.players, `${uniqueRuns}`],
    [
      'board totalRuns grew by exactly N (0 duplicates)',
      after - before === opts.players,
      `${before} -> ${after} (+${after - before})`,
    ],
    [
      'repeated requests gave the same answer',
      mismatches.length === 0,
      `${mismatches.length} mismatches`,
    ],
    [
      'board WebSockets saw the final count',
      boards.every((b) => b.totalRuns === expected),
      boards
        .map((b) => `${b.totalRuns} (${b.messages} msgs, ${b.reconnects} reconnects)`)
        .join(', '),
    ],
  ];

  const lat = stats.latencies;
  console.log('');
  console.log(`| metric | value |`);
  console.log(`| --- | --- |`);
  console.log(
    `| players finished (eventual success) | ${finished.length}/${opts.players} (${((finished.length / opts.players) * 100).toFixed(1)}%) |`,
  );
  console.log(`| revived (correct answer) | ${results.filter((r) => r.revived).length} |`);
  console.log(`| requests sent / answered | ${stats.sent} / ${stats.answered} |`);
  console.log(
    `| dropped on purpose (before / after server) | ${stats.droppedBefore} / ${stats.droppedAfter} |`,
  );
  console.log(
    `| network errors / 429 / 5xx | ${stats.networkErrors} / ${stats.rateLimited} / ${stats.serverErrors} |`,
  );
  console.log(
    `| latency p50 / p95 / max | ${percentile(lat, 50).toFixed(0)} / ${percentile(lat, 95).toFixed(0)} / ${percentile(lat, 100).toFixed(0)} ms |`,
  );
  console.log(`| peak in-flight requests | ${inFlight.peak} (limit ${opts.maxInFlight}) |`);
  console.log(`| wall time | ${elapsed.toFixed(1)} s |`);
  console.log('');
  for (const [name, ok, detail] of checks) {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${detail}`);
  }
  for (const r of failed.slice(0, 5)) console.log(`  failed player: ${r.error}`);
  for (const r of mismatches.slice(0, 5)) console.log(`  mismatch: ${r.duplicateMismatch}`);
  process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
