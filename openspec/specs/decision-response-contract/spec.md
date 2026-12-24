# decision-response-contract Specification

## Purpose

Defines a watchdog-owned continue-or-unlock decision that preserves guarded private-file submission, meaningful next-action guidance, and bounded automatic activity without a timed-wait scheduler.

## Requirements

### Requirement: Watchdog owns decision entry
A locked current main attachment SHALL open one initial private decision inquiry only after eligible ordinary work settles, the fixed 10-second idle fence elapses, and existing local, child, process-domain, ownership, and generation checks qualify.
Suspended, exhausted, and decision-failed cycles SHALL open none.
The inquiry SHALL execute in a separately identified full-fork child, not as a trigger-turn message in the main session.

#### Scenario: Eligible ordinary settlement
- **WHEN** locked ordinary work settles with budget remaining, no callback suspension, and all qualification checks pass
- **THEN** one private fork inquiry precedes any ordinary continuation
- **AND** repeated settlement observations do not duplicate it or append an inquiry to the main conversation

#### Scenario: Queued or stale inquiry
- **WHEN** an inquiry has not completed its authorized attempt, or its cycle, branch, session, or ownership has changed
- **THEN** its file result cannot commit an outcome

#### Scenario: One challenge-triggered inquiry
- **WHEN** unlock review definitely challenges a current valid initial `unlock`-action candidate
- **THEN** one Advocate inquiry is allowed in that same child only if the cumulative rejection count after charging remains below three and the live owner still qualifies
- **AND** duplicate rejection delivery has no effect; each revised stop gets a new review

#### Scenario: Callback wait stays quiet
- **WHEN** a current cycle is suspended awaiting callback and another idle observation occurs
- **THEN** no inquiry or continuation is scheduled even though the lock remains held

#### Scenario: The foreground is available but Pi is still working
- **GIVEN** a locked session has settled successfully with `ctx.isIdle()` true and `Working | 1 long-turn task`
- **WHEN** more than ten seconds pass while the task runs, waits for renewal or is stopping
- **THEN** no idle countdown, private inquiry, review, automatic continuation or callback suspension starts
- **AND** the lock and both continuation counters stay unchanged

#### Scenario: All observed attachments must become idle again
- **GIVEN** nine seconds of qualified idle have elapsed
- **WHEN** an observable sibling or joined child reports a detached ordinary task and later returns to idle without another foreground turn
- **THEN** the original deadline cannot open an inquiry, even if the task ended before that deadline
- **AND** with no further activity there is no inquiry after 9,999 ms of new aggregate idle and exactly one becomes eligible at 10,000 ms

#### Scenario: Pi wakes to process the final result
- **WHEN** the last task finishes and Pi starts a native completion turn before the inquiry deadline
- **THEN** the watchdog does not send a competing continuation or treat the notification as new human authorization
- **AND** only after the native turn settles and all guards qualify can a fresh ten-second interval run to completion

#### Scenario: Older Pi has no activity interface
- **WHEN** legacy idle, queue, ownership and peer checks qualify for ten seconds on an otherwise eligible host without the new interface
- **THEN** the usual single inquiry opens without requiring a task query or a Pi fork dependency

#### Scenario: Creating the child or result file SHALL NOT authorize a result: the...
- **WHEN** this requirement applies
- **THEN** Creating the child or result file SHALL NOT authorize a result: the exact current child, inquiry, response attempt, source branch/session, cycle, and ownership SHALL qualify before a file result can act.
#### Scenario: The private child's own activity SHALL not invalidate its inquiry o...
- **WHEN** this requirement applies
- **THEN** The private child's own activity SHALL not invalidate its inquiry or qualify a second inquiry; genuine external activity SHALL retain the existing invalidation boundary.
#### Scenario: Context inheritance SHALL not be described as certification of arbi...
- **WHEN** this requirement applies
- **THEN** Context inheritance SHALL not be described as certification of arbitrary later provider transformations.
#### Scenario: An enabled unlock review SHALL be allowed to request at most one se...
- **WHEN** this requirement applies
- **THEN** Each of the first two definite rejections in the genuine user-message cycle SHALL request one reconsideration of the current `unlock` candidate, including `WAIT_CALLBACK`. The third SHALL NOT open another inquiry.
#### Scenario: That inquiry SHALL run in the same private child, retain live quali...
- **WHEN** this requirement applies
- **THEN** That inquiry SHALL run in the same private child, retain live qualification and exact-attempt requirements, and SHALL NOT start a new lock cycle, replenish the plugin budget, or introduce a timed-wait scheduler.
#### Scenario: The initial inquiry and its optional reconsideration SHALL form one...
- **WHEN** this requirement applies
- **THEN** The initial inquiry and its optional reconsiderations SHALL form one bounded logical decision.
#### Scenario: Callback suspension SHALL begin only when the final current callbac...
- **WHEN** this requirement applies
- **THEN** Callback suspension SHALL begin only when the final current callback result is accepted, not when an initial candidate is awaiting review.
#### Scenario: On a host with the session activity interface, each observed attach...
- **WHEN** this requirement applies
- **THEN** On a host with the session activity interface, each observed attachment SHALL require `state=idle` and zero active managed tasks in addition to its existing Pi idle checks.
#### Scenario: Background compaction alone SHALL NOT add a new blocker
- **WHEN** this requirement applies
- **THEN** Background compaction alone SHALL NOT add a new blocker.
#### Scenario: Any external busy transition SHALL invalidate the current idle inte...
- **WHEN** this requirement applies
- **THEN** Any external busy transition SHALL invalidate the current idle interval, including activity that begins and ends between agent turns.
#### Scenario: Returning to aggregate idle SHALL start a full new 10-second interv...
- **WHEN** this requirement applies
- **THEN** Returning to aggregate idle SHALL start a full new 10-second interval for an otherwise eligible inquiry.
#### Scenario: Existing pending-message checks SHALL still apply
- **WHEN** this requirement applies
- **THEN** Existing pending-message checks SHALL still apply.
#### Scenario: Hosts without the interface SHALL retain the existing idle and pend...
- **WHEN** this requirement applies
- **THEN** Hosts without the interface SHALL retain the existing idle and pending-message behavior.
#### Scenario: The watchdog SHALL NOT infer activity from rendered text, tools in...
- **WHEN** this requirement applies
- **THEN** The watchdog SHALL NOT infer activity from rendered text, tools in the loadout, past tool calls or elapsed time.

