# watchdog-event-timeline Specification

## Purpose
Defines durable watchdog events, a single human-visible indication of each committed halt or continuation, and exact-ownership projection of internal control traffic without rewriting stored history or inferring external progress.

## Requirements

### Requirement: Active-branch and upgrade compatibility
The watchdog SHALL use Pi's normal active-branch and compaction boundaries without scanning sibling history to reconstruct its own timeline.
Reopening retained continuation, UI-only unlock, and callback-suspension records SHALL preserve their published data without rerunning actions or restoring locks, suspensions, budgets, pending signals, or timers.
Legacy wait, elapsed-wait, unlock, and failed-decision records SHALL remain readable without rewriting stored history.

#### Scenario: Resume a new event
- **WHEN** a session containing a continuation and an AI-unlock status is reopened
- **THEN** their retained presentation data is available and neither action runs again
- **AND** the AI-unlock status is absent from subsequent ordinary model requests

#### Scenario: Resume an old session
- **WHEN** history includes an accepted wait or elapsed-wait event from an older version
- **THEN** it remains readable without a restored deadline or newly synthesized timing event

#### Scenario: Compaction or branch navigation removes earlier events
- **WHEN** native compaction summarizes older events or the user selects another branch
- **THEN** the watchdog respects the resulting summary and selected branch boundary
- **AND** it does not restore discarded or sibling events through a private history scan

#### Scenario: Existing summary contains old control text
- **WHEN** a pre-upgrade summary already includes a watchdog reason or protocol text
- **THEN** the watchdog does not rewrite that summary or claim that raw-entry filtering removed its content

#### Scenario: Old callback unlock and new suspension coexist
- **WHEN** retained history contains a legacy `WAIT_CALLBACK` unlock followed by a new callback-suspension status
- **THEN** each keeps its original recorded effect and neither restores execution or publishes another hook on reopen

#### Scenario: A pre-upgrade WAIT_CALLBACK unlock record SHALL remain a historical...
- **WHEN** this requirement applies
- **THEN** A pre-upgrade `WAIT_CALLBACK` unlock record SHALL remain a historical unlock, not be reinterpreted as a new suspension or re-emitted with a new stop kind.
#### Scenario: Existing summaries created before this change SHALL NOT be claimed...
- **WHEN** this requirement applies
- **THEN** Existing summaries created before this change SHALL NOT be claimed to have been retroactively cleaned.
#### Scenario: New projection logic SHALL retain exact-exchange legacy cleanup wit...
- **WHEN** this requirement applies
- **THEN** New projection logic SHALL retain exact-exchange legacy cleanup without deleting unrelated user or extension messages.

### Requirement: Shared continuation and exhaustion event body
New continuations SHALL retain one canonical model-bound body shared with human history, apart from styling and wrapping.
The body SHALL contain the accepted next-action reason.
New exhaustion and decision-failure notices SHALL instead use a distinct, durable human-only presentation.
Any existing model-facing state evidence required for later reasoning SHALL remain separate and SHALL NOT render a second outcome in human history.

#### Scenario: Both readers receive a continuation
- **WHEN** a continuation is published
- **THEN** both readers receive the same attributed next-action body once

#### Scenario: Readers differ for unlock
- **WHEN** an AI unlock is durably published
- **THEN** the user receives its concise status
- **AND** no corresponding unlock body is added to model-bound conversation

#### Scenario: Readers differ for callback suspension
- **WHEN** callback suspension is recorded
- **THEN** the user receives a quiet status that retains the lock
- **AND** no callback-wait reason body is inserted into ordinary or native summary model input
#### Scenario: A terminal entry stays human-only after reopening
- **WHEN** a session is reopened after a newly recorded exhaustion, terminal decision failure, or runtime disablement and later sends ordinary or native summary requests
- **THEN** the original human-only stop entry remains visible at its saved active-branch position without writing a new entry
- **AND** the entry text, including any private diagnostic locator, is absent from ordinary, compaction, and branch-summary model requests
- **AND** displaying the entry does not start work, restore a lock or budget, or replay a notification

