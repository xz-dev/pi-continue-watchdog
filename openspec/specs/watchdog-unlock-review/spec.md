# watchdog-unlock-review Specification

## Purpose
Provide an independent review of AI unlock reasons, on by default, using the owning session's permitted macro-level evidence, without making third-party availability a prerequisite for the existing watchdog behavior.

## Requirements

### Requirement: Unlock review is enabled by default and limited to AI stopping decisions
The watchdog SHALL expose a boolean `unlockReviewEnabled` with default `true`, following existing trusted configuration layering and validation behavior. Disabled operation SHALL perform no review-service lookup or request. When enabled but the review service is absent, unconfigured, incompatible or otherwise unavailable, the watchdog SHALL show a warning notification and release the unlock normally without interrupting the session. Enabled operation SHALL review only a current, protocol-valid initial AI `unlock` candidate, before its effect is committed. All configured AI unlock reasons SHALL be eligible; `unlock` SHALL NOT be treated as synonymous with completed work. `continue`, invalid responses, ordinary reserved-function calls, manual unlock, abort, and terminal-error unlock SHALL NOT invoke this review. Enabling it SHALL NOT install a dependency or restore the removed `jevWaitCheck` setting.

#### Scenario: Disabled operation and continuations
- **WHEN** the setting is false, or the candidate is `continue`
- **THEN** the existing decision path runs without third-party discovery or review

#### Scenario: Enabled without an available service
- **WHEN** the setting is absent or true and no compatible review service is loaded
- **THEN** a warning is shown and the AI unlock proceeds through the normal path
- **AND** the session is not interrupted and no installation is attempted

#### Scenario: A non-completion unlock
- **WHEN** a valid initial AI unlock gives a waiting, callback, or blocker reason
- **THEN** the review assesses whether that stated stopping basis is supported rather than requiring all work to be completed
- **AND** custom reason labels receive no invented meanings

#### Scenario: Human cancellation bypasses review
- **WHEN** the user manually unlocks or aborts, or a terminal error triggers existing unlock behavior
- **THEN** that behavior does not wait for third-party approval

### Requirement: Macro evidence preserves effective conversation and source roles
Review input SHALL pair the candidate action, reason type, and reason content with a frozen permitted macro-level snapshot of the owning main session's effective conversation at the private decision's qualified source boundary. The candidate SHALL be labelled as a claim to assess, not as delivery evidence or user permission. Public user instructions, ordinary assistant reports, eligible public custom messages, and applicable native summaries SHALL retain chronology and source provenance. Assistant reports SHALL remain reported facts rather than independently verified execution; summaries SHALL remain derived material. The projection SHALL respect the host-selected active ancestry and compaction boundary, without restoring excluded old raw material or using sibling records. Private child tasks, format corrections, result-file bodies and paths, result-write tools, and reviewer opinions SHALL NOT become new user requests, ordinary delivery, or authorization, and SHALL NOT replace the parent evidence snapshot.

#### Scenario: An older delivery is absent from the latest reply
- **WHEN** an earlier relevant delivery remains in effective parent context but the latest reply does not repeat it
- **THEN** the permitted report remains available to review rather than being removed by a recent-message cutoff

#### Scenario: A later restriction changes the scope
- **WHEN** a later user instruction revokes or narrows earlier permission
- **THEN** both the prior evidence and later restriction retain their order and original roles
- **AND** the old permission is not promoted over the later restriction

#### Scenario: Compaction and a sibling verdict
- **WHEN** the host has summarized earlier material and a sibling branch contains a later verdict
- **THEN** review uses the current retained summary and eligible branch material, not summarized-away raw text or the sibling verdict

#### Scenario: A private retry wrote a candidate
- **WHEN** a locally corrected file result becomes an eligible initial unlock candidate
- **THEN** review receives the labelled candidate plus permitted parent evidence
- **AND** the private correction and file-write exchange is not reclassified as ordinary work or evidence of completion

### Requirement: Tool reduction does not erase questionnaire answers
Ordinary tool and shell activity SHALL be represented by tool identity, call/result association, and available execution status, not commands, arguments, file contents, or result/log bodies. A returned call SHALL NOT establish task completion or user approval. A successful `ask_user_question` result SHALL instead keep its public question and answer text, attributed to the tool with its call/result provenance. Cancelled or error questionnaire results SHALL keep only their status. Ordinary text questions and answers between user and assistant SHALL remain in full as user/assistant rows.

#### Scenario: Ordinary text Q&A
- **WHEN** the assistant asks a question in text and the user answers in a normal message
- **THEN** both remain in full and in order in the review input

#### Scenario: Questionnaire answer is kept
- **WHEN** a successful `ask_user_question` result is on the effective context
- **THEN** review receives its question and answer text, not merely a successful tool event
- **AND** later user restrictions can still supersede that answer

