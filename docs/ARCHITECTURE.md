# ALL-NIGHTER architecture

A 60-second mobile web game for a JetBrains booth. Players scan a QR code and tap lit dorm
windows to give students an Air boost. They have hearts (`maxHearts`, 3): tapping a window that
is not lit costs one, and a lit window that scrolls out of the frame untapped costs one (windows
have no timers). At 0 hearts exactly one revival question pops up: correct = +1 heart and play
continues, wrong = game over. Then a results screen with score, rank and merch tier.
Before playing, the player enters a nickname and an email; each email plays once per event.
`/board` runs on a big screen, staff use `/admin`.

## Flow (contract v2, email from contract v3)

```
phone: intro -> game (-> revival overlay) -> results
         |       |          |                  |
         |  POST /api/run/start             (nickname, email -> runId, seed, preset; 409 if email played)
         |       GET  /api/run/:id/revival  (prefetched at run start; question WITHOUT answer)
         |                  POST /api/run/:id/revival/answer (-> correct, correctIndex, heartsGranted)
         |                                     POST /api/run/:id/finish
         |                                     (floors, boosts, misTaps, missedWindows, durationMs
         |                                      -> score, tier, rank, isLeader)
board:  GET /api/board once, then WS /ws/board for live updates
admin:  /api/admin/* with header x-admin-pin
```

## Layout

```
shared/src/        THE CONTRACT (frozen; contract v2 applied 2026-12-06)
  types.ts         Run, Question, QuestionWithAnswer, Tier, DifficultyPreset, RevivalOutcome, BoardSnapshot...
  protocol.ts      ROUTES, request/response types, WS messages, admin types
  scoring.ts       computeScore, computeTier, maxPlausibleFloors, heartsLostIsPlausible,
                   litChanceForFloor (pure, tested)
  random.ts        createRng(seed): seeded random numbers shared by client and server
  config.ts        zod schemas + loadConfig() for config/*.json (NODE ONLY)
  index.ts         browser-safe barrel: import from '@allnighter/shared'
config/            game.json, quiz.json, event.json
server/src/
  index.ts         Fastify boot, /api/health, registers route plugins, serves client/dist
  appState.ts      mutable runtime state: publicUrl (env PUBLIC_URL) + loaded config
  db.ts            SQLite (data/allnighter.db, WAL), migrations, getCurrentEvent()
  paths.ts         absolute paths to config/, data/, client/dist/
  clientIp.ts      real client IP from CF-Connecting-IP
  ws.ts            WS /ws/board plugin
  routes/          run.ts, board.ts, quiz.ts, admin.ts (one Fastify plugin each)
client/
  index.html, board.html, admin.html   Vite multi-page entries
  src/main.ts      screen router: register(name, screen), go(name, data)
  src/canvas.ts    180x320 pixel canvas, integer scaling, smoothing off
  src/placeholder.ts  temporary tap-to-continue screens
  src/game/        'intro' and 'game' screens
  src/quiz/        revival overlay (revival.ts) and 'results' screen
  src/board/       scoreboard page
  src/admin/       admin page
  src/net/api.ts   typed fetch wrapper (+ retry queue, TODO)
  public/          static files (icons, manifest)
scripts/           booth scripts (tunnel, launch)
data/              SQLite database (git-ignored)
```

Import rules:

- Client code imports only `@allnighter/shared` (never `@allnighter/shared/config`, it uses `node:fs`).
- Server code may import both.
- The server runs TypeScript directly with `tsx` in dev and production. `npm run build` type-checks
  shared and server, and builds the client into `client/dist`.

## API

Every POST body has `clientRunId` and is **idempotent**: the same request twice gives the same
result. Errors return `ApiError { error, code }`. Types live in `shared/src/protocol.ts`.

