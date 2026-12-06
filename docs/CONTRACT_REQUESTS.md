# Contract change requests

`shared/` is frozen. To change it, or a file another session owns, add an entry below.
A human reviews and applies it.

Template:

```
## <short title>
- Session: S2 / S3 / S4 / S5 / S6
- File(s): shared/src/...
- What: the exact change
- Why: what breaks or what you cannot build without it
- Local workaround: what you did meanwhile (marked TODO)
```

<!-- Add requests below this line. -->

## Contract v2 applied (hearts + revival), authorized change - 2026-12-06

- Session: S3 follow-up, branch `s3-contract-v2`, approved by the team.
- File(s): shared/src/types.ts, protocol.ts, scoring.ts, config.ts (+ tests), config/game.json,
  config/event.json (tier minCorrect only), client/src/main.ts (screen list), client/src/quiz/revival.ts (stub).
- What:
  - Hearts replace burnouts. `DifficultyPreset` loses windowLitIntervalMs, burnoutMs and
    maxBurnouts, and gains litChanceStart/PerFloor/Max, windowsPerFloorMin/Max, maxHearts and
    maxRevivals. Scoring: `pointsPerCorrectAnswer` -> `revivalBonus`; `burnoutPenalty` removed.
  - `Run`: burnouts -> boosts, misTaps, missedWindows, heartsLost; correct -> revivalCorrect (0 | 1 | null).
    New `RevivalOutcome`; optional `explain` on `QuestionWithAnswer` only.
  - Quiz endpoints and types removed. New `GET /api/run/:id/revival` and
    `POST /api/run/:id/revival/answer` (S4 implements them).
  - `FinishRunRequest { floors, boosts, misTaps, missedWindows, durationMs }`, and `FinishRunResponse`
    with score, tier, rank, isLeader, revivalCorrect, floors and survivalMs.
  - Admin: `AdminRunRow.correct` -> `revivalCorrect`, `AdminStatsResponse.quizzesAnswered` -> `revivalsAnswered`.
  - New `heartsLostIsPlausible` and `litChanceForFloor` in scoring.ts.
- Why: concept change, no end-of-game quiz.
- Still open from S3 above: totalPlayers in BoardSnapshot, the 'rate_limited' error code and the
  rateLimit setting (not part of v2). The boosts request below is resolved by v2.

## Add totalPlayers to BoardSnapshot

- Session: S3
- File(s): shared/src/types.ts
- What: add `totalPlayers: number` to `BoardSnapshot` ("number of different nicknames in the current event").
- Why: the board shows a "players today" counter; `totalRuns` counts repeat plays too.
- Local workaround: server sends `BoardSnapshot & { totalPlayers }` (`BoardSnapshotWithPlayers` in
  server/src/routes/board.ts); the board reads it as optional. TODO(S3) markers in both places.

## Add a 'rate_limited' ApiError code

- Session: S3
- File(s): shared/src/protocol.ts
- What: add `'rate_limited'` to the `ApiError['code']` union.
- Why: the run/board/WS routes answer 429 when one IP sends more than the rate limit (default 300 requests in 10 s).
- Local workaround: 429 responses use code `'bad_request'` plus a `Retry-After` header (TODO(S3) in run.ts).

## Boosts in FinishRunRequest (only if we want to store them)

- Session: S3
- File(s): shared/src/protocol.ts, shared/src/types.ts
- What: optional `boosts: number` in `FinishRunRequest` and `Run` (number of Air boosts given).
- Why: the S3 task asked to store boosts, but the contract has no such field and the score does
  not use it. Needed only if admin or the board should show it.
- Local workaround: none; the server ignores unknown fields. S3 can add a `boosts` column in a new
  migration once the contract has the field.

## Rate limit setting in event.json

- Session: S3
- File(s): shared/src/config.ts, shared/src/types.ts, config/event.json (owned by S5)
- What: add an optional `rateLimit?: { maxRequests: number; windowMs: number }` (positive integers)
  to `EventConfig` and `eventConfigSchema`, and add
  `"rateLimit": { "maxRequests": 300, "windowMs": 10000 }` to config/event.json.
- Why: many students share one eduroam / carrier NAT IP, so booth staff must be able to raise the
  per-IP limit without a code change.
- Local workaround: server/src/routes/run.ts reads `rateLimit` straight from config/event.json
  (`readRateLimitSettings`, TODO(S3)) because the zod schema drops unknown keys. Without the key
  the default 300 / 10 s applies. After the change, read `appState.config.event.rateLimit` instead.

## Admin v2 routes and types

- Session: S5 (branch `s5-admin`)
- File(s): shared/src/protocol.ts, client/src/net/api.ts (S6), docs/ARCHITECTURE.md (API table)
- What: move the admin types from `server/src/routes/admin.ts` / `client/src/admin/types.ts` into
  protocol.ts: `AdminRunDetails` (AdminRunRow + shortCode, preset, heartsLost, misTaps,
  missedWindows, boosts, survivalMs, claimedAt), `AdminStatsDetails` (+ eventStartedAt, players,
  averageScore, averageFloor, revivalSuccessRate, runsPer15Min, leader, activePreset, joinUrl),
  `AdminSettingsDetails` (+ tiers, revivalTopics, presets, topics), `SettingsUpdate`, and
  `ResetRequest.confirm: string` (required: the current event name typed by staff). Add to
  `ROUTES`: `adminRuns: '/api/admin/runs'` (GET `?q=`), `adminHideRunById: '/api/admin/run/:id/hide'`
  (`{ clientRunId, hidden }`), `adminClaimRun: '/api/admin/run/:id/claim'` (`{ clientRunId, claimed }`),
  `adminExportCsv: '/api/admin/export.csv'`, `adminPublicUrl: '/api/admin/public-url'` (`{ url }`).
  Settings is also `PUT`. Then `api.admin.reset` in net/api.ts must send `confirm`.
- Why: the S5 task asked for more stats, search, claim toggle with time, revival topics and CSV,
  which the frozen admin types do not have.
- Local workaround: both sides define the same types locally (TODO(S5) markers). The old contract
  routes (`POST settings`, `claim-prize`, `hide-run`) still work. `POST reset` without `confirm`
  answers 400, so the reset in net/api.ts does not work until it sends `confirm`.

## Revival question topics (for S4) and short run code on the results screen

- Session: S5
- File(s): server/src/routes/quiz.ts, client/src/quiz/ (S4)
- What: (1) pick the revival question only from `getRevivalTopics()` exported by
  `server/src/routes/admin.ts` (setting key `revivalTopics`, all topics when unset; admin makes sure
  at least one chosen topic has questions). (2) show the run's short code
  `runId.slice(0, 6).toUpperCase()` on the results screen, so staff can find the run in admin
  (search accepts nickname or code) when handing out the prize.
- Why: staff choose the revival topics in admin; two players can share a nickname.
- Local workaround: none; until then every topic can come up and staff search by nickname.

## Launch script posts the tunnel link (for S6)

- Session: S5
- File(s): scripts/ (S6)
- What: when the tunnel starts or restarts, run
  `curl -s -X POST http://127.0.0.1:$PORT/api/admin/public-url -H 'content-type: application/json' -d '{"url":"https://....trycloudflare.com"}'`
  straight to the server port (not through Vite or the tunnel). No PIN is needed from 127.0.0.1
  without `CF-Connecting-IP` / `X-Forwarded-For`. Answers `{ joinUrl }`; the board refreshes.
- Why: the board QR code must follow a new tunnel link without a restart.
- Local workaround: none needed; the link is runtime only and resets to `PUBLIC_URL` on restart.
