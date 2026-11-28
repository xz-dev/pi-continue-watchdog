## 1. Reproduce recovery at the private prompt boundary

- [x] 1.1 Extend the real private-session fixture in `test/private-runtime.test.ts` to emit a retryable `502 auth_unavailable` followed by a valid result write, without remote credentials or provider-SDK retries. Run the focused test before the fix and verify it fails because Continue returns `execution-error` rather than a decision.

## 2. Pass the parent retry switch to the isolated child

- [x] 2.1 Resolve Pi's configured retry switch at decision launch using the parent's cwd, agent directory and project-trust state. Test Pi's default, global opt-out, a trusted project override, and an ignored untrusted override using temporary settings; confirm parent settings are unchanged.
- [x] 2.2 Pass the resolved `native`/`disabled` policy through `src/runtime.ts` and `src/private-decision.ts` instead of forcing `disabled`. Run the recovery case through the real child and verify one native retry, one child prompt, one accepted write and no post-write model request. With opt-out, verify no native retry for the same error. Keep fail-fast fixtures explicitly disabled where that is the behavior under test.

## 3. Verify terminal outcomes, budgets and cancellation

- [x] 3.1 Cover recovery and exhaustion at the watchdog handoff: assert no intermediate `Other error`, no correction or `maxContinue` charge for provider failures, and one normally processed decision on success. For exhaustion and a non-retryable provider error, assert one terminal failure, no decision and the existing retained-session diagnostic. Include recovery during an authorized format correction or reconsideration to verify the attempt ordinal does not advance on a native retry.
- [x] 3.2 Trigger takeover while the child is in native backoff. Verify the exact child is cancelled, the parent remains usable, and a late success or failure cannot publish, spend budget or display a stale notice. Synchronize on the retry event instead of a wall-clock sleep.

## 4. Confirm the contract and run integration checks

- [x] 4.1 Update `README.md` and `docs/behavior-contract.md` to distinguish native retries, format corrections and accepted continuation charges. Review the affected `docs/programming-thinking/` decision/cancellation models against the new settlement rule; update and typecheck any affected model, or identify the existing invariant that already covers it.
- [x] 4.2 Run `npm run check`, `npm run test:e2e`, and `openspec validate restore-private-decision-retry --strict`; verify all pass without a production provider or a user settings change.
