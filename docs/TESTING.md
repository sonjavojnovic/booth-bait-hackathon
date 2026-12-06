# Booth testing (S6)

Run on 2026-12-06 on the booth-style Windows 10 laptop, Node 22.21.0, cloudflared from winget,
home internet (no IPv6). Commands are in README "Running at the booth".

## 1. Launcher with a real tunnel (`npm run booth`)

```
5:56:02  Server is up on http://127.0.0.1:8080 (pid 19900).
5:56:02  cloudflared: C:\Program Files (x86)\cloudflared\cloudflared.exe
5:56:02  Starting the Cloudflare quick tunnel...
5:56:08  Tunnel link: https://colleagues-solved-symbol-constantly.trycloudflare.com  (waiting until it answers...)
  <large QR code>
  Players open: https://colleagues-solved-symbol-constantly.trycloudflare.com
  Board (big screen): http://localhost:8080/board
  Admin:              http://localhost:8080/admin
```

- `data/join-url.txt` and `GET /api/board` `joinUrl` both had the new link.
- Through the tunnel (Cloudflare adds gzip):

| Path                    | Cache-Control                         | Encoding |
| ----------------------- | ------------------------------------- | -------- |
| `/`                     | `no-cache`                            | gzip     |
| `/assets/index-*.js`    | `public, max-age=31536000, immutable` | gzip     |
| `/sw.js`                | `no-cache`                            | gzip     |
| `/manifest.webmanifest` | `no-cache`                            | gzip     |
| `/board`                | `no-cache`                            | gzip     |

## 2. Load tests (`npm run loadtest`)

50 players, 3 board WebSockets, 20 s ramp, each player: start (+ repeat), GET revival,
60% answer revival (+ repeat), finish (+ repeat).

| Run                                    | Finished       | Duplicates | p50 / p95 / max   | Requests | Dropped on purpose (before / after) |
| -------------------------------------- | -------------- | ---------- | ----------------- | -------- | ----------------------------------- |
| localhost                              | 50/50 (100%)   | 0          | 2 / 5 / 87 ms     | 312      | -                                   |
| localhost `--flaky`                    | 50/50 (100%)   | 0          | 2 / 5 / 76 ms     | 392      | 70 / 74                             |
| localhost burst, 150 players, 1 s ramp | 150/150 (100%) | 0          | 15 / 41 / 110 ms  | 952      | -                                   |
| tunnel                                 | 50/50 (100%)   | 0          | 47 / 103 / 227 ms | 308      | -                                   |
| tunnel `--flaky`                       | 50/50 (100%)   | 0          | 47 / 101 / 178 ms | 387      | 61 / 71                             |

Every run: PASS unique runs = N, PASS board totalRuns grew by exactly N, PASS repeated requests
gave the same answer, PASS all 3 board WebSockets saw the final count. 0 network errors, 0 429,
0 5xx. Tunnel `--flaky` output:

```
Load test 210c: 50 players, 3 boards, https://colleagues-solved-symbol-constantly.trycloudflare.com, FLAKY (30% dropped), ramp 20 s, shared IP
| players finished (eventual success) | 50/50 (100.0%) |
| requests sent / answered | 387 / 387 |
| dropped on purpose (before / after server) | 61 / 71 |
| network errors / 429 / 5xx | 0 / 0 / 0 |
| latency p50 / p95 / max | 47 / 101 / 178 ms |
PASS  all players finished: 50/50
PASS  unique runs: 50
PASS  board totalRuns grew by exactly N (0 duplicates): 300 -> 350 (+50)
PASS  repeated requests gave the same answer: 0 mismatches
PASS  board WebSockets saw the final count: 350 (32 msgs, 0 reconnects) x3
```

"Dropped after" means the server handled the request and the answer was thrown away, so the
retry was a true duplicate: the server's clientRunId idempotency absorbed all of them.

## 2b. Load test with contract v3 (email, one run per email), 2026-12-06

Contract v3 was not on `origin/main` yet, so the server ran from a throwaway checkout of
`origin/s3-contract-v3` merged with `origin/main` (port 8092, its own empty database). Each
player now sends a unique fake email `lt-<n>-<random>@example.invalid`; a retried start reuses
the same clientRunId and email. Two new checks: retried starts never get 409, and a used email
with a new clientRunId gets `409 email_already_played` without creating a run.

| Run                 | Finished     | Duplicates | p50 / p95 / max | Requests | Dropped (before / after) | Retried-start 409s | Used email -> 409 |
| ------------------- | ------------ | ---------- | --------------- | -------- | ------------------------ | ------------------ | ----------------- |
| localhost           | 50/50 (100%) | 0          | 4 / 8 / 122 ms  | 313      | -                        | 0                  | PASS              |
| localhost `--flaky` | 50/50 (100%) | 0          | 4 / 7 / 162 ms  | 364      | 47 / 55                  | 0                  | PASS              |