### Requirement: Decision-only two-outcome payload
The private task and correction guidance SHALL describe exactly `continue` and `unlock` as accepted JSON actions, case-insensitive after trimming.
The designated file SHALL contain one complete JSON object.
Both actions SHALL require nonblank string `reason_content` and an effective configured `reason_type`: `continueReasonTypes` for continue, `reasonTypes` for unlock.

#### Scenario: Actionable continuation
- **WHEN** a current private attempt writes `{"action":"continue","reason_type":" verifying ","reason_content":"Run the requested tests."}` to its result file with `VERIFYING` allowed
- **THEN** it accepts continue with normalized type `VERIFYING` and the trimmed next-action reason

#### Scenario: Old wait payload
- **WHEN** a current private attempt writes `{"action":"wait","reason_content":"Wait for CI.","wait_seconds":60}`
- **THEN** it is one invalid response under the existing correction bound
- **AND** no delay, budget charge, waiting event, or waiting hook is created

#### Scenario: Reason limit
- **WHEN** the trimmed reason is longer than 500 but no longer than 1000 Unicode code points
- **THEN** it remains valid
- **AND** a longer or blank reason is rejected rather than truncated, including 1001 non-BMP code points

#### Scenario: Old callback call shape has the new effect
- **WHEN** a current valid `unlock`/`WAIT_CALLBACK` file result is finally accepted
- **THEN** it suspends the current locked cycle without requiring a new action or field
- **AND** an extra `wait_seconds` field cannot schedule a wake-up

#### Scenario: Existing mixed-case values remain valid
- **WHEN** a current attempt writes `{"action":" UNLOCK ","reason_type":" needreview ","reason_content":" Review requested. "}` and `NeedReview` is configured for unlock
- **THEN** validation retains the matched configured identity `NeedReview` and the trimmed content
- **AND** the accepted outcome records `NEEDREVIEW` and `Review requested.`

#### Scenario: Uppercase output is not a new input alias
- **WHEN** the effective unlock reason list is `["ß"]`
- **THEN** the existing matcher accepts input `ß` but rejects input `SS`
- **AND** the uppercase outcome representation `SS` does not create an accepted alias or bypass revalidation

#### Scenario: Validation does not repair invalid decisions
- **WHEN** a file omits `action`, provides numeric `reason_content`, contains a non-object JSON value, or exceeds the trimmed reason bound
- **THEN** no valid replacement is manufactured, stringified, or truncated
- **AND** the attempt remains invalid

#### Scenario: Reason membership is action-specific
- **WHEN** `VERIFYING` is configured only for continue but a current file result selects `unlock` with that type
- **THEN** validation rejects the response
- **AND** membership in another action's configured list does not authorize an unlock

#### Scenario: Accepted types SHALL be normalized to uppercase; accepted reasons S...
- **WHEN** this requirement applies
- **THEN** Accepted types SHALL be normalized to uppercase; accepted reasons SHALL be trimmed and limited to 1000 Unicode code points without coercion or truncation.
#### Scenario: Prompt guidance SHALL retain its 500-code-point target
- **WHEN** this requirement applies
- **THEN** Prompt guidance SHALL retain its 500-code-point target.
#### Scenario: These two actions SHALL have three execution effects: continue, act...
- **WHEN** this requirement applies
- **THEN** These two actions SHALL have three execution effects: continue, actual unlock, or callback suspension for the validated built-in `unlock`/`WAIT_CALLBACK` pair.
#### Scenario: Authorized guidance SHALL state this compatibility exception rather...
- **WHEN** this requirement applies
- **THEN** Authorized guidance SHALL state this compatibility exception rather than falsely promise that the callback pair releases the lock.
#### Scenario: Matching SHALL retain the configured type's validated identity; an...
- **WHEN** this requirement applies
- **THEN** Matching SHALL retain the configured type's validated identity; an unrelated custom label or reason text SHALL NOT acquire callback semantics merely from an uppercase display representation.
#### Scenario: The retired wait action SHALL be invalid regardless of its fields;...
- **WHEN** this requirement applies
- **THEN** The retired `wait` action SHALL be invalid regardless of its fields; `wait_seconds` SHALL NOT create timing behavior under any action.
#### Scenario: XML, prose, function arguments, and JSON outside the designated fil...
- **WHEN** this requirement applies
- **THEN** XML, prose, function arguments, and JSON outside the designated file SHALL NOT be result transports.
#### Scenario: Existing treatment of unrelated extra fields in otherwise valid obj...
- **WHEN** this requirement applies
- **THEN** Existing treatment of unrelated extra fields in otherwise valid objects is unchanged; no new general strict-object policy is introduced.
#### Scenario: Validation SHALL NOT fill missing fields, stringify non-strings, tr...
- **WHEN** this requirement applies
- **THEN** Validation SHALL NOT fill missing fields, stringify non-strings, truncate reasons, or replace a reason not allowed for the selected action.
#### Scenario: Property order SHALL not determine validity
- **WHEN** this requirement applies
- **THEN** Property order SHALL not determine validity.

### Requirement: Decision responses cannot perform ordinary work
An Advocate inquiry SHALL allow only its designated result-file write and SHALL NOT perform ordinary work.
Forbidden, mixed, duplicate-write, or unknown-tool requests SHALL be rejected as a whole before tool effects run.
Missing, untouched, malformed, non-object, invalid-field, or truncated file results SHALL be invalid.
Ordinary response prose SHALL supply no result and SHALL not substitute for a file; it SHALL remain private rather than creating a separate delivery.

#### Scenario: Mixed tools
- **WHEN** an owned response requests both the result-file write and a work-tool call
- **THEN** neither effect executes and no decision commits
- **AND** the response counts as one invalid attempt inside the same child

#### Scenario: Repeated retired action
- **WHEN** all three authorized responses write the retired wait action
- **THEN** the cycle remains locked and becomes decision-failed with no fourth response request
- **AND** no ordinary continuation attempt is consumed

#### Scenario: Missing action is corrected inside the owned flow
- **WHEN** a completed private response writes an object containing no `action`
- **THEN** the watchdog captures the invalid result without allowing a native follow-up model response
- **AND** exactly one invalid attempt is counted, with the safe action diagnostic appended to that same child's correction context

