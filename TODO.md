# TODO

Bugs found in another session's folder. Write exact steps to reproduce; do not fix them yourself.

<!-- Add entries below this line. -->

## client/src/net/api.ts: 429 is not retryable (S6)

- `ApiRequestError.retryable` is true only for status 0 and >= 500.
- The S3 routes now answer 429 (with a `Retry-After` header in seconds) when one client IP sends
  more than the rate limit (default 300 requests in 10 s). A queued POST that gets 429 would be dropped instead of retried.
- Repro: send 301 quick `GET /api/board` requests with the same `CF-Connecting-IP`; the 301st gets 429.
- Suggested fix: treat 429 as retryable and wait `Retry-After` seconds before the next try.

## server/src/routes/run.test.ts: time-limit test assumes maxRunMs is about 60 s (S3)

- `accepts a run that reached maxRunMs with hearts left` moves the fake clock by a fixed
  `clock += 61_000` but sends `durationMs: maxRunMs - 1000` read from `config/game.json`.
- Since the game is endless, `maxRunMs` is 900000 (15 min backstop) in every preset, so the run
  claims 899 s of play after 61 s on the server clock and is rightly rejected with 422.
- Repro: on branch `s2-speed-email`, `npm test` → this one test fails (expected 422 to be 200).
- Suggested fix: `clock += maxRunMs + 1000;` (same in the "did not reach maxRunMs" test for symmetry).
  The server code itself is fine.
