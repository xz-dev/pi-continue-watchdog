# Behavior contract — pi-continue-watchdog

**Authority:** the [main OpenSpec specifications](../openspec/specs/) include the synchronized private-fork requirements. The [archived change](../openspec/changes/archive/2026-10-19-isolate-watchdog-decisions-in-private-fork/) records the replacement of active main-session inquiry/`cw` transport. This document consolidates that transport with still-valid watchdog behavior; verification, post-publication user feedback and the acknowledged historical process gap are distinguished in the [archive ledger](../openspec/changes/archive/2026-10-19-isolate-watchdog-decisions-in-private-fork/verification.md).

**Baseline:** Pi >=1.3.0, Node.js >=22.19.0; development/test Pi SDK/TUI pinned to `1.3.0`. English public documentation, configuration, prompts, labels and diagnostics; BSD-3-Clause license.

## Goal and scope

Keep the agent working until requested work is complete or a genuine boundary requires stopping. Successful ordinary settlement alone must not unlock a locked cycle. After qualified aggregate idle, ask the current model privately for `CONTINUE`, `BLOCKED` or `DONE`. The host chooses the effect without a main-model rewrite.

Preserve observable behavior, not obsolete mechanisms. The current transport must:

- create a private Advocate and, for enabled stop review, an independent Auditor using the parent's selected provider/model and the parent's thinking level capped by `decisionThinkingCap`;
- accept a decision only from the host-designated JSON file, initialized to `{}` before each response;
- allow one completed model response and its admitted write per attempt, with no automatic post-tool response;
- keep corrections and objections in each role's own session;
- keep the main session selected and responsive while awaiting a terminal outcome;
- expose no watchdog result function or public subagent/orchestration surface;
- preserve ownership, source currentness, cancellation, durable receipts/rollback, shared callback budget, context isolation and history-only recovery.

The watchdog must not register `cw`, `unlock_continue_watchdog` or another result-function alias. Ordinary tool calls never submit watchdog decisions. Old local-context consumption, main-query dispatch and decision takeover replay are not current authorization rules. Legacy parsers/folds remain read-only compatibility, not a second live transport. There is no fallback to the retired path after private execution failure.

Out of scope: moving ordinary work into the child, durable locks, public orchestration APIs, arbitrary child filesystem access, new retry/poll settings, global Pi upgrades, guaranteed provider cache reuse, an OS sandbox against trusted code or a replacement review service.

## Public surface

| Surface | Required behavior |
| --- | --- |
| `/lock-continue-watchdog` | Full silent cleanup, then fresh cycle; one final `Continue watchdog locked` notification |
| `/unlock-continue-watchdog [reason]` | Human unlock; optional untyped reason, trimmed and truncated to 500 Unicode code points |
| `/status-continue-watchdog` | Read-only explanation of trigger/waiting state |
| `/continue-timeline` | Read-only key events on the active branch, including readable legacy history |
| `unlockShortcut` | `alt+u` by default; `false` disables it |
| Idle interrupt | When Pi provides `onIdleInterrupt`, the user's `app.interrupt` binding cancels a pending private decision and records `user cancel`. Stock Pi without the hook keeps manual unlock and settlement abort |
| Private dependency | Bundled runner; no required public pi-subagents installation or user agent profile |
| Public decision/orchestration tools | None added by the watchdog; independently installed extensions retain their own surfaces |

Human reasonless unlock notifies `Continue watchdog unlocked`. A nonblank human reason adds one muted UI-only `Continue watchdog unlocked · <reason>` entry, without typed AI reason fields. Main terminal error notifies `Continue watchdog unlocked · run ended in error` and records `Continue watchdog unlocked · run ended in error (automatic unlock)` to distinguish it from a manual unlock. No human unlock or abort emits `user-ready`.

## Ownership and aggregate idle

1. Observe every extension-loaded same-process attachment and every authenticated watchdog-loaded child Pi process that joined the inherited domain. Do not claim coverage for sessions without the extension/declaration or before activity registration.
2. Elect one root-process main: prefer UI-bound attachment; otherwise first-bound headless attachment is best-effort main. Other attachments report activity only. Only the exact elected root main owns decisions, config, controller and publication.
3. Query live public `ctx.isIdle()` at relevant events. Event labels never imply busy/idle. Native retries, auto-compaction retries and queued continuations remain busy as Pi defines them. When Pi provides both `ctx.getSessionActivity()` and `ctx.onSessionActivityChange()`, also require an idle phase and zero active ordinary and long-turn tasks. A failed read cannot establish idle. Background compaction alone adds no blocker. Hosts without the pair keep foreground-only checks and cannot detect detached tasks through this interface.
4. Replace the candidate event-loop timer on every relevant observation/report, including equal idle reports. Each eligible candidate waits a full fixed **10,000 ms**. Cleared/already-queued callbacks are inert by identity.
5. At expiry, recheck current owner, cycle/generation, empty busy-child set, no pending messages, fresh main idle and process-domain confirmation. A failed confirm waits for a later real observation; no self-rearming poll or stale-timeout inference is allowed.
6. Open at most one decision when locked, with budget remaining, not callback-suspended or decision-failed, and no current decision. Private generation/write/settlement is tracked directly, not as external work that cancels itself or qualifies another inquiry.
7. Before any automatic effect commits, repeat current owner/source/cycle/external-activity/publication and idle guards after awaited or re-entrant boundaries. Manual controls and immediate main-abort/error handling retain their explicit paths.

