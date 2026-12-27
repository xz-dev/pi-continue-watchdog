## MODIFIED Requirements

### Requirement: Built-in WAIT_CALLBACK reason type
Default `reasonTypes` SHALL remain `JOB_DONE`, `WAIT_USER`, `JOB_BLOCKED`, and `WAIT_CALLBACK`. A valid configured list SHALL replace those defaults. Only the host SHALL select the configured built-in `WAIT_CALLBACK` effect for a verified dependency suspension. It SHALL retain the lock, suspend automatic watchdog activity, charge one shared unit from each ledger and finish the current inquiry without an acknowledgement-only turn. A private submission, including an old `unlock`/`WAIT_CALLBACK` pair, MUST NOT select this effect.

#### Scenario: Default unlock with WAIT_CALLBACK
- **GIVEN** a current decision, one unit used on each ledger with `maxContinue: 3`, and an exact live dependency wake
- **WHEN** the host commits suspension after applicable review and normal guards
- **THEN** the lock remains held, usage becomes two on each ledger and automatic inquiries and continuations are suspended
- **AND** one quiet waiting status is eligible, with one idle-qualified `user-ready` hook carrying `STOP_KIND=WAIT_CALLBACK`, `REASON_TYPE=WAIT_CALLBACK` and the trimmed reason

#### Scenario: Custom list excludes callback reason
- **WHEN** the effective list omits the built-in callback type
- **THEN** the host does not silently restore it, create a managed wait, charge a suspension or invent a callback meaning for a custom label

#### Scenario: The exception belongs to the validated action and built-in type pair
- **WHEN** an assistant promises a callback, a custom label looks similar, or a legacy payload requests a callback
- **THEN** none of those facts authorizes suspension, even when a reviewer agrees
- **AND** completed work and other actual unlocks still release the lock

#### Scenario: This accepted suspension SHALL consume one unit of the plugin's sha...
- **WHEN** a verified suspension commits
- **THEN** it spends exactly one unit of each existing ledger without resetting the cycle or previous usage

#### Scenario: No new action, duration, timer, poll, fabricated callback, or ordin...
- **WHEN** an external task is incomplete
- **THEN** the watchdog adds no wait duration, timer, poll, simulated completion or ordinary-turn stopping function

#### Scenario: Other unlock reasons, including JOB_DONE, SHALL retain actual unloc...
- **WHEN** the host accepts an actual unlock, including a verified delivery claim
- **THEN** it releases the lock without starting a wait

### Requirement: Decision-only callback wait guidance
Only the private inquiry SHALL ask the model to identify an unmet dependency. No prompt or tool declaration SHALL offer a model-selected callback, waiting duration, watcher or lock effect. Startup guidance and ordinary continuation bodies MUST NOT teach proactive callback-control calls. The host SHALL explain a committed wait as a lock-retaining suspension, not completion or required user action. Native callback-driven workflows SHALL NOT be converted to polling or watchdog sleeps.

#### Scenario: Native callback workflow
- **WHEN** no independent authorized work remains and another agent is the prerequisite
- **THEN** the private inquiry can cite that dependency without deciding whether it will wake the session or requesting a deadline

#### Scenario: Ordinary run copies the callback payload
- **WHEN** ordinary work quotes a prior callback result or calls a similarly named tool
- **THEN** it gains no watchdog authority over lock, suspension, accounting or notification

#### Scenario: Job lacks a callback
- **WHEN** a remote job offers no verified route back to the parent
- **THEN** no guidance promises a wake; a continuation requires a specific productive action that is authorized and allowed by the applicable monitoring rules
- **AND** otherwise the host reports the incomplete blocker and what needs to change, without suggesting a watchdog delay

#### Scenario: Callback suspension SHALL neither demand user action nor assert ext...
- **WHEN** a verified dependency is pending
- **THEN** waiting does not claim completion or require user intervention

#### Scenario: For non-callback work, decision guidance SHALL require an available...
- **WHEN** work has no callback and a specific authorized action is available now
- **THEN** guidance identifies the action rather than asking for a delay or a polling loop

### Requirement: Managed task wait binds to current wake authority
A managed wait SHALL require the selected dependency to be active, no independent authorized step to remain, and a live route for the exact owner and dependency. The route MUST be able to return control to the owning parent on termination, including failure. The host SHALL verify current session, branch, work revision, cycle and ownership at admission and delivery. A job handle, subscription to general activity, launch message, model assertion, review or saved wait alone MUST NOT establish registration. Existing native callbacks outside managed waits SHALL remain compatible.

#### Scenario: Matching wake arrives during evaluation or busy work
- **WHEN** the exact dependency settles while registration is being established, review is in progress or ordinary execution is temporarily busy
- **THEN** the observation is not lost and cannot commit a stale wait
- **AND** a current undelivered result is reconciled once when the existing gates permit it; a pre-commit terminal result spends no suspension unit

#### Scenario: Job text or stale wake does not match
- **WHEN** output merely describes a wake, or an event belongs to a sibling branch, previous run instance, replaced revision or revoked registration
- **THEN** it cannot establish a wait, resume the selected work or consume an allowance

