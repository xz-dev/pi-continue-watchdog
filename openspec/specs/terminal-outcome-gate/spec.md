# terminal-outcome-gate Specification

## Purpose

Routes successful settlements into guarded continue-or-unlock inquiries, terminal errors into automatic unlock, and human aborts into immediate unlock while preserving current-ownership and aggregate-idle safeguards.

## Requirements

### Requirement: Terminal error settlement auto-unlocks
A locked watchdog observing authoritative settlement with the tracked final `stopReason: "error"` after Pi retries are exhausted SHALL unlock automatically without opening an idle fence, inquiry, or ordinary continuation for that settlement. Its existing user notification and human-unlock-style error record SHALL remain distinguishable from manual unlock. Error text, classes, and string heuristics SHALL not decide this gate.

#### Scenario: Final network error while locked
- **WHEN** a locked run truly settles with terminal `stopReason: "error"` after host retries
- **THEN** it unlocks with the existing error notification and record
- **AND** no decision inquiry or continuation starts

#### Scenario: Gate ignores error text
- **WHEN** a settled run reports `stopReason: "stop"` but mentions an error in its text
- **THEN** normal guarded decision eligibility applies rather than error auto-unlock

### Requirement: Successful settlement keeps the decision stage
A successful eligible ordinary settlement SHALL retain the fixed idle fence and guarded internal inquiry.
The private inquiry SHALL assess `CONTINUE`, `BLOCKED` or `DONE`. Only the host SHALL choose between ordinary continuation, actual unlock and verified callback suspension. Dependency failure MUST NOT count as terminal failure of a successful main-agent settlement.
A decision's own settlement SHALL NOT recursively open another inquiry.

#### Scenario: Normal completion while locked
- **WHEN** ordinary work settles successfully while locked, not suspended, and the 10-second aggregate-idle fence qualifies with budget remaining
- **THEN** one internal inquiry opens rather than direct ordinary continuation

#### Scenario: Unlock settles
- **WHEN** the internal inquiry accepts an actual unlock and settles
- **THEN** it publishes only its current human-only outcome and no recursive inquiry, work turn, or watchdog wake timer

#### Scenario: Abort path unchanged
- **WHEN** the user aborts a locked run
- **THEN** the existing immediate abort unlock path applies without an inquiry

#### Scenario: Callback decision settles
- **WHEN** the internal inquiry accepts callback suspension and settles
- **THEN** the lock and consumed budget are retained, with no recursive inquiry or ordinary work turn

#### Scenario: Final callback work settles successfully
- **GIVEN** the final allowed unit was spent on callback suspension
- **WHEN** actual resumed ordinary work successfully settles and normal publication checks qualify
- **THEN** exhaustion can be published without another decision inquiry

#### Scenario: Terminal error during resumed work
- **WHEN** actual resumed callback work authoritatively settles in terminal error
- **THEN** the existing error auto-unlock path applies rather than successful-settlement exhaustion or another inquiry

#### Scenario: Accepted continuation SHALL be followed by ordinary work; actual un...
- **WHEN** this requirement applies
- **THEN** Accepted continuation SHALL be followed by ordinary work; actual unlock SHALL stop automatic work without a scheduled wake-up; accepted callback suspension SHALL retain the lock and stop automatic inquiry/work until ordinary main work actually resumes.
#### Scenario: Abort SHALL retain its immediate unlock path
- **WHEN** this requirement applies
- **THEN** Abort SHALL retain its immediate unlock path.
#### Scenario: Suspended, exhausted, or decision-failed cycles SHALL start no new...
- **WHEN** this requirement applies
- **THEN** Suspended, exhausted, or decision-failed cycles SHALL start no new inquiry.
#### Scenario: Consuming the final maxContinue unit with callback suspension SHALL...
- **WHEN** this requirement applies
- **THEN** Consuming the final `maxContinue` unit with callback suspension SHALL NOT prevent the external callback from starting ordinary work and SHALL NOT produce exhaustion until that work successfully settles under current guards.

### Requirement: Gate only at true settlement
The watchdog SHALL evaluate only authoritative current settlements.
Pi/native transport retries are not independent logical failures and SHALL NOT charge a continuation or correction, open another watchdog inquiry or publish transient terminal errors.
Final error settlement of the **ordinary main run** SHALL retain its existing immediate error-unlock behavior.

