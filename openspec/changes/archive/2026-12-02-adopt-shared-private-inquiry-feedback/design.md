## Context

`src/private-decision.ts` already calls `runPrivateInquiry` with the existing file profile. It locally adapts progress and corrections; `src/runtime.ts` owns the decision cycle, context, status, failure notice, and optional review. See the [shared contract and rollout](https://github.com/xz-dev/pi-extension-utils/blob/main/openspec/changes/archive/2026-12-02-share-private-inquiry-feedback/design.md).

## Goals / Non-Goals

**Goals:** Remove duplicated feedback mechanics from the private file path; preserve all decision/cancellation and host behaviors.

**Non-goals:** Change the non-file path, expand tools, enable additional whole retries, or merge semantic reconsideration with format correction.

## Decisions

1. Feed library rejection types into a concise correction with Continue's effective action/reason fields and designated file. Keep `WAIT_CALLBACK`, validation, challenge follow-up, and publication local. Retain the old correction helper only where it is still needed by a distinct path.
2. Translate shared lifecycle and terminal diagnostic data into the attributes of the existing row and warning. Keep Continue's existing warning cadence and stricter exclusion of raw provider bodies. Retention evidence remains exact-child and human-only; no progress becomes model input or increments ordinary activity.
3. Retain one whole attempt, at most three format answers per inquiry, the one separately authorized reconsideration in the same child, and host-configured native retry. This preserves the existing charging rules instead of copying Reflect's defaults.

## Risks / Trade-offs

- **Status, lock or callback race** → Keep exact owner/cycle/inquiry checks in the adapter and test stale responses, same-child reconsideration and UI failure independently from decision authority.
- **Fidelity of progress model** → Reconcile and validate affected existing watchdog process models at apply time if shared observations alter their represented transitions; no Lean or application changes are part of this proposal.

## Migration Plan

After the shared candidate is proved in TODO and Reflect, the same implementer pins it here, rewires the file path and runs Continue-specific checks before moving to Ask. Revert this adapter and its pin together if needed.