#### Scenario: Cancelled questionnaire
- **WHEN** a questionnaire was cancelled or failed
- **THEN** it supplies no answer, only its status

### Requirement: Review privacy and factual completeness are explicit
The external macro snapshot SHALL exclude private thinking, hidden extension/control state, system prompts, skill catalogs, raw images/binary data, and context-excluded shell material. Excluded material and its source identities SHALL NOT leak through auxiliary evidence metadata. Known provider secrets SHALL be redacted by the shared service's existing mechanism; the watchdog SHALL NOT add a separate sanitizer. Public content that cannot be exported SHALL be labelled as an unsupported-content gap, and a known gap SHALL make the review incomplete without calling the service. The watchdog SHALL NOT substitute its bounded 8,000-code-point supplemental view, a last-N suffix, arbitrary character cropping, prior classifications, or processing checkpoints for the complete necessary permitted facts. If the required snapshot cannot be represented or admitted within the selected backend's capacity, review SHALL be incomplete; it SHALL NOT shorten facts until an apparently successful answer becomes possible.

#### Scenario: Input exceeds capacity
- **WHEN** the complete necessary macro snapshot does not fit the selected backend
- **THEN** the review is reported incomplete without an application-level suffix crop, extra summarizer, or guessed factual summary
- **AND** the still-current original unlock follows the incomplete-review policy

#### Scenario: Excluded and unsupported content
- **WHEN** the session contains excluded shell content, hidden control records, and an unsupported public attachment
- **THEN** excluded bodies and identities remain outside the request and its metadata
- **AND** unsupported necessary public content is disclosed as a gap, not invented as text

#### Scenario: A prior opinion exists without the necessary facts
- **WHEN** a stored judgment or processing checkpoint remains available but its needed source facts are unavailable
- **THEN** the old judgment does not certify a complete current review

### Requirement: The shared service owns inference and exact-input reuse
The watchdog SHALL use the already-loaded shared judgment service's version-two `judge()` entry rather than a direct provider client, alternative model fallback, or a competing cache/recovery engine. Discovery SHALL occur only at an eligible review boundary and SHALL be retried on a later eligible decision if the dependency was previously absent. Review SHALL be bounded by the shared service's own backend-specific timeout policy and SHALL be cancellable through lifecycle-linked abort; the watchdog SHALL NOT add a competing outer timer. Required final accepted answers SHALL distinguish support, a definite challenge, and insufficient evidence; missing, dropped, malformed or wrongly typed answers, errors, and unsupported/incompatible service versions SHALL NOT authorize a challenge. Review output SHALL NOT create user authorization or bypass local outcome validation.

#### Scenario: Dependency becomes available later
- **WHEN** review is enabled but the service is absent for one decision and present for a later eligible decision
- **THEN** the first decision uses the unavailable-review path without automatic installation or provider fallback
- **AND** the later decision discovers the service normally

#### Scenario: Version mismatch is explicit
- **WHEN** a discovered service advertises `version` other than 2 or lacks a callable `judge()` entry
- **THEN** the review is incomplete with the incompatible disposition
- **AND** no v1 `review()` invocation, downgrade, or compatibility facade is attempted

#### Scenario: Repeated settlement observes one pending review
- **WHEN** the same candidate is observed repeatedly before review settles
- **THEN** those observations do not create duplicate business review requests

#### Scenario: Reuse versus changed facts
- **WHEN** identical public input is judged again, or a user decision or candidate reason changes
- **THEN** the stateless service performs independent inference per call and the old judgment is not presented as evaluation of changed meaning

### Requirement: Incomplete review preserves the current original unlock
A supported review SHALL release the original candidate to existing commit and publication checks, including implicit-task acceptance checks where applicable. Missing or incompatible service, exception, timeout, malformed, dropped or missing required answer, insufficient evidence, or inadmissible necessary context SHALL be recorded as incomplete review. Outside implicit-task completion, incomplete review SHALL release an otherwise eligible still-current original candidate to its existing checks. A current implicit-task `JOB_DONE` candidate with incomplete review when review is enabled SHALL NOT record completion; after the existing bounded review path settles, the task SHALL explicitly pause as unverified with its remaining work intact. These conditions SHALL NOT cause an additional decision-model response in either session, an automatic review retry loop, or a false review-approval claim. This fallback SHALL NOT resurrect a candidate invalidated by user takeover, manual unlock, abort, branch or session replacement, ownership loss, shutdown, or other existing currentness guards. A valid candidate awaiting review SHALL remain owned by the same pending private operation rather than being returned to and re-entered from the main model. Where secondary review is disabled or has passed the retirement gate and been removed, no service discovery or call SHALL occur; absence by design is not a failed review, and local scope, evidence and wake checks still apply.

