# watchdog-owned-run-cancellation Specification

## Purpose

Defines how manual unlock stops watchdog automation without aborting Pi. It cancels the current private decision, review, wait, and any continuation not yet submitted. A continuation already handed to Pi remains main work: unlock does not abort it, cancel its tools, rewrite its messages, or relock when that same run starts, retries, or follows a tool. Uncorrelated user work and an explicit lock still start a fresh cycle. Legacy cancellation records keep their existing read-only treatment.

## Requirements

### Requirement: Manual unlock cancels only the current watchdog-owned run
When the user invokes `/unlock-continue-watchdog` or the configured unlock shortcut, the watchdog SHALL release its lock immediately and stop its own automation. It SHALL cancel pending private decisions, corrections, reviews, reconsideration, waits and unsent continuations for that cycle. It SHALL revoke the private child's result authority before cancelling that exact child through its own control handle. Manual unlock MUST NOT abort the Pi main session or cancel its tools.

#### Scenario: Decision run is cancelled
- **GIVEN** a private watchdog decision is active
- **WHEN** the user invokes manual unlock
- **THEN** the watchdog unlocks and cancels that child without a replacement model turn
- **AND** its file can no longer submit a verdict

#### Scenario: Automated continuation is cancelled
- **GIVEN** the watchdog has chosen to continue but has not submitted the continuation to Pi
- **WHEN** the user unlocks before submission
- **THEN** the watchdog cancels only the unsent continuation and never submits it

#### Scenario: Pi has accepted a continuation but has not announced its start
- **GIVEN** Pi has accepted a continuation from the watchdog
- **WHEN** the user unlocks before Pi announces the start of that work
- **THEN** the watchdog neither recalls nor resubmits it
- **AND** starting that same work does not restore the lock

#### Scenario: Automated continuation is streaming tool arguments
- **GIVEN** Pi shows a tool preview in an automated continuation and the model is still sending arguments
- **WHEN** the user unlocks and the model finishes a valid, permitted call
- **THEN** Pi can execute the call once, display its actual result and continue the model response
- **AND** unlock causes neither a stranded preview nor an early end to the stream

#### Scenario: Unlock during tool execution
- **GIVEN** a tool is running in an automated continuation
- **WHEN** the user unlocks before the tool returns
- **THEN** unlock does not cancel or restart the tool or prevent Pi from handling its success or failure

#### Scenario: Ordinary user run is preserved
- **GIVEN** user work has started while an old private child is still settling
- **WHEN** the user invokes manual unlock
- **THEN** cancellation targets only the private work and leaves the user run intact

#### Scenario: Queued correction is cancelled
- **WHEN** the user unlocks before the private runner starts an authorized correction
- **THEN** that correction is not submitted and cannot cause a late verdict, invalid-response charge or replacement turn

#### Scenario: Late result after cancellation
- **WHEN** a cancelled child's valid file becomes readable after an ordinary user run has started
- **THEN** it cannot unlock, abort, clean up or charge attempts to the later run

#### Scenario: Unlock does not expand handoff permissions
- **GIVEN** a continuation already handed to Pi is main work, whatever its origin
- **WHEN** the user unlocks before or during that run
- **THEN** unlock does not authorize tools beyond that handoff's existing permission

#### Scenario: It MUST NOT abort an ordinary user-started or uncorrelated main run...
- **WHEN** this requirement applies
- **THEN** It MUST NOT abort an ordinary user-started or uncorrelated main run merely to stop the private child.
#### Scenario: Later writes, results, tool completions, review callbacks, or settl...
- **WHEN** this requirement applies
- **THEN** Later writes, results, tool completions, review callbacks, or settlement callbacks from the cancelled operation SHALL NOT restart it or affect a later cycle.

### Requirement: Cancellation removes watchdog-owned abort residue
The system SHALL keep private decision output, internal tool results, corrections and abort notices out of the main transcript and future main requests from the outset. Manual unlock MUST NOT erase, replace or splice main assistant output, tool calls or results, or change the main run's actual stop reason or error. Cleanup SHALL NOT invoke the model or remove unrelated entries. Legacy internal cancellation records SHALL retain their existing read-only treatment.

#### Scenario: Partial decision output leaves no residue
- **GIVEN** a private decision has generated partial output or started writing its result
- **WHEN** manual unlock cancels it
- **THEN** its partial content and assistant abort notice are absent from the main transcript and later main requests
- **AND** no main cleanup model turn is sent

#### Scenario: Partial continuation output leaves no residue
- **GIVEN** a main continuation has produced text and a tool result
- **WHEN** the user unlocks while the model is still responding
- **THEN** unlock leaves no cancellation residue: no abort notice, synthetic stop or empty replacement message
- **AND** Pi retains the text, call, result and subsequent output under its normal history and context rules