#### Scenario: Actual AI-unlock and callback-suspension statuses SHALL remain huma...
- **WHEN** this requirement applies
- **THEN** Actual AI-unlock and callback-suspension statuses SHALL remain human-only.
#### Scenario: New timed-wait or elapsed-wait events SHALL NOT be produced; a call...
- **WHEN** this requirement applies
- **THEN** New timed-wait or elapsed-wait events SHALL NOT be produced; a callback-suspension status SHALL NOT be encoded as a legacy duration-based waiting event.
#### Scenario: Terminal diagnostics SHALL NOT expose raw malformed decision responses
- **WHEN** this requirement applies
- **THEN** Terminal diagnostics SHALL NOT expose raw malformed decision responses.
#### Scenario: Previously persisted events SHALL retain their existing replay beha...
- **WHEN** this requirement applies
- **THEN** Previously persisted events SHALL retain their existing replay behavior without migration or duplicate notices.

### Requirement: Immutable event timestamps
Runtime-authored event timestamps SHALL remain immutable RFC 3339 values with explicit numeric UTC offsets. Shared event bodies SHALL retain their publication timestamp, never a redraw timestamp. AI-unlock and callback-suspension timestamps SHALL be retained as record metadata for timeline/audit use but SHALL NOT be printed in the default quiet status line. Reopening in another time zone SHALL NOT re-stamp an event.

#### Scenario: Event reopened in a different time zone
- **WHEN** a stored continuation, unlock status, or callback-suspension status is reopened under another host time zone
- **THEN** its stored timestamp remains unchanged
- **AND** the quiet status still shows only source/status, reason type, and reason without a printed timestamp

### Requirement: Events stay in normal conversation order
Each retained shared watchdog event SHALL appear once at its original active-branch position, without a reconstructed watchdog-history preamble. Each accepted actual AI unlock or callback suspension SHALL have one visible status at its outcome position, not a tool receipt plus a duplicate status or notification. UI-only records SHALL NOT be inserted into model conversation to achieve ordering.

#### Scenario: Consecutive continuations
- **WHEN** two continuations are followed by an AI unlock
- **THEN** the transcript shows those two events and one unlock status in order
- **AND** subsequent model input contains the two continuation events but no unlock status or extra history block

#### Scenario: Callback between continuations
- **WHEN** a continuation, callback suspension, actual callback work, and another continuation occur in one cycle
- **THEN** their public history retains that order with only one waiting status
- **AND** ordinary model input preserves actual work and continuation guidance but omits the waiting status and its finalized control exchange

### Requirement: Continuation publication respects ownership
A continuation SHALL start work and publish its hook only under the existing current-claim durable-publication contract; failure SHALL preserve guarded budget rollback.
AI-unlock and callback-suspension status and internal-exchange cleanup SHALL be confirmed for their exact current outcome before their stopping notification becomes eligible.
Publication retries and repeated settlement observations SHALL NOT duplicate status, signals, or budget charges.

#### Scenario: Continuation publication fails
- **WHEN** continuation publication cannot be confirmed
- **THEN** no new work turn or continuation hook is created and guarded rollback applies

#### Scenario: Budget is exhausted
- **WHEN** the final permitted continuation is spent and its ordinary work settles under current idle and ownership guards
- **THEN** one exhaustion event is published without starting another inquiry or work turn
- **AND** no retired wait deadline delays terminal eligibility

#### Scenario: Shared event appears during lifecycle observation
- **WHEN** the host reports a shared continuation, exhaustion, or failure event, or a UI-only unlock or suspension entry
- **THEN** it is not treated as a new user request
- **AND** it neither resets budget accounting nor acquires ownership of unrelated work

#### Scenario: Unlock persistence fails
- **WHEN** the current AI unlock has stopped automatic work but its human-only record cannot be confirmed
- **THEN** the watchdog remains unlocked and retries only still-current publication work
- **AND** it sends no model-bound fallback or premature `user-ready` hook

#### Scenario: User takes over during publication
- **WHEN** a new user cycle invalidates a pending old stopping publication
- **THEN** the old publication cannot create a status or stopping signal for that new cycle

