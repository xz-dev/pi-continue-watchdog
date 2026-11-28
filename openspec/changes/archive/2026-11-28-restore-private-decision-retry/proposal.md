## Why

A transient provider error can end Continue's private decision before Pi gets a chance to retry. In the reported incident a `502 auth_unavailable` that Pi classifies as retryable produced `Other error` after the main task had already succeeded. The private fork should isolate the decision, not turn a recoverable model request into a terminal failure.

## What Changes

- Respect the owning project's effective Pi `retry.enabled` setting, including the global setting when there is no project override. When enabled, let Pi retry eligible provider failures inside the same pending private prompt. Do not start another watchdog inquiry or load `pi-retry` into the child.
- Do not charge intermediate provider failures to format corrections or `maxContinue`. Accept a recovered decision once; report a terminal provider failure once, using the existing retained-session diagnostic.
- Keep user takeover effective throughout retry backoff. A cancelled or superseded child cannot publish a decision or a failure notice for the new owner.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `watchdog-private-fork-decisions`: specify when a private decision permits native provider retries, what counts as a result attempt, and what happens on recovery, terminal failure or cancellation during backoff.

## Impact

The change affects Continue's parent-side fork setup, private decision adapter, and their tests and behavior documentation. It uses the existing private runtime's `native` and `disabled` policies. No new user setting, dependency, ambient extension, provider-specific error rule, or change to the main session or Reflect is proposed. Inheriting every parent retry tuning parameter is outside scope.
