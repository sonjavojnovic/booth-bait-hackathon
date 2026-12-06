// Pure helpers for the booth launcher (scripts/booth.ts). Tested in booth-lib.test.ts.

import type { NetworkInterfaceInfo } from 'node:os';
import { join } from 'node:path';

const TUNNEL_URL = /https:\/\/([a-z0-9-]+)\.trycloudflare\.com/gi;

/** The quick-tunnel link in a line of cloudflared output, or null. Skips api.trycloudflare.com. */
export function parseTunnelUrl(text: string): string | null {
  for (const match of text.matchAll(TUNNEL_URL)) {
    const sub = match[1]!.toLowerCase();
    if (sub !== 'api' && sub.includes('-')) return `https://${sub}.trycloudflare.com`;
  }
  return null;
}

const VIRTUAL_ADAPTER =
  /vEthernet|virtualbox|vmware|vmnet|docker|wsl|hyper-v|loopback|tailscale|zerotier|utun|bridge|veth/i;

function isPrivateIPv4(address: string): boolean {
  const [a, b] = address.split('.').map(Number);
  if (a === 10 || (a === 192 && b === 168)) return true;
  return a === 172 && b !== undefined && b >= 16 && b <= 31;
}

/**
 * The laptop's LAN address for the --lan fallback: an external IPv4 address, preferring
 * private ranges (192.168/10/172.16-31) and skipping virtual adapters (WSL, Docker, VMs, VPNs).
 */
export function pickLanIp(
  interfaces: Record<string, NetworkInterfaceInfo[] | undefined>,
): string | null {
  const candidates: Array<{ name: string; address: string }> = [];
  for (const [name, infos] of Object.entries(interfaces)) {
    for (const info of infos ?? []) {
      if (info.family === 'IPv4' && !info.internal && !info.address.startsWith('169.254.')) {
        candidates.push({ name, address: info.address });
      }
    }
  }
  const score = (c: { name: string; address: string }) =>
    (VIRTUAL_ADAPTER.test(c.name) ? 0 : 2) + (isPrivateIPv4(c.address) ? 1 : 0);
  candidates.sort((x, y) => score(y) - score(x));
  return candidates[0]?.address ?? null;
}

/** True when the client build is missing or older than its newest source file. */
export function isBuildStale(builtAtMs: number | null, newestSourceMs: number): boolean {
  return builtAtMs === null || newestSourceMs > builtAtMs;
}

/** Wait before restarting a crashed process: 1 s, 2 s, 4 s ... up to 15 s. */
export function crashBackoffMs(recentCrashes: number): number {
  return Math.min(15_000, 1000 * 2 ** Math.max(0, recentCrashes - 1));
}

/** Places cloudflared is usually installed, besides PATH. */
export function cloudflaredCandidates(
  platform: NodeJS.Platform,
  env: Record<string, string | undefined>,
): string[] {
  const exe = platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  const fromPath = (env.PATH ?? env.Path ?? '')
    .split(platform === 'win32' ? ';' : ':')
    .filter(Boolean)
    .map((dir) => join(dir, exe));
  const known =
    platform === 'win32'
      ? [
          'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
          'C:\\Program Files\\cloudflared\\cloudflared.exe',
          env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', exe) : '',
        ]
      : ['/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared', '/usr/bin/cloudflared'];
  return [env.CLOUDFLARED ?? '', ...fromPath, ...known].filter(Boolean);
}

export function cloudflaredInstallHelp(platform: NodeJS.Platform): string {
  const lines = ['cloudflared is not installed (it makes the public https link for phones).', ''];
  if (platform === 'win32') {
    lines.push(
      'Windows: open PowerShell and run',
      '    winget install --id Cloudflare.cloudflared',
      'then close this window and double-click start.bat again.',
    );
  } else if (platform === 'darwin') {
    lines.push('macOS: run', '    brew install cloudflared', 'then start again.');
  } else {
    lines.push(
      'Linux: see https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/',
    );
  }
  lines.push(
    '',
    'Or set CLOUDFLARED=<full path to cloudflared>.',
    'No internet at the venue? Start the LAN fallback: npm run booth -- --lan',
  );
  return lines.join('\n');
}

export interface BoothArgs {
  lan: boolean;
  port: number;
  open: boolean;
  build: boolean;
}

export function parseBoothArgs(argv: string[]): BoothArgs {
  const args: BoothArgs = { lan: false, port: 8080, open: true, build: true };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--lan') args.lan = true;
    else if (arg === '--no-open') args.open = false;
    else if (arg === '--no-build') args.build = false;
    else if (arg === '--port') args.port = Number(argv[++i]);
    else if (arg?.startsWith('--port=')) args.port = Number(arg.slice('--port='.length));
  }
  if (!Number.isInteger(args.port) || args.port <= 0 || args.port > 65535) args.port = 8080;
  return args;
}