| Method | Path                          | Request                                                                   | Response                                                                                                    | Owner |
| ------ | ----------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ----- |
| GET    | `/api/health`                 | -                                                                         | `{ ok: true }`                                                                                              | S1    |
| POST   | `/api/run/start`              | `StartRunRequest { clientRunId, nickname, email }`                        | `StartRunResponse` (400 `bad_request`, 409 `email_already_played`)                                          | S3    |
| POST   | `/api/run/:id/finish`         | `FinishRunRequest { floors, boosts, misTaps, missedWindows, durationMs }` | `FinishRunResponse { score, tier, rank, isLeader, revivalCorrect, floors, survivalMs }` (422 `implausible`) | S3    |
| GET    | `/api/run/:id/revival`        | -                                                                         | `RevivalQuestionResponse { question }` (no answer)                                                          | S4    |
| POST   | `/api/run/:id/revival/answer` | `RevivalAnswerRequest { clientRunId, answerIndex }`                       | `RevivalAnswerResponse { correct, correctIndex, explain?, heartsGranted }`                                  | S4    |
| GET    | `/api/board`                  | -                                                                         | `BoardSnapshot` (has `joinUrl`)                                                                             | S3    |
| WS     | `/ws/board`                   | -                                                                         | `BoardServerMessage` (`snapshot` / `runUpdate`)                                                             | S3    |
| GET    | `/api/admin/stats`            | -                                                                         | `AdminStatsResponse`                                                                                        | S5    |
| GET    | `/api/admin/settings`         | -                                                                         | `AdminSettings`                                                                                             | S5    |
| POST   | `/api/admin/settings`         | `UpdateSettingsRequest`                                                   | `AdminSettings`                                                                                             | S5    |
| POST   | `/api/admin/reset`            | `ResetRequest`                                                            | `ResetResponse`                                                                                             | S5    |
| POST   | `/api/admin/claim-prize`      | `ClaimPrizeRequest { runId }`                                             | `ClaimPrizeResponse`                                                                                        | S5    |
| POST   | `/api/admin/hide-run`         | `HideRunRequest { runId, hidden }`                                        | `HideRunResponse`                                                                                           | S5    |
| POST   | `/api/admin/delete-emails`    | `DeleteEmailsRequest { clientRunId, confirm: 'DELETE' }`                  | `DeleteEmailsResponse { cleared }` (implemented by admin session, calls `deleteAllEmails`)                  | S5    |
| POST   | `/api/admin/allow-replay`     | `AllowReplayRequest { clientRunId, runId }`                               | `AllowReplayResponse { runId, released }` (implemented by admin session, calls `allowReplay`)               | S5    |

All `/api/admin/*` requests send the PIN in the `x-admin-pin` header. The PIN comes from env
`ADMIN_PIN` or `config/event.json`. Never log it.

## Rules

- **The server computes the score** with `shared/src/scoring.ts`. The client may only preview it.
- The server checks plausibility: `floors <= maxPlausibleFloors(serverElapsedMs + slack, preset)`,
  `durationMs <= serverElapsedMs + slack`, and
  `heartsLostIsPlausible(misTaps + missedWindows, maxHearts, heartsGranted)`, where
  `heartsGranted` is 1 only if the server's own revival record says correct. Exception: a run that
  reached the time limit (`durationMs >= maxRunMs - 1 s`) may have hearts left; it only must not lose
  more than `maxHearts + heartsGranted`. Reject with 422.
- Score = floors x pointsPerFloor + whole seconds of active play x pointsPerSecondSurvived
  \+ revivalBonus if the revival answer was correct (never below 0). The tier is the highest one
  where both `minScore` and `minCorrect` (0 or 1: correct revival needed) are met.
- The revival question never sends `correctIndex` or `explain` before the answer is posted.
  One answer per run; at most `maxRevivals` (1) extra heart.
- Weak mobile data is normal: retry queue in `client/src/net/api.ts`, show "Saving...", never hang.
- Client IP: `clientIp(request)` (uses `CF-Connecting-IP`, the tunnel header).
- The only user data is a nickname and an email; see "Personal data" below.

## Personal data (contract v3)

- **What is stored:** the nickname (shown on the board) and the email, in `runs.email` on the
  booth laptop only. The email is normalized (trimmed, whole string lower case) and checked
  simply (at most 254 characters, no spaces, one `@`, a dot inside the domain). Gmail dots and
  `+tags` are not treated specially, so `a.b@gmail.com` and `ab@gmail.com` count as two emails.
- **One run per email per event:** a second start with the same email in the current event answers
  409 `email_already_played`. A retried start with the same `clientRunId` returns the same run,
  even if the email differs. After an event reset the same email can play again.
- **Who can see it:** only booth staff in `/admin` (PIN) and its CSV export. It is never in `Run`,
  `BoardEntry`, `BoardSnapshot`, `GET /api/board`, the WebSocket, the game or results screens,
  error messages or any log line (Fastify does not log request bodies; keep it that way).
  The client must not keep it in `localStorage`, `sessionStorage` or the retry outbox.
