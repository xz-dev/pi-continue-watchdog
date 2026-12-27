# ai-unlock-tool Specification

## Purpose

Defines terminal handling of authorized watchdog unlock decisions without exposing a decision-result function or using control reasons as user-facing delivery.

## Requirements

### Requirement: Authorized unlock is terminal for its decision
An actual unlock or verified callback suspension committed by the host for a current stop proposal SHALL end that decision, clear pending automatic decision work and publish one human-only outcome status without an acknowledgement-only model request. A `BLOCKED` or `DONE` file alone is not a committed outcome. New private inquiry traffic SHALL require no main-conversation removal because it was never appended there. Read-only legacy cleanup SHALL remain available.

#### Scenario: Work complete
- **WHEN** the host accepts `DONE` after the applicable review and currentness checks under default configuration
- **THEN** the watchdog unlocks and starts no acknowledgement-only model turn
- **AND** its human-only status records the outcome without a model-bound unlock body, and the eligible hook carries `REASON_TYPE=JOB_DONE`

#### Scenario: User wait needs no external review
- **WHEN** the host accepts a real user prerequisite with review disabled and no eligible question-only handoff
- **THEN** it pauses unlocked without a classifier request or review rejection charge
- **AND** the eligible hook reports `WAIT_USER` by default and still waits for busy children and the process domain to become idle

#### Scenario: Callback stops the decision but retains its cycle
- **WHEN** the host commits a current dependency suspension with the configured callback policy and an exact live registration
- **THEN** it finishes the decision with the lock retained, callback suspension active and one unit consumed from each continuation ledger
- **AND** the human status and eligible hook describe callback waiting rather than an unlock

#### Scenario: Enabled review still covers callback waiting
- **WHEN** unlock review is enabled and an initial or revised dependency blocker reaches the review boundary
- **THEN** the blocker receives the existing review and bounded reconsideration policy before any suspension or budget charge
- **AND** a supported proposal alone cannot cause the host to announce or charge a wake

#### Scenario: Except for the validated built-in WAIT_CALLBACK pair, the verdict S...
- **WHEN** the host commits an actual AI unlock rather than a verified suspension
- **THEN** it releases the lock with one eligible `user-ready` hook carrying `STOP_KIND=AI_UNLOCK`, the normalized `REASON_TYPE` and trimmed `REASON`

#### Scenario: The callback pair SHALL instead retain the lock, enter callback sus...
- **WHEN** the host commits its verified built-in callback effect
- **THEN** it retains the lock, charges the shared suspension allowance once, and uses `STOP_KIND=WAIT_CALLBACK` with the normalized reason type and trimmed reason

#### Scenario: Both signals SHALL require confirmation of their exact status and p...
- **WHEN** either outcome is ready for publication
- **THEN** at most one `user-ready` hook is eligible after confirmation of its exact status, current main ownership and aggregate and process-domain idle checks

#### Scenario: A candidate becomes stale
- **WHEN** ordinary work starts or ownership changes between registration and commitment
- **THEN** there is no old waiting status, callback hook, suspension charge or unlock for the replacement work

#### Scenario: An enabled unlock review SHALL retain its existing eligibility for...
- **WHEN** an initial or revised stop arrives
- **THEN** enabled review covers both blockers and completion claims; disabled review adds no discovery or request but never disables host validation or dependency checks

#### Scenario: A response requesting unrelated tool effects SHALL invalidate the a...
- **WHEN** the model requests unrelated tool effects
- **THEN** the attempt is invalid before any effect executes

#### Scenario: Existing field names, two-action enum, compatible value normalizati...
- **WHEN** retained records contain legacy action and reason fields, including an old `unlock` with `WAIT_CALLBACK`
- **THEN** readers retain their original recorded meaning without recreating an effect, public function, active registration, budget or ordinary turn
- **AND** existing reason normalization and output-family validation still govern new host outcomes

### Requirement: Watchdog does not register a decision-result function
The watchdog SHALL register no public or private specialized function for submitting a decision, including `cw`, `unlock_continue_watchdog`, or a replacement structured-output function.
Ordinary startup prompts and tool lists SHALL contain no watchdog result-function declaration or instruction to call one.
Only the current private result file can submit a candidate.
Other extensions' same-named tools SHALL remain untouched and SHALL not acquire watchdog authority.

#### Scenario: Ordinary model request after loading watchdog
- **WHEN** a root session starts ordinary work with the watchdog loaded
- **THEN** the watchdog has added no decision-result function to its tool list
- **AND** locking, checking, correcting, continuing, and unlocking do not add one

#### Scenario: Another extension owns cw
- **WHEN** another installed extension independently registers a tool named `cw`
- **THEN** the watchdog neither replaces that tool nor treats its calls as decision submissions

#### Scenario: Existing read-only handling of historical result calls SHALL not re...
- **WHEN** this requirement applies
- **THEN** Existing read-only handling of historical result calls SHALL not re-register a callable tool.
