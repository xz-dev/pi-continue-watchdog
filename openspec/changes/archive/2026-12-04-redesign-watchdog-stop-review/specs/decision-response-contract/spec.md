## ADDED Requirements

### Requirement: Exactly three operational outcomes
For a current owned decision the watchdog SHALL distinguish continue, pause, and final stop. Continue means dispatch one ordinary authorized agent turn. Pause means stop driving for now with a stated reason and an identifiable resume condition or responsible party. Only a matching live registration SHALL be described as an automatic wake; a pause for user input does not promise one. Final stop means end this automatic cycle with no scheduled wake; it SHALL NOT imply that all work succeeded. Real user stop/cancel, abort, terminal host fault, permission and ownership fences take precedence over any model verdict. The three outcomes SHALL NOT require a new public tool or a third private wire action. Reconsideration is an internal decision step, not an operational outcome.

#### Scenario: Continue goes directly to delivery
- **WHEN** the agent proposes a valid, authorized next action
- **THEN** the host uses the existing fenced continuation message once with zero stop-review lookups or calls

#### Scenario: Two kinds of pause
- **WHEN** the next step requires user approval, or instead depends on an external event with a matching live host registration
- **THEN** the former identifies the user and the needed decision without claiming a callback; the latter can wait for the registered event with the lock retained

#### Scenario: A final stop is not a success certificate
- **WHEN** the cycle ends on explicit cancellation rather than completion
- **THEN** no continuation or wake is scheduled; cancellation is the reason, not job completion

## MODIFIED Requirements

### Requirement: Unlock review retains callback candidates
When review is enabled, a current valid initial callback pause SHALL be reviewed before commit like any other proposed pause or final stop. Neither a supported verdict, an agent's promise, a past goal nor a background handle establishes wake registration, spends budget or creates permission. Accept a callback wait only after verifying an exact current registration; otherwise use an eligible authorized continuation or a truthful manual pause if no authorized step remains. Use the existing shared budget, current-owner checks and at-most-one reconsideration rule. A verified live wait or a genuine permission boundary still governs if review is unavailable.

#### Scenario: Review supports callback waiting
- **WHEN** review accepts a current callback candidate and its exact live wake is registered
- **THEN** the committed callback suspension spends one shared unit; it does not unlock or trigger another turn

#### Scenario: Review is unavailable
- **WHEN** required review cannot substantiate a callback and no wake is registered but an authorized verification step remains
- **THEN** do not suspend on the candidate; apply bounded ordinary recovery

#### Scenario: Main model changes its verdict
- **WHEN** the permitted reconsideration replaces the callback claim with `JOB_DONE`
- **THEN** apply the normal final-stop checks without a second review or callback charge

#### Scenario: Reconsidered callback remains bounded
- **WHEN** reconsideration proposes callback waiting again
- **THEN** require the same verified registration and charge the suspension once without another review

#### Scenario: Cancelled review cannot suspend new work
- **WHEN** new main work or user takeover invalidates pending review
- **THEN** the old candidate produces no suspension, continuation, status or budget charge on replacement work
