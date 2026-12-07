## Context

See proposal.md for why. The idle-window stop today is a raw terminal listener registered before Pi routes input to the focused component. It matches Escape and consumes the key. Manual unlock already cancels a pending private decision, including while that decision's private run exists. Settlement already unlocks when an owned main-session run ends aborted.

## Goals / Non-Goals

**Goals:**

- Make idle Escape a host key again. Cancellation of a pending private decision stays on manual unlock.
- Leave the settlement abort path as the only automatic unlock for a human-aborted owned run.

**Non-Goals:**

- No replacement key test, focus probe, overlay list, or private `TUI` field read.
- No change to the unlock shortcut default or to continuation-abort residue rules.
- No edit to Pi. A focus-correct interrupt hook there is downstream and does not block this change.

## Decisions

### Delete the idle Escape listener

Remove the terminal-input subscription that records a user abort while the main session is idle. Do not move the same test behind a focus check.

Alternatives considered:

- Positive focus gating (consume Escape only when the editor is focused). Rejected. The listener still sits above overlay routing, `consume` still steals keys, and editor-local states (autocomplete, bash mode, double-Escape) plus a rebound interrupt key stay unmodeled.
- Wait for a Pi API, then keep panic-Escape. Rejected as a blocker. The idle window already stops through manual unlock. Pi work can add a correct hook later without this repository sniffing keys in the meantime.

### Keep settlement as the abort signal

`agent_settled` inspection of a captured main run stays the user-abort unlock for an owned continuation. A decision preempted by ordinary user input keeps its existing one-shot suppression so that preemption is not a second unlock.

## Risks / Trade-offs

- [Idle Escape no longer stops a pending decision] → Manual unlock and the advertised shortcut remain. Call this out as breaking in the behavior contract.
- [Archived docs still say the listener consumes idle Escape] → Update the contract, architecture note, and takeover Lean model in the same change. Do not rewrite historical archive ledgers.
- [Pi later adds a focus-correct hook] → Adopt it in a new change. Do not leave a dormant key sniffer "for later".

## Migration Plan

1. Remove the listener and its shutdown unsubscribe.
2. Retarget tests that expect idle Escape to cancel the private decision. They must expect the decision to keep running and the key not to be consumed.
3. State in the behavior contract that idle private waiting does not consume Escape, and that Alt+U (or the configured shortcut) is the stop for that window.
4. Rollback is restoring the listener. Do not roll back by consuming Escape only for some overlays.

## Open Questions

None. The Pi input-order fix is explicitly out of this change.