#### Scenario: Valid correction remains executable
- **GIVEN** the previous private response failed the file contract
- **WHEN** the next authorized single-response attempt writes a valid normalized object after the host reset the file to `{}`
- **THEN** it reaches the ordinary staged-result and settlement fences once
- **AND** the prior invalid response creates neither a new fork, an extra native follow-up, nor a continuation-budget charge

#### Scenario: Schema cannot bypass takeover fences
- **WHEN** a structurally valid file result becomes stale because the user takes over before publication
- **THEN** the result cannot unlock, continue, or charge the replacement cycle

#### Scenario: Format correction during semantic reconsideration
- **WHEN** a definite review challenge opens a reconsideration inquiry and that inquiry receives malformed file results
- **THEN** it uses at most its three single-response attempts in the original child and then the existing decision-failed behavior
- **AND** malformed responses do not trigger audit; a valid revised unlock requires audit when enabled

#### Scenario: An admitted result-file write SHALL finish before validation; provi...
- **WHEN** this requirement applies
- **THEN** An admitted result-file write SHALL finish before validation; provider-required thinking SHALL not be exported as a result or ordinary delivery.
#### Scenario: A completed invalid response SHALL be captured once under the curre...
- **WHEN** this requirement applies
- **THEN** A completed invalid response SHALL be captured once under the current private attempt and prevented from entering an uncontrolled native tool-error follow-up.
#### Scenario: Its safe validator diagnostic SHALL be appended to the same child f...
- **WHEN** this requirement applies
- **THEN** Its safe validator diagnostic SHALL be appended to the same child for correction without returning an intermediate result to the main model.
#### Scenario: Each attempt SHALL admit only one completed model response plus its...
- **WHEN** this requirement applies
- **THEN** Each attempt SHALL admit only one completed model response plus its permitted write and SHALL NOT request a post-tool acknowledgement response.
#### Scenario: The maximum of three response attempts per inquiry, current-attempt...
- **WHEN** this requirement applies
- **THEN** The maximum of three response attempts per inquiry, current-attempt reauthorization for corrections, decision-failed recovery, and no-fourth-attempt rule SHALL remain unchanged.
#### Scenario: A semantic challenge SHALL NOT be classified as a malformed response
- **WHEN** this requirement applies
- **THEN** A semantic challenge SHALL NOT be classified as a malformed response.
#### Scenario: The single optional semantic reconsideration SHALL have its own thr...
- **WHEN** the Advocate answers two successive rejections
- **THEN** each submission has its own three-response allowance in that same child, at most nine Advocate result responses overall, excluding transport retries
#### Scenario: Format correction SHALL NOT reset the one-reconsideration limit or...
- **WHEN** this requirement applies
- **THEN** Format correction SHALL NOT reset the cycle-wide rejection count or authorize ordinary work.
#### Scenario: Cancellation, stale attempts, setup/host-file failures, and provide...
- **WHEN** this requirement applies
- **THEN** Cancellation, stale attempts, setup/host-file failures, and provider failures SHALL remain distinct from consumed invalid model responses.

### Requirement: Delivery and authorization determine the outcome
Decision guidance SHALL first establish the current user-authorized scope, including later restrictions, cancellations, and mode changes, then reconcile every outstanding request with the latest ordinary answers and relevant earlier deliveries and results.
It SHALL ask for a concise assessment of the explicit requested deliverable components in `reason_content` before selecting the verdict.

#### Scenario: Answer already delivered
- **WHEN** the latest ordinary answer satisfies the requested analysis and no other authorized work remains
- **THEN** the decision unlocks rather than redoing analysis or inventing implementation work

#### Scenario: Same permission already granted
- **GIVEN** an actual user instruction or successful human questionnaire answer explicitly permits the exact remaining action in unchanged scope
- **AND** no distinct applicable confirmation requirement remains unsatisfied
- **WHEN** the assistant asks for that same permission again before a watchdog inquiry
- **THEN** decision guidance treats that new assistant question as a claim to check, not evidence that permission is absent
- **AND** directs continuation of the available authorized action rather than another user-wait request

#### Scenario: Stale reason contradicts delivered proposal
- **GIVEN** the latest ordinary reply already contains the requested proposal path, planning status, verification result, and explanation of the next workflow
- **WHEN** an earlier watchdog reason claims that this delivery is still missing
- **THEN** the current delivery evidence takes precedence and the decision selects completion if no other authorized work remains
- **AND** the suggested future apply command is neither an unfulfilled planning deliverable nor implementation authorization

#### Scenario: A genuine confirmation or user action is still missing
- **WHEN** the next action crosses an unapproved scope or risk boundary, a distinct required confirmation remains unsatisfied, or credentials or device authentication are still needed
- **THEN** existing permission for other work does not authorize that action or satisfy the missing user action
- **AND** if no authorized next action remains, including an eligible questionnaire, guidance selects the appropriate user-wait outcome and names the specific outstanding requirement

#### Scenario: A statement asks for an approval that has not been requested through the tool
- **GIVEN** publishing requires approval that the user has not granted, asking for it is permitted, and `ask_user_question` is available in the main session
- **WHEN** the main agent ends its reply with “I need your approval before publishing; I will stop here” without calling the questionnaire
- **THEN** guidance selects continuation to ask through `ask_user_question` whether to publish
- **AND** publishing remains blocked unless the user gives approval in the form required for that action

#### Scenario: Later scope restriction overrides earlier permission
- **GIVEN** implementation was previously authorized
- **WHEN** the user subsequently restricts work to read-only exploration
- **THEN** guidance does not use the earlier implementation permission to resume mutations
- **AND** once the requested exploration has been delivered, it does not invent a new confirmation or implementation task

#### Scenario: Callback rather than elapsed time
- **WHEN** a running external task is expected to call back and no independent authorized work is available
- **THEN** the decision selects callback suspension through `unlock`/`WAIT_CALLBACK` if that category is configured
- **AND** the lock is retained and no watchdog wait timer is scheduled

#### Scenario: No callback exists
- **WHEN** an unfinished external task has no wake-up callback
- **THEN** guidance does not claim that it will wake the session
- **AND** continue requires an available authorized monitoring or task-owned waiting action; otherwise the actual blocker is reported through an appropriate actual-unlock category

#### Scenario: Latest delivery does not close an earlier request
- **GIVEN** the user requested retry tests and a documentation summary, and only the summary was delivered
- **WHEN** the watchdog assesses the session
- **THEN** guidance identifies the still-authorized missing tests as the next action rather than declaring all work complete or repeating the summary

