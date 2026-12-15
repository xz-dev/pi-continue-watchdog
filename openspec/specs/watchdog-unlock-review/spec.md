# watchdog-unlock-review Specification

## Purpose
Provides on-by-default review of proposed AI pauses and final stops using the user’s goal, a bounded projection of the current session’s recent loops, and the proposed reason. Unavailable review does not itself justify stopping or grant authority to continue.

## Requirements

### Requirement: Unlock review is enabled by default and limited to AI stopping decisions
The watchdog SHALL retain `unlockReviewEnabled`, default `true`, with existing trusted configuration and validation.
Only a current protocol-valid initial AI `unlock` candidate is reviewable, including callback, blocker and custom reasons.
Disabled review SHALL perform no discovery or request.
Enabled but unavailable review SHALL disclose unavailability and use the bounded incomplete-review policy, not install a dependency or accept the stop by default.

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

#### Scenario: A continue, invalid response, ordinary reserved-function call, manu...
- **WHEN** this requirement applies
- **THEN** A continue, invalid response, ordinary reserved-function call, manual unlock, abort or ordinary main-run terminal error SHALL NOT invoke Jev or restore `jevWaitCheck`.

### Requirement: Review privacy and factual completeness are explicit
The external review packet SHALL exclude private thinking, raw hidden controls, system prompts, skill catalogs, raw binary material, private locators and host-excluded shell content, including identifying metadata of excluded sources.
A minimal permitted domain observation is not permission to export its raw source.
The shared service retains its existing secret redaction; no separate generic redactor is required.

#### Scenario: Input exceeds capacity
- **WHEN** the complete relevant packet exceeds the local admission limit even after unrelated history is excluded
- **THEN** the diagnostic identifies the local size limit (with sizes), no review request or model verdict is recorded, and the incomplete-review policy applies

#### Scenario: Excluded and unsupported content
- **WHEN** context includes excluded material and an unsupported public attachment necessary for the decision
- **THEN** no excluded body or source identifier leaks and watchdog reports a missing representable fact rather than guessing, even if a prior review exists

#### Scenario: A prior opinion exists without the necessary facts
- **WHEN** an old judgment survives but a required source fact is unavailable
- **THEN** the opinion does not fill the gap or justify accepting the current stop

#### Scenario: When a necessary permitted fact cannot be represented or the comple...
- **WHEN** this requirement applies
- **THEN** When a necessary permitted fact cannot be represented or the complete relevant packet exceeds the local admission bound, watchdog SHALL report a **not submitted** reason and make zero `judge` calls.
#### Scenario: It SHALL NOT silently crop facts, increase the cap to fit the procw...
- **WHEN** this requirement applies
- **THEN** It SHALL NOT silently crop facts, increase the cap to fit the procward replay, substitute a prior judgment or add a summarization call to manufacture admission.
#### Scenario: Backend rejection of an already submitted request SHALL remain dist...
- **WHEN** this requirement applies
- **THEN** Backend rejection of an already submitted request SHALL remain distinguishable from local rejection.

### Requirement: The shared service owns inference and exact-input reuse
The watchdog SHALL use the already-loaded shared judgment service's version-two `judge()` entry rather than a direct provider client, alternative model fallback, or a competing cache/recovery engine.
Discovery SHALL occur only at an eligible review boundary and SHALL be retried on a later eligible decision if the dependency was previously absent.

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

#### Scenario: Review SHALL be bounded by the shared service's own backend-specifi...
- **WHEN** this requirement applies
- **THEN** Review SHALL be bounded by the shared service's own backend-specific timeout policy and SHALL be cancellable through lifecycle-linked abort; the watchdog SHALL NOT add a competing outer timer.
#### Scenario: Required final accepted answers SHALL distinguish support, a defini...
- **WHEN** this requirement applies
- **THEN** Required final accepted answers SHALL distinguish support, a definite challenge, and insufficient evidence; missing, dropped, malformed or wrongly typed answers, errors, and unsupported/incompatible service versions SHALL NOT authorize a challenge.
#### Scenario: Review output SHALL NOT create user authorization or bypass local o...
- **WHEN** this requirement applies
- **THEN** Review output SHALL NOT create user authorization or bypass local outcome validation.

