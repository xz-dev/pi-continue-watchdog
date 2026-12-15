## MODIFIED Requirements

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