#### Scenario: Earlier delivery is not missing merely because the latest answer omits it
- **GIVEN** a changelog update was delivered earlier and the later requested README correction is also delivered
- **WHEN** the latest reply discusses only the README correction
- **THEN** guidance reconciles the earlier changelog evidence and selects completion rather than reopening it

#### Scenario: A requested command is missing from a planning report
- **GIVEN** the user requested a report containing the change path, artifacts, strict-validation result, and next workflow command, without authorizing implementation
- **WHEN** the ordinary deliveries supply the first three components but not the requested command
- **THEN** guidance identifies supplying that command as the missing deliverable
- **AND** it does not mistake the validation command for the missing next-workflow instruction or authorize execution of the latter

#### Scenario: Deferred optional reviewer is not current work
- **WHEN** the requested current report is delivered and a third-party reviewer was explicitly deferred as an optional future feature
- **THEN** guidance does not reopen that feature as a required remaining action

#### Scenario: The assessment SHALL distinguish delivered content from intent, ass...
- **WHEN** this requirement applies
- **THEN** The assessment SHALL distinguish delivered content from intent, assertions of completion, and merely related material.
#### Scenario: Delivered, cancelled, and superseded work SHALL be excluded
- **WHEN** this requirement applies
- **THEN** Delivered, cancelled, and superseded work SHALL be excluded.
#### Scenario: Earlier plans, control reasons, assistant questions, and stop marke...
- **WHEN** this requirement applies
- **THEN** Earlier plans, control reasons, assistant questions, and stop markers SHALL NOT establish either remaining work or missing permission.
#### Scenario: Before selecting a user-wait outcome, guidance SHALL require identi...
- **WHEN** this requirement applies
- **THEN** Before selecting a user-wait outcome, guidance SHALL require identification of the exact outstanding user decision or action and comparison with actual user instructions and successful human questionnaire answers.
#### Scenario: Explicit permission already granted for unchanged scope SHALL remai...
- **WHEN** this requirement applies
- **THEN** Explicit permission already granted for unchanged scope SHALL remain effective unless revoked or superseded; generic encouragement, arbitrary tool success, or quoted approval text SHALL NOT create new permission.
#### Scenario: A distinct applicable confirmation requirement, new scope or risk,...
- **WHEN** this requirement applies
- **THEN** A distinct applicable confirmation requirement, new scope or risk, missing credentials, and unfinished device authentication SHALL remain real boundaries rather than being bypassed by an anti-reconfirmation rule.
#### Scenario: Continue SHALL require an immediately executable, already authorize...
- **WHEN** this requirement applies
- **THEN** Continue SHALL require an immediately executable, already authorized next action for a specific missing deliverable and name that action in its reason.
#### Scenario: Completed work SHALL actually unlock with the effective completion...
- **WHEN** this requirement applies
- **THEN** Completed work SHALL actually unlock with the effective completion reason rather than reopen delivery or offer-to-implement steps as mandatory unfinished work.
#### Scenario: A requested explanation of a future workflow SHALL be distinguished...
- **WHEN** this requirement applies
- **THEN** A requested explanation of a future workflow SHALL be distinguished from authorization to execute it: omitting that requested explanation can leave a deliverable unfinished, while delivering it does not create permission or an obligation to implement.
#### Scenario: When user action is still required and no authorized next action is...
- **WHEN** this requirement applies
- **THEN** When user action is still required and no authorized next action is available, guidance SHALL select the effective user-wait reason.
#### Scenario: Genuine expected external wake-ups with no independent authorized a...
- **WHEN** this requirement applies
- **THEN** Genuine expected external wake-ups with no independent authorized action SHALL use the configured built-in callback pair to suspend while retaining the lock; other blockers SHALL use an effective blocker reason.
#### Scenario: An automated watchdog message SHALL neither supply new user authori...
- **WHEN** this requirement applies
- **THEN** An automated watchdog message SHALL neither supply new user authorization nor invalidate existing user authorization.
#### Scenario: Other configured reason labels SHALL NOT acquire invented meanings
- **WHEN** this requirement applies
- **THEN** Other configured reason labels SHALL NOT acquire invented meanings.
#### Scenario: These are decision-guidance requirements, not permission for an imp...
- **WHEN** this requirement applies
- **THEN** These are decision-guidance requirements, not permission for an implicitly enabled external reviewer or a claim that payload validation can certify the model's judgment or completeness of requirement discovery.
#### Scenario: When the main agent stopped after communicating a specific, still-n...
- **WHEN** this requirement applies
- **THEN** When the main agent stopped after communicating a specific, still-needed clarification or approval only in ordinary text, and `ask_user_question` is available in the main session and permitted for that request, issuing that questionnaire SHALL count as an immediately executable next action.
#### Scenario: Guidance SHALL direct the main agent to ask that same question usin...
- **WHEN** this requirement applies
- **THEN** Guidance SHALL direct the main agent to ask that same question using the tool instead of stopping solely because it needs the answer.
#### Scenario: This applies to statements and requests as well as interrogative se...
- **WHEN** this requirement applies
- **THEN** This applies to statements and requests as well as interrogative sentences.
#### Scenario: An ask-only continuation SHALL NOT authorize the action that depend...
- **WHEN** this requirement applies
- **THEN** An ask-only continuation SHALL NOT authorize the action that depends on the answer.
#### Scenario: Asking SHALL NOT take precedence over an explicit stop or no-ask in...
- **WHEN** this requirement applies
- **THEN** Asking SHALL NOT take precedence over an explicit stop or no-ask instruction, replace a required external user action or confirmation method, or repeat an interaction that is pending, answered, declined, or cancelled for unchanged scope.

### Requirement: Recheck a reported prerequisite before repeating a continuation
When an ordinary watchdog continuation is followed by a main-assistant report that a specific prerequisite prevents the directed action, the next initial private decision SHALL assess that prerequisite against the user's instructions, applicable workflow restrictions, and observed results before directing that action again.
A repeated ordinary continue for that action SHALL identify in `reason_content` the evidence that satisfies the prerequisite or shows why it does not apply.

#### Scenario: An explicit workflow switch is still required
- **WHEN** the current workflow requires a separate user invocation before implementation, a continuation directs implementation, and the main assistant reports that it is waiting for that invocation
- **AND** the user previously asked to develop the feature but has not supplied the required invocation, and no independent authorized work remains
- **THEN** the next initial decision proposes waiting for the user and names the missing invocation; it neither directs implementation again nor substitutes a questionnaire for the invocation

