# automated-continuation-message Specification

## Purpose

Ensures every automatic continuation is clearly attributed to the watchdog, carries its model-generated reason, and cannot be mistaken for user approval or authorization.

## Requirements

### Requirement: Automated continuation attribution
The system SHALL identify every automatic continuation message as originating from the pi-continue-watchdog extension and SHALL state that the message is not a message or request from the user.

#### Scenario: Provider receives automatic continuation
- **WHEN** the watchdog accepts a continue decision and triggers the next model turn
- **THEN** the continuation content identifies the pi-continue-watchdog extension as its source
- **AND** the continuation content states that it is not a user message or request

### Requirement: No implied user authorization
The system SHALL state that an automatic continuation message is not user approval, confirmation, consent, or authorization and SHALL NOT represent it as permission for an action that requires user approval.

#### Scenario: Prior assistant requested approval
- **WHEN** existing conversation context contains an unresolved request for user approval
- **AND** the watchdog emits an automatic continuation
- **THEN** the continuation message explicitly denies that it supplies the requested approval or authorization
- **AND** instructs the agent to stop and ask the user before performing the approval-gated action

### Requirement: Bounded resumed work
The system SHALL direct the agent to resume only still-needed work already requested and authorized by the user.
It SHALL compare all outstanding session requests against actual delivery, excluding delivered, cancelled, or superseded work.
When new input, approval, or assistance is necessary, it SHALL direct the agent to stop that action and ask the user normally, not call a control function proactively.

#### Scenario: Remaining work needs no new approval
- **WHEN** requested, authorized verification remains incomplete
- **THEN** continuation directs the agent toward that concrete verification

#### Scenario: Remaining work reaches user boundary
- **WHEN** the suggested next action requires permission not yet granted
- **THEN** the agent is instructed to stop that action and ask the user
- **AND** the event does not supply approval or teach an ordinary-turn `cw` call

#### Scenario: Earlier request still missing
- **WHEN** a continuation is selected for an earlier outstanding request
- **THEN** its guidance preserves that request while excluding already delivered or superseded work

#### Scenario: Guidance SHALL preserve explicit permission for unchanged scope and...
- **WHEN** this requirement applies
- **THEN** Guidance SHALL preserve explicit permission for unchanged scope and SHALL not create a new confirmation step merely because the watchdog resumed the agent or a prior assistant reply asked for the same permission.
#### Scenario: Later scope restrictions and genuinely unsatisfied confirmation req...
- **WHEN** this requirement applies
- **THEN** Later scope restrictions and genuinely unsatisfied confirmation requirements SHALL remain controlling.
#### Scenario: A watchdog-generated next-action suggestion SHALL NOT override the...
- **WHEN** this requirement applies
- **THEN** A watchdog-generated next-action suggestion SHALL NOT override the user's scope, constraints, permissions, or latest actual delivery evidence.

### Requirement: Configurable guidance preservation
The accepted next-action reason SHALL appear prominently in a fixed plugin-attributed continuation envelope together with the effective configured continuation guidance, delivery check, and authorization boundary.
The same immutable body SHALL be available to the human and the model, with only presentation styling differences.
Redraw or later configuration changes SHALL NOT regenerate old event text.

#### Scenario: Custom continuation guidance is configured
- **WHEN** a continuation is published with custom guidance
- **THEN** its body includes the accepted next-action reason and configured guidance
- **AND** source attribution and non-authorization statements remain present

#### Scenario: Guidance changes after acceptance
- **WHEN** configuration changes after publication
- **THEN** rendering or reopening the event preserves its original body

#### Scenario: Fixed ordinary continuation text SHALL NOT disclose the reserved fu...
- **WHEN** this requirement applies
- **THEN** Fixed ordinary continuation text SHALL NOT disclose the reserved function's argument contract or require its proactive use.

### Requirement: Provider-facing semantics
The provider-bound continuation SHALL identify Continue watchdog as an automated extension source, not a user message, request, approval, confirmation, consent, or authorization, regardless of provider role conversion. Its accepted reason SHALL be labeled as the plugin's suggested next step, not a verified fact or a user's instruction. Its canonical human-visible body SHALL survive as a text segment without a duplicate independently constructed reason or summary.

