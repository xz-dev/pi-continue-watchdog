## 1. Specify the answer boundary

- [x] 1.1 Update `docs/behavior-contract.md` and `docs/programming-thinking/unlock-review-boundary.idea.lean`. Verify with `lean` and `lean --run` that a matching answer or explicit refusal ends the restriction without granting approval, while a mixed batch, cancellation or failure cannot release it.
- [x] 1.2 Add regression cases to `test/runtime.test.ts` for initial and review-directed handoffs. Demonstrate that the current runtime strips a permitted follow-up after a valid answer; verify the test reaches the questionnaire and fails before any second watchdog cycle.

## 2. Release the restriction in the current run

- [x] 2.1 In `src/runtime.ts`, correlate the admitted questionnaire with its finalized `turn_end` result. Cover selected, typed, multi-select and explicitly negative answers, audited wording and a minimal single-pair result. Verify that errors, cancellation, empty or skipped questions, notes alone, mismatches and stale results cannot release the handoff.
- [x] 2.2 Retire only the temporary ask-only guard. Test both assistant finalization and tool admission: the pre-answer mixed batch executes nothing, a later valid batch keeps its tool IDs and runs once, and a second observation cannot change the lock, accounting or hook counts. Verify takeover, native abort and settlement still isolate subsequent runs.
- [x] 2.3 Align the fixed handoff reason and continuation guidance in `src/runtime.ts` and `src/watchdog-event.ts`. Check emitted prompts for both entry paths: ask first, interpret the reply in scope, respect refusal and separate prerequisites, and never equate an answer with blanket authorization.

## 3. Verify the original symptom

- [x] 3.1 Update the existing ask-only probe in `test/e2e/packed.test.ts`. Verify a valid answer permits an ordinary follow-up without another user prompt, an explicit “No” permits a safe local follow-up without publication, and mixed, failed or cancelled cases retain their original protection.
- [x] 3.2 Reproduce the `pi-continuity` sequence with a controlled review-directed `WAIT_USER` handoff, “Both slices”, three harmless skill reads and one task update. Verify all four original call IDs receive one result each before the main run settles, with no synthetic text-only stop, second review, idle wait or replacement continuation. Check in the TUI that no gray preview remains for those calls.
- [x] 3.3 Run `npm run check`, `npm run test:e2e:packed` and `openspec validate release-ask-only-after-user-answer --strict`. Record the results separately from the TUI observation so eventual recovery cannot be mistaken for same-run success.
