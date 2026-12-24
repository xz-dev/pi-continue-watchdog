## Why

On 2026-12-24, the `pi-the-right-shell` agent repeatedly waited for GPG while ten watchdog continuations proposed independent work on Shell 3.1. The first decision bypassed review, and the existing choice-only JEV challenge cannot tell the private decision maker why a stop was rejected.

## What Changes

- Make the existing private decision fork a faithful Advocate. It submits explicit stopping grounds before suggesting alternatives. An authorized `continue` still needs no review.
- **BREAKING**: replace the Watchdog's JEV integration with a private Auditor using the shared private inquiry infrastructure, following pi-audit-todo and pi-audit-ask. Keep the existing review switch. No JEV fallback or new public tool.
- Allow the Auditor bounded read-only investigation. Keep each role's own history. Deliver concrete objections to the same Advocate and audit revised stops again.
- Count up to three distinct, valid Auditor rejections per genuine user-message cycle, across all disputes and private sessions. A concession, continuation or actual progress does not reset the count. On the third rejection, release automation and show the unresolved disagreement once. Keep format attempts, operational recovery and continuation accounting separate.

## Capabilities

### New Capabilities

None. This replaces the existing stop review.

### Modified Capabilities

- `decision-response-contract`: represent explicit stops faithfully and bound semantic retries separately from format correction.
- `watchdog-private-fork-decisions`: isolate both role sessions and their permissions within one cancellable decision.
- `watchdog-unlock-review`: replace JEV and its evidence packet with private reasoned review and bounded negotiation.
- `watchdog-background-status`: distinguish cycle-wide rejections, local audit rounds and response attempts.
- `watchdog-event-timeline`: persist a human-only unresolved stop.

## Impact

Affects decision prompts, private inquiry orchestration, review and runtime state, status, history, tests, documentation and process models. Verify shared runtime support before committing to dependency changes. Review may now use the main model even without JEV, with additional inference cost and access to effective fork context. No changes to other plugins, user credentials, existing session files or the main tool list.
