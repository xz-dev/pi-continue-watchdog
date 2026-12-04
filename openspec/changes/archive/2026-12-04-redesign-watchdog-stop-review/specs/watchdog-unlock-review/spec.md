## REMOVED Requirements

### Requirement: Macro evidence preserves effective conversation and source roles
**Reason**: Open-ended historical selection is not the agreed review input.
**Migration**: Use the bounded stop-review packet below, not a historical delivery/obligation dossier.

### Requirement: Tool reduction does not erase questionnaire answers
**Reason**: The reviewer must not receive text returned by a tool, including free-text questionnaire replies.
**Migration**: Eligible original user messages govern the goal. Structured return values may pass under the projection rules; a tool's returned text never becomes goal authority.

### Requirement: Task outcome review tests completion and recoverability
**Reason**: The reviewer judges the current proposed end against user intent, not the completeness of a model-maintained task ledger.
**Migration**: Use the stop-review protocol below. Any claimed automatic wake remains subject to host verification.

### Requirement: Final judgment replaces transport accounting as the acceptance condition
**Reason**: The old closed set of answers cannot express a direct request for ordinary continuation separately from reconsideration.
**Migration**: Validate a current typed response under the decision rules below. Do not synthesize missing answers or invent usage telemetry.

## ADDED Requirements

### Requirement: Stop review receives the goal, ten main-agent loops and the proposed reason
For each eligible initial AI pause or final stop, the reviewer SHALL receive the user-sourced goal (or a stated gap), the proposed disposition and reason, and at most the latest ten eligible loops from the active main-agent branch, ordered oldest to newest. A loop is one main-agent model reply with its visible assistant text and associated tool calls, arguments and available structured returns. Parallel calls in one reply count as one loop; a reply without calls also counts. Use all available if fewer than ten. Exclude watchdog/private/reviewer exchanges, hidden thinking, sibling branches, and host-excluded material. Do not fetch earlier loops to fill an evidence gap, or substitute transcript summaries or raw tool outputs. The frozen boundary, privacy and packet admission limits still apply.

#### Scenario: Eleven loops with parallel calls
- **WHEN** eleven eligible replies precede a proposed pause, the tenth reply contains three calls, and private control turns are interleaved
- **THEN** include replies two through eleven and the three correlated calls within their one reply; no control turn, sibling or older loop enters the window

#### Scenario: Short or incomplete window
- **WHEN** only two eligible replies remain after compaction and one call has not returned
- **THEN** include two loops, identify the unreturned call as pending or unknown, and do not reconstruct missing history

### Requirement: Tool results retain structured values but never returned prose
The tool portion SHALL include eligible call names and arguments (with existing privacy exclusions), and attributable, safe structured result fields where actually supplied. Decide by field purpose, not JSON type: an enum string such as `status: completed`, a boolean error flag, a numeric exit code or a typed count may pass; stdout, stderr, logs, exception messages, textual content blocks, file bodies, arbitrary strings, binary attachments and unrecognized nested payloads SHALL NOT. Do not derive return values by parsing or summarizing returned text. Correlate results to their calls; absence is not success. A field named `details`, `result` or `output` being a JSON object does not authorize copying it wholesale. Apply secret and host-exclusion rules to both arguments and returns.

#### Scenario: Nonzero exit with verbose diagnostics
- **WHEN** a `bash` call with a visible command returns a structured `exitCode: 1` plus error text, stdout and stderr
- **THEN** the reviewer sees the call, permitted arguments and exit code, but none of the returned text and no inferred explanation for the failure

#### Scenario: Nested payload, text only or missing metadata
- **WHEN** one result contains a typed status and a nested free-text error, another only an error flag and prose saying `exit 17`, and another has not returned
- **THEN** preserve the first status and second flag only; no nested message, invented exit code or successful result for the third call appears

### Requirement: Review only a proposed end and distinguish three decisions
An ordinary continue SHALL NOT call the reviewer. For a valid current initial pause/final-stop proposal, enabled review SHALL accept the proposed disposition, request one reconsideration with feedback, or direct normal continuation of existing authorized work. A reconsidered proposal still needs the host's ordinary authorization, lock and wake checks; do not recursively review it. Unsupported, malformed, dropped, oversized, unavailable, stale and explicit insufficient-evidence results SHALL NOT count as approval. Require a live valid terminal typed answer, the required answer not dropped, and no context overflow before using a verdict. Preserve available usage as reported, not fabricated. Apply bounded recovery on a current eligible technical failure; stale, superseded and human stop paths have no review effects. Direct continuation from a valid verdict is not a failed check.

#### Scenario: Review returns continue instead of requesting another reason
- **WHEN** the reviewer finds a concrete outstanding authorized action and returns a valid continue decision
- **THEN** emit one ordinary continuation with that next step, no extra inquiry, stopping status or new authority

#### Scenario: Reconsider the reason once
- **WHEN** the reviewer requests reconsideration of a proposed final stop
- **THEN** the decision-maker may return a revised reason or choose to continue; no unlock or pause is announced while reconsideration is pending

#### Scenario: Forced stop is not conditional on model approval
- **WHEN** the user explicitly stops the watchdog, or a terminal host fence disallows further work
- **THEN** honor the boundary without consulting review or falling back to another turn