- **How it is deleted:** "Delete email data" in `/admin` (`POST /api/admin/delete-emails`, calls
  `deleteAllEmails`) sets every email to NULL in every event; runs, scores and prizes stay.
  "Allow replay" (`POST /api/admin/allow-replay`, calls `allowReplay`) frees the email of one
  unfinished run (a phone died mid-run) so that person can start again; finished runs keep their
  email because they may have a prize.

## Database

`data/allnighter.db`, WAL mode. Migrations are a list in `db.ts`, tracked with `PRAGMA user_version`;
append new ones, never edit old ones. Times are ms since epoch, booleans are 0/1.

- `events(id, name, started_at, archived_at)`: the current event has `archived_at IS NULL`.
- `runs(id TEXT PK, client_run_id UNIQUE, event_id, nickname, seed, started_at, finished_at, floors, burnouts, survival_ms, correct, score, tier, prize_claimed, hidden, preset, boosts, mis_taps, missed_windows, hearts_lost, revival_question_id, revival_answer, revival_correct, revival_answered_at, email)`
  - Migration 2: `preset`, the preset the run started with, used for its score.
  - Migration 3 (contract v2, additive): the hearts and revival columns. `burnouts` stays but is no
    longer written. `correct` is a copy of `revival_correct` (NULL -> 0) made by `finalizeRun`.
  - Migration 4 (contract v3): `email TEXT` (NULL for older runs, deleted or released emails) and
    the partial unique index `runs_event_email ON runs(event_id, email) WHERE email IS NOT NULL`.
  - `survival_ms` holds the active play time (`durationMs`).
  - Indexes: `(event_id, score DESC)`, `(event_id, finished_at DESC)` and `runs_event_email`.
- `settings(key PK, value)`: runtime settings changed in admin (for example the join link).

## Server (S3: runs, board, live updates)

Files: `server/src/routes/run.ts`, `server/src/routes/board.ts`, `server/src/ws.ts`, `server/src/db.ts`.

- `POST /api/run/start` validates the nickname (3-12 of `A-Z a-z 0-9 _ -`, small blocklist) and
  the email (`server/src/email.ts`; invalid or missing -> 400 "Please enter a valid email"), then
  calls `startRunOnce` in one transaction: an existing `clientRunId` returns that run (also after a
  restart, even with another email); else an email that already played in this event -> 409
  `email_already_played`; else it creates the run with a random seed, the active preset and the
  server time. The unique index catches a race between two starts with the same email.
- `POST /api/run/:id/finish` is the end of the run. It checks the summary against the server clock
  (`maxPlausibleFloors(elapsed + 3 s) + 2 floors`, `durationMs <= elapsed + 3 s`) and the hearts
  rule (`maxHearts <= misTaps + missedWindows <= maxHearts + heartsGranted`, heartsGranted from
  the DB revival record; a run with `durationMs >= maxRunMs - 1 s` ended on the time limit and only
  needs the upper bound), or answers 422 `implausible`. Then it stores the summary and calls
  `finalizeRun` in one transaction and returns score, tier, rank and isLeader. The run shows on the
  board right away. A finished run is never changed again; repeating the call returns the stored
  result (with the current rank).
