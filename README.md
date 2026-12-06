# ALL-NIGHTER

A 60-second mobile web game for a JetBrains booth at a student hackathon. Scan the QR code,
tap the lit dorm windows to give students an Air boost, answer 3 quiz questions, get merch.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the layout, API and who owns what.

## Development

Needs Node 22.12 or newer.

```sh
npm install
npm run dev     # server on :8080, Vite on :5173 (proxies /api and /ws)
```

Open http://localhost:5173/ (game), http://localhost:5173/board and http://localhost:5173/admin.

| Command         | What                                                        |
| --------------- | ----------------------------------------------------------- |
| `npm run build` | type-check everything, build the client                     |
| `npm test`      | vitest                                                      |
| `npm run lint`  | eslint + prettier check (`npm run format` fixes formatting) |
| `npm start`     | production server on :8080, serves `client/dist`            |

## Running at the booth

Phones use their own mobile data or eduroam (no hotspot). The booth laptop runs the server and a
Cloudflare quick tunnel gives it a public `https://<random>.trycloudflare.com` link. **The link
changes every time the tunnel restarts**, so players always scan the QR code on the big screen.
Do not print QR posters.

### 1. Once per laptop

- Node.js 22.12 or newer, then `npm install` in this folder (`start.bat` does it the first time).
- Install cloudflared:
  - Windows: `winget install --id Cloudflare.cloudflared` (then open a new terminal)
  - macOS: `brew install cloudflared`
- Set the admin PIN: `ADMIN_PIN` env variable, or `adminPin` in `config/event.json` (not `change-me`).
- Before the event: run the load test once (see below), then `npm run reset-day`.

### 2. Start

Double-click **`start.bat`** (Windows) or **`start.command`** (macOS; `./start.sh` on Linux).
That is the same as `npm run booth`. It:

1. checks cloudflared, builds the client if needed,
2. starts the server on port 8080 (production mode) and restarts it if it crashes,
3. starts the tunnel, waits until the link answers, sets it as the join link, prints the link and
   a QR code, writes it to `data/join-url.txt`,
4. opens `http://localhost:8080/board` and `/admin` in the browser.

Put **/board** full screen on the big screen (F11). It shows the QR code and updates by itself.
Staff use **/admin** (PIN) to hand out prizes, hide rude nicknames and change settings.

Keep the launcher window open. Keys in that window:

| Key | What                                                          |
| --- | ------------------------------------------------------------- |
| `r` | restart the server only. The link stays the same (live demo). |
| `t` | throw the tunnel away and get a new link                      |
| `q` | stop everything (closing the window also stops everything)    |

Logs: `data/logs/server.log` and `data/logs/cloudflared.log`.

### 3. If the link changes

The launcher checks the link every 20 s. If cloudflared exits or the link fails 3 checks in a row,
it starts a new tunnel and prints **NEW LINK, QR UPDATED**. The board QR updates by itself within
seconds: just tell people to scan again. Phones still on the old link see "Saving..." for a
finished run that was not sent yet; that run can not reach the new link (browser storage belongs
to one link), so ask them to play again. This is why the launcher restarts the server alone
(the tunnel keeps pointing at port 8080) and keeps the tunnel alive whenever it can.

### 4. No internet at the venue: LAN fallback

`npm run booth -- --lan` (or `start.bat --lan`) skips the tunnel and uses
`http://<laptop-lan-ip>:8080` as the join link. Phones must be on the same Wi-Fi as the laptop,
which eduroam usually blocks, so this is a demo fallback only. Plain http means no offline cache
(service worker), which is fine. Other options: `--port 8081`, `--no-open`, `--no-build`.

### 5. Reset, back up, change difficulty

| What                  | How                                                                                    |
| --------------------- | -------------------------------------------------------------------------------------- |
| Back up the database  | `npm run backup` -> `data/allnighter-backup-<date>-<time>.db` (safe while running)     |
| New day / clear board | `npm run reset-day` (backs up first, asks to type RESET) or the Reset button in /admin |
| Change difficulty     | /admin -> Settings -> preset easy / normal / hard (new runs only, no restart)          |
| Change preset numbers | edit `config/game.json`, then press `r` in the launcher                                |

Reset archives tonight's event: the board starts empty, old runs stay in the database and the
CSV export.

### 6. Checks before doors open

| Command                                   | What it proves                                                       |
| ----------------------------------------- | -------------------------------------------------------------------- |
| `npm run loadtest`                        | 50 players + 3 boards against localhost                              |
| `npm run loadtest -- --url <tunnel link>` | the same through the tunnel                                          |
| `npm run loadtest -- --flaky`             | 30% of requests dropped: retries make 0 duplicates                   |
| `npm run restart-test`                    | server killed mid-load test, restarted: nothing lost (own port 8091) |
| `npm run size`                            | gzipped bundle size (budget 300 KB)                                  |

Load tests write runs named `LT....` into the real database: run `npm run reset-day` afterwards.
Results from the last run are in [docs/TESTING.md](docs/TESTING.md).