#### Scenario: Unrelated entries are preserved
- **GIVEN** other plugin or user entries appear while a private child is pending
- **WHEN** cancellation cleanup completes
- **THEN** those entries remain unchanged

#### Scenario: Cleanup MUST NOT remove unrelated messages or entries and SHALL NOT...
- **WHEN** this requirement applies
- **THEN** Cleanup MUST NOT remove unrelated messages or entries and SHALL NOT invoke the model.
#### Scenario: Legacy internal records SHALL remain eligible only for their existi...
- **WHEN** this requirement applies
- **THEN** Legacy internal records SHALL remain eligible only for their existing read-only projections.

### Requirement: Unlock remains terminal for the cancelled watchdog cycle

Manual unlock SHALL revoke the cycle's retry, reconsideration, result-file, scheduling and publication authority before awaiting private shutdown. Each explicit invocation SHALL retain its normal human confirmation. Neither late callbacks nor the preserved run's tool follow-ups, retries or settlement SHALL rearm that cycle, duplicate the unlock, publish a stale outcome or schedule another inquiry. New user work and explicit locking SHALL retain their existing ability to start a fresh cycle.

#### Scenario: Abort settle does not unlock twice
- **GIVEN** manual unlock has cancelled a private child
- **WHEN** that child reports its abort and a pending review returns late
- **THEN** the watchdog remains unlocked without another notice, decision, continuation or budget charge

#### Scenario: Main work finishes after unlock
- **GIVEN** the user unlocked during the last budgeted continuation and no new work has started
- **WHEN** Pi completes the tool follow-up and stays idle beyond the normal inquiry delay
- **THEN** the watchdog stays unlocked without a new inquiry, continuation, exhaustion notice or completion hook from that cycle

#### Scenario: Repeated unlock does not retarget a later run
- **GIVEN** the user unlocks twice while private cancellation is pending
- **WHEN** a new user request begins and the old operation settles
- **THEN** the new request starts its normal lock cycle unaffected by the old operation
- **AND** each explicit unlock has produced only its normal confirmation

### Requirement: Queued-message behavior remains host-owned

Manual unlock SHALL NOT abort the main session to manage queued work. The watchdog MUST NOT inspect, copy, clear, recall or replay Pi's private steering or follow-up queues. Pi retains control of delivery; unlock SHALL NOT promise resumption of input that Pi itself discards.

#### Scenario: Cancellation does not implement a private queue replay
- **GIVEN** Pi has queued input during an automated continuation
- **WHEN** the user unlocks the watchdog
- **THEN** the watchdog leaves the queue alone and sends no replacement input
- **AND** Pi handles the input under its normal delivery rules

### Requirement: Cancellation has bounded side-effect guarantees
The watchdog SHALL stop further private progress using only its own operation handles and public Pi controls for that private work. It MUST NOT claim to roll back completed side effects or terminate detached work. A cancelled child's admitted file write SHALL be drained or permanently quarantined before cleanup or reuse of the path. Its result authority SHALL already be revoked during that wait.

#### Scenario: Completed side effect is not represented as rolled back
- **GIVEN** a main continuation completed a tool side effect before manual unlock
- **WHEN** the user unlocks
- **THEN** the watchdog leaves the result intact and does not claim to revert the side effect

#### Scenario: A result write settles after cancellation
- **WHEN** a cancelled private child's already-started write completes late
- **THEN** the write cannot supply a decision to a later attempt or cycle
- **AND** cleanup does not race with a new authorized writer using that path

#### Scenario: A cancelled child's admitted file write SHALL be drained or permane...
- **WHEN** this requirement applies
- **THEN** A cancelled child's admitted file write SHALL be drained or permanently quarantined from later attempts before its result path is reused or cleaned; result authority SHALL already be revoked during that wait.

### Requirement: Native watchdog-owned aborts leave no finalized assistant abort notice
When Pi natively aborts an exact owned main continuation, the extension SHALL suppress the assistant-level abort notice in that run's finalized presentation, including the default `Operation aborted` presentation.
A private decision/correction's assistant abort presentation SHALL never be projected into the main transcript.
A native foreground cancellation delivered to the exact private operation SHALL cancel that child rather than an unrelated main run.

#### Scenario: Native abort during an internal decision
- **GIVEN** native foreground cancellation is directed to the current private decision or correction
- **WHEN** that child aborts
- **THEN** its assistant abort notice and partial internal output remain absent from the main presentation
- **AND** the cancellation does not call abort on an unrelated main run

