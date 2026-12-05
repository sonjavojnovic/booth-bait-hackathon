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

TODO (S6): tunnel, `PUBLIC_URL`, `ADMIN_PIN`, launch steps.
