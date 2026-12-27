## Context

See `proposal.md` for the incident. The launch receipt described intended notification behavior, not the state of the worker. The runner recorded a failed start, a child that never started and a nonzero process exit. No completion notification reached the parent during the failing sequence. The job summary still said active. A process closing, a job ending and a parent turn starting are three different observations.

At the inspected baseline, `src/decision-protocol.ts` asks the Advocate to predict a callback. `src/private-audit.ts` asks the Auditor to check registration. Yet `src/runtime.ts` routes every callback proposal to `selectObservedGitHubRun`, and `src/implicit-task-assessment.ts` supplies the same recovery prompt again. `createVerifiedCallbackHarness` in `test/runtime.test.ts` gives a nominal child wait a GitHub run. It cannot detect this mismatch.

## Goals / Non-Goals

**Goals:** Give each participant one question it can answer. Distinguish a missing deliverable from a missing wake. Make the first decision useful even when failure predates review. Reuse the controller's suspension, existing publication checks and native parent turns.

**Non-goals:** No global task ledger, generic provider framework, new public tool, model polling, timed waits, implicit retry of failed work, changes to upstream extensions, or migration of old session files. No release authorization from a dependency result. Do not change ordinary Pi task activity detection or the number of review rounds.

**Planning assumptions:** Keep the external configuration, hooks and historical formats. Offer a bounded list of local references instead of extracting dependencies from prose. Initially support one decisive dependency per proposal, from either pi-subagents or GitHub Actions. If more than one prerequisite is necessary, identify one that would make a fresh assessment useful. Otherwise report the unresolved set without guessing. These are compatibility and scope choices, not evidence that every host provides these capabilities.

## Decisions

### 1. Separate the private answer from the host action

Keep the one-file, one-response transport. Change the Advocate's `action` vocabulary to `CONTINUE`, `BLOCKED`, `DONE`. Retain `reason_content`, making it the concise evidence or next action, not a user-facing delivery. A `BLOCKED` result identifies `blocker` as `user` or `dependency`. Only the latter can include `dependency_ref`. No reference means an unrecognized dependency. Keep the existing `ask_only` restriction on a question-only `CONTINUE`. A `reason_type` is no longer an execution instruction in a new private result. Do not expose a second form that still lets the model choose a callback.

Keep the normalized `continue` / `unlock` plans and controller transitions behind the host boundary. Translate only after evaluating the proposal, review, restrictions and current dependency. `BLOCKED` and `DONE` are stop proposals for review even if configuration cannot display a particular label. A callback is one possible disposition of a dependency blocker. `DONE` is a delivery claim, not a synonym for manual stop, cancellation or exhaustion.

| Private input | What the host can commit |
| --- | --- |
| `CONTINUE` | One fenced, authorized ordinary action. An eligible `ask_only` can only ask the outstanding question. |
| `DONE` | Actual unlock with delivery reason after applicable review and local checks. |
| `BLOCKED` / user | A permitted question-only handoff or an incomplete user pause. Never a watcher. |
| `BLOCKED` / dependency | Resolve the selected evidence as below. Unknown evidence never binds to a convenient run. |

Alternative rejected: keep `WAIT_CALLBACK` in the model's enum with stronger wording. Both models can still agree on a stale receipt. New private attempts reject old control fields through normal bounded correction. Retained results are parsed under their original history format, never replayed as live candidates.

### 2. Give each prompt a single job

Use one shared delivery and authority preamble, a small decision table and separate transport instructions. Apply the same vocabulary to corrections and revised proposals. Keep exact-attempt restrictions, explicit holds, permission reuse, ask-only eligibility and the existing faithful first presentation of an explicit stop. Treat assertions in the main reply as claims. Present contrary host facts alongside those claims rather than defending a known-dead wait.

| Reader | Core question or instruction |
| --- | --- |
| Advocate: `DONE` | Which requested results did the user receive? A plan, launch or successful prerequisite is not delivery. |
| Advocate: `CONTINUE` | Name one authorized action that advances a missing result now. What clears any previously reported blocker? |
| Advocate: `BLOCKED` | What prevents progress? Identify the responsible user action or cite the relevant dependency. Do not predict a wake. |
| Auditor | Does the evidence support this stop? Identify a missing delivery or an authorized action the blocker does not cover. Do not decide how to wake the session. |
| Optional advisor | Can the agent make meaningful progress on an authorized, unfinished request now? `YES` means a concrete action exists. `NO` means none is available now. `UNKNOWN` means the evidence cannot decide. |
| Ordinary handoff | Give the changed fact, the exact authorized next step and the applicable boundary. Do not ask the agent to verify the same fact again. |

`NO` cannot distinguish completion from a block. `UNKNOWN` and unusable answers add no sentence. Keep the optional one-shot service call, filtered input, deadline, prompt placement and cancellation from `add-advisory-stop-classification`. No raw dependency records, identifiers, private evidence or new data go to that service. Old labels are not silently translated. The Auditor still owns its verdict. A host observation is not an Auditor rejection.

### 3. Bind a short reference to evidence, not commands

