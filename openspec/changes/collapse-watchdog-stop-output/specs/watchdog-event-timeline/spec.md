## MODIFIED Requirements

### Requirement: Quiet human-only AI unlock status
A newly accepted AI unlock SHALL persist one theme-muted gray, human-only status with the extension name, `unlocked`, normalized reason type, and trimmed reason. It SHALL NOT use a user-message bubble or prominent custom-message box, show the inquiry or tool protocol, print an acknowledgement or timestamp, or repeat the model-facing authorization disclaimer. Actual user-facing answers and questions SHALL remain ordinary assistant output, not this control reason. Manual, shortcut, abort, terminal-error, exhaustion, decision-failure, and continuation presentation SHALL remain unchanged.

For both this status and the quiet callback suspension status, the default collapsed view SHALL render exactly one content line within the available terminal width. It SHALL show the status and reason type followed by as much of the reason as fits, flatten reason line breaks for the preview, and mark width truncation with an ellipsis where space permits. The expanded view SHALL show the full reason, preserving its line breaks and wrapping within the available terminal width. Both views SHALL render terminal controls inertly.

Both statuses SHALL initially follow Pi's global output expansion state, including when new entries appear while it is expanded. In Pi fullscreen mode, a primary click on a status SHALL toggle only that status in either global state, without intercepting drag selection. The next use of Pi's global output expansion action (`Ctrl+O` by default) SHALL synchronize all such statuses with the new global state. In regular terminal mode the global action SHALL still work without taking mouse input from the terminal. Expansion is presentation only and SHALL NOT be persisted or change the stored reason, notification payload, model context, or watchdog control behavior.

#### Scenario: Completed work
- **WHEN** the inquiry accepts `JOB_DONE` with reason `Requested analysis delivered.` and the full status fits while collapsed
- **THEN** one gray content line reads `Continue watchdog unlocked · JOB_DONE · Requested analysis delivered.`
- **AND** no separate `Decision received.`, inquiry, parameter block, timestamp, or disclaimer is shown

#### Scenario: Narrow terminal and unusual reason text
- **WHEN** a reason contains wide characters, newlines, or terminal control characters and is too long to fit on one line
- **THEN** the collapsed status fits on one content line with an ellipsis where space permits
- **AND** expanding it shows the full reason at the current width, keeping controls inert in both views without creating another user-facing answer

#### Scenario: Global expansion controls existing and new statuses
- **WHEN** the user expands output with Pi's global action and another quiet status appears
- **THEN** both the existing statuses and the new status show their full reasons
- **AND** toggling the global action back returns them to one line each

#### Scenario: Fullscreen click toggles one status independently
- **WHEN** the user clicks one of two quiet statuses in Pi fullscreen mode
- **THEN** only the clicked status changes between the preview and its full reason, and clicking it again reverses that change
- **AND** this works even while Pi is globally expanded, and the next global toggle reapplies the new global state to both statuses

#### Scenario: Regular terminal mode keeps the keyboard path
- **WHEN** the user invokes Pi's global output expansion action in regular terminal mode
- **THEN** the quiet statuses follow the new global state without taking mouse input from the terminal

### Requirement: Quiet human-only callback suspension status
A newly accepted callback suspension SHALL persist one theme-muted, human-only status identifying Continue watchdog, waiting for callback, the retained lock, normalized `WAIT_CALLBACK`, and the trimmed reason. It SHALL NOT say `unlocked` or assert task completion. It SHALL use the same collapsed and expanded presentation, terminal safety, and unchanged reason storage and notification behavior as the quiet AI unlock status. It SHALL NOT show a user-message bubble, prominent control box, protocol, acknowledgement-only turn, timestamp, or repeated authorization disclaimer. Actual answers, callback results, and user questions SHALL remain ordinary conversation, not the control reason. Its recorded outcome kind SHALL distinguish new suspension from pre-upgrade callback unlock history.

#### Scenario: User sees an accepted waiting result
- **WHEN** callback suspension is accepted with reason `Waiting for the build result.` while Pi output is collapsed
- **THEN** one quiet content line identifies waiting for callback with the lock retained and previews the reason as width permits
- **AND** expanding it shows the full reason without unlock wording, a raw control call, or an additional acknowledgement

#### Scenario: Unsafe reason text remains inert
- **WHEN** a callback reason contains wide characters, newlines, or terminal controls
- **THEN** its preview fits one line and its full reason wraps safely when expanded, without executing controls or creating another user-facing answer
- **AND** stored and notified reason values retain the accepted content