#### Scenario: Callback status cannot be confirmed
- **WHEN** a current accepted suspension's human-only status write fails or cannot be confirmed
- **THEN** the watchdog retains its lock, suspension, and one consumed unit without claiming durable history or emitting the hook
- **AND** a later confirmed publication under the same current outcome can emit at most one signal without another charge

#### Scenario: Last waiting unit has no ordinary callback yet
- **WHEN** the last shared budget unit is spent on callback suspension but no ordinary work has resumed
- **THEN** no exhaustion event is published solely because the numeric limit is reached

#### Scenario: A status persistence failure SHALL NOT relock a successful actual u...
- **WHEN** this requirement applies
- **THEN** A status persistence failure SHALL NOT relock a successful actual unlock, release or resume an accepted callback suspension, refund that committed suspension's unit, run work, or substitute a model-bound event as fallback.
#### Scenario: Only still-current publication work SHALL be retried; new ordinary...
- **WHEN** this requirement applies
- **THEN** Only still-current publication work SHALL be retried; new ordinary work or lifecycle replacement SHALL retire old pending callback notifications.
#### Scenario: Exhaustion and decision failure SHALL remain one-shot non-work outc...
- **WHEN** this requirement applies
- **THEN** Exhaustion and decision failure SHALL remain one-shot non-work outcomes with existing idle and ownership guards; a final-budget callback suspension SHALL defer exhaustion until actual resumed work successfully settles.

### Requirement: Quiet human-only AI unlock status
A committed AI unlock SHALL persist one concise, human-only Continue watchdog status with `unlocked`, the normalized reason type and a meaningful, terminal-safe reason.
For a pause that releases the lock it SHALL distinguish `paused` from a final stop.
Ordinary answers and user questions remain agent messages, not status text.

#### Scenario: Completed work
- **WHEN** the watchdog commits a final `JOB_DONE` unlock with reason `Requested analysis delivered.`
- **THEN** the TUI shows one `Continue watchdog unlocked · JOB_DONE · Requested analysis delivered.` status, not an artificial user message

#### Scenario: Narrow terminal and unusual reason text
- **WHEN** the reason has newlines, controls, or exceeds the available width
- **THEN** collapse to one safe line, mark truncation where possible, and show the full safe reason on expansion

#### Scenario: Global expansion controls existing and new statuses
- **WHEN** Pi's global expansion changes or a new status arrives while expanded
- **THEN** old and new statuses follow the global setting without changing stored content

#### Scenario: Fullscreen click toggles one status independently
- **WHEN** a user clicks a status in fullscreen mode
- **THEN** toggle that entry without intercepting selection; the next global expansion resynchronizes it

#### Scenario: Regular terminal mode keeps the keyboard path
- **WHEN** Pi runs outside fullscreen mode
- **THEN** keep global keyboard expansion without stealing terminal mouse input

#### Scenario: AI unlock and callback suspension SHALL retain their existing muted...
- **WHEN** this requirement applies
- **THEN** AI unlock and callback suspension SHALL retain their existing muted rendering, one-line width-aware collapsed preview, expandable full reason with preserved line breaks, terminal control sanitization, Pi global expansion state and fullscreen per-entry click behavior.
#### Scenario: A manual or forced end to automatic work is not exempt from the uni...
- **WHEN** this requirement applies
- **THEN** A manual or forced end to automatic work is not exempt from the universal status requirement below.

### Requirement: Inquiry traffic is not user-facing content
Owned inquiry prompts, corrective prompts, response protocol, `cw` call arguments, and acknowledgement results SHALL stay out of normal transcript presentation, including streaming and resumed rendering.
Successful inquiries SHALL expose only their accepted outcome.
Invalid internal attempts SHALL not dump their raw response; terminal decision failure SHALL retain one safe diagnostic.

#### Scenario: Corrected inquiry
- **WHEN** an owned invalid response is corrected and then accepted
- **THEN** the user sees the accepted outcome without either internal question, submission, or receipt

#### Scenario: Unauthorized ordinary call
- **WHEN** an ordinary run calls `cw` outside an authorized inquiry
- **THEN** its rejection remains visible and ordinary work remains usable

