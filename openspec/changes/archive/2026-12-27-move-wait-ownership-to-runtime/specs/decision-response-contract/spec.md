## MODIFIED Requirements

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
- **WHEN** unlock review definitely challenges a current valid initial `BLOCKED` or `DONE` candidate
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
- **WHEN** the Auditor rejects a blocker or delivery claim
- **THEN** each of the first two definite rejections in the genuine user-message cycle requests one reconsideration in the same Advocate session; the third opens no inquiry
#### Scenario: That inquiry SHALL run in the same private child, retain live quali...
- **WHEN** this requirement applies
- **THEN** That inquiry SHALL run in the same private child, retain live qualification and exact-attempt requirements, and SHALL NOT start a new lock cycle, replenish the plugin budget, or introduce a timed-wait scheduler.
#### Scenario: The initial inquiry and its optional reconsideration SHALL form one...
- **WHEN** this requirement applies
- **THEN** The initial inquiry and its optional reconsiderations SHALL form one bounded logical decision.
#### Scenario: Callback suspension SHALL begin only when the final current callbac...
- **WHEN** this requirement applies
- **THEN** Callback suspension SHALL begin only when the host commits a verified registration for the final current dependency blocker, never while the candidate is awaiting review.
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

### Requirement: Delivery and authorization determine the outcome
Decision guidance SHALL first establish the current user-authorized scope, including later restrictions, cancellations, and mode changes, then reconcile every outstanding request with the latest ordinary answers and relevant earlier deliveries and results.
It SHALL ask for a concise assessment of the explicit requested deliverable components in `reason_content` before selecting the verdict. Guidance SHALL ask which requested results were delivered (`DONE`), which authorized action can advance unfinished work now (`CONTINUE`), or which unmet prerequisite prevents progress (`BLOCKED`). It MUST NOT ask the model to predict notification, select a watcher or choose a lock state.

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
- **WHEN** the next authorized step requires a known child result and no independent action is available
- **THEN** the Advocate reports `BLOCKED` with that dependency reference, not a request to suspend or a claim of registration
- **AND** only the host can retain the lock after verifying a live wake, without scheduling a wait timer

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
- **WHEN** no authorized action remains and the prerequisite is absent from the current dependency view
- **THEN** the Advocate describes it as a dependency blocker without a reference; the host cannot promise automatic resumption
- **AND** only an attributable dependency with a verified route and enabled callback policy can lead to a retained lock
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

### Requirement: Assessment-first guidance preserves the existing result protocol
The fixed private inquiry guidance SHALL request a concise delivery assessment in `reason_content` before `action`, using only the designated JSON file. The guidance SHALL give the same three choices for initial, revised and corrected results. No separate assessment turn, visible reasoning, new ordinary work permission or different decision model is required.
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
When review is enabled, each current valid dependency blocker SHALL receive the same pre-commit review as other `BLOCKED` and `DONE` proposals. The Auditor assesses the blocker, not whether the runtime has a live registration.
Neither a supported verdict, an agent's promise, a past goal nor a background handle establishes wake registration, spends budget or creates permission.
Accept a callback wait only after verifying an exact current registration; otherwise use an eligible authorized continuation or a truthful manual pause if no authorized step remains.

#### Scenario: Review supports callback waiting
- **WHEN** review accepts a current dependency blocker and the host verifies its exact live wake
- **THEN** the committed callback suspension spends one shared unit; it does not unlock or trigger another turn

#### Scenario: Review is unavailable
- **WHEN** required review cannot substantiate a callback and no wake is registered but an authorized verification step remains
- **THEN** do not suspend on the candidate; apply bounded ordinary recovery

#### Scenario: Main model changes its verdict
- **WHEN** the permitted reconsideration replaces a dependency blocker with `DONE`
- **THEN** review the new proposal before normal final-stop checks, without a callback charge

#### Scenario: Reconsidered callback remains bounded
- **WHEN** reconsideration cites the same dependency again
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
The re-ask SHALL request one complete designated-file write using the three private actions and their applicable blocker or question fields. It SHALL NOT offer host reason types, a wait instruction or a means to register a callback.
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
- **WHEN** a `BLOCKED` result identifies an external dependency
- **THEN** the host maps it to an existing effect after verification, without a new public tool, model-selected callback or public action
#### Scenario: Reconsideration is an internal decision step, not an operational ou...
- **WHEN** this requirement applies
- **THEN** Reconsideration is an internal decision step, not an operational outcome.

