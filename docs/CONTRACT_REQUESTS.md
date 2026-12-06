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
- Why: the run/board/WS routes answer 429 when one IP sends more than 30 requests in 10 s.
- Local workaround: 429 responses use code `'bad_request'` plus a `Retry-After` header (TODO(S3) in run.ts).

## Boosts in FinishRunRequest (only if we want to store them)

- Session: S3
- File(s): shared/src/protocol.ts, shared/src/types.ts
- What: optional `boosts: number` in `FinishRunRequest` and `Run` (number of Air boosts given).
- Why: the S3 task asked to store boosts, but the contract has no such field and the score does
  not use it. Needed only if admin or the board should show it.
- Local workaround: none; the server ignores unknown fields. S3 can add a `boosts` column in a new
  migration once the contract has the field.
