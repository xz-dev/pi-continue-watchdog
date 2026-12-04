## MODIFIED Requirements

### Requirement: Outstanding work determines the next task disposition
The watchdog SHALL complete a task only on admissible evidence for every remaining authorized deliverable and its acceptance checks. For a pending external dependency it SHALL distinguish: (1) an exact verified live wake, (2) no verified wake yet but an available authorized action to establish the identity, registration or terminal result, and (3) no viable authorized way forward. In case 1 it SHALL enter managed waiting under existing ownership rules. In case 2 it SHALL perform the concrete check or hand it off as an actionable ordinary continuation; if a watchdog evidence or registration failure blocks the proposed stop, that handoff SHALL use the shared bounded failure recovery policy. In case 3 it SHALL visibly pause incomplete with the missing prerequisite or manual trigger. No-wake alone SHALL NOT count as a watchdog execution failure. A task handle, pending status or assistant promise SHALL NOT be treated as an owned wake. Unchanged evidence SHALL NOT authorize repeated identical checks or model polling. Human stop, budget exhaustion and terminal faults SHALL NOT hide or complete outstanding work.

An eligible recovery SHALL preserve current task identity, constraints and unresolved deliverables while keeping the task active. Neither the failure nor the handoff SHALL count as proof of completion. A recovery instruction SHALL name a viable check or other outstanding authorized action, not just tell the agent to repeat its last attempt. If a hard boundary or exhausted allowance prevents a handoff, report the safe cause and unresolved work without marking earlier items complete or incomplete based only on assistant prose.

If an attributable completion for the same task materially changes the evidence and Pi has already delivered it in an ordinary turn under current ownership, an earlier, positively identified technical pause SHALL NOT be treated as an explicit human stop. The watchdog SHALL reassess the remaining authorized work from the new evidence without requiring a new user entry. Reassessment SHALL NOT restore a historical lock, refresh the recovery streak or allowance, start a turn from an uncorrelated or duplicate event, or override an explicit stop, cancellation, permission boundary or exhausted allowance. If the pause cause or correlation cannot be established, keep the task visibly paused rather than infer renewed authority.

#### Scenario: Procward-style CI with a background handle
- **GIVEN** a known authorized repository/run, a reported 8/13 passing checks, a running background tool handle, no verified wake, and an available read-only identity/registration check
- **WHEN** the ordinary turn settles and the watchdog evaluates the proposed wait
- **THEN** it verifies the exact run or hands off that specific check without requiring a user `continue`; it neither promises automatic resumption nor pauses merely because registration is not yet proven
- **AND** matching pending registration permits waiting, matching terminal status permits acceptance verification, and a result for another run or revision does neither

#### Scenario: Procward-style CI wait and verified continuation
- **WHEN** an exact current registered run completes
- **THEN** one eligible resume reassesses unfinished work; green CI cannot by itself satisfy other deliverables or authorize publishing

#### Scenario: Technical evidence failure is recoverable
- **WHEN** the watcher cannot bind a proposed run or register an expected live wake, but an authorized read-only reconciliation or independent actionable deliverable remains
- **THEN** use an eligible bounded ordinary recovery turn instead of recording a terminal pause, without guessing the run, granting new permission or repeating a failed probe on unchanged evidence

#### Scenario: Managed result arrives after a technical pause
- **GIVEN** a positively identified technical pause with outstanding release verification
- **WHEN** Pi delivers a correlated completion in an ordinary turn, the result identifies a new exact Release run in the existing authorized scope, and no new user message is present
- **THEN** the watchdog reassesses the new dependency and records verified waiting, continuation or a concrete incomplete boundary; a supported review or assistant claim alone cannot establish a wake
- **AND** duplicate, unrelated or late results after a human stop or budget exhaustion do not resume automatic work

#### Scenario: No viable wake or a denied prerequisite
- **WHEN** the available authorized check has been exhausted without a viable wake, needs credentials the user has not supplied, or cannot identify the target safely and no other authorized next step remains
- **THEN** the task stays open, reports what is missing and what can resume it, and neither repeats the same probe on unchanged evidence nor bypasses authentication

#### Scenario: User stops or cancels the task
- **WHEN** the user stops or cancels before a probe, wake or continuation commits
- **THEN** pending effects are disarmed; a stop retains incomplete work, explicit cancellation is not completion, and a late result cannot revive either

## ADDED Requirements

### Requirement: Structured GitHub evidence identifies the exact run
The watchdog SHALL bind a GitHub Actions wait target only from an exact eligible user-provided run URL or an attributable, successful structured CLI or REST observation. It SHALL accept supported JSON run objects or lists regardless of compact or multiline formatting in eligible output. A tool observation SHALL provide an exact repository and run ID; an observation without a URL SHALL qualify only when trusted query provenance already binds it to that repository. A known expected commit SHA SHALL agree with the observation or be checked by an authorized exact-run query before admitting the wake or terminal result. A relevant, still-eligible canonical observation SHALL NOT become invalid solely because unrelated conversational activity fills the general recent-evidence list.

#### Scenario: Equivalent CLI and REST representations
- **WHEN** an eligible tool result supplies the exact same run as compact CLI JSON or multiline REST JSON, with matching repository, run ID and known SHA
- **THEN** the representation alone does not change eligibility for an exact verified wait or terminal check

#### Scenario: Structured result has no URL
- **WHEN** a structured result has a run ID, status and SHA but no URL
- **THEN** it can corroborate the target only if trusted provenance binds that observation to the exact repository, not because an assistant or an uncorrelated local checkout says it does

#### Scenario: Evidence churn does not manufacture or erase binding
- **WHEN** unrelated recent results accumulate after the watchdog attributed the exact run, or later evidence conflicts with its identity or revision
- **THEN** churn alone does not force a new user message, and conflicting evidence never creates a wake or a completion claim
