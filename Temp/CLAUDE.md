# CLAUDE.md: rules for Claude Code in the ALL-NIGHTER repo

You are a coding agent working with a small, inexperienced student team. Follow these rules in every session. If a rule and the task prompt disagree, ask the human.

## What this project is

ALL-NIGHTER is an endless mobile web game (no time limit; a first round lasts about a minute) for a JetBrains booth at a student hackathon.
Players scan a QR code and tap lit dorm windows to give students an "Air boost". They have 3 hearts: tapping a window that is not lit costs a heart, and a lit window that scrolls out of the frame untapped costs a heart (windows have no timers). When hearts reach 0, exactly one revival question pops up: correct = +1 heart and play continues, wrong = game over. Then a results screen with score, rank and merch tier. There is no end-of-game quiz and no Play again: before the game the player enters a nickname and an email, and each email plays once per event.
A live scoreboard (`/board`) runs on a big screen and staff manage the day in `/admin`.

## Read this first

1. Read `docs/ARCHITECTURE.md` before you write any code. (In S1 you are creating it.)
2. Read the files in `shared/src/`. They are the contract every session builds on.
3. Then do only the task in your session's first message.

## Fixed stack (do not change it)

- TypeScript everywhere. npm workspaces: `shared`, `client`, `server`.
- Client: Vite multi-page app (`index.html`, `board.html`, `admin.html`), plain Canvas 2D, no UI framework.
- The game draws at an internal resolution of 180x320 pixel art, integer scaling, image smoothing off.
- Server: Node 20+, Fastify, WebSockets (`@fastify/websocket`), better-sqlite3 in WAL mode.
- Tests: vitest. Lint and format: eslint and prettier.

## Commands

| What | Command |
|---|---|
| Install | `npm install` |
| Run in development | `npm run dev` |
| Build | `npm run build` |
| Run tests | `npm test` |
| Lint | `npm run lint` |
| Run the production build | `npm start` |

Before you say a task is done, run `npm run build`, `npm test` and `npm run lint` yourself and fix what fails.

## Folder ownership (the most important rule)

Each session may edit **only its own folders**. Four sessions run at the same time, so this is what stops merge conflicts.

| Session | Branch | You may edit |
|---|---|---|
| S1 scaffold | `main` | everything (it runs first) |
| S2 game | `s2-game` | `client/src/game/`, numeric values in `config/game.json` |
| S3 server + board | `s3-server` | `server/src/routes/run.ts`, `board.ts`, `server/src/ws.ts`, `server/src/db.ts`, `client/src/board/` |
| S4 revival + results | `s4-revival` | `client/src/quiz/` (revival overlay + results screen), `server/src/routes/quiz.ts`, `config/quiz.json` |
| S5 admin | `s5-admin` | `client/src/admin/`, `server/src/routes/admin.ts`, `config/event.json` |
| S6 booth | `s6-booth` | `client/public/`, `client/src/net/`, `scripts/`, root `package.json` scripts, README "Running at the booth" |
| S7 intro (visual only) | `s7-intro` | `client/src/intro/` (new), `client/src/game/introScreen.ts` (wiring), `client/public/assets/intro/`, `client/public/assets/fonts/`, `client/index.html` (font preload only), plus two small hooks in `client/src/game/` (skip the old cinematic, start hint text). No S2 session runs at the same time. |
| S4 Academy link | `s4-academy` | `client/src/quiz/` (including `client/src/quiz/assets/`) |