#### Scenario: Service timeout while the candidate is current
- **WHEN** the service reports a timeout or inactivity error and the original candidate still qualifies outside implicit-task completion
- **THEN** the original unlock proceeds through the normal publication path with review marked incomplete
- **AND** neither a new child nor an extra main or child model response is requested merely because review failed

#### Scenario: User takeover and a late service response
- **WHEN** user takeover invalidates the candidate before a supported answer or timeout callback arrives
- **THEN** neither approval nor incomplete-review fallback publishes the old unlock, re-locks the session, or changes the new work's accounting

#### Scenario: Dropped or malformed required answer
- **WHEN** a `stop` result omits the required question or returns a wrongly typed or illegal answer
- **THEN** the review is incomplete, never a challenge or approval
- **AND** a dropped required id is recorded as insufficient evidence; either way the still-current original candidate follows the incomplete-review policy

#### Scenario: Completion review fails after bounded attempts
- **WHEN** an enabled review cannot substantiate a current `JOB_DONE` candidate for an implicit task
- **THEN** the task is paused as unverified without recording completion or starting another watchdog-only review cycle

### Requirement: A definite challenge allows one semantic reconsideration
A complete accepted challenge SHALL withhold the initial candidate's effect and request at most one separately owned reconsideration inquiry in the same private child session, using the same decision model. The feedback SHALL identify the challenged candidate and review classification, distinguish opinion from evidence, and ask the decision model to recheck the original permitted facts without inventing reviewer-authored explanations or new user permission. The reviewer SHALL NOT choose the replacement watchdog action. The result file SHALL be reset before the reconsideration's first response. A valid reconsidered `continue` or `unlock` SHALL follow the existing outcome path without another third-party review in that logical decision. Repeated callbacks, format corrections, or delivery deferrals SHALL NOT reset the reconsideration bound or cause a new fork. Each reconsideration response attempt SHALL use the same hard one-response boundary and its own existing maximum of three consumed responses. Inquiry-format failure SHALL retain the bounded decision-failed behavior rather than masquerading as third-party unavailability. No reconsideration prompt or intermediate candidate SHALL enter the main model conversation.

#### Scenario: The main model keeps unlock
- **WHEN** a challenged candidate is reconsidered once and the private model writes a valid unlock again
- **THEN** that result reaches existing currentness/publication checks without a second review or an automatic reversal to continue
- **AND** the original child session remains the sole decision session

#### Scenario: The main model changes to continue
- **WHEN** the one reconsideration returns a valid authorized continuation
- **THEN** normal durable continuation publication and retry accounting apply
- **AND** the review and reconsideration themselves spend no continuation attempt

#### Scenario: The reconsideration fails its response protocol
- **WHEN** the reconsideration exhausts its three single-response attempts
- **THEN** the normal decision-failed path applies, without another reconsideration or release of the superseded initial candidate

### Requirement: Review history and diagnostics do not create execution authority
Each review's disposition and actual service identity SHALL be appended as one context-excluded record to the owning main session, linked to the exact local decision and private child/inquiry identity. Optional backend-reported usage SHALL keep its stated scope and absence SHALL NOT be reported as zero; a logical judgment SHALL NOT be labelled as a provider transport attempt or a billable request. No separate review database or durable file sidecar SHALL be introduced. Supported, challenged, incomplete, and stale/cancelled outcomes SHALL remain distinguishable from a published watchdog outcome. Optional diagnostic/history failures SHALL NOT relock an unlock, charge continuation budget, launch another provider call, or add an independent append-acknowledgement execution gate. Recovery SHALL restore history only, never child sessions, temporary-file authority, locks, pending calls, or automatic publication. Existing canonical-publication requirements and rollback SHALL remain unchanged. Private raw outputs, file paths, tool payloads, and thinking SHALL not be copied into these main-session review diagnostics.

#### Scenario: Optional history writing fails
- **WHEN** review has a usable disposition but optional association/diagnostic persistence fails
- **THEN** normal current outcome behavior remains available and incomplete history is disclosed safely
- **AND** no replacement store, extra model call, or relock is created

#### Scenario: Session reopen after a challenged candidate
- **WHEN** the native main session is reopened with a review record but no published replacement outcome
- **THEN** the record remains historical and no old reconsideration, temporary file, or outcome is automatically executed

#### Scenario: Transport retries are observed
- **WHEN** the service reports optional backend usage from its terminal attempt only
- **THEN** diagnostics keep that stated scope without claiming one request, complete operation billing, or zero cost when values are absent

#### Scenario: Existing session history
- **WHEN** a session contains old review records with transport-attempt or observation fields
- **THEN** the upgrade leaves them intact and does not restore pending calls, checkpoints, locks or execution authority from them

