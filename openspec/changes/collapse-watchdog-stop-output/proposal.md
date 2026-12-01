## Why

The watchdog's quiet AI-unlock and callback-wait statuses can occupy several transcript rows when the reason is long or the terminal is narrow. Keep the stop outcome easy to scan without hiding the full reason from users who want to inspect it.

## What Changes

- Render each quiet AI-unlock and callback-wait status as one muted terminal content line by default. Keep the outcome, reason type, and a width-limited preview of the reason.
- Follow Pi's existing global output expansion action (`Ctrl+O` by default). Expanded statuses show the full reason and wrap safely.
- In Pi fullscreen mode, let a primary click toggle only the selected status without changing the global mode. The next global toggle applies to all applicable statuses again.
- Keep stored reasons, notification payloads, model context, and stop behavior unchanged. Exhaustion, decision failure, manual and shortcut unlock, abort, terminal errors, and continuation output are out of scope.

## Capabilities

### New Capabilities

### Modified Capabilities

- `watchdog-event-timeline`: Give the existing human-only AI-unlock and callback-wait statuses one-line previews and reversible expansion.

## Impact

The watchdog's existing custom-entry renderer and its rendering and interaction tests are affected. No Pi host patch, new shortcut or setting, session migration, or change to the notification API is required.
