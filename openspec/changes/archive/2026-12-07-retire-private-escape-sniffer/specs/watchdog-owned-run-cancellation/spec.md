## ADDED Requirements

### Requirement: Idle host input does not cancel a private decision

While the main session has not aborted an agent run, host input MUST NOT cancel a pending private watchdog decision, unlock the watchdog, or record a user-abort cancellation. Dismissing an overlay or pressing the host interrupt key while the main session is idle MUST leave that decision running and MUST leave the input available to the focused host UI. Stopping that pending decision SHALL remain manual unlock, including the configured unlock shortcut. An owned main-session run that ends because it was aborted MUST still unlock through settlement, without a terminal-key listener.

#### Scenario: Overlay dismiss does not stop the decision

- **GIVEN** a private watchdog decision is pending and the main session is idle
- **WHEN** the human presses the key that dismisses an open host overlay
- **THEN** the private decision keeps running and the watchdog stays locked
- **AND** no user-abort cancellation is recorded
- **AND** the overlay still receives the key

#### Scenario: Idle interrupt key is not a decision abort

- **GIVEN** a private watchdog decision is pending and the main session is idle with no overlay open
- **WHEN** the human presses the host interrupt key
- **THEN** the private decision keeps running and the watchdog stays locked
- **AND** no user-abort cancellation is recorded

#### Scenario: Manual unlock still cancels the pending decision

- **GIVEN** a private watchdog decision is pending
- **WHEN** the human invokes manual unlock
- **THEN** the existing manual-unlock cancellation of that decision applies

#### Scenario: Aborted owned run still unlocks at settlement

- **GIVEN** an owned continuation is running in the main session
- **WHEN** that run ends because the human aborted it
- **THEN** settlement unlocks through the existing abort path
- **AND** the unlock does not depend on reading the terminal key
