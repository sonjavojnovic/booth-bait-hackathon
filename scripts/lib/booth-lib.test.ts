import type { NetworkInterfaceInfo } from 'node:os';
import { describe, expect, it } from 'vitest';
import {
  cloudflaredCandidates,
  crashBackoffMs,
  isBuildStale,
  parseBoothArgs,
  parseTunnelUrl,
  pickLanIp,
} from './booth-lib';

describe('parseTunnelUrl', () => {
  it('finds the quick-tunnel link in cloudflared output', () => {
    const banner =
      '2026-12-06T05:00:00Z INF |  https://tender-owls-sing-quietly.trycloudflare.com                    |';
    expect(parseTunnelUrl(banner)).toBe('https://tender-owls-sing-quietly.trycloudflare.com');
  });

  it('ignores api.trycloudflare.com in error lines and lines without a link', () => {
    expect(
      parseTunnelUrl(
        'ERR failed to request quick Tunnel: Post "https://api.trycloudflare.com/tunnel"',
      ),
    ).toBeNull();
    expect(parseTunnelUrl('INF Registered tunnel connection')).toBeNull();
  });
});

function iface(address: string, internal = false): NetworkInterfaceInfo {
  return {
    address,
    internal,
    family: 'IPv4',
    netmask: '255.255.255.0',
    mac: '00:00:00:00:00:00',
    cidr: null,
  };
}

describe('pickLanIp', () => {
  it('prefers a real private adapter over WSL/Docker and loopback', () => {
    expect(
      pickLanIp({
        'vEthernet (WSL)': [iface('172.20.112.1')],
        'Loopback Pseudo-Interface 1': [iface('127.0.0.1', true)],
        'Wi-Fi': [iface('192.168.1.42')],
      }),
    ).toBe('192.168.1.42');
  });

  it('skips link-local addresses and returns null when nothing fits', () => {
    expect(pickLanIp({ Ethernet: [iface('169.254.3.4')] })).toBeNull();
    expect(pickLanIp({})).toBeNull();
  });

  it('accepts a public address when there is no private one (eduroam)', () => {
    expect(pickLanIp({ 'Wi-Fi': [iface('130.61.2.9')] })).toBe('130.61.2.9');
  });
});

describe('isBuildStale', () => {
  it('rebuilds when the build is missing or older than a source file', () => {
    expect(isBuildStale(null, 0)).toBe(true);
    expect(isBuildStale(100, 200)).toBe(true);
    expect(isBuildStale(300, 200)).toBe(false);
  });
});

describe('crashBackoffMs', () => {
  it('doubles up to 15 s', () => {
    expect([1, 2, 3, 4, 5, 9].map(crashBackoffMs)).toEqual([1000, 2000, 4000, 8000, 15000, 15000]);
  });
});

describe('cloudflaredCandidates', () => {
  it('checks CLOUDFLARED, PATH, then the usual install folders', () => {
    const list = cloudflaredCandidates('win32', { PATH: 'C:\\tools', CLOUDFLARED: 'D:\\cf.exe' });
    expect(list[0]).toBe('D:\\cf.exe');
    expect(list[1]).toMatch(/tools[\\/]cloudflared\.exe$/);
    expect(list).toContain('C:\\Program Files (x86)\\cloudflared\\cloudflared.exe');
    expect(cloudflaredCandidates('darwin', {})).toContain('/opt/homebrew/bin/cloudflared');
  });
});

describe('parseBoothArgs', () => {
  it('reads --lan, --port, --no-open and --no-build', () => {
    expect(parseBoothArgs([])).toEqual({ lan: false, port: 8080, open: true, build: true });
    expect(parseBoothArgs(['--lan', '--port', '9000', '--no-open', '--no-build'])).toEqual({
      lan: true,
      port: 9000,
      open: false,
      build: false,
    });
    expect(parseBoothArgs(['--port=abc']).port).toBe(8080);
  });
});