#### Scenario: An unauthorized ordinary cw call SHALL retain a visible rejection s...
- **WHEN** this requirement applies
- **THEN** An unauthorized ordinary `cw` call SHALL retain a visible rejection so hidden internal UI does not conceal ordinary errors or misuse.
#### Scenario: Unrelated tools and assistant content SHALL not be hidden
- **WHEN** this requirement applies
- **THEN** Unrelated tools and assistant content SHALL not be hidden.

### Requirement: Finalized control traffic is excluded from later model input
After an owned decision finishes or is invalidated, subsequent ordinary provider requests and newly generated native compaction and branch-summary requests SHALL exclude its raw inquiry/correction prompts, assistant protocol submissions, tool results, and human-only AI-unlock or callback-suspension status.
Accepted continuation content SHALL remain at its correct position and be available for ordinary work and native summaries.

#### Scenario: Ordinary request after AI unlock
- **WHEN** new user work begins after an accepted AI unlock
- **THEN** its actual provider input contains the user work and ordinary prior conversation but none of that finalized inquiry's protocol or unlock reason

#### Scenario: Native manual or automatic compaction
- **WHEN** native compaction summarizes a region containing completed decision records, including a split-turn prefix
- **THEN** its actual summary request omits those internal records and human-only stopping text
- **AND** it preserves ordinary task results and accepted continuation guidance

#### Scenario: Native branch summary
- **WHEN** the user requests a native summary while leaving a branch with completed decisions
- **THEN** the summary request excludes those internal exchanges and human-only stopping statuses
- **AND** navigation, target identity, and unrelated branch evidence remain unchanged

#### Scenario: Active result remains executable
- **WHEN** a confirmed inquiry returns its admissible result call
- **THEN** required dispatch content remains intact until the function executes
- **AND** later projection removes the finalized exchange without reactivating it

#### Scenario: Callback result remains evidence but stopping reason does not
- **WHEN** real callback work starts after suspension
- **THEN** its provider input can contain the external task's actual result
- **AND** that external result is not hidden along with the watchdog-owned wait status or protocol

#### Scenario: During an active inquiry, the minimum current prompt, correction hi...
- **WHEN** this requirement applies
- **THEN** During an active inquiry, the minimum current prompt, correction history, executable call, and required provider thinking SHALL remain available until dispatch; isolation SHALL NOT disable authorized execution.
#### Scenario: Projection SHALL be scoped by exact ownership metadata, not text ma...
- **WHEN** this requirement applies
- **THEN** Projection SHALL be scoped by exact ownership metadata, not text matching or tool name alone.
#### Scenario: It SHALL preserve unrelated messages, file-operation evidence, nati...
- **WHEN** this requirement applies
- **THEN** It SHALL preserve unrelated messages, file-operation evidence, native summary settings, cancellation, and active-branch boundaries.
#### Scenario: This guarantee covers watchdog-owned raw records in supported nativ...
- **WHEN** this requirement applies
- **THEN** This guarantee covers watchdog-owned raw records in supported native request paths. It SHALL NOT be advertised as erasure of disk history, exports, pre-existing summaries, user quotations, or content independently read and reintroduced by another extension. It SHALL NOT be claimed to resist arbitrary later transformations by other extensions.

### Requirement: Quiet human-only callback suspension status
A newly accepted callback suspension SHALL persist one theme-muted, human-only status identifying Continue watchdog, waiting for callback, the retained lock, normalized `WAIT_CALLBACK`, and the trimmed reason.
It SHALL NOT say `unlocked` or assert task completion.
It SHALL use the same collapsed and expanded presentation, terminal safety, and unchanged reason storage and notification behavior as the quiet AI unlock status.

#### Scenario: User sees an accepted waiting result
- **WHEN** callback suspension is accepted with reason `Waiting for the build result.` while Pi output is collapsed
- **THEN** one quiet content line identifies waiting for callback with the lock retained and previews the reason as width permits
- **AND** expanding it shows the full reason without unlock wording, a raw control call, or an additional acknowledgement

#### Scenario: Unsafe reason text remains inert
- **WHEN** a callback reason contains wide characters, newlines, or terminal controls
- **THEN** its preview fits one line and its full reason wraps safely when expanded, without executing controls or creating another user-facing answer
- **AND** stored and notified reason values retain the accepted content

