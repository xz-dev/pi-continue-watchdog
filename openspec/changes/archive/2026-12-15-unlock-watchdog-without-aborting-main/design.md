## Context

The shortcut in `src/extension.ts` and the command in `src/commands.ts` already converge on `handleUnlock`. The controller unlocks first. The runtime then treats an exact continuation match as permission to abort the main session. Its `message_end` handler can turn the aborted assistant into an empty `stop` message for later removal.

Pi can display a tool preview while the model is still generating arguments. Cancelling the stream at that point and reporting an ordinary stop can leave the preview without either an abort or a tool result. The fix belongs at the cancellation boundary, not in the renderer. See `proposal.md` and the two delta specs.

## Goals / Non-Goals

**Goals:** Make the lock authoritative before cleanup, confine cancellation to private work and unsent automation, and keep the preserved main run independent of the stopped cycle.

**Non-Goals:** No new key, mode, timeout, Pi patch, queue management, or change to genuine native interrupts. No change to budgets, permission checks, historical projections or who can start a fresh cycle.

## Decisions

### 1. Use the shared unlock path and private controls

Keep the main-claim checks, controller transition, effects and single human outcome in `handleUnlock`. Reuse `clearOperationalPendingWork` to invalidate pending publications, cancel watches and reviews, and stop the exact private child via its own signal. Retain the existing guarded accounting for failed or unconfirmed publication. Revoke authority before awaiting any cleanup. Late files, retries, review replies and callbacks cannot act on a new cycle.

Remove manual unlock's ability to call the main context's abort operation, including the submitted-decision fallback. Do not add a shortcut-only exception or skip cancellation only while a tool is visible: neither approach protects the command, text streaming or the interval before execution.

### 2. Separate submission from publication and execution

Use the existing guarded submission in `sendPendingContinuation` as the handoff. Before the send, recheck that the cycle is still current; discard unsent work on unlock. Once submitted to Pi, leave delivery to Pi even if the publication receipt or matching `message_start` has not arrived. A failed send keeps the existing failure path. Neither submission nor start substitutes for a durable receipt for accounting or hooks.

`agent_start` currently calls `ensureLocked`. For an unlock racing a submitted continuation, use the existing main claim, exchange and attempt to distinguish the preserved handoff from fresh work. Use the custom start identity when available; if the start is ambiguous, defer that lock decision until the first meaningful input identifies it. Ignore presentation-only rows. A matching start, tool follow-up or retry before settlement must not reacquire the lock. A genuine new user input, unrelated start or explicit lock retains the normal lock policy. Retire the exception on failed dispatch, mismatch, settlement, claim loss or session replacement. A global “skip next start” flag could exempt an unrelated request.

### 3. Keep correlation without cancellation authority

Do not discard all continuation identity at unlock. `ownedAsk` still needs it to restrict a question-only handoff to its one permitted questionnaire. Native abort presentation also distinguishes a correlated continuation from user work. Keep those checks independent of manual cancellation. In particular, an unlock neither blocks an otherwise valid questionnaire nor authorizes other tools.

Retire the manual-only abort, assistant replacement and splice path for new main work. Do not set a suppression marker to consume a future real abort. Keep unrelated takeover handling and legacy `pi-continue-watchdog:cancelled` history filtering in `src/context-fold.ts`. Merely changing `stopReason` handling would still interrupt the user's work.

The takeover process model currently uses the manual abort target to decide native notice suppression. Separate those predicates so proving that manual unlock never aborts main work does not make the native-abort guarantees vacuous.

## Risks / Trade-offs

- **A tool may finish after unlock.** This is intentional. Document Pi's native interrupt as the separate way to stop the run; neither action promises rollback.
- **A late start or settlement may reopen the cycle.** Exercise both sides of submission, delayed receipts, final-budget work, and fresh input after unlock. Check the lock and absence of new automation past the idle delay.
- **A mock can miss a stranded preview.** Pair deterministic lifecycle tests with a controlled Pi stream that pauses during tool arguments and again during execution. Verify one real result and a normal follow-up, not just the absence of abort text.

## Migration Plan

Release both entry points together and note the change for users who relied on unlock to interrupt Pi. No settings or history migration is needed. Rolling back the extension restores the previous interrupt behavior for subsequent manual unlocks.
