## Context

`src/unlock-review.ts` projects the effective branch for review; most tool rows carry identity and status but not the observation. The task-specific builder then serializes part of that projection into Jev v2's indivisible `state` and applies a 96 KiB limit. Replaying the procward branch yielded 139,148 bytes **before** adding task fields: 223 of 265 rows were tool envelopes, while expanded workflow instructions survived in user text. The two cited tool results (`CI in progress, 8/13` and a background tool handle) had empty review text. No judge ran. Separately, a private decision fork received four 502 errors within one logical inquiry and never produced an unlock candidate. These are separate failure stages.

## Goals / Non-Goals

- Give an independent reviewer enough attributable evidence to evaluate this stop, including facts against it. Let the host, not the model, establish wake registration and enforce permissions.
- Recover ordinary work after a failed watchdog check without charging low-level attempts, spinning on a dependency, or hiding a real blocker.
- Do not change the shared Jev API, add a summarizer, export raw logs or private JSONL, change provider retry/authentication, retire review, or authorize edits merely because recovery ran. Keep the private `continue`/`unlock` protocol, cancellation and existing ordinary main-run error behavior.

## Decisions

### 1. Freeze a decision-specific evidence packet

Build the packet in the watchdog at the current qualified branch boundary; pass it as the existing Jev `state` with one structured choice question. Use the same inputs to determine admissibility as to describe the decision. A packet contains:

| Part | Source and interpretation |
| --- | --- |
| Stop claim | The proposed action, reason type and reason. An assistant claim, not proof. |
| Authority and obligations | Relevant user instructions, later restrictions or cancellations, required deliverables and their status. Keep order, provenance and relevant public questionnaire answers. Derived summaries and delivery reports remain labelled. |
| Observations | Only applicable, attributable facts from permitted effective context or current host checks: e.g. run identity and status, completed/total checks if available, background handle existence. Preserve conflicting, failed or superseded observations as such. Never infer a passing run from a successful command. |
| Recovery or blocker | For a wait: exact dependency, registration status at inspection, remaining action or missing prerequisite. A handle, URL, pending run, or promise alone does not establish a registered wake. |

For `JOB_DONE`, ask what evidence covers each remaining obligation. For `WAIT_CALLBACK`, ask whether waiting leaves other authorized work actionable; the host decides whether a live wake exists. For a blocker/user question, ask which outstanding action depends on the named prerequisite or answer. Preserve custom reason labels rather than mapping them to invented meanings. Keep supported / challenged / insufficient evidence as Jev's choices.

Use task/branch scope and relationships between obligations, decisions and observations, not only the candidate's favorite citations or a last-N suffix. Omit unrelated repeated workflow text, **not** the user's invocation, planning boundary or applicable constraints. If scope or a necessary fact cannot be established safely, classify the omission rather than guessing. Use allowlisted typed observations with source references, not a generic raw tool-text channel. The host may export a minimal verified wake status, never its internal registration object, control entries or private paths. Check packet admissibility before `judge`; keep the current task size guard as a backstop, not the selection algorithm. Require the long-session replay to fit that existing limit.

### 2. Record which stage failed

Separate *no private candidate*, *packet not submitted* (size, unsupported required fact, service unavailable), *request submitted but no usable answer* (provider error/timeout, malformed or dropped answer), and *answered* (including `insufficient_evidence`). Preserve a bounded cause, whether `judge` was called and what the watchdog actually did. A local byte overflow is not the model's opinion; a 502 in the private fork is not a Jev error. Keep the existing human-only failed-fork path diagnostic when applicable. Neither failure details nor synthetic recovery may forge an accepted private decision or `supported` review.

### 3. Count fallback turns, not requests

After native retries/corrections have settled, classify once per owned logical decision (initial inquiry plus any allowed reconsideration). A current private execution/format failure or enabled review that cannot substantiate an outcome uses this fallback. Disabled review is not failure; a valid challenge uses the existing reconsideration path. When a real user decision/authorization is required, or a current verified wait is independently established, respect that boundary instead of using failure to override it.

For a current lock with authorized ordinary work and shared allowance remaining:

| Consecutive recovery handoffs already published | Next unresolved watchdog failure |
| --- | --- |
| 0, 1, 2 | Publish one existing extension-attributed ordinary continuation: safe failure stage, outstanding scope and concrete next step (or reconcile the existing request if no more specific step is known). Use one `maxContinue` unit and increment the streak once. |
| 3 | Stop automatic work, preserve unresolved items and show the last failure and the three prior recoveries. No fourth handoff. |

Hold the streak under the existing live session/branch/lock-cycle owner. Task revision advances during the same work must not reset it. Reset on an accepted non-fallback decision, or start fresh with genuine new user work under normal lifecycle rules. Ordinary progress, a fallback turn settling, model transport retries, and the fallback message itself do not reset it. Invalidation disarms pending effects; history/reload is not live execution authority. Use existing currentness, idle, publication/rollback and deduplication gates. Never count an unpublished handoff or leave a failed publish recursively calling itself. The first limit reached wins; three is a ceiling, not three free units. Use ordinary continuation hooks on successful handoff, not a simultaneous terminal/ready signal.

### 4. Check the dependency before committing a wait

Reuse existing run binding and watcher ownership in `src/github-run-watcher.ts` and `src/runtime.ts`. Normalize supported attributable CI outputs (including relevant GitHub REST fields as well as existing CLI records), then verify the exact repository/run and expected revision when known. Recheck currentness at commit. On a verified live registration, wait; on a verified terminal result, continue acceptance checks. If binding fails but an exact authorized check is available, perform it or hand it to the main session once per unchanged dependency/evidence state. Never treat a heuristic match as a wake or dispatch identical polling turns. A denied credential, unknown target or exhausted verification path is a real pause with a stated trigger, not a watchdog outage. A missing wake alone does not increment the failure streak.

## Risks / Trade-offs

- Selecting less context could erase contrary evidence. Replay with a later user restriction, an earlier delivery, a sibling record and an unsupported required fact. Under uncertainty, withhold the verdict rather than export more private material.
- An outage could spend real main-turn allowance. Bound it by both counters; leave the safe cause and remaining work visible. Never bypass failed authentication or switch providers on the user's behalf.
- A syntactically valid tool row may identify the wrong run. Check the origin, identity, revision and active owner; test mismatches and stale registration. Do not rely on assistant prose as authority.

## Migration Plan

No external schema or service migration. Add replay fixtures and version the internal review projection/audit representation as needed; retain read compatibility for existing session records. Implement and verify evidence, recovery and wake behavior against the current and proposed paths before shipping. Reverting the watchdog change does not require rewriting Jev requests or historical sessions.
