## Context

`src/runtime.ts` starts a private decision after the main turn settles. The child receives the effective conversation and a bounded source view. `src/decision-protocol.ts` already asks whether work remains and whether permission still applies. `src/private-decision.ts` sends only an `unlock` candidate to stop review. In the incident, the initial decisions all chose ordinary continue: changing Jev's input would not have changed that path.

## Goals / Non-Goals

**Goal:** Resolve the conflict between an earlier instruction to proceed and the prerequisite the main assistant reports when it returns. Use the existing decision field `reason_content` to make the resolution inspectable.

**Non-goals:** Do not recognize OpenSpec commands by spelling, parse free-form reasons in the host, count empty turns, introduce a progress ledger, or send ordinary continues to Jev. Do not change who can authorize work.

## Decisions

1. **Ask about the reported prerequisite in the initial decision, before selecting an action.** Compare the action that would be repeated, the main assistant's stated obstacle, and the instruction or result that bears on it. If the same action is executable, explain why: for example, the user authorized that exact switch and no separate invocation is required. If the workflow actually requires an invocation that has not happened, a general instruction to finish the feature does not satisfy it. Rephrasing the same implementation step is not independent work.
2. **Use the current branch's existing evidence, not a second model or a new history format.** The assistant's reply is evidence of what prevented execution, not a user instruction. An automated recommendation can identify the disputed action but cannot authorize it. Keep native context, provenance, truncation notices, and existing size limits. Start with the shared decision guidance: the incident already exposed the relevant replies. Test the actual assembled input; do not infer from a shortened excerpt that a workflow has no restriction or resurrect records from before compaction.
3. **Keep the existing outcomes.** Choose ordinary continue for a supported action; use an eligible ask-only handoff for a specific question the user can answer there. If a distinct user action or channel is required and nothing independent can proceed, propose `unlock` with the effective user-wait reason and name the resume condition. Normal stop review may then run. This is not a request for the user to confirm the same scope twice.

## Risks / Trade-offs

- **A scripted test could pass while the private model still picks `WORK_REMAINS`.** Test both evidence assembly and model choice. Replay a sanitized pair of conversations through the initial private inquiry, varying the workflow's switch requirement while holding the task and the user's intent constant. Inspect the first decision *after* the reported blocker, before any stop review. Do not feed the expected verdict into that inquiry.
- **A conservative rule could stall valid work.** Include a control where the user's existing authorization suffices, and another where a text-only turn makes useful progress without reporting any blocker.
- **A model judgment is not a hard runtime guarantee.** Record the model and observed decisions separately from deterministic test results. A repeat without supporting evidence fails the replay; a prompt-string assertion or a later exhaustion notice does not count as success.

## Migration Plan

No settings, persisted data, or response schema change. Rollback restores the prior decision guidance; existing session histories remain readable.