### Requirement: A definite challenge allows one semantic reconsideration
A complete accepted challenge SHALL withhold the initial candidate's effect and request at most one separately owned reconsideration inquiry in the same private child session, using the same decision model.
The feedback SHALL identify the challenged candidate and review classification, distinguish opinion from evidence, and ask the decision model to recheck the original permitted facts without inventing reviewer-authored explanations or new user permission.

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

#### Scenario: The reviewer SHALL NOT choose the replacement watchdog action
- **WHEN** this requirement applies
- **THEN** The reviewer SHALL NOT choose the replacement watchdog action.
#### Scenario: The result file SHALL be reset before the reconsideration's first r...
- **WHEN** this requirement applies
- **THEN** The result file SHALL be reset before the reconsideration's first response.
#### Scenario: A valid reconsidered continue or unlock SHALL follow the existing o...
- **WHEN** this requirement applies
- **THEN** A valid reconsidered `continue` or `unlock` SHALL follow the existing outcome path without another third-party review in that logical decision.
#### Scenario: Repeated callbacks, format corrections, or delivery deferrals SHALL...
- **WHEN** this requirement applies
- **THEN** Repeated callbacks, format corrections, or delivery deferrals SHALL NOT reset the reconsideration bound or cause a new fork.
#### Scenario: Each reconsideration response attempt SHALL use the same hard one-r...
- **WHEN** this requirement applies
- **THEN** Each reconsideration response attempt SHALL use the same hard one-response boundary and its own existing maximum of three consumed responses.
#### Scenario: Inquiry-format failure SHALL retain the bounded decision-failed beh...
- **WHEN** this requirement applies
- **THEN** Inquiry-format failure SHALL retain the bounded decision-failed behavior rather than masquerading as third-party unavailability.
#### Scenario: No reconsideration prompt or intermediate candidate SHALL enter the...
- **WHEN** this requirement applies
- **THEN** No reconsideration prompt or intermediate candidate SHALL enter the main model conversation.

### Requirement: Review history and diagnostics do not create execution authority
Each review's disposition and actual service identity SHALL be appended as one context-excluded record to the owning main session, linked to the exact local decision and private child/inquiry identity.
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
The candidate path SHALL perform zero Jev lookups and calls and receive no recorded verdict, reconsideration feedback or later conversation as input.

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
A supported current result SHALL release the candidate only to existing local acceptance checks; a definite challenge SHALL retain at most one reconsideration.
Watchdog SHALL distinguish local non-submission, a submitted request with no usable answer (including a dropped/malformed answer, service timeout or backend overflow), and a valid reviewer verdict including explicit `insufficient_evidence`.

#### Scenario: Local rejection, backend failure and actual abstention
- **WHEN** the packet is locally over limit, the backend returns an error after submission, or the judge returns the valid `insufficient_evidence` choice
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

### Requirement: Stop review receives the goal, ten main-agent loops and the proposed reason
For each eligible initial AI pause or final stop, the reviewer SHALL receive the user-sourced goal (or a stated gap), the proposed disposition and reason, and at most the latest ten eligible loops from the active main-agent branch, ordered oldest to newest.
A loop is one main-agent model reply with its visible assistant text and associated tool calls, arguments and available structured returns.
Parallel calls in one reply count as one loop; a reply without calls also counts.

#### Scenario: Eleven loops with parallel calls
- **WHEN** eleven eligible replies precede a proposed pause, the tenth reply contains three calls, and private control turns are interleaved
- **THEN** include replies two through eleven and the three correlated calls within their one reply; no control turn, sibling or older loop enters the window

#### Scenario: Short or incomplete window
- **WHEN** only two eligible replies remain after compaction and one call has not returned
- **THEN** include two loops, identify the unreturned call as pending or unknown, and do not reconstruct missing history

