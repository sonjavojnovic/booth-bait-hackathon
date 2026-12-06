// Restart test: kill the server in the middle of a load test and prove nothing is lost.
//
//   npm run restart-test                 # own server on port 8091, 40 players
//   npm run restart-test -- --flaky      # also drop 30% of requests
//
// 1. starts its own server on --port (default 8091; the booth server on 8080 is not touched,
//    but both use data/allnighter.db, so run it before the event and reset the day after)
// 2. starts the load test against it
// 3. after 6 s kills the server (hard kill, like a crash) and starts it again 4 s later
// 4. the simulated phones keep retrying the same requests (like the outbox), so the load test
//    must still end with every player finished, 0 duplicates, and the board count right
// 5. restarts the server once more and checks the board count is the same (data is on disk)

import { spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream, mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { httpGet, sleep, waitForHealthy } from './lib/http';
import { repoPath } from './lib/paths';
import { spawnServer } from './lib/server';

const argv = process.argv.slice(2);
const portArg = argv.indexOf('--port');
const PORT = portArg >= 0 ? Number(argv[portArg + 1]) : 8091;
const BASE = `http://localhost:${PORT}`;
const KILL_AFTER_MS = 6000;
const DOWN_FOR_MS = 4000;

mkdirSync(repoPath('data/logs'), { recursive: true });
const serverLog = createWriteStream(repoPath('data/logs/restart-test-server.log'), { flags: 'a' });

function log(message: string): void {
  console.log(`[restart-test ${new Date().toLocaleTimeString()}] ${message}`);
}

function startServer(): ChildProcess {
  const child = spawnServer(PORT);
  for (const stream of [child.stdout, child.stderr]) {
    if (stream) createInterface({ input: stream }).on('line', (l) => serverLog.write(`${l}\n`));
  }
  return child;
}

function killed(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill('SIGKILL');
  });
}

async function boardTotal(): Promise<number> {
  const { status, body } = await httpGet(`${BASE}/api/board`, 5000);
  if (status !== 200) throw new Error(`GET /api/board answered ${status}`);
  return (JSON.parse(body) as { totalRuns: number }).totalRuns;
}

async function main(): Promise<void> {
  let server = startServer();
  if (!(await waitForHealthy(BASE, 60_000))) throw new Error('server did not start');
  log(`server up on ${BASE}`);

  const loadArgs = ['--import', 'tsx', 'scripts/loadtest.ts', '--url', BASE];
  loadArgs.push(
    '--players',
    '40',
    '--ramp',
    '8000',
    ...(argv.includes('--flaky') ? ['--flaky'] : []),
  );
  const load = spawn(process.execPath, loadArgs, { cwd: repoPath(''), stdio: 'inherit' });
  const loadDone = new Promise<number>((resolve) => load.on('exit', (code) => resolve(code ?? 1)));

  await sleep(KILL_AFTER_MS);
  log('KILLING the server mid-run (hard kill)');
  await killed(server);
  await sleep(DOWN_FOR_MS);
  log('starting the server again');
  server = startServer();
  if (!(await waitForHealthy(BASE, 60_000))) throw new Error('server did not restart');
  log('server is back; players flush their pending requests');

  const loadCode = await loadDone;
  const countBefore = await boardTotal();
  log(`load test exit code ${loadCode}; board totalRuns ${countBefore}. Restarting once more...`);
  await killed(server);
  server = startServer();
  if (!(await waitForHealthy(BASE, 60_000))) throw new Error('server did not restart');
  const countAfter = await boardTotal();
  await killed(server);

  const persisted = countAfter === countBefore;
  console.log(
    `${persisted ? 'PASS' : 'FAIL'}  runs survive a restart: ${countBefore} -> ${countAfter}`,
  );
  console.log(`${loadCode === 0 ? 'PASS' : 'FAIL'}  load test across a server kill`);
  process.exit(loadCode === 0 && persisted ? 0 : 1);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