#### Scenario: Resume cannot recover a live wait binding
- **WHEN** a saved wait is reopened without a verified live registration or authoritative outcome
- **THEN** the remaining dependency is incomplete and no past lock or automatic wake is restored

#### Scenario: Registration is lost
- **WHEN** a committed registration fails or is revoked without a safe delivery route while the host still owns the wait
- **THEN** the host ends that wait and visibly reports incomplete work unless a current authorized handoff can proceed
- **AND** no timer, stale retry, second suspension charge or success claim is produced

#### Scenario: Evidence that a job is merely pending, a candidate's assertion that...
- **WHEN** a pending status, reviewer approval or past wait is the only evidence of a callback
- **THEN** no live registration is established

#### Scenario: The watchdog SHALL NOT create a timed-wait or model-polling lifecycle
- **WHEN** no new dependency event arrives
- **THEN** elapsed time alone cannot start another inquiry, check or work turn

#### Scenario: Existing native callbacks outside managed implicit waiting and the...
- **WHEN** a native producer starts ordinary work outside a managed wait
- **THEN** the existing activity and callback accounting rules still apply without a second watchdog-triggered turn

## ADDED Requirements

### Requirement: Dependencies are local to the decision and source
The host SHALL make a bounded view of attributable dependency references, source kinds, safe distinguishing labels and observed states available to the private roles. References MUST retain their meaning across rounds of one negotiation and MUST NOT grant access to arbitrary sources. The added view SHALL exclude raw task bodies, file paths, credentials, raw tool results and sibling history. The host SHALL check the selected source against current evidence before commitment. It MUST NOT route by guessing from model prose, an arbitrary ID, a path or a different job in history.

#### Scenario: A local child and a CI run coexist
- **WHEN** the blocker cites the current child and an unrelated GitHub run is visible
- **THEN** only the child's evidence is considered for that wait; the host neither queries GitHub nor registers the CI run on its behalf

#### Scenario: Missing or ambiguous dependency
- **WHEN** the blocker lacks a reference, cites a foreign or expired reference, or available evidence cannot bind the selection uniquely
- **THEN** no external lookup from that untrusted value, automatic wait or fallback to another candidate occurs
- **AND** the user receives the unresolved prerequisite if no independently authorized action is available

#### Scenario: A genuine follow-up refers to an earlier launch
- **WHEN** the user resumes work on the same branch and the original launch remains attributable and relevant
- **THEN** the new decision can resolve that dependency from current evidence without inheriting an old decision's registration or treating the launch as current liveness

### Requirement: Child termination and parent delivery are distinct
The host SHALL reconcile a supported child's current attributable state with relevant lifecycle events, including termination before normal completion delivery. The host MUST distinguish running work, a result, a confirmed failure, process exit without a known outcome and a parent turn actually starting. A native delivery SHALL take precedence over a competing watchdog handoff. For the same dependency outcome the watchdog MUST NOT add a second turn, duplicate consumption or duplicate publication. A display-only notice SHALL NOT count as ordinary execution.

#### Scenario: Failed before the first inquiry
- **GIVEN** a launch promised a completion notification but the matching runner failed before the worker started and no result notification was published
- **WHEN** the host prepares the first decision after that failure
- **THEN** the current view identifies the failure despite a stale active summary; this child is ineligible for suspension
- **AND** the host does not require the missing notification or a user prompt to discover the recorded failure

#### Scenario: Startup failure after suspension
- **GIVEN** one current verified wait on a child with a live failure route
- **WHEN** matching evidence confirms startup failure without a native delivery and the host owns the fallback
- **THEN** the wait resolves once through a guarded authorized reassessment or a visible incomplete pause, not another wait for the dead worker

#### Scenario: Normal return and exit signals race
- **WHEN** completion, exit and native parent work occur in either order or signals repeat
- **THEN** a native parent turn handles the result once and the watchdog sends no competing turn; an early exit alone never implies a completed task
- **AND** a display-only notice does not resume a suspended cycle without actual ordinary work

#### Scenario: Unknown outcome or unavailable integration
- **WHEN** a host cannot prove the selected run's current state, delivery ownership or failure route
- **THEN** it does not compete with possible native delivery, infer success or leave an unverifiable automatic wait; it identifies the gap if no safe action exists

#### Scenario: A late signal follows takeover
- **WHEN** the user unlocks, cancels or replaces the branch or the owner shuts down before a signal is delivered
- **THEN** the former registration cannot start work, restore a lock, spend budget or publish into the new cycle

### Requirement: GitHub waits preserve exact run identity
Only an attributable GitHub Actions dependency SHALL use the existing GitHub verification and watcher path. The host MUST verify the selected repository, run ID and known revision under current trust and authorization rules. A matching terminal result SHALL prompt inspection of outstanding authorized work at most once, never establish overall delivery or authorize publication.

#### Scenario: Pending becomes terminal
- **WHEN** a verified CI run with no independent work becomes terminal, including before registration returns
- **THEN** the current parent can process that outcome once, without starting a second watcher or assuming the release is complete

#### Scenario: Wrong revision or missing credentials
- **WHEN** the watcher returns a different run or head, or authentication is required
- **THEN** no suspension commits against that result; authentication remains a user boundary and a mismatch never binds a different run
