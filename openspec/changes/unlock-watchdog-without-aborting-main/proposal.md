## Why

A user who presses Alt+U wants to stop the watchdog, not the work in Pi. Today manual unlock can abort a main run that the watchdog started, interrupting the model and potentially leaving a pending tool preview on screen.

## What Changes

- **BREAKING**: The configured unlock shortcut (default Alt+U) and `/unlock-continue-watchdog` release the lock and stop only watchdog automation. Use Pi's native interrupt to stop a main run.
- Cancel private decisions, corrections, reviews, waits and continuations not yet submitted to Pi. Ignore late results from the stopped cycle.
- Once Pi has accepted a continuation, let it run like any other main work. Unlock must not interrupt streaming, tool preparation, execution or the model's follow-up, or rewrite the resulting messages.
- Keep the watchdog unlocked when that work settles. Preserve existing manual unlock confirmations, native interrupt behavior and lock acquisition for new work.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `watchdog-owned-run-cancellation`: Limit manual cancellation and cleanup to watchdog work. Preserve main runs across the handoff to Pi and prevent the unlocked cycle from restarting.
- `unlock-shortcut`: Keep the configured shortcut equivalent to the reasonless slash command under the new cancellation boundary.

## Impact

The shared unlock path in `src/commands.ts` and `src/runtime.ts`, cancellation-related message handling, regression tests, behavior documentation and the takeover process model need to agree on this boundary. Existing keybindings, command arguments, stored history and Pi APIs remain compatible. No host patch, configuration switch or new dependency is required.
