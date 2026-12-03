# watchdog-unlock-review Specification

## Purpose
Provide an independent review of AI unlock reasons, on by default, using the owning session's permitted macro-level evidence, without making third-party availability a prerequisite for the existing watchdog behavior.

## Requirements

### Requirement: Unlock review is enabled by default and limited to AI stopping decisions
The watchdog SHALL retain `unlockReviewEnabled`, default `true`, with existing trusted configuration and validation. Only a current protocol-valid initial AI `unlock` candidate is reviewable, including callback, blocker and custom reasons. Disabled review SHALL perform no discovery or request. Enabled but unavailable review SHALL disclose unavailability and use the bounded incomplete-review policy, not install a dependency or accept the stop by default. A continue, invalid response, ordinary reserved-function call, manual unlock, abort or ordinary main-run terminal error SHALL NOT invoke Jev or restore `jevWaitCheck`.

#### Scenario: Disabled operation and continuations
- **WHEN** review is disabled or the candidate is a continuation
- **THEN** no Jev lookup or call occurs and absence by design does not count as failure

#### Scenario: Enabled without an available service
- **WHEN** review is enabled but the required service is unavailable
- **THEN** the user can distinguish an unsubmitted review from a review verdict; the candidate is not automatically approved

#### Scenario: A non-completion unlock
- **WHEN** the candidate gives a waiting, blocker or custom reason
- **THEN** review assesses that reason, not an invented claim that all work is finished

#### Scenario: Human cancellation bypasses review
- **WHEN** manual unlock, abort or ordinary main-run terminal error occurs
- **THEN** the existing stop path does not wait for third-party approval or trigger failure continuation

### Requirement: Macro evidence preserves effective conversation and source roles
The watchdog SHALL freeze review facts at the qualified parent boundary and select evidence by the candidate's stopping claim and governing user scope. The packet SHALL distinguish the candidate, applicable user authority and subsequent changes, outstanding obligations, ordinary delivery claims, attributable observations, known contrary evidence and, for a wait, verified wake status and remaining authorized actions. It SHALL preserve source identity, relative order and uncertainty for relevant permitted facts. It SHALL NOT export unrelated conversation simply because it is recent, rely solely on the candidate's citations, promote assistant reports or native summaries to proof, or mistake injected instructions for new user permission. Selection SHALL respect active ancestry, compaction and context exclusions.

#### Scenario: Long workflow, small stopping question
- **WHEN** unrelated or repeated OpenSpec workflow text and many unrelated tool envelopes surround a decision to wait on one CI run
- **THEN** the reviewer receives the governing authorization, remaining acceptance checks, observed CI state, and actual wake status, not verbatim unrelated templates or a last-N suffix

#### Scenario: An older delivery is absent from the latest reply
- **WHEN** a relevant earlier delivery remains in effective context but the latest reply omits it
- **THEN** the labelled earlier report is still visible to the reviewer rather than mistaken for missing work

#### Scenario: A later restriction changes the scope
- **WHEN** a candidate omits an earlier relevant delivery or relies on permission later narrowed by the user
- **THEN** the reviewer can distinguish the earlier delivery, the earlier permission and the later restriction in order even when the candidate did not cite them

#### Scenario: Compaction and a sibling verdict
- **WHEN** compaction summarized earlier work and a sibling has a later verdict
- **THEN** use only eligible retained summary and current branch facts, not discarded raw history or sibling judgments

#### Scenario: A private retry wrote a candidate
- **WHEN** the child corrects a malformed result and submits a valid candidate
- **THEN** only its labelled claim accompanies permitted parent evidence; the private correction and file exchanges are not treated as delivery or permission

### Requirement: Tool reduction does not erase questionnaire answers
The watchdog SHALL preserve relevant public question/answer text in order and distinguish tool-reported answers from ordinary conversation. It SHALL represent material tool findings through minimal allowlisted observations attributable to eligible results (e.g. run identity/status and a background handle), not solely a successful call envelope. It SHALL NOT export arbitrary commands, arguments, raw logs or file contents. A successful call, background handle and assistant promise SHALL NOT be represented as proof of task completion, consent or registered wake. Unknown or unavailable facts SHALL remain unknown.

#### Scenario: Independent check of the waiting claim
- **WHEN** the tool reports CI in progress with eight of thirteen checks passed and a second tool returns a background handle with no verified wake registration
- **THEN** review can distinguish both tool observations, the assistant's claim of automatic resumption, and the lack of confirmed registration without reading the raw tool bodies

#### Scenario: Ordinary text Q&A
- **WHEN** the assistant asks a relevant scope question in ordinary conversation and the user answers it
- **THEN** both remain in order with their original meaning and source

#### Scenario: Questionnaire answer is kept
- **WHEN** a relevant public questionnaire succeeded
- **THEN** the reviewer receives its question and answer attributed to the tool; later restrictions still govern

