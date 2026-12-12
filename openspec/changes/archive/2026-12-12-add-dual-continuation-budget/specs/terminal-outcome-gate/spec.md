## MODIFIED Requirements

### Requirement: Bounded ordinary recovery from watchdog failure
When a current logical watchdog decision or required stop review fails to produce a usable stopping basis, the host SHALL prefer an ordinary, already authorized main-agent continuation to an automatic stop. Eligibility SHALL come from the current live work, user authorization, continuation budget state and host fences, not the presence of an inferred goal, a list of remaining items or a previous task disposition. Distinguish a failure to establish a proposed wait with a safe authorized next step from a genuine permission barrier or lack of any safe next step. Each eligible failure SHALL publish at most one ordinary handoff with its cause and next step; a failed decision and failed wake verification in the same logical attempt are one failure. With sufficient hard total automatic continuation allowance and while automatic inquiries remain otherwise eligible, failures one through three SHALL each continue; the fourth SHALL pause, expose the safe cause, exhausted streak and remaining next step if known, and report the actual lock state. A lower remaining hard total allowance wins earlier. Exhaustion of the primary non-fallback allowance SHALL also prevent new automatic inquiry under the decision-response contract.

Only a durably published handoff SHALL spend one hard total automatic continuation unit and increment the streak. It SHALL NOT spend the primary non-fallback allowance. A valid non-fallback decision clears only the streak when its outcome becomes effective; for a continuation, that boundary is durable publication. Fresh genuine user work retains its existing cycle rules and resets both continuation ledgers. Inquiry IDs, routine progress, native retries, callback evidence, and technical failures moving between stages SHALL NOT refresh either allowance. Duplicate delivery, stale owner, failed publication, human stop/cancel, abort, verified wait, and terminal main-agent error SHALL NOT be converted into an extra turn. Independent host boundaries take effect without waiting for model review.

#### Scenario: Three recovery turns, then stop
- **GIVEN** sufficient hard total allowance and a safe already authorized next step
- **WHEN** four consecutive eligible watchdog checks fail
- **THEN** the first three each send exactly one ordinary continuation, even without an active task snapshot; the fourth starts no turn and records one visible incomplete pause and cause

#### Scenario: Recovery preserves the primary allowance
- **GIVEN** a fresh user-message cycle with no primary units consumed
- **WHEN** two recovery handoffs are durably published
- **THEN** two hard total units are consumed, zero primary units are consumed, and the streak is two
- **AND** a later accepted non-fallback continuation can still consume its normal primary unit when current fences permit it

#### Scenario: A real decision resets only the streak
- **WHEN** two recovery turns are followed by a durably published non-fallback continuation and another eligible failure
- **THEN** this starts a new streak against the remaining hard total automatic continuation allowance

#### Scenario: A tighter budget or cancellation wins
- **WHEN** only one hard total unit remains, or a human cancels before publication
- **THEN** at most one turn is delivered in the first case and none in the second; never describe a budget pause as completed work

#### Scenario: Delivery must commit once
- **WHEN** one failed stop encounters two technical causes, is observed twice, or its publication is rejected
- **THEN** the same durably published continuation can spend at most one hard total unit, and an uncommitted publication spends none or creates no second turn

#### Scenario: A cached pause is not a boundary
- **WHEN** an owned ordinary turn with new attributable evidence settles and a legacy record still says `paused`
- **THEN** evaluate the current proposal, not the cached disposition; finish with a real handoff, a verified pause, or a visible reason for stopping, never a silent unlock
