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
A successful eligible ordinary settlement SHALL retain the fixed idle fence and guarded internal inquiry. Its two wire actions SHALL remain `continue` and `unlock`; the validated `unlock`/`WAIT_CALLBACK` pair SHALL have a distinct callback-suspension effect. A decision's own settlement SHALL NOT recursively open another inquiry. Accepted continuation SHALL be followed by ordinary work; actual unlock SHALL stop automatic work without a scheduled wake-up; accepted callback suspension SHALL retain the lock and stop automatic inquiry/work until ordinary main work actually resumes. Abort SHALL retain its immediate unlock path. Suspended, exhausted, or decision-failed cycles SHALL start no new inquiry. Consuming the final `maxContinue` unit with callback suspension SHALL NOT prevent the external callback from starting ordinary work and SHALL NOT produce exhaustion until that work successfully settles under current guards.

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

### Requirement: Gate only at true settlement
The watchdog SHALL evaluate only authoritative current settlements. Pi/native transport retries are not independent logical failures and SHALL NOT charge a continuation or correction, open another watchdog inquiry or publish transient terminal errors. Final error settlement of the **ordinary main run** SHALL retain its existing immediate error-unlock behavior. Final execution failure of the **private watchdog inquiry** SHALL accept no private outcome and be routed once to bounded recovery, not mistaken for a main-run terminal error. Existing cancellation, busy and ownership checks SHALL still apply.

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

### Requirement: Contract updated before implementation
The implementation's behavior documentation and affected executable process models SHALL describe the settlement matrix before or together with their corresponding runtime slice: successful eligible work enters a guarded two-action inquiry; actual unlock releases the lock; the compatible callback pair suspends while retaining it; terminal error auto-unlocks; abort immediately unlocks. They SHALL describe the plugin-specific `maxContinue` default of ten, removal of `maxRetries`, shared continuation/callback accounting, and final-wait exhaustion only after actual resumed work settles. They SHALL retain event-driven callback waiting without timed watchdog waits, and SHALL NOT require proactive ordinary-turn control calls or claim that UI hiding proves context isolation. These shipped-behavior documents SHALL be updated during implementation, not represented as already changed by a proposal alone.

#### Scenario: Rule 8 reflects the matrix
- **WHEN** the corresponding implementation slice is ready for review
- **THEN** rule 8, acceptance examples, and affected process-model claims agree with the two-action, three-effect lifecycle and shared plugin budget
- **AND** their verification reports distinguish actual source behavior, formal assumptions, and observed host-request evidence

### Requirement: Lock release does not complete an implicit task
For a tracked implicit task, the terminal outcome gate SHALL distinguish releasing the watchdog lock from completing the task. `JOB_DONE` SHALL take effect as task completion only after the implicit-task acceptance checks pass. `JOB_BLOCKED`, `WAIT_USER`, manual stop, budget exhaustion, and ordinary terminal error after native retries SHALL retain the unresolved task as an incomplete disposition rather than report it done. Explicit cancellation SHALL close the task as cancelled, not completed. Existing immediate human unlock/abort and terminal-error release behavior SHALL remain immediate, without initiating another review or automatic retry solely because work is still open.

#### Scenario: Plausible blocker while work remains
- **WHEN** a current inquiry proposes `JOB_BLOCKED` and the blocker is real but not all authorized deliverables are done
- **THEN** a true blocked unlock may stop automatic work only as an explicit incomplete pause, never as task completion
- **AND** a viable authorized wake is evaluated as waiting instead of a terminal blocker

#### Scenario: Terminal provider fault after native retries
- **WHEN** Pi authoritatively settles a locked turn with a terminal error while a task has incomplete deliverables
- **THEN** the current immediate error-unlock behavior remains unchanged and the task can be recovered as paused on its branch
- **AND** no inquiry or retry starts from that error settlement

### Requirement: Bounded ordinary recovery from watchdog failure
For a settled current Continue watchdog failure (private execution failure, exhausted private format correction, or required review without a usable stopping basis), the watchdog SHALL prioritize an ordinary main-session continuation of existing authorized work over stopping on that failure alone. It SHALL publish at most three consecutive failure continuations in the same live work cycle. A fourth consecutive failure SHALL stop automatic work, report that the three recovery turns were used and show unresolved scope and the safe cause. A lower remaining `maxContinue` allowance SHALL stop recovery sooner. The handoff SHALL identify its extension origin, actual failure stage and outstanding next step without claiming a model verdict, exposing private diagnostics to the model or increasing authority.

Only a durably published handoff SHALL spend one shared unit and advance the streak once. An accepted valid non-fallback decision SHALL clear the streak without replenishing shared allowance. Starting genuine new user work retains existing fresh-cycle rules. A new inquiry ID, task-revision increment, ordinary progress, fallback publication/settlement or native provider retry SHALL NOT reset the streak. A fallback SHALL use the existing fenced ordinary continuation delivery path, not a new wire action, watchdog retry, timer or restored historical lock. Duplicate settlement and publication failure SHALL NOT duplicate turns, hooks or charges. Manual stop, abort, takeover, stale owner, exhaustion, a real permission boundary and a verified callback suspension SHALL NOT be converted into fallback work.

#### Scenario: Three recovery turns, then stop
- **GIVEN** sufficient shared budget, a live owner and unfinished authorized work
- **WHEN** four consecutive logical watchdog checks fail, each after the preceding ordinary turn settles
- **THEN** checks one, two and three each start one ordinary main turn and collectively spend three units; check four starts none and visibly leaves the task incomplete

#### Scenario: A real decision resets only the streak
- **WHEN** two failure continuations are followed by a valid accepted non-fallback continuation, then another eligible failure
- **THEN** the latter failure is the first of a new streak, subject to the unchanged remaining shared budget

#### Scenario: A tighter budget or cancellation wins
- **WHEN** only one unit remains before the first fallback, or the human stops before publication
- **THEN** at most one ordinary recovery turn starts in the former case and none in the latter; no later settlement restores permission or reports completion

#### Scenario: Delivery must commit once
- **WHEN** the same failed decision is observed twice or publication is rejected before commitment
- **THEN** one successful handoff emits ordinary continuation effects once, and an uncommitted one starts no work, spends no unit and cannot recursively retry itself
