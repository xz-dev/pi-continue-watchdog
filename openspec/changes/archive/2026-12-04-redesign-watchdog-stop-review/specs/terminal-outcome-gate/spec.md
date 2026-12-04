## REMOVED Requirements

### Requirement: Lock release does not complete an implicit task
**Reason**: The watchdog no longer controls an implicit task ledger. A lock transition is a cycle outcome, not a goal update or a claim of successful delivery.
**Migration**: Use the three-outcome decision contract, host safety fences and human-visible committed status. Preserve immediate terminal-error unlock after native retries.

## MODIFIED Requirements

### Requirement: Bounded ordinary recovery from watchdog failure
When a current logical watchdog decision or required stop review fails to produce a usable stopping basis, the host SHALL prefer an ordinary, already authorized main-agent continuation to an automatic stop. Eligibility SHALL come from the current live work, user authorization, budget and host fences, not the presence of an inferred goal, a list of remaining items or a previous task disposition. Distinguish a failure to establish a proposed wait with a safe authorized next step from a genuine permission barrier or lack of any safe next step. Each eligible failure SHALL publish at most one ordinary handoff with its cause and next step; a failed decision and failed wake verification in the same logical attempt are one failure. With sufficient shared allowance, failures one through three SHALL each continue; the fourth SHALL pause, expose the safe cause, exhausted streak and remaining next step if known, and report the actual lock state. A lower remaining `maxContinue` allowance wins earlier.

Only a durably published handoff SHALL spend a shared unit and increment the streak. A valid accepted non-fallback decision clears only the streak; fresh genuine user work retains its existing cycle rules. Inquiry IDs, routine progress, native retries, callback evidence, and technical failures moving between stages SHALL NOT refresh the allowance. Duplicate delivery, stale owner, failed publication, human stop/cancel, abort, verified wait, and terminal main-agent error SHALL NOT be converted into an extra turn. Independent host boundaries take effect without waiting for model review.

#### Scenario: Three recovery turns, then stop
- **GIVEN** sufficient shared allowance and a safe already authorized next step
- **WHEN** four consecutive eligible watchdog checks fail
- **THEN** the first three each send exactly one ordinary continuation, even without an active task snapshot; the fourth starts no turn and records one visible incomplete pause and cause

#### Scenario: A real decision resets only the streak
- **WHEN** two recovery turns are followed by an accepted non-fallback continuation and another eligible failure
- **THEN** this starts a new streak against the remaining shared budget

#### Scenario: A tighter budget or cancellation wins
- **WHEN** only one unit remains, or a human cancels before publication
- **THEN** at most one turn is delivered in the first case and none in the second; never describe a budget pause as completed work

#### Scenario: Delivery must commit once
- **WHEN** one failed stop encounters two technical causes, is observed twice, or its publication is rejected
- **THEN** the same durably published continuation can spend at most one unit, and an uncommitted publication spends none or creates no second turn

#### Scenario: A cached pause is not a boundary
- **WHEN** an owned ordinary turn with new attributable evidence settles and a legacy record still says `paused`
- **THEN** evaluate the current proposal, not the cached disposition; finish with a real handoff, a verified pause, or a visible reason for stopping, never a silent unlock
