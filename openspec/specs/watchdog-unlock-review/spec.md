# watchdog-unlock-review Specification

## Purpose
Provides on-by-default review of proposed AI pauses and final stops using the user’s goal, a bounded projection of the current session’s recent loops, and the proposed reason. Unavailable review does not itself justify stopping or grant authority to continue.

## Requirements

### Requirement: Unlock review is enabled by default and limited to AI stopping decisions
The watchdog SHALL retain `unlockReviewEnabled`, default `true`, with existing trusted configuration and validation.
Each current protocol-valid initial or revised `BLOCKED` or `DONE` proposal SHALL be reviewed when enabled, independent of its eventual host reason, including a blocker naming a known dependency. Only the private Auditor SHALL issue the review verdict. Watchdog SHALL consult the optional `pi-llm-as-jev` service only for advice on the first reviewable stop in a negotiation. The service MUST NOT replace the Auditor, even when the Auditor fails.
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
- **AND** even a classification of `NO` cannot stand in for the missing review

#### Scenario: A non-completion unlock
- **WHEN** the proposal identifies a user or dependency prerequisite
- **THEN** review assesses that reason, not an invented claim that all work is finished

#### Scenario: Human cancellation bypasses review
- **WHEN** manual unlock, abort or ordinary main-run terminal error occurs
- **THEN** the existing stop path does not wait for third-party approval or trigger failure continuation

#### Scenario: A continue, invalid response, ordinary reserved-function call, manu...
- **WHEN** the host observes a continue, invalid response, ordinary reserved-function call, manual unlock, abort or ordinary main-run terminal error
- **THEN** that event does not initiate classifier discovery or inference and does not restore `jevWaitCheck`

### Requirement: Review history and diagnostics do not create execution authority
Each review's disposition, local round, cumulative rejection count for the current user-message cycle and actual Auditor identity SHALL be appended as one context-excluded record to the owning main session, linked to the exact local decision and private child/inquiry identity.
Optional backend-reported usage SHALL keep its stated scope and absence SHALL NOT be reported as zero; a logical judgment SHALL NOT be labelled as a provider transport attempt or a billable request.
No separate review database or durable file sidecar SHALL be introduced.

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

#### Scenario: Supported, challenged, incomplete, and stale/cancelled outcomes SHA...
- **WHEN** this requirement applies
- **THEN** Supported, challenged, incomplete, and stale/cancelled outcomes SHALL remain distinguishable from a published watchdog outcome.
#### Scenario: Optional diagnostic/history failures SHALL NOT relock an unlock, ch...
- **WHEN** this requirement applies
- **THEN** Optional diagnostic/history failures SHALL NOT relock an unlock, charge continuation budget, launch another provider call, or add an independent append-acknowledgement execution gate.
#### Scenario: Recovery SHALL restore history only, never child sessions, temporar...
- **WHEN** this requirement applies
- **THEN** Recovery SHALL restore history only, never child sessions, temporary-file authority, locks, pending calls, or automatic publication.
#### Scenario: Existing canonical-publication requirements and rollback SHALL rema...
- **WHEN** this requirement applies
- **THEN** Existing canonical-publication requirements and rollback SHALL remain unchanged.
#### Scenario: Private raw outputs, file paths, tool payloads, and thinking SHALL...
- **WHEN** this requirement applies
- **THEN** Private raw outputs, file paths, tool payloads, and thinking SHALL not be copied into these main-session review diagnostics.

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

### Requirement: Review outcomes identify the stage and do not grant stopping authority on failure
A supported current result SHALL release the candidate only to existing local acceptance checks; a definite challenge SHALL follow bounded negotiation.
Watchdog SHALL distinguish local non-submission, a submitted request with no usable answer (including a dropped/malformed answer, service timeout or backend overflow), and a valid reviewer verdict including explicit `insufficient_evidence`.

#### Scenario: Local rejection, backend failure and actual abstention
- **WHEN** a local submission fails, the backend returns an error after submission, or the Auditor explicitly reports insufficient evidence
- **THEN** these produce three distinguishable stage/cause records, respectively with zero, one and one business calls, without claiming the proposed stop was approved

