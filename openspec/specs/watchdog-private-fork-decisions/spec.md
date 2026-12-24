# watchdog-private-fork-decisions Specification

## Purpose

Keep watchdog decision execution and format correction in one private fork session, with a host-owned JSON result file and a bounded terminal handoff that does not expose orchestration or decision tools to ordinary work.

## Requirements

### Requirement: Decision execution exposes no public orchestration surface
The watchdog SHALL own its decision runner independently of any public subagent extension installed by the user.
Loading the watchdog SHALL NOT register subagent tools, commands, RPC/delegation bridges, agent catalogs, or decision-result functions in the user's session.
Internal agent selection and retry policy SHALL NOT use user-defined agent profiles or public subagent configuration.

#### Scenario: Watchdog is installed without public subagents
- **WHEN** the watchdog starts a decision and no public subagent extension is installed
- **THEN** the private runner is available through the watchdog's own dependency
- **AND** no public subagent or decision-result tool or command is added

#### Scenario: Public subagents is also installed
- **WHEN** the user independently installs a public subagent extension and defines an agent with the same display name as the internal decision agent
- **THEN** the internal runner and policy are unchanged
- **AND** the watchdog neither replaces nor registers duplicate public tools, commands, or runtime state for that extension

#### Scenario: The private child SHALL load only the required watchdog execution h...
- **WHEN** this requirement applies
- **THEN** The private child SHALL load only the required watchdog execution hooks, not ambient extension factories; provider registrations needed for the parent's selected model SHALL remain available without reloading those extensions.
#### Scenario: This is API and session isolation, not an operating-system sandbox...
- **WHEN** this requirement applies
- **THEN** This is API and session isolation, not an operating-system sandbox against trusted code in the same process.

### Requirement: One logical decision inherits a full effective fork
Each logical decision SHALL create one distinct Advocate session from the owning main session's qualified active leaf. Only a reviewable proposal with review enabled SHALL start a separate Auditor from that same effective anchor. Each role SHALL retain its own session identity, result file, applicable model policy and history throughout the negotiation.
The child SHALL use the parent's current provider/model and SHALL use the parent's current thinking level capped by the effective `decisionThinkingCap`: when the cap is `inherit`, or the parent's level is at or below the cap in the order `off` < `minimal` < `low` < `medium` < `high` < `xhigh` < `max`, the child SHALL use the parent's level; otherwise the child SHALL use the cap.

#### Scenario: The main model differs from the configured default
- **WHEN** an eligible main session uses a model other than the user's default
- **THEN** the private child uses that active model and a different session identity
- **AND** the user's selected session and main conversation remain unchanged during the decision

#### Scenario: A high parent level is capped by default
- **WHEN** no `decisionThinkingCap` is configured and the main session's thinking level is `high`, `xhigh` or `max`, and the selected model is neither excluded nor a cache-sensitive Responses/Messages model
- **THEN** the private child uses the parent's provider/model with thinking level `medium`
- **AND** the main session's thinking level remains unchanged

#### Scenario: A parent level at or below the cap is kept
- **WHEN** the effective cap is `medium` and the main session's thinking level is `off`, `minimal`, `low` or `medium`
- **THEN** the private child uses the parent's level unchanged

#### Scenario: A blacklisted model keeps the parent level
- **WHEN** the effective cap is `medium`, the main session's level is `xhigh`, and the selected model `anthropic/claude-opus-4-1` contains the default exclusion entry `claude-opus-4`
- **THEN** the private child uses thinking level `xhigh`

#### Scenario: A gateway model without mid-conversation effort keeps the parent level
- **WHEN** the effective cap is `medium`, the main session's level is `high`, and the selected model uses `openai-responses` without `supportsMidConvoEffort` set to `true`
- **THEN** the private child uses thinking level `high`

#### Scenario: A subscription Responses model keeps the parent level
- **WHEN** the selected model uses `openai-codex-responses` or `azure-openai-responses` and the main session's level is `high`
- **THEN** the private child uses thinking level `high`, whatever its compatibility metadata declares

