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

## ADDED Requirements

### Requirement: Faithfully represent an explicit stop
The Advocate SHALL first submit the main agent's explicit stopping grounds as an `unlock` proposal, including any disputed action and uncertainty about the blocker's scope. It SHALL NOT invent supporting facts, treat the claim as authority or silently replace the claim with an alternative task. After rejection it SHALL address the specific objection in a revised proposal or supply its own authorized continuation instruction.

#### Scenario: Waiting for GPG after a Shell suggestion
- **WHEN** the main reply still waits for signing and does not explain why Shell 3.1 must wait
- **THEN** the first proposal reports both the wait and that gap instead of repeating the same suggestion
- **AND** a subsequent concession can direct independent lockfile work without authorizing signing

#### Scenario: Unexplained unfinished work
- **WHEN** no stopping basis was given and requested authorized work remains actionable
- **THEN** the Advocate can submit `continue` immediately without review

