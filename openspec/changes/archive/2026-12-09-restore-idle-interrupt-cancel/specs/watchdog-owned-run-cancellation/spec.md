## REMOVED Requirements

### Requirement: Idle host input does not cancel a private decision

**Reason**: Pi now delivers a focus-correct idle interrupt, so a pending private decision can be cancelled without sniffing Escape.
**Migration**: The added idle-interrupt requirements replace this rule. Overlay dismissal, and a host without `onIdleInterrupt`, still leave the decision running. Manual unlock and settlement abort are unchanged.

## ADDED Requirements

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
