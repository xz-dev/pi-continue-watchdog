## 1. Controller ledger

- [x] 1.1 Add primary and hard total counters to the lock-decision controller, keep `attempt` as the hard total alias, and verify controller tests cover both fields and derived exhaustion.
- [x] 1.2 Charge non-recovery continuation and callback suspension to both ledgers, charge recovery continuation only to the hard total ledger, and verify the charge matrix with `maxContinue` two and six.
- [x] 1.3 Make rollback and reapply outcome-specific, reject stale refunds, and verify exact reversal plus no cross-cycle refund.
- [x] 1.4 Preserve zero-charge behavior for invalid responses, reasks, stale results, and unpublished outcomes, and verify the existing three-response invalid-decision bound still consumes neither ledger.

## 2. Runtime publication

- [x] 2.1 Store the charged outcome class and resulting counter values on continuation publication, and verify `WATCHDOG_RECOVERY` is the only recovery class.
- [x] 2.2 Refund rejected or unpublished continuations through the outcome-specific controller path, and verify confirmation never charges twice.
- [x] 2.3 Check both ledgers before inquiry or ordinary continuation, preserve last-accepted-work settlement, and verify hard total exhaustion blocks new work while the final accepted work still settles.
- [x] 2.4 Keep the three-handoff recovery streak independent of the ledgers, clear it only when the non-fallback outcome becomes effective, and verify the fourth consecutive failure still pauses.

## 3. Status and configuration wording

- [x] 3.1 Show primary usage against `maxContinue` and hard total usage against `3 * maxContinue` in status and diagnostics, and verify the legacy total field remains the hard total.
- [x] 3.2 Update configuration wording for the primary allowance and derived hard ceiling without adding a setting, and verify existing `maxContinue` range, merge, and removed-key tests still pass.

## 4. Behavior documentation

- [x] 4.1 Update behavior documentation and affected executable process models for the two ledgers, rollback classes, and unchanged recovery streak, and verify the affected Lean process models.
- [x] 4.2 Run the relevant controller, runtime, configuration, and process-model checks together, and verify no test describes recovery publication as primary usage.
