## Why

In the procward incident a detached runner failed before its worker started. Seven stop proposals and seven supporting reviews missed the failure, and the host tried to verify a GitHub wake for a local dependency, repeating the same recovery instruction three times after the user resumed work.

## What Changes

- **BREAKING** for private decision producers and fixtures: replace model-selected control reasons with `CONTINUE`, `BLOCKED` or `DONE`. Ask for a concrete authorized action, the unmet prerequisite, or delivery evidence, respectively. Only the runtime can select `WAIT_CALLBACK`.
- Give the private roles a bounded view of attributable dependencies. Resolve references against the owning session and branch, never against a model-supplied path, ID or promise. An unrecognized blocker can still be reported.
- Let the runtime distinguish live work with a verified wake, delivered or failed work, and an unverifiable dependency. Reuse the existing GitHub watcher and optional pi-subagents lifecycle signals. Cover startup failure without a completion notice, early events, cancellation and duplicate delivery.
- Remove generic repeat checks for unchanged dependencies. Preserve independent authorized work, user decisions, authentication boundaries, recovery for unrelated technical failures and the existing budgets.
- Narrow the Auditor's question to whether the stop is justified. After `add-advisory-stop-classification`, simplify its optional second opinion to `YES`, `NO` or `UNKNOWN` about actionable work now. Advice cannot authorize an action or prove a wake.
- Keep configured reason lists, existing hook values, human-visible outcomes and historical records compatible. No new main-session tool or polling loop.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `decision-response-contract`: Specify the three private decisions, their prompts and the boundary between task assessment and host effects.
- `wait-callback-reason-type`: Move dependency resolution, wake registration and one-shot resumption to the runtime.
- `watchdog-unlock-review`: Review blockers and delivery claims independently of wake registration. Simplify the nonbinding opinion.
- `watchdog-configuration`: Preserve reason policy and define how configured labels constrain runtime output rather than select an execution effect.
- `ai-unlock-tool`: Commit actual unlocks and verified suspensions only through the host after the applicable review.
- `terminal-outcome-gate`: Handle terminal dependencies separately from host failures and suppress repeated recovery without new evidence.

## Impact

The work spans private prompts and validation, audit and advice, runtime ownership and delivery, callback tests and replay fixtures, and the corresponding behavior docs and process models. The change targets Watchdog only. It neither repairs the upstream runner import failure nor changes Pi, pi-subagents, the classifier service, release workflows or credentials. No dependency becomes mandatory. The advisory delta follows the separate advisory change; do not merge overlapping review specifications out of order.
