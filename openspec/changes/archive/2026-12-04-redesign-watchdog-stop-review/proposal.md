## Why

In the Procward session, an inconclusive stop check paused active work; later, a stored `paused` task let a new turn end silently even though the watchdog and reviewer had run. The user needs the watchdog to decide only whether to continue, pause, or stop, and to tell them why whenever it stops driving the agent.

## What Changes

- **BREAKING (behavior):** Retire the implicit task ledger as a decision maker. The goal is the user's original request plus their explicit amendments and withdrawals. It is review context only: no inferred backlog, completion gate, permission, or automatic resume.
- Review only an agent's proposed pause or final stop. Give the reviewer the goal, the stated disposition and reason, and the last ten eligible main-agent loops. Include visible agent text, tool names, arguments and safe structured return values; never include tool-return text such as stdout, stderr, exception messages, file contents or logs. Continuing needs no review.
- Allow the reviewer to accept the proposed stop, request one reconsideration, or direct ordinary continuation. An unusable decision or required review falls back to at most three consecutive ordinary continuations; the fourth consecutive eligible failure pauses visibly. Existing shared budget, human stop, ownership, authorization and verified-wake boundaries still apply.
- Every committed pause or final stop, including human- and host-forced paths, shows its reason and actual lock state in the TUI. Every ordinary or fallback continuation is shown by the actual message sent to the agent, not by a second status or toast.
- Supersede `continue-on-watchdog-failure` without adopting its unfinished ledger or CI-evidence design. Keep its two offline Procward cases as acceptance fixtures.

## Capabilities

### New Capabilities

None. This replaces behavior in the existing watchdog capabilities.

### Modified Capabilities

- `implicit-task-loop`: Replace model-maintained task scope and disposition control with a branch-scoped, user-sourced review goal.
- `decision-response-contract`: Map private proposals to three operational outcomes without adding a public agent tool; review stops only.
- `watchdog-unlock-review`: Replace the historical task-evidence packet with the ten-loop stop review and define review decisions and safe return-value projection.
- `terminal-outcome-gate`: Apply bounded recovery without depending on a live task ledger or treating its old pause as a stop instruction.
- `watchdog-event-timeline`: Show a truthful reason and lock state for every committed pause/stop, and no duplicate continuation notice.

## Impact

Affects decision finalization, private decision guidance, review projection and verdict validation, branch goal sourcing, recovery accounting, TUI rendering, tests, behavior docs and Lean models. Reuse the existing private decision transport, Jev service, continuation delivery and verified callback facilities. No release, publishing, branch cleanup, host API change, or new user command is requested. Existing uncommitted implementation work is neither applied nor reverted by this proposal.
