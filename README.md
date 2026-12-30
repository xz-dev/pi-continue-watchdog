# pi-continue-watchdog

Keep Pi working until work is complete or a real boundary requires stopping. After a locked cycle settles and remains idle for ten seconds, the watchdog asks the current model for a decision in a private full-fork session. Ordinary continuation work still runs in the main session.

Requires Pi **1.3.0 or later** and Node.js **22.19.0 or later**. Development and automated SDK tests target Pi `1.12.0`; CI also exercises installation on the standalone Pi `1.3.0` minimum. Pi `0.85.1` is not supported.

## Private decision transport

The watchdog embeds its own pinned `pi-subagents` runtime. You do **not** need to install the public pi-subagents extension. Loading the watchdog registers no `cw`, legacy unlock function, public subagent tools, delegation bridges, or agent catalog. Independently installed public extensions keep their own surfaces; the watchdog does not take over a foreign `cw`.

Each logical decision starts an Advocate fork. When review is enabled, the first proposed stop starts a separate Auditor from the same branch anchor. Each child owns a separate temporary result directory and inherits the main session's **full effective active-branch context**, system state and tool declarations, using the same selected provider/model. Its thinking level is the main session's level capped by `decisionThinkingCap` (default `medium`); the cap only lowers it, is skipped for cache-sensitive models (see below), and never changes the main session's level. Native compaction, exclusions, legacy watchdog folding and provider compatibility still apply. A bounded source supplement assists review; it does not replace the inherited conversation. Missing full-fork input is an execution failure, not permission to start with a suffix, another model or an empty conversation.

Inherited tool declarations are not execution permissions. The Advocate may execute only one guarded stock `write` call to its designated `decision.json` per response. Shell commands, delegation, ordinary work, other paths, duplicate writes and mixed batches are rejected before effects. The host initializes the file to exactly `{}` before every attempt and reads it only after the response and admitted write settle. Only this file supplies a decision; prose, stdout and tool results cannot substitute for it.

One attempt permits one completed model response and its admitted write, with **no automatic post-tool response**. Invalid formats receive at most two corrections in the **same child**: three responses per inquiry. A reasoned objection opens another inquiry in the same Advocate if the user cycle has remaining rejections. Revised stops return to the same Auditor. The outer operation stays pending throughout and returns only a terminal normalized decision, decision failure, cancellation or execution failure. No main-model confirmation or rewrite occurs.

**Provider retries.** Continue reads Pi's configured `retry.enabled` for the owning session when it opens a private decision, honoring global settings and trusted project overrides. If enabled, the child uses Pi's native retry policy within the same pending prompt, including during correction or reconsideration. It does not inherit the parent's retry tuning or `pi-retry` extension rules. Intermediate errors spend neither continuation ledger and do not trigger a notice; only a terminal error goes to the failure path. User takeover can cancel even during backoff. Provider/service transport retries are separate; one response is not a promise of one HTTP request.

Waiting is foreground and cancellable without blocking the event loop or changing the selected main session. User input follows normal Pi handling, without decision takeover replay. Manual unlock cancels the exact private child and unsent automation. It does not interrupt a main run, including one the watchdog already handed to Pi.