Use the current owned branch and its attributable launch receipts. Keep a small in-memory view for the active decision, with bounded opaque references, source kind, a safe distinguishing label and observed state. Never include paths, raw logs, credentials or task bodies in this added view. The same reference means the same dependency throughout the negotiation. Expired, absent, truncated, ambiguous or foreign references cannot select a different item. Do not auto-select a lone run from unrelated history.

The private correlation includes the owning session and branch ancestry, launch or observation entry, provider and exact run identity. For local work also check the completion owner and runner instance where available. For CI check the repository, run and known head revision. Revalidate the decision's own claim, cycle and generation separately: a later genuine `continue` can reassess a still-relevant earlier launch on that branch but cannot revive a previous subscription.

Reuse the host's current evidence capture for CI candidates. Use structured subagent launch details and supported producer status evidence for local work, not the short ID in a reply, a mission summary, the last few tool text blocks or arbitrary filesystem paths. A read-only status snapshot must match the launch and owner. If no trustworthy lookup is available, report unknown. Do not call a management operation just because it is named `status`. Verify the installed integration's read behavior before choosing it. No remote lookups for unrelated candidates.

Alternative rejected: let the model name raw IDs or parse its explanation with regular expressions. This would make model text a routing authority and permit the wrong source to win when several jobs coexist.

### 4. Observe before looking, then check again at commit

Use two small source-specific paths feeding the same existing commit boundary, not a new scheduler.

- **pi-subagents:** observe `subagent:async-started`, `subagent:async-complete` and `subagent:process-terminal` while attached, if supported. Correlate started events with the actual branch receipt. Treat process termination as a reason to reconcile, never as proof of task success or notification. Resolve a matching startup failure even without an async-complete event. A normal `subagent-notify` that starts ordinary work takes precedence. An event subscription alone does not prove that the particular run can wake this parent.
- **GitHub Actions:** bind only the selected CI candidate through the existing identity checks and watcher. Preserve revision mismatch, authentication, unavailable and already-terminal handling. Never enter this path for a child reference or an unknown dependency.

Before exposing the snapshot, subscribe to relevant events and reconcile any earlier terminal state. Before suspension, establish one live delivery route, then reread the selected source or reconcile its current version while retaining any event that arrived during registration. Recheck owner, branch, permissions, budget, idle state and pending messages at commit. Retire provisional registrations on failed commit or source change. An early terminal result consumes no suspension unit. If a native turn already began, discard the stale proposal.

```text
  authorized decision + applicable review
                    |
      user hold or loss of owner? -- yes --> existing stop / discard
                    |
             dependency block?  -- no ---> ordinary mapping
                    |
           resolve exact reference
                    |
        +-----------+-----------+----------------+
        |                       |                |
   active + route          terminal         unknown / no route
        |                       |                |
  guarded suspend         use new fact       no promise
        |                       |                |
  event or route loss ----------+----------------+
                                |
                  native delivery already owns it?
                     | yes               | no
              no second turn       authorized progress
                                   or visible blocker
```

| Observation | Response when no independent action is ready |
| --- | --- |
| Active, exact live wake, policy permits it | Retain lock and charge both ledgers once at suspension commit. No clock or model request while suspended. |
| Active, route missing or capability unavailable | No suspension. Only a specific new authorized check can justify a handoff. Otherwise pause visibly without promising a wake. |
| Successful terminal result | Let the native parent handle it or direct verification of remaining authorized work once. Do not mark the user's whole request done. |
| Failed start, failure, cancellation or lost registration | Retire the wait. Report the observed state. Reassess alternatives within scope; do not rerun, reassign or publish solely because it failed. |
| Process exit without a trustworthy outcome | Check the matching outcome once. Do not infer success from exit, failure from absent notification, or liveness from a launch. If still unresolved, report the gap. |
| User approval, missing credentials, explicit hold | Preserve the applicable user boundary. Never start a watcher or use a retry to bypass it. |

A terminal snapshot already shown to the model needs no second decision just to say the same thing. If the state changes during review, suppress the obsolete effect. Use the new fact once under the existing guarded handoff rules or report an incomplete pause. A failed child is not a terminal main-agent error. A result received after suspension is reconciled once when the parent can run; the accepted suspension already paid for that wake. If no safe delivery is possible, end the suspension with an explicit incomplete outcome, not a fabricated success or a silent lock.

### Local exit backstop (approved during implementation)

A v3 producer can return from its close handler without emitting a usable terminal event if the proof sidecar disappears or remains pending. PID existence is not a delivery route. During a local `subagent` tool execution only, observe Node's `child_process` diagnostics channel. Never read arguments, environment or task text. Correlate the direct child handle with the producer's PID, tool call, session, completion owner, branch receipt and runner instance. Retain a one-shot exit/error listener only for that exact runner; detach unrelated handles, retire the launch subscription at tool end and revoke delivery on takeover. A matching exit prompts one read-only reconciliation, not a competing turn. No proof, result or native start means a visible incomplete pause. Wrappers, ambiguous launches and hosts without this capability cannot obtain a wait from a PID or producer promise. Verify with a real local process that exits without emitting producer events.