#### Scenario: Cancelled questionnaire
- **WHEN** a relevant questionnaire failed or was cancelled
- **THEN** only its status is available, never an invented user answer

### Requirement: Review privacy and factual completeness are explicit
The external review packet SHALL exclude private thinking, raw hidden controls, system prompts, skill catalogs, raw binary material, private locators and host-excluded shell content, including identifying metadata of excluded sources. A minimal permitted domain observation is not permission to export its raw source. The shared service retains its existing secret redaction; no separate generic redactor is required. When a necessary permitted fact cannot be represented or the complete relevant packet exceeds the local admission bound, watchdog SHALL report a **not submitted** reason and make zero `judge` calls. It SHALL NOT silently crop facts, increase the cap to fit the procward replay, substitute a prior judgment or add a summarization call to manufacture admission. Backend rejection of an already submitted request SHALL remain distinguishable from local rejection.

#### Scenario: Input exceeds capacity
- **WHEN** the complete relevant packet exceeds the local admission limit even after unrelated history is excluded
- **THEN** the diagnostic identifies the local size limit (with sizes), no review request or model verdict is recorded, and the incomplete-review policy applies

#### Scenario: Excluded and unsupported content
- **WHEN** context includes excluded material and an unsupported public attachment necessary for the decision
- **THEN** no excluded body or source identifier leaks and watchdog reports a missing representable fact rather than guessing, even if a prior review exists

#### Scenario: A prior opinion exists without the necessary facts
- **WHEN** an old judgment survives but a required source fact is unavailable
- **THEN** the opinion does not fill the gap or justify accepting the current stop

### Requirement: The shared service owns inference and exact-input reuse
The watchdog SHALL use the already-loaded shared judgment service's version-two `judge()` entry rather than a direct provider client, alternative model fallback, or a competing cache/recovery engine. Discovery SHALL occur only at an eligible review boundary and SHALL be retried on a later eligible decision if the dependency was previously absent. Review SHALL be bounded by the shared service's own backend-specific timeout policy and SHALL be cancellable through lifecycle-linked abort; the watchdog SHALL NOT add a competing outer timer. Required final accepted answers SHALL distinguish support, a definite challenge, and insufficient evidence; missing, dropped, malformed or wrongly typed answers, errors, and unsupported/incompatible service versions SHALL NOT authorize a challenge. Review output SHALL NOT create user authorization or bypass local outcome validation.

#### Scenario: Dependency becomes available later
- **WHEN** review is enabled but the service is absent for one decision and present for a later eligible decision
- **THEN** the first decision uses the unavailable-review path without automatic installation or provider fallback
- **AND** the later decision discovers the service normally

#### Scenario: Version mismatch is explicit
- **WHEN** a discovered service advertises `version` other than 2 or lacks a callable `judge()` entry
- **THEN** the review is incomplete with the incompatible disposition
- **AND** no v1 `review()` invocation, downgrade, or compatibility facade is attempted

#### Scenario: Repeated settlement observes one pending review
- **WHEN** the same candidate is observed repeatedly before review settles
- **THEN** those observations do not create duplicate business review requests

#### Scenario: Reuse versus changed facts
- **WHEN** identical public input is judged again, or a user decision or candidate reason changes
- **THEN** the stateless service performs independent inference per call and the old judgment is not presented as evaluation of changed meaning

### Requirement: A definite challenge allows one semantic reconsideration
A complete accepted challenge SHALL withhold the initial candidate's effect and request at most one separately owned reconsideration inquiry in the same private child session, using the same decision model. The feedback SHALL identify the challenged candidate and review classification, distinguish opinion from evidence, and ask the decision model to recheck the original permitted facts without inventing reviewer-authored explanations or new user permission. The reviewer SHALL NOT choose the replacement watchdog action. The result file SHALL be reset before the reconsideration's first response. A valid reconsidered `continue` or `unlock` SHALL follow the existing outcome path without another third-party review in that logical decision. Repeated callbacks, format corrections, or delivery deferrals SHALL NOT reset the reconsideration bound or cause a new fork. Each reconsideration response attempt SHALL use the same hard one-response boundary and its own existing maximum of three consumed responses. Inquiry-format failure SHALL retain the bounded decision-failed behavior rather than masquerading as third-party unavailability. No reconsideration prompt or intermediate candidate SHALL enter the main model conversation.

#### Scenario: The main model keeps unlock
- **WHEN** a challenged candidate is reconsidered once and the private model writes a valid unlock again
- **THEN** that result reaches existing currentness/publication checks without a second review or an automatic reversal to continue
- **AND** the original child session remains the sole decision session

#### Scenario: The main model changes to continue
- **WHEN** the one reconsideration returns a valid authorized continuation
- **THEN** normal durable continuation publication and retry accounting apply
- **AND** the review and reconsideration themselves spend no continuation attempt

#### Scenario: The reconsideration fails its response protocol
- **WHEN** the reconsideration exhausts its three single-response attempts
- **THEN** the normal decision-failed path applies, without another reconsideration or release of the superseded initial candidate