#### Scenario: Earlier permission resolves the reported prerequisite
- **WHEN** the user explicitly authorized switching to implementation after planning, that workflow permits the switch, planning is complete, and the main assistant responds to a continuation by asking the user to authorize the same switch again
- **THEN** the next initial decision SHALL direct implementation without another confirmation and identify the user's authorization and why no separate invocation is required

#### Scenario: The missing decision can be obtained in Pi
- **WHEN** the main assistant responds to a continuation by identifying a specific unanswered approval, no independent work remains, and asking through the main questionnaire is eligible under the existing ask-only rules
- **THEN** the next initial decision directs only that question, not the action awaiting approval

#### Scenario: A text-only turn has no reported prerequisite
- **WHEN** a continuation produces a partial written deliverable without tool calls and the remaining writing is authorized and executable
- **THEN** the next decision can continue the writing without inventing a blocker, requiring new user evidence, or adding stop review

#### Scenario: This evidence need not be new
- **WHEN** this requirement applies
- **THEN** This evidence need not be new.
#### Scenario: An unfinished task, an earlier automated recommendation, or the abs...
- **WHEN** this requirement applies
- **THEN** An unfinished task, an earlier automated recommendation, or the absence of a user objection SHALL NOT by itself establish that the action is executable.
#### Scenario: If the prerequisite remains unresolved, the decision SHALL NOT dire...
- **WHEN** this requirement applies
- **THEN** If the prerequisite remains unresolved, the decision SHALL NOT direct the blocked action, even under a different description.
#### Scenario: It SHALL retain independently executable authorized work if any; ot...
- **WHEN** this requirement applies
- **THEN** It SHALL retain independently executable authorized work if any; otherwise it SHALL use the existing disposition for the outstanding prerequisite.
#### Scenario: A questionnaire SHALL NOT substitute for a required workflow invoca...
- **WHEN** this requirement applies
- **THEN** A questionnaire SHALL NOT substitute for a required workflow invocation.
#### Scenario: An assistant's assertion alone SHALL NOT revoke the user's existing...
- **WHEN** this requirement applies
- **THEN** An assistant's assertion alone SHALL NOT revoke the user's existing authorization.
#### Scenario: Silence or lack of tool use alone SHALL establish neither a new pre...
- **WHEN** this requirement applies
- **THEN** Silence or lack of tool use alone SHALL establish neither a new prerequisite nor resolution of a reported one.

### Requirement: Continuation and callback suspension share the plugin budget
Within one genuine user-message cycle, the watchdog SHALL maintain two cumulative continuation ledgers: a primary non-fallback allowance and a hard total automatic continuation ceiling. The effective `maxContinue` SHALL be the primary allowance, whose default is ten. The hard total ceiling SHALL be exactly three times the effective primary allowance. The ceiling is derived from that allowance and SHALL NOT be a separately configured value.

#### Scenario: Two continuations exhaust two attempts
- **GIVEN** a lock cycle permits two primary units
- **WHEN** two current non-recovery continuations are accepted and durably published, and their work later settles
- **THEN** no third inquiry or ordinary continuation starts for the exhausted cycle
- **AND** exhaustion eligibility uses existing idle and ownership conditions, not a wait deadline

#### Scenario: Recovery does not consume the primary allowance
- **GIVEN** a fresh lock cycle with `maxContinue` two and no units consumed
- **WHEN** two `WATCHDOG_RECOVERY` continuations are accepted and durably published
- **THEN** two hard total units are consumed and zero primary units are consumed
- **AND** a later non-fallback continuation remains eligible while both ledgers and other current fences permit it

#### Scenario: Hard total exhaustion wins before primary exhaustion
- **GIVEN** a fresh lock cycle with `maxContinue` two and a hard total ceiling of six
- **WHEN** three recovery continuations, one non-recovery continuation, and two further recovery continuations are accepted and durably published in that order with a real non-fallback continuation between the recovery streaks
- **THEN** six hard total units and one primary unit are consumed
- **AND** no new automatic inquiry or ordinary continuation starts even though one primary unit remains

#### Scenario: Failed publication
- **WHEN** an accepted continuation cannot be durably published
- **THEN** it creates neither a started work turn nor a continuation hook
- **AND** accounting follows the existing guarded rollback policy for exactly the charged ledger units

#### Scenario: Mixed effects share one allowance
- **GIVEN** `maxContinue` is three
- **WHEN** a published non-recovery continuation, a committed callback suspension, and another published non-recovery continuation occur in one cycle with callback work between the latter two decisions
- **THEN** three primary units and three hard total units are consumed
- **AND** the last work settlement permits exhaustion, not another inquiry

#### Scenario: Callback status write fails after acceptance
- **WHEN** a current callback suspension has committed but its human-only status cannot be confirmed
- **THEN** the session stays locked and suspended with its one primary unit and one hard total unit still consumed
- **AND** publication retries cannot charge another unit, create a model turn, or turn the accepted suspension into a free additional allowance