**Idle interrupt.** On a Pi that provides `ctx.ui.onIdleInterrupt` (the [xz-dev/pi](https://github.com/xz-dev/pi) fork, `patch/idle-interrupt-hook`), the user's `app.interrupt` keybinding cancels a pending private decision while that key reaches the main editor and the agent is idle. The extension follows the binding Pi already resolved. It does not read keybindings and does not sniff Escape, so an overlay, selector, autocomplete, or bash-mode exit keeps the key. The durable record is the human unlock reason `user cancel`. The handler reports the key handled only when a decision was actually cancelled; otherwise Pi's idle double-press behavior stays. Stock Pi without `onIdleInterrupt` keeps manual unlock (default Alt+U or `/unlock-continue-watchdog`) for stopping watchdog automation, and Pi's own interrupt for stopping a main run. Settlement of an actual main abort still unlocks when the watchdog was locked. A missing hook does not throw. Private prompts, corrections, thinking, file paths and tool payloads do not enter the main conversation or native summary input; safe context-excluded audit associations remain permitted.

**Failure evidence.** When a current private decision ends in an execution failure or exhausts its invalid-response corrections, the exact child's native session JSONL (under `forks/` beside the parent session file) is retained and one human-only warning names Continue, gives a bounded failure summary and shows the verified absolute path — or states that no session was created/evidence is unavailable. Success, corrected-invalid responses, cancellation, takeover, unlock and stale results produce no such notice. The retained file is local-only diagnostic evidence: it contains the inherited conversation and private exchanges, may include sensitive content, is never uploaded, has no automatic expiry or replay, and remains user-managed storage you may inspect or delete. The notice path stays out of prompts, outcome bodies, audit records and hooks; it grants no execution authority.

This is session/API isolation, **not an OS sandbox** against trusted same-process code. Full context inheritance does not guarantee byte-identical provider payloads or cache hits. See [architecture](docs/architecture.md) and the [behavior contract](docs/behavior-contract.md).

## Behavior

1. **Qualify aggregate idle.** One elected root controls the watchdog. Every extension-loaded same-process attachment and authenticated watchdog-loaded child process contributes live activity. Every relevant observation replaces the fixed ten-second fence, including repeated equal idle reports. At expiry, the root rechecks ownership, pending messages, live idle and the process-domain fence. Unobserved sessions are outside coverage. Private decision activity is tracked directly, not as external work that cancels itself.
2. **Start a lock cycle.** Real main user work and `/lock-continue-watchdog` silently clean old operational state before starting a fresh cycle. Any ordinary main `agent_start` ensures a lock without resetting an already locked cycle. A continuation already handed to Pi before manual unlock does not reacquire the lock when that same run starts, retries, or follows a tool. The next fresh lock waits for new user work or an explicit lock. Default `maxContinue` is 10. Ordinary successful settlement stays locked; terminal `stopReason: "error"` unlocks immediately after Pi retries end, and actual main abort keeps its immediate reasonless unlock.
3. **Ask privately before continuing.** With budget remaining, qualified idle opens one owned private decision. The result must still match the owner, session/source ancestry, cycle, selected model/thinking and external-activity generation before it can affect the main session. Context-excluded audit appends do not invalidate the decision against itself; non-owned source changes do. Cancelled, stale and setup/provider failures are not format errors or budget charges. Private execution failure reports that no outcome was accepted and unlocks through cleanup; it never falls back to the retired main-session transport.
4. **Assess progress, not the lock.** In the private result file, `action` is `CONTINUE`, `BLOCKED` or `DONE` (case-insensitive after trimming). Give the authorized next action, unmet prerequisite or delivery evidence in `reason_content` (nonblank, trimmed, at most 1000 Unicode code points; aim for 500). For `BLOCKED`, specify `blocker: "user"` or `blocker: "dependency"`. Only the latter can cite one `dependency_ref` from the current view. The host assigns the output label. The former `unlock` and `reason_type` are invalid in new submissions; historical records remain readable. No field schedules a timed wait. Three invalid responses exhaust the inquiry without a fourth attempt.
5. **Use two continuation ledgers.** Each accepted, durably published non-recovery continuation and each accepted `WAIT_CALLBACK` suspension consumes one primary `maxContinue` unit and one hard-total unit. `WATCHDOG_RECOVERY` continuations consume only the hard-total ledger, which is derived as exactly `3 * maxContinue` (30 by default) and has no separate setting. New inquiries and continuations stop when either ledger is exhausted. Actual unlock, corrections, review/reconsideration, stale results and deferrals consume neither ledger. Confirmed failed continuation publication can roll back its exact units; an unreadable receipt is not evidence of absence and must not cause a duplicate, refund or hook.
6. **Continue in main.** Publish one immutable timestamped body (`Continue watchdog · continue · <TYPE> · <timestamp>`, with `Suggested next step: <reason>`) for both human history and model context, then run ordinary main-session work. The suggested step is a starting point, not a limit. After each step or callback, the agent should continue all remaining authorized work, including independent tasks when another task is blocked. The message identifies the extension as source, denies being user approval and preserves already-granted permission. Durable publication and fresh ownership/activity checks precede hooks and continuation authority.
7. **Suspend only for a verified callback.** The host must confirm active work and a live delivery route for the exact dependency and parent. Only then can it commit `WAIT_CALLBACK` (when configured), retain the lock, spend one primary unit and one hard-total unit, and suspend automatic inquiries. No timer or poll is armed. Elapsed time, notice-only messages and unrelated child activity do not resume it. Actual ordinary main work resumes the same cycle without spending or replenishing units; its settlement uses the ordinary idle fence. A final-unit suspension signals `WAIT_CALLBACK`, not `EXHAUSTED`; exhaustion becomes eligible only after resumed callback work settles successfully. Manual unlock, abort/error unlock, new user work and lifecycle replacement retain precedence. Custom reason types keep their normal unlock meaning.
8. **Publish the host's outcome, not a private proposal.** A successful main turn qualifies for private assessment after the idle checks. A terminal main error or abort unlocks immediately. A failed dependency is not a failed main turn: report the unmet prerequisite or pursue a concrete authorized alternative. Actual AI unlock persists one quiet gray UI-only status (`Continue watchdog unlocked · <TYPE> · <reason>`), without timestamp, box or disclaimer. Callback suspension has its own quiet lock-retained status. Decision failure and exhaustion keep shared canonical bodies. Semantic hooks on `pi:semantic-hook:v1` remain ownership- and aggregate-idle-gated: `watchdog-continued` carries `REASON_TYPE` and `REASON`; `user-ready` uses `AI_UNLOCK`, `WAIT_CALLBACK`, `ERROR_UNLOCK`, `EXHAUSTED` or `DECISION_FAILED`. A callback that starts before its pending signal retires that signal. Manual unlock, abort and cancelled work stay silent. The retired `watchdog-waiting` hook is not emitted.
9. **Cancel exact owned work.** Takeover, manual unlock, Pi's idle interrupt (when `onIdleInterrupt` exists), source/session/branch replacement, ownership loss, external-work invalidation and shutdown revoke private result authority before cleanup. The idle interrupt follows the user's `app.interrupt` binding and records `user cancel`. Late files and review replies cannot act on a later cycle. Manual unlock stops watchdog automation only: it cancels private work and continuations not yet submitted, and it leaves a submitted main run, its tools and its replies running. It does not rewrite that run or relock it. Pi's native interrupt is what stops the main run. Cancellation cannot undo completed effects or guarantee termination of detached work.
10. **Recover history only.** Runtime locks, budgets, suspension, children, retries, timers and temporary-file authority are never restored. Legacy XML/function inquiry records, waits, folds and audits remain readable. Exact-exchange folding still removes old internals from ordinary requests and native compaction/branch-summary input while preserving accepted continuations. Legacy `WAIT_CALLBACK` unlock records keep their historical unlock meaning. Stored sessions are never rewritten; exports, existing summaries, user quotations and traffic reintroduced by other extensions are not erased.

### Decision evidence and history

Private inquiries append a provenance-labelled source view to the full effective conversation: at most 8,000 Unicode code points, with 1,600 per excerpt. Omissions are explicit, not evidence of missing delivery. Native bash conversion honors `excludeFromContext` and keeps cancellation, exit-status and truncation qualifiers for included records. Guidance asks for a concise delivery assessment in `reason_content`; that control reason never replaces an answer, report or question owed in ordinary replies.

Versioned context-excluded native JSONL entries associate source identities/view, child/inquiry/response identifiers, normalized candidates or safe error categories, optional review diagnostics and published outcomes. Temporary files are not durable history. Ancestry-aware historical reads preserve inherited non-label sources across forks without restoring authority. Missing or unknown associations remain incomplete history, with bounded diagnostics; optional audit failure is not another execution gate. Native branch selection and compaction remain authoritative. These storage/input properties do not prove that natural-language completion judgments are correct.

### Continue, pause or stop

The watchdog either continues authorized work, pauses with a resume condition, or ends the automatic cycle. A final stop is not proof that the job succeeded. Continue delivers one agent-directed message; that same message is what you see in the TUI. A committed pause or stop instead shows one human-readable reason and the resulting lock state. Waiting for user action can unlock; an owned callback wait retains the lock and names the expected wake.

The **review goal** is your request plus applicable explicit amendments and withdrawals, in order on the current branch. There is no `/goal` command to run and no model-authored checklist deciding whether work may proceed. Tool results, background completions and reviewer opinions cannot grant permission. Old branch task snapshots are history, not instructions to pause or restore a lock. If necessary user intent is unavailable after compaction, it is unknown rather than reconstructed from private or sibling history.

An automatic wake requires a current matching host registration. A tool handle, an assistant promise or a green CI result does not prove that a wake exists or authorize a release. When the next step really requires you, the pause names that step rather than polling or bypassing authentication.

### Dependency reports and migration

This change breaks the **private file format**, not your configuration or session files. Example for an unknown dependency:

```json
{"reason_content":"The Android build result is missing.","action":"BLOCKED","blocker":"dependency"}
```

If the private view identifies the build, copy its exact `dependency_ref` into that object. Never supply a path, run ID or previous decision's reference. The host can verify an identified GitHub Actions run or a direct local pi-subagents v3 runner. It needs the launch, branch receipt, current status and a live exit listener for that runner. A launch promise alone, an unsupported host or an unverified result produces an incomplete pause when no independent action remains. A startup failure is not a reason to rerun the worker or check unrelated CI.

Legacy `unlock` records remain history. To roll back, unlock the watchdog, let private operations drain and restore the previous package as a unit. No configuration rewrite, JSONL conversion or restoration of a pending wait is needed.

### Unlock review

Review is on by default (`unlockReviewEnabled: true`). The Advocate first represents an explicit stop and its grounds. The Auditor checks each `BLOCKED` or `DONE` claim against the evidence, including revised stops. An authorized `CONTINUE` goes directly through normal publication.

If `pi-llm-as-jev` v2 is already loaded, Watchdog asks for one opinion before the first audit in a negotiation. The plugin's provider can receive filtered user instructions and up to ten recent main replies, not private fork exchanges or tool results. The Auditor sees a usable classification as an **IMPORTANT** final note and still decides independently. Without the plugin, or if advice fails or takes more than five seconds, review proceeds without the note.

The optional question is whether a concrete authorized step can advance unfinished work now. `YES` suggests one exists. `NO` does not certify completion. `UNKNOWN`, retired labels and unusable replies add nothing. The service receives neither the dependency view nor the private proposal.

Watchdog does not retry classification or call a substitute LLM. The plugin can make additional provider attempts in automatic modes. Its `classifier` mode allows native classifiers other than Jev without switching to a chat LLM.

- **Evidence:** the Auditor inherits effective main context and can make up to ten read-only helper calls per negotiation. Only host-supplied snapshots are available, not arbitrary files. A trusted project can provide filtered task lines from an explicitly referenced `openspec/changes/<name>/tasks.md`.
- **Cost:** both roles use the selected model. The private role declaration can change the provider's system prefix and reduce cache reuse. Set `unlockReviewEnabled: false` to skip both the Auditor and classification.
- **Objections:** the first two rejections in a genuine user-message cycle return specific feedback to the Advocate. It can defend the stop or propose its own next step. Concessions, different disputes, progress, callback wakes and delivery rollback do not reset the count. A new genuine user message starts at zero.
- **Third rejection:** automatic work stops immediately. The lock is released and one human-only 3/3 notice shows the last disagreement. This is not task completion. Resume with a new user message.
- **Other outcomes:** the host verifies permissions, question eligibility and callback registration. Incomplete review is not approval or rejection. Existing bounded recovery applies only where permitted. Manual intervention or stale ownership cancels both children. History does not resume work.

Review is a second opinion on a proposed end to automatic work, not proof of completion or a source of authority.

When the main reply already asked you for a specific decision only in prose, the initial decision or review can instead hand off one ordinary continuation that asks it through `ask_user_question`. Until you answer, that run may issue only that single questionnaire; a mixed batch runs nothing. Once the questionnaire returns your actual answer (an option, typed reply or selection, including "No"), the restriction ends and the agent continues in the same run under your existing scope and permissions. Cancelling, a failed questionnaire or an empty result keeps the restriction until the run ends. Your answer is not blanket approval, and the release spends no budget and changes no lock.

### Callback wake messages

Pi public events cannot distinguish typed user-role messages from extension-injected ones. To avoid resetting the budget for known callback wakes, the watchdog recognizes a fixed, non-configurable exact whole-text list:

- the pi-subagents parent wake (`Inspect subagent updates above. Answer pending supervisor requests …`; full text in `src/auto-lock.ts`);
- the pi-intercom idle wake `New intercom message above.`

Matching performs no trimming, case folding, prefix or fuzzy comparison. Extra content, including images, makes the message genuine user work. Dynamic producer prompts and changed wake texts remain a known gap until this list is updated. Recognizing optional producers does not make their extensions required dependencies.

## Herdr

In an interactive Herdr pane, the elected Watchdog reports Pi state directly over the local Herdr socket. It uses the custom source `pi-continue-watchdog` so a process wrapper does not prevent detection. It supplies `pi --session` with the session path or ID for Herdr's restore feature. Quit releases the pane; reload and session switches do not.

**Remove the standalone `pi-herdr-extension` package and Herdr's managed Pi integration before starting Pi with this version.** Only one reporter should own the pane. Outside Herdr, nothing needs configuring.

The pane stays `working` across ordinary work, observed child work, the idle countdown, private review and continuation handoff, including the last paid turn. An interactive `herdr:blocked` prompt takes priority. When it clears, the pane reflects current work. A stopped cycle or passive callback wait with no other work reports `idle`, even if the lock remains. The ordinary Watchdog activity row still describes ordinary work only. Herdr delivery is best-effort and does not control execution.

## Configuration

Merge built-ins, global `$PI_CODING_AGENT_DIR/pi-continue-watchdog.json` (normally `~/.pi/agent/pi-continue-watchdog.json`), then trusted project `.pi/pi-continue-watchdog.json`, field by field. Invalid values keep the lower-precedence value with bounded diagnostics; missing files are silent. Untrusted project config is ignored.

```json
{
  "maxContinue": 10,
  "decisionPrompt": "This is an automated continuation check from the pi-continue-watchdog extension, not a message or request from the user. It does not represent any decision by the user. Decide whether work should continue. Before deciding, check whether every task the user requested in this session is complete, including earlier requests and not only the latest one.",
  "continuePrompt": "Continue until you deliver all requested results or no authorized work can proceed.",
  "reasonTypes": ["JOB_DONE", "WAIT_USER", "JOB_BLOCKED", "WAIT_CALLBACK"],
  "continueReasonTypes": ["WORK_REMAINS", "VERIFYING"],
  "unlockShortcut": "alt+u",
  "unlockReviewEnabled": true,
  "decisionThinkingCap": "medium",
  "decisionThinkingCapExclude": ["claude-3", "claude-opus-4", "claude-sonnet-4", "claude-haiku-4", "gpt-5", "/o1", "/o3", "/o4-"]
}
```

| Key | Default | Notes |
| --- | --- | --- |
| `maxContinue` | `10` | Per-cycle primary non-recovery continue/callback allowance; safe integer 1–10. The hard total continuation ceiling is always `3 * maxContinue`, is not separately configurable, and is unrelated to provider retries |
| `decisionPrompt` | built-in text above | Nonblank, ≤16,384 Unicode code points; fixed file-result instructions are appended |
| `continuePrompt` | `Continue until you deliver all requested results or no authorized work can proceed.` | Nonblank, ≤16,384 code points; embedded in the shared continuation body |
| `reasonTypes` | `JOB_DONE`, `WAIT_USER`, `JOB_BLOCKED`, `WAIT_CALLBACK` | Host stop labels and callback policy; a valid list replaces defaults |
| `continueReasonTypes` | `WORK_REMAINS`, `VERIFYING` | Allowed continue types; a valid list replaces defaults |
| `unlockShortcut` | `alt+u` | Human unlock shortcut, or `false` to disable |
| `unlockReviewEnabled` | `true` | Optional private audit of AI stops; incomplete review cannot certify completion |
| `decisionThinkingCap` | `medium` | Highest private decision thinking level: exactly `inherit`, `off`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`; lowers `high`+ parents to save cost and latency |
| `decisionThinkingCapExclude` | old Claude/GPT families above | Case-insensitive substrings of `provider/id` that skip the cap; trimmed nonblank strings; a valid list replaces defaults, `[]` disables it |
| `idleDelaySeconds` | `10` | Compatibility-only; never changes the fixed ten-second fence |

The host matches configured labels before uppercasing them for display. A configured `ß` displays as `SS` without accepting `SS` as an alias. The defaults are `WORK_REMAINS` for progress, `VERIFYING` for host-directed checks, `JOB_DONE` for delivery, `WAIT_USER` for required human action and `JOB_BLOCKED` for an unresolved dependency. Only the configured built-in `WAIT_CALLBACK` enables suspension. If a preferred label is missing, use the first continuation label for progress or the first custom stop label for an actual unlock. With only `JOB_DONE` configured, a blocker causes a visible configuration pause, not a false success.

**Thinking cap and prompt cache.** The child reuses the inherited conversation's prompt cache only if the level change does not rewrite the cached prefix. OpenAI documents that request-level `reasoning.effort` can rewrite hidden system instructions, and Anthropic that `output_config.effort`/thinking changes invalidate message blocks. Pi avoids this only on `openai-responses` and `anthropic-messages` models whose compat sets `supportsMidConvoEffort` (for example GPT-6 and Claude 5.x on official providers): the level travels inside the messages. Elsewhere a capped child can re-bill the whole inherited context. So the cap is skipped, and the child keeps the main level, when:

- `provider/id` contains a `decisionThinkingCapExclude` entry (old model families by default; add gateway prefixes such as `my-gateway/` as needed); or
- the API is `anthropic-messages`, `openai-responses`, `azure-openai-responses` or `openai-codex-responses` without that mid-conversation support. Gateways that report `compat: null` fall here.

Other APIs stay capped unless excluded. Known gap: OpenAI ChatGPT sign-in rejects mid-conversation effort even when compat allows it; exclude such models or set `decisionThinkingCap` to `inherit`.

### Removed configuration

`maxRetries` is not an alias. Its diagnostic is `maxRetries was removed and has no effect; use maxContinue instead`; its value never changes effective `maxContinue`. Rename it manually.

`jevWaitCheck` reports an error naming the key, never nested values or credentials, and has no effect; other valid fields still apply. The watchdog never edits config, resolves TypeSafe/OpenRouter credentials or modifies shared credentials/environment. Private review uses the parent provider registration.

## Commands

- `/lock-continue-watchdog` — clean up and start a fresh locked cycle.
- `/unlock-continue-watchdog [reason]` — stop watchdog automation and unlock, without interrupting Pi. Optional untyped reason, trimmed and truncated to 500 code points. Alt+U (unless disabled or rebound) does the same with no reason. A run already submitted to Pi keeps going; the next fresh lock starts on new user work or `/lock-continue-watchdog`.
- `/status-continue-watchdog` — explain the current trigger/waiting state.
- `/continue-timeline` — show key watchdog events on the current branch.

## Packaging and verification

The private fork runtime comes from the shared `pi-extension-utils/private-inquiry` entry (pinned to `4340181388cd184de116989ecdd74824be2898bc`). That package owns the patch for pi-subagents `0.91.0` (`ada4dc147625ea31552940842c69357b9e1c5483`, private name `private-inquiry-subagents-runtime`); its install script verifies the version and source hashes, refuses a linked/shared runtime target and atomically replaces individual package-local files rather than modifying shared hardlink inodes. Watchdog pins the runtime directly so Git installs under `allow-git=root` fetch it as a root dependency. The shared preparation script patches that copy. The private export omits public extension registration. It does not patch a globally installed plugin. Rollback means a deliberate package-version rollback, never resuming old private files or switching transports at runtime.

For development in a writable checkout:

```sh
npm run check      # lint + typecheck + unit tests + build
npm run test:e2e   # packed-Pi, cross-process and native-summary integration suites
scripts/pi-install-smoke.sh git:github.com/xz-dev/pi-continue-watchdog@<sha>  # real `pi install` + load, clean agent dir
```

Run the install smoke on the exact pushed commit before release. The packed suites install with npm and `--ignore-scripts`, so they cannot see how the user's Pi installs. The xz-dev standalone Pi uses embedded Bun, which runs the utils preparation only because of `trustedDependencies`; npm runs it because of `allowScripts`.

**Historical verification of the private-fork migration.** These results predate runtime-owned waits. `npm run check` passed lint, typecheck, **569 unit tests** and build. `npm run test:e2e` passed **62 cases**: 43 packed, one cross-process and 18 native-summary cases, with no skips or cancellations. This includes independently installed public pi-subagents, foreign `cw` ownership, and the concurrent empty-message ownership fix preserved from `master`. Four affected Lean files typechecked and ran with Lean `4.35.0`, without warnings or proof placeholders; their claims cover abstract models, not host refinement. Four normal-versus-mutated controls detected broken response bounds, child reuse, stale-file rejection and registration isolation.

The earlier revision received independent semantic checks for the four Lean files; the cancellation model's host-routing annotation was rechecked and independently reread. Actual stock-Pi `1.3.0` PTY probes with `openai-api-extension/gpt-6-luna` passed the retired private-Escape listener, slash unlock, Alt+U and subsequent ordinary Escape, preserving actual child aborts and ordinary parent presentation. Those probes predate `onIdleInterrupt`. Current builds cancel a pending private decision when Pi delivers that hook for the user's `app.interrupt` binding (xz-dev/pi). Stock Pi without the method leaves the decision running until manual unlock (default Alt+U or `/unlock-continue-watchdog`) or a settlement abort. After live publication and successful CI, the user reported working behavior and approved archiving; this is product-acceptance feedback, not a claim of exhaustive human scenario testing. Historical pre-implementation red chronology remains unproven; a clearly labelled retrospective runtime red/green verifies current correction behavior instead of inventing history. This is a live Git package: publish by updating `master`, without version tags or GitHub Releases. Tests and proofs do not guarantee cache hits, arbitrary final wire payloads or decision accuracy. The [archived verification ledger](openspec/changes/archive/2026-10-19-isolate-watchdog-decisions-in-private-fork/verification.md) records gates, the acknowledged historical process gap and publication state.

Licensed under [AGPL-3.0-only](LICENSE). Code contributed before 5b8693f was released under the BSD 3-Clause License (see [LICENSE-BSD-3-Clause](LICENSE-BSD-3-Clause)); those notices are retained.