#### Scenario: Use all available if fewer than ten
- **WHEN** this requirement applies
- **THEN** Use all available if fewer than ten.
#### Scenario: Exclude watchdog/private/reviewer exchanges, hidden thinking, sibli...
- **WHEN** this requirement applies
- **THEN** Exclude watchdog/private/reviewer exchanges, hidden thinking, sibling branches, and host-excluded material.
#### Scenario: Do not fetch earlier loops to fill an evidence gap, or substitute t...
- **WHEN** this requirement applies
- **THEN** Do not fetch earlier loops to fill an evidence gap, or substitute transcript summaries or raw tool outputs.
#### Scenario: The frozen boundary, privacy and packet admission limits still apply
- **WHEN** this requirement applies
- **THEN** The frozen boundary, privacy and packet admission limits still apply.

### Requirement: Tool results retain structured values but never returned prose
The tool portion SHALL include eligible call names and arguments (with existing privacy exclusions), and attributable, safe structured result fields where actually supplied.
Decide by field purpose, not JSON type: an enum string such as `status: completed`, a boolean error flag, a numeric exit code or a typed count may pass; stdout, stderr, logs, exception messages, textual content blocks, file bodies, arbitrary strings, binary attachments and unrecognized nested payloads SHALL NOT.

#### Scenario: Nonzero exit with verbose diagnostics
- **WHEN** a `bash` call with a visible command returns a structured `exitCode: 1` plus error text, stdout and stderr
- **THEN** the reviewer sees the call, permitted arguments and exit code, but none of the returned text and no inferred explanation for the failure

#### Scenario: Nested payload, text only or missing metadata
- **WHEN** one result contains a typed status and a nested free-text error, another only an error flag and prose saying `exit 17`, and another has not returned
- **THEN** preserve the first status and second flag only; no nested message, invented exit code or successful result for the third call appears

#### Scenario: Do not derive return values by parsing or summarizing returned text
- **WHEN** this requirement applies
- **THEN** Do not derive return values by parsing or summarizing returned text.
#### Scenario: Correlate results to their calls; absence is not success
- **WHEN** this requirement applies
- **THEN** Correlate results to their calls; absence is not success.
#### Scenario: A field named details, result or output being a JSON object does no...
- **WHEN** this requirement applies
- **THEN** A field named `details`, `result` or `output` being a JSON object does not authorize copying it wholesale.
#### Scenario: Apply secret and host-exclusion rules to both arguments and returns
- **WHEN** this requirement applies
- **THEN** Apply secret and host-exclusion rules to both arguments and returns.

### Requirement: Review only a proposed end and distinguish three decisions
An ordinary continue SHALL NOT call the reviewer.
For a valid current initial pause/final-stop proposal, enabled review SHALL accept the proposed disposition, request one reconsideration with feedback, or direct normal continuation of existing authorized work.
A review-directed question SHALL follow the same answer rules as an initial ask-only decision. After the matching human answer, the agent SHALL evaluate it in the same main run without another review or continuation.

#### Scenario: Review returns continue instead of requesting another reason
- **WHEN** the reviewer finds a concrete outstanding authorized action and returns a valid continue decision
- **THEN** emit one ordinary continuation with that next step, no extra inquiry, stopping status or new authority

#### Scenario: Review catches a prose-only approval request
- **GIVEN** a user decision on publishing is still needed, no equivalent questionnaire is already in progress or resolved, and `ask_user_question` is available and permitted in the main session
- **WHEN** the agent says “I need your approval before publishing; I will stop here,” and the initial decision proposes `WAIT_USER` on that basis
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
- **THEN** A reconsidered proposal still needs the host's ordinary authorization, lock and wake checks; do not recursively review it.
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
- **THEN** Direct continuation from a valid verdict is not a failed check.
#### Scenario: For a proposed callback wait, the reviewer SHALL judge from the ava...
- **WHEN** this requirement applies
- **THEN** For a proposed callback wait, the reviewer SHALL judge from the available context whether completion of the external work is expected to wake the current Pi session; the fact that the external work can finish does not establish that Pi will resume.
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
- **GIVEN** unlock review redirected `WAIT_USER` to a questionnaire about two requested slices of work
- **WHEN** the user selects “Both slices” and the agent's next response requests three permitted skill reads and a task update
- **THEN** those four calls proceed under normal Pi rules in the same main run and their results replace the pending previews
- **AND** the watchdog does not turn the reply into a text-only stop, wait for idle or submit the work again
