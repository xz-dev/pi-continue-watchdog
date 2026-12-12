## Why

Pi can display `Working | 1 long-turn task` while `ctx.isIdle()` is true: the foreground accepts input, but a managed tool is still active. The watchdog can then open an unnecessary private inquiry or send a continuation before Pi delivers its own completion notice.

## What Changes

- Expose a read-only, session-scoped activity snapshot and change subscription to extensions in the Pi fork. Distinguish foreground work, retry, compaction, branch summary and idle; report concurrent background compaction and separate active ordinary and long-turn counts.
- Use the same managed-task classification as Pi's Working indicator, even without a visible indicator. Keep `ctx.isIdle()`, input handling and native completion and renewal notices unchanged.
- Treat active managed work as busy throughout watchdog qualification, including observable peers, in-flight decisions and idle-gated publication. Do not start an inquiry, publish a continuation, consume allowance or enter `WAIT_CALLBACK` merely to wait for Pi.
- Start a fresh ten-second inquiry interval only after aggregate idle returns. A native wake that starts work invalidates that interval. Preserve existing behavior on hosts without the new interface.

## Capabilities

### New Capabilities

- `pi-session-activity`: Public Pi fork activity contract used by the watchdog and available to other extensions.

### Modified Capabilities

- `decision-response-contract`: Require continuous activity-aware idle for decision entry and fresh activity checks before acting on a result.
- `watchdog-semantic-hooks`: Include managed activity in the existing terminal signal guard without changing hook payloads or immediate unlock rules.

## Impact

- **Pi fork (external deliverable):** session and extension context, managed-execution observations, shared task counts, extension documentation and host tests. This change specifies that work and its acceptance criteria; changes to the fork must be applied in its own repository.
- **pi-continue-watchdog:** `src/runtime.ts` activity observations, existing hub and process-domain reports, runtime and integration tests, behavior documentation and the idle process model. No new configuration, model-facing tool, dependency on a fork-only package or process-domain wire format.