### Requirement: Faithfully represent an explicit stop
The Advocate SHALL first submit the main agent's explicit stopping grounds as `BLOCKED` or `DONE`, including any disputed action and uncertainty about the blocker's scope. It SHALL report any contradiction from attributable current evidence. It SHALL NOT invent supporting facts, treat the claim as authority or silently replace the claim with an alternative task. After rejection it SHALL address the specific objection in a revised proposal or supply its own authorized continuation instruction.

#### Scenario: Waiting for GPG after a Shell suggestion
- **WHEN** the main reply still waits for signing and does not explain why Shell 3.1 must wait
- **THEN** the first proposal reports both the wait and that gap instead of repeating the same suggestion
- **AND** a subsequent concession can direct independent lockfile work without authorizing signing

#### Scenario: Unexplained unfinished work
- **WHEN** no stopping basis was given and requested authorized work remains actionable
- **THEN** the Advocate can submit `CONTINUE` immediately without review

#### Scenario: A launch receipt contradicts current status
- **WHEN** the main reply expects a child callback but current evidence shows startup failure
- **THEN** the Advocate describes the failed prerequisite and the discrepancy, not a live wait
- **AND** a concrete authorized alternative can be raised in review without granting permission to relaunch or publish

## REMOVED Requirements

### Requirement: Decision-only two-outcome payload
**Reason**: The old payload lets the model request the effect of a registered callback without observing a live registration.
**Migration**: Replace new private producers and fixtures with the three task assessments below. Keep old action and reason records readable as history. Preserve the host's internal plan mapping, configured reason validation, shared budgets and hooks.

## ADDED Requirements

### Requirement: Private responses describe task progress only
The designated file SHALL contain one complete JSON object. A current Advocate result MUST contain `action` (`CONTINUE`, `BLOCKED` or `DONE`, case-insensitive after trimming) and a nonblank string `reason_content`. Guidance SHALL target 500 Unicode code points. Validation SHALL trim and accept up to 1000 code points without truncation or coercion. Property order and unrelated extra fields SHALL NOT affect validity. The host SHALL NOT supply missing fields. XML, prose, tool arguments or JSON outside the designated file are not result transports.

`BLOCKED` SHALL require `blocker` equal to `user` or `dependency`. Only a dependency blocker may carry one nonblank string `dependency_ref` from the current view. Absent references represent unrecognized dependencies. A syntactically valid but unresolved reference SHALL be unbound, never interpreted as a path, command, run ID or permission. Only `CONTINUE` may request `ask_only: true` under the existing questionnaire rules. Other combinations of control fields, non-boolean `ask_only`, or explicit legacy `reason_type` SHALL be rejected. Nothing in a private result SHALL schedule a duration, grant permission, or spend a budget before the host commits the outcome.

#### Scenario: Immediate progress
- **WHEN** the current file contains `{"reason_content":"Run the requested tests.","action":" continue "}`
- **THEN** the host recognizes a continuation, not a stop proposal, and applies the normal authorization and delivery gates

#### Scenario: Delivery and user block are different claims
- **WHEN** the model reports `DONE` with delivery evidence or `BLOCKED` with `blocker` equal to `user` and a missing approval
- **THEN** both are reviewable, but only the first claims delivery and neither can request a callback

#### Scenario: Valid dependency reference
- **WHEN** the file contains `{"action":"BLOCKED","blocker":"dependency","dependency_ref":"D1","reason_content":"The full matrix needs the Android changes."}`
- **THEN** only the host can resolve `D1` for this decision; the answer itself does not register anything

#### Scenario: Retired and contradictory controls
- **WHEN** the response uses `wait`, `unlock`, `WAIT_CALLBACK`, a legacy `reason_type`, a missing blocker kind, a reference on a user blocker, or an ask-only request on `DONE`
- **THEN** it consumes one invalid attempt in the same child, never an audit rejection or suspension
- **AND** a `wait_seconds` field on any payload never schedules work

#### Scenario: Invalid fields and large Unicode reasons
- **WHEN** the reason is blank, numeric or 1001 non-BMP characters, or the file is a non-object or omits `action`
- **THEN** validation rejects it rather than repairing it; a valid reason of 501 through 1000 Unicode code points remains acceptable

#### Scenario: Configured reasons stay host-side
- **WHEN** the host maps a valid result to an ordinary or stop plan
- **THEN** it validates the matched configured spelling against the correct output family before display normalization
- **AND** an uppercase display spelling, custom reason text or a label from the other family never selects a callback, bypasses membership or creates an input alias