#### Scenario: A mid-conversation effort model is capped
- **WHEN** the effective cap is `medium`, the main session's level is `max`, the selected model uses `anthropic-messages` or `openai-responses` with `supportsMidConvoEffort` set to `true`, and no exclusion entry matches
- **THEN** the private child uses thinking level `medium`

#### Scenario: Other APIs are capped unless excluded
- **WHEN** the effective cap is `medium`, the main session's level is `high`, and the selected model uses `openai-completions` with no matching exclusion entry
- **THEN** the private child uses thinking level `medium`

#### Scenario: Inherit keeps the parent level
- **WHEN** the effective cap is `inherit` and the main session's thinking level is `xhigh`
- **THEN** the private child uses thinking level `xhigh`

#### Scenario: Correction keeps the capped level
- **WHEN** a capped child needs a format correction or a review-triggered reconsideration
- **THEN** that inquiry runs in the same child with the same capped thinking level

#### Scenario: The main thinking level changes during a decision
- **WHEN** the user changes the main session's thinking level while a capped decision is in progress
- **THEN** the decision is no longer current, as with any other model or thinking change of the source

#### Scenario: Effective history excludes old internal exchanges
- **WHEN** the source branch contains old watchdog inquiry records, a retained native summary, and excluded or sibling material
- **THEN** the child receives the same eligible retained conversation and summary boundary without resurrecting old internal exchanges or sibling history
- **AND** new private decision messages are appended only to the child

#### Scenario: A full fork cannot be established
- **WHEN** the required source session, active leaf, or full-fork projection is unavailable
- **THEN** the operation reports an execution/setup failure without launching a fresh substitute
- **AND** no valid decision, invalid-format charge, or continuation charge is invented

#### Scenario: The cap SHALL NOT raise the child's level above the parent's level
- **WHEN** this requirement applies
- **THEN** The cap SHALL NOT raise the child's level above the parent's level.
#### Scenario: The cap SHALL be skipped, and the child SHALL use the parent's leve...
- **WHEN** this requirement applies
- **THEN** The cap SHALL be skipped, and the child SHALL use the parent's level unchanged, when the lowercase `provider/id` of the selected model contains any entry of the effective `decisionThinkingCapExclude` list, or when the selected model's API is `anthropic-messages`, `openai-responses`,
#### Scenario: azure-openai-responses or openai-codex-responses and the model does...
- **WHEN** this requirement applies
- **THEN** `azure-openai-responses` or `openai-codex-responses` and the model does not declare mid-conversation effort support: only `anthropic-messages` and `openai-responses` models whose compatibility metadata sets `supportsMidConvoEffort` to `true` qualify.
#### Scenario: Models of other APIs SHALL be capped unless excluded by the list
- **WHEN** this requirement applies
- **THEN** Models of other APIs SHALL be capped unless excluded by the list.
#### Scenario: The cap SHALL NOT change the main session's thinking level, and sou...
- **WHEN** this requirement applies
- **THEN** The cap SHALL NOT change the main session's thinking level, and source-currency checks SHALL continue to compare the main session's selected thinking level.
#### Scenario: Format correction, unlock-review reconsideration and every other in...
- **WHEN** this requirement applies
- **THEN** Format correction, unlock-review reconsideration and every other inquiry in the same child SHALL use that same capped level.
#### Scenario: A model that does not support the selected level SHALL be handled b...
- **WHEN** this requirement applies
- **THEN** A model that does not support the selected level SHALL be handled by the host's existing thinking-level handling; the watchdog SHALL NOT add its own provider-specific mapping.
#### Scenario: The child SHALL inherit the full effective active-branch conversati...
- **WHEN** this requirement applies
- **THEN** The child SHALL inherit the full effective active-branch conversation, system prompt state, and tool declarations, subject only to the host's existing compaction, exclusion, and provider-compatibility rules.
#### Scenario: Decision instructions and source supplements SHALL be appended afte...
- **WHEN** this requirement applies
- **THEN** Decision instructions and source supplements SHALL be appended after the inherited conversation rather than replacing it.
#### Scenario: Legacy watchdog folding SHALL apply before inherited decision input...
- **WHEN** this requirement applies
- **THEN** Legacy watchdog folding SHALL apply before inherited decision input is sent.
#### Scenario: No pruned fork, recent-message suffix, alternate-model fallback, or...
- **WHEN** this requirement applies
- **THEN** No pruned fork, recent-message suffix, alternate-model fallback, or silent fresh-context fallback SHALL substitute for an unavailable full fork.
#### Scenario: Inherited tool declarations SHALL NOT grant execution permission
- **WHEN** this requirement applies
- **THEN** Inherited tool declarations SHALL NOT grant execution permission.
#### Scenario: The system SHALL NOT claim byte-identical final provider payloads o...
- **WHEN** this requirement applies
- **THEN** The system SHALL NOT claim byte-identical final provider payloads or guaranteed cache hits across arbitrary provider serializers or third-party transformations, and SHALL NOT claim cache reuse when the capped level differs from the parent's level.

