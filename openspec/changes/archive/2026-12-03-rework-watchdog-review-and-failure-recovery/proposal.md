## Why

Two stops looked similar to a user but failed at different stages. In the procward CI wait, a 265-row review snapshot exceeded the watchdog's 96 KiB limit before Jev was called, yet the cited CI and background-task results appeared only as empty tool envelopes. In a separate session, four upstream 502 responses ended one private inquiry before there was any decision to review. Neither failure establishes that the user's work should stop.

## What Changes

- Build review input around the proposed stopping reason. Separate user authority, outstanding deliverables, assistant claims, attributable observations and verified wake status. Preserve relevant restrictions and contrary evidence; do not solve overflow by raising the cap or cutting off the tail.
- Distinguish “not submitted”, “submitted but no usable answer”, and an actual model verdict. A failed check is not permission to commit an unverified stop.
- On a settled watchdog failure, hand the original authorized work back to the **ordinary main session** at most three consecutive times. A fourth consecutive failure stops with remaining work visible. Each handoff consumes the existing continuation budget; it is not an extra private inquiry, a provider retry or a new authorization.
- For a pending external dependency without a verified wake, perform or hand back a concrete, available authorized check. Otherwise pause with the specific missing prerequisite. Do not invent a callback or poll indefinitely.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `watchdog-unlock-review`: change the evidence and incomplete-review contract; distinguish local admission, service failures and judgments.
- `terminal-outcome-gate`: bound recovery from logical watchdog failure and keep ordinary main-run terminal errors and user stops separate.
- `decision-response-contract`: reconcile callback candidate review with recovery, without changing the private wire protocol or replenishing the shared budget.
- `implicit-task-loop`: distinguish a verified wake, an actionable dependency check and a genuine incomplete pause.
- `watchdog-private-fork-decisions`: allow an ordinary main-session recovery handoff after a settled private failure, without private retries or extra budget.

## Impact

Changes belong to the Continue watchdog's review projection, decision finalization, GitHub run evidence binding, diagnostics, tests and matching behavior documentation/process models. The shared `pi-llm-as-jev` v2 API, Reflect, procward, upstream authentication, ordinary Pi retries and manual takeover are not changed. No new setting, background scheduler or public action is proposed.
