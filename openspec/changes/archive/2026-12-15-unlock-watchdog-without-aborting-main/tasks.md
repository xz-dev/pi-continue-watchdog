## 1. Align the contract and regression cases

- [x] 1.1 Update `README.md`, `docs/behavior-contract.md` and `docs/architecture.md`. Verify that the command and shortcut descriptions distinguish stopping automation from interrupting Pi, including already submitted work and the next fresh lock cycle.
- [x] 1.2 Update `docs/programming-thinking/watchdog-user-takeover.idea.lean` to separate native abort eligibility from manual cancellation. Run `lean` and `lean --run` on the model and verify both no main abort on unlock and quiet handling of a genuine owned abort.
  - Lean 4.35.0: `lean` and `lean --run` exit 0. Executable output: `Manual unlock does not abort main: true` and `Genuine owned abort stays quiet and aborted: true`. Axioms: propext, Classical.choice, Quot.sound.
- [x] 1.3 Replace the old main-abort expectations in `test/runtime.test.ts` and `test/unlock-review-runtime.test.ts`, including repeated unlock, delayed publication, presentation-only rows and post-review continuation. Exercise both entry points in `test/unlock-shortcut.test.ts`. Confirm the old behavior fails on a main abort, not on a missing fixture or absent continuation.

## 2. Limit manual unlock to watchdog automation

- [x] 2.1 Keep the shared command path and unlock-first ordering. Cancel only private work and pending automation in `src/runtime.ts`. Verify immediate unlock, one confirmation per invocation, zero main aborts, private child and review cancellation, cleared waits and inert late results.
- [x] 2.2 Retire manual-only cancellation markers, assistant replacement and splice behavior for new main work. Verify normal text, tool calls, results, errors and real abort outcomes survive unlock. Keep the legacy filtering tests in `test/context-fold.test.ts` and the native interrupt and takeover cases passing.
- [x] 2.3 Guard the handoff and automatic lock acquisition using the existing run identity. Test unlock before send, after submission but before start, and during the active run. Assert no unsent dispatch, no recall or duplicate delivery, no relock on the same run's retry or follow-up, and normal locking on unrelated work or explicit lock.
- [x] 2.4 Exercise the surviving continuation's constraints and final settlement. Verify question-only tool restrictions, Pi-owned queues, receipt-based accounting and fresh user takeover. Advance past the idle delay after final-budget work and assert no stale hook, exhaustion notice, inquiry or continuation.

## 3. Verify the user-visible behavior

- [x] 3.1 Extend the controlled Pi integration coverage in `test/e2e/packed.test.ts`. Unlock a correlated continuation while tool arguments stream and while a tool is executing. Verify the preview resolves to one actual result, the model follows up normally, and no watchdog action restarts the cycle. Check a separate native interrupt still stops Pi.
  - Packed subtests passed: unlock while tool arguments stream, unlock while a tool executes (`read_fixture` once, one follow-up, no second inquiry), and a separate native interrupt still aborts Pi.
  - TUI in tmux: Alt+U during a streaming `read` preview left the run working (`running (disabled)`), then the preview resolved to `read /tmp/tui-unlock-run/notes.txt` with tool result `NOTES_BODY_OK` and follow-up text. Stop reason stayed `toolUse` then `stop`. No `Operation aborted`.
- [x] 3.2 Run `npm run check`, `npm run test:e2e:packed` and `openspec validate unlock-watchdog-without-aborting-main --strict`. Record the results and distinguish observed tool completion from any untested terminal behavior.
  - `PI_JUDGMENT_SOURCE` was `/tmp/pi-llm-as-jev` at xz-dev/pi-llm-as-jev master `1c7f70f`; `cmp src/judgment-client.ts` passed. `npm run check`: lint, typecheck, 762 tests, 762 pass, 0 fail, 0 skipped, build, exit 0. The same check on commit `a9bb2b8` alone also exited 0 with 762 pass and 0 skipped.
  - `npm run test:e2e:packed`: 56 tests, 56 pass, 0 fail, 0 skipped, exit 0.
  - `openspec validate unlock-watchdog-without-aborting-main --strict`: valid. OpenSpec 2.4.1 has no `verify` command; strict validation is the verification step.
  - Observed: tool argument streaming and tool execution both completed once after unlock, with a normal model follow-up. Not claimed: a detached process that ignores the tool's own cancellation, or rollback of a side effect that already finished.
- [x] 3.3 At spec synchronization, reconcile the existing `watchdog-owned-run-cancellation` Purpose paragraph with the delta. Verify the resulting main spec no longer describes manual unlock as aborting a submitted continuation.
