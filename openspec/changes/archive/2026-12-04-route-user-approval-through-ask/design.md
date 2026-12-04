## Context

See [proposal.md](proposal.md) for the motivation and the two [spec deltas](specs/) for the behavior. The private inquiry can publish `continue` or `unlock`, but it can execute only its designated result-file write. The main agent owns interactive tools. Optional Jev review sees only a proposed initial end, the user-sourced goal, and a bounded recent-loop packet. In the current runtime, ordinary review-directed continuation does not override `WAIT_USER` or `JOB_BLOCKED`; removing that protection would let unrelated work run across a permission boundary.

## Goals / Non-Goals

**Goals:**

- Make initial inquiry and unlock review converge on one narrowly scoped handoff, with positive evidence of a specific next question and current main-session eligibility.
- Preserve the existing private-file, publication, ownership, and approval boundaries; limit tool effects before a real answer to the questionnaire itself.

**Non-Goals:**

- No new tool, pause state, user-facing reason type, default dependency, provider call, or permission mechanism.
- No general detection of questions in every assistant reply, no tool dispatch by the reviewer or the private fork, and no general override of `WAIT_USER` or `JOB_BLOCKED`.

## Decisions

### 1. Carry a dedicated ask-only intent on both decision paths

Teach the fixed private file guidance to choose `continue` when asking is the outstanding, permitted next step. Use an explicit, validated optional intent on the file result to distinguish ask-only from ordinary continuation; keep `action`, configured reason membership, file ownership, and ordinary extra-field compatibility. Pass a host-sourced availability hint rather than mistaking an inherited tool declaration for executable child authority. The child still writes only its result.

Add a dedicated ask-only choice to the live stop-review rubric and decode it separately from generic `continue`. The rubric requires evidence of a specific still-needed clarification or approval in the main reply, even when phrased as a statement. Generic `continue`, `challenged`, and incomplete review keep their current meanings. Do not use a general `continue` verdict, a match on `WAIT_USER`, a punctuation test, or text in a model-generated reason as the ask-only discriminator. A distinct intent lets the host correct the stop without relaxing the ordinary permission-boundary check or adding another inquiry.

### 2. Freeze the source and use one eligibility gate

Bind the intent to the latest eligible ordinary main reply carrying the request and the current governing user inputs. Ask the model to classify meaning; use existing branch and lifecycle evidence to bound what that judgment can affect. The reviewer can select the route but cannot supply new question text or new authority. The main agent already has the original reply in its context.

Both paths use the same host checks: source and cycle still current, no forced hold or no-ask restriction, applicable approval channel permits the questionnaire, main has interactive tool support with `ask_user_question` active, and evidence does not show an existing questionnaire or resolution for that issue. Use attributed questionnaire calls and structured result status for duplicate evidence. Initial decision and review compare the specific issue with earlier questions and already-relayed replies; a different question under the same user input remains eligible. Keep raw tool-return text out of the review packet. If relevant evidence is missing or the outstanding request cannot be distinguished, do not infer eligibility. Keep the original reply anchors for handed-off questions within the live input scope, even if the ask never opens; these let a later verdict detect a restatement without having the runtime compare question text. The host blocks the same source reply directly and leaves semantic equivalence to the decision-maker. This avoids a persistent ledger or a generic transcript matcher.

### 3. Deliver through the existing continuation, scoped to asking

Publish one ordinary continuation using the configured continuation reason policy, currentness fences, durable receipt, and shared budget. Its fixed guidance tells the main agent to call `ask_user_question` for the outstanding input in the anchored reply and not to execute the dependent action. Free-form decision or reviewer text must not override that guidance. If the host cannot admit the relay, preserve the applicable user pause and do not dispatch an ask-only turn. Recheck applicability before dispatch and preserve the existing receipt rules when publication is uncertain.

Use the existing run-correlation boundary to scope admission to the exact watchdog-owned ask-only handoff until it settles. Admit only a single valid questionnaire call for the handoff; preflight the batch before effects so a parallel unrelated call cannot run. Keep this limit after the answer: the handoff can report the reply, but cannot execute the dependent action. Do not change the global active-tool list or affect ordinary user runs. After settlement, ordinary main-session work can evaluate the correlated answer under the original authority rules. A failed, declined, or cancelled interaction does not grant permission or schedule another ask for the same request. This is preferable to relying on a reminder alone or moving user interaction into the private fork.

## Risks / Trade-offs

- **A partial history can look like no question was asked.** → Require positive evidence of the outstanding request and use local correlated interaction state. Unknown evidence does not authorize an ask-only handoff.
- **Semantic judgments can mistake a report, optional question, or external prerequisite for a request.** → Use explicit positive and negative replay examples; keep classification separate from host admission and avoid claiming that a prompt test proves live judgment accuracy.
- **Tool availability or ownership can change while review is pending.** → Recheck on commit and dispatch. Late or stale work cannot ask, publish another outcome, or charge a new cycle.
- **Run-level restrictions could leak onto user work.** → Apply admission only to the exact owned handoff and exercise takeover, failure, and settlement cleanup in the native harness.

## Migration Plan

No stored-session migration is needed. Existing decision results, review records, and configuration keep their meanings; no ask authority is restored from history. Deploy or roll back with the extension release. Disabling optional review continues to disable only the review path, not initial decision guidance.
