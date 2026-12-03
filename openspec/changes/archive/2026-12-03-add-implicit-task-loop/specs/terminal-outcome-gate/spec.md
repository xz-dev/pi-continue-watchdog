## ADDED Requirements

### Requirement: Lock release does not complete an implicit task
For a tracked implicit task, the terminal outcome gate SHALL distinguish releasing the watchdog lock from completing the task. `JOB_DONE` SHALL take effect as task completion only after the implicit-task acceptance checks pass. `JOB_BLOCKED`, `WAIT_USER`, manual stop, budget exhaustion, and ordinary terminal error after native retries SHALL retain the unresolved task as an incomplete disposition rather than report it done. Explicit cancellation SHALL close the task as cancelled, not completed. Existing immediate human unlock/abort and terminal-error release behavior SHALL remain immediate, without initiating another review or automatic retry solely because work is still open.

#### Scenario: Plausible blocker while work remains
- **WHEN** a current inquiry proposes `JOB_BLOCKED` and the blocker is real but not all authorized deliverables are done
- **THEN** a true blocked unlock may stop automatic work only as an explicit incomplete pause, never as task completion
- **AND** a viable authorized wake is evaluated as waiting instead of a terminal blocker

#### Scenario: Terminal provider fault after native retries
- **WHEN** Pi authoritatively settles a locked turn with a terminal error while a task has incomplete deliverables
- **THEN** the current immediate error-unlock behavior remains unchanged and the task can be recovered as paused on its branch
- **AND** no inquiry or retry starts from that error settlement
