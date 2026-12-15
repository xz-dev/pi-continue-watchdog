# watchdog-semantic-hooks Specification

## Purpose

Defines the complete, optional set of `pi:semantic-hook:v1` notifications the continue watchdog publishes so consumers such as pi-notify can react without depending on internal state.

## Requirements

### Requirement: Published hook set
The watchdog SHALL publish only these `pi:semantic-hook:v1` hooks:
- `watchdog-continued`, carrying normalized `REASON_TYPE` and trimmed `REASON`;
- `user-ready`, with `STOP_KIND` equal to `AI_UNLOCK`, `WAIT_CALLBACK`, `ERROR_UNLOCK`, `EXHAUSTED`, or `DECISION_FAILED`.
`AI_UNLOCK` and `WAIT_CALLBACK` SHALL additionally carry normalized `REASON_TYPE` and trimmed `REASON`; the other stop kinds SHALL carry no additional values.

#### Scenario: Consumer inventories hooks
- **WHEN** a cycle durably continues once and later accepts callback suspension
- **THEN** one reason-bearing `watchdog-continued` and one eligible `user-ready` with `STOP_KIND=WAIT_CALLBACK` can be emitted
- **AND** no `AI_UNLOCK`, separate waiting hook, or wait duration is emitted for the suspension

#### Scenario: Old wait submission
- **WHEN** an inquiry submits the retired wait action
- **THEN** it produces no callback or waiting hook, even if it includes a duration and reason

#### Scenario: Real completion remains an unlock signal
- **WHEN** a current `JOB_DONE` unlock is accepted and its publication qualifies
- **THEN** `user-ready` carries `STOP_KIND=AI_UNLOCK` and `REASON_TYPE=JOB_DONE`

#### Scenario: WAIT_CALLBACK SHALL mean a lock-retaining callback suspension, not...
- **WHEN** this requirement applies
- **THEN** `WAIT_CALLBACK` SHALL mean a lock-retaining callback suspension, not an unlock, task completion, or required user intervention.
#### Scenario: Actual AI unlocks SHALL retain AI_UNLOCK
- **WHEN** this requirement applies
- **THEN** Actual AI unlocks SHALL retain `AI_UNLOCK`.
#### Scenario: The retired watchdog-waiting hook and WAIT_SECONDS value SHALL NOT...
- **WHEN** this requirement applies
- **THEN** The retired `watchdog-waiting` hook and `WAIT_SECONDS` value SHALL NOT be emitted.
#### Scenario: Existing best-effort listener delivery and lack of consumer depende...
- **WHEN** this requirement applies
- **THEN** Existing best-effort listener delivery and lack of consumer dependency SHALL remain unchanged.
#### Scenario: Hook payloads SHALL NOT themselves be inserted into model conversation
- **WHEN** this requirement applies
- **THEN** Hook payloads SHALL NOT themselves be inserted into model conversation.

### Requirement: Simple continuation signal
Exactly one `watchdog-continued` hook SHALL follow durable publication of each current accepted continuation. Its values SHALL be the accepted normalized reason type and trimmed next-action reason without a retry count or separately generated explanation. Inquiry dispatch, correction, failed publication, stale ownership, and unlock status SHALL emit no continuation hook.

#### Scenario: Continuation published
- **WHEN** the accepted next-action event is durably published for the current main claim
- **THEN** one hook carries its accepted type and reason

#### Scenario: Continuation not published
- **WHEN** publication fails or current ownership is lost
- **THEN** no continuation hook is emitted

### Requirement: Silent human and abort paths
Manual unlock, the unlock shortcut, main-agent abort, ordinary unlocked idle, and cancelled or stale work SHALL publish no semantic hook.

#### Scenario: Human unlock
- **WHEN** the user runs `/unlock-continue-watchdog`
- **THEN** no `user-ready` hook is published

### Requirement: Consumers remain optional
Hook publication SHALL be best-effort to current listeners only. The watchdog SHALL NOT depend on, identify, wait for, or import any consumer, and a throwing listener SHALL NOT change watchdog state.

#### Scenario: Listener throws
- **WHEN** a listener throws while receiving `watchdog-continued`
- **THEN** the continuation turn and later watchdog behavior are unchanged

### Requirement: Terminal signals retain aggregate-idle fencing
AI unlock, callback suspension, terminal-error unlock, exhaustion, and decision failure SHALL emit `user-ready` only while the exact outcome and main claim remain current and all existing local, child, process-domain, and stale-publication guards permit it.
AI unlock and callback suspension SHALL require confirmation of their respective human-only status and finalized internal-exchange cleanup rather than a shared model-bound stopping message.