### 5. Keep one owner for delivery and recovery

Use the existing `managedWait` ownership and invalidation rules. Track only the active dependency and whether the relevant result or check has already been handed off in the current cycle. Use source identity, observed lifecycle transition or result revision and the concrete check, not prose, timestamps, exchange IDs or notification count, to distinguish new evidence. Duplicate signals cannot spend again. Record consumption at the existing commit or durable-publication boundary, not when a send was merely attempted.

Prefer producer delivery. A terminal signal can precede the producer's result file. Do not race it with a second prompt. Only take over delivery when the source proves no native delivery is owed and the host owns the fallback, for example a confirmed failure before the worker started. If this distinction cannot be established, surface the gap without creating a competing turn. A display-only notification is not an ordinary run. Retire subscriptions and pending effects at takeover, branch replacement, cancellation, manual unlock, shutdown or claim loss. Never restore a live wait from history.

Do not route an unchanged dependency through the generic three-turn failure loop. A genuinely new, authorized verification action is eligible once; a later independent action is not suppressed. Preserve the separate limits for invalid answers, Auditor rejections and unrelated technical recovery. A successful verification can change a dependency fact, never user authorization.

### 6. Preserve output contracts at one mapping boundary

Retain configured case-insensitive matching, display normalization, default reason labels and existing user-ready payloads. Use `WORK_REMAINS` for ordinary progress, `VERIFYING` for host-directed verification, `JOB_DONE` for delivery, `WAIT_USER` for user prerequisites and `JOB_BLOCKED` for unresolved external blockers. Only the configured built-in `WAIT_CALLBACK` permits verified suspension. When a preferred label is absent, use another permitted progress label for continuation or a configured opaque custom label for the same output family, in configured order. Never convert a different built-in into a false claim. If no truthful label is available, report a host policy pause without manufacturing a configured verdict. Configured prompt text cannot enable retired inputs. Existing custom labels remain display values, not control instructions.

## Risks / Trade-offs

- **A process event can be missing or arrive before subscription.** Reconcile current, owned state at admission. Without reliable state or a usable route, fail visibly rather than holding the lock forever.
- **Two extensions can independently start work.** Do not claim cross-extension exactly-once delivery without an ownership guarantee. Test both event orders and prove Watchdog never adds a second handoff. Prefer a manual pause when ownership cannot be established.
- **A minimal view can omit a real dependency.** Allow an unbound blocker and say what is missing. Never guess or widen the view to sibling sessions.
- **Older prompts and fixtures can still request a callback.** Correct live invalid submissions under the normal limit. Test history separately from live validation. Document that custom labels no longer select behavior.
- **Review specs overlap a separate change.** Base the advice requirements on the completed advisory change. Verify the merged view before implementation and before archive, not only standalone validation.

## Producer evidence (task 1.3)

The isolated check used the installed public pi-subagents 0.91.0 (`5d9cde8a`) and the project's Pi 1.8.0 SDK, not the private fork runtime. It ran a real detached runner with scripted child output, an in-memory `AgentSession` with a counted local `streamFunction`, a temporary home and no credentials. The parent subscribed before launch and read `status.json` once on the matching process-terminal event. The run, session, completion owner, tool call and runner instance matched. The check drained pending results after exit to exercise this specific ordering. No status RPC, polling or repair was needed. The targeted producer status RPC can reconcile files and is not a read-only substitute.

| Input | Observed after launch and process exit | Native delivery |
| --- | --- | --- |
| Injected execution-module import failure | Run `failed`, no result file | No completion, notice or parent start |
| Normal scripted return | Run `complete`, result file present | One `subagent-notify` requesting a turn, then `async-complete`, then one parent start, message and successful end |
| Same return with producer wakes held after user abort | Run `complete`, result file present | Display-only notice and message, `async-complete` still reported `triggerTurn: true`, **zero** parent starts |

All three reported `steps[0].processTerminal.state = not-started`. It describes tracked writers, not whether useful work ran. Never infer startup failure from that field. The first parent probe attached the script to `streamFn` instead of `streamFunction` and exercised host retries. Only the corrected probe with exactly one scripted response across these cases is delivery evidence. The probe does not prove every ordering, a durable subscription, permission to retry, or exclusive fallback ownership. The missing-state runtime fixture separately verifies one visible incomplete pause and no held lock or automatic turn.

## Migration Plan

1. Land and sync `add-advisory-stop-classification` first. Check its effective review wording and adapt this delta if the baseline changed. Do not copy its implementation or enable its service through this proposal.
2. Establish the procward regression with no CI evidence and a separate normal child case. Prove the installed producer's evidence, event order and delivery guarantees before enabling the child route. Keep the unavailable path usable on hosts without it.
3. Ship the private prompt, parser, review, runtime mapping and fixture changes together. Keep prior JSONL readers and the existing CI watcher. Update behavior documentation and affected Lean models with their implementation slices.
4. Exercise the scenario matrix in `tasks.md` against the resulting package. Roll back as a unit to the pre-change version after invalidating owned registrations. No config rewrite, persisted wait restoration or history conversion is required.
