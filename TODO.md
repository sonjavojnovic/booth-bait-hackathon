# TODO

Bugs found in another session's folder. Write exact steps to reproduce; do not fix them yourself.

<!-- Add entries below this line. -->

## FIXED (S6): client/src/net/api.ts: 429 is not retryable

- `ApiRequestError.retryable` is true only for status 0 and >= 500.
- The S3 routes now answer 429 (with a `Retry-After` header in seconds) when one client IP sends
  more than the rate limit (default 300 requests in 10 s). A queued POST that gets 429 would be dropped instead of retried.
- Repro: send 301 quick `GET /api/board` requests with the same `CF-Connecting-IP`; the 301st gets 429.
- Suggested fix: treat 429 as retryable and wait `Retry-After` seconds before the next try.
- Fixed on the S6 branch: 0, 408, 429 and 5xx are retryable and `ApiRequestError.retryAfterMs` carries Retry-After.

## client/src/game/runApi.ts and client/src/quiz/retry.ts: own retry loops can now go (S2, S4)

- Not a bug, a cleanup for the owners. `client/src/net/api.ts` now has a 5 s timeout per request,
  retries `startRun` up to 3 times with backoff + jitter, and sends `finishRun` through a
  persistent outbox (calling it again for the same run joins the running delivery).
- The `TODO(S6 booth)` loops in `runApi.ts` (startRunWithRetry) and `quiz/retry.ts` still work on
  top of it; nothing breaks. They could be simplified. `answerRevival` stays a single try per call
  on purpose (the revival screen owns its ~8 s budget).
- Screens can show connection state with `onNetStatus()` from `client/src/net/netStatus.ts`
  (`{ online, pending }`), e.g. a small "offline" badge on the results screen.

## client/vite.config.ts PWA plugin: new intro assets are unhashed under /assets/ (S6)

- Not a bug today, a note from S7 (story intro). The precache list is NOT fixed: `publicFiles()`
  walks `client/public/`, so `/assets/intro/*` and `/assets/fonts/*` are precached automatically
  (checked in `client/dist/sw.js` after `npm run build`). `/assets/fonts/OFL.txt` is precached too.
- Risk: `sw-template.js` serves `/assets/*` cache first, assuming hashed names. The intro files
  keep fixed names, and the SW `VERSION` hashes only the file list + `index.html`. If someone
  replaces `city-day.jpg` with a new image under the same name, phones that already have the
  old SW keep showing the old image.
- Repro: build, load the page once, replace `client/public/assets/intro/city-day.jpg` with
  another image (same name), build again, reload: the old image still shows.
- Suggested fix: include file contents (or mtimes) of public files in the VERSION hash.
