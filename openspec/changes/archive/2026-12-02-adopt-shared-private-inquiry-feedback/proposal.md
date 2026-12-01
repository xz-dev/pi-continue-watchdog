## Why

Continue already uses the shared file runner, but maintains its own correction template, private progress observer, and terminal diagnostic formatting. Adopt the common implementation without changing Continue's authority or retry economics.

## What Changes

- Use common typed rejection feedback, prompt composition, private lifecycle observations, and presentation formatting in Continue's existing file inquiry path.
- Preserve one whole attempt by default, host-configured native recovery, same-child corrections and consumer-authorized reconsideration, the existing watchdog row and semantic outputs, and the stricter provider/body disclosure policy.
- Do not change the legacy non-file path or introduce new dispatch, notifications, or continuation behavior.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `decision-response-contract`: Make file-protocol correction specific to the rejection while preserving the current retry and decision semantics.

## Impact

`src/private-decision.ts`, `src/decision-protocol.ts`, `src/runtime.ts`, widget/diagnostic wiring, package pins, and focused tests. Depends on the installable artifact owned by [`pi-extension-utils:share-private-inquiry-feedback`](https://github.com/xz-dev/pi-extension-utils/blob/main/openspec/changes/archive/2026-12-02-share-private-inquiry-feedback/proposal.md). This is the Continue leg of that change set; implementation is coordinated by its single-session plan.
