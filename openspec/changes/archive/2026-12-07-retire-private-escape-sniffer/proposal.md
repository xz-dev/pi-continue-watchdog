## Why

While a private watchdog decision is pending, the main Pi session is idle, so Escape is not an agent abort. The extension still sniffs raw terminal Escape and consumes it. That key is also how overlays close (`/model`, session and settings selectors, and the watchdog timeline viewer). One press both records a false `USER_ABORT` and steals the key from the overlay.

## What Changes

- **BREAKING**: Escape while the main session is idle no longer stops a pending private decision, unlocks the watchdog, or appends `USER_ABORT`. Stop that window with the existing unlock command or unlock shortcut (default Alt+U).
- Keep the existing semantic path: a Pi agent run that actually ends aborted (for example Escape during an owned continuation) still unlocks through settlement, not through a key listener.
- Remove the raw `onTerminalInput` Escape subscription. Do not replace it with another key test, focus probe, or overlay allow-list.
- Update the behavior contract, architecture note, takeover Lean model, and the private-Escape probes so idle Escape is specified as pass-through.
- Pi's extension input listener runs before overlay focus. A host API that could restore a focus-correct panic-Escape is a downstream fix in the Pi repository, not this change.

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `watchdog-owned-run-cancellation`: Idle host input that does not abort a Pi agent run must not cancel the owned private decision. Cancellation of that decision stays on manual unlock. A real agent abort remains a settlement unlock.

## Impact

- `src/runtime.ts` terminal-input subscription and the `USER_ABORT` outcome it appends.
- Tests and PTY probes that currently require private Escape to cancel the decision.
- `docs/behavior-contract.md`, `docs/architecture.md`, and `docs/programming-thinking/watchdog-user-takeover.idea.lean`.
- No new dependency. No change to the unlock shortcut, manual unlock cancellation, or continuation-abort settlement.
- Downstream only: Pi (`@earendil-works/pi-coding-agent` 1.8.0 input order in `TUI.handleTerminalInput`) is handed to the Pi repo session. This change does not wait on it and does not edit Pi.
