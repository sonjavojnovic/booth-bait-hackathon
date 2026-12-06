# ALL-NIGHTER architecture

A 60-second mobile web game for a JetBrains booth. Players scan a QR code, tap lit dorm
windows, answer a 3-question quiz and get a merch tier. `/board` runs on a big screen,
staff use `/admin`.

## Flow

```
phone: intro -> game -> quiz -> results
         |        |       |
         |  POST /api/run/start      (nickname -> runId, seed, preset)
         |  POST /api/run/:id/finish (floors, burnouts, survivalMs -> server score)
         |        GET  /api/run/:id/quiz    (questions WITHOUT answers)
         |        POST /api/run/:id/answers (-> correct, final score, tier)
board:  GET /api/board once, then WS /ws/board for live updates
admin:  /api/admin/* with header x-admin-pin
```

## Layout

```
shared/src/        THE CONTRACT (frozen after S1)
  types.ts         Run, Question, QuestionWithAnswer, Tier, DifficultyPreset, EventConfig, BoardSnapshot...
  protocol.ts      ROUTES, request/response types, WS messages, admin types
  scoring.ts       computeScore, computeTier, maxPlausibleFloors (pure, tested)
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
  src/quiz/        'quiz' and 'results' screens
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

| Method | Path                     | Request                                             | Response                                        | Owner |
| ------ | ------------------------ | --------------------------------------------------- | ----------------------------------------------- | ----- |
| GET    | `/api/health`            | -                                                   | `{ ok: true }`                                  | S1    |
| POST   | `/api/run/start`         | `StartRunRequest { clientRunId, nickname }`         | `StartRunResponse`                              | S3    |
| POST   | `/api/run/:id/finish`    | `FinishRunRequest { floors, burnouts, survivalMs }` | `FinishRunResponse` (422 `implausible`)         | S3    |
| GET    | `/api/run/:id/quiz`      | -                                                   | `QuizResponse` (no answers)                     | S4    |
| POST   | `/api/run/:id/answers`   | `SubmitAnswersRequest { answers[] }`                | `SubmitAnswersResponse`                         | S4    |
| GET    | `/api/board`             | -                                                   | `BoardSnapshot` (has `joinUrl`)                 | S3    |
| WS     | `/ws/board`              | -                                                   | `BoardServerMessage` (`snapshot` / `runUpdate`) | S3    |
| GET    | `/api/admin/stats`       | -                                                   | `AdminStatsResponse`                            | S5    |
| GET    | `/api/admin/settings`    | -                                                   | `AdminSettings`                                 | S5    |
| POST   | `/api/admin/settings`    | `UpdateSettingsRequest`                             | `AdminSettings`                                 | S5    |
| POST   | `/api/admin/reset`       | `ResetRequest`                                      | `ResetResponse`                                 | S5    |
| POST   | `/api/admin/claim-prize` | `ClaimPrizeRequest { runId }`                       | `ClaimPrizeResponse`                            | S5    |
| POST   | `/api/admin/hide-run`    | `HideRunRequest { runId, hidden }`                  | `HideRunResponse`                               | S5    |

All `/api/admin/*` requests send the PIN in the `x-admin-pin` header. The PIN comes from env
`ADMIN_PIN` or `config/event.json`. Never log it.

## Rules

- **The server computes the score** with `shared/src/scoring.ts`. The client may only preview it.
- The server checks plausibility: `floors <= maxPlausibleFloors(serverElapsedMs + slack, preset)`
  and `survivalMs <= serverElapsedMs + slack`. Reject with 422 `implausible`.
- Score = floors x pointsPerFloor + whole seconds x pointsPerSecondSurvived
  - correct x pointsPerCorrectAnswer - burnouts x burnoutPenalty (never below 0).
    The tier is the highest one where both `minScore` and `minCorrect` are met.
- The quiz never sends `correctIndex` before the answers are posted.
- Weak mobile data is normal: retry queue in `client/src/net/api.ts`, show "Saving...", never hang.
- Client IP: `clientIp(request)` (uses `CF-Connecting-IP`, the tunnel header).
- The only user data is a nickname.

## Database

`data/allnighter.db`, WAL mode. Migrations are a list in `db.ts`, tracked with `PRAGMA user_version`;
append new ones, never edit old ones. Times are ms since epoch, booleans are 0/1.

- `events(id, name, started_at, archived_at)`: the current event has `archived_at IS NULL`.
- `runs(id TEXT PK, client_run_id UNIQUE, event_id, nickname, seed, started_at, finished_at, floors, burnouts, survival_ms, correct, score, tier, prize_claimed, hidden, preset)`
  (`preset` added by S3 in migration 2: the preset the run started with, used for its score.
  Indexes: `(event_id, score DESC)` and `(event_id, finished_at DESC)`.)
- `settings(key PK, value)`: runtime settings changed in admin (for example the join link).

## Server (S3: runs, board, live updates)

Files: `server/src/routes/run.ts`, `server/src/routes/board.ts`, `server/src/ws.ts`, `server/src/db.ts`.

- `POST /api/run/start` validates the nickname (3-12 of `A-Z a-z 0-9 _ -`, small blocklist), creates
  the run in the current event with a random seed, the active preset and the server time.
  The same `clientRunId` returns the same run (also after a restart).
- `POST /api/run/:id/finish` checks the result against the server clock
  (`maxPlausibleFloors(elapsed + 3 s) + 2 floors`, `survivalMs <= elapsed + 3 s`,
  `burnouts <= maxBurnouts`), stores it with the pre-quiz score, or answers 422 `implausible`.
  A finished run is never changed again; repeating the call returns the stored result.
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

| Function                      | Who calls it | What it does                                                               |
| ----------------------------- | ------------ | -------------------------------------------------------------------------- |
| `finalizeRun(runId, correct)` | S4 quiz      | final score + tier with `shared/scoring.ts` in a transaction, then refresh |
| `getRun(runId)`               | S4, S5       | the `Run` or `undefined`                                                   |
| `notifyBoard()`               | S5 admin     | refresh every board: after hide-run, reset, or a new join link / name      |

`finalizeRun` is idempotent (a second call returns the stored result) and throws `RunStateError`
with `code` `'not_found'` (unknown run) or `'conflict'` (run not finished yet). It already calls
`notifyBoard()`. `notifyBoard` is also re-exported from `server/src/ws.ts`.

### Try it with curl

Start `npm run dev`, open http://localhost:5173/board, then paste this into a second Git Bash
terminal (only the lines, not the ``` fences). Every paste uses a new `clientRunId`, so it always
creates a new run.

```sh
B=http://localhost:5173
J='content-type: application/json'
runid() { sed -E 's/.*"runId":"([^"]+)".*/\1/'; }
NICK=Owl$RANDOM

