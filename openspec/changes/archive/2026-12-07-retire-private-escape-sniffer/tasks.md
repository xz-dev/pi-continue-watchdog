## 1. Remove the idle Escape listener

- [x] 1.1 Delete the TUI `onTerminalInput` Escape subscription in `src/runtime.ts`, including its unsubscribe on replacement and shutdown. Verify no remaining runtime path appends `USER_ABORT` with reason "Stopped the watchdog decision with Escape." from a key listener.

## 2. Retarget tests

- [x] 2.1 Change the private-Escape case in `test/runtime.test.ts` so an idle Escape leaves the private decision running, does not unlock, and does not record that user-abort reason. Verify that test passes.
- [x] 2.2 Find any packed or PTY probe that expects private Escape to cancel the decision. Retarget it so idle Escape passes through and manual unlock still cancels. Verify that probe passes.

## 3. Contract and model

- [x] 3.1 Update `docs/behavior-contract.md` and `docs/architecture.md` so they no longer say idle private waiting consumes Escape. Verify both name manual unlock (default Alt+U) as the stop for that window, and still describe native abort of an owned continuation as host-owned.
- [x] 3.2 Update `docs/programming-thinking/watchdog-user-takeover.idea.lean` to the same routing. Verify that Lean file typechecks.

## 4. Change gate

- [x] 4.1 Run `npx tsx --test test/runtime.test.ts` and `openspec validate retire-private-escape-sniffer --strict --type change`. Verify both succeed. Do not edit the Pi repository in this change.