#### Scenario: An accepted, durably published non-recovery continuation SHALL cons...
- **WHEN** this requirement applies
- **THEN** An accepted, durably published non-recovery continuation SHALL consume exactly one unit from both ledgers.
#### Scenario: An accepted callback-suspension transition SHALL consume exactly on...
- **WHEN** this requirement applies
- **THEN** An accepted callback-suspension transition SHALL consume exactly one unit from both ledgers.
#### Scenario: A callback suspension SHALL spend its units once at the guarded tra...
- **WHEN** this requirement applies
- **THEN** A callback suspension SHALL spend its units once at the guarded transition that retains the lock and stops automatic inquiries.
#### Scenario: Its later status/hook publication or a repeated observation SHALL N...
- **WHEN** this requirement applies
- **THEN** Its later status/hook publication or a repeated observation SHALL NOT spend another unit or refund the accepted suspension.
#### Scenario: An accepted, durably published WATCHDOG_RECOVERY continuation SHALL...
- **WHEN** this requirement applies
- **THEN** An accepted, durably published `WATCHDOG_RECOVERY` continuation SHALL consume exactly one unit from the hard total ledger and SHALL NOT consume the primary allowance.
#### Scenario: Actual unlock, invalid responses, inquiry dispatch, corrections, op...
- **WHEN** this requirement applies
- **THEN** Actual unlock, invalid responses, inquiry dispatch, corrections, optional review/reconsideration, stale results, and transport deferrals SHALL consume neither ledger.
#### Scenario: Failed continuation publication SHALL retain the existing guarded r...
- **WHEN** this requirement applies
- **THEN** Failed continuation publication SHALL retain the existing guarded rollback policy and SHALL refund exactly the ledger units charged for that outcome type.
#### Scenario: A staged or invalidated callback candidate that never commits SHALL...
- **WHEN** this requirement applies
- **THEN** A staged or invalidated callback candidate that never commits SHALL consume neither ledger.
#### Scenario: Native callback work SHALL neither consume another unit merely by s...
- **WHEN** this requirement applies
- **THEN** Native callback work SHALL neither consume another unit merely by starting nor reset either ledger, including when a known built-in callback wake text is transported as a user-role message.
#### Scenario: Genuine new user work SHALL retain the existing fresh-cycle behavio...
- **WHEN** this requirement applies
- **THEN** Genuine new user work SHALL retain the existing fresh-cycle behavior and SHALL reset both ledgers.
#### Scenario: When either ledger reaches its limit, no new automatic inquiry or o...
- **WHEN** this requirement applies
- **THEN** When either ledger reaches its limit, no new automatic inquiry or ordinary continuation SHALL start.
#### Scenario: The last accepted continue SHALL still run its ordinary work; the l...
- **WHEN** this requirement applies
- **THEN** The last accepted continue SHALL still run its ordinary work; the last accepted callback suspension SHALL still wait and retain its `WAIT_CALLBACK` outcome.
#### Scenario: Exhaustion SHALL become eligible after that actual resumed work suc...
- **WHEN** this requirement applies
- **THEN** Exhaustion SHALL become eligible after that actual resumed work successfully settles, under current aggregate-idle and ownership guards, and at most once for the current terminal observation.
#### Scenario: No retired wait deadline or fabricated callback SHALL trigger it
- **WHEN** this requirement applies
- **THEN** No retired wait deadline or fabricated callback SHALL trigger it.

### Requirement: No new timed-wait lifecycle
New decisions SHALL NOT create watchdog-owned wait deadlines, requested-duration state, completed-wait timing preambles, legacy wait or elapsed-wait events, or duration-bearing waiting hooks.
A quiet callback-suspension status and a typed `user-ready` signal SHALL be permitted without introducing timed waiting.
While suspended, the fixed aggregate-idle fence SHALL NOT schedule another inquiry; after real ordinary work resumes and settles with budget remaining, the same fixed fence SHALL apply.

#### Scenario: Resume legacy wait history
- **WHEN** a session containing a prior accepted timed wait is reopened
- **THEN** that record remains readable without starting a timer, inquiry, continuation, or wait-completed event

#### Scenario: Callback suspension does not reuse the idle fence as a polling loop
- **WHEN** the session stays suspended for longer than the fixed inquiry fence
- **THEN** no new inquiry, wake-up, or elapsed-wait notification is created

#### Scenario: Unrelated Pi or task-owned retry/wait mechanisms SHALL remain uncha...
- **WHEN** this requirement applies
- **THEN** Unrelated Pi or task-owned retry/wait mechanisms SHALL remain unchanged.
#### Scenario: Legacy wait history SHALL NOT rearm a timer or regain decision auth...
- **WHEN** this requirement applies
- **THEN** Legacy wait history SHALL NOT rearm a timer or regain decision authority.

### Requirement: Accepted outcomes remain current and idempotent
Ownership, cycle, child/inquiry/response identity, source branch/session, and external-activity guards SHALL be rechecked before committing a staged file result.
Manual unlock, takeover, ownership loss, shutdown, and lifecycle replacement SHALL invalidate old effects and revoke access to the current result authority.
The internal child's own execution SHALL not be classified as external-work invalidation.

#### Scenario: User takes over after submission
- **WHEN** a user starts new work after a file decision is staged but before publication finishes
- **THEN** the old result cannot publish an outcome or charge the new cycle

#### Scenario: Subagent activity invalidates a submitted inquiry
- **WHEN** genuine external subagent activity is observed after the private inquiry task was submitted
- **THEN** the inquiry is cancelled as before and its answer cannot publish
- **AND** exactly one status explains the external invalidation, even if further activity follows

#### Scenario: Private activity is not external invalidation
- **WHEN** the decision child starts generating or writes its result
- **THEN** that owned activity does not discard its own answer or open another decision

#### Scenario: When cross-process subagent activity invalidates an owned inquiry w...
- **WHEN** this requirement applies
- **THEN** When cross-process subagent activity invalidates an owned inquiry whose private task was already submitted, one bounded `Other error` status SHALL disclose that the check was invalidated by subagent activity and its answer discarded; activity before submission SHALL remain silent.
#### Scenario: This disclosure SHALL NOT change invalidation, lock, or budget beha...
- **WHEN** this requirement applies
- **THEN** This disclosure SHALL NOT change invalidation, lock, or budget behavior.
#### Scenario: Repeated delivery or settlement SHALL NOT duplicate transitions, st...
- **WHEN** this requirement applies
- **THEN** Repeated delivery or settlement SHALL NOT duplicate transitions, status records, continuation messages, or semantic hooks.
#### Scenario: Existing main-run abort and terminal-error unlock behavior SHALL re...
- **WHEN** this requirement applies
- **THEN** Existing main-run abort and terminal-error unlock behavior SHALL remain independent from model-selected outcomes; private child cancellation SHALL not be mistaken for an ordinary main abort.

### Requirement: Assessment-first guidance preserves the existing result protocol
The fixed private inquiry guidance SHALL request a concise delivery assessment in the existing `reason_content` before `reason_type` and `action`, using only the designated JSON file.
That assessment-first guidance by itself SHALL NOT add result properties, ordinary work permissions, a different decision model, or visible reasoning messages.
The AI-unlock review SHALL be governed by the unlock-review capability and its own setting, not by the assessment wording.

#### Scenario: New guidance with an existing client
- **WHEN** a current private inquiry receives a valid action-first object in its result file
- **THEN** it is accepted under the unchanged value rules rather than rejected for property order
- **AND** the same decision in assessment-first order is also accepted

#### Scenario: Assessment is not a separate conversation turn
- **WHEN** the model follows assessment-first guidance
- **THEN** it writes one file result with a concise reason and verdict, without an extra acknowledgement model call or ordinary assistant checklist
- **AND** valid syntax is not reported as proof that the assessment is semantically correct