#### Scenario: Callback unlock does not bypass native activity guards
- **WHEN** callback suspension is accepted but observable child work remains busy
- **THEN** no `user-ready` is emitted while that work is busy
- **AND** at most one `WAIT_CALLBACK` signal becomes eligible if that suspension is still current when aggregate idle qualifies

#### Scenario: Status publication cannot be confirmed
- **WHEN** the human-only stopping status or exchange cleanup is unconfirmed
- **THEN** no premature stopping hook is published and no model-bound fallback is created

#### Scenario: User takes over
- **WHEN** new user activity replaces a pending old outcome
- **THEN** its old stopping hook cannot be published for the new cycle

#### Scenario: Final waiting allowance is not immediate exhaustion
- **GIVEN** the accepted callback suspension has consumed the final `maxContinue` unit
- **WHEN** its status and cleanup are confirmed while that suspension is current and idle-qualified
- **THEN** only `STOP_KIND=WAIT_CALLBACK` is eligible
- **AND** `STOP_KIND=EXHAUSTED` can occur at most once after actual resumed work successfully settles, without another watchdog work turn

#### Scenario: Callback arrives before waiting notification
- **WHEN** ordinary callback work starts before the old waiting notification qualifies
- **THEN** that old notification is discarded rather than emitted as a delayed or duplicate callback-wait signal

#### Scenario: Exhaustion notification follows the recorded outcome
- **WHEN** an exhausted current cycle qualifies for publication
- **THEN** the human-only exhaustion entry is confirmed on the owning branch before its hook emits
- **AND** another aggregate-idle epoch for that already reported cycle emits no additional exhaustion hook

#### Scenario: A new cycle can announce its own exhaustion
- **GIVEN** an earlier exhausted cycle has already emitted its hook
- **WHEN** a distinct current cycle exhausts and its own entry and eligibility are confirmed
- **THEN** that cycle can emit one `EXHAUSTED` hook with the unchanged payload

#### Scenario: Error unlock while a managed task is stopping
- **GIVEN** an authoritative ordinary main error and a managed execution still stopping
- **WHEN** the main session unlocks
- **THEN** `user-ready` remains silent while the task is active
- **AND** if the last task ends without starting a turn, the still-current, otherwise eligible error signal can publish once without waiting for another input

#### Scenario: A native wake supersedes a pending notification
- **WHEN** a managed result starts new work that supersedes the pending outcome before the hook is authorized
- **THEN** no stale signal is emitted for the former outcome on a later idle observation

#### Scenario: Exhaustion SHALL require confirmation of its durable human-only out...
- **WHEN** this requirement applies
- **THEN** Exhaustion SHALL require confirmation of its durable human-only outcome entry before the existing `EXHAUSTED` hook can publish, and SHALL publish that hook at most once for the exhausted cycle, even if work starts and returns the same cycle to aggregate idle.
#### Scenario: An unconfirmed or stale exhaustion entry SHALL NOT authorize a hook...
- **WHEN** this requirement applies
- **THEN** An unconfirmed or stale exhaustion entry SHALL NOT authorize a hook, and a model-bound event SHALL NOT substitute for that entry.
#### Scenario: Repeated settlement and publication observations SHALL NOT duplicat...
- **WHEN** this requirement applies
- **THEN** Repeated settlement and publication observations SHALL NOT duplicate signals.
#### Scenario: A final-budget callback suspension SHALL emit only its eligible WAI...
- **WHEN** this requirement applies
- **THEN** A final-budget callback suspension SHALL emit only its eligible `WAIT_CALLBACK` signal while suspended; an `EXHAUSTED` signal SHALL become eligible only after resumed ordinary work successfully settles.
#### Scenario: A callback that resumes work before its waiting signal becomes elig...
- **WHEN** this requirement applies
- **THEN** A callback that resumes work before its waiting signal becomes eligible SHALL retire that old signal, not replay it afterward.
#### Scenario: No retired wait deadline SHALL defer exhaustion
- **WHEN** this requirement applies
- **THEN** No retired wait deadline SHALL defer exhaustion.
#### Scenario: Manual unlock, shortcuts, abort, ordinary unlocked idle, and stale...
- **WHEN** this requirement applies
- **THEN** Manual unlock, shortcuts, abort, ordinary unlocked idle, and stale or cancelled work SHALL remain silent.
#### Scenario: For attachments exposing Pi session activity, aggregate idle SHALL...
- **WHEN** this requirement applies
- **THEN** For attachments exposing Pi session activity, aggregate idle SHALL also require idle activity and no active managed tasks. A return to idle without a new model turn SHALL cause pending signals to be reconsidered under their original authority and publication guards. A status transition alone SHALL NOT create a signal, impose the inquiry delay on an otherwise eligible signal or delay the main terminal-error unlock itself.