### Requirement: A host-created JSON file is the only decision submission
The host SHALL allocate a private temporary result location unique to the logical decision and initialize its result file to the JSON object `{}` before each response attempt.
It SHALL finish the prior attempt's admitted writes before resetting the file.
A result SHALL be read only after that attempt's one model response and admitted write have settled normally.

#### Scenario: No result was written
- **WHEN** a completed attempt leaves the initialized file as `{}`
- **THEN** required-field validation rejects that response once
- **AND** a statement in the assistant's reply that the decision succeeded does not replace the file

#### Scenario: JSON exists only in the assistant reply
- **WHEN** a completed response prints a valid-looking decision but does not write the designated result file
- **THEN** that printed object is not accepted as a result

#### Scenario: A previous attempt wrote a valid object
- **WHEN** the next authorized attempt starts
- **THEN** the host first resets its result file to `{}` after prior writes have stopped
- **AND** an unchanged old object cannot become the next attempt's decision

#### Scenario: Only one complete JSON object read from the designated regular file...
- **WHEN** this requirement applies
- **THEN** Only one complete JSON object read from the designated regular file SHALL supply the candidate; assistant prose, stdout, a tool result, a claimed success, and another file SHALL NOT supply or repair it.
#### Scenario: Missing, untouched, malformed, and structurally invalid model resul...
- **WHEN** this requirement applies
- **THEN** Missing, untouched, malformed, and structurally invalid model results SHALL follow the bounded invalid-response policy.
#### Scenario: A host filesystem/setup failure SHALL remain distinct from a model-...
- **WHEN** this requirement applies
- **THEN** A host filesystem/setup failure SHALL remain distinct from a model-format error.
#### Scenario: The temporary file SHALL NOT be a durable recovery or authorization...
- **WHEN** this requirement applies
- **THEN** The temporary file SHALL NOT be a durable recovery or authorization store.

### Requirement: Child effects are restricted to the designated result write
The Advocate SHALL be able to write its designated result file without a specialized decision-result function.
Its execution permission SHALL permit at most the one designated result-file write for a response and SHALL reject ordinary work tools, delegation, shell commands, other paths, and replacement through a symbolic link.

#### Scenario: A response includes a file result and ordinary work
- **WHEN** one response requests both the result write and a source-code edit or shell command
- **THEN** the whole response is invalid and neither effect executes
- **AND** the runner remains within the existing correction allowance

#### Scenario: A write targets another path
- **WHEN** the response requests a write outside the host-designated result file
- **THEN** that write is prevented and cannot be accepted as a decision submission