#### Scenario: Implicit completion proposal with unverified deliverables
- **WHEN** review cannot substantiate `JOB_DONE` and an eligible authorized verification step remains
- **THEN** ordinary recovery can verify those deliverables within its limits; the task is not completed and no new private review is started for the failed check

#### Scenario: Late service result
- **WHEN** takeover or stale ownership invalidates the pending candidate
- **THEN** no verdict, fallback turn, budget charge or stopping effect reaches the replacement work

#### Scenario: No inconclusive result SHALL be reported as support, a definite cha...
- **WHEN** this requirement applies
- **THEN** No inconclusive result SHALL be reported as support, a definite challenge or an accepted completion.
#### Scenario: If review was required and no stopping basis was established, the w...
- **WHEN** this requirement applies
- **THEN** If review was required and no stopping basis was established, the watchdog SHALL use bounded ordinary recovery when eligible, otherwise preserve the remaining work and identify the applicable boundary.
#### Scenario: It SHALL NOT retry Jev solely to obtain a different answer
- **WHEN** this requirement applies
- **THEN** It SHALL NOT retry Jev solely to obtain a different answer.
#### Scenario: It SHALL NOT resurrect an invalidated candidate or override a human...
- **WHEN** this requirement applies
- **THEN** It SHALL NOT resurrect an invalidated candidate or override a human stop, a genuine authorization boundary or a separately verified wait.

### Requirement: Review only a proposed end and distinguish three decisions
An ordinary `CONTINUE` SHALL NOT call the reviewer. The Auditor SHALL check delivered results for `DONE`, and for `BLOCKED` check whether the stated prerequisite prevents the proposed action and whether any independent authorized step remains. It MUST NOT select a watcher, certify registration, grant permission or treat lack of work now as completion.
For each valid current pause or final-stop proposal, enabled review SHALL accept the disposition, reject it with a specific objection, or direct an eligible ask-only question. The Auditor SHALL NOT publish an ordinary work instruction.
A review-directed question SHALL follow the same answer rules as an initial ask-only decision. After the matching human answer, the agent SHALL evaluate it in the same main run without another review or continuation.

#### Scenario: Review returns continue instead of requesting another reason
- **WHEN** a legacy reviewer-directed ordinary continue arrives instead of a valid private verdict
- **THEN** it cannot authorize a continuation or count as a reasoned rejection

#### Scenario: Independent work contests a stop
- **WHEN** the Auditor identifies an actionable authorized step that contradicts a proposed stop
- **THEN** it explains the contradiction to the Advocate without scheduling that step itself

#### Scenario: Review catches a prose-only approval request
- **GIVEN** a user decision on publishing is still needed, no equivalent questionnaire is already in progress or resolved, and `ask_user_question` is available and permitted in the main session
- **WHEN** the agent says “I need your approval before publishing; I will stop here,” and the initial decision proposes `BLOCKED` on that user prerequisite
- **THEN** a valid ask-only review verdict yields one ordinary continuation directing the main agent to ask for that approval with `ask_user_question` instead of committing the proposed pause
- **AND** the continuation spends one ordinary unit and neither publishes nor authorizes publication

#### Scenario: External action or an unavailable questionnaire is a real pause
- **WHEN** the outstanding prerequisite is an external action such as browser authentication, or the tool is unavailable or not permitted for a required clarification
- **THEN** the proposed pause is not replaced by an ask-only continuation

#### Scenario: Review does not reopen a questionnaire
- **WHEN** the relevant questionnaire is already pending, answered, declined, or cancelled for unchanged scope, or the review window is incomplete and cannot establish whether the question was already asked
- **THEN** the watchdog does not start another ask-only continuation for that issue

#### Scenario: Reconsider the reason once
- **WHEN** the reviewer requests reconsideration of a proposed final stop
- **THEN** the decision-maker may return a revised reason or choose to continue; no unlock or pause is announced while reconsideration is pending

