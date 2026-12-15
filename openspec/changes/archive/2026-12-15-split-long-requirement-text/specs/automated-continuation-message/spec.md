## MODIFIED Requirements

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