#### Scenario: Custom message converts to user role
- **WHEN** Pi converts the continuation to a provider-facing user-role message
- **THEN** its body still states its extension origin and absence of user authorization
- **AND** both readers receive the same accepted next-action text

### Requirement: Visible extension event block
A continuation SHALL remain an extension-owned message distinguishable from user-authored conversation. It SHALL clearly name Continue watchdog and the suggested next step, preserve its runtime-authored RFC 3339 publication timestamp with explicit offset, and avoid a separate receipt-only message. These continuation requirements SHALL NOT force an AI unlock to become model-bound content.

#### Scenario: Human views history
- **WHEN** the user scrolls to an accepted continuation
- **THEN** one extension event identifies its next action and original publication time
- **AND** no additional `Decision received.` row appears for its successful internal exchange

### Requirement: Watchdog events are not additional authority
New shared continuation, exhaustion, and decision-failure bodies SHALL identify the extension as their source and explicitly deny being a user message, request, approval, confirmation, consent, or authorization.
An AI-unlock status SHALL be excluded from model-bound conversation rather than repeating that disclaimer to the user.
No outcome SHALL expand the user's authorization.

#### Scenario: Continuation while approval remains pending
- **WHEN** an automatic continuation is published while a required approval is unresolved
- **THEN** the message supplies no approval and retains the user-boundary rule

#### Scenario: Continuation after permission was already granted
- **GIVEN** the user has authorized the exact remaining action and no separate confirmation requirement is outstanding
- **WHEN** the continuation says that it is not user authorization
- **THEN** its guidance preserves the existing permission instead of asking for the same approval again

#### Scenario: The fixed continuation guidance SHALL also make clear that absence...
- **WHEN** this requirement applies
- **THEN** The fixed continuation guidance SHALL also make clear that absence of new authorization from the plugin does not revoke or reset permission already granted by the user; permission is reevaluated only against actual scope changes, revocations, and applicable unsatisfied requirements.

### Requirement: Action-oriented continuation reason
Each accepted continuation SHALL introduce its normalized reason type and trimmed reason as the Continue watchdog next-action hint.
It SHALL NOT wrap the reason merely as a quoted previous automated result or a JSON history object.
The reason SHALL remain plugin-generated guidance, not new permission, task-completion evidence, or an unconditional instruction.

#### Scenario: Specific next action
- **WHEN** a current decision accepts `VERIFYING` with reason `Run the requested tests.`
- **THEN** the next ordinary request prominently contains a Continue watchdog next-step label and that reason
- **AND** it does not contain the raw `cw` submission or a duplicate prior-result JSON object

#### Scenario: Stale next-action hint requests repeated delivery
- **WHEN** a continuation asks for a proposal summary already present in the latest ordinary reply
- **THEN** its fixed guidance requires checking actual delivery instead of treating that hint as proof of unfinished work
- **AND** the hint supplies neither a requirement to repeat the answer nor permission to start an unrequested next phase

#### Scenario: Guidance SHALL require reconciliation against current user scope an...
- **WHEN** this requirement applies
- **THEN** Guidance SHALL require reconciliation against current user scope and latest delivered results rather than repeating an already-delivered answer or reopening an answered permission question solely because a watchdog reason requests it.
#### Scenario: No extra model request SHALL be used solely to rephrase that reason
- **WHEN** this requirement applies
- **THEN** No extra model request SHALL be used solely to rephrase that reason.

### Requirement: Accepted continue starts one ordinary turn
A current accepted continue verdict SHALL publish one attributed continuation, consume one retry attempt, and start one ordinary work turn under the existing durable-publication, ownership, rollback, and cancellation safeguards. Inquiry dispatch, corrections, unlock status, and invalid decisions SHALL start no ordinary work turn by themselves.

#### Scenario: Continue verdict accepted
- **WHEN** a valid current continue result is accepted and publication succeeds
- **THEN** exactly one continuation starts ordinary work and consumes one attempt

#### Scenario: Unlock verdict accepted
- **WHEN** a valid current unlock result is accepted
- **THEN** no ordinary continuation or acknowledgement-only model turn starts
