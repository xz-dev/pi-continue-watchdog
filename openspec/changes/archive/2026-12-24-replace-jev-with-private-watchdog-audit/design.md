## Context

See proposal.md. The observed GPG branch produced ten initial `continue` decisions, not ten rejected stops. The first fork saw the waiting statements. It proposed independent work instead of surfacing the dispute. The current review accepts a choice, supplies generic challenge text and skips a second review. Increasing retries alone would not change this incident.

## Goals / Non-Goals

**Goals:** Make disagreement explicit, preserve the main agent's stated grounds, and let only the host commit an outcome. Keep the existing `write` contract and reuse private inquiry support.

**Non-Goals:** No public response tool, main-agent handshake, parallel review providers, new permission source, task ledger or global retry setting. No changes to other audit plugins.

## Decisions

### One owner, separate histories

Capture the eligible main branch once. Start the Advocate as today. Lazily start the Auditor only for reviewable stops, from the same effective pre-decision anchor, not from the Advocate transcript. Inherit the selected model and existing thinking policy. Maintain separate child identities, temporary results and cancellation handles. Keep both alive across objections and dispose both on terminal handoff or invalidation. A fresh fork per objection loses history; sharing a transcript exposes internal prompts and compromises independent assessment.

Use the shared private inquiry machinery as in pi-audit-todo. Borrow bounded investigation and outcome validation from pi-audit-ask, not its public questionnaire. First prove the pinned runtime can retain both children and accept repeated same-child prompts. Do not assume the current single reconsideration hook suffices. If shared support is missing, block integration and obtain separate scope before changing dependencies outside this project.

### Transfer evidence, not control

The Advocate's first proposal represents explicit stopping grounds even when it sees an alternative. Identify the prior suggested action, the stated obstacle and any gap in its claimed scope. Do not invent an instruction or dependency. For an unexplained stop, ordinary authorized work may continue directly. Never treat an earlier continuation as user permission.

The Auditor reads the proposal and effective context. It may check task dependencies using bounded, explicitly permitted read-only lookups. Start with ten lookup rounds total per logical decision, shared across objections, not ten per attempt. Use only vetted local read operations within permitted scope, not arbitrary inherited tools or shell commands. Protect excluded content, credentials and private files. Denied or exhausted lookup access leaves a gap, not proof. Do not export the inherited conversation as a separate evidence packet.

Use a separate guarded result file for the Auditor. Validate a bounded `verdict` and nonempty `reason`, retaining the existing special question-only disposition and its host checks. A rejection must identify the disputed claim and the specific counterevidence or missing link. Do not use a generic choice or expose raw tool output. Route an ordinary suggestion to continue as an objection, never a direct reviewer-authored work order.

### One rejection budget per genuine user-message cycle

The host owns a fixed counter alongside the two existing continuation counters, not in either fork. Start at zero for a new genuine user request. Do not reset on a new decision, changed dispute, progress, an automated message, callback wake, retry or concession. Use the existing trusted user-cycle boundary, not the role label of a message. Manual takeover still cancels automation. A late verdict cannot charge a replacement cycle. History is diagnostic, never authority to restart work.

The replay exposed why the count cannot live in a negotiation: ten successive concessions produced ten waiting replies and no work. The chosen rule also counts unrelated disputes. It trades some autonomy on long requests for a predictable bound without classifying similarity or progress. A continuation without a rejection costs no rejection unit; this is not a two-continuation limit.

1. A valid Advocate `continue` bypasses audit. Use its reason as guidance through normal guarded publication after settlement. Only actual continuation or callback commitment charges existing budgets.
2. With review enabled, send each valid `unlock` proposal to the Auditor. Acceptance returns the candidate to the host, not directly to the main agent. Disabled review retains the existing local path.
3. Validate the verdict and recheck ownership before charging. Count a reasoned rejection once by cycle, decision, proposal and round. For cumulative counts one and two, append the objection to the current Advocate as attributed, untrusted feedback. Repeat the original submission contract, resetting the result file. Return revised stops to the current Auditor. An authorized concession ends this negotiation but keeps every rejection charged, even if continuation delivery is deferred or rolled back.
4. At cumulative count three, end automation immediately before another Advocate reply, ordinary recovery, continuation or callback. Release the lock without claiming success or aborting Pi. Publish one human-only 3/3 notice with both final positions. A first-round rejection can be the third rejection of the cycle.

Keep the local round for session history and correlation. A negotiation starting with `r` rejections already charged has at most `3 - r` audit rounds if every proposal is rejected. The three format attempts per submission and ten evidence lookups per negotiation remain separate. Malformed, inconclusive, failed, duplicate, cancelled and stale submissions never increment the counter. No reset follows tool use or an accepted proposal. No extra model call is needed.

## Risks / Trade-offs

- Two private sessions increase latency and spending. Create the Auditor lazily, reuse histories and measure calls separately. Cache hits are not required.
- Full effective context is broader than the old ten-loop packet. Preserve native exclusions and isolate all evidence from public history except sanitized final summaries.
- A branch change during investigation can invalidate both roles. Fence before each dispatch, result and publication. Revoke authority before draining either child.
- A proxy can misrepresent the main agent. Test the first disposition and actual feedback with the recorded branch, not just a synthetic review response.

## Migration Plan

Capture baseline behavior before removing JEV. Require the existing paired task replays and independent non-task compatibility gate, plus the GPG regression, before cutover. Replace the backend in one release; keep `unlockReviewEnabled` and historical records readable. Do not uninstall JEV or migrate credentials. Roll back by restoring the previous package and its pinned dependencies after draining active work; never replay a pending negotiation. Document that the previous version again expects JEV for enabled review.
