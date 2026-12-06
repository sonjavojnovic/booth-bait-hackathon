// Small HTTP helpers for the booth scripts (Node only).

import { lookup as systemLookup, Resolver, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';

// A brand-new trycloudflare.com name does not resolve for a few seconds. If the laptop asks its
// own DNS too early, Windows caches the "not found" answer for minutes. So the launcher resolves
// tunnel names through public resolvers directly and falls back to the system on any error.
const publicResolver = new Resolver({ timeout: 3000, tries: 1 });
publicResolver.setServers(['1.1.1.1', '8.8.8.8']);

const publicDnsLookup = ((
  hostname: string,
  options: { all?: boolean },
  callback: (...args: unknown[]) => void,
) => {
  publicResolver.resolve4(hostname, (error, addresses) => {
    if (error || addresses.length === 0) {
      systemLookup(hostname, options as never, callback as never);
      return;
    }
    if (options.all) {
      callback(
        null,
        addresses.map((address): LookupAddress => ({ address, family: 4 })),
      );
    } else {
      callback(null, addresses[0], 4);
    }
  });
}) as unknown as LookupFunction;

export interface GetResult {
  status: number;
  body: string;
}

/** GET with a timeout. Resolves to status 0 on any network error or timeout. */
export function httpGet(url: string, timeoutMs: number): Promise<GetResult> {
  return new Promise((resolve) => {
    const target = new URL(url);
    const client = target.protocol === 'https:' ? https : http;
    const lookup = target.hostname.endsWith('.trycloudflare.com') ? publicDnsLookup : undefined;
    const request = client.get(
      target,
      { timeout: timeoutMs, lookup, headers: { 'cache-control': 'no-cache' } },
      (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => (body += chunk));
        response.on('end', () => resolve({ status: response.statusCode ?? 0, body }));
        response.on('error', () => resolve({ status: 0, body: '' }));
      },
    );
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolve({ status: 0, body: '' }));
  });
}

/** True when GET <base>/api/health answers { ok: true }. */
export async function isHealthy(baseUrl: string, timeoutMs = 5000): Promise<boolean> {
  const { status, body } = await httpGet(`${baseUrl}/api/health`, timeoutMs);
  return status === 200 && body.includes('"ok":true');
}

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** Polls isHealthy until it answers or `totalMs` has passed. */
export async function waitForHealthy(
  baseUrl: string,
  totalMs: number,
  intervalMs = 500,
): Promise<boolean> {
  const deadline = Date.now() + totalMs;
  while (Date.now() < deadline) {
    if (await isHealthy(baseUrl, Math.min(5000, Math.max(1000, deadline - Date.now())))) {
      return true;
    }
    await sleep(intervalMs);
  }
  return false;
}

/** POST JSON to the local server. Throws with the status on a non-2xx answer. */
export async function postJson<T>(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${url} answered ${response.status}: ${text}`);
  return JSON.parse(text) as T;
}
