## MODIFIED Requirements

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

