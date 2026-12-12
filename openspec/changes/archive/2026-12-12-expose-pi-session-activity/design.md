## Context

See `proposal.md` for the false idle case. In the Pi fork, `AgentSession.isIdle` answers whether the foreground is free. The TUI separately observes `managedExecutions` to keep Working visible after `agent_end`. `ProgramStatusReporter` reports terminal presentation and last outcomes; it does not track these tasks. Neither the foreground predicate nor the terminal report alone describes session activity.

In the watchdog, `src/runtime.ts` uses `probePiAgentState` both to handle foreground lifecycle events and to report availability through the hub and process domain. These uses need different answers when the foreground is free but a task remains active. `src/activity-grace.ts` already owns the replaceable ten-second timer.

## Goals / Non-Goals

**Goals:** Provide an extension-facing view useful outside the watchdog, preserve overlapping activities, and use it for automatic work without losing foreground settlement or immediate human control. Work with mixed versions of Pi.

**Non-Goals:** No change to foreground input admission, completion prompts, leases, task cancellation, `agent_settled`, RPC wire commands, terminal status reporting or the Working label. No task inspection or tracking of arbitrary OS jobs, external services, user shell commands or dialogs. No new callback reason, timeout or user setting.

## Decisions

### 1. Publish session activity, not a rendering or a single busy bit

The Pi fork owns the contract in `specs/pi-session-activity/spec.md`. Bind `ctx.getSessionActivity()` and `ctx.onSessionActivityChange(listener)` through the existing extension context actions and runner. Return a synchronous value snapshot, not a live registry. Use the same source for TUI and non-UI contexts. Expose the snapshot type through the fork's public extension types.

| Snapshot field | Source and meaning |
| --- | --- |
| `state` | Branch summary first, then foreground compaction, retry, active run or managed work, otherwise idle. Use the spec's exact literals. |
| `runActive` | The session's active-run flag, not the presence of streaming tokens. |
| `backgroundCompaction` | The separate background compaction flag, independent of the foreground phase. |
| `ordinaryTasks`, `longTurnTasks` | Active counts by kind for this session, not total retained records. |

Distinguish branch summary before consulting the combined compaction getter, which includes it. A concurrent background compaction is informational: it is not a new reason to suppress an inquiry by itself. A queued message remains a separate existing guard. `idle` is not a verdict that the user's task is complete. `done`, `error` and dialog state belong to other interfaces.

Share the task count calculation with the TUI using Pi's `isManagedExecutionActive`. A change from running to awaiting renewal or stopping does not change counts. A status-only boolean would hide concurrent work; reading the visible label would fail for renamed, hidden and headless indicators. Changing `ctx.isIdle()` globally would break extensions that legitimately need foreground availability.

### 2. Observe transitions at the source

In Pi, reuse `subscribeToActiveTasks` for admission, terminal transitions and clearing. Observe session changes at the mutations that affect the remaining snapshot fields, including failed starts and cleanup paths. Compare the small value snapshot, not object identity. Notify after updates in transition order; never debounce a busy-to-idle pair away. Isolate listener failures from other listeners and from native completion delivery. Use the runner's existing binding lifetime to remove subscriptions on teardown. Do not require a TUI, model turn or tool call for refresh.

On watchdog attachment, subscribe and immediately read the snapshot synchronously before publishing initial availability. Re-read after asynchronous attachment and on reconnect. Invalidate the previous binding before reload, replacement or shutdown and ignore late callbacks by attachment and lifecycle generation. A new binding sees any tasks preserved by Pi across reload. A getter alone would miss silent completions; a listener alone would miss earlier task starts. Polling is unnecessary.

### 3. Separate foreground availability from automatic-work eligibility

Use one small watchdog-local adapter over `probePiAgentState` and the optional public pair. Feature-detect both functions without requiring fork-specific imports. Hosts without the pair retain the current path. For a supporting host, an attachment is effectively idle only when the foreground is idle, the snapshot state is `idle`, and both task counts are zero. A failed live read on a bound supporting host cannot establish idle; wait for the next real observation rather than trusting a cached idle value or polling.

Use effective idle for initial registration, `observeLiveState` reports, the process-domain live getter, aggregate qualification, countdown display and fresh admission/commit checks. Keep the existing `{agentId, idle}` report and authentication. Each observed peer computes its own value. Only newly relevant activity changes feed this extra observation path; a background-compaction-only flag change must not reset the fence. Preserve existing equal-report handling for the original event sources.

Do **not** mechanically replace every foreground query. For example, the `agent_settled` handler uses the return of `observeLiveState` to reach final-budget bookkeeping, cleanup and user takeover. Keep those foreground duties running while reporting busy to the hub. A status callback is not `agent_start`, `agent_settled`, a human message or evidence of an external callback. It must not perform settlement or authorize a new cycle. Preserve the private child's existing ownership exclusion without exempting unrelated managed work.

### 4. Give Pi the first opportunity to resume

Treat a new managed busy transition as external activity even when the reporting attachment is the current main. Invalidate the old grace generation and revoke uncommitted decisions, including pending review, using the existing cancellation and publication guards. Never abort a main run to cancel a private check. A busy edge remains significant even if a subsequent live read is idle. Recheck live activity before and after awaited confirmation and before committing any automatic result, recovery, continuation or idle-gated notification. Do not undo an already committed effect or charge again on retry.

Pi's registry can report the last task ending before its completion handler initiates a turn. Invalidate on busy immediately; on idle, reconcile through the normal aggregate path after the current host transition, rechecking current binding, settlement and pending work. Do not synchronously publish a pending hook from inside a registry callback. The following are two valid sequences for an otherwise eligible lock:

```text
last task ends --> native turn starts --> turn settles --> fresh 10 s --> inquiry
last task ends --> no native turn     --> all idle     --> fresh 10 s --> inquiry
```

If a countdown already began before the native turn, discard it. If no turn starts (for example, a silent lease cancellation), the idle observation itself is sufficient to re-evaluate eligibility. Only inquiry entry needs ten seconds; pending `user-ready` signals still use their own guards. Never dispatch `tool_task`, create a substitute wake or use `WAIT_CALLBACK` to represent Pi activity.

## Risks / Trade-offs

- **A task stays active indefinitely** → Continue waits rather than inventing a timeout. Pi retains renewal and cancellation, and manual unlock still works.
- **Older hosts cannot report managed activity** → Preserve their existing behavior and document the limitation. Do not infer support from the existence of a tool or version string.
- **Duplicate or late observations** → Keep the session binding, activity generation and publication guards distinct. Exercise reload, silent completion, peer activity, native wakes and stale confirmation with controlled event order.
- **Scope spans two repositories** → This repo-local change records the shared contract and acceptance checks, not permission to edit the fork. Local doubles can verify the consumer but cannot establish host support.

## Migration Plan

1. Deliver the public contract in the Pi fork under its own authorized patch workflow. Verify the integrated fork with managed execution and long-turn support, not just an isolated interface stub. Record the tested revision.
2. Ship the feature-detected watchdog adapter against the existing public Pi dependency. Verify the combined behavior against that fork and compatibility against stock Pi. No session data or settings migration is needed.
3. Either side can roll back independently. An older watchdog ignores the new interface; an older host restores the watchdog's existing foreground-only limitation. Rebinding discards listeners and takes a fresh snapshot.