`Working | 1 long-turn task` can coexist with an idle foreground. Running, awaiting renewal and stopping all count as active, even if the indicator is hidden. The watchdog does not start or commit automatic work, spend either allowance, enter `WAIT_CALLBACK` or emit `user-ready` merely to wait for Pi. Users may still take over or unlock. Terminal main errors unlock immediately; an otherwise eligible notification waits for aggregate idle and is discarded if superseded.

Pi owns result and renewal notices. Any intervening work invalidates the old inquiry deadline. A native completion turn must settle before the full ten seconds restart; a silent last-task termination needs no extra input. An activity notification is not a settlement, a human message or a verdict.

Authenticated process-domain behavior remains unchanged: root owns one loopback listener; business payload is `{agentId, idle}` and sender identity must match. `idle:false` adds a busy peer; `idle:true` or disconnect removes it. Connect alone is activity-neutral. Every accepted report/disconnect replaces the generation; fixed one-second reconnect immediately sends fresh live idle. Heartbeat disconnect counts the peer idle while disconnected, not completed. Initial declaration/authentication/transport failure is sanitized and terminal (exit 78), with bounded shutdown fallback. Never disclose capabilities, proofs or endpoint/declaration details. Final detach clears only resources/declarations still owned.

## Lock cycle, settlement and accounting

### Fresh cycle and unlock

Manual lock and actual genuine main-user **message start**, not queueing, must always:

1. capture the current owner claim;
2. assign unlocked and perform full non-notify cleanup of old timers, private operations, pending continuation/publication and review authority;
3. recheck ownership after cleanup;
4. assign fresh lock, reset attempts/exhaustion/decision state and reconcile idle.

Manual lock emits exactly one final lock notification; user auto-lock emits neither prerequisite-unlock nor lock notification. Same-state commands do not bypass cleanup. Child user messages do not reset main. An ordinary current-main `agent_start` ensures a lock; an already locked cycle preserves its accounting. A continuation already handed to Pi before manual unlock does not reacquire the lock on that run's start, retry or tool follow-up. New user work and an explicit lock still start a fresh cycle. Watchdog continuation starts do not reset themselves.

Unlock assigns `locked=false` before cleanup and preserves attempt/exhaustion accounting; only a fresh cycle resets it. Manual unlock stops watchdog automation only. It does not abort a main run Pi has accepted, rewrite that run, or relock it. Actual main abort, as Pi reports via canonical `stopReason: "aborted"`, unlocks reasonlessly once when the watchdog is still locked, without guessing keyboard intent or why a child stopped. A native abort after manual unlock stays aborted and does not record a second unlock. Terminal ordinary main `stopReason: "error"`, after native retries are exhausted, unlocks immediately with distinct error presentation: no idle fence, inquiry or continuation. Successful ordinary settlement stays locked and enters the normal idle fence.

For exact watchdog-owned main continuation aborts, keep aborted state while suppressing finalized internal abort residue as supported; ordinary user abort presentation remains unchanged. That quieting is separate from manual unlock: unlock does not abort the run or consume a later real abort. Earlier streaming notices may briefly appear. Quiet display is not successful completion and must not alter unrelated host queues/dispatch. Arbitrary private-child cancellation is not evidence of main abort.

### Settlement and acceptance examples

| Observation | Required result |
| --- | --- |
| Successful main settlement and ten seconds of qualified idle | One private assessment if locked, eligible and not suspended. No recursive assessment of the decision itself. |
| Main abort or terminal main error after provider retries | Immediate unlock under the existing abort or error rules. No inquiry. |
| `CONTINUE` with a concrete authorized step | Publish once through the ordinary handoff. No stop review. |
| `DONE` with delivered results | Review when enabled, then unlock if the claim and host checks hold. |
| User `BLOCKED` on credentials or permission | Preserve the user boundary. A permitted unresolved question alone can use the ask-only path. |
| Dependency `BLOCKED` on a live task with an exact verified route | After applicable review, the host can suspend once if the callback policy permits it. |
| Worker launch succeeded but the runner failed before starting work | No CI lookup, suspension or generic retry. Identify the failure and unfinished work. Only a specific authorized alternative can proceed. |
| Unverified or lost route, unknown reference or unchanged failed check | Without a new safe action, report an incomplete pause and resume condition. Never promise a wake. |
| Result arrives before commitment or while a native parent turn starts | Cancel the obsolete proposal and do not charge a wait. Never race native delivery with another turn. |
| A notice names the same run but the instance or branch receipt changes before parent start | Do not resume the old wait or reset either counter. Report unverified delivery once when idle. |

A child result, an observed process exit and an ordinary parent start are distinct. Producer delivery and current ownership are environmental assumptions, not facts proved by a model verdict. A held or display-only notice does not count as parent work. A terminal prerequisite does not establish overall delivery or confer authority.

### Continuation ledgers

| Final accepted effect | Primary (`maxContinue`) charge | Hard total charge | Next state |
| --- | --- | --- | --- |
| Durably published non-recovery `continue` | One unit | One unit | Ordinary work runs in main |
| Host-verified `WAIT_CALLBACK` suspension | One unit | One unit | Locked, callback-suspended |
| Durably published `WATCHDOG_RECOVERY` continuation | None | One unit | Ordinary recovery work runs in main |
| Any other `unlock` | None | None | Unlocked |
| Third invalid response in an inquiry | None | None | Locked, decision-failed; no automatic requests |
| Correction, review/reconsideration, stale/cancelled result or dispatch deferral | None | None | No invented accepted effect |