#### Scenario: Review remains a separate setting
- **WHEN** assessment-first guidance is used while unlock review is disabled
- **THEN** the guidance does not discover a reviewer, send a review request, or add a reconsideration inquiry

#### Scenario: Both assessment-first and action-first valid objects SHALL remain a...
- **WHEN** this requirement applies
- **THEN** Both assessment-first and action-first valid objects SHALL remain accepted.
#### Scenario: The existing configured reason types, 500-code-point guidance targe...
- **WHEN** this requirement applies
- **THEN** The existing configured reason types, 500-code-point guidance target, 1000-code-point acceptance limit, unrelated-extra-field handling, ownership checks, and per-inquiry correction bounds SHALL remain unchanged.
#### Scenario: Shared maxContinue charging SHALL be governed by the accepted final...
- **WHEN** this requirement applies
- **THEN** Shared `maxContinue` charging SHALL be governed by the accepted final effect, not property order, review count, or assessment wording.
#### Scenario: Property order, citations, and source identifiers SHALL NOT become...
- **WHEN** this requirement applies
- **THEN** Property order, citations, and source identifiers SHALL NOT become new semantic acceptance gates.
#### Scenario: Accepted fields SHALL not undergo a main-model confirmation or rewrite
- **WHEN** this requirement applies
- **THEN** Accepted fields SHALL not undergo a main-model confirmation or rewrite.

### Requirement: Unlock review retains callback candidates
When review is enabled, each current valid callback pause SHALL be reviewed before commit like any other proposed pause or final stop.
Neither a supported verdict, an agent's promise, a past goal nor a background handle establishes wake registration, spends budget or creates permission.
Accept a callback wait only after verifying an exact current registration; otherwise use an eligible authorized continuation or a truthful manual pause if no authorized step remains.

#### Scenario: Review supports callback waiting
- **WHEN** review accepts a current callback candidate and its exact live wake is registered
- **THEN** the committed callback suspension spends one shared unit; it does not unlock or trigger another turn

#### Scenario: Review is unavailable
- **WHEN** required review cannot substantiate a callback and no wake is registered but an authorized verification step remains
- **THEN** do not suspend on the candidate; apply bounded ordinary recovery

#### Scenario: Main model changes its verdict
- **WHEN** the permitted reconsideration replaces the callback claim with `JOB_DONE`
- **THEN** review the new proposal before normal final-stop checks, without a callback charge

#### Scenario: Reconsidered callback remains bounded
- **WHEN** reconsideration proposes callback waiting again
- **THEN** review it again, require the same verified registration and charge only the committed suspension once

#### Scenario: Cancelled review cannot suspend new work
- **WHEN** new main work or user takeover invalidates pending review
- **THEN** the old candidate produces no suspension, continuation, status or budget charge on replacement work

#### Scenario: Use the existing shared budget, current-owner checks and at-most-on...
- **WHEN** this requirement applies
- **THEN** Use the existing shared continuation budget, current-owner checks and remaining cycle-wide rejection allowance.
#### Scenario: A verified live wait or a genuine permission boundary still governs...
- **WHEN** this requirement applies
- **THEN** A verified live wait or a genuine permission boundary still governs if review is unavailable.

### Requirement: Private file correction identifies the actual rejection
A current normally completed invalid file decision SHALL use the common inquiry rejection reason to identify the failed submission rule or safe field when known.
The re-ask SHALL request one complete designated-file write using Continue's existing action/reason schema.
It SHALL NOT echo raw payloads, arbitrary arguments or unintended paths, or alter result-only admission.

#### Scenario: Mixed response and wrong destination are distinguishable
- **WHEN** a current response mixes a work tool with a result write, or requests a lone write to the wrong destination
- **THEN** neither rejected batch runs and a permitted same-child correction identifies the corresponding rule without echoing attempted arguments or paths.

#### Scenario: Exhaustion is not another whole attempt or reconsideration
- **WHEN** one file inquiry exhausts its three invalid answers
- **THEN** no new child or semantic review is started for that exhaustion and the existing terminal behavior applies without publishing a raw provider body.

#### Scenario: The shared transition SHALL preserve the current same-child respons...
- **WHEN** this requirement applies
- **THEN** The shared transition SHALL preserve the current same-child response bound, absence of default whole-child retries, configured native recovery, and separate consumer-authorized reconsideration.
#### Scenario: Continue's existing live status, warning policy, provider-body excl...
- **WHEN** this requirement applies
- **THEN** Continue's existing live status, warning policy, provider-body exclusion, final failure evidence, decision gates and accounting SHALL remain authoritative.

### Requirement: Exactly three operational outcomes
For a current owned decision the watchdog SHALL distinguish continue, pause, and final stop.
Continue means dispatch one ordinary authorized agent turn.
Pause means stop driving for now with a stated reason and an identifiable resume condition or responsible party.
Only a matching live registration SHALL be described as an automatic wake; a pause for user input does not promise one.
Final stop means end this automatic cycle with no scheduled wake; it SHALL NOT imply that all work succeeded.

#### Scenario: Continue goes directly to delivery
- **WHEN** the agent proposes a valid, authorized next action
- **THEN** the host uses the existing fenced continuation message once with zero stop-review lookups or calls

#### Scenario: Two kinds of pause
- **WHEN** the next step requires user approval, or instead depends on an external event with a matching live host registration
- **THEN** the former identifies the user and the needed decision without claiming a callback; the latter can wait for the registered event with the lock retained

#### Scenario: A final stop is not a success certificate
- **WHEN** the cycle ends on explicit cancellation rather than completion
- **THEN** no continuation or wake is scheduled; cancellation is the reason, not job completion

#### Scenario: Real user stop/cancel, abort, terminal host fault, permission and o...
- **WHEN** this requirement applies
- **THEN** Real user stop/cancel, abort, terminal host fault, permission and ownership fences take precedence over any model verdict.
#### Scenario: The three outcomes SHALL NOT require a new public tool or a third p...
- **WHEN** this requirement applies
- **THEN** The three outcomes SHALL NOT require a new public tool or a third private wire action.
#### Scenario: Reconsideration is an internal decision step, not an operational ou...
- **WHEN** this requirement applies
- **THEN** Reconsideration is an internal decision step, not an operational outcome.