#### Scenario: It SHALL NOT show a user-message bubble, prominent control box, pro...
- **WHEN** this requirement applies
- **THEN** It SHALL NOT show a user-message bubble, prominent control box, protocol, acknowledgement-only turn, timestamp, or repeated authorization disclaimer.
#### Scenario: Actual answers, callback results, and user questions SHALL remain o...
- **WHEN** this requirement applies
- **THEN** Actual answers, callback results, and user questions SHALL remain ordinary conversation, not the control reason.
#### Scenario: Its recorded outcome kind SHALL distinguish new suspension from pre...
- **WHEN** this requirement applies
- **THEN** Its recorded outcome kind SHALL distinguish new suspension from pre-upgrade callback unlock history.

### Requirement: Every committed halt is visible and every continuation speaks once
Whenever Continue watchdog actually ceases driving the current cycle, regardless of the code path, the attached TUI SHALL display one human-readable outcome with the plugin identity, a specific reason, and the actual resulting lock state.
A final stop that releases ownership SHALL say `unlocked`; a pause SHALL say `paused` (or `waiting for callback`), identify the resume condition or who can resume, and report `locked`/lock retained or `unlocked` truthfully.

#### Scenario: Registered waiting versus unlocked waiting
- **WHEN** waiting for a verified callback while holding the lock, or waiting for the user's credentials after releasing it
- **THEN** the former shows the callback reason and retained lock (never `unlocked`); the latter shows the credential prerequisite, `paused` and `unlocked` without promising automatic resumption

#### Scenario: Bypassing review does not bypass the TUI
- **WHEN** a manual unlock, abort, terminal fault or exhausted recovery actually ends automatic work
- **THEN** identify the reason and true lock state once on the owning timeline, even though there was no accepted reviewer answer

#### Scenario: Continue, fallback and duplicate callbacks
- **WHEN** a recovery or ordinary continuation is published and settlement arrives twice
- **THEN** the user sees exactly the one continuation message delivered to the agent, without an extra status/notification or misleading stop line

#### Scenario: This includes accepted AI outcomes, user wait, manual command or sh...
- **WHEN** this requirement applies
- **THEN** This includes accepted AI outcomes, user wait, manual command or shortcut, cancellation/abort, takeover ending this cycle, terminal host error, no viable wake and exhausted allowance or recovery.
#### Scenario: A user action does not need reviewer approval
- **WHEN** this requirement applies
- **THEN** A user action does not need reviewer approval.
#### Scenario: Safety-related records and semantic hooks retain their own audience...
- **WHEN** this requirement applies
- **THEN** Safety-related records and semantic hooks retain their own audience; do not turn them into duplicate TUI stop lines.
#### Scenario: An existing native notice may serve as the single outcome only if i...
- **WHEN** this requirement applies
- **THEN** An existing native notice may serve as the single outcome only if it communicates all required fields.
#### Scenario: With no TUI, preserve the human-visible history record for later di...
- **WHEN** this requirement applies
- **THEN** With no TUI, preserve the human-visible history record for later display without sending an extra agent turn.
#### Scenario: For every committed normal, reviewer-directed, or fallback continua...
- **WHEN** this requirement applies
- **THEN** For every committed normal, reviewer-directed, or fallback continuation, the ordinary attributed continuation message actually delivered to the agent SHALL be visible in the TUI and SHALL be the sole continuation indication: no additional `continued`/lock line, toast, banner, or copy of its reason.
#### Scenario: Warnings about real failures may remain diagnostically distinct, no...
- **WHEN** this requirement applies
- **THEN** Warnings about real failures may remain diagnostically distinct, not echo a continuation or announce a stop that did not commit.
#### Scenario: An internal reconsideration, stale result, duplicate settlement, or...
- **WHEN** this requirement applies
- **THEN** An internal reconsideration, stale result, duplicate settlement, or mere attempt to dispatch SHALL NOT announce an operational transition that was not committed.

### Requirement: Exhaustion leaves one durable human notice
When a current cycle first qualifies for confirmed exhaustion under the existing ownership and settlement guards, Continue watchdog SHALL persist one human-only outcome entry on the owning branch.
The entry SHALL identify the watchdog, explain that the continuation allowance is exhausted, state the actual remaining lock state, and tell the user how work can resume without implying another automatic continuation.

