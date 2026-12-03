## MODIFIED Requirements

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

## REMOVED Requirements

### Requirement: Incomplete review preserves the current original unlock
**Reason**: Failure to substantiate a proposed stop is not affirmative evidence for it.
**Migration**: Use the stage-aware outcomes below and `terminal-outcome-gate` bounded recovery; retain old audit entries as history, not current execution authority.

## ADDED Requirements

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
