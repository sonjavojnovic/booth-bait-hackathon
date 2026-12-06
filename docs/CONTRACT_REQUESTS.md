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

## Contract v3 applied (email, one run per email), authorized change, 2026-12-06

- Session: S3 contract v3, branch `s3-contract-v3`, approved by the team.
- File(s): shared/src/protocol.ts, shared/src/types.ts (header only); S3 files server/src/db.ts,
  server/src/email.ts, server/src/routes/run.ts; compile-only: client/src/game/runApi.ts,
  client/src/game/introScreen.ts.
- What:
  - `StartRunRequest.email: string` (required). `ApiError.code` gains `'email_already_played'`
    (409 from `POST /api/run/start`).
  - `AdminRunRow.email?: string | null`. TODO(S5): optional for now only so `admin.ts` compiles;
    the admin session fills it from `RunRow.email` and then makes it required.
  - `ROUTES.adminDeleteEmails` (`/api/admin/delete-emails`) and `ROUTES.adminAllowReplay`
    (`/api/admin/allow-replay`), with `DeleteEmailsRequest { confirm: 'DELETE' }`,
    `DeleteEmailsResponse { cleared }`, `AllowReplayRequest { runId }`,
    `AllowReplayResponse { runId, released }`. S5 implements them with `deleteAllEmails()` and
    `allowReplay()` from server/src/db.ts.
  - Email is NOT in `Run`, `BoardEntry`, `BoardSnapshot` or anything the board/game read.
  - DB migration 4: `runs.email` + unique index `(event_id, email) WHERE email IS NOT NULL`.
- Why: one run per person per event; staff need a way to delete the personal data.
- Follow-ups: S2 adds the email field to the intro form (`introScreen.ts` passes '' for now, so the
  server answers 400 "Please enter a valid email" until then). S5 shows the email in /admin and
  the CSV and adds the two routes.
- Deviation: the spec asked to change `createRunOnce` to return `{ kind }`. To keep the tests of
  admin and quiz (which call `createRunOnce` and use the row) compiling, the new behavior is
  `startRunOnce()` returning `{ kind: 'run', row } | { kind: 'emailTaken' }`, and `createRunOnce()`
  is a thin wrapper around it that returns the row and throws `RunStateError('conflict')` if the
  email is taken.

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

## Enabled quiz topics in admin settings

- Session: S4 (revival)
- File(s): shared/src/protocol.ts (`AdminSettings`), server/src/routes/admin.ts (S5), client/src/admin/ (S5)
- What: add `quizTopics: QuizTopic[]` to `AdminSettings` / `UpdateSettingsRequest`. S5 stores it in the
  `settings` table under key `quizTopics` as a JSON array, e.g. `["ide","air"]`.
- Why: the revival question should come only from topics staff enabled in /admin.
- Local workaround: `server/src/routes/quiz.ts` already reads the `quizTopics` settings key if it
  exists (unknown topics ignored; missing, empty or invalid = all topics). TODO(S5) marker there.

## Show the run short code in /admin

- Session: S4 (revival + results)
- File(s): client/src/admin/ (S5)
- What: show each run's short code (first 6 letters/digits of the run id, upper case, e.g.
  `4644C5` for `4644c540-dafe-...`) in the runs list, and let staff filter by it.
- Why: the results screen shows this code under "Show this screen at the booth" so staff can find
  the run and press claim-prize.
- Local workaround: none needed on the results side (`shortCode()` in client/src/quiz/resultsState.ts).

## DATA_DIR env for a throwaway test database

- Session: S6 (booth)
- File(s): server/src/paths.ts (S1/S3)
- What: `data: process.env.DATA_DIR ? resolve(process.env.DATA_DIR) : fromRepoRoot('data/')`.
- Why: `npm run loadtest` and `npm run restart-test` must write into the real `data/allnighter.db`
  today (nicknames `LT....`), so the board has to be reset after testing. With DATA_DIR,
  restart-test could start its own server on a temp folder and leave the booth data alone.
- Local workaround: documented in README "Checks before doors open": run tests before the event,
  then `npm run reset-day`.
