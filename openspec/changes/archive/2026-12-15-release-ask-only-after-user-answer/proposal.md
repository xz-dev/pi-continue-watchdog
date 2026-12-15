## Why

In the `pi-continuity` session, the user answered “Both slices”, but the watchdog still restricted the rest of that run to asking a question. The next tool calls appeared as gray previews, the stored reply ended as text only, and ordinary work resumed only after another watchdog decision.

## What Changes

- **BREAKING**: End `ask_only` when the current handoff receives a valid human answer to its own `ask_user_question`, rather than waiting for the main run to settle. Apply this rule whether the initial decision or unlock review requested the question.
- Let the main agent interpret the answer in the same run. An explicit refusal or clarification is an answer. Receiving one does not grant permission, override the user's scope or satisfy a separate approval requirement.
- Keep the single-question and whole-batch safeguards before the answer. Cancellation, failure, missing evidence and unrelated results do not release the restriction.
- Preserve Pi's normal handling of subsequent messages and tools. Do not force a stop, launch another turn, unlock the watchdog or spend another continuation unit to process the reply.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `decision-response-contract`: Define which answer ends the restriction, when ordinary work can resume and which authorization rules still apply.
- `watchdog-unlock-review`: Apply the same answer boundary to review-directed questions, including the `pi-continuity` regression.

## Impact

The shared handoff in `src/runtime.ts`, its guidance, the behavior contract, the unlock-review process model and focused runtime and packed Pi tests need to agree. No new tool, host patch, configuration, history migration or change to manual unlock is required.
