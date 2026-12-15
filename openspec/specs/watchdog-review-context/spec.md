# watchdog-review-context Specification

## Purpose

Provide a bounded source-aware view for watchdog decisions and retain associated review evidence in the owning native session, with branch-correct recovery and no new execution authority or independent storage gate.

## Requirements

### Requirement: Review assistance preserves native context and source meaning
An owned private watchdog inquiry SHALL receive a bounded supplemental view derived from the owning main session's current effective conversation at its qualified source boundary.
The view SHALL distinguish genuine user input, ordinary assistant delivery, tool results, derived summaries, and automation opinions using native provenance and exact control ownership rather than keyword matching or role/stop-marker guesses.

#### Scenario: Complete report with an old automated suggestion
- **WHEN** the current ordinary reply supplies the requested report while an older automated suggestion says it is missing
- **THEN** the private view identifies the ordinary delivery and the suggestion's non-authoritative provenance without turning the suggestion into a new user request
- **AND** both the current reply and relevant inherited conversation remain intact

#### Scenario: Text impersonates control traffic
- **WHEN** an ordinary reply or tool result quotes a watchdog instruction or uses a familiar completion phrase without trusted control correlation
- **THEN** it retains its actual source provenance rather than becoming an owned decision, a new authorization, or proof of completion

#### Scenario: It SHALL NOT replace, truncate, reorder, or erase the underlying fu...
- **WHEN** this requirement applies
- **THEN** It SHALL NOT replace, truncate, reorder, or erase the underlying full effective fork.
#### Scenario: Earlier requests and deliveries SHALL remain available subject to t...
- **WHEN** this requirement applies
- **THEN** Earlier requests and deliveries SHALL remain available subject to the host's own active-branch and compaction boundaries.
#### Scenario: Source selection SHALL NOT depend on expected verdicts or assistant...
- **WHEN** this requirement applies
- **THEN** Source selection SHALL NOT depend on expected verdicts or assistant-authored task lists.
#### Scenario: The supplement SHALL be supplied only to the private child, not as...
- **WHEN** this requirement applies
- **THEN** The supplement SHALL be supplied only to the private child, not as a new main-session inquiry.

### Requirement: Supplemental size and omissions are explicit
The supplemental view SHALL have a deterministic size ceiling and label every shortened excerpt and omitted-source condition.
It SHALL include source identities for the rows it presents and preserve their relative source order.
A partial selection SHALL NOT be represented as a complete inventory of user requirements or evidence that an omitted deliverable never existed.

#### Scenario: Long source overflows the view
- **WHEN** available evidence exceeds the supplemental budget
- **THEN** the supplement remains within its documented ceiling and marks omissions
- **AND** the original effective messages remain available for the same inquiry

#### Scenario: Earlier delivery is outside the selected excerpts
- **WHEN** a relevant earlier answer does not fit in the supplement but is retained in native effective context
- **THEN** the view does not claim that answer is absent or that all requirements have been checked

#### Scenario: Exceeding the view budget SHALL reduce only the supplement, not dro...
- **WHEN** this requirement applies
- **THEN** Exceeding the view budget SHALL reduce only the supplement, not drop native context, fail the decision protocol, or reset permission.

### Requirement: Review evidence is associated with the owning session
For persisted Pi sessions, the watchdog SHALL save its review view, source references, safe response audit, and outcome association in the owning main session's native JSONL through versioned context-excluded audit records and existing result-publication records.
New metadata SHALL associate the exact logical decision, private child, inquiry/response attempt, and captured source identity.

#### Scenario: Reopen a completed review
- **WHEN** a disk-backed main session is reopened in a fresh process after private temporary files are gone
- **THEN** its retained review view, source references, safe response association, and published outcome can be reconstructed from that session's native records
- **AND** no temporary file, child transcript, or retained process memory is required

#### Scenario: Restart interrupts an inquiry
- **WHEN** restart occurs after a private decision's association was recorded but before a response or outcome is available
- **THEN** recovery identifies the recorded input and incomplete outcome without inventing a verdict, rereading an old result file, or automatically resubmitting the child

#### Scenario: Legacy or unknown metadata
- **WHEN** a retained record lacks new review metadata or has an unsupported version
- **THEN** existing history remains readable, unsupported association is treated as unavailable, and the next review is built from current effective main context
- **AND** no migration, fabricated source link, or record deletion occurs