`--flaky` output:

```
Load test 843b: 50 players, 3 boards, http://localhost:8092, FLAKY (30% dropped), ramp 20 s, one IP per player
| players finished (eventual success) | 50/50 (100.0%) |
| requests sent / answered | 364 / 364 |
| dropped on purpose (before / after server) | 47 / 55 |
| network errors / 429 / 5xx | 0 / 0 / 0 |
| latency p50 / p95 / max | 4 / 7 / 162 ms |
PASS  all players finished: 50/50
PASS  unique runs: 50
PASS  board totalRuns grew by exactly N (0 duplicates): 50 -> 100 (+50)
PASS  retried starts never got 409: 0 x 409
PASS  used email + new clientRunId -> 409 email_already_played (no new run): 409 email_already_played
PASS  repeated requests gave the same answer: 0 mismatches
PASS  board WebSockets saw the final count: 100 (31 msgs, 0 reconnects) x3
```

55 answers (all request types, starts included) were thrown away after the server handled
them, so those retries were true duplicates; none of the retried starts got a 409. The server log (1371 lines) contains no email
(`grep -c example.invalid` = 0). Client: `api.test.ts` / `outbox.test.ts` check that 409 is not
retried and that the start request and any email never reach localStorage.

Until contract v3 is merged to `main`, the new 409 check is expected to FAIL against a `main`
server, which ignores the email (not run, to keep test runs out of the real database).

## 3. Restart checks

### 3a. Server killed during a load test (`npm run restart-test -- --flaky`)

Own server on port 8091, 40 players with 30% drops, server hard-killed 6 s in, back 4 s later.

```
6:05:11  KILLING the server mid-run (hard kill)
6:05:15  starting the server again
6:05:18  server is back; players flush their pending requests
| players finished (eventual success) | 40/40 (100.0%) |
| network errors / 429 / 5xx | 130 / 0 / 0 |
PASS  all players finished: 40/40
PASS  unique runs: 40
PASS  board totalRuns grew by exactly N (0 duplicates): 418 -> 458 (+40)
PASS  repeated requests gave the same answer: 0 mismatches
PASS  board WebSockets saw the final count: 458 (23 msgs, 7 reconnects) x3
PASS  runs survive a restart: 458 -> 458
PASS  load test across a server kill
```

### 3b. Server crash under the launcher

Killed the server process (`Stop-Process -Force`) while `npm run booth` ran:

```
5:59:49  Server stopped (code 4294967295). Restarting in 1 s...
5:59:53  Server is up on http://127.0.0.1:8080 (pid 2748).
```

Join link unchanged (`colleagues-solved-symbol-constantly`), board `joinUrl` unchanged.

### 3c. cloudflared killed (`taskkill /IM cloudflared.exe /F`)

```
6:00:09  cloudflared exited (code 1).
6:00:09  New tunnel in 1 s (cloudflared exited). The link WILL change.
6:00:14  Tunnel link: https://bent-additional-supplemental-membrane.trycloudflare.com
############################
#   NEW LINK, QR UPDATED   #
############################
```

A board WebSocket client watching `joinUrl`:

```
6:00:07 board joinUrl = https://colleagues-solved-symbol-constantly.trycloudflare.com
6:00:19 board joinUrl = https://bent-additional-supplemental-membrane.trycloudflare.com
```

New link live on the board 10 s after the kill.

### 3d. Pending outbox flushes (real Chrome, `http://localhost:8080`)

1. Service worker active, cache `allnighter-60d8b0460e66` with 11 files (index.html, 3 JS, 1 CSS,
   icons, manifest).
2. Network set to Offline, page reloaded: the intro screen loaded fully from the service worker.
3. Still offline: put a finish request for a real run into the outbox (localStorage) and reloaded.
   The page sent it at load and kept retrying (`net::ERR_INTERNET_DISCONNECTED` x5, with backoff).
4. Network back on: the next retry got `200`, the outbox was `[]` and the run was on the board
   (score 26, sticker).

## 4. Other checks

- `--lan`: join link `http://192.168.15.102:8080`, `/api/health` answers on it, board `joinUrl` set.
- `npm run backup` -> `data/allnighter-backup-20261206-060753.db` (176 KB) while the server ran.
- `npm run reset-day -- --yes`: backup, then new event #2, board empty.
- `npm run size`: player page 22.7 KB gzipped, all of client/dist 40.3 KB (budget 300 KB).
- `npm run build`, `npm test` (210 + 9 tests), `npm run lint`: pass.

## Not tested here (needs humans on real phones)

See the list in the S6 summary / README: real phones on mobile data and eduroam, iOS Safari
service worker and "Add to Home Screen", the `r` key in an interactive terminal, the
"3 failed health checks" path (only cloudflared exit was tested), and a tunnel link change with a
phone that still has a queued result.
