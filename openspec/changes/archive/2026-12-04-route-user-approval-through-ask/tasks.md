## 1. Regression and intent

- [x] 1.1 Capture the regression in the runtime harness: a main reply states that publishing needs approval, the private decision returns `WAIT_USER`, and eligible review must open an ask-only continuation instead of stopping. Verify the test fails on the baseline for the missing continuation, not a broken fixture.
- [x] 1.2 Add the optional ask-only intent to the private-file policy and fixed guidance. Verify the actual initial and reconsideration prompts recognize an approval statement without a question mark, still only allow the designated write, and leave ordinary results and configured reasons compatible.
- [x] 1.3 Add a distinct ask-only choice to the live unlock-review packet and decoder. Verify valid, malformed, dropped, stale, and insufficient-evidence cases, no raw tool-return text in review input, and unchanged generic `continue` and challenge behavior.

## 2. Admission and main-session handoff

- [x] 2.1 Route both intent sources through one host eligibility gate without relaxing ordinary permission boundaries. Verify both positive paths plus unavailable or inactive tool, external authentication, incompatible approval channel, optional follow-up, explicit stop/no-ask, missing evidence, and pre-existing permission or questionnaire. Check that ineligible inputs do not start an ask-only turn.
- [x] 2.2 Publish the fixed ask-only continuation on the existing receipt and budget path. Verify it names `ask_user_question`, does not grant or imply approval, charges exactly one confirmed continuation, and emits no stop notice, extra inquiry, or duplicate handoff. Exercise late verdict, takeover, and tool availability loss before commit.
- [x] 2.3 Scope tool admission to the exact watchdog-owned handoff until it settles, including after a correlated human answer arrives. Verify a native main-session run opens one correctly attributed questionnaire, rejects mixed or unrelated calls before effects, and does not block an unrelated user run. Cover answer, decline, cancellation, and tool failure; assert no dependent action without applicable approval and no repeat for unchanged input.

## 3. Integration and verification

- [x] 3.1 Update the behavior contract and affected process model under `docs/programming-thinking/` in the same implementation. Validate the Lean model and its projected process for bounded ask-only admission and preservation of the permission boundary; distinguish those claims from natural-language classifier accuracy.
- [x] 3.2 Run `npm run check`, `npm run test:e2e`, and strict OpenSpec validation. Record deterministic branch coverage for both entry paths and, if the existing live-review setup is available, record paired review examples for a prose-only approval request and a real external prerequisite; do not treat a stub verdict as evidence of live classification accuracy.