#### Scenario: A response requesting forbidden or mixed tool effects SHALL be reje...
- **WHEN** this requirement applies
- **THEN** A response requesting forbidden or mixed tool effects SHALL be rejected before those effects run and SHALL count once as invalid rather than opening an uncontrolled tool-error loop.
#### Scenario: Access restrictions SHALL be enforced by the runner, not only descr...
- **WHEN** this requirement applies
- **THEN** Access restrictions SHALL be enforced by the runner, not only described in a prompt.
#### Scenario: Parent tool declarations and executable child tools SHALL remain se...
- **WHEN** this requirement applies
- **THEN** Parent tool declarations and executable child tools SHALL remain separate concepts.

#### Scenario: Auditor can investigate but cannot do the work
- **WHEN** a proposal disputes a dependency
- **THEN** the Auditor alone may use bounded allowlisted read-only evidence lookups in permitted scope, separately from its guarded result write
- **AND** the host prevents arbitrary shell, delegation, source edits, secret access, cross-role writes and mixed submission batches before effects

#### Scenario: Branch replacement during review
- **WHEN** takeover, cancellation, branch replacement or loss of ownership invalidates either role
- **THEN** revoke both result authorities before cleanup, cancel both owned children and discard late results without aborting ordinary main work
- **AND** normal completion also releases both sessions and their temporary resources

### Requirement: Each response attempt has a hard one-response boundary
One attempt SHALL admit at most one completed model response and the permitted result write requested by that response.
It SHALL allow the admitted write to complete before evaluating the file and SHALL prevent the agent loop from automatically requesting a second model response after tool success, tool failure, or missing submission.
The single-response limit SHALL be enforced by execution control rather than prompt wording or a deprecated turn-budget field.

#### Scenario: A write would normally cause a follow-up model request
- **WHEN** the first model response requests the admitted result write
- **THEN** the write completes and the attempt stops without an acknowledgement-only or tool-follow-up model response
- **AND** file validation determines whether another authorized correction attempt is needed

#### Scenario: The first response contains no write
- **WHEN** the first response settles without a result submission
- **THEN** that attempt ends after one response
- **AND** only the private correction policy can authorize another response

#### Scenario: A retryable gateway failure recovers
- **GIVEN** Pi native retry is enabled and the private model returns a retryable `502 auth_unavailable` before supplying a result
- **WHEN** a native retry succeeds with a valid result write
- **THEN** the original child prompt yields one candidate for normal validation and review, with no intermediate `Other error` or format correction
- **AND** only the eventual accepted outcome can incur its normal continuation charge

#### Scenario: Native retry exhausts or the provider failure is not retryable
- **WHEN** the current private prompt settles in provider error because Pi has exhausted its retries or classified the failure as non-retryable
- **THEN** Continue records one terminal execution failure, accepts no outcome and reports the exact retained child session or its unavailability under the existing diagnostic rules
- **AND** no format correction, additional private inquiry, or new private model response is issued as a retry of that failure
- **AND** the terminal-outcome gate applies bounded ordinary recovery in the main session, subject to the hard total automatic continuation ceiling and the consecutive-failure ceiling

#### Scenario: Pi retry is disabled
- **GIVEN** Pi's effective setting disables retries, whether globally or by a trusted project override
- **WHEN** the child receives a provider error that would otherwise qualify for native retry
- **THEN** there is no Pi session-level retry and the settled failure uses the same terminal diagnostic path and bounded recovery routing
- **AND** neither the parent settings nor the trust applied to project settings changes

#### Scenario: The user takes over during backoff
- **GIVEN** a native retry is pending for a private decision
- **WHEN** user takeover revokes that decision during backoff
- **THEN** the old child's retry is cancelled without aborting the new main work
- **AND** neither a late success nor a late error publishes a decision, spends a budget unit or displays a stale failure notice

