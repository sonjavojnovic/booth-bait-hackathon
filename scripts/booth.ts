// One-click booth launcher: npm run booth   (or double-click start.bat / start.command)
//
// 1. checks cloudflared, builds the client if dist is missing or stale
// 2. starts the server (NODE_ENV=production, port 8080) and restarts it if it crashes
// 3. starts a Cloudflare quick tunnel, reads its https://*.trycloudflare.com link, waits until
//    <link>/api/health answers, then sets it as the join link, prints it with a QR code,
//    writes data/join-url.txt and opens /board and /admin
// 4. watches the tunnel: if cloudflared exits or the link fails 3 health checks in a row,
//    starts a new tunnel and pushes the NEW link (the board QR updates live)
//
// Keys: r = restart the server only (the link stays), t = new tunnel, q = quit.
// Fallback without internet: npm run booth -- --lan  (http://<lan-ip>:8080, no tunnel)

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { networkInterfaces, platform } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import QRCode from 'qrcode';
import {
  cloudflaredCandidates,
  cloudflaredInstallHelp,
  crashBackoffMs,
  isBuildStale,
  parseBoothArgs,
  parseTunnelUrl,
  pickLanIp,
} from './lib/booth-lib';
import { isHealthy, postJson, sleep, waitForHealthy } from './lib/http';
import { REPO_ROOT, repoPath } from './lib/paths';
import { spawnServer } from './lib/server';

const args = parseBoothArgs(process.argv.slice(2));
const LOCAL = `http://127.0.0.1:${args.port}`;
const LOG_DIR = repoPath('data/logs');
const TUNNEL_CHECK_EVERY_MS = 20_000;
const TUNNEL_FAILURES_BEFORE_RESTART = 3;
const TUNNEL_URL_TIMEOUT_MS = 60_000;
const TUNNEL_READY_TIMEOUT_MS = 90_000;

// ---- Console output ----

const color = (code: number) => (text: string) => `\x1b[${code}m${text}\x1b[0m`;
const green = color(32);
const yellow = color(33);
const red = color(31);
const bold = color(1);
const cyan = color(36);

function log(message: string): void {
  const time = new Date().toLocaleTimeString();
  console.log(`${cyan(time)}  ${message}`);
}

function logStream(name: string) {
  mkdirSync(LOG_DIR, { recursive: true });
  return createWriteStream(join(LOG_DIR, `${name}.log`), { flags: 'a' });
}

// ---- Child PIDs (to clean up after a launcher that was killed hard) ----

const PID_FILE = repoPath('data/booth-pids.json');
const childPids: { server?: number; cloudflared?: number } = {};

function savePid(name: 'server' | 'cloudflared', pid: number | undefined): void {
  childPids[name] = pid;
  try {
    writeFileSync(PID_FILE, JSON.stringify(childPids));
  } catch {
    // Not important enough to stop the booth.
  }
}

/**
 * If the port still answers and data/booth-pids.json lists children of an earlier launcher
 * (closed with the task manager, crashed...), stop them so this start can take the port.
 * Only when the port answers: after a reboot old PIDs may belong to other programs.
 */
async function stopLeftovers(): Promise<void> {
  if (!existsSync(PID_FILE) || !(await isHealthy(LOCAL, 1500))) return;
  try {
    const old = JSON.parse(readFileSync(PID_FILE, 'utf8')) as Record<string, number | undefined>;
    for (const [name, pid] of Object.entries(old)) {
      if (!pid) continue;
      try {
        process.kill(pid);
        log(yellow(`Stopped a leftover ${name} from an earlier start (pid ${pid}).`));
      } catch {
        // Already gone.
      }
    }
  } catch {
    // Unreadable file: ignore.
  }
  await sleep(1500);
}

// ---- 1. Checks and build ----

function findCloudflared(): string | null {
  return cloudflaredCandidates(platform(), process.env).find((path) => existsSync(path)) ?? null;
}

function newestMtime(path: string): number {
  if (!existsSync(path)) return 0;
  const stat = statSync(path);
  if (!stat.isDirectory()) return stat.mtimeMs;
  return Math.max(stat.mtimeMs, ...readdirSync(path).map((name) => newestMtime(join(path, name))));
}