#### Scenario: Native abort during automated continuation
- **GIVEN** the current main run is a correlated watchdog continuation
- **WHEN** the user cancels it with Pi's existing Esc behavior
- **THEN** Pi's assistant abort notice is absent from that run's finalized presentation
- **AND** no new double-Esc gesture or alternative keybinding is required

#### Scenario: A transient host notice before finalization and residual blank foot...
- **WHEN** this requirement applies
- **THEN** A transient host notice before finalization and residual blank footer spacing remain outside the guarantee and SHALL NOT require host modification.
#### Scenario: Recognition MUST depend on the actual aborted outcome and current o...
- **WHEN** this requirement applies
- **THEN** Recognition MUST depend on the actual aborted outcome and current owned identity, not on a particular key sequence or matching error text.
#### Scenario: This requirement SHALL NOT hide ordinary tool-level cancellation re...
- **WHEN** this requirement applies
- **THEN** This requirement SHALL NOT hide ordinary tool-level cancellation results or non-abort errors.

### Requirement: Quiet native abort preserves cancellation and output behavior
Notice suppression SHALL preserve the actual aborted outcome and its existing cause-specific control behavior.
An intentional native human abort of owned watchdog work SHALL retain its normal unlock behavior; cancellation due to user takeover, external work, or lifecycle replacement SHALL follow that cause's existing invalidation behavior rather than impersonating an ordinary main abort.
The watchdog SHALL NOT open another inquiry or continuation because a private abort notice was hidden.

#### Scenario: Continuation output survives without the abort footer
- **GIVEN** an automated main continuation has produced partial assistant text and tool results that the current native-abort path preserves
- **WHEN** Pi aborts that continuation
- **THEN** that text and those tool results remain as they would without notice suppression
- **AND** only the assistant abort notice is absent, the normal unlock notification is retained, and no replacement turn is started

#### Scenario: Hidden decision abort still follows the abort gate
- **GIVEN** a private decision has not produced a valid file result
- **WHEN** an intentional native human abort cancels it
- **THEN** normal human-abort unlock behavior occurs without another response attempt
- **AND** the hidden output is not interpreted as a missing result requiring correction

#### Scenario: A repeated terminal callback does not repeat the outcome
- **GIVEN** an owned abort has already been handled
- **WHEN** that same cancelled operation reports another terminal callback
- **THEN** no additional unlock notification is produced and no later cycle is affected

#### Scenario: Suppression SHALL NOT request an additional abort, introduce a retr...
- **WHEN** this requirement applies
- **THEN** Suppression SHALL NOT request an additional abort, introduce a retry charge, remove additional continuation content or tool results, or alter queued-message handling.
#### Scenario: It MUST NOT reclassify cancelled work as successful; host-visible a...
- **WHEN** this requirement applies
- **THEN** It MUST NOT reclassify cancelled work as successful; host-visible and stored `stopReason` SHALL remain `aborted` where the host records that outcome.
#### Scenario: Suppression SHALL NOT trigger tool dispatch, queued input consumpti...
- **WHEN** this requirement applies
- **THEN** Suppression SHALL NOT trigger tool dispatch, queued input consumption, additional provider calls, or post-run compaction that the original abort would skip.

### Requirement: Quiet abort presentation is limited to the exact owned run
The extension SHALL leave native abort presentation and behavior unchanged for ordinary user-started main runs, continuations that have lost ownership through user takeover, and uncorrelated or stale main runs.
Private-child suppression SHALL not grant ownership over a main run.
Notice suppression for one operation MUST NOT affect another after a new run, ownership change, session replacement, reload, or shutdown.

#### Scenario: Ordinary user run remains unchanged
- **GIVEN** the current main run was started by the user rather than watchdog automation
- **WHEN** the user aborts it
- **THEN** Pi's existing abort notice and the watchdog's existing abort handling remain unchanged

#### Scenario: User takeover revokes suppression eligibility
- **GIVEN** a main continuation was initially watchdog-owned
- **AND** user input has taken over so the current work is no longer solely watchdog-owned
- **WHEN** that main work is aborted
- **THEN** its old continuation identity does not suppress its abort notice or remove its output

#### Scenario: Stale cancellation cannot hide a later abort
- **GIVEN** a private decision or owned continuation was cancelled before a new run or ownership/session transition
- **WHEN** an ordinary main run is later aborted
- **THEN** the earlier cancellation state does not suppress the later notice or trigger an extra unlock

#### Scenario: Error text is not an abort signal
- **WHEN** a successful response mentions cancellation, or an operation ends in an actual error rather than an abort
- **THEN** quiet-abort handling does not change that outcome or its presentation

