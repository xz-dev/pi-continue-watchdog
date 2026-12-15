## ADDED Requirements

### Requirement: A matching human answer ends the ask-only restriction

For an ask-only handoff from the initial decision or unlock review, the watchdog SHALL admit at most one ask_user_question before an answer. It MUST reject a batch that mixes that call with others. Only a successful, non-cancelled, finalized result with a substantive human response to that question in this run SHALL end the restriction. An option, typed answer or nonempty multi-selection qualifies. The watchdog SHALL NOT infer an answer from tool success, an audit, a quotation or an old record.

#### Scenario: Initial ask-only decision receives a clarification
- **GIVEN** the initial decision requested a single questionnaire about the report format
- **WHEN** the user types “CSV with a header” in that questionnaire
- **THEN** the main agent can use ordinary tools for the requested report in the same run without another watchdog decision

#### Scenario: A multi-selection contains no free text
- **WHEN** the matching questionnaire returns two user-selected options and no typed text
- **THEN** the selection counts as an answer and ends the restriction

#### Scenario: A mixed batch tries to act before the answer
- **WHEN** the assistant requests a questionnaire and a file edit in one batch while restricted
- **THEN** neither call executes and no later answer can revive the rejected batch

#### Scenario: Another call arrives before a valid answer
- **GIVEN** the single allowed questionnaire has been dispatched
- **WHEN** another question or an ordinary tool is requested without a valid answer
- **THEN** no further call is admitted under that handoff

#### Scenario: The questionnaire does not yield an answer
- **WHEN** the questionnaire is cancelled, fails, is skipped by review, or returns empty, malformed or missing answer data
- **THEN** the watchdog does not release the restriction for that run or treat the outcome as permission
- **AND** the existing settlement and takeover rules still retire the handoff without leaking restrictions to later work

#### Scenario: An unrelated result resembles an answer
- **GIVEN** the current handoff is waiting for a specific question
- **WHEN** an answer from a different call, question, branch, session or retired handoff is observed
- **THEN** that result cannot lift the current restriction or affect a later handoff

### Requirement: Releasing ask-only restores ordinary handling without granting authority

After a valid answer, the watchdog SHALL remove the question-only filter before the next response in that run. It MUST NOT strip later calls, rewrite tool use as a stop, or require settlement, a new prompt, idle or another continuation. Release SHALL NOT change the lock, budget or publication, and SHALL NOT force work. A duplicate observation SHALL have no further effect.

#### Scenario: Answer processing is not another continuation
- **GIVEN** a published ask-only handoff has already spent its continuation unit
- **WHEN** the same successful response is observed twice
- **THEN** the restriction ends once without a lock transition, additional charge, new watchdog message or extra model request from the watchdog
- **AND** a subsequent natural stop or native interruption keeps its ordinary meaning

### Requirement: An answer does not grant authority

Guidance SHALL require the main agent to interpret the answer under the current scope and permission and workflow rules. A refusal is an answer, not a cancellation. Neither the handoff nor the reply SHALL authorize a dependent action. The agent SHALL honor a refusal, narrower scope or stop and SHALL NOT repeat the question.

#### Scenario: The user explicitly refuses publication
- **GIVEN** the user requested a local report and publication needs separate consent
- **WHEN** the user answers “No, keep it local”
- **THEN** the agent can finish the local report in the same run but must not publish or ask again about that decision

#### Scenario: A separate requirement still applies
- **WHEN** the user answers a planning question but implementation still requires a separate workflow invocation
- **THEN** the agent can process the reply normally but cannot substitute it for that invocation
