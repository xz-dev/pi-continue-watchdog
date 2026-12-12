## MODIFIED Requirements

### Requirement: Watchdog owns decision entry
A locked current main attachment SHALL open one initial private decision inquiry only after eligible ordinary work settles, the fixed 10-second idle fence elapses, and existing local, child, process-domain, ownership, and generation checks qualify. Suspended, exhausted, and decision-failed cycles SHALL open none. The inquiry SHALL execute in a separately identified full-fork child, not as a trigger-turn message in the main session. Creating the child or result file SHALL NOT authorize a result: the exact current child, inquiry, response attempt, source branch/session, cycle, and ownership SHALL qualify before a file result can act. The private child's own activity SHALL not invalidate its inquiry or qualify a second inquiry; genuine external activity SHALL retain the existing invalidation boundary. Context inheritance SHALL not be described as certification of arbitrary later provider transformations. An enabled unlock review SHALL be allowed to request at most one separately owned semantic reconsideration inquiry after a definite challenge to a valid initial `unlock`-action candidate, including `WAIT_CALLBACK`. That inquiry SHALL run in the same private child, retain live qualification and exact-attempt requirements, and SHALL NOT start a new lock cycle, replenish the plugin budget, or introduce a timed-wait scheduler. The initial inquiry and its optional reconsideration SHALL form one bounded logical decision. Callback suspension SHALL begin only when the final current callback result is accepted, not when an initial candidate is awaiting review.

On a host with the session activity interface, each observed attachment SHALL require `state=idle` and zero active managed tasks in addition to its existing Pi idle checks. Background compaction alone SHALL NOT add a new blocker. Any external busy transition SHALL invalidate the current idle interval, including activity that begins and ends between agent turns. Returning to aggregate idle SHALL start a full new 10-second interval for an otherwise eligible inquiry. Existing pending-message checks SHALL still apply. Hosts without the interface SHALL retain the existing idle and pending-message behavior. The watchdog SHALL NOT infer activity from rendered text, tools in the loadout, past tool calls or elapsed time.

#### Scenario: Eligible ordinary settlement
- **WHEN** locked ordinary work settles with budget remaining, no callback suspension, and all qualification checks pass
- **THEN** one private fork inquiry precedes any ordinary continuation
- **AND** repeated settlement observations do not duplicate it or append an inquiry to the main conversation

#### Scenario: Queued or stale inquiry
- **WHEN** an inquiry has not completed its authorized attempt, or its cycle, branch, session, or ownership has changed
- **THEN** its file result cannot commit an outcome

#### Scenario: One challenge-triggered inquiry
- **WHEN** unlock review definitely challenges a current valid initial `unlock`-action candidate
- **THEN** at most one separately owned reconsideration inquiry is eligible in that same child after current live qualification
- **AND** repeated challenge delivery or a reconsidered result does not open another review/reconsideration round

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

## ADDED Requirements

### Requirement: External activity preempts uncommitted watchdog effects
The watchdog SHALL recheck live activity at inquiry admission and before any idle-gated effect commits, including after asynchronous confirmation, review or publication. Newly observed external managed work SHALL invalidate an outstanding private decision just like ordinary external work. A stale result SHALL NOT start work, unlock, suspend, spend either allowance, trigger failure recovery or publish an outcome. Activity observations alone SHALL NOT change lock ownership, synthesize settlement, resume a suspended cycle or control Pi's tasks. Manual controls and authoritative main abort and terminal error handling SHALL remain independent of this prerequisite.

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
