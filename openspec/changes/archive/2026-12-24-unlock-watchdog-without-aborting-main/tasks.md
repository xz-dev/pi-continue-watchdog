## 1. Align the contract and regression cases

- [ ] 1.1 Update `README.md`, `docs/behavior-contract.md` and `docs/architecture.md`. Verify that the command and shortcut descriptions distinguish stopping automation from interrupting Pi, including already submitted work and the next fresh lock cycle.
- [ ] 1.2 Update `docs/programming-thinking/watchdog-user-takeover.idea.lean` to separate native abort eligibility from manual cancellation. Run `lean` and `lean --run` on the model and verify both no main abort on unlock and quiet handling of a genuine owned abort.
- [ ] 1.3 Replace the old main-abort expectations in `test/runtime.test.ts` and `test/unlock-review-runtime.test.ts`, including repeated unlock, delayed publication, presentation-only rows and post-review continuation. Exercise both entry points in `test/unlock-shortcut.test.ts`. Confirm the old behavior fails on a main abort, not on a missing fixture or absent continuation.

## 2. Limit manual unlock to watchdog automation

- [ ] 2.1 Keep the shared command path and unlock-first ordering. Cancel only private work and pending automation in `src/runtime.ts`. Verify immediate unlock, one confirmation per invocation, zero main aborts, private child and review cancellation, cleared waits and inert late results.
- [ ] 2.2 Retire manual-only cancellation markers, assistant replacement and splice behavior for new main work. Verify normal text, tool calls, results, errors and real abort outcomes survive unlock. Keep the legacy filtering tests in `test/context-fold.test.ts` and the native interrupt and takeover cases passing.
- [ ] 2.3 Guard the handoff and automatic lock acquisition using the existing run identity. Test unlock before send, after submission but before start, and during the active run. Assert no unsent dispatch, no recall or duplicate delivery, no relock on the same run's retry or follow-up, and normal locking on unrelated work or explicit lock.
- [ ] 2.4 Exercise the surviving continuation's constraints and final settlement. Verify question-only tool restrictions, Pi-owned queues, receipt-based accounting and fresh user takeover. Advance past the idle delay after final-budget work and assert no stale hook, exhaustion notice, inquiry or continuation.

## 3. Verify the user-visible behavior

- [ ] 3.1 Extend the controlled Pi integration coverage in `test/e2e/packed.test.ts`. Unlock a correlated continuation while tool arguments stream and while a tool is executing. Verify the preview resolves to one actual result, the model follows up normally, and no watchdog action restarts the cycle. Check a separate native interrupt still stops Pi.
- [ ] 3.2 Run `npm run check`, `npm run test:e2e:packed` and `openspec validate unlock-watchdog-without-aborting-main --strict`. Record the results and distinguish observed tool completion from any untested terminal behavior.
- [ ] 3.3 At spec synchronization, reconcile the existing `watchdog-owned-run-cancellation` Purpose paragraph with the delta. Verify the resulting main spec no longer describes manual unlock as aborting a submitted continuation.