#### Scenario: During automatic retry
- **WHEN** Pi is retrying a private request or the request eventually succeeds
- **THEN** intermediate provider failures are not settlements, do not change the streak and do not produce a failure handoff

#### Scenario: Decision request recovers or exhausts native retries
- **GIVEN** a private provider request failed transiently
- **WHEN** a native retry succeeds
- **THEN** the private runner handles the recovered result without a failure charge
- **WHEN** four transport errors instead exhaust one current private inquiry without a candidate
- **THEN** there is one logical watchdog failure, zero Jev business calls, no accepted decision, and at most one ordinary recovery handoff
- **AND** the failed private session retains its human-only path diagnostic; no new child or provider fallback retries the failed call

#### Scenario: Stale settlement ignored
- **WHEN** the source is invalidated before the staged settlement is applied
- **THEN** it causes neither unlock nor automatic recovery on the new work

#### Scenario: Final execution failure of the **private watchdog inquiry** SHALL a...
- **WHEN** this requirement applies
- **THEN** Final execution failure of the **private watchdog inquiry** SHALL accept no private outcome and be routed once to bounded recovery, not mistaken for a main-run terminal error.
#### Scenario: Existing cancellation, busy and ownership checks SHALL still apply
- **WHEN** this requirement applies
- **THEN** Existing cancellation, busy and ownership checks SHALL still apply.

### Requirement: Contract updated before implementation
The implementation's behavior documentation and affected executable process models SHALL describe the settlement matrix before or together with their corresponding runtime slice: successful eligible work enters a guarded three-class assessment; actual unlock releases the lock; the host suspends only on a verified dependency while retaining the lock; terminal main error auto-unlocks; abort immediately unlocks.

#### Scenario: Rule 8 reflects the matrix
- **WHEN** the corresponding implementation slice is ready for review
- **THEN** rule 8, acceptance examples, and affected process-model claims agree on private assessments, host-owned effects, dependency ownership and the shared plugin budget
- **AND** their verification reports distinguish actual source behavior, formal assumptions, and observed host-request evidence

#### Scenario: They SHALL describe the plugin-specific maxContinue default of ten,...
- **WHEN** this requirement applies
- **THEN** They SHALL describe the plugin-specific `maxContinue` default of ten, removal of `maxRetries`, shared continuation/callback accounting, and final-wait exhaustion only after actual resumed work settles.
#### Scenario: They SHALL retain event-driven callback waiting without timed watch...
- **WHEN** this requirement applies
- **THEN** They SHALL retain event-driven callback waiting without timed watchdog waits, and SHALL NOT require proactive ordinary-turn control calls or claim that UI hiding proves context isolation.
#### Scenario: These shipped-behavior documents SHALL be updated during implementa...
- **WHEN** this requirement applies
- **THEN** These shipped-behavior documents SHALL be updated during implementation, not represented as already changed by a proposal alone.

### Requirement: Bounded ordinary recovery from watchdog failure
When a current logical watchdog decision or required stop review fails to produce a usable stopping basis, the host SHALL prefer an ordinary, already authorized main-agent continuation to an automatic stop.
Eligibility SHALL come from the current live work, user authorization, continuation budget state and host fences, not the presence of an inferred goal, a list of remaining items or a previous task disposition. A failed, missing or unverifiable dependency is an observation, not by itself a technical decision failure. An already attempted dependency check without changed evidence is not an eligible next step. A generic request to continue does not prove that the dependency changed.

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

