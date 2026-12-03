## MODIFIED Requirements

### Requirement: Each response attempt has a hard one-response boundary
One attempt SHALL admit at most one completed model response and the permitted result write requested by that response. It SHALL allow the admitted write to complete before evaluating the file and SHALL prevent the agent loop from automatically requesting a second model response after tool success, tool failure, or missing submission. The single-response limit SHALL be enforced by execution control rather than prompt wording or a deprecated turn-budget field. Provider-owned transport retries SHALL remain subject to their existing policy and SHALL NOT be represented as model-format correction attempts or guaranteed single HTTP requests.

For each private decision, Continue SHALL respect Pi's effective configured `retry.enabled` for the owning session's location and project trust. When enabled, Pi SHALL control native retries of eligible provider errors within the same child prompt; when disabled, Continue SHALL NOT enable native retries. This policy SHALL apply to the initial inquiry, corrections and any authorized reconsideration. Intermediate provider failures SHALL NOT start another fork or watchdog prompt, advance the result-attempt ordinal, consume `maxContinue`, publish an outcome, or produce a terminal failure notice. Only the current owner's settled response SHALL be evaluated.

A terminal provider error after native retries SHALL follow the execution-failure and retained-session diagnostic path, not the invalid-format path. The private inquiry SHALL NOT retry itself, spawn a substitute child, or emit a second private model response. Instead, the terminal failure SHALL be reported as one logical watchdog failure to the terminal-outcome gate, which decides bounded ordinary recovery in the main session under the shared `maxContinue` budget. The private child session and its retained JSONL remain diagnostic evidence only.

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
- **AND** the terminal-outcome gate applies bounded ordinary recovery in the main session, subject to the shared `maxContinue` budget and the consecutive-failure ceiling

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

### Requirement: Format correction stays in the same child session
The private runner SHALL retain one child session for the initial inquiry, its format corrections, and any one optional review-triggered reconsideration. Each inquiry SHALL permit at most three consumed response attempts: the initial response and at most two corrections. After an invalid response, the runner SHALL append its concrete safe validator diagnostic and correction instruction to that child, reset the result file, and authorize the next single-response attempt without settling the foreground handoff or entering the main model. A valid candidate awaiting review SHALL not settle the handoff. One definite review challenge SHALL start a separate reconsideration inquiry in the same child with its own three-response allowance; no second review or reconsideration SHALL occur. Cancellation, stale ownership, setup failure, and provider failure SHALL NOT be charged as model-format errors.

Exhausted format correction (three invalid responses) SHALL produce one logical watchdog failure eligible for the same bounded ordinary recovery as a provider execution failure: no fourth private response, no new private fork, and no invented decision. The terminal-outcome gate decides whether to hand off ordinary continuation in the main session under the shared budget and consecutive-failure ceiling.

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
- **WHEN** the one permitted semantic reconsideration begins after an initial valid unlock candidate
- **THEN** it uses the same child session and at most three single-response attempts of it
