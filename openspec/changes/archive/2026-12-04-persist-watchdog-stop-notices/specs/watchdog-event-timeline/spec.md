## MODIFIED Requirements

### Requirement: Shared continuation and exhaustion event body
New continuations SHALL retain one canonical model-bound body shared with human history, apart from styling and wrapping. The body SHALL contain the accepted next-action reason. New exhaustion and decision-failure notices SHALL instead use a distinct, durable human-only presentation. Any existing model-facing state evidence required for later reasoning SHALL remain separate and SHALL NOT render a second outcome in human history. Actual AI-unlock and callback-suspension statuses SHALL remain human-only. New timed-wait or elapsed-wait events SHALL NOT be produced; a callback-suspension status SHALL NOT be encoded as a legacy duration-based waiting event. Terminal diagnostics SHALL NOT expose raw malformed decision responses. Previously persisted events SHALL retain their existing replay behavior without migration or duplicate notices.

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

## ADDED Requirements

### Requirement: Exhaustion leaves one durable human notice
When a current cycle first qualifies for confirmed exhaustion under the existing ownership and settlement guards, Continue watchdog SHALL persist one human-only outcome entry on the owning branch. The entry SHALL identify the watchdog, explain that the continuation allowance is exhausted, state the actual remaining lock state, and tell the user how work can resume without implying another automatic continuation. A later idle transition in the same exhausted cycle SHALL NOT append another outcome, including after background callback work. A new current cycle reaching exhaustion SHALL be eligible for its own entry. The entry SHALL be recordable even when no TUI is attached if the host can write session history.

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

### Requirement: Confirmed runtime disablement leaves one durable human notice
If a coordination fault definitively disables the current watchdog in an already running Pi session and the host can record session history, Continue watchdog SHALL persist one human-only outcome entry for that disablement. The entry SHALL name the watchdog, state that it is disabled, report a bounded safe reason, and describe the actual lock state without claiming an unlock that did not occur. Repeated observations of the same disablement SHALL NOT create more entries. Notice publication SHALL NOT delay or reverse fail-closed cleanup and SHALL NOT introduce an external notification. Fatal startup failures that exit Pi are outside this requirement.

#### Scenario: Running watchdog is disabled by a coordination failure
- **WHEN** an authoritative runtime coordination fault disables the owning watchdog while Pi remains open and its history is writable
- **THEN** one `Watchdog disabled` outcome is retained on the owning timeline
- **AND** later cleanup or repeated fault observations do not create a second entry or resume work

#### Scenario: A transient fault does not disable the watchdog
- **WHEN** a coordination observation or write fails but the watchdog has not committed disablement
- **THEN** no disablement entry is produced