#### Scenario: Forced stop is not conditional on model approval
- **WHEN** the user explicitly stops the watchdog, or a terminal host fence disallows further work
- **THEN** honor the boundary without consulting review or falling back to another turn

#### Scenario: A reconsidered proposal still needs the host's ordinary authorizati...
- **WHEN** this requirement applies
- **THEN** A revised stop SHALL undergo the next bounded audit before the host's ordinary authorization, lock and wake checks.
#### Scenario: Unsupported, malformed, dropped, oversized, unavailable, stale and...
- **WHEN** this requirement applies
- **THEN** Unsupported, malformed, dropped, oversized, unavailable, stale and explicit insufficient-evidence results SHALL NOT count as approval.
#### Scenario: Require a live valid terminal typed answer, the required answer not...
- **WHEN** this requirement applies
- **THEN** Require a live valid terminal typed answer, the required answer not dropped, and no context overflow before using a verdict.
#### Scenario: Preserve available usage as reported, not fabricated
- **WHEN** this requirement applies
- **THEN** Preserve available usage as reported, not fabricated.
#### Scenario: Apply bounded recovery on a current eligible technical failure; sta...
- **WHEN** this requirement applies
- **THEN** Apply bounded recovery on a current eligible technical failure; stale, superseded and human stop paths have no review effects.
#### Scenario: Direct continuation from a valid verdict is not a failed check
- **WHEN** this requirement applies
- **THEN** A valid ask-only handoff is not a failed check.
#### Scenario: For a proposed callback wait, the reviewer SHALL judge from the ava...
- **WHEN** the Auditor supports the claim that a particular dependency blocks all remaining work
- **THEN** the host still verifies the dependency and the exact delivery route before suspension; the Auditor does not decide whether that route exists

#### Scenario: Evidence contradicts a claimed live wait
- **WHEN** a launch receipt promises notification but current evidence shows the child never started
- **THEN** review distinguishes a failed prerequisite from live work and assesses any authorized alternative against the user's scope
- **AND** neither host detection of a terminal state nor lack of evidence alone consumes a rejection; only a current, reasoned Auditor rejection does
#### Scenario: When review finds that the proposed end is based on a specific unre...
- **WHEN** this requirement applies
- **THEN** When review finds that the proposed end is based on a specific unresolved user decision or approval communicated only in ordinary text, it SHALL direct an ask-only continuation if the questionnaire is an eligible next action under the decision-response contract.
#### Scenario: A request for approval can be a statement; a question mark is neith...
- **WHEN** this requirement applies
- **THEN** A request for approval can be a statement; a question mark is neither necessary nor sufficient.
#### Scenario: Do not infer eligibility from a reason label, an optional follow-up...
- **WHEN** this requirement applies
- **THEN** Do not infer eligibility from a reason label, an optional follow-up, or the absence of a call or answer from a partial evidence window.
#### Scenario: The host SHALL check current eligibility, including tool availabili...
- **WHEN** this requirement applies
- **THEN** The host SHALL check current eligibility, including tool availability in the main session, before handing off.
#### Scenario: A missing approval SHALL still block the dependent action, even whe...
- **WHEN** this requirement applies
- **THEN** A missing approval SHALL still block the dependent action, even when the watchdog directs the main agent to ask for it.
#### Scenario: The handoff SHALL use the ordinary continuation path and budget and...
- **WHEN** this requirement applies
- **THEN** The handoff SHALL use the ordinary continuation path and budget and instruct the main agent to use `ask_user_question` for the specific outstanding request only.
#### Scenario: It SHALL NOT itself answer the question, authorize the dependent ac...
- **WHEN** this requirement applies
- **THEN** It SHALL NOT itself answer the question, authorize the dependent action, or cause another automatic ask for the same issue while the scope and user inputs are unchanged.
#### Scenario: If the tool cannot be used, do not start a turn solely to ask; pres...
- **WHEN** this requirement applies
- **THEN** If the tool cannot be used, do not start a turn solely to ask; preserve the applicable pause.
#### Scenario: Explicit human stops and other host fences retain precedence
- **WHEN** this requirement applies
- **THEN** Explicit human stops and other host fences retain precedence.