- `GET /api/board` and every WS message return a `BoardSnapshot` for the current event: top 10
  (finished, not hidden; `top[0]` is tonight's leader), 5 most recent, `totalRuns`, `joinUrl`
  (from `appState.publicUrl`) and the extra `totalPlayers` (distinct nicknames, see
  `docs/CONTRACT_REQUESTS.md`).
- `WS /ws/board` sends a snapshot on connect, then a new snapshot (debounced 250 ms) after every
  `notifyBoard()`. Ping every 15 s; sockets that miss a pong are dropped.
- Rate limit per client IP (`CF-Connecting-IP`) on these routes, 429 after that. Default 300
  requests / 10 s, because a whole eduroam network can share one IP. Set it in `config/event.json`
  with `"rateLimit": { "maxRequests": 300, "windowMs": 10000 }` (restart the server after a change);
  a missing or invalid value uses the default. The server logs the active limit at start.

Functions for other sessions (all in `server/src/db.ts`):

| Function                                           | Who calls it | What it does                                                                     |
| -------------------------------------------------- | ------------ | -------------------------------------------------------------------------------- |
| `setRevivalQuestion(runId, questionId)`            | S4 revival   | picks the run's question once (only if empty); returns the stored id             |
| `getRevival(runId)`                                | S4 revival   | `{ questionId, answer, correct, answeredAt }` or `null` (no question picked yet) |
| `recordRevivalAnswer(runId, answerIndex, correct)` | S4 revival   | stores the graded answer once and returns the stored record                      |
| `finalizeRun(runId)`                               | finish route | revival_correct -> correct, score + tier with `shared/scoring.ts`, then refresh  |
| `getRun(runId)`                                    | S4, S5       | the `Run` or `undefined` (never has the email; read `getRunRow(runId).email`)    |
| `deleteAllEmails()`                                | S5 admin     | sets every email to NULL (all events); returns how many runs changed             |
| `allowReplay(runId)`                               | S5 admin     | unfinished run: frees its email, returns true; finished/unknown: false           |
| `createRunOnce(run)`                               | tests        | `startRunOnce` that returns the row; throws `RunStateError('conflict')` if taken |
| `notifyBoard()`                                    | S5 admin     | refresh every board: after hide-run, reset, or a new join link / name            |

Errors are `RunStateError` with a `code`: `'not_found'` (unknown run), `'conflict'`
(`finalizeRun` on an unfinished run; `recordRevivalAnswer` before a question was picked) or
`'finished'` (`recordRevivalAnswer` after the run ended). A repeated `recordRevivalAnswer` returns
the first record unchanged, so the quiz route can answer a retried POST with the same result.
`finalizeRun` is idempotent and calls `notifyBoard()`, which is also re-exported from
`server/src/ws.ts`.

### Try it with curl

Start `npm run dev`, open http://localhost:5173/board, then paste this into a second Git Bash
terminal (only the lines, not the ``` fences). Every paste uses a new `clientRunId`, so it always
creates a new run. If another session's dev server holds port 8080, start yours with
`PORT=8081 npm run dev` (PowerShell: `$env:PORT = 8081; npm run dev`) and use Vite's port below.

```sh
B=http://localhost:5173
J='content-type: application/json'
runid() { sed -E 's/.*"runId":"([^"]+)".*/\1/'; }
NICK=Owl$RANDOM

# 1. start a run, twice with the same clientRunId: both print the same runId (idempotent)
START="{\"clientRunId\":\"$NICK\",\"nickname\":\"$NICK\",\"email\":\"$NICK@example.com\"}"
curl -s -X POST $B/api/run/start -H "$J" -d "$START"; echo
ID=$(curl -s -X POST $B/api/run/start -H "$J" -d "$START" | runid)
echo "runId: $ID"
# the same clientRunId with another email still returns the same run (200)
curl -s -w ' %{http_code}\n' -X POST $B/api/run/start -H "$J" \
  -d "{\"clientRunId\":\"$NICK\",\"nickname\":\"$NICK\",\"email\":\"other$NICK@example.com\"}"

# 1b. the same email (any case, spaces around it) with a new clientRunId: 409 email_already_played
curl -s -w ' %{http_code}\n' -X POST $B/api/run/start -H "$J" \
  -d "{\"clientRunId\":\"again$NICK\",\"nickname\":\"$NICK\",\"email\":\"  $NICK@EXAMPLE.com \"}"

# 1c. a missing or invalid email: 400 "Please enter a valid email"
curl -s -w ' %{http_code}\n' -X POST $B/api/run/start -H "$J" \
  -d "{\"clientRunId\":\"no$NICK\",\"nickname\":\"$NICK\"}"
curl -s -w ' %{http_code}\n' -X POST $B/api/run/start -H "$J" \
  -d "{\"clientRunId\":\"bad$NICK\",\"nickname\":\"$NICK\",\"email\":\"not-an-email\"}"

# 2. wait, then finish it after losing 3 hearts (no revival): score, tier, rank; the board updates
sleep 4
FINISH="{\"clientRunId\":\"$NICK\",\"floors\":3,\"boosts\":5,\"misTaps\":1,\"missedWindows\":2,\"durationMs\":3000}"
curl -s -X POST $B/api/run/$ID/finish -H "$J" -d "$FINISH"; echo

# 3. impossible results are rejected with 422: too many floors, or only 2 hearts lost
BAD=$(curl -s -X POST $B/api/run/start -H "$J" -d "{\"clientRunId\":\"x$NICK\",\"nickname\":\"Cheater\",\"email\":\"x$NICK@example.com\"}" | runid)
CHEAT="{\"clientRunId\":\"x$NICK\",\"floors\":999,\"boosts\":0,\"misTaps\":3,\"missedWindows\":0,\"durationMs\":3000}"
curl -s -w ' %{http_code}\n' -X POST $B/api/run/$BAD/finish -H "$J" -d "$CHEAT"
HEARTS="{\"clientRunId\":\"x$NICK\",\"floors\":1,\"boosts\":0,\"misTaps\":1,\"missedWindows\":1,\"durationMs\":3000}"
curl -s -w ' %{http_code}\n' -X POST $B/api/run/$BAD/finish -H "$J" -d "$HEARTS"

# 4. the board data (never contains an email)
curl -s $B/api/board; echo
```

Revival (the routes are S4's `server/src/routes/quiz.ts`; they answer 404 until S4 merges):

```sh
R=$(curl -s -X POST $B/api/run/start -H "$J" -d "{\"clientRunId\":\"r$NICK\",\"nickname\":\"Phoenix\",\"email\":\"r$NICK@example.com\"}" | runid)
curl -s $B/api/run/$R/revival; echo                       # { question } without the answer
curl -s -X POST $B/api/run/$R/revival/answer -H "$J" -d "{\"clientRunId\":\"r$NICK\",\"answerIndex\":0}"; echo
sleep 4                                                    # if correct: 4 hearts lost is allowed
curl -s -X POST $B/api/run/$R/finish -H "$J" \
  -d "{\"clientRunId\":\"r$NICK\",\"floors\":3,\"boosts\":5,\"misTaps\":2,\"missedWindows\":2,\"durationMs\":3000}"; echo
```

Admin email routes (implemented by the admin session in `server/src/routes/admin.ts`; 404 until
it merges):

```sh
P='x-admin-pin: 1234'   # your PIN from config/event.json or ADMIN_PIN
curl -s -X POST $B/api/admin/allow-replay -H "$J" -H "$P" -d "{\"clientRunId\":\"ar$NICK\",\"runId\":\"$R\"}"; echo
curl -s -X POST $B/api/admin/delete-emails -H "$J" -H "$P" -d "{\"clientRunId\":\"de$NICK\",\"confirm\":\"DELETE\"}"; echo
```

Floors must fit the time waited: about 1 floor per second on `normal` (plus 3 s and 2 floors of
slack). In PowerShell use `curl.exe` and put the JSON in a file (`-d "@body.json"`).

## Environment variables

| Name         | Default | Meaning                                                   |
| ------------ | ------- | --------------------------------------------------------- |
| `PORT`       | `8080`  | server port (Vite proxies `/api` and `/ws` to it)         |
| `PUBLIC_URL` | empty   | public https tunnel link, shown on the board as `joinUrl` |
| `ADMIN_PIN`  | -       | overrides `adminPin` in `config/event.json`               |

## Folder ownership

| Session                  | Branch       | May edit                                                                                                              |
| ------------------------ | ------------ | --------------------------------------------------------------------------------------------------------------------- |
| S1 scaffold              | `main`       | everything (runs first)                                                                                               |
| S2 game                  | `s2-game`    | `client/src/game/`, numeric values in `config/game.json`                                                              |
| S3 server + board        | `s3-server`  | `server/src/routes/run.ts`, `server/src/routes/board.ts`, `server/src/ws.ts`, `server/src/db.ts`, `client/src/board/` |
| S4 revival + results     | `s4-revival` | `client/src/quiz/` (revival overlay + results screen), `server/src/routes/quiz.ts`, `config/quiz.json`                |
| S5 admin                 | `s5-admin`   | `client/src/admin/`, `server/src/routes/admin.ts`, `config/event.json`                                                |
| S6 tunnel / launch / PWA | `s6-booth`   | `client/public/`, `client/src/net/`, `scripts/`, root `package.json` scripts, README "Running at the booth"           |

**`shared/` is frozen.** The one authorized exception was contract v2 (hearts + revival), applied
by S3 on branch `s3-contract-v2`. If you need a change there, or in another session's folder,
write it in `docs/CONTRACT_REQUESTS.md` (what, why, which file) and continue with a small local
workaround marked `TODO`. A human applies the request.
