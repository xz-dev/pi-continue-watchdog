## MODIFIED Requirements

### Requirement: Extensions can read concurrent session activity
The Pi fork SHALL expose `ctx.getSessionActivity()` as a synchronous read-only snapshot of the bound session, with or without a TUI.
`state` SHALL report the first applicable activity in priority order: `branchSummary`, `compaction` (foreground), `retry`, `working` (active run or any active managed execution), otherwise `idle`.
`runActive` SHALL report whether a foreground agent run is active.
`backgroundCompaction` SHALL independently report concurrent background compaction.

#### Scenario: Foreground stops before the build
- **GIVEN** the foreground run has settled with one active long-turn build and no other activity or queued input
- **WHEN** an extension reads the activity in a headless session or with the Working row hidden
- **THEN** it sees `working`, `runActive=false`, `backgroundCompaction=false`, `ordinaryTasks=0` and `longTurnTasks=1`
- **AND** `ctx.isIdle()` is true and the session accepts new input normally

#### Scenario: Concurrent operations remain distinguishable
- **GIVEN** an active run, two ordinary background tasks and one long-turn task
- **WHEN** the session moves from normal work into retry, then foreground compaction, then resumes work
- **THEN** the primary states are `working`, `retry`, `compaction`, `working` with counts of two and one throughout
- **AND** background compaction alone can change `backgroundCompaction` without hiding any primary activity

#### Scenario: Non-working states do not depend on a previous outcome
- **WHEN** Pi summarizes a branch and then returns to rest without an active run or managed work
- **THEN** the extension observes `branchSummary` followed by `idle` with both counts zero
- **AND** a prior success or error does not turn the snapshot into a terminal outcome notification

#### Scenario: ordinaryTasks and longTurnTasks SHALL be nonnegative counts of acti...
- **WHEN** this requirement applies
- **THEN** `ordinaryTasks` and `longTurnTasks` SHALL be nonnegative counts of active managed executions of each kind, independent of the primary state.
#### Scenario: A read SHALL NOT expose task inputs, outputs, identifiers or mutabl...
- **WHEN** this requirement applies
- **THEN** A read SHALL NOT expose task inputs, outputs, identifiers or mutable session objects, change `ctx.isIdle()` or `ctx.hasPendingMessages()`, enqueue input, consume a lease round or start a turn.

### Requirement: Extensions can observe activity transitions without polling
The Pi fork SHALL expose `ctx.onSessionActivityChange(listener)` on the same context as the getter.
It SHALL return an unsubscribe function and deliver changed snapshots in order, after the corresponding state update, including transitions without a new agent turn.
Distinct busy and idle transitions SHALL NOT be collapsed into one final idle read.
Unchanged snapshots SHALL NOT emit duplicate notifications.
Listener failures SHALL NOT prevent other observers or native task handling.

#### Scenario: Last task ends silently
- **GIVEN** an observer has subscribed while managed work remains active
- **WHEN** the last task ends without triggering a model turn
- **THEN** the observer receives the updated zero counts and idle state without another prompt, redraw or timer poll

#### Scenario: Reload and replacement
- **WHEN** an extension reloads while a task remains active
- **THEN** the new binding can immediately read that task's contribution and the old listener receives no more updates
- **AND** replacing the session prevents a late result in the old session from changing the new snapshot

#### Scenario: A short busy interval interrupts idle
- **GIVEN** two observers are subscribed and one throws on delivery
- **WHEN** a task starts and finishes between two ordinary agent events
- **THEN** the other observer receives both the active and inactive snapshots in order
- **AND** after unsubscribing it receives no further snapshots

#### Scenario: Subscriptions SHALL end on unsubscribe or binding teardown and SHAL...
- **WHEN** this requirement applies
- **THEN** Subscriptions SHALL end on unsubscribe or binding teardown and SHALL NOT follow a replacement session.
