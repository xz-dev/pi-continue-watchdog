## 1. Idle interrupt subscription

- [x] 1.1 Subscribe to `ctx.ui.onIdleInterrupt` when it is a function, from `session_start` in `src/runtime.ts`. Unsubscribe on session reload and shutdown. Do not subscribe to `onTerminalInput` and do not read keybindings.

## 2. Cancel and record

- [x] 2.1 When the hook fires and a private decision is pending, cancel that child, unlock, and append the human unlock reason `user cancel`. Return `{ action: "handled" }` only in that case. Return `undefined` when nothing was cancelled. Do not append `USER_ABORT` and do not abort the main run.

## 3. Tests

- [x] 3.1 Cover hook present + pending → cancel + handled; hook present + no pending → `undefined`; hook absent → no-op; unsubscribe on teardown.

## 4. Docs

- [x] 4.1 Update `README.md`, `docs/behavior-contract.md`, `docs/architecture.md`, and the takeover Lean model so they name Pi's `app.interrupt` binding, the `onIdleInterrupt` requirement (xz-dev/pi), and the stock-Pi fallback.

## 5. Change gate

- [x] 5.1 Run the repository lint, typecheck, and unit tests. Validate this change with `openspec validate --strict`.