### Requirement: Result-only corrections retain the original bound
A Continue decision SHALL use the existing three-invalid-answer limit without adding grace rounds. A consumer-authorized reconsideration SHALL remain separately bounded in the same child.

#### Scenario: The result-only decision never submits valid output
- **WHEN** the child returns three normally settled invalid terminal answers
- **THEN** the decision ends through existing failure policy without a fourth correction or a finalization prompt.

### Requirement: External activity preempts uncommitted watchdog effects
The watchdog SHALL recheck live activity at inquiry admission and before any idle-gated effect commits, including after asynchronous confirmation, review or publication.
Newly observed external managed work SHALL invalidate an outstanding private decision just like ordinary external work.
A stale result SHALL NOT start work, unlock, suspend, spend either allowance, trigger failure recovery or publish an outcome.

#### Scenario: Managed work starts during confirmation or review
- **WHEN** external managed work begins during an idle confirmation, private inquiry or review, before the effect commits
- **THEN** the old confirmation or result cannot act even if the work ends before that result arrives
- **AND** any owned private operation is cancelled without aborting the main session or its managed task

#### Scenario: The private child runs normally
- **WHEN** only the watchdog's own private child starts generating a decision
- **THEN** the decision neither preempts itself nor opens a second inquiry

#### Scenario: Waiting for Pi is not a callback decision
- **WHEN** a managed task changes state while a current cycle is already suspended for a callback
- **THEN** that change alone does not resume the cycle, release the lock or spend another allowance

#### Scenario: An explicit stop remains effective
- **WHEN** the user manually unlocks or Pi reports an authoritative main abort or terminal error while a background task remains active
- **THEN** the corresponding existing unlock path takes effect immediately without starting a watchdog inquiry or cancelling the task

#### Scenario: Activity observations alone SHALL NOT change lock ownership, synthe...
- **WHEN** this requirement applies
- **THEN** Activity observations alone SHALL NOT change lock ownership, synthesize settlement, resume a suspended cycle or control Pi's tasks.
#### Scenario: Manual controls and authoritative main abort and terminal error han...
- **WHEN** this requirement applies
- **THEN** Manual controls and authoritative main abort and terminal error handling SHALL remain independent of this prerequisite.

### Requirement: A matching human answer ends the ask-only restriction

For an ask-only handoff from the initial decision or unlock review, the watchdog SHALL admit at most one ask_user_question before an answer. It MUST reject a batch that mixes that call with others. Only a successful, non-cancelled, finalized result with a substantive human response to that question in this run SHALL end the restriction. An option, typed answer or nonempty multi-selection qualifies. The watchdog SHALL NOT infer an answer from tool success, an audit, a quotation or an old record.

#### Scenario: Initial ask-only decision receives a clarification
- **GIVEN** the initial decision requested a single questionnaire about the report format
- **WHEN** the user types “CSV with a header” in that questionnaire
- **THEN** the main agent can use ordinary tools for the requested report in the same run without another watchdog decision

#### Scenario: A multi-selection contains no free text
- **WHEN** the matching questionnaire returns two user-selected options and no typed text
- **THEN** the selection counts as an answer and ends the restriction

#### Scenario: A mixed batch tries to act before the answer
- **WHEN** the assistant requests a questionnaire and a file edit in one batch while restricted
- **THEN** neither call executes and no later answer can revive the rejected batch

#### Scenario: Another call arrives before a valid answer
- **GIVEN** the single allowed questionnaire has been dispatched
- **WHEN** another question or an ordinary tool is requested without a valid answer
- **THEN** no further call is admitted under that handoff

#### Scenario: The questionnaire does not yield an answer
- **WHEN** the questionnaire is cancelled, fails, is skipped by review, or returns empty, malformed or missing answer data
- **THEN** the watchdog does not release the restriction for that run or treat the outcome as permission
- **AND** the existing settlement and takeover rules still retire the handoff without leaking restrictions to later work

#### Scenario: An unrelated result resembles an answer
- **GIVEN** the current handoff is waiting for a specific question
- **WHEN** an answer from a different call, question, branch, session or retired handoff is observed
- **THEN** that result cannot lift the current restriction or affect a later handoff

### Requirement: Releasing ask-only restores ordinary handling without granting authority

After a valid answer, the watchdog SHALL remove the question-only filter before the next response in that run. It MUST NOT strip later calls, rewrite tool use as a stop, or require settlement, a new prompt, idle or another continuation. Release SHALL NOT change the lock, budget or publication, and SHALL NOT force work. A duplicate observation SHALL have no further effect.

#### Scenario: Answer processing is not another continuation
- **GIVEN** a published ask-only handoff has already spent its continuation unit
- **WHEN** the same successful response is observed twice
- **THEN** the restriction ends once without a lock transition, additional charge, new watchdog message or extra model request from the watchdog
- **AND** a subsequent natural stop or native interruption keeps its ordinary meaning

### Requirement: An answer does not grant authority

Guidance SHALL require the main agent to interpret the answer under the current scope and permission and workflow rules. A refusal is an answer, not a cancellation. Neither the handoff nor the reply SHALL authorize a dependent action. The agent SHALL honor a refusal, narrower scope or stop and SHALL NOT repeat the question.

#### Scenario: The user explicitly refuses publication
- **GIVEN** the user requested a local report and publication needs separate consent
- **WHEN** the user answers “No, keep it local”
- **THEN** the agent can finish the local report in the same run but must not publish or ask again about that decision

#### Scenario: A separate requirement still applies
- **WHEN** the user answers a planning question but implementation still requires a separate workflow invocation
- **THEN** the agent can process the reply normally but cannot substitute it for that invocation

### Requirement: Faithfully represent an explicit stop
The Advocate SHALL first submit the main agent's explicit stopping grounds as an `unlock` proposal, including any disputed action and uncertainty about the blocker's scope. It SHALL NOT invent supporting facts, treat the claim as authority or silently replace the claim with an alternative task. After rejection it SHALL address the specific objection in a revised proposal or supply its own authorized continuation instruction.

#### Scenario: Waiting for GPG after a Shell suggestion
- **WHEN** the main reply still waits for signing and does not explain why Shell 3.1 must wait
- **THEN** the first proposal reports both the wait and that gap instead of repeating the same suggestion
- **AND** a subsequent concession can direct independent lockfile work without authorizing signing

#### Scenario: Unexplained unfinished work
- **WHEN** no stopping basis was given and requested authorized work remains actionable
- **THEN** the Advocate can submit `continue` immediately without review
