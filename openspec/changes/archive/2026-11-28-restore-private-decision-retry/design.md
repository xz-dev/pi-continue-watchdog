## Context

See `proposal.md` for the observed regression. `src/private-decision.ts` currently overwrites the fork retry policy with `disabled`. The pinned shared runtime already accepts `native`; Reflect uses it for its private inquiry. In that runtime, `native` explicitly enables the child's Pi retry loop. It does not mean “inherit”: the child uses a temporary agent directory, disables project trust and does not load ambient extensions. Simply swapping the literal would therefore ignore a user's explicit opt-out.

## Goals / Non-Goals

**Goal:** restore Pi-level retry inside an existing result attempt while preserving opt-out, fork isolation, cancellation and the one-response boundary.

**Non-goals:** copying parent settings files, reproducing all parent retry limits, delay rules or custom classifiers, adding a watchdog retry setting, changing `pi-retry`/Reflect/JEV, or retrying failed file operations or malformed results as provider failures. The unit of behavior is a Pi prompt, not an HTTP request.

## Decisions

1. **Resolve the on/off switch on the parent side at the start of each logical decision.** Use Pi's public `SettingsManager.create(ctx.cwd, agentDir, { projectTrusted: ctx.isProjectTrusted() }).getRetryEnabled()` with the same parent agent directory used by the extension (`options.agentDir ?? getAgentDir()`). Let Pi apply its default and global/trusted-project precedence. Pass only the resulting `native` or `disabled` policy to the private decision adapter; do not call a setter on the parent's settings manager. This avoids both a parallel JSON parser and reading the wrong settings from the isolated child. The snapshot applies to all prompts in that fork; subsequent decisions resolve settings afresh.
2. **Let the existing Pi child own scheduling and exhaustion.** Continue issues one prompt for each authorized result attempt and awaits its settlement. A native retry stays within that prompt. Inspect the terminal child response and validate its admitted write as today; retain the existing no-post-tool-response boundary. A loop around `runPrivateDecision` would create new forks and risk duplicate publication. Matching `502` strings in Continue would duplicate Pi's classifier. Neither is needed.
3. **Keep failure reporting and ownership checks at settlement.** No intermediate retry event authorizes a correction, notification or main-model action. Reuse the existing child abort signal and post-await ownership check during backoff. The same distinction holds for review-triggered reconsideration; retrying a provider request does not rerun the reviewer.

## Risks / Trade-offs

- **A mocked retry can pass while the real prompt settles early.** Verify recovery with the pinned Pi session, a scripted local provider and provider-SDK retries disabled or bypassed. Count Pi retry events, private prompts and result writes separately; an HTTP request count alone is insufficient.
- **A persistent outage keeps the inquiry pending longer.** Use Pi's own backoff and terminal policy, not a watchdog timeout. Exercise both exhaustion and takeover during the delay with deterministic fixtures. A genuine terminal failure still retains the exact child JSONL.
- **Users may expect complete parent retry parity.** Only the configured enable switch crosses the boundary. The child uses its Pi-native classification and retry parameters; parent-only extension rules and custom tuning are not promised. Document this explicitly rather than widening child permissions.

## Migration Plan

No configuration or session-history migration. New private decisions use the effective Pi switch after the extension reloads. Reverting the Continue policy change restores fail-fast private decisions without changing the parent or rewriting existing sessions.