#### Scenario: Last continuation actually settles
- **WHEN** the final permitted continuation has been accepted but its ordinary work has not yet settled
- **THEN** no exhaustion notice is recorded yet
- **AND** the first qualifying settlement records one exhaustion notice without starting another inquiry or work turn

#### Scenario: A callback settles after exhaustion was recorded
- **WHEN** background callback work starts and settles after the owning cycle recorded its exhaustion notice, without replacing that cycle
- **THEN** the active timeline still contains just the original exhaustion notice for that cycle

#### Scenario: An old publication cannot create a new stop
- **WHEN** the user takes over or the active branch or ownership changes before an exhaustion notice can be confirmed
- **THEN** the old publication cannot add an exhaustion notice to the replacement cycle

#### Scenario: A later idle transition in the same exhausted cycle SHALL NOT appen...
- **WHEN** this requirement applies
- **THEN** A later idle transition in the same exhausted cycle SHALL NOT append another outcome, including after background callback work.
#### Scenario: A new current cycle reaching exhaustion SHALL be eligible for its o...
- **WHEN** this requirement applies
- **THEN** A new current cycle reaching exhaustion SHALL be eligible for its own entry.
#### Scenario: The entry SHALL be recordable even when no TUI is attached if the h...
- **WHEN** this requirement applies
- **THEN** The entry SHALL be recordable even when no TUI is attached if the host can write session history.

### Requirement: Confirmed runtime disablement leaves one durable human notice
If a coordination fault definitively disables the current watchdog in an already running Pi session and the host can record session history, Continue watchdog SHALL persist one human-only outcome entry for that disablement.
The entry SHALL name the watchdog, state that it is disabled, report a bounded safe reason, and describe the actual lock state without claiming an unlock that did not occur.
Repeated observations of the same disablement SHALL NOT create more entries.

#### Scenario: Running watchdog is disabled by a coordination failure
- **WHEN** an authoritative runtime coordination fault disables the owning watchdog while Pi remains open and its history is writable
- **THEN** one `Watchdog disabled` outcome is retained on the owning timeline
- **AND** later cleanup or repeated fault observations do not create a second entry or resume work

#### Scenario: A transient fault does not disable the watchdog
- **WHEN** a coordination observation or write fails but the watchdog has not committed disablement
- **THEN** no disablement entry is produced

#### Scenario: Notice publication SHALL NOT delay or reverse fail-closed cleanup a...
- **WHEN** this requirement applies
- **THEN** Notice publication SHALL NOT delay or reverse fail-closed cleanup and SHALL NOT introduce an external notification.
#### Scenario: Fatal startup failures that exit Pi are outside this requirement
- **WHEN** this requirement applies
- **THEN** Fatal startup failures that exit Pi are outside this requirement.

### Requirement: Unresolved disagreement leaves one durable human notice
On the third distinct valid Auditor rejection in a genuine user-message cycle, the host SHALL unlock and record one persistent human-only notice on the owning branch, regardless of the number of negotiations. It SHALL give the rejection count, the Advocate's last grounds, the Auditor's specific objection and the fact that user intervention is needed. It SHALL exclude private prompts, sensitive data, raw lookup output and private locators. It SHALL NOT claim task completion, accepted pause, technical failure or budget exhaustion.

#### Scenario: Third rejection without agreement
- **WHEN** the Auditor rejects the third valid stop over the scope of a signing restriction
- **THEN** the user sees both sanitized positions and 3/3 after reopening history
- **AND** no automatic continuation, callback, additional review, duplicate unlock notice or model-visible message follows for that cycle

#### Scenario: Third rejection in a different negotiation
- **WHEN** two previous negotiations each ended in a concession and the next Auditor rejects a different stop in the same user-message cycle
- **THEN** one unlocked 3/3 notice shows the latest proposal and objection, not an earlier dispute or a continuation-limit notice

#### Scenario: Duplicate or stale delivery
- **WHEN** a final rejection repeats or arrives after takeover
- **THEN** no duplicate notice or effect on replacement work occurs
