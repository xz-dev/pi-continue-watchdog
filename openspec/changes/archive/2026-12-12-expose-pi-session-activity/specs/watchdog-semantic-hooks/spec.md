## MODIFIED Requirements

### Requirement: Terminal signals retain aggregate-idle fencing
AI unlock, callback suspension, terminal-error unlock, exhaustion, and decision failure SHALL emit `user-ready` only while the exact outcome and main claim remain current and all existing local, child, process-domain, and stale-publication guards permit it. AI unlock and callback suspension SHALL require confirmation of their respective human-only status and finalized internal-exchange cleanup rather than a shared model-bound stopping message. Exhaustion SHALL require confirmation of its durable human-only outcome entry before the existing `EXHAUSTED` hook can publish, and SHALL publish that hook at most once for the exhausted cycle, even if work starts and returns the same cycle to aggregate idle. An unconfirmed or stale exhaustion entry SHALL NOT authorize a hook, and a model-bound event SHALL NOT substitute for that entry. Repeated settlement and publication observations SHALL NOT duplicate signals. A final-budget callback suspension SHALL emit only its eligible `WAIT_CALLBACK` signal while suspended; an `EXHAUSTED` signal SHALL become eligible only after resumed ordinary work successfully settles. A callback that resumes work before its waiting signal becomes eligible SHALL retire that old signal, not replay it afterward. No retired wait deadline SHALL defer exhaustion. Manual unlock, shortcuts, abort, ordinary unlocked idle, and stale or cancelled work SHALL remain silent.

For attachments exposing Pi session activity, aggregate idle SHALL also require idle activity and no active managed tasks. A return to idle without a new model turn SHALL cause pending signals to be reconsidered under their original authority and publication guards. A status transition alone SHALL NOT create a signal, impose the inquiry delay on an otherwise eligible signal or delay the main terminal-error unlock itself.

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