The default primary allowance is 10 units. The hard total ceiling is derived as exactly `3 * maxContinue` (30 by default) and has no separate setting. New inquiries and continuations stop when either ledger is exhausted. After the final continuation's ordinary work settles successfully, publish one exhaustion event and idle-gated `EXHAUSTED`; open no further inquiry. Fresh user work/manual lock resets both ledgers; manual unlock still works. A final-unit callback suspension keeps waiting and signals `WAIT_CALLBACK`, not `EXHAUSTED`, until callback work resumes and settles successfully. Error, abort, manual unlock and new-cycle precedence remain intact.

Keep format attempts (three per submission), local review rounds, cumulative rejections (three per user cycle), evidence calls, provider retries, primary units and total continuation units separate.

## Private full-fork contract

Create each role's child from the same qualified main source leaf. Capture owner, main session/source ancestry, lock/publication cycle, external-activity generation, selected provider/model and thinking. The child uses that provider/model and the captured main level lowered to `decisionThinkingCap` when it is higher (`off` < `minimal` < `low` < `medium` < `high` < `xhigh` < `max`; `inherit` disables the cap; unknown levels pass through). The cap is skipped when the lowercase `provider/id` contains a `decisionThinkingCapExclude` entry, or when the API is `anthropic-messages`/`openai-responses` without `compat.supportsMidConvoEffort === true`, or `azure-openai-responses`/`openai-codex-responses`, because a request-level effort change there invalidates the inherited prompt-cache prefix. Currency checks keep comparing the uncapped main level. Inherit the **full effective active-branch conversation**, system state and tool declarations, subject to native compaction, exclusions, legacy watchdog folding and provider compatibility. Append decision instructions and source supplement after inherited context.

Do not substitute raw JSONL, a recent-message suffix, pruned history, another model or silent fresh-context fallback. Unavailable full-fork input is an execution/setup failure: no fabricated decision, format response or continuation charge. Inherit required provider registrations without rerunning ambient parent extension factories. Disable ambient child extensions, user agent discovery/defaults, public subagent configuration, skills/context-file discovery and nested watchdogs.

Inherited tool declarations must remain distinct from executable child tools. The Advocate executes only its guarded stock file writer; the Auditor also has a restricted snapshot reader; parent shell/edit/delegation declarations grant no authority. Reuse a compatible inherited writer declaration where possible. If the provider needs a new declaration/checkpoint, represent that honestly without discarding inherited conversation or pretending an exact cache prefix. Do not promise byte-identical final provider requests or cache hits across serializers/third-party transformations.

The source leaf anchors ancestry rather than forbidding all later appends. Context-excluded owned audit/usage descendants are allowed; non-owned model-source changes, branch moves, session/lifecycle replacement, model/thinking changes and external-work invalidation revoke authority. Every actionable terminal result must still match the captured operation and current policy.

## File submission and response bounds

### Transient result channel

Allocate one uniquely owned, owner-private `/var/tmp/` directory per logical decision and one designated `decision.json`. Before each response attempt, wait for prior admitted writes to settle and reset the regular file to exactly `{}`. Never share paths between logical decisions or scan old directories for recovery.

Only one complete JSON object safely read from that file after normal settlement may supply a candidate. Prose, stdout, a tool result, another file or a claimed success cannot supply/repair it. No public/specialized result function is accepted. Temporary files are neither durable history nor authorization stores.

Preflight the **entire** assistant tool batch before effects. Admit at most one stock `write` to the exact resolved result path, with string path/content and current call authority. Reject ordinary work tools, delegation, shell, other paths, duplicate writes, mixed/unknown calls, malformed arguments and truncated batches before any effect. Enforce regular-file/no-symlink checks in the writer/read/reset path, not only in prompts. Do not narrow the main tool registry to implement this boundary.

### Single-response attempt

One attempt permits one completed assistant response plus its admitted result write. Let that write finish, then stop **before** the agent loop requests a tool-follow-up, acknowledgement or error-repair response. Rejected batches stop normally without dispatching suppressed calls; no per-call result is required. Admitted writes terminate on success/failure. A counter, prompt instruction, deprecated turn budget or racing abort alone is insufficient enforcement. Normal completion must not be labelled aborted.

At logical decision launch, resolve Pi's configured `retry.enabled` with the owning cwd, agent directory and project trust. Pass only that switch to the isolated child; do not copy settings, inherit parent-only classification/backoff rules or load ambient extensions. If enabled, Pi may retry eligible provider failures within the same pending prompt. Native retries neither start another attempt nor reset its result file, consume no correction or continuation budget, and produce no intermediate failure notice. This also applies to correction and reconsideration prompts. Read the result only after a current prompt settles successfully; a provider error that reaches terminal settlement is an execution failure. Existing child cancellation must interrupt retry backoff without aborting the main session or accepting a late result.

Provider transport recovery retains its own policy; one completed model response is not a guarantee of one network request. An inherited assistant reply or absent own terminal response cannot authorize reading an old file.

The [settled-attempt model](programming-thinking/official-pi-idle-inquiry.idea.lean) starts at the prompt boundary: `AttemptSafe` bounds logical requests and completed responses and requires a joined result before reading. Pi's internal retries occur before the modeled terminal boundary. The [takeover model](programming-thinking/watchdog-user-takeover.idea.lean) applies `revoked_for_every_interleaving` to callbacks after ownership is revoked, including any response that arrives after backoff was cancelled. Neither model claims to verify Pi's retry scheduler.

### Payload validation

Validate one private task assessment independently of the host's final effect:

- `action`: `CONTINUE`, `BLOCKED` or `DONE`, case-insensitive after trimming. Reject `unlock`, `wait` and model-supplied `reason_type`. Ignore unrelated extra fields; `wait_seconds` cannot schedule a wake.
- `blocker`: required only for `BLOCKED`. Use `user` or `dependency`. Only a dependency blocker can include a nonblank `dependency_ref`. A missing or unresolved reference cannot select a run. Only a continuation can request `ask_only: true`; reject contradictory controls and non-boolean flags.
- The host chooses a configured label from the appropriate list (`continueReasonTypes` or `reasonTypes`). Preserve the matched configured identity for revalidation; outcome representation is uppercase. Uppercase output does not create extra input aliases: configured `ß` admits `ß`, not `SS`.
- `reason_content`: string, trimmed, nonblank, at most **1000 Unicode code points**. The prompt's 500-code-point guidance is not a stricter acceptance limit.
- Accept either property order and existing extra fields. Do not coerce missing/non-string fields, truncate invalid reasons, impose new object policy, or parse XML/prose as a result. Membership in the other action's type list grants no authority.

Untouched `{}`, missing submission, malformed JSON and invalid decision fields count once as model-format errors. Concrete runner format diagnostics may replace generic missing-field errors. Host allocation/reset/read/write failure, terminal provider error, cancellation, stale ownership and absence of an own completed response are typed failures, not invented format attempts. An unreadable/non-regular file is an execution failure, never repaired by accepting prose or stale data.

### Same-child correction and terminal handoff

An inquiry permits three consumed response attempts: initial plus at most two corrections. On invalid format, append a safe concrete diagnostic and correction instruction to the same child, reset the file after writes settle, then authorize one new response. Do not return to the main model or create another fork for correction. Do not copy raw invalid payloads to parent history.

After the third invalid response, settle once as decision-failed without a fourth response or continuation unit. Stay locked, stop automatic requests for that cycle, publish one canonical failure event and make `DECISION_FAILED` eligible under terminal idle/ownership rules. Manual unlock and fresh-cycle recovery remain available.

The outer private operation remains pending through corrections and optional review. It returns only a terminal normalized decision, decision-failed, cancellation or execution failure. Safe audit/review callbacks are internal, not intermediate decisions returned to main. The parent revalidates currentness and active reason policy before publication; no main-model confirmation/rewrite is allowed. Private execution failure reports no accepted outcome and abandons/unlocks through cleanup without an old-transport fallback or format charge.

## Optional AI-unlock review

`unlockReviewEnabled` defaults to `true`. The Advocate must represent an explicit stopping reason before substituting independent work. A valid `continue` bypasses audit. Review initial and revised stops privately, never manual cancellation or aborted work.

Only the first eligible stop in a negotiation can request advice from the loaded `pi-llm-as-jev` v2 service. Share only bounded, filtered task instructions and recent main replies. Skip unsafe or incomplete goals. Watchdog makes at most one `judge()` call; backend selection and any provider failover belong to the plugin. Missing, failed, timed-out, dropped, malformed, overflowing or inconclusive advice leaves the prompt unchanged and consumes no review or recovery allowance.

Ask only whether authorized progress is possible now. `YES` suggests an action is available. `NO` means none appears available, not that the request is complete. `UNKNOWN` and retired classifications abstain. Exclude dependency observations and references, raw tool results and all private exchanges.

Place a usable label in one `IMPORTANT` sentence after the serialized proposal, immediately before the runtime result-file marker. Ask the Auditor to give it significant weight and decide independently from evidence and user instructions. Never repeat the sentence on corrections or revised stops. Do not inject it into the Advocate or main conversation. It cannot authorize work, cause a rejection or replace a missing Auditor verdict.

Both forks inherit the same effective branch and retain their own history. The Auditor may use at most ten read-only lookups per negotiation. Only host-approved text snapshots are readable. Keep credentials, raw lookup content and private paths out of feedback and notices. The Auditor submits a verdict and a nonempty reason of at most 1000 Unicode code points. Missing evidence is not proof.

| Review result | Required effect |
| --- | --- |
| `accept` | Apply normal authorization, ownership and wake checks. |
| `reject` | Count one current proposal once. Return the specific objection to the Advocate on counts one and two. On count three unlock, show one human-only disagreement notice and stop without another response or recovery. |
| `ask_only` | Apply the existing host question guard. Do not grant permission. |
| `insufficient_evidence` or technical failure | Report incomplete review separately from rejection. Preserve real credential boundaries and verified waits; allow bounded recovery only when eligible. |

Only a new genuine user message replenishes the rejection allowance. Different disputes, concessions, progress, retries, publication rollback and callback wakes do not replenish it. Rejections do not consume continuation units. This bounds rejected stops, not all possible work.

Manual unlock, takeover, abort, branch/session replacement, shutdown and currentness loss cancel review immediately; late answers cannot publish, relock or charge. Append versioned review outcome, role IDs, local round, cumulative rejections and known terminal-response usage to native JSONL best-effort; optional append failure is bounded diagnostic-only and never changes accepted effects. Reopen reads history and resumes no review. Review is a second opinion, not proof of completion or a fix for false continuations. The Auditor checks whether the prerequisite blocks the requested work, not whether a callback is registered. Only the host verifies the route.

