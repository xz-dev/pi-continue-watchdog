## MODIFIED Requirements

### Requirement: Unlock review retains callback candidates
When review is enabled, a current valid initial `unlock`/`WAIT_CALLBACK` candidate SHALL be eligible for the same pre-commit review as other stopping reasons. Neither review nor the candidate's promise of a callback establishes registration, spends a unit or creates permission. A supported or once-reconsidered callback for an implicit task SHALL enter managed suspension only after verification of an exact current registration. When required review is inconclusive the unreviewed candidate SHALL NOT itself cause suspension or release: independently established wake and authorization boundaries govern, otherwise the bounded recovery policy applies. A valid replacement decision SHALL keep its normal local completion and acceptance gates. Shared budget and existing currentness, cancellation and at-most-one reconsideration rules apply; no additional private action is introduced.

#### Scenario: Review supports callback waiting
- **WHEN** review supports a current callback candidate and an implicit task's exact live wake has been registered
- **THEN** one shared unit is charged for the committed callback suspension; no extra recovery turn or actual unlock occurs

#### Scenario: Review is unavailable
- **WHEN** an enabled review cannot substantiate a callback claim and its implicit task has no verified wake but does have an eligible authorized next step
- **THEN** the watchdog does not suspend on the claim or publish it as approved; an ordinary handoff uses the shared budget, not a second review request

#### Scenario: Main model changes its verdict
- **WHEN** the permitted reconsideration replaces the callback claim with `JOB_DONE`
- **THEN** existing completion gates apply without a second review; an accepted actual unlock spends no callback unit

#### Scenario: Reconsidered callback remains bounded
- **WHEN** the permitted reconsideration returns the callback pair again
- **THEN** applicable wake checks still apply; a verified suspension spends one unit without a second review

#### Scenario: Cancelled review cannot suspend new work
- **WHEN** main work resumes or user takeover invalidates a pending review
- **THEN** no old suspension, fallback, publication or budget charge reaches the replacement work