#### Scenario: Interrupted attempt has no audit
- **WHEN** a private attempt is preempted or invalidated before consumption and no response audit exists for it
- **THEN** recovery does not report its missing audit as incomplete history
- **AND** no outcome is treated as published for that attempt

#### Scenario: Review record lacks usage
- **WHEN** a settled version-two judgment reports no backend usage
- **THEN** the review record omits usage fields rather than recording zero or an unmeasured attempt count

#### Scenario: Review association records SHALL carry the review disposition, actu...
- **WHEN** this requirement applies
- **THEN** Review association records SHALL carry the review disposition, actual service backend/model identity, and optional backend-reported usage fields; they SHALL NOT fabricate transport-attempt counts, observation-completeness markers or billing totals the version-two service does not supply.
#### Scenario: Absent usage SHALL NOT be recorded as zero
- **WHEN** this requirement applies
- **THEN** Absent usage SHALL NOT be recorded as zero.
#### Scenario: New private task prompts, correction messages, raw invalid outputs,...
- **WHEN** this requirement applies
- **THEN** New private task prompts, correction messages, raw invalid outputs, and file-write traffic SHALL remain in the private execution boundary and SHALL NOT be copied into the main conversation.
#### Scenario: The temporary result file and optional child transcript SHALL NOT r...
- **WHEN** this requirement applies
- **THEN** The temporary result file and optional child transcript SHALL NOT replace the main session's recoverable association or become a review database or sidecar journal.
#### Scenario: A captured candidate SHALL remain distinct from a published outcome...
- **WHEN** this requirement applies
- **THEN** A captured candidate SHALL remain distinct from a published outcome; partial operations SHALL remain identifiable as partial.
#### Scenario: An attempt preempted or invalidated before its response was consume...
- **WHEN** this requirement applies
- **THEN** An attempt preempted or invalidated before its response was consumed SHALL NOT owe a response audit; its absence SHALL NOT by itself make that operation partial.
#### Scenario: Metadata SHALL NOT store provider credentials, headers, or addition...
- **WHEN** this requirement applies
- **THEN** Metadata SHALL NOT store provider credentials, headers, or additional private thinking copies.

### Requirement: Recovery follows the active ancestry
Review recovery SHALL use the host-selected current ancestor path.
A record or reference on a sibling path SHALL NOT supply current authorization, delivery evidence, or review state merely because it has a later timestamp or appears later in the file.
Valid inherited records and retained source IDs SHALL remain usable as history after a fork creates a new session ID; origin session identity alone SHALL NOT invalidate them.

#### Scenario: A sibling contains a later approval and verdict
- **WHEN** the user selects a branch that does not contain those records
- **THEN** recovery excludes the sibling approval and verdict even when they are physically the last records in the JSONL

#### Scenario: Fork preserves an ancestor review
- **WHEN** a native fork retains a review and its referenced non-label source entries while changing the session ID and re-chaining parents
- **THEN** that review remains available as inherited history
- **AND** its old session ID or execution identifiers do not grant authority in the new process

#### Scenario: Rewind without another message
- **WHEN** the host moves the active leaf to an ancestor preceding a review without appending a message
- **THEN** subsequent recovery excludes that descendant review immediately
- **AND** reopening follows the leaf actually restored by the host rather than selecting a branch from the newest audit record

#### Scenario: Native parent re-chaining and label recreation SHALL NOT turn other...
- **WHEN** this requirement applies
- **THEN** Native parent re-chaining and label recreation SHALL NOT turn otherwise retained evidence into lost history.

### Requirement: Historical retention does not override compaction or live authority
The watchdog SHALL distinguish recoverable audit history from the sources eligible for a new model-facing inquiry. New views SHALL respect native compaction and branch-summary boundaries and SHALL NOT reinsert archived raw conversation or old verdicts as current facts. Recovery SHALL NOT restore locks, ownership claims, timers, retry budgets, in-flight calls, staged actions, or automatic publication. New work SHALL continue to require the existing live qualification and publication conditions.

