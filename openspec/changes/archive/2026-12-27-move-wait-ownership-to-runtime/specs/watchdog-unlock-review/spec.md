## MODIFIED Requirements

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