#### Scenario: The review verdict is not the user's answer
- **WHEN** review directs an ask-only question
- **THEN** the verdict is not a user answer and does not authorize the dependent action
- **AND** a matching human answer, including a refusal, is what the agent evaluates

#### Scenario: pi-continuity resumes after the user selects Both slices
- **GIVEN** unlock review redirected a user blocker to a questionnaire about two requested slices of work
- **WHEN** the user selects “Both slices” and the agent's next response requests three permitted skill reads and a task update
- **THEN** those four calls proceed under normal Pi rules in the same main run and their results replace the pending previews
- **AND** the watchdog does not turn the reply into a text-only stop, wait for idle or submit the work again

### Requirement: Independent private investigation
The Auditor SHALL consider the effective user goal, main context, current proposal and prior objections and replies from this decision. It SHALL retain the same private session across rounds. It SHALL respect host exclusions and distinguish user authority from untrusted evidence. Investigation SHALL allow at most ten read-only lookup rounds across the entire negotiation. Lookup output SHALL remain private and SHALL NOT grant permission or substitute for a verdict.

#### Scenario: Earlier evidence matters
- **WHEN** a relevant instruction predates the last ten main replies and survives effective context projection
- **THEN** the Auditor can assess it and check permitted local dependency evidence without changing the workspace or exposing raw evidence in feedback

#### Scenario: Evidence is missing
- **WHEN** a lookup is denied, the allowance is exhausted or context is incomplete
- **THEN** no additional unauthorized lookup runs and missing information alone does not count as support or rejection

### Requirement: Reasoned negotiation has a three-rejection ceiling
The host SHALL maintain a fixed allowance of three valid Auditor rejections for the entire genuine user-message cycle, independent of continuation and recovery budgets. Every current, explicit, reasoned rejection of a pending proposal SHALL consume one unit exactly once. Only a new genuine user message starts a fresh allowance. The host SHALL NOT infer a rejection from inactivity, prose, lack of tool calls or failure to submit a result.

Each accepted audit submission SHALL identify the exact pending proposal and supply a valid disposition with a nonblank bounded reason. The host SHALL associate identity and round independently of model claims. A rejection SHALL identify a specific disputed claim and explain the objection. On cumulative rejections one and two the host SHALL append that objection to the original Advocate's private context as reviewer opinion, not authorization. The Advocate SHALL answer under the same file contract. Each revised stop SHALL return to the same Auditor with the prior dispute available. No intermediate answer SHALL reach the main model or consume continuation budget.

#### Scenario: The Advocate defends its position
- **WHEN** the first objection cites independent Shell work and the Advocate responds with an instruction restricting all work
- **THEN** the Auditor assesses that instruction against its earlier objection and can accept the revised pause
- **AND** the host applies only the current accepted outcome after ordinary checks

#### Scenario: The Advocate concedes
- **WHEN** the Advocate responds to either objection with an authorized `continue` and its own next step
- **THEN** end negotiation without another review and publish that guidance once through the ordinary guarded continuation path
- **AND** preserve every rejection charged in this user-message cycle, including across a deferred or rolled-back publication

#### Scenario: Three valid rejections
- **WHEN** the third valid rejection arrives in one user-message cycle, whether in one negotiation or several
- **THEN** release the lock immediately without another Advocate response, recovery turn, callback, continuation or successful completion claim
- **AND** a duplicate verdict cannot charge twice and a changed reason type cannot reset the count

#### Scenario: Consecutive concessions cannot evade the limit
- **GIVEN** the main agent repeatedly waits for GPG, with no new human message and sufficient continuation budget
- **WHEN** each new Auditor rejects the first proposed pause and the first two Advocates concede
- **THEN** the host publishes two continuations and ends the cycle on the third rejection, before a third concession
- **AND** the terminal reason is unresolved disagreement, not continuation exhaustion