function ensureBuild(): void {
  const builtIndex = repoPath('client/dist/index.html');
  const builtAt = existsSync(builtIndex) ? statSync(builtIndex).mtimeMs : null;
  const sources = [
    'client/src',
    'client/public',
    'client/index.html',
    'client/board.html',
    'client/admin.html',
    'client/vite.config.ts',
    'shared/src',
  ];
  const newest = Math.max(...sources.map((s) => newestMtime(repoPath(s))));
  if (!isBuildStale(builtAt, newest)) {
    log('Client build is up to date.');
    return;
  }
  log(builtAt === null ? 'No client build yet: building...' : 'Sources changed: rebuilding...');
  const result = spawnSync('npm', ['run', 'build'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    shell: true,
  });
  if (result.status !== 0) {
    console.error(red('Build failed. Fix the error above, then start again.'));
    process.exit(1);
  }
}

// ---- 2. Server supervisor ----

class ServerSupervisor {
  private child: ChildProcess | null = null;
  private stopping = false;
  private intentional = false;
  private crashes: number[] = [];
  private readonly logFile = logStream('server');
  /** Passed as PUBLIC_URL on every (re)start. */
  publicUrl = '';

  constructor(
    private readonly port: number,
    private readonly onReady: () => void,
  ) {}

  start(): void {
    const child = spawnServer(this.port, this.publicUrl);
    savePid('server', child.pid);
    this.child = child;
    this.pipeOutput(child);
    child.on('exit', (code, signal) => this.onExit(child, code, signal));
    void waitForHealthy(LOCAL, 60_000).then((ok) => {
      if (this.child !== child) return;
      if (ok) {
        log(green(`Server is up on ${LOCAL} (pid ${child.pid}).`));
        this.onReady();
      } else {
        log(red('Server did not answer /api/health within 60 s. See data/logs/server.log.'));
      }
    });
  }

  /** Restart on purpose ("r" key). The tunnel keeps pointing at the port, so the link stays. */
  restart(): void {
    if (!this.child) return this.start();
    log(yellow('Restarting the server (the join link stays the same)...'));
    this.intentional = true;
    this.child.kill();
  }

  stop(): void {
    this.stopping = true;
    this.child?.kill();
  }

  private onExit(child: ChildProcess, code: number | null, signal: string | null): void {
    if (this.child !== child) return;
    this.child = null;
    if (this.stopping) return;
    if (this.intentional) {
      this.intentional = false;
      this.start();
      return;
    }
    const now = Date.now();
    this.crashes = [...this.crashes.filter((t) => now - t < 60_000), now];
    const wait = crashBackoffMs(this.crashes.length);
    log(red(`Server stopped (code ${code ?? signal}). Restarting in ${wait / 1000} s...`));
    setTimeout(() => {
      if (!this.stopping && !this.child) this.start();
    }, wait);
  }

  /** Full Fastify logs go to data/logs/server.log; only warnings and errors show here. */
  private pipeOutput(child: ChildProcess): void {
    for (const stream of [child.stdout, child.stderr]) {
      if (!stream) continue;
      createInterface({ input: stream }).on('line', (line) => {
        this.logFile.write(`${line}\n`);
        const important = summarizeServerLine(line);
        if (important) log(`${yellow('[server]')} ${important}`);
      });
    }
  }
}

function summarizeServerLine(line: string): string | null {
  try {
    const entry = JSON.parse(line) as { level?: number; msg?: string; err?: { message?: string } };
    if ((entry.level ?? 0) >= 40) return `${entry.msg ?? ''} ${entry.err?.message ?? ''}`.trim();
    return null;
  } catch {
    return line.trim() === '' ? null : line; // Not JSON: a crash trace or console.error.
  }
}

// ---- 3. Tunnel supervisor ----

class TunnelSupervisor {
  private child: ChildProcess | null = null;
  private stopping = false;
  private restarts = 0;
  private failures = 0;
  private checking = false;
  private readonly logFile = logStream('cloudflared');
  url: string | null = null;

  constructor(
    private readonly bin: string,
    private readonly port: number,
    private readonly onUrl: (url: string, previous: string | null) => Promise<void>,
  ) {
    setInterval(() => void this.check(), TUNNEL_CHECK_EVERY_MS).unref();
  }