An initial private continue can carry the optional `ask_only: true` intent when the main reply already expressed a still-needed clarification or approval in prose. Unlock review can select the same intent instead of accepting a proposed stop. A statement requesting permission counts even without a question mark. Neither result grants permission or invokes a tool directly. The host checks live main-session questionnaire availability, current authority and source evidence before spending one ordinary continuation unit on an attributed handoff. It does not re-ask an existing or resolved question under unchanged user inputs. Real external actions and user stops keep their existing paths.

Only the exact owned ask-only run may execute its single `ask_user_question` call; a mixed or repeated batch executes nothing, and a later answer cannot revive it. The restriction ends early only at the admitted call's own Pi `turn_end`, when that one finalized top-level result is successful, explicitly not cancelled and carries one substantive human response to the exact dispatched question: a nonblank option or typed reply, or a nonempty set of valid multi-select choices. When the provider reports presentation metadata, the original question index and the actually presented wording (review may prepend an explanation) must match. A typed or selected "No" is an answer. Cancellation, tool errors, provider error codes, empty or skipped questions, notes alone, an audit with no presented question, conflicting indexes, and results from another call, question, session or retired handoff do not release it; a failed questionnaire does not reopen the single-call allowance. The watchdog validates evidence, not meaning, and never scans history for answers.

Release lifts only the questionnaire filter for the rest of that main run, before the next model response: later calls keep their IDs and run once under Pi's normal rules, and the reply is no longer rewritten into a text-only stop. Release does not change the lock, spend a unit, publish a watchdog outcome, emit a hook, start a turn, require settlement or idle, or force the model to continue; duplicate observations are inert. Without a qualifying answer, settlement, takeover, native abort and session replacement still retire the handoff without leaking restrictions to later runs. The fixed handoff tells the main agent to ask first and then evaluate the actual answer in the same run under the user's current scope and existing permission and workflow rules. A questionnaire reply, including a refusal, is not approval by itself: a refusal excludes the refused action and is not re-asked, and an answer does not satisfy a separate required approval or workflow invocation.

## Ordinary recovery from a watchdog failure

A settled private execution or format failure, or a required review with no usable stopping basis, can hand off current unfinished authorized work to the main session. No model-authored task snapshot or inferred obligation is a precondition. A trusted message identifies the speaker, not a next action. Initial failure recovery requires a current explicit verification or resume instruction; a prior accepted handoff may carry an uninterrupted live cycle forward. An explicit hold survives a neutral follow-up. When no safe next step can be established, show an incomplete pause instead of treating review failure as permission to start work. This is an extension-attributed ordinary continuation, not an invented child verdict or another request in the failed child. Its durable receipt spends one hard-total unit and no primary `maxContinue` unit. Three consecutive confirmed recovery turns are the independent ceiling and can stop recovery before the hard total ceiling; the hard total is a cap, not a guarantee. A non-fallback outcome resets the streak only when that outcome becomes effective; for a continuation, that boundary is durable publication. It never resets either ledger. Native retries, duplicate settlement and task-record revision do not reset it. User stop, permission boundaries and independently verified waits still take priority.

Bind the selected GitHub Actions run from a trusted user URL or attributable CLI/REST JSON in a trusted project. Check the origin when the user did not identify the run. Pin the known head, including the first verified pending revision. Never infer delivery from a terminal result. Authentication is a user boundary, not a request to retry.

A failed lookup is not a technical decision failure. A current verification request and a recorded revision can justify one comparison against retained evidence. Count it at durable publication, not on send. The same source, revision, state and check cannot generate a second recovery because of a paraphrase, resumption message or fresh decision ID. Changed evidence or a distinct authorized action remains eligible. An unbound blocker cannot generate a generic verification turn.

## Cancellation and foreground responsiveness

Keep the main session selected and UI/event loop responsive while the private operation waits. Do not block a main lifecycle handler until child completion. The active decision prevents concurrent duplicate inquiries; the private child is not an ordinary watchdog-loaded external attachment.

Revoke result authority before awaiting cancellation/disposal on manual unlock, Pi's idle interrupt, genuine takeover, ownership loss, source/session/branch or lifecycle replacement, shutdown and external-work invalidation. Cancel only the exact private child handle. When the host exposes `ctx.ui.onIdleInterrupt` (xz-dev/pi, `patch/idle-interrupt-hook`), subscribe to it and cancel a pending private decision when Pi delivers `app.interrupt` to the focused main editor while the agent is idle. Follow that binding as Pi resolved it; do not read keybindings or sniff Escape. Record one human unlock reason `user cancel`. Return a handled result only when a decision was cancelled, so an idle interrupt with nothing pending leaves Pi's double-press default. Unsubscribe on session shutdown and reload. A host without the function keeps manual unlock (default Alt+U or `/unlock-continue-watchdog`) for stopping watchdog automation, and Pi's own interrupt for stopping a main run. It must not throw. Overlay dismissal and any input Pi does not deliver through the hook leave the decision running. Do not abort the main run from this path. An owned continuation that Pi actually aborts still unlocks at settlement. User takeover passes complete text/images through normal Pi handling; do not capture/reissue private-decision steering or inspect/copy/replay host-private queues. Parent abort must not cancel an unrelated main run. Drain/cancel admitted writes before resource cleanup or any subsequent attempt can reuse authority. Recheck currentness after cleanup and before an actionable return.

Late writes, reviews, repeated terminal callbacks and cleanup cannot affect a later cycle. Preserve the bounded status when real external subagent activity invalidates an already-submitted check; pre-submission invalidation is silent.