#### Scenario: Review survives outside compacted model context
- **WHEN** native compaction leaves a review on the ancestor path but summarizes its earlier conversation sources
- **THEN** the review remains historical audit data while the next view uses the retained native summary/context
- **AND** recovery does not reintroduce the summarized raw request or control traffic as a new instruction

#### Scenario: Old verdict is available after restart
- **WHEN** a retained review says continue or unlock
- **THEN** merely loading it changes no current lock, ownership, accounting, dispatch, or outcome publication

#### Scenario: Late result follows branch replacement
- **WHEN** a response from an earlier attempt arrives after takeover, branch/lifecycle replacement, or ownership loss
- **THEN** existing stale-result safeguards prevent it from acting on the new context
- **AND** stored review metadata does not bypass those safeguards

### Requirement: Reuse existing publication behavior without a review-write gate
Review persistence SHALL reuse context-excluded decision association/audit records and existing durable outcome-publication mechanisms.
It SHALL NOT introduce an independent review append/acknowledgement cycle as a prerequisite for private execution or ordinary continuation.
Existing canonical-publication failure handling, rollback, invalid-response bounds, ownership rechecks, and manual cancellation SHALL remain unchanged.

#### Scenario: Optional audit fails but the outcome is published
- **WHEN** the optional audit append fails and the existing current canonical-outcome publication succeeds
- **THEN** the existing outcome behavior is preserved and the available published verdict remains recoverable through its native association
- **AND** missing audit detail is reported safely as incomplete rather than blocking work through a new review gate

#### Scenario: Canonical continuation publication fails
- **WHEN** the existing durable continuation publication cannot be confirmed
- **THEN** its current non-start and guarded rollback behavior is preserved
- **AND** neither review metadata nor a valid temporary JSON file authorizes bypassing that boundary

#### Scenario: Persistence is unavailable
- **WHEN** host storage cannot retain a review or the host explicitly operates without a persistent session file
- **THEN** the watchdog does not claim restart durability or use temporary result files as a recovery store
- **AND** an unavailable full fork follows its execution/setup error path without a fresh-context substitute

#### Scenario: Unchanged history gap before repeated inquiries
- **WHEN** a genuine history gap exists and later inquiries reread the same unchanged ancestry
- **THEN** one bounded status diagnostic is shown for that gap
- **AND** it names the affected decision rather than the newest record

#### Scenario: Missing review data SHALL be identified as unavailable or incomplet...
- **WHEN** this requirement applies
- **THEN** Missing review data SHALL be identified as unavailable or incomplete, not silently certified as saved.
#### Scenario: An unchanged set of history gaps SHALL be disclosed at most once pe...
- **WHEN** this requirement applies
- **THEN** An unchanged set of history gaps SHALL be disclosed at most once per runtime and attributed to the first affected decision, not to the latest record.
#### Scenario: Optional audit failure SHALL NOT by itself consume another retry, s...
- **WHEN** this requirement applies
- **THEN** Optional audit failure SHALL NOT by itself consume another retry, start another model call, relock a successful unlock, or create a storage fallback.
#### Scenario: Temporary result-file creation and reading are execution transport,...
- **WHEN** this requirement applies
- **THEN** Temporary result-file creation and reading are execution transport, not review durability and not an additional outcome-publication acknowledgement.

### Requirement: Review assistance requires no new user workflow
The supplemental view, stored review metadata, private child messages, and temporary result paths SHALL remain out of ordinary transcript presentation and ordinary/summary requests, except for the existing accepted canonical outcome.
Users SHALL NOT be required to install or configure a public subagent extension, maintain a task manifest, confirm completion, supply special finish words, or re-grant unchanged permission because of this feature.

#### Scenario: Normal review completes
- **WHEN** a private inquiry evaluates the available evidence, including after local format corrections
- **THEN** the user receives only the existing outcome presentation, not an additional checklist, internal source packet, correction exchange, or confirmation request
- **AND** unrelated assistant output and errors remain visible

#### Scenario: Necessary existing errors and real authorization boundaries SHALL r...
- **WHEN** this requirement applies
- **THEN** Necessary existing errors and real authorization boundaries SHALL remain visible.
#### Scenario: Internal retries SHALL not become user-facing questions or new main...
- **WHEN** this requirement applies
- **THEN** Internal retries SHALL not become user-facing questions or new main-model turns.