### Requirement: Review history and diagnostics do not create execution authority
Each review's disposition and actual service identity SHALL be appended as one context-excluded record to the owning main session, linked to the exact local decision and private child/inquiry identity. Optional backend-reported usage SHALL keep its stated scope and absence SHALL NOT be reported as zero; a logical judgment SHALL NOT be labelled as a provider transport attempt or a billable request. No separate review database or durable file sidecar SHALL be introduced. Supported, challenged, incomplete, and stale/cancelled outcomes SHALL remain distinguishable from a published watchdog outcome. Optional diagnostic/history failures SHALL NOT relock an unlock, charge continuation budget, launch another provider call, or add an independent append-acknowledgement execution gate. Recovery SHALL restore history only, never child sessions, temporary-file authority, locks, pending calls, or automatic publication. Existing canonical-publication requirements and rollback SHALL remain unchanged. Private raw outputs, file paths, tool payloads, and thinking SHALL not be copied into these main-session review diagnostics.

#### Scenario: Optional history writing fails
- **WHEN** review has a usable disposition but optional association/diagnostic persistence fails
- **THEN** normal current outcome behavior remains available and incomplete history is disclosed safely
- **AND** no replacement store, extra model call, or relock is created

#### Scenario: Session reopen after a challenged candidate
- **WHEN** the native main session is reopened with a review record but no published replacement outcome
- **THEN** the record remains historical and no old reconsideration, temporary file, or outcome is automatically executed

#### Scenario: Transport retries are observed
- **WHEN** the service reports optional backend usage from its terminal attempt only
- **THEN** diagnostics keep that stated scope without claiming one request, complete operation billing, or zero cost when values are absent

#### Scenario: Existing session history
- **WHEN** a session contains old review records with transport-attempt or observation fields
- **THEN** the upgrade leaves them intact and does not restore pending calls, checkpoints, locks or execution authority from them

### Requirement: Final judgment replaces transport accounting as the acceptance condition
The watchdog SHALL accept a review outcome only from a live `stop` result whose required answer is present, correctly typed (`choice`) and one of the legal `supported`/`challenged`/`insufficient_evidence` labels, with the required id absent from `dropped` and `contextOverflow` not set. It SHALL NOT require `reviewVersion`, `unresolved`, checkpoint progress, `observationCoverage`, attempt counts or any transport-observation completeness. Removed observation completeness SHALL NOT be replaced by a fabricated successful-observation marker; a missing or absent usage report SHALL remain absent and SHALL NOT be reported as zero. Only a valid definite challenge SHALL allow the existing single semantic reconsideration; it SHALL not itself choose a replacement action or create user authority.

#### Scenario: Valid challenge without attempt observations
- **WHEN** a current version-two judgment returns the legal required `challenged` choice and no transport diagnostics
- **THEN** watchdog permits at most its existing one reconsideration after local validation, without manufacturing observation evidence

#### Scenario: Unsupported evidence or malformed result
- **WHEN** necessary permitted facts are unavailable or the returned required answer is missing/malformed
- **THEN** review is incomplete, not a challenge or approval, and the still-current original candidate follows existing policy

#### Scenario: Cancellation wins
- **WHEN** the user takes over or manually unlocks while judgment is pending
- **THEN** owned work is cancelled and neither its late answer nor an incomplete-result fallback resurrects the old candidate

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

### Requirement: Review outcomes identify the stage and do not grant stopping authority on failure
A supported current result SHALL release the candidate only to existing local acceptance checks; a definite challenge SHALL retain at most one reconsideration. Watchdog SHALL distinguish local non-submission, a submitted request with no usable answer (including a dropped/malformed answer, service timeout or backend overflow), and a valid reviewer verdict including explicit `insufficient_evidence`. No inconclusive result SHALL be reported as support, a definite challenge or an accepted completion. If review was required and no stopping basis was established, the watchdog SHALL use bounded ordinary recovery when eligible, otherwise preserve the remaining work and identify the applicable boundary. It SHALL NOT retry Jev solely to obtain a different answer. It SHALL NOT resurrect an invalidated candidate or override a human stop, a genuine authorization boundary or a separately verified wait.

#### Scenario: Local rejection, backend failure and actual abstention
- **WHEN** the packet is locally over limit, the backend returns an error after submission, or the judge returns the valid `insufficient_evidence` choice
- **THEN** these produce three distinguishable stage/cause records, respectively with zero, one and one business calls, without claiming the proposed stop was approved

#### Scenario: Implicit completion proposal with unverified deliverables
- **WHEN** review cannot substantiate `JOB_DONE` and an eligible authorized verification step remains
- **THEN** ordinary recovery can verify those deliverables within its limits; the task is not completed and no new private review is started for the failed check

#### Scenario: Late service result
- **WHEN** takeover or stale ownership invalidates the pending candidate
- **THEN** no verdict, fallback turn, budget charge or stopping effect reaches the replacement work