Ordinary continuation cancellation remains separate and main-run-correlated. Manual unlock cancels a continuation only before it is submitted to Pi. Once Pi has accepted it, the run, its tools and its replies continue; unlock does not abort, rewrite or relock that work. A genuine user/foreign start or an explicit lock starts a fresh cycle. Timing or lock-state inference never adopts an ordinary run. Cancellation cannot undo completed tool effects or guarantee termination of detached work that no longer honors the run signal.

## Callback suspension

Only the host may commit `WAIT_CALLBACK`. It requires the configured built-in label, no independent authorized work, an attributable active dependency and a verified live delivery route for the owning parent, including failure. A launch receipt, a model's prediction or a subscription to general activity cannot establish that route. A committed suspension must:

- retain lock, close decision, spend one primary unit and one hard-total unit, and set callback suspension;
- arm no timer, poll or fabricated wake;
- ignore elapsed time, later idle observations, notice-only messages, status updates and unrelated child activity for resumption;
- persist one quiet human-only `Continue watchdog waiting for callback (lock retained) · WAIT_CALLBACK · <reason>` status;
- publish idle/owner-gated `user-ready` with `STOP_KIND=WAIT_CALLBACK`, normalized `REASON_TYPE`, trimmed `REASON` and no duration.

Both private roles receive at most eight local references for the current decision. Each is stable across corrections and revisions. The host selects only the cited reference. An unknown or expired reference never falls back to another job. On a local v3 single-run launch, require a matching session, owner, tool call, branch receipt, runner instance and direct child handle. Read only the fixed status sidecar. If no exact exit route is available, pause unlocked without a wake promise. On failure state what is missing and how to resume.

A pre-commit result costs no suspension unit. A queued parent notification has precedence, but an announcement or display-only message is not a start. If delivery remains unverified at idle, retire the route and pause. A matching late native parent start in the same live scope keeps the paid counters. Takeover, manual unlock and source replacement clear this association.

Actual ordinary main work resumes the **same cycle** without spending/replenishing units; after settlement, the ordinary fence applies. Private control/review/publication traffic cannot resume it. A callback starting before commit retires the stale verdict; starting before signal publication retires the signal. Manual unlock, abort/error unlock, new genuine user work and lifecycle replacement retain precedence. Custom types and all other unlock types still unlock.

Known extension-injected user-role wakes use a fixed, non-configurable exact whole-text list: pi-subagents parent wake (full text in `src/auto-lock.ts`) and pi-intercom `New intercom message above.` They count as callback work, not genuine takeover/fresh-cycle input. No trimming, case folding, fuzzy or prefix matching; extra text/images count as genuine user work. Dynamic/changed producer prompts remain a known gap. Neither optional producer is a required dependency.

Legacy `WAIT_CALLBACK` unlocks keep their historical unlock meaning; wait/completed-wait records remain readable. History restores no suspension, lock, unit, timer, signal or file authority. Retired timed `wait` and `watchdog-waiting` emissions must not return.

## Durable outcomes and semantic hooks

### Continuation

Publish one immutable attributed body for human history and model context:

```text
Continue watchdog · continue · <TYPE> · <RFC3339 timestamp>
...
Suggested next step: <reason>
```

For ordinary continuations, treat the suggested step as a starting point, not a limit. After each step or callback, pursue the remaining authorized results without waiting for another reminder. Continue independent tasks when one is blocked and run them in parallel when appropriate. A question-only handoff does not include this ordinary-work guidance.

In ordinary continuations, embed the effective `continuePrompt` verbatim. Include the accepted normalized reason fields, a delivery check across all requests, and the user boundary. Identify extension origin and deny being user request, approval, confirmation, consent or authorization. Permit only previously requested/authorized work; a future command mentioned in a report is not new permission. Reason content is model-generated control reference, not an ordinary deliverable.

Use the same canonical body in history/model context, once in active-branch order, with runtime-authored milliseconds and numeric UTC offset. No separately reconstructed model-only outcome list. Provider-facing custom-message role does not turn it into human approval. Ordinary continuation executes in main only after guarded publication; no acknowledgement-only request is added.

A void send return or `message_start` does not prove persistence. Require a new correlated public branch receipt under current ownership. Confirmed absent/rejected continuation publication can roll back its exact charged unit or units by outcome class and authorize no hook/work. An unreadable receipt is uncertainty: retain it, do not duplicate-send, refund or publish a hook. Later eligible observations may resolve/retry confirmed absence while preserving frozen metadata. Reset/cancellation/ownership loss retires authority. This contract does not claim every publication interleaving has been verified.

### Unlock, callback and terminal states

AI unlock assigns unlocked before cleanup and persists a remove-only cleanup fold plus one canonical quiet gray UI-only status:

```text
Continue watchdog unlocked · <TYPE> · <reason>
```

No timestamp, box, disclaimer or model-bound unlock replacement. Both publication artifacts must be confirmed before terminal `AI_UNLOCK` becomes eligible. Missing/unreadable receipts leave it unlocked without an acknowledgement turn; optional audit failure cannot relock it. Callback status remains distinct and lock-retaining. Every committed pause or stop, including a forced one, must give a human-readable reason and the actual lock state on its owning timeline. A user-input pause can be unlocked; it must identify the needed action, not imply an automatic wake. Duplicate callbacks or an old branch record cannot create a status for a transition that never happened. A continuation has only its ordinary agent-directed body, not an extra toast or mirrored status. Terminal diagnostics start no work turn and confirmed publication remains a prerequisite for terminal hooks.

Publish best-effort plain-data envelopes on `pi:semantic-hook:v1`, without depending on a notification consumer:

| Name | Values / gate |
| --- | --- |
| `watchdog-continued` | `REASON_TYPE`, `REASON`; after durable continuation receipt and current guards |
| `user-ready` / `AI_UNLOCK` | `STOP_KIND`, typed reason; after quiet unlock/fold receipts and terminal aggregate idle |
| `user-ready` / `WAIT_CALLBACK` | `STOP_KIND`, typed reason, no duration; lock retained, pending signal retired on resumed work |
| `user-ready` / `ERROR_UNLOCK` | `STOP_KIND` only; terminal ordinary main error unlock |
| `user-ready` / `EXHAUSTED` | `STOP_KIND` only; final unit's ordinary work settled, not suspended |
| `user-ready` / `DECISION_FAILED` | `STOP_KIND` only; third invalid response, locked terminal state |

No terminal hook for manual unlock, actual abort, cancelled/stale work, initial unlocked idle, an in-flight continuation or intermediate/pending state. Repeated settled/reconcile cannot duplicate a terminal epoch. Hook delivery is current-listener-only, without consumer acknowledgement/retry/replay; producer receipt handling is distinct.

## Context, delivery and read-only history

### Decision assistance and delivery boundary

Append a provenance-labelled source supplement of at most 8,000 Unicode code points including labels/footer, at most 1,600 per excerpt including elision. Latest user/reply and two recent tool results lead; earlier requests/deliveries precede derived summaries/automation. Omissions are explicit, never proof of missing delivery. Native bash conversion preserves context exclusion and cancellation/exit/truncation qualifiers. Excluded commands/output/source IDs do not enter the supplement metadata.

Keep the full native effective context alongside this supplement. Guidance requests a concise delivery assessment in `reason_content`, with either JSON field order valid. Answers, reports, results and questions belong in ordinary replies already delivered; a control reason/file never substitutes for a missing deliverable. Earlier delivery and unchanged permission remain relevant. Add no new confirmation word, checklist, reviewer request or user acceptance gate.

If a main assistant reply says a prerequisite blocked an action directed by an earlier watchdog continuation, the next initial decision must assess that prerequisite before repeating the action. Its `reason_content` must identify what already satisfies the prerequisite or makes it inapplicable, or name what is still required. Existing permission can settle a redundant confirmation, but cannot replace a separate workflow invocation the user must make. If the action is still blocked, preserve independent authorized work and the existing wait or eligible ask-only paths. An empty reply or lack of tool use alone is not a blocker. This is decision guidance, not a new parser or a second review of ordinary continues.

### Parent isolation and associations

New private prompts, corrections, file paths, writer payloads, raw invalid output, thinking and partial child output must not enter main model conversation, visible transcript or native summary input. Only existing accepted outcome presentation and safe **context-excluded** versioned audit associations are permitted in main JSONL: source identities/view, logical decision, child/inquiry/response identifiers, normalized candidate or safe error category, optional review diagnostics and actual published-outcome association.

Audit entries are not public outcomes, execution gates or fallback authority. Optional persistence failure emits bounded diagnostics; it must not repeat model work, relock an accepted unlock, charge budget or substitute another storage system. Temporary files supply no durable evidence after operation cleanup.

### Legacy folding and recovery

Keep old inquiry/audit/fold/XML/function traffic readable without accepting it as a new submission. Apply exact-exchange read-only folding before ordinary requests and inherited child input. Project the host's native compaction preparation (history and split-turn prefix) and branch-summary preparation through the same semantics: remove finalized/invalidated owned internals and quiet unlock statuses, retain accepted continuations at host-selected positions and preserve unrelated entries. Keep host cut identity, file-operation evidence, summarizer/settings/cancellation and stored records untouched. Projection is idempotent and must not guess ownership from text, timestamps or object identity.

Do not rewrite historical session files, backfill shared events or erase exports, pre-existing summaries, user quotations or content another extension reintroduces. Missing/damaged correlation fails closed to avoid deleting genuine conversation. Native branch selection/compaction remains authoritative; do not resurrect discarded or sibling history.

Ancestry-aware association reads follow the host-selected active path. Sources precede their review on that path; inherited non-label identities survive native fork label recreation/re-chaining, with origin session as provenance only. Missing/unknown/incomplete records remain incomplete history, not a reason to restore operational authority or repeat permission questions. Preserve legacy unlock/fold association rules without treating them as the current private transport. Historical Pi `0.85.1` leaf-rewind limitations are not current `1.3.0` verification evidence.

Reload/new/resume/restart/shutdown restores **no** lock, owner claim, accepted budget, callback suspension, child, response allowance, review, timer, dispatch, staged action, old publication or result-file authority. Never scan temporary files for resumable decisions. Read native history and reapply legacy projections only.

## Defaults and trusted configuration

Merge built-ins < global `$PI_CODING_AGENT_DIR/pi-continue-watchdog.json` (normally `~/.pi/agent/pi-continue-watchdog.json`) < trusted `<cwd>/.pi/pi-continue-watchdog.json`, field by field. Ignore untrusted project config. Missing files are silent; invalid high-precedence values retain lower valid values with bounded diagnostics. Never rewrite files.

