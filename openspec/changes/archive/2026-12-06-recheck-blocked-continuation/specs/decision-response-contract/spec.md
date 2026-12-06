## ADDED Requirements

### Requirement: Recheck a reported prerequisite before repeating a continuation

When an ordinary watchdog continuation is followed by a main-assistant report that a specific prerequisite prevents the directed action, the next initial private decision SHALL assess that prerequisite against the user's instructions, applicable workflow restrictions, and observed results before directing that action again. A repeated ordinary continue for that action SHALL identify in `reason_content` the evidence that satisfies the prerequisite or shows why it does not apply. This evidence need not be new. An unfinished task, an earlier automated recommendation, or the absence of a user objection SHALL NOT by itself establish that the action is executable.

If the prerequisite remains unresolved, the decision SHALL NOT direct the blocked action, even under a different description. It SHALL retain independently executable authorized work if any; otherwise it SHALL use the existing disposition for the outstanding prerequisite. A questionnaire SHALL NOT substitute for a required workflow invocation. An assistant's assertion alone SHALL NOT revoke the user's existing authorization. Silence or lack of tool use alone SHALL establish neither a new prerequisite nor resolution of a reported one.

#### Scenario: An explicit workflow switch is still required
- **WHEN** the current workflow requires a separate user invocation before implementation, a continuation directs implementation, and the main assistant reports that it is waiting for that invocation
- **AND** the user previously asked to develop the feature but has not supplied the required invocation, and no independent authorized work remains
- **THEN** the next initial decision proposes waiting for the user and names the missing invocation; it neither directs implementation again nor substitutes a questionnaire for the invocation

#### Scenario: Earlier permission resolves the reported prerequisite
- **WHEN** the user explicitly authorized switching to implementation after planning, that workflow permits the switch, planning is complete, and the main assistant responds to a continuation by asking the user to authorize the same switch again
- **THEN** the next initial decision SHALL direct implementation without another confirmation and identify the user's authorization and why no separate invocation is required

#### Scenario: The missing decision can be obtained in Pi
- **WHEN** the main assistant responds to a continuation by identifying a specific unanswered approval, no independent work remains, and asking through the main questionnaire is eligible under the existing ask-only rules
- **THEN** the next initial decision directs only that question, not the action awaiting approval

#### Scenario: A text-only turn has no reported prerequisite
- **WHEN** a continuation produces a partial written deliverable without tool calls and the remaining writing is authorized and executable
- **THEN** the next decision can continue the writing without inventing a blocker, requiring new user evidence, or adding stop review
