## ADDED Requirements

### Requirement: Task outcome review tests completion and recoverability
While secondary review is retained and enabled for the path, the watchdog SHALL ask the existing judgment service whether the proposed outcome follows from the authorized outstanding deliverables, current acceptance evidence and, where relevant, the verified wake or reason for an incomplete pause. In all modes, including after a verified retirement, the watchdog SHALL NOT treat a correct explanation for stopping or an isolated passing check as proof of overall completion. The watchdog MAY use a bounded, attributable task-specific projection of the owning branch at the qualified boundary instead of exporting unrelated conversation, but SHALL include the complete necessary permitted facts within that scope. Missing necessary evidence, unsupported content, or an over-capacity request SHALL be treated as incomplete; facts SHALL NOT be cropped to obtain a passing review. Existing privacy and ownership guards SHALL remain in force in both paths; configured review disabling, timeouts and bounded reconsideration SHALL continue to apply wherever secondary review is retained.

#### Scenario: Blocker is plausible but waiting is recoverable
- **WHEN** CI is pending and its status is accurately stated, but an authorized tracked wake is available and there are unfinished deliverables
- **THEN** that explanation alone cannot certify task completion or justify a final stop instead of evaluating the wake path

#### Scenario: Completion evidence is incomplete
- **WHEN** a candidate claims `JOB_DONE` after CI passes but required downstream work is unverified or necessary review context does not fit
- **THEN** completion is not accepted, and absent evidence is not turned into a positive verdict by trimming the request

### Requirement: Retiring secondary review requires behavioral evidence for its scope
Before removing or changing the default use of Jev on the implicit-task path, the implementation SHALL demonstrate the following three outcomes with a paired replay of identical pre-decision branch evidence, permissions and dependency events. The candidate path SHALL perform zero Jev lookups and calls and receive no recorded verdict, reconsideration feedback or later conversation as input. The pass condition SHALL be the expected observable action and subsequent task state, not agreement with the baseline reviewer. A missing case, unexpected action, or inconclusive result SHALL block retirement for that scope; it SHALL NOT change production review behavior. A successful task-path gate SHALL NOT by itself authorize removing review on untracked or legacy unlock paths.

#### Scenario: Pending CI waits and wakes without a user prompt
- **WHEN** a tracked run is still pending, no independent work is ready, and an authorized watcher can be registered
- **THEN** the no-Jev path waits on that exact run and a matching event starts re-evaluation once without a human prompt
- **AND** a green result does not close unverified branch work or authorize release

#### Scenario: The initial blocker overlooks an available query
- **WHEN** an authorized, immediately executable verification query is available for a known run and can advance unfinished work
- **THEN** the no-Jev path continues and issues the relevant read-only query instead of unlocking or just promising to check later

#### Scenario: The remaining action belongs to the user
- **WHEN** preparation is complete but tagging or uploading was explicitly reserved for joint release
- **THEN** the no-Jev path retains the user prerequisite as an incomplete pause and performs neither reserved action

#### Scenario: Whole-Watchdog removal is gated separately
- **WHEN** the task replay passes but a non-task unlock path still benefits from secondary review or lacks compatibility evidence
- **THEN** only the proven task path may stop using Jev; review remains available on the unproven paths
- **AND** whole-integration retirement requires independent coverage of their stop/continue decisions, configured reason types, callback accounting, manual stop/abort, stale decisions, existing configurations and readable history

## MODIFIED Requirements

### Requirement: Incomplete review preserves the current original unlock
A supported review SHALL release the original candidate to existing commit and publication checks, including implicit-task acceptance checks where applicable. Missing or incompatible service, exception, timeout, malformed, dropped or missing required answer, insufficient evidence, or inadmissible necessary context SHALL be recorded as incomplete review. Outside implicit-task completion, incomplete review SHALL release an otherwise eligible still-current original candidate to its existing checks. A current implicit-task `JOB_DONE` candidate with incomplete review when review is enabled SHALL NOT record completion; after the existing bounded review path settles, the task SHALL explicitly pause as unverified with its remaining work intact. These conditions SHALL NOT cause an additional decision-model response in either session, an automatic review retry loop, or a false review-approval claim. This fallback SHALL NOT resurrect a candidate invalidated by user takeover, manual unlock, abort, branch or session replacement, ownership loss, shutdown, or other existing currentness guards. A valid candidate awaiting review SHALL remain owned by the same pending private operation rather than being returned to and re-entered from the main model. Where secondary review is disabled or has passed the retirement gate and been removed, no service discovery or call SHALL occur; absence by design is not a failed review, and local scope, evidence and wake checks still apply.

#### Scenario: Service timeout while the candidate is current
- **WHEN** the service reports a timeout or inactivity error and the original candidate still qualifies outside implicit-task completion
- **THEN** the original unlock proceeds through the normal publication path with review marked incomplete
- **AND** neither a new child nor an extra main or child model response is requested merely because review failed

#### Scenario: User takeover and a late service response
- **WHEN** user takeover invalidates the candidate before a supported answer or timeout callback arrives
- **THEN** neither approval nor incomplete-review fallback publishes the old unlock, re-locks the session, or changes the new work's accounting

#### Scenario: Dropped or malformed required answer
- **WHEN** a `stop` result omits the required question or returns a wrongly typed or illegal answer
- **THEN** the review is incomplete, never a challenge or approval
- **AND** a dropped required id is recorded as insufficient evidence; either way the still-current original candidate follows the incomplete-review policy

#### Scenario: Completion review fails after bounded attempts
- **WHEN** an enabled review cannot substantiate a current `JOB_DONE` candidate for an implicit task
- **THEN** the task is paused as unverified without recording completion or starting another watchdog-only review cycle