| Key | Default | Validation/meaning |
| --- | --- | --- |
| `maxContinue` | `10` | Safe integer 1–10; primary accepted non-recovery continue/callback units, not format/provider retries. The hard total continuation ceiling is always exactly `3 * maxContinue` and has no separate key |
| `decisionPrompt` | Text below | Nonblank, ≤16,384 Unicode code points; fixed file-result instructions appended |
| `continuePrompt` | `Continue until you deliver all requested results or no authorized work can proceed.` | Nonblank, ≤16,384 code points; embedded verbatim in continuation body |
| `reasonTypes` | `JOB_DONE`, `WAIT_USER`, `JOB_BLOCKED`, `WAIT_CALLBACK` | Valid configured list replaces defaults |
| `continueReasonTypes` | `WORK_REMAINS`, `VERIFYING` | Valid configured list replaces defaults |
| `unlockShortcut` | `alt+u` | Valid shortcut or `false` |
| `unlockReviewEnabled` | `true` | Optional private Auditor; incomplete review does not approve completion |
| `decisionThinkingCap` | `medium` | Exactly `inherit` or a Pi thinking level; caps only the private decision child |
| `decisionThinkingCapExclude` | `claude-3`, `claude-opus-4`, `claude-sonnet-4`, `claude-haiku-4`, `gpt-5`, `/o1`, `/o3`, `/o4-` | Trimmed nonblank strings, stored lowercase; substring of `provider/id` skips the cap; valid list (including `[]`) replaces defaults |
| `idleDelaySeconds` | `10` | Accepted compatibility key; runtime fence always ten seconds |

Exact default `decisionPrompt`:

```text
This is an automated continuation check from the pi-continue-watchdog extension, not a message or request from the user. It does not represent any decision by the user. Decide whether work should continue. Before deciding, check whether every task the user requested in this session is complete, including earlier requests and not only the latest one.
```

Reason-list entries are trimmed and nonblank without identifier regexes or artificial entry length/count caps. Map delivery to `JOB_DONE`, a human prerequisite to `WAIT_USER`, and a dependency to `JOB_BLOCKED`. Only a verified, configured suspension can use `WAIT_CALLBACK`. Prefer `WORK_REMAINS` for progress and `VERIFYING` for a host check. If absent, use the first allowed progress label or first opaque custom stop label in the corresponding family. Without a truthful label, unlock with an incomplete configuration diagnostic and spend nothing. Restore the previous package only after retiring live registrations. History never replays a stop.

`maxRetries` is removed, **not an alias**: report `maxRetries was removed and has no effect; use maxContinue instead`; never apply its value. `jevWaitCheck` reports a removed-key error without nested values/credentials and has no effect; other valid fields still load. The watchdog resolves no TypeSafe/OpenRouter credentials or shared environment changes; the private Auditor uses the parent provider registration.

## Packaging boundary and verification status

Consume the exact private runtime `private-inquiry-subagents-runtime` at pi-subagents `0.91.0` / `ada4dc147625ea31552940842c69357b9e1c5483` and its reviewed patch through the pinned shared `pi-extension-utils/private-inquiry` entry, declaring the same runtime spec directly so `allow-git=root` installs remain possible. Verify version and expected source hashes before patching. Refuse linked/shared runtime targets; atomically replace individual package-local files on new inodes, never patch a global public plugin or shared hardlink in place. Export only the unregistered instance-local runner; do not initialize public extension state. Packed artifacts must not require a developer checkout or a latest-network patch. Rollback is deliberate package-version rollback, never resumption of old private files or a runtime mode switch.

**Historical verification of the private-fork migration.** These results predate runtime-owned waits. Frozen-source `npm run check` passed lint, typecheck, **569 unit tests** and build. Full `npm run test:e2e` passed **62 cases** (43 packed, one cross-process, 18 native-summary), with no skips or cancellations and no change to the final source/test/package snapshot during the complete E2E gate. Real co-installation with public pi-subagents and foreign `cw` ownership passed. Four affected Lean files typechecked and ran on Lean `4.35.0`, with only accepted standard foundations. Four green controls became red under isolated violations of response bounds, same-child correction, stale-file rejection and registration isolation.

The earlier revision received independent semantic checks for the four Lean files, with the cancellation model's host-routing annotation and the merged presentation-only ownership laws rechecked and reread. Provider-only fresh readers performed only named-file reads and exact hash commands; transcripts, inputs, hashes and declared scope were independently checked. This confirms document meaning, not production refinement. Historical stock-Pi `1.3.0` PTY probes with exact `openai-api-extension/gpt-6-luna` passed the retired private-Escape listener, slash unlock, Alt+U and ordinary parent Escape after private cancellation. Those probes predate `onIdleInterrupt`. Current idle cancellation uses that hook when the host provides it, follows the user's `app.interrupt` binding, and records `user cancel`. Stock Pi without the method leaves the decision running until manual unlock (default Alt+U) or a settlement abort. Native abort of an owned continuation remains host-owned. Post-publication user feedback accepted the live behavior and requested archive, without claiming an exhaustive human scenario matrix. Task 3.1's original historical chronology is not claimed; retrospective correction-disabled red/current green proves current behavior. This live Git package updates `master` without tag/Release creation.

Automated gates cover real fork/context/provider inheritance, child/main identities and unchanged selection, registration isolation and public co-installation, the response/write boundary, same-child correction/reconsideration, guarded cancellation, stale-source/file rejection, callback/budget effects, receipts and legacy resume/summary isolation. They use deterministic local test providers. Human acceptance comes from the subsequent user feedback, not automated passes; the historical chronology gap remains an acknowledged archive exception.

Session/API isolation is not an OS sandbox. Full effective context does not certify arbitrary final provider transformations or cache hits. Review/tests/formal models do not prove natural-language completion, TypeScript refinement or every publication race. Cancellation cannot undo completed effects. These limits do not weaken the required source/currentness, execution, receipt, recovery or context-isolation behavior above.