#### Scenario: Provider-owned transport retries SHALL remain subject to their exis...
- **WHEN** this requirement applies
- **THEN** Provider-owned transport retries SHALL remain subject to their existing policy and SHALL NOT be represented as model-format correction attempts or guaranteed single HTTP requests.
#### Scenario: For each private decision, Continue SHALL respect Pi's effective co...
- **WHEN** this requirement applies
- **THEN** For each private decision, Continue SHALL respect Pi's effective configured `retry.enabled` for the owning session's location and project trust.
#### Scenario: When enabled, Pi SHALL control native retries of eligible provider...
- **WHEN** this requirement applies
- **THEN** When enabled, Pi SHALL control native retries of eligible provider errors within the same child prompt; when disabled, Continue SHALL NOT enable native retries.
#### Scenario: This policy SHALL apply to the initial inquiry, corrections and any...
- **WHEN** this requirement applies
- **THEN** This policy SHALL apply to the initial inquiry, corrections and any authorized reconsideration.
#### Scenario: Intermediate provider failures SHALL NOT start another fork or watc...
- **WHEN** this requirement applies
- **THEN** Intermediate provider failures SHALL NOT start another fork or watchdog prompt, advance the result-attempt ordinal, consume either continuation ledger, publish an outcome, or produce a terminal failure notice.
#### Scenario: Only the current owner's settled response SHALL be evaluated
- **WHEN** this requirement applies
- **THEN** Only the current owner's settled response SHALL be evaluated.
#### Scenario: A terminal provider error after native retries SHALL follow the exe...
- **WHEN** this requirement applies
- **THEN** A terminal provider error after native retries SHALL follow the execution-failure and retained-session diagnostic path, not the invalid-format path.
#### Scenario: The private inquiry SHALL NOT retry itself, spawn a substitute chil...
- **WHEN** this requirement applies
- **THEN** The private inquiry SHALL NOT retry itself, spawn a substitute child, or emit a second private model response.
#### Scenario: Instead, the terminal failure SHALL be reported as one logical watc...
- **WHEN** this requirement applies
- **THEN** Instead, the terminal failure SHALL be reported as one logical watchdog failure to the terminal-outcome gate, which decides bounded ordinary recovery in the main session under the hard total automatic continuation ceiling.
#### Scenario: The private child session and its retained JSONL remain diagnostic...
- **WHEN** this requirement applies
- **THEN** The private child session and its retained JSONL remain diagnostic evidence only.

### Requirement: Format correction stays in the same child session
The private runner SHALL retain one Advocate session for the initial inquiry, its format corrections, and at most two review-triggered reconsiderations, subject to the remaining user-cycle allowance. A new fork pair SHALL NOT replenish that allowance.
Each inquiry SHALL permit at most three consumed response attempts: the initial response and at most two corrections.

#### Scenario: Invalid fields are corrected locally
- **WHEN** the first response writes a decision missing `action` and the second writes a valid decision after receiving that exact validation error
- **THEN** both responses have the same child session identity and no new fork is created
- **AND** the outer foreground operation returns only the final valid result

#### Scenario: All three responses are invalid
- **WHEN** an inquiry consumes three invalid responses
- **THEN** the runner returns one decision-failed terminal result and makes no fourth private response request
- **AND** no private continuation or new fork is issued
- **AND** the terminal-outcome gate applies bounded ordinary recovery in the main session, subject to the shared `maxContinue` budget and the consecutive-failure ceiling

#### Scenario: Reconsideration also needs correction
- **WHEN** either permitted semantic reconsideration begins after a valid unlock candidate
- **THEN** it uses the same child session and at most three single-response attempts of it

