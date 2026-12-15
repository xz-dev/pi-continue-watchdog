## MODIFIED Requirements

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
