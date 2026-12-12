## Why

Recovery continuations currently consume the same ten-unit `maxContinue` allowance as successful non-fallback continuations and callback suspensions. In a repeated failure/failure/success pattern, only three successful continuation rounds can fit in ten units, so watchdog recovery can exhaust the user's intended continuation allowance much earlier than expected.

## What Changes

- Split continuation accounting within each genuine user-message cycle into two cumulative ledgers: a primary non-fallback allowance and a hard total automatic continuation ceiling.
- Keep `maxContinue` as the primary allowance, defaulting to ten, for accepted durable non-recovery continuations and accepted callback suspensions.
- Count accepted durable `WATCHDOG_RECOVERY` continuations only toward the hard total ceiling, not toward the primary `maxContinue` allowance.
- Derive the hard total ceiling as three times the effective primary allowance, so the default ceiling is thirty published automatic continuation units per user-message cycle.
- Stop opening new automatic inquiries or ordinary continuations when either the primary allowance is exhausted or the hard total ceiling is reached; the final already accepted work still settles under existing guards.
- Preserve the existing consecutive watchdog-recovery ceiling: up to three consecutive recovery handoffs may publish, and a fourth consecutive eligible failure pauses without another handoff.
- Preserve current reset behavior: genuine new user work starts a fresh cycle and resets both ledgers, while known callback wake messages do not.
- Preserve current no-charge behavior for invalid decision responses, reasks, transport deferrals, stale results, and continuation publication that never becomes durable.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `decision-response-contract`: Replace the single shared continuation/callback budget with primary non-fallback accounting plus a hard total automatic continuation ceiling.
- `terminal-outcome-gate`: Reconcile bounded watchdog failure recovery with recovery handoffs that consume the hard total ceiling but not the primary allowance.
- `watchdog-configuration`: Redefine the effective meaning of configured `maxContinue` while retaining its default, range, merge, validation, and removed-key behavior.
- `watchdog-private-fork-decisions`: Update recovery handoff references so terminal private failures are bounded by the hard total ceiling and consecutive-failure ceiling rather than by the primary allowance alone.

## Impact

The change affects controller accounting, continuation publication and rollback ledgers, watchdog recovery finalization, status/diagnostic rendering, configuration documentation, regression tests, and behavior documentation/process models that describe continuation exhaustion. No new configuration key, provider retry policy, public decision action, user authorization, or external service integration is proposed.