# 1. start a run, twice with the same clientRunId: both print the same runId
START="{\"clientRunId\":\"$NICK\",\"nickname\":\"$NICK\"}"
curl -s -X POST $B/api/run/start -H "$J" -d "$START"; echo
ID=$(curl -s -X POST $B/api/run/start -H "$J" -d "$START" | runid)
echo "runId: $ID"

# 2. wait, then finish it: the board shows the new row
sleep 4
FINISH="{\"clientRunId\":\"$NICK\",\"floors\":3,\"burnouts\":0,\"survivalMs\":3000}"
curl -s -X POST $B/api/run/$ID/finish -H "$J" -d "$FINISH"; echo

# 3. a new run with an impossible result: rejected with 422
BAD=$(curl -s -X POST $B/api/run/start -H "$J" -d "{\"clientRunId\":\"x$NICK\",\"nickname\":\"Cheater\"}" | runid)
CHEAT="{\"clientRunId\":\"x$NICK\",\"floors\":999,\"burnouts\":0,\"survivalMs\":3000}"
curl -s -w ' %{http_code}\n' -X POST $B/api/run/$BAD/finish -H "$J" -d "$CHEAT"

# 4. the board data
curl -s $B/api/board; echo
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

| Session                  | Branch      | May edit                                                                                                              |
| ------------------------ | ----------- | --------------------------------------------------------------------------------------------------------------------- |
| S1 scaffold              | `main`      | everything (runs first)                                                                                               |
| S2 game                  | `s2-game`   | `client/src/game/`, numeric values in `config/game.json`                                                              |
| S3 server + board        | `s3-server` | `server/src/routes/run.ts`, `server/src/routes/board.ts`, `server/src/ws.ts`, `server/src/db.ts`, `client/src/board/` |
| S4 quiz                  | `s4-quiz`   | `client/src/quiz/`, `server/src/routes/quiz.ts`, `config/quiz.json`                                                   |
| S5 admin                 | `s5-admin`  | `client/src/admin/`, `server/src/routes/admin.ts`, `config/event.json`                                                |
| S6 tunnel / launch / PWA | `s6-booth`  | `client/public/`, `client/src/net/`, `scripts/`, root `package.json` scripts, README "Running at the booth"           |

**`shared/` is frozen after S1.** If you need a change there, or in another session's folder,
write it in `docs/CONTRACT_REQUESTS.md` (what, why, which file) and continue with a small local
workaround marked `TODO`. A human applies the request.
