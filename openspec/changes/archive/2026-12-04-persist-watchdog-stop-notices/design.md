## Context

See [proposal.md](proposal.md) for the observed failure and scope. The runtime currently has two different publication lifetimes for exhaustion: the shared event is remembered for the lock cycle, but `user-ready` is guarded by a flag reset on every busy-to-idle epoch. A background callback can therefore produce another external notification without a new visible outcome. Separately, the final inquiry paths already write status entries, but the private-session locator can be emitted only via `ctx.ui.notify`. The coordination-disable path performs safety cleanup without a corresponding record.

Pi already provides persisted custom entries (`appendEntry` and an entry renderer), which appear on the owning conversation branch without becoming model messages. The runtime also has an existing receipt path for a persisted human-only unlock status. Use those facilities rather than a new notification channel or a new history store.

## Goals / Non-Goals

**Goals:**

- Give exhaustion one owner-scoped record and an ordered, deduplicated hook, including when ordinary callbacks run later.
- Make the saved user-facing failure or disablement reason sufficient to understand what happened, without changing who may run or resume work.
- Preserve independent model evidence and older transcript entries without exposing the human-only diagnostic to a provider.

**Non-Goals:**

- No new widget, toast, external notification kind, configuration, or dependency.
- No change to manual controls, review policy, budget accounting, callback scheduling, or startup fatal-exit behavior.
- No import of old records into the current controller state and no session-file migration.

## Decisions

### 1. Reuse the extension-entry seam for terminal presentation

Use a typed human-only outcome entry for exhaustion and runtime disablement, with Pi's existing entry-renderer mechanism. Extend the existing terminal failure or paused outcome entry with a bounded diagnostic instead of writing a separate diagnostic entry. Keep actual outcome and lock state as trusted data; the renderer formats them and must not infer them from provider text. The renderer is passive on replay. Reuse the existing timeline/history readers where they need to recognize the new entries; historical shared events remain readable at their saved positions.

Keep any existing model-facing exhaustion or decision-failure state evidence on its existing projection path, with no second human rendering for newly written outcomes. Do not move or duplicate ordinary continuation guidance. Verify the separation in actual provider and native summary requests, not only in the visual renderer. A toast cannot survive reopen; a second rendered `sendMessage` would duplicate the stop and risk handing a human notice to the model. A permanent widget would show current state but would not explain the past event on the saved branch.

### 2. Consume exhaustion publication once per current lock cycle

Reuse the current claim, cycle, branch, and settled-work guards. Track two facts for the same cycle: the human entry was confirmed on the owning branch, and the existing hook was emitted. Do not clear those facts merely because the current cycle becomes busy. Use the existing guarded append/receipt pattern: only an observed matching entry confirms persistence, and an unconfirmed append must not be blindly repeated. After confirmation, recheck the exact outcome, ownership and aggregate-idle conditions before consuming the hook once; consume before calling listeners so reentrant observations cannot emit it again. A later retry may finish an eligible pending publication but must not add another entry. A genuinely new cycle can report its own outcome; reopening old history must not reconstruct a publication intent.

Wait for actual final ordinary work to settle rather than treating a depleted counter, a queued continuation, or a final-unit callback suspension as proof that exhaustion can be announced. The existing hook schema and `WAIT_CALLBACK` precedence stay unchanged. Leaving the current idle-epoch flag as the exhaustion deduplication key would reproduce the observed bug; deduplicating by session ID would hide legitimate later exhaustions.

### 3. Attach evidence only to the committed final outcome

Carry the exact private operation's retention evidence until finalization decides whether automatic work stops. Put its bounded safe failure summary and a verified copyable path, or a truthful unavailable reason, in the already selected failure or pause entry. Do not link a guessed path or the main session and do not copy provider content. A recoverable failure can still be diagnostic, but a recovery continuation must not announce a terminal stop. Leave optional review warnings and Reflect's diagnostic behavior unchanged. This keeps causal context with the actual stop rather than appending a toast before recovery or terminal disposition is known.

### 4. Report disablement at the actual local safety transition

Hook the durable notice into the first committed runtime coordination disablement, not generic coordination errors or the fatal startup adapter. Capture the safe reason and owning branch while the claim is current; use the local session history only if it is still the same live attachment and branch. The notice reports the watchdog's local disabled state and must never use the failed domain to authorize execution or alter cleanup order. If the host cannot safely append to that branch, do not write into a replacement session. Do not emit a new hook. A generic catch-handler notice would conflate transient faults with disablement and could report stale ownership.

## Risks / Trade-offs

- **Ambiguous persistence or reentrant delivery** → confirm by observing the exact branch record and keep the exhaustion record and hook guards distinct. Do not push if persistence cannot be confirmed or if eligibility is stale.
- **Model or export privacy** → keep retentions and safe user diagnostics in the UI-only record; use existing branch/request projection boundaries and verify native compaction and branch-summary inputs. Do not claim erasure from existing exports or disk history.
- **Shutdown or ownership changes around a coordination fault** → favor fail-closed cleanup and a missing card over a card on the wrong session or a change in execution state.
- **Mixed transcript versions** → accept old entries and new typed outcomes side by side. Do not retrofit old notices into another card and do not require a history rewrite on rollback.
