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

## Optional `boosts` in FinishRunRequest

- Session: S2
- File(s): shared/src/protocol.ts (FinishRunRequest), server/src/routes/run.ts (S3)
- What: add an optional `boosts?: number` (Air boosts given) to `FinishRunRequest`. The server
  may store or ignore it; it must not affect the score.
- Why: the S2 task asks to send `{clientRunId, floors, boosts, burnouts, durationMs}`. The contract
  has `survivalMs` instead of `durationMs` (S2 uses `survivalMs`, no change needed) and no `boosts`.
  Boosts would be a fun stat for the board ("most students saved").
- Local workaround: the game does not send `boosts`; it passes it to the quiz screen in
  `QuizHandoff.boosts` (client/src/game/session.ts). Low priority.
