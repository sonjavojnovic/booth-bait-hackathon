# CLAUDE.md: rules for Claude Code in the ALL-NIGHTER repo

You are a coding agent working with a small, inexperienced student team. Follow these rules in every session. If a rule and the task prompt disagree, ask the human.

## What this project is

ALL-NIGHTER is a 60-second mobile web game for a JetBrains booth at a student hackathon.
Players scan a QR code, tap lit dorm windows to give students an "Air boost", answer a 3-question quiz and get a merch tier.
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

| What                     | Command         |
| ------------------------ | --------------- |
| Install                  | `npm install`   |
| Run in development       | `npm run dev`   |
| Build                    | `npm run build` |
| Run tests                | `npm test`      |
| Lint                     | `npm run lint`  |
| Run the production build | `npm start`     |

Before you say a task is done, run `npm run build`, `npm test` and `npm run lint` yourself and fix what fails.

## Folder ownership (the most important rule)

Each session may edit **only its own folders**. Four sessions run at the same time, so this is what stops merge conflicts.

| Session           | Branch      | You may edit                                                                                                |
| ----------------- | ----------- | ----------------------------------------------------------------------------------------------------------- |
| S1 scaffold       | `main`      | everything (it runs first)                                                                                  |
| S2 game           | `s2-game`   | `client/src/game/`, numeric values in `config/game.json`                                                    |
| S3 server + board | `s3-server` | `server/src/routes/run.ts`, `board.ts`, `server/src/ws.ts`, `server/src/db.ts`, `client/src/board/`         |
| S4 quiz           | `s4-quiz`   | `client/src/quiz/`, `server/src/routes/quiz.ts`, `config/quiz.json`                                         |
| S5 admin          | `s5-admin`  | `client/src/admin/`, `server/src/routes/admin.ts`, `config/event.json`                                      |
| S6 booth          | `s6-booth`  | `client/public/`, `client/src/net/`, `scripts/`, root `package.json` scripts, README "Running at the booth" |

- `shared/` is **frozen** after S1. Do not edit it.
- If you need a change in `shared/` or in another session's folder, stop and write the request in `docs/CONTRACT_REQUESTS.md` (what, why, which file). A human applies it. Continue with a small local workaround marked `TODO`.
- If you find a bug in someone else's folder, write it in `TODO.md` with exact steps to reproduce. Do not fix it yourself.
- Tests go next to the code you own.

## Game rules the code must respect

- **The server computes the score.** Never trust numbers from the client. Use `shared/src/scoring.ts` on the server; the client may use it only to show a preview.
- The server checks plausibility (floors reached vs. its own clock and the run seed) and rejects impossible results.
- The quiz never sends correct answers to the client before the player answers.
- **Weak mobile data is normal.** Every POST carries a `clientRunId` and must be idempotent: sending it twice gives the same result. Failed requests go into the retry queue in `client/src/net/api.ts`. No screen may hang forever; show "Saving..." and keep retrying.
- Players reach the server through a Cloudflare tunnel, so use the `CF-Connecting-IP` header for the client IP.
- The only user data is a nickname. Do not collect anything else.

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
