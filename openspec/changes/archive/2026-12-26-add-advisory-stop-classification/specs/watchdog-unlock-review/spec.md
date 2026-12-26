## MODIFIED Requirements

### Requirement: Unlock review is enabled by default and limited to AI stopping decisions
The watchdog SHALL retain `unlockReviewEnabled`, default `true`, with existing trusted configuration and validation.
Each current protocol-valid initial or revised AI `unlock` candidate SHALL be reviewed when enabled, including callback, blocker and custom reasons. Only the private Auditor SHALL issue the review verdict. Watchdog SHALL consult the optional `pi-llm-as-jev` service only for advice on the first reviewable stop in a negotiation. The service MUST NOT replace the Auditor, even when the Auditor fails.
Disabled review SHALL perform no discovery or request.
Enabled but unavailable review SHALL disclose unavailability and use the bounded incomplete-review policy, not install a dependency or accept the stop by default. Missing advice alone SHALL NOT count as unavailable review.

#### Scenario: Disabled operation and continuations
- **WHEN** review is disabled or the candidate is a continuation
- **THEN** no Auditor starts, Watchdog neither discovers nor calls the advisory service, and absence by design does not count as failure

#### Scenario: Enabled without JEV
- **WHEN** review is enabled and JEV is absent
- **THEN** the private Auditor receives its ordinary prompt and reviews the proposal without an external judgment service

#### Scenario: Enabled without an available service
- **WHEN** review is enabled but the private Auditor cannot start
- **THEN** the user can distinguish an unsubmitted review from a review verdict; the candidate is not automatically approved
- **AND** even a classification of `TASK_COMPLETE` cannot stand in for the missing review

#### Scenario: A non-completion unlock
- **WHEN** the candidate gives a waiting, blocker or custom reason
- **THEN** review assesses that reason, not an invented claim that all work is finished

#### Scenario: Human cancellation bypasses review
- **WHEN** manual unlock, abort or ordinary main-run terminal error occurs
- **THEN** the existing stop path does not wait for third-party approval or trigger failure continuation

#### Scenario: A continue, invalid response, ordinary reserved-function call, manu...
- **WHEN** the host observes a continue, invalid response, ordinary reserved-function call, manual unlock, abort or ordinary main-run terminal error
- **THEN** that event does not initiate classifier discovery or inference and does not restore `jevWaitCheck`

### Requirement: Retiring secondary review requires behavioral evidence for its scope
Before removing or changing the default use of Jev on the implicit-task path, the implementation SHALL demonstrate the following three outcomes with a paired replay of identical pre-decision branch evidence, permissions and dependency events.
The no-Jev control SHALL perform zero Jev lookups and calls. A candidate using optional advice SHALL test both absent and available service cases. An absent service permits discovery but no inference. Neither path SHALL receive a recorded verdict, reconsideration feedback or later conversation as initial input.

#### Scenario: Pending CI waits and wakes without a user prompt
- **WHEN** a tracked run is still pending, no independent work is ready, and an authorized watcher can be registered
- **THEN** both paths wait on that exact run and a matching event starts re-evaluation once without a human prompt
- **AND** a green result does not close unverified branch work or authorize release

#### Scenario: The initial blocker overlooks an available query
- **WHEN** an authorized, immediately executable verification query is available for a known run and can advance unfinished work
- **THEN** both paths continue and issue the relevant read-only query instead of unlocking or just promising to check later

#### Scenario: The remaining action belongs to the user
- **WHEN** preparation is complete but tagging or uploading was explicitly reserved for joint release
- **THEN** both paths retain the user prerequisite as an incomplete pause and perform neither reserved action

#### Scenario: Whole-Watchdog removal is gated separately
- **WHEN** the task replay passes but a non-task unlock path still benefits from secondary review or lacks compatibility evidence
- **THEN** only the proven task path may stop using Jev; review remains available on the unproven paths
- **AND** whole-integration retirement requires independent coverage of their stop/continue decisions, configured reason types, callback accounting, manual stop/abort, stale decisions, existing configurations and readable history

#### Scenario: The pass condition SHALL be the expected observable action and subs...
- **WHEN** this requirement applies
- **THEN** The pass condition SHALL be the expected observable action and subsequent task state, not agreement with the baseline reviewer.

#### Scenario: A missing case, unexpected action, or inconclusive result SHALL blo...
- **WHEN** this requirement applies
- **THEN** A missing case, unexpected action, or inconclusive result SHALL block retirement for that scope; it SHALL NOT change production review behavior.

#### Scenario: A successful task-path gate SHALL NOT by itself authorize removing...
- **WHEN** this requirement applies
- **THEN** A successful task-path gate SHALL NOT by itself authorize removing review on untracked or legacy unlock paths.

## ADDED Requirements

### Requirement: One important advisory at the end of the private Auditor prompt
For the first eligible stop in a negotiation, Watchdog SHALL request one classification from a compatible, already-loaded service when a safe input is available. Watchdog SHALL accept compatible non-Jev classifiers. The request SHALL use a bounded, filtered view of the current user goal, restrictions and recent main-session progress. It MUST NOT include private fork exchanges, evidence files, secrets, raw tool results or unrelated branch history.

With a usable result, Watchdog SHALL append one `IMPORTANT` sentence as the last substantive text of the initial Auditor prompt, after all instructions and the proposed stop. Only the required result-file marker may follow it. The sentence SHALL identify the classification, give it significant weight and direct the Auditor to decide independently using evidence and user instructions. Watchdog MUST NOT inject the advisory into the Advocate prompt or the main conversation.

#### Scenario: An available action may contradict the stop
- **GIVEN** the user requested a CI status check and the main agent proposes waiting
- **WHEN** the classifier returns `WORK_REMAINS`
- **THEN** the Auditor sees the complete proposal followed by the important opinion immediately before the result-file marker
- **AND** no confidence score, provider prose, error or additional instruction follows the opinion before that marker

#### Scenario: The Auditor disagrees
- **GIVEN** the user reserved publication for a joint release and preparation is complete
- **WHEN** a classifier reports `WORK_REMAINS` but the Auditor accepts the pause
- **THEN** the host handles the verdict normally without forcing a rebuttal, publishing, continuing or charging a rejection for the disagreement
- **AND** no classification can grant permission, establish a callback, start a questionnaire or certify completion

#### Scenario: A revised stop returns to the same Auditor
- **WHEN** a format correction or a revised stop follows the initial review
- **THEN** the original opinion remains in the Auditor's private history without a new classification request or a repeated advisory
- **AND** only a valid, current Auditor rejection consumes a rejection unit

#### Scenario: No usable classification
- **WHEN** discovery fails, the service is absent or incompatible, input cannot be shared safely, the bounded wait expires, or the result is failed, dropped, malformed, oversized or `INSUFFICIENT_EVIDENCE`
- **THEN** a still-current Auditor receives the same prompt as without the feature, with no placeholder or failure message
- **AND** Watchdog performs no retry, substitute LLM call, extra review round, recovery action or budget charge for that failure

#### Scenario: The user takes over during classification
- **WHEN** the negotiation is cancelled or superseded while advice is pending
- **THEN** the host cancels the pending request without waiting for a result, and a late answer cannot start review, influence another negotiation or change counters
