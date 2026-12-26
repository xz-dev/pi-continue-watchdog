## Context

See `proposal.md` for the motivation. `src/private-audit.ts` starts one Auditor lazily on the first valid stop, then reuses that session for revised stops. `pi-extension-utils` appends the result-file marker after the caller's prompt. This gives Watchdog a precise place for the opinion without changing either dependency.

## Goals / Non-Goals

**Goals:** Give the Auditor a prominent second opinion on whether work can proceed. Keep the existing review usable when the service is missing, slow or wrong.

**Non-Goals:** No new plugin API, settings, required install, direct provider access, voting, explanation requirement or extra review turn. Do not restore `jevWaitCheck` or the old JEV verdict path.

## Decisions

### Ask once, only when the Auditor is about to start

Use the existing in-process `pi-llm-as-jev:service` registry and v2 `judge()` contract. Discover it inside the first-stop path, not on extension load, Advocate start, prompt rendering or each reconsideration. A new negotiation can get a new opinion. No cache or cross-cycle handoff is needed.

Watchdog sends one choice question: *Given the user's request, permissions and observed progress, what remains possible now?* Distinguish `WORK_REMAINS` (an authorized step is available), `ASK_USER` (a user decision is needed), `WAIT_REQUIRED` (an external condition blocks progress), `TASK_COMPLETE` and `INSUFFICIENT_EVIDENCE` (abstain). Ask about the task rather than supplying the Advocate's argument for agreement.

Use the trusted goal and recent visible main replies from the qualified branch. Reuse the filtering in `src/unlock-review.ts` independently of questionnaire availability. It selects text for local use, not safe export by itself. Restrict the outgoing view to needed text, remove sensitive data and omit identifiers, tool payloads, private prompts and investigation snapshots. Use the existing review size bound and skip advice if filtering or size would lose the goal or its restrictions. Do not export the fork or rebuild the old review packet.

### Put one sentence last

Accept only a current, successful, non-overflowed, non-dropped choice from the known labels. Map it to a fixed sentence, never splice free-form service text or confidence into the prompt. For example:

> IMPORTANT: Give significant weight to the classifier's WORK_REMAINS assessment, but reach your own verdict from the evidence and the user's instructions.

Append this line **after** the serialized stop, not to the role prefix or before the proposal. It is the last text Watchdog supplies. Only the runtime's `<private_inquiry_result_file>` marker follows. Do not reorder that marker or claim control over provider serialization. The first opinion remains in the same Auditor's history; do not append it again to corrections or revised proposals. With no opinion, return the original prompt byte for byte.

### Failure means no opinion

Bound the entire advisory wait, including any plugin failover, with a short local deadline (initially 5 seconds) and the existing operation cancellation signal. Stop waiting even if a service ignores cancellation. On timeout, service error, abstention or invalid data, proceed with ordinary review if still current. On cancellation or loss of ownership, abandon the stale operation instead. Ignore late completions. No advice path writes a verdict, charges a budget or invokes recovery.

Use the service's selected backend, including non-Jev classifiers. Watchdog makes **at most one business call** and never dispatches its own fallback LLM. This is not a one-provider-call guarantee: the existing plugin can switch backends in automatic modes. Its existing `classifier` mode excludes the ordinary LLM backend. Watchdog neither changes that setting nor adds a call-level override.

## Risks / Trade-offs

- **A prominent label can bias the reviewer.** Test both directions of disagreement. Keep explicit user holds, evidence checks, the three-rejection ceiling and host authority unchanged.
- **Advice can cost time and disclose task text to a different provider.** Bound the wait and input, document the service boundary, and never require advice to complete review.
- **Old tests equate lookup with review authority.** Preserve zero lookups on bypass paths and the pre-change control. For an eligible review, distinguish an absent service from a call and verify the actual Auditor prompt and outcome.

## Migration Plan

Ship the Watchdog change without settings or history migration. Existing installations without a compatible service retain ordinary review. To roll back, restore the previous Watchdog revision; no plugin, credential or session changes need reversal.
