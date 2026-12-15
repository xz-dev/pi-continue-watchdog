## Context

Both initial `ask_only` decisions and review-directed questions use the same handoff. In `src/runtime.ts`, `ownedAsk()` currently remains active until the run settles. After the questionnaire, `handleDecisionMessageEnd` removes later tool calls and changes `toolUse` to `stop`. The `tool_call` guard also rejects non-questionnaire calls. Changing only one guard would leave the other in effect.

In the `pi-continuity` case, review redirected `WAIT_USER` to a question. After “Both slices”, Pi displayed three skill reads and a task update, but the stored assistant reply contained only text. The next successful tools belonged to a different run. The regression must check the original run, not eventual progress.

## Goals / Non-Goals

**Goals:** End the temporary tool restriction at the first trustworthy answer boundary. Keep the normal agent responsible for interpreting the reply. Preserve existing ownership, replay protection and pre-answer batch checks.

**Non-Goals:** Do not classify consent from keywords, build an approval ledger, change how questions are selected, change manual unlock or fix all abandoned Pi previews. Do not alter the questionnaire tool, Pi or `pi-continuity`.

## Decisions

### 1. Observe the completed questionnaire turn, not the end of the run

Use Pi's public `turn_end` for the turn that dispatched the questionnaire. It exposes the assistant call and finalized tool results after the batch and before the next model response. This is earlier than `agent_settled`, but later than `tool_result`, where another extension can still change the result. Observe the boundary without returning a continuation request or modifying entries.

Keep the existing whole-batch check and one-call dispatch guard. Match the current main claim, session, exchange, attempt and running handoff. Require the one admitted top-level questionnaire call and its one finalized result to match the recorded call ID and tool name. An aborted, failed, cancelled or superseded operation cannot release a handoff. Do not find answers by scanning historical messages.

```text
restricted -- single questionnaire dispatched --> awaiting result
     |                                                |
     +-- mixed batch: reject all                      +-- valid reply --> ordinary handling
                                                      +-- no valid reply --> remain restricted
```

A failed or unanswered questionnaire does not reopen the single-call allowance. Ignore stale and duplicate events. Keep existing settlement, session replacement and user takeover cleanup.

### 2. Validate answer evidence, not its meaning

Use the live questionnaire's structured result. Require a successful result, explicit non-cancellation and one answered question. Accept a nonblank option or typed reply, or a nonempty set of valid multi-select choices even when free text is null. A typed or selected “No” is an answer. A cancelled dialog is not.

Check the question against the submitted single question. When presentation metadata is supplied, use the original question index and the actual presented wording: review can prepend an explanation. Reject conflicting indexes, unanswered markers, errors, empty presentations, empty selections without text, and ambiguous or malformed records. Support an unambiguous single question/answer pair without optional presentation metadata. A successful audit with no presented question can return `cancelled: false` and `answers: []`; it must not release anything. Do not parse response prose or count a note alone as an answer.

Treat the installed questionnaire provider's live result as the existing trust boundary. A matching result is evidence of a response, not proof of permission or a separate authentication mechanism. No new storage of answer text is needed.

### 3. Retire only the ask-only restriction

Make `ownedAsk()` stop returning the temporary restriction for that handoff once the answer qualifies. Both message filtering and tool admission then take the ordinary path. Preserve the rest of the run identity, earlier question deduplication, current lock and budget. Never replay the blocked batch, inject a user message, start a second run or force a tool call. A genuine stop stays a stop.

Update the fixed handoff reason in `src/runtime.ts` and the guidance in `src/watchdog-event.ts` together. Tell the agent to ask first, then evaluate the actual reply in the same run under existing instructions. The handoff never supplies consent. A refusal excludes the refused action; a clarification does not waive unrelated prerequisites. Do not weaken the initial decision or review eligibility checks.

## Risks / Trade-offs

- **An invalid answer could release ordinary tools.** Test wrong IDs, other sessions, mixed batches, late replies and non-answer receipts. Fail closed on missing or conflicting evidence.
- **A refusal could be misread as approval.** Test that “No” permits normal follow-up for allowed work, while the guidance preserves the refusal. The watchdog does not independently adjudicate model intent.
- **A later retry could hide the regression.** Check tool IDs, execution counts and results before the first run settles, with no extra watchdog dispatch. Verify preview completion separately in the TUI.

## Migration Plan

Ship the runtime and fixed guidance together. No stored session or configuration changes are needed. Do not reconstruct a live release from history. Reverting the extension restores the settlement-only restriction for new handoffs.