  start(): void {
    log('Starting the Cloudflare quick tunnel...');
    const child = spawn(
      this.bin,
      ['tunnel', '--no-autoupdate', '--url', `http://localhost:${this.port}`],
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
    );
    this.child = child;
    savePid('cloudflared', child.pid);
    let found = false;
    const onLine = (line: string) => {
      this.logFile.write(`${line}\n`);
      const url = parseTunnelUrl(line);
      if (url && !found && this.child === child) {
        found = true;
        void this.confirm(child, url);
      }
    };
    for (const stream of [child.stdout, child.stderr]) {
      if (stream) createInterface({ input: stream }).on('line', onLine);
    }
    child.on('error', (error) => log(red(`cloudflared could not start: ${error.message}`)));
    child.on('exit', (code) => {
      if (this.child !== child || this.stopping) return;
      log(red(`cloudflared exited (code ${code}).`));
      this.replace('cloudflared exited');
    });
    setTimeout(() => {
      if (!found && this.child === child) {
        log(red('cloudflared printed no link within 60 s (see data/logs/cloudflared.log).'));
        this.replace('no link');
      }
    }, TUNNEL_URL_TIMEOUT_MS).unref();
  }

  /** Waits until the new link answers through Cloudflare, then announces it. */
  private async confirm(child: ChildProcess, url: string): Promise<void> {
    log(`Tunnel link: ${url}  (waiting until it answers...)`);
    const ok = await waitForHealthy(url, TUNNEL_READY_TIMEOUT_MS, 2000);
    if (this.child !== child) return;
    if (!ok) {
      log(red('The new link did not answer within 90 s.'));
      this.replace('link never answered');
      return;
    }
    const previous = this.url;
    this.url = url;
    this.failures = 0;
    this.restarts = 0;
    await this.onUrl(url, previous);
  }

  /** "t" key, or 3 failed health checks: throw this tunnel away and start a new one. */
  replace(reason: string): void {
    if (this.stopping) return;
    const old = this.child;
    this.child = null;
    old?.kill();
    this.restarts += 1;
    const wait = crashBackoffMs(this.restarts);
    log(yellow(`New tunnel in ${wait / 1000} s (${reason}). The link WILL change.`));
    setTimeout(() => {
      if (!this.stopping && !this.child) this.start();
    }, wait);
  }

  stop(): void {
    this.stopping = true;
    this.child?.kill();
  }

  private async check(): Promise<void> {
    if (!this.url || !this.child || this.checking || this.stopping) return;
    this.checking = true;
    try {
      // If the server itself is down (crash, "r"), the tunnel is not to blame.
      if (!(await isHealthy(LOCAL, 3000))) return;
      if (await isHealthy(this.url, 8000)) {
        if (this.failures > 0) log(green('Tunnel answers again.'));
        this.failures = 0;
        return;
      }
      this.failures += 1;
      log(
        yellow(`Tunnel health check failed (${this.failures}/${TUNNEL_FAILURES_BEFORE_RESTART}).`),
      );
      if (this.failures >= TUNNEL_FAILURES_BEFORE_RESTART) {
        this.failures = 0;
        this.replace('3 failed health checks');
      }
    } finally {
      this.checking = false;
    }
  }
}

// ---- Announcing the join link ----

async function pushJoinUrl(url: string): Promise<void> {
  try {
    await postJson(`${LOCAL}/api/admin/public-url`, { url });
  } catch (error) {
    log(red(`Could not set the join link on the server: ${(error as Error).message}`));
  }
}

async function printJoinLink(url: string, isNew: boolean): Promise<void> {
  const qr = await QRCode.toString(url, { type: 'terminal', errorCorrectionLevel: 'L' });
  console.log('');
  if (isNew) {
    const banner = '  NEW LINK, QR UPDATED  ';
    console.log(red(bold('#'.repeat(banner.length + 4))));
    console.log(red(bold(`# ${banner} #`)));
    console.log(red(bold('#'.repeat(banner.length + 4))));
    console.log(
      yellow('The board QR has updated by itself. Old links and QR photos no longer work.'),
    );
  }
  console.log(qr);
  console.log(`  ${bold('Players open:')} ${green(bold(url))}`);
  console.log(`  Board (big screen): ${LOCAL.replace('127.0.0.1', 'localhost')}/board`);
  console.log(`  Admin:              ${LOCAL.replace('127.0.0.1', 'localhost')}/admin`);
  console.log(
    `  Keys: ${bold('r')} restart server (link stays)  ${args.lan ? '' : `${bold('t')} new tunnel  `}${bold('q')} quit`,
  );
  console.log('');
}