### Requirement: Final judgment replaces transport accounting as the acceptance condition
The watchdog SHALL accept a review outcome only from a live `stop` result whose required answer is present, correctly typed (`choice`) and one of the legal `supported`/`challenged`/`insufficient_evidence` labels, with the required id absent from `dropped` and `contextOverflow` not set. It SHALL NOT require `reviewVersion`, `unresolved`, checkpoint progress, `observationCoverage`, attempt counts or any transport-observation completeness. Removed observation completeness SHALL NOT be replaced by a fabricated successful-observation marker; a missing or absent usage report SHALL remain absent and SHALL NOT be reported as zero. Only a valid definite challenge SHALL allow the existing single semantic reconsideration; it SHALL not itself choose a replacement action or create user authority.

#### Scenario: Valid challenge without attempt observations
- **WHEN** a current version-two judgment returns the legal required `challenged` choice and no transport diagnostics
- **THEN** watchdog permits at most its existing one reconsideration after local validation, without manufacturing observation evidence

#### Scenario: Unsupported evidence or malformed result
- **WHEN** necessary permitted facts are unavailable or the returned required answer is missing/malformed
- **THEN** review is incomplete, not a challenge or approval, and the still-current original candidate follows existing policy

#### Scenario: Cancellation wins
- **WHEN** the user takes over or manually unlocks while judgment is pending
- **THEN** owned work is cancelled and neither its late answer nor an incomplete-result fallback resurrects the old candidate

### Requirement: Task outcome review tests completion and recoverability
While secondary review is retained and enabled for the path, the watchdog SHALL ask the existing judgment service whether the proposed outcome follows from the authorized outstanding deliverables, current acceptance evidence and, where relevant, the verified wake or reason for an incomplete pause. In all modes, including after a verified retirement, the watchdog SHALL NOT treat a correct explanation for stopping or an isolated passing check as proof of overall completion. The watchdog MAY use a bounded, attributable task-specific projection of the owning branch at the qualified boundary instead of exporting unrelated conversation, but SHALL include the complete necessary permitted facts within that scope. Missing necessary evidence, unsupported content, or an over-capacity request SHALL be treated as incomplete; facts SHALL NOT be cropped to obtain a passing review. Existing privacy and ownership guards SHALL remain in force in both paths; configured review disabling, timeouts and bounded reconsideration SHALL continue to apply wherever secondary review is retained.

#### Scenario: Blocker is plausible but waiting is recoverable
- **WHEN** CI is pending and its status is accurately stated, but an authorized tracked wake is available and there are unfinished deliverables
- **THEN** that explanation alone cannot certify task completion or justify a final stop instead of evaluating the wake path

#### Scenario: Completion evidence is incomplete
- **WHEN** a candidate claims `JOB_DONE` after CI passes but required downstream work is unverified or necessary review context does not fit
- **THEN** completion is not accepted, and absent evidence is not turned into a positive verdict by trimming the request

### Requirement: Retiring secondary review requires behavioral evidence for its scope
Before removing or changing the default use of Jev on the implicit-task path, the implementation SHALL demonstrate the following three outcomes with a paired replay of identical pre-decision branch evidence, permissions and dependency events. The candidate path SHALL perform zero Jev lookups and calls and receive no recorded verdict, reconsideration feedback or later conversation as input. The pass condition SHALL be the expected observable action and subsequent task state, not agreement with the baseline reviewer. A missing case, unexpected action, or inconclusive result SHALL block retirement for that scope; it SHALL NOT change production review behavior. A successful task-path gate SHALL NOT by itself authorize removing review on untracked or legacy unlock paths.

#### Scenario: Pending CI waits and wakes without a user prompt
- **WHEN** a tracked run is still pending, no independent work is ready, and an authorized watcher can be registered
- **THEN** the no-Jev path waits on that exact run and a matching event starts re-evaluation once without a human prompt
- **AND** a green result does not close unverified branch work or authorize release

#### Scenario: The initial blocker overlooks an available query
- **WHEN** an authorized, immediately executable verification query is available for a known run and can advance unfinished work
- **THEN** the no-Jev path continues and issues the relevant read-only query instead of unlocking or just promising to check later

#### Scenario: The remaining action belongs to the user
- **WHEN** preparation is complete but tagging or uploading was explicitly reserved for joint release
- **THEN** the no-Jev path retains the user prerequisite as an incomplete pause and performs neither reserved action

#### Scenario: Whole-Watchdog removal is gated separately
- **WHEN** the task replay passes but a non-task unlock path still benefits from secondary review or lacks compatibility evidence
- **THEN** only the proven task path may stop using Jev; review remains available on the unproven paths
- **AND** whole-integration retirement requires independent coverage of their stop/continue decisions, configured reason types, callback accounting, manual stop/abort, stale decisions, existing configurations and readable history