- `shared/` is **frozen** after S1. Do not edit it.
- **Story intro (S7) is visual only:** it must not change game mechanics, scoring, the server, the API, `shared/`, `config/` or the one-run-per-email rule. It calls the existing `startRunWithRetry` exactly once, at registration submit. Intro assets in `client/public/assets/intro/` are used as they are: never redraw, regenerate or recolour Kodee.
- **One authorized exception, contract v2 (hearts + revival):** only the S3 follow-up session (branch `s3-contract-v2`) may change `shared/`, the config schemas, the screen list in `client/src/main.ts`, the stub `client/src/quiz/revival.ts`, and make compile-only fixes elsewhere. It is merged to `main` and tagged `contract-v2` before the S2 follow-up (`s2-hearts`), the new S4 and the S5 follow-up start. Follow-up sessions work on the branch named in their prompt.
- **Second authorized exception, contract v3 (email, one run per email):** only the S3 contract v3 session (branch `s3-contract-v3`) may change `shared/src/protocol.ts` and `shared/src/types.ts` for this, plus compile-only fixes in `client/src/game/runApi.ts` and `introScreen.ts`. It is merged to `main` and tagged `contract-v3` before the S2 part C, S4, S5 and S6 follow-ups use it.
- If you need a change in `shared/` or in another session's folder, stop and write the request in `docs/CONTRACT_REQUESTS.md` (what, why, which file). A human applies it. Continue with a small local workaround marked `TODO`.
- If you find a bug in someone else's folder, write it in `TODO.md` with exact steps to reproduce. Do not fix it yourself.
- Tests go next to the code you own.

## Game rules the code must respect

- **The server computes the score.** Never trust numbers from the client. Use `shared/src/scoring.ts` on the server; the client may use it only to show a preview.
- The server checks plausibility (floors reached vs. its own clock and the run seed) and rejects impossible results.
- The revival question never sends its correct answer to the client before the player answers. The server grades it, records one answer per run, and grants at most one extra heart per run.
- The server checks hearts too: `misTaps + missedWindows` must be between `maxHearts` and `maxHearts + heartsGranted`, where `heartsGranted` comes from the server's own revival record, never from the client.
- `POST /api/run/:id/finish` ends the run and returns the score. Only the results screen sends it, and it retries until it gets an answer.
- **Weak mobile data is normal.** Every POST carries a `clientRunId` and must be idempotent: sending it twice gives the same result. Failed requests go into the retry queue in `client/src/net/api.ts`. No screen may hang forever; show "Saving..." and keep retrying. The revival question is prefetched at run start so it shows offline; if its answer can't reach the server within ~8 s, the round ends instead of hanging.
- Players reach the server through a Cloudflare tunnel, so use the `CF-Connecting-IP` header for the client IP.
- **Personal data:** players give a nickname and an email. Collect nothing else.
  - The email is stored on the server only (`runs.email`), normalized (trimmed, lowercase). The server allows one run per email per event and answers `409 email_already_played` with a friendly message. A retried start with the same `clientRunId` returns the same run.
  - Never send the email to `/board`, the WebSocket, the game or results screens, or any log. Only `/admin` (PIN) and its CSV export show it.
  - Never store the email in `localStorage` or `sessionStorage`, and never put it in the retry outbox.
  - Staff can delete all emails in one click in `/admin` ("Delete email data").

## Code style

- Small, readable functions with clear names. Split a function when it gets long.
- Keep pure logic (scoring, spawning, grading) in plain functions with vitest tests.
- **No new npm dependencies without asking the human first.** Say which package and why.
- **No secrets in code or logs.** The admin PIN lives in `config/event.json` or the `ADMIN_PIN` env variable.
- Prefer the IDE's tools when they are available: use refactorings (rename, extract, move) instead of hand edits, and check inspections before you finish.

## Git rules

- Work only on your session's branch (for example `s2-game`). **Never commit to or touch `main`** (only S1 does, before 23:00).
- Make small commits with clear messages, one step at a time.
- **Never force push.** Never rewrite history.
- Never commit `node_modules/`, `dist/`, `data/*.db` or secrets.
- **Ask before deleting any file.**

## When you finish a task

Reply with a short summary in three parts:

1. **Built:** what you created or changed, file by file.
2. **Not done:** anything skipped, unsure or left as `TODO`, and any request you wrote in `docs/CONTRACT_REQUESTS.md`.
3. **How to test:** exact commands and clicks to check it works (for example `npm run dev`, then open `/board` on a phone).