function openBrowser(url: string): void {
  const os = platform();
  const [cmd, cmdArgs] =
    os === 'win32'
      ? ['cmd', ['/c', 'start', '""', url]]
      : os === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  // windowsVerbatimArguments: pass `start "" <url>` to cmd exactly as written.
  spawn(cmd, cmdArgs, {
    stdio: 'ignore',
    detached: true,
    windowsHide: true,
    windowsVerbatimArguments: os === 'win32',
  })
    .on('error', () => log(yellow(`Open ${url} in a browser.`)))
    .unref();
}

// ---- Main ----

let server: ServerSupervisor;
let tunnel: TunnelSupervisor | null = null;
let joinUrl = '';
let browserOpened = false;

async function announce(url: string, previous: string | null): Promise<void> {
  joinUrl = url;
  server.publicUrl = url;
  await pushJoinUrl(url);
  writeFileSync(repoPath('data/join-url.txt'), `${url}\n`);
  await printJoinLink(url, previous !== null && previous !== url);
  if (args.open && !browserOpened) {
    browserOpened = true;
    openBrowser(`http://localhost:${args.port}/board`);
    openBrowser(`http://localhost:${args.port}/admin`);
  }
}

function onServerReady(): void {
  // After a restart the server already has PUBLIC_URL; pushing again is harmless.
  if (joinUrl) void pushJoinUrl(joinUrl);
}

function shutdown(): void {
  log('Stopping...');
  tunnel?.stop();
  server?.stop();
  setTimeout(() => process.exit(0), 500);
}

function listenForKeys(): void {
  if (!process.stdin.isTTY) return;
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (key: string) => {
    if (key === 'r' || key === 'R') server.restart();
    else if ((key === 't' || key === 'T') && tunnel) tunnel.replace('requested with "t"');
    else if (key === 'q' || key === 'Q' || key === '\u0003') shutdown();
    else if (key === '\r' || key === 'h') void printJoinLink(joinUrl || '(no link yet)', false);
  });
}

async function main(): Promise<void> {
  console.log(bold(`\nALL-NIGHTER booth launcher ${args.lan ? '(LAN fallback)' : ''}\n`));
  const cloudflared = args.lan ? null : findCloudflared();
  if (!args.lan && !cloudflared) {
    console.error(red(cloudflaredInstallHelp(platform())));
    process.exit(1);
  }
  await stopLeftovers();
  if (await isHealthy(LOCAL, 1500)) {
    console.error(red(`Something already answers on port ${args.port} (an old booth window?).`));
    console.error('Close it, or start on another port: npm run booth -- --port 8081');
    process.exit(1);
  }
  if (args.build) ensureBuild();

  server = new ServerSupervisor(args.port, onServerReady);
  if (args.lan) {
    const ip = pickLanIp(networkInterfaces());
    if (!ip) {
      console.error(red('No LAN address found. Is the laptop connected to a network?'));
      process.exit(1);
    }
    server.publicUrl = `http://${ip}:${args.port}`;
    log(yellow('LAN fallback: phones must be on the same network as this laptop (plain http).'));
  }
  server.start();
  if (!(await waitForHealthy(LOCAL, 60_000))) {
    console.error(red('The server did not start. See data/logs/server.log.'));
    shutdown();
    return;
  }
  listenForKeys();

  if (args.lan) {
    await announce(server.publicUrl, null);
    return;
  }
  log(`cloudflared: ${cloudflared}`);
  tunnel = new TunnelSupervisor(cloudflared!, args.port, announce);
  tunnel.start();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('exit', () => {
  tunnel?.stop();
  server?.stop();
});

main().catch((error: unknown) => {
  console.error(error);
  shutdown();
});
