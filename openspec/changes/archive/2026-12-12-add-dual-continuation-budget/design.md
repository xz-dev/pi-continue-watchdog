## Context

The current controller has one `attempt` counter and one `exhausted` flag. A durable non-fallback continuation, a durable `WATCHDOG_RECOVERY` continuation, and a committed callback suspension each increment that counter. Invalid responses, reasks, stale results, transport deferrals, and unpublished continuations do not. Genuine user work resets the controller by creating a fresh lock cycle. The controller is in-memory and starts at zero when loaded; it does not reconstruct prior usage from session history.

The required behavior is specified by the four delta specs in this change. The design must preserve the existing three-response invalid-decision bound and the existing three-handoff recovery streak while adding a second continuation ledger.

## Goals / Non-Goals

**Goals:**

- Charge primary units only for durable non-recovery continuations and committed callback suspensions.
- Charge hard total units for those same outcomes plus durable `WATCHDOG_RECOVERY` continuations.
- Derive the hard total ceiling as `3 * effective maxContinue` without adding configuration.
- Make publication rollback refund exactly the ledger units charged for that outcome.
- Preserve last-accepted-work settlement and the existing exhaustion eligibility fence.

**Non-Goals:**

- No new configuration key or change to `maxContinue` validation, range, merge, or removed-key diagnostics.
- No change to provider retries, private inquiry response bounds, or the three-consecutive-recovery ceiling.
- No historical reconstruction of continuation usage from old sessions.
- No semantic judgment of whether continued work made progress.

## Decisions

### Two explicit controller counters

Add `primaryAttempt` and `totalAttempt` to the pure lock-decision controller. `primaryAttempt` counts primary non-fallback units. `totalAttempt` counts every hard total unit. Exhaustion is true when either `primaryAttempt >= maxContinue` or `totalAttempt >= 3 * maxContinue`.

`attempt` remains as a compatibility alias for `totalAttempt` so existing status and snapshot consumers retain a monotonic total. New decision eligibility and exhaustion logic must not infer ledger class from that alias.

The controller methods remain outcome-specific:

- Non-recovery continue charges both counters.
- Callback suspension charges both counters.
- Recovery continue charges only `totalAttempt`.
- Rollback or reapply carries the outcome class and reverses or reapplies exactly those counters.
- Genuine user-message lock resets both counters. Known callback wake text does not.

Alternative considered: keep one counter and store the class in runtime publication state. Rejected because callback suspension, rollback, and reapply already live in the controller and need a single source of truth.

### Charge classification at finalization

Classify a continuation when the accepted outcome is staged for publication:

- `WATCHDOG_RECOVERY` is the only recovery class.
- Every other accepted continue reason is primary non-fallback.
- Callback suspension is primary non-fallback by compatibility with the pre-change accounting.

The publication record stores the charged class and both resulting counter values. Confirmation does not charge again. Rejection refunds only while the controller still holds the exact resulting counters and the same cycle owner. A stale, superseded, or already reset cycle cannot refund into the new cycle.

Verification note: the restart-ABA regression exercises stale reapply protection when a fresh cycle reproduces the same numeric counters. A charged publication does not ordinarily survive a completed reset in a refundable state: reset cleanup resolves a never-sent charge at the boundary, while a sent publication is receipt-tracked. Runtime fences ownership, controller identity, publication cycle, and lifecycle generation both before and after receipt inspection, so confirmed-absence refund is only a same-cycle settled-path operation.

Alternative considered: infer recovery from `failureRecoveryStreak`. Rejected because the streak is reset by a later non-fallback decision and is not durable evidence of the published outcome class.

### Existing recovery streak stays independent

`failureRecoveryStreak` remains a consecutive-failure counter, not a budget. Durable recovery publication increments it once. A non-fallback decision clears it only when that decision's outcome becomes effective; for a continuation, that boundary is durable publication. The fourth consecutive eligible failure still pauses without a handoff.

Budget eligibility is checked before publication. If either ledger is exhausted, no new inquiry or ordinary continuation starts, even when the recovery streak is below three. If the hard total allowance has fewer remaining units than the streak would otherwise permit, the hard total allowance wins.

### Status and diagnostics expose both ledgers

Human status and diagnostics should show primary usage against `maxContinue` and hard total usage against `3 * maxContinue`. Existing fields that report a single attempt may continue to report hard total usage, but new text must not describe that value as the primary allowance.

### Documentation and process models move with the behavior

Implementation updates the existing behavior documentation and affected executable process models in the same change. Those documents describe the two ledgers, the derived ceiling, rollback by outcome class, and the unchanged recovery streak. They do not introduce a second configuration setting.

## Risks / Trade-offs

- [Compatibility alias ambiguity] → Keep `attempt` equal to hard total usage and add explicit primary/total fields; tests cover both names.
- [Rollback after cycle reset] → Refund only exact controller identity, cycle owner, and counter values; otherwise discard the stale publication.
- [Recovery publication misclassification] → Store the outcome class on the publication record at staging time rather than reconstructing it from the streak.
- [Status consumers expect one budget] → Preserve the total in the legacy field and label new primary output explicitly.
- [30 is only a ceiling] → The unchanged three-recovery streak can still stop earlier; document that this is intentional.

## Migration Plan

1. Add the controller counters and outcome-specific rollback/reapply behavior behind tests.
2. Thread the publication class through runtime finalization and refund paths.
3. Update status, configuration wording, behavior docs, and affected process models.
4. Roll back by restoring the single shared counter. No persisted schema migration or user configuration rewrite is required because the controller state is in memory and `maxContinue` remains the only configured allowance.

## Open Questions

None.