#### Scenario: After an invalid response, the runner SHALL append its concrete saf...
- **WHEN** this requirement applies
- **THEN** After an invalid response, the runner SHALL append its concrete safe validator diagnostic and correction instruction to that child, reset the result file, and authorize the next single-response attempt without settling the foreground handoff or entering the main model.
#### Scenario: A valid candidate awaiting review SHALL not settle the handoff
- **WHEN** this requirement applies
- **THEN** A valid candidate awaiting review SHALL not settle the handoff.
#### Scenario: One definite review challenge SHALL start a separate reconsideratio...
- **WHEN** this requirement applies
- **THEN** Only cumulative rejections one and two in the same user-message cycle SHALL start a separate inquiry in the current Advocate with its own three-response allowance. The third SHALL end negotiation even on the first audit of a fresh fork pair.
#### Scenario: Cancellation, stale ownership, setup failure, and provider failure...
- **WHEN** this requirement applies
- **THEN** Cancellation, stale ownership, setup failure, and provider failure SHALL NOT be charged as model-format errors.
#### Scenario: Exhausted format correction (three invalid responses) SHALL produce...
- **WHEN** this requirement applies
- **THEN** Exhausted format correction (three invalid responses) SHALL produce one logical watchdog failure eligible for the same bounded ordinary recovery as a provider execution failure: no fourth private response, no new private fork, and no invented decision. The terminal-outcome gate decides whether to hand off ordinary continuation in the main session under the shared budget and consecutive-failure ceiling.

### Requirement: Foreground waiting is cancellable and does not invalidate itself
The foreground operation SHALL keep the main UI responsive and the main session selected while waiting for its terminal result.
A private decision's own activity SHALL NOT be classified as external ordinary work that invalidates that decision or qualifies another concurrent inquiry.
Genuine user takeover, manual unlock, source-branch/session replacement, ownership loss, shutdown, and external-work invalidation SHALL cancel the exact child and revoke its file-result authority.

#### Scenario: The private child begins work
- **WHEN** the owned child changes from idle to generating
- **THEN** that internal activity neither cancels its own decision nor starts a second inquiry

#### Scenario: The user takes over
- **WHEN** genuine new user input starts while the private decision is pending
- **THEN** the old child's result authority is revoked and its work is cancelled
- **AND** the user's complete input follows normal main-session handling without a private queue replay

#### Scenario: Parent-session abort SHALL NOT be used to cancel an unrelated main run
- **WHEN** this requirement applies
- **THEN** Parent-session abort SHALL NOT be used to cancel an unrelated main run.
#### Scenario: No cancelled attempt SHALL be reset or retried until its admitted w...
- **WHEN** this requirement applies
- **THEN** No cancelled attempt SHALL be reset or retried until its admitted writes can no longer affect a later attempt.

### Requirement: Only a current terminal handoff can affect the main session
The parent SHALL receive only a terminal validated decision or a typed terminal failure/cancellation from the private operation.
Before a candidate commits, existing owner, source-session/branch, cycle, external-activity, and publication guards SHALL still qualify.
Accepted fields SHALL pass unchanged through the existing normalization and outcome policy, without a main-model rewrite.
Ordinary continuation work SHALL still run in the main session.

#### Scenario: A valid decision is delivered
- **WHEN** the child returns a valid still-current continuation decision
- **THEN** the parent publishes the existing canonical continuation using that decision's normalized fields
- **AND** no main-model request is made solely to confirm or reword the result

#### Scenario: A valid file arrives after cancellation
- **WHEN** a cancelled child or old temporary file becomes readable after the user has started new work
- **THEN** it cannot unlock, continue, charge, or publish into the replacement cycle

#### Scenario: Private retries completed successfully
- **WHEN** a decision required local corrections before final acceptance
- **THEN** the main conversation contains only the accepted outcome permitted by existing publication rules, not the private retry exchanges

#### Scenario: New private prompts, invalid results, correction messages, tool tra...
- **WHEN** this requirement applies
- **THEN** New private prompts, invalid results, correction messages, tool traffic, and partial output SHALL NOT be appended to the main model conversation, visible transcript, or native summary input; existing accepted outcome presentation and context-excluded audit metadata SHALL remain permitted.

### Requirement: A result-only Continue decision cannot exhaust an evidence allowance
The private Continue decision SHALL start with only its designated result action. The absence of evidence tools SHALL NOT open the post-evidence finalization window.

#### Scenario: A result-only model begins its private decision
- **WHEN** the owned decision issues its initial request
- **THEN** it explicitly asks for the designated result file and does not expose any evidence helpers or start a finalization window.