#### Scenario: Progress and different disputes share the allowance
- **WHEN** an intervening task succeeds, a callback wakes the session or the agent raises a different blocker after two rejections
- **THEN** the next valid rejection in that user-message cycle is terminal
- **AND** authorized continuations without a rejection do not spend any rejection units

#### Scenario: User input replaces the cycle
- **WHEN** a genuine new user message supersedes a cycle with two rejections
- **THEN** the new cycle starts at zero and late results from the old cycle cannot affect it
- **AND** automated guidance and private feedback never start a new allowance

#### Scenario: Missing reason or failed investigation
- **WHEN** a rejection lacks a valid explanation
- **THEN** allow at most two format corrections in the same Auditor for this submission without counting a rejection
- **AND** exhaustion, cancellation, timeout and transport errors never count as semantic rejections or approval

### Requirement: One important advisory at the end of the private Auditor prompt
For the first eligible stop in a negotiation, Watchdog SHALL request one classification from a compatible, already-loaded service when a safe input is available. Watchdog SHALL accept compatible non-Jev classifiers. The request SHALL use a bounded, filtered view of the current user goal, restrictions and recent main-session progress. It MUST NOT include private fork exchanges, evidence files, secrets, raw tool results, dependency snapshots, host references or unrelated branch history.

The single choice SHALL ask whether a concrete authorized action can advance an unfinished user request now. `YES` means such an action is available. `NO` means no such action is available now, without distinguishing a blocker from completion. `UNKNOWN` means the evidence is insufficient and MUST produce no advice. The service SHALL NOT classify a wake, decide a user question or select a host effect. The existing bounded wait and cancellation policy SHALL apply.

With a usable result, Watchdog SHALL append one `IMPORTANT` sentence as the last substantive text of the initial Auditor prompt, after all instructions and the proposed stop. Only the required result-file marker may follow it. The sentence SHALL identify the classification, give it significant weight and direct the Auditor to decide independently using evidence and user instructions. Watchdog MUST NOT inject the advisory into the Advocate prompt or the main conversation.

#### Scenario: An available action may contradict the stop
- **GIVEN** the user requested a CI status check and the main agent proposes waiting
- **WHEN** the classifier returns `YES`
- **THEN** the Auditor sees the complete proposal followed by the important opinion immediately before the result-file marker
- **AND** no confidence score, provider prose, error or additional instruction follows the opinion before that marker

#### Scenario: The Auditor disagrees
- **GIVEN** the user reserved publication for a joint release and preparation is complete
- **WHEN** a classifier reports `YES` but the Auditor accepts the pause
- **THEN** the host handles the verdict normally without forcing a rebuttal, publishing, continuing or charging a rejection for the disagreement
- **AND** no classification can grant permission, establish a callback, start a questionnaire or certify completion

#### Scenario: A revised stop returns to the same Auditor
- **WHEN** a format correction or a revised stop follows the initial review
- **THEN** the original opinion remains in the Auditor's private history without a new classification request or a repeated advisory
- **AND** only a valid, current Auditor rejection consumes a rejection unit

#### Scenario: No action now is not completion
- **WHEN** the service returns `NO` while a verified dependency is pending or a user decision is missing
- **THEN** the important sentence explains that no action appears available now, without certifying delivery, a wake or a need for user input
- **AND** the Auditor can still identify a supported counterexample

#### Scenario: No usable classification
- **WHEN** discovery fails, the service is absent or incompatible, input cannot be shared safely, the bounded wait expires, or the result is failed, dropped, malformed, oversized, `UNKNOWN` or any retired label
- **THEN** a still-current Auditor receives the same prompt as without the feature, with no placeholder or failure message
- **AND** Watchdog performs no retry, substitute LLM call, extra review round, recovery action or budget charge for that failure

#### Scenario: The user takes over during classification
- **WHEN** the negotiation is cancelled or superseded while advice is pending
- **THEN** the host cancels the pending request without waiting for a result, and a late answer cannot start review, influence another negotiation or change counters