#### Scenario: Distinguish a failure to establish a proposed wait with a safe auth...
- **WHEN** the host cannot establish an exact registration but a specific authorized check can resolve an outstanding uncertainty
- **THEN** only that check is eligible, once for the same dependency evidence; a real permission barrier or lack of a safe action causes a truthful incomplete pause instead
#### Scenario: Each eligible failure SHALL publish at most one ordinary handoff wi...
- **WHEN** this requirement applies
- **THEN** Each eligible failure SHALL publish at most one ordinary handoff with its cause and next step; a failed decision and failed wake verification in the same logical attempt are one failure.
#### Scenario: With sufficient hard total automatic continuation allowance and whi...
- **WHEN** this requirement applies
- **THEN** With sufficient hard total automatic continuation allowance and while automatic inquiries remain otherwise eligible, failures one through three SHALL each continue; the fourth SHALL pause, expose the safe cause, exhausted streak and remaining next step if known, and report the actual lock state.
#### Scenario: A lower remaining hard total allowance wins earlier
- **WHEN** this requirement applies
- **THEN** A lower remaining hard total allowance wins earlier.
#### Scenario: Exhaustion of the primary non-fallback allowance SHALL also prevent...
- **WHEN** this requirement applies
- **THEN** Exhaustion of the primary non-fallback allowance SHALL also prevent new automatic inquiry under the decision-response contract.
#### Scenario: Only a durably published handoff SHALL spend one hard total automat...
- **WHEN** this requirement applies
- **THEN** Only a durably published handoff SHALL spend one hard total automatic continuation unit and increment the streak.
#### Scenario: It SHALL NOT spend the primary non-fallback allowance
- **WHEN** this requirement applies
- **THEN** It SHALL NOT spend the primary non-fallback allowance.
#### Scenario: A valid non-fallback decision clears only the streak when its outco...
- **WHEN** this requirement applies
- **THEN** A valid non-fallback decision clears only the streak when its outcome becomes effective; for a continuation, that boundary is durable publication.
#### Scenario: Fresh genuine user work retains its existing cycle rules and resets...
- **WHEN** this requirement applies
- **THEN** Fresh genuine user work retains its existing cycle rules and resets both continuation ledgers.
#### Scenario: Inquiry IDs, routine progress, native retries, callback evidence, a...
- **WHEN** this requirement applies
- **THEN** Inquiry IDs, routine progress, native retries, callback evidence, and technical failures moving between stages SHALL NOT refresh either allowance.
#### Scenario: Duplicate delivery, stale owner, failed publication, human stop/can...
- **WHEN** this requirement applies
- **THEN** Duplicate delivery, stale owner, failed publication, human stop/cancel, abort, verified wait, and terminal main-agent error SHALL NOT be converted into an extra turn.
#### Scenario: Independent host boundaries take effect without waiting for model r...
- **WHEN** this requirement applies
- **THEN** Independent host boundaries take effect without waiting for model review.

### Requirement: An unchanged dependency cannot drive repeated recovery
The host MUST distinguish the relevant dependency, actual lifecycle state or result revision, and the specific authorized verification step. It SHALL deliver at most one recovery handoff for the same check and evidence in the current user cycle. Only durable publication counts as delivery. Reworded explanations, new decision IDs, repeated notifications, elapsed time, generic resumption wording and technical-stage changes MUST NOT by themselves count as changed dependency evidence. An independent authorized action remains eligible. A new user cycle retains the ordinary authorization and budget rules.

#### Scenario: Procward runner failed before any worker started
- **GIVEN** a successful launch receipt promised a wake, the runner then failed before starting its worker, no completion reached the parent and no CI run was started
- **WHEN** the parent reports waiting and the review supports the block, including after an explicit request to continue
- **THEN** the host identifies the failed child and the unfinished work, not a pending GitHub run or a model disagreement
- **AND** it performs no GitHub lookup, spends no suspension unit, issues no generic wake-verification turn and grants no permission to publish or relaunch
- **AND** if no concrete authorized alternative exists it pauses visibly with the failure and resume condition instead of exhausting recovery

#### Scenario: One verification cannot become three retries
- **GIVEN** an authorized one-time verification of a specific dependency was delivered
- **WHEN** the main agent reports the same prerequisite and the host observes no changed evidence or independent action
- **THEN** it sends no further recovery check, preserves remaining budget and reports a single incomplete pause for that decision

#### Scenario: New evidence permits a different response
- **WHEN** the exact dependency supplies a new terminal outcome or a different authorized action can advance the work
- **THEN** the host can act on that evidence or action once under normal fences without retrying the unchanged verification
- **AND** a failed child can justify an authorized alternative but cannot authorize duplicate execution, publication or an expansion of scope

#### Scenario: Technical recovery remains independent
- **WHEN** an unrelated private inquiry fails and an eligible safe check remains
- **THEN** the existing bounded recovery policy applies; suppression of one dependency check does not disable recovery globally
