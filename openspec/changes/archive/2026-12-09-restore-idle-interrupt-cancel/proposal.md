## Why

Commit `12b4fff` removed the raw `onTerminalInput` Escape sniffer that cancelled a pending private decision while Pi was idle. That listener ran before overlay focus, stole Escape from `/model` and selectors, and recorded a false `USER_ABORT`. Its design said the correct fix is a focus-correct interrupt hook in Pi. The xz-dev/pi fork now provides `ctx.ui.onIdleInterrupt` (`patch/idle-interrupt-hook`): it fires when the user's `app.interrupt` binding reaches the main editor while the agent is idle.

## What Changes

- When Pi exposes `onIdleInterrupt`, subscribe and cancel a pending private decision when that hook fires. Record the human unlock reason `user cancel`. Return `{ action: "handled" }` only when a decision was actually cancelled.
- Follow Pi's `app.interrupt` binding automatically. Do not sniff raw Escape, do not read keybindings, and do not subscribe to `onTerminalInput` for this purpose.
- Feature-detect the hook. On stock Pi without it, keep manual unlock (default Alt+U or `/unlock-continue-watchdog`) and settlement abort, and do not throw.
- Unsubscribe on session shutdown and on session reload. A removed listener cannot cancel a later decision.
- Do not abort an unrelated main run. An owned continuation that Pi actually aborts still unlocks at settlement.

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `watchdog-owned-run-cancellation`: A pending private decision is cancelled by Pi's idle interrupt when the host provides `onIdleInterrupt`. Raw host input and hosts without the hook still leave that decision running. The recorded reason is `user cancel`.

## Impact

- `src/runtime.ts` session subscription, private-decision cancellation, and the human unlock record.
- `src/commands.ts` durable reason constant.
- Unit tests with a fake `ctx.ui`.
- `README.md`, `docs/behavior-contract.md`, `docs/architecture.md`, and `docs/programming-thinking/watchdog-user-takeover.idea.lean`.
- No new dependency. Requires a Pi build that implements `onIdleInterrupt` (xz-dev/pi) for the new cancel path. Stock Pi keeps the current manual and settlement paths.
