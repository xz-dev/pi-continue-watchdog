## Why

In the `procward` session, the watchdog repeatedly unlocked with `JOB_BLOCKED` while CI was pending and requested deliverables remained. The reviewer supported the stated reason, but the session had no wake-up arranged and the user had to ask it to continue. A valid explanation for pausing is not evidence that an ongoing task can be closed. Bring the lifecycle of Hermes Agent's `/goal` to ordinary Pi work without requiring a `/goal` command or a user-maintained checklist.

## What Changes

- Automatically track the outstanding deliverables of an authorized execution request on the active session branch. Persist task snapshots as Pi `custom_message` records and query the current ancestry on every check, including after `/resume` and `/tree`. Ordinary replies and partial deliveries do not close the task. Later user instructions can narrow, replace or cancel the scope; questions and explore-only work do not start an execution task.
- Read accepted input provenance from capable Pi forks. On stock Pi, trust ordinary user-role inputs as sources without treating known control messages or out-of-scope requests as authorization.
- Separate evidence-backed completion, actionable continuation, waiting on a verified wake, and an explicit incomplete pause. Reuse the watchdog's existing idle, ownership and continuation-budget controls. The user does not have to send “continue” after a registered dependency resolves.
- Keep the existing `pi-llm-as-jev` unlock review as the baseline while building the task loop. In this change, test whether the loop can replace that second opinion; do not disable or delete it on the strength of the design alone. A plausible blocker or a successful CI run alone cannot certify all deliverables as complete.
- Cover the `procward` failure with one production-capable wake path for an exact GitHub Actions run and a deterministic replay. A pending run with authorized, available monitoring is not a terminal stop. A wake causes re-evaluation, not completion. If a wake cannot be arranged or verified, report the remaining work and the fact that it will not resume automatically.
- After the new loop works, replay the same decision-time evidence with review enabled and with no Jev calls. Require correct CI wait/wake, actionable continuation, and a genuine user-authorization stop before removing review on the implicit-task path. Retire the entire Watchdog integration only if the other AI unlock paths also pass their own compatibility checks. A failed or inconclusive gate leaves review in place for its scope.
- **Non-goals:** Port Hermes code, `/goal`, Kanban or TODO UI; add a separate task transcript or a general watchdog timer; change the `pi-llm-as-jev` service or classifier selection; extend user authorization or bypass existing manual stop controls.

## Capabilities

### New Capabilities

- `implicit-task-loop`: Default, branch-scoped task tracking for ordinary authorized requests, with acceptance evidence, verified event-driven waiting and resumable incomplete outcomes.

### Modified Capabilities

- `terminal-outcome-gate`: Keep the disposition of the task separate from that of the ordinary turn and watchdog lock. Preserve remaining work through terminal errors, human stops and incomplete unlocks without auto-retrying them.
- `watchdog-unlock-review`: Keep the current review policy until a tested replacement meets the outcome requirements for the affected path; distinguish task-path retirement from removing all Watchdog calls to Jev.
- `wait-callback-reason-type`: Admit a managed wait only with a real, current wake binding; deliver a matching completion event once to the owning live task.

## Impact

- Watchdog runtime, decision guidance, outcome review, task metadata, status, and integration with an owned background task or process completion source. Existing two-action wire protocol remains compatible. The Jev v2 service and its other consumers are not being removed or changed.
- Tests cover normal requests, restrictions and cancellations, unavailable evidence and reviewer failures, the CI wait/wake flow, race conditions, and ordinary lock/callback compatibility. Reconcile the affected existing Lean process models during implementation.
