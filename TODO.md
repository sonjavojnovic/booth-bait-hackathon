# TODO

Bugs found in another session's folder. Write exact steps to reproduce; do not fix them yourself.

<!-- Add entries below this line. -->

## client/src/net/api.ts: 429 is not retryable (S6)

- `ApiRequestError.retryable` is true only for status 0 and >= 500.
- The S3 routes now answer 429 (with a `Retry-After` header in seconds) when one client IP sends
  more than the rate limit (default 300 requests in 10 s). A queued POST that gets 429 would be dropped instead of retried.
- Repro: send 301 quick `GET /api/board` requests with the same `CF-Connecting-IP`; the 301st gets 429.
- Suggested fix: treat 429 as retryable and wait `Retry-After` seconds before the next try.
