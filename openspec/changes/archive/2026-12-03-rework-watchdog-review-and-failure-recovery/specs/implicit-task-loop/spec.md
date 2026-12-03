## MODIFIED Requirements

### Requirement: Outstanding work determines the next task disposition
The watchdog SHALL complete a task only on admissible evidence for every remaining authorized deliverable and its acceptance checks. For a pending external dependency it SHALL distinguish: (1) an exact verified live wake, (2) no verified wake yet but an available authorized action to establish the identity, registration or terminal result, and (3) no viable authorized way forward. In case 1 it SHALL enter managed waiting under existing ownership rules; in case 2 it SHALL take the concrete check or return it as an actionable ordinary continuation under existing allowance; in case 3 it SHALL visibly pause incomplete with the missing prerequisite or manual trigger. No-wake alone SHALL NOT count as a watchdog execution failure. A task handle, pending status or assistant promise SHALL NOT be treated as an owned wake. Unchanged evidence SHALL NOT repeatedly authorize the same check or model polling. Human stop, budget exhaustion and terminal faults SHALL NOT hide or complete outstanding work.

#### Scenario: Procward-style CI with a background handle
- **GIVEN** a known authorized repository/run, a reported 8/13 passing checks, a running background tool handle, no verified wake, and an available read-only identity/registration check
- **WHEN** the ordinary turn settles and the watchdog evaluates the proposed wait
- **THEN** it verifies the exact run or hands off that specific check without requiring a user `continue`; it neither promises automatic resumption nor pauses merely because registration is not yet proven
- **AND** matching pending registration permits waiting, matching terminal status permits acceptance verification, and a result for another run or revision does neither

#### Scenario: Procward-style CI wait and verified continuation
- **WHEN** an exact current registered run completes
- **THEN** one eligible resume reassesses unfinished work; green CI cannot by itself satisfy other deliverables or authorize publishing

#### Scenario: No viable wake or a denied prerequisite
- **WHEN** the available authorized check has been exhausted without a viable wake, needs credentials the user has not supplied, or cannot identify the target safely
- **THEN** the task stays open, reports what is missing and what can resume it, and neither repeats the same probe on unchanged evidence nor bypasses authentication

#### Scenario: User stops or cancels the task
- **WHEN** the user stops or cancels before a probe, wake or continuation commits
- **THEN** pending effects are disarmed; a stop retains incomplete work, explicit cancellation is not completion, and a late result cannot revive either
