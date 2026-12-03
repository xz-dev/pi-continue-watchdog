# implicit-task-loop Specification

## Purpose

Track unfinished authorized work on the active Pi branch so the watchdog can continue it, wait for a verified wake, or pause without recording false completion or expanding execution authority.

## Requirements

### Requirement: Ordinary authorized work starts an implicit task
With the watchdog enabled, an eligible authoritative user request to execute work SHALL start or update one task for the active branch, without a task command or a user-maintained checklist. The task SHALL track unfinished authorized deliverables and applicable constraints. Later user restrictions, changes, cancellation and completed deliverables SHALL be reconciled before choosing an effect. Assistant reports, candidate reasons, reviewer output, and recognized synthetic continuation or wake messages SHALL NOT grant authorization. On a Pi host with accepted-input provenance, only host-labelled interactive or RPC user entries SHALL qualify as user input; an extension, absent, or unknown source SHALL NOT fall back to trust. On stock Pi without that host capability, ordinary `user` entries SHALL be treated as trusted input sources, except recognized synthetic control traffic. Source trust alone SHALL NOT classify an input as an execution request. Questions, explore-only instructions, and work expressly reserved for the user SHALL NOT start or expand automatic execution.

#### Scenario: Stock and provenance-capable Pi both open eligible work
- **WHEN** an ordinary execution request is stored as a user entry on stock Pi, or a capable host labels the accepted entry interactive or RPC
- **THEN** it may enroll after the normal execution-scope check, without relying on its text to prove its source
- **AND** a recognized watchdog continuation or callback still does not grant authorization

#### Scenario: An unlabelled branch entry does not bypass host provenance
- **WHEN** a provenance-capable Pi returns no source, an extension source, or an unknown source for a user entry on the selected branch
- **THEN** the entry does not establish a new user authorization, even after resume or branch selection

#### Scenario: A partial reply is not a completed task
- **WHEN** the assistant ends an ordinary turn after delivering only part of an authorized request
- **THEN** the task remains open and eligible outstanding work is considered for continuation without another user prompt

#### Scenario: User narrows scope
- **WHEN** the user asks to switch from execution to exploration or removes a deliverable from scope
- **THEN** the control loop stops treating the removed execution as authorized, and an in-flight decision based on the old scope cannot commit

#### Scenario: Release requires the user's involvement
- **WHEN** the user authorizes verifying and preparing a release but reserves the actual upload for a separate joint action
- **THEN** the upload is not authorized by task enrollment, review, a passing CI run, or an automatic wake

### Requirement: Task state is recovered from the active branch's custom messages
The watchdog SHALL store compact, versioned task snapshots in Pi `custom_message` records. At each eligibility, outcome, wake, or pre-commit check it SHALL query the then-current active ancestry to resolve the task and its revision, not trust an extension-memory task cache, a scanned sibling branch, or a session-wide last value. Each accepted state change SHALL be associated with the active owning branch and recorded once before applying any automatic effect that relies on it. Routine reads and same-state observations SHALL NOT create records. Task metadata SHALL NOT appear as a normal chat message, become ordinary model or compaction input, or trigger a model turn by being written. Only the bounded task evidence needed for a decision MAY be included in the private inquiry or review.

#### Scenario: Resume unfinished work
- **WHEN** an existing session is resumed on a branch with a valid unfinished task snapshot
- **THEN** the next eligible check recovers that branch's outstanding work, constraints and disposition from Pi's stored ancestry without asking the user to recreate the task
- **AND** historical data alone does not rearm an old lock, budget or callback; any automatic effect requires current live authority

#### Scenario: Branch-specific outcomes survive navigation
- **GIVEN** two sibling branches with different deliverables and one branch has recorded completion
- **WHEN** the user selects the other branch in `/tree` and an eligibility or wake check occurs
- **THEN** only the selected ancestry determines its task, and the sibling's completion and pending effects do not apply

#### Scenario: Compaction and stale decision
- **WHEN** Pi compacts a branch with retained task metadata, or its selection changes while a review is in flight
- **THEN** the task remains resolvable from retained active-ancestry metadata, without replaying discarded prompt text
- **AND** a result staged against the displaced branch or an older task revision cannot publish or schedule work on the selected branch

### Requirement: Outstanding work determines the next task disposition
The watchdog SHALL complete a task only on admissible evidence for every remaining authorized deliverable and its acceptance checks. For a pending external dependency it SHALL distinguish: (1) an exact verified live wake, (2) no verified wake yet but an available authorized action to establish the identity, registration or terminal result, and (3) no viable authorized way forward. In case 1 it SHALL enter managed waiting under existing ownership rules; in case 2 it SHALL take the concrete check or return it as an actionable ordinary continuation under existing allowance; in case 3 it SHALL visibly pause incomplete with the missing prerequisite or manual trigger. No-wake alone SHALL NOT count as a watchdog execution failure. A task handle, pending status or assistant promise SHALL NOT be treated as an owned wake. Unchanged evidence SHALL NOT repeatedly authorize the same check or model polling. Human stop, budget exhaustion and terminal faults SHALL NOT hide or complete outstanding work.

#### Scenario: Procward-style CI with a background handle
- **GIVEN** a known authorized repository/run, a reported 8/13 passing checks, a running background tool handle, no verified wake, and an available read-only identity/registration check
- **WHEN** the ordinary turn settles and the watchdog evaluates the proposed wait
- **THEN** it verifies the exact run or hands off that specific check without requiring a user `continue`; it neither promises automatic resumption nor pauses merely because registration is not yet proven
- **AND** matching pending registration permits waiting, matching terminal status permits acceptance verification, and a result for another run or revision does neither

#### Scenario: Procward-style CI wait and verified continuation
- **WHEN** an exact current registered run completes
- **THEN** one eligible resume reassesses unfinished work; green CI cannot by itself satisfy other deliverables or authorize publishing

#### Scenario: No viable wake or a denied prerequisite
- **WHEN** the available authorized check has been exhausted without a viable wake, needs credentials the user has not supplied, or cannot identify the target safely
- **THEN** the task stays open, reports what is missing and what can resume it, and neither repeats the same probe on unchanged evidence nor bypasses authentication

#### Scenario: User stops or cancels the task
- **WHEN** the user stops or cancels before a probe, wake or continuation commits
- **THEN** pending effects are disarmed; a stop retains incomplete work, explicit cancellation is not completion, and a late result cannot revive either