#### Scenario: Successful outcomes and terminal error presentation SHALL retain th...
- **WHEN** this requirement applies
- **THEN** Successful outcomes and terminal error presentation SHALL retain their existing behavior.

### Requirement: Manual unlock and existing controls remain unchanged

The system SHALL keep the configured shortcut, slash command, Pi's native interrupt binding and double-Esc action distinct from abort presentation. Manual unlock SHALL stop watchdog automation only. It MUST NOT simulate a native interrupt, suppress a later genuine abort outcome or produce a second unlock notice when Pi stops. Existing native interrupt and private idle-interrupt handling SHALL remain in effect.

#### Scenario: Alt+U retains existing manual cleanup
- **GIVEN** a private watchdog decision is active and Alt+U is the configured unlock shortcut
- **WHEN** the user presses Alt+U
- **THEN** the watchdog cleans up its private operation and confirms the unlock once
- **AND** cleanup neither interrupts Pi's main session nor changes its transcript of main work

#### Scenario: Native interrupt after manual unlock
- **GIVEN** Alt+U has unlocked the watchdog while Pi continues a main run
- **WHEN** the user then interrupts the main run through Pi
- **THEN** Pi handles the real abort with its existing presentation rules and the outcome remains aborted
- **AND** the watchdog does not issue another unlock or restart automation

### Requirement: Idle interrupt cancels a pending private decision

When the host exposes `onIdleInterrupt` as a function, the extension SHALL subscribe and, while a private watchdog decision is pending, SHALL cancel that decision, unlock, and record one human unlock reason `user cancel`. It MUST NOT record `USER_ABORT` or abort the main run. The handler SHALL return a handled result only when a decision was cancelled. The extension MUST NOT read keybindings or match raw terminal input for this cancel.

#### Scenario: Pending decision is cancelled by the idle interrupt

- **GIVEN** a private watchdog decision is pending and the host provides `onIdleInterrupt`
- **WHEN** Pi delivers an idle interrupt for the user's `app.interrupt` binding
- **THEN** the private decision is cancelled and the watchdog unlocks
- **AND** the recorded reason is `user cancel`
- **AND** no `USER_ABORT` outcome is recorded
- **AND** the handler result is handled
- **AND** the main run is not aborted

### Requirement: Idle interrupt with nothing pending is not handled

When `onIdleInterrupt` fires and no private watchdog decision is pending, the handler SHALL return no handled result and SHALL leave the watchdog state unchanged.

#### Scenario: Idle interrupt with no pending decision is not handled

- **GIVEN** no private watchdog decision is pending and the host provides `onIdleInterrupt`
- **WHEN** Pi delivers an idle interrupt
- **THEN** the watchdog state is unchanged
- **AND** the handler returns no handled result

### Requirement: Missing idle interrupt hook keeps the current cancel paths

A host with no `onIdleInterrupt` function SHALL leave a pending private decision running and SHALL NOT throw. Manual unlock SHALL still cancel that decision. An owned main run that ends aborted SHALL still unlock at settlement, without a terminal-key listener.

#### Scenario: Host without the hook does not cancel

- **GIVEN** a private watchdog decision is pending and the host has no `onIdleInterrupt` function
- **WHEN** the session is active
- **THEN** the private decision keeps running and the watchdog stays locked
- **AND** no user-cancel or user-abort outcome is recorded
- **AND** manual unlock still cancels that decision

#### Scenario: Aborted owned run still unlocks at settlement

- **GIVEN** an owned continuation is running in the main session
- **WHEN** that run ends because the human aborted it
- **THEN** settlement unlocks through the existing abort path
- **AND** the unlock does not depend on reading the terminal key

### Requirement: Overlay dismissal does not cancel a private decision

Host input that Pi does not deliver through `onIdleInterrupt` MUST NOT cancel a pending private decision. Dismissing an open overlay MUST leave that decision running and MUST leave the key available to the overlay.

#### Scenario: Overlay dismiss does not stop the decision

- **GIVEN** a private watchdog decision is pending and the main session is idle
- **WHEN** the human presses the key that dismisses an open host overlay
- **THEN** the private decision keeps running and the watchdog stays locked
- **AND** no user-cancel or user-abort cancellation is recorded
- **AND** the overlay still receives the key

### Requirement: Idle interrupt subscription ends with the session

The extension SHALL remove the idle-interrupt subscription on session shutdown and on session reload. A removed listener MUST NOT cancel a later decision.

#### Scenario: Listener is removed on shutdown and reload

- **GIVEN** an idle-interrupt subscription is active
- **WHEN** the session shuts down or reloads
- **THEN** the previous subscription is removed
- **AND** a removed listener cannot cancel a later decision
