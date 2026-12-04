# Verification — persist-watchdog-stop-notices

## Handoff and integration baseline

- Source: `/var/tmp/pi-continue-watchdog-persist-stop-notices`, branch `work/persist-watchdog-stop-notices`, uncommitted over `afca884543cd8bb5c4c3add47a2171d1dd94de49`. The previous owner explicitly released write ownership; its original tree was not modified.
- The tracked source patch was preserved as `/var/tmp/pcw-stop-notices-handoff.BvNaux/sender.patch`, SHA-256 `4bdf9e513e6456fec7ee3cae99ef7656ef8b38268e6bc11b837fc20e3e4a3cc9`. The planning artifacts were copied separately.
- Integration: local `work/persist-watchdog-stop-notices-live`, based on released `43d1cc345856ce5e30ee3c7d4a79494e1fa3dda5`. The sole textual conflict was the continuation send path: both the released ask-only reply tracking and this change's final-continuation tracking were retained. Shared `master` was not changed or pushed.

## Pre-repair integrated candidate

- `npm run check`: 723 tests passed, 9 skipped, 0 failed; lint, typecheck and build passed (`/var/tmp/pcw-stop-notices-handoff.BvNaux/check.log`). Strict change validation and `git diff --check` passed.
- Full `npm run test:e2e`: 52 packed, 1 cross-process, 18 native-summary; none failed, skipped or cancelled (`/var/tmp/pcw-stop-notices-handoff.BvNaux/e2e.log`). The source/docs/test diff fingerprint matched before and after (`7061a1288419521e4c2adf4dbad985c904b1274b8703d0bafe0ffd295cb60fef`). These gates do not cover the review blockers below and are not a release verdict for later changes.
- Lean 4.36.0 typechecked and ran `docs/programming-thinking/official-pi-idle-inquiry.idea.lean` (SHA-256 `fc2cc029dc3e1ed579e3313c0acbc24a0022545470c4ebf2a0705e9b67466d1c`). A fresh reader read only that file and verified its hash, then described the exhaustion record-before-hook, same-cycle, eligibility and deduplication theorems. The Lean model assumes accurate host observations; it does not prove the runtime implementation.

## Acceptance blockers and closure

1. Typed setup failures before `onStarted` preserve exact verified JSONL evidence or report that no session was created. They do not consume a submitted inquiry or grant recovery authority. Both pre-start cases are regression-tested.
2. An authoritative aborted settlement retires exhaustion for its final-budget cycle, even when the assistant persisted a successful response. The regression cases cover final continuation, managed callback resumption and absence of a revived notice on later idle.
3. A coordination failure correlated to an old claim, branch leaf or cycle cannot write a disablement card into replacement history. All three replacement cases are regression-tested; cleanup stays fail-closed.

The original independent reviewer confirmed all three closures from the repaired source and tests. Source/docs/test diff fingerprint `6304671e277c7267100de0d01edd51e48750aece45e4dfafc24cbed19ed63d95` stayed unchanged through the final `npm run check` and `npm run test:e2e` runs. All 71 E2E cases passed (52 packed, one cross-process, 18 native-summary); no failures, skips or cancellations. All 17 main specs passed strict validation after syncing the three deltas. Exact final logs: `/var/tmp/pcw-stop-notices-handoff.BvNaux/check-publish.log`, `/var/tmp/pcw-stop-notices-handoff.BvNaux/e2e-publish.log`, and `/var/tmp/pcw-stop-notices-handoff.BvNaux/spec-publish.log`.

**Archive readiness:** accepted on this local candidate, with all eight tasks complete. The three delta specs were synced and the change was archived as `2026-12-04-persist-watchdog-stop-notices`; these actions have not yet been committed or pushed.
