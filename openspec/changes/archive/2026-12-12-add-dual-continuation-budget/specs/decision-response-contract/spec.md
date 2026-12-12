## MODIFIED Requirements

### Requirement: Continuation and callback suspension share the plugin budget
Within one genuine user-message cycle, the watchdog SHALL maintain two cumulative continuation ledgers: a primary non-fallback allowance and a hard total automatic continuation ceiling. The effective `maxContinue` SHALL be the primary allowance, whose default is ten. The hard total ceiling SHALL be exactly three times the effective primary allowance. The ceiling is derived from that allowance and SHALL NOT be a separately configured value.

An accepted, durably published non-recovery continuation SHALL consume exactly one unit from both ledgers. An accepted callback-suspension transition SHALL consume exactly one unit from both ledgers. A callback suspension SHALL spend its units once at the guarded transition that retains the lock and stops automatic inquiries. Its later status/hook publication or a repeated observation SHALL NOT spend another unit or refund the accepted suspension. An accepted, durably published `WATCHDOG_RECOVERY` continuation SHALL consume exactly one unit from the hard total ledger and SHALL NOT consume the primary allowance.

Actual unlock, invalid responses, inquiry dispatch, corrections, optional review/reconsideration, stale results, and transport deferrals SHALL consume neither ledger. Failed continuation publication SHALL retain the existing guarded rollback policy and SHALL refund exactly the ledger units charged for that outcome type. A staged or invalidated callback candidate that never commits SHALL consume neither ledger. Native callback work SHALL neither consume another unit merely by starting nor reset either ledger, including when a known built-in callback wake text is transported as a user-role message. Genuine new user work SHALL retain the existing fresh-cycle behavior and SHALL reset both ledgers.

When either ledger reaches its limit, no new automatic inquiry or ordinary continuation SHALL start. The last accepted continue SHALL still run its ordinary work; the last accepted callback suspension SHALL still wait and retain its `WAIT_CALLBACK` outcome. Exhaustion SHALL become eligible after that actual resumed work successfully settles, under current aggregate-idle and ownership guards, and at most once for the current terminal observation. No retired wait deadline or fabricated callback SHALL trigger it.

#### Scenario: Two continuations exhaust two attempts
- **GIVEN** a lock cycle permits two primary units
- **WHEN** two current non-recovery continuations are accepted and durably published, and their work later settles
- **THEN** no third inquiry or ordinary continuation starts for the exhausted cycle
- **AND** exhaustion eligibility uses existing idle and ownership conditions, not a wait deadline

#### Scenario: Recovery does not consume the primary allowance
- **GIVEN** a fresh lock cycle with `maxContinue` two and no units consumed
- **WHEN** two `WATCHDOG_RECOVERY` continuations are accepted and durably published
- **THEN** two hard total units are consumed and zero primary units are consumed
- **AND** a later non-fallback continuation remains eligible while both ledgers and other current fences permit it

#### Scenario: Hard total exhaustion wins before primary exhaustion
- **GIVEN** a fresh lock cycle with `maxContinue` two and a hard total ceiling of six
- **WHEN** three recovery continuations, one non-recovery continuation, and two further recovery continuations are accepted and durably published in that order with a real non-fallback continuation between the recovery streaks
- **THEN** six hard total units and one primary unit are consumed
- **AND** no new automatic inquiry or ordinary continuation starts even though one primary unit remains

#### Scenario: Failed publication
- **WHEN** an accepted continuation cannot be durably published
- **THEN** it creates neither a started work turn nor a continuation hook
- **AND** accounting follows the existing guarded rollback policy for exactly the charged ledger units

#### Scenario: Mixed effects share one allowance
- **GIVEN** `maxContinue` is three
- **WHEN** a published non-recovery continuation, a committed callback suspension, and another published non-recovery continuation occur in one cycle with callback work between the latter two decisions
- **THEN** three primary units and three hard total units are consumed
- **AND** the last work settlement permits exhaustion, not another inquiry

#### Scenario: Callback status write fails after acceptance
- **WHEN** a current callback suspension has committed but its human-only status cannot be confirmed
- **THEN** the session stays locked and suspended with its one primary unit and one hard total unit still consumed
- **AND** publication retries cannot charge another unit, create a model turn, or turn the accepted suspension into a free additional allowance
