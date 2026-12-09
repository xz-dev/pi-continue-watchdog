## Context

See `proposal.md` for why. The retired listener is specified in [`openspec/changes/archive/2026-12-07-retire-private-escape-sniffer/design.md`](../archive/2026-12-07-retire-private-escape-sniffer/design.md). That design deleted the idle Escape sniffer and said a later focus-correct Pi hook should be adopted in a new change, without leaving a dormant key sniffer behind.

The retired design rejected positive focus gating on `onTerminalInput`. That listener is registered before Pi routes input to the focused component, so `consume` still steals the key from overlays (`/model`, session and settings selectors, the watchdog timeline). Editor-local states (autocomplete, bash mode, double-Escape) and a rebound interrupt key stay unmodeled if the extension matches Escape itself.

## Goals / Non-Goals

**Goals:**

- Cancel a pending private decision when Pi reports that `app.interrupt` reached the main editor while the agent is idle.
- Record a human unlock reason `user cancel`.
- Return `{ action: "handled" }` only for a cancel that happened.
- Feature-detect the hook and unsubscribe on shutdown and reload.

**Non-Goals:**

- No raw Escape match, keybinding read, focus probe, overlay list, or `onTerminalInput` subscription.
- No change to the unlock shortcut, manual unlock, or settlement abort of an owned continuation.
- No edit to Pi. Hosts without `onIdleInterrupt` keep today's behavior.

## Decisions

### Subscribe to Pi's idle interrupt, not to terminal bytes

`ctx.ui.onIdleInterrupt` is focus-correct because Pi calls it only after the active keybindings resolve `app.interrupt` and that key reaches the main editor while the agent is idle. Pi does not call it when an overlay, selector, or dialog has focus, when autocomplete consumes the key, when the editor leaves bash mode, while a turn is streaming, or while a `!` command runs. RPC, print, and JSON expose the method and never call it. The extension therefore does not inspect `event.data` and does not look up the user's binding: whichever key the user assigned to `app.interrupt` is the key Pi delivers.

Returning `{ action: "handled" }` suppresses only Pi's idle default (a second press on an empty editor opens the session tree or fork selector). Returning nothing leaves that default in place. The handler is synchronous. Every listener still runs.

Alternatives considered:

- Restore the Escape sniffer behind a focus check. Rejected for the same reasons as the retired design: the listener sits above overlay routing.
- Read Pi's keybinding table and match those bytes on `onTerminalInput`. Rejected. That still runs before focus routing and reimplements a binding Pi already resolved.

### Cancel only a pending private decision, and record user cancel

The main session is idle, so this is not an agent abort. The retired sniffer appended an AI unlock with reason type `USER_ABORT` and the text "Stopped the watchdog decision with Escape." That record was false: no main run had `stopReason: "aborted"`.

This change uses the same child-cancel and unlock sequence as that listener (unlock the controller, revoke the private operation, suppress the duplicate toast) and persists one human unlock entry whose reason is `user cancel`. It does not call `ctx.abort()` on the main session. It returns `{ action: "handled" }` only after that cancel. No pending decision, a completed private run, a lost claim, or a closed decision window returns `undefined`.

A missing `onIdleInterrupt` is a no-op. Manual unlock and settlement abort stay as they are.

### Drop the subscription on shutdown and reload

`session_start` detaches any previous listener before its awaits, then subscribes again when the hook is a function. Shutdown detaches too. The listener captures an epoch, so a host that still invoked a detached closure cannot cancel a later decision.

## Risks / Trade-offs

- [Stock Pi has no hook] → Pending decisions stay running until manual unlock or a real settlement abort. Document the fork requirement.
- [Handled suppresses double-press tree/fork] → Only when a decision was cancelled. An idle interrupt with nothing pending leaves Pi's default.
- [Reload reuses the same context object] → Epoch plus unsubscribe, so identity of `ctx` is not the lifetime of the listener.

## Migration Plan

1. Feature-detect and subscribe from `session_start`.
2. Cancel and record `user cancel` from the synchronous handler.
3. Retarget tests: hook present with a pending decision cancels and returns handled; hook present with nothing pending returns `undefined`; hook absent does not throw and does not cancel; teardown unsubscribes.
4. State the binding and the stock-Pi fallback in the README, behavior contract, and architecture note.
5. Rollback is removing the subscription. Do not roll back by matching Escape.

## Open Questions

None. The hook's delivery rules are Pi's; this repository does not re-test overlay focus.
