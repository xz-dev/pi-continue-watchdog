## Purpose

Lets the user unlock the continue watchdog with a single configurable keystroke, equivalent to `/unlock-continue-watchdog`, without giving up the slash command or reconfiguring Pi keybindings.

## Requirements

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

### Requirement: Configurable key with disable and fallback

The shortcut key SHALL be read from the plugin's existing configuration file as `unlockShortcut`, accepting a Pi key id string or `false` to disable the shortcut entirely. The default key SHALL be documented and SHALL NOT collide with a built-in Pi binding. A value of `false` SHALL skip registration while keeping `/unlock-continue-watchdog` available. An invalid value (wrong type or unrecognized key) SHALL fall back to the default and produce a bounded diagnostic, never crashing extension load.

#### Scenario: Custom key registered

- **GIVEN** the user configured `"unlockShortcut": "alt+u"`
- **WHEN** the extension loads
- **THEN** the unlock shortcut is registered on `alt+u`

#### Scenario: Shortcut disabled

- **GIVEN** the user configured `"unlockShortcut": false`
- **WHEN** the extension loads
- **THEN** no unlock shortcut is registered
- **AND** `/unlock-continue-watchdog` still unlocks

#### Scenario: Invalid value falls back

- **GIVEN** the user configured `"unlockShortcut": 42`
- **WHEN** the extension loads
- **THEN** the default key is registered and a bounded diagnostic is emitted

### Requirement: Locked state advertises the shortcut

While the watchdog is locked, the plugin's state status bar row SHALL name the effective configured unlock shortcut key so the user can discover it, or the `/unlock-continue-watchdog` command when the shortcut is disabled. The row SHALL render the key from effective merged configuration, never a hardcoded default. When the watchdog is unlocked, no unlock hint SHALL be shown.

#### Scenario: Locked with shortcut enabled

- **GIVEN** the watchdog is locked and the unlock shortcut is enabled
- **WHEN** the state status bar row renders
- **THEN** it names the effective unlock key alongside the locked/enabled state

#### Scenario: Locked with shortcut disabled

- **GIVEN** the watchdog is locked and `"unlockShortcut": false` is configured
- **WHEN** the state status bar row renders
- **THEN** it names `/unlock-continue-watchdog` instead of a key

#### Scenario: Unlocked shows no hint

- **GIVEN** the watchdog is not locked
- **WHEN** the state status bar row renders
- **THEN** no unlock key or command hint is shown

### Requirement: Stock Pi only

The shortcut SHALL be implemented with stock upstream Pi public extension APIs (`pi.registerShortcut`) and SHALL rely on Pi's native extension-shortcut conflict diagnostics instead of custom conflict detection or rebinding. No forked or patched Pi is required.

#### Scenario: Conflict surfaces natively

- **GIVEN** another extension or a restricted built-in already claims the configured key
- **WHEN** the extension loads
- **THEN** Pi's native conflict diagnostic decides precedence and the plugin does not override it silently
