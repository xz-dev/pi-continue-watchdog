## MODIFIED Requirements

### Requirement: Shortcut unlocks identically to the unlock command

The configured shortcut (default Alt+U) SHALL perform the same operation as `/unlock-continue-watchdog` without a reason. Both SHALL release the lock first, cancel only pending watchdog work, and give the existing human unlock confirmation. Neither entry point SHALL interrupt a Pi main run, even when the watchdog initiated it. Supplying a reason to the command SHALL change only the recorded reason, not the cancellation boundary.

#### Scenario: Locked watchdog unlocked by shortcut

- **GIVEN** the watchdog is locked
- **WHEN** the user presses the configured shortcut
- **THEN** the watchdog becomes unlocked and the user sees the same single confirmation as for the reasonless command

#### Scenario: Shortcut cancels an active watchdog-owned run

- **GIVEN** the watchdog is running its own private decision, not main-session work
- **WHEN** the user presses the configured shortcut
- **THEN** the watchdog unlocks and cancels that decision without starting a replacement turn, just as the command would

#### Scenario: Shortcut preserves a continuation during tool preparation

- **GIVEN** Pi is streaming a valid tool call in a watchdog-initiated continuation
- **WHEN** the user presses Alt+U with the default configuration
- **THEN** the watchdog unlocks and Pi remains free to finish the call and respond to its result
- **AND** the shortcut neither cancels the call nor submits another continuation

#### Scenario: Reasoned command preserves the same main work

- **GIVEN** a tool is running in a continuation started by the watchdog
- **WHEN** the user invokes `/unlock-continue-watchdog` with the reason `finish this run only`
- **THEN** the watchdog unlocks and records that reason once
- **AND** the main run and its tool continue without interruption by the watchdog

#### Scenario: Shortcut preserves an ordinary user run

- **GIVEN** a user-started main run is active
- **WHEN** the user presses the configured shortcut
- **THEN** the watchdog becomes unlocked without interrupting that run

#### Scenario: Shortcut with unlocked watchdog

- **GIVEN** the watchdog is already unlocked
- **WHEN** the user presses the configured shortcut again
- **THEN** it stays unlocked and gives the same unconditional confirmation as the reasonless command
- **AND** the repeated unlock does not interrupt any main work
