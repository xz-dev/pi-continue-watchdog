## Why

OpenSpec strict validation rejects requirement text longer than 500 characters. Eighty-nine existing main-spec requirements exceed that limit, so `openspec validate --strict --all` cannot pass. The rules themselves are unchanged; only their placement is.

## What Changes

- Move the overflow of every over-limit requirement body into scenarios on that same requirement.
- Keep each requirement's normative SHALL/MUST statement in the body, at or under 500 characters.
- Preserve every existing scenario heading and scenario text.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `ai-unlock-tool`: shorten requirement bodies that exceed 500 characters without changing their rules.
- `automated-continuation-message`: shorten requirement bodies that exceed 500 characters without changing their rules.
- `decision-response-contract`: shorten requirement bodies that exceed 500 characters without changing their rules.
- `implicit-task-loop`: shorten requirement bodies that exceed 500 characters without changing their rules.
- `pi-session-activity`: shorten requirement bodies that exceed 500 characters without changing their rules.
- `terminal-outcome-gate`: shorten requirement bodies that exceed 500 characters without changing their rules.
- `unlock-tool-delivery-boundary`: shorten requirement bodies that exceed 500 characters without changing their rules.
- `wait-callback-reason-type`: shorten requirement bodies that exceed 500 characters without changing their rules.
- `watchdog-background-status`: shorten requirement bodies that exceed 500 characters without changing their rules.
- `watchdog-configuration`: shorten requirement bodies that exceed 500 characters without changing their rules.
- `watchdog-event-timeline`: shorten requirement bodies that exceed 500 characters without changing their rules.
- `watchdog-inquiry-diagnostics`: shorten requirement bodies that exceed 500 characters without changing their rules.
- `watchdog-owned-run-cancellation`: shorten requirement bodies that exceed 500 characters without changing their rules.
- `watchdog-private-fork-decisions`: shorten requirement bodies that exceed 500 characters without changing their rules.
- `watchdog-review-context`: shorten requirement bodies that exceed 500 characters without changing their rules.
- `watchdog-semantic-hooks`: shorten requirement bodies that exceed 500 characters without changing their rules.
- `watchdog-unlock-review`: shorten requirement bodies that exceed 500 characters without changing their rules.

## Impact

Main specifications only. No runtime, configuration, or test behavior changes.
