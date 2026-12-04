## Why

The main agent can end its turn after saying that it needs a user decision or approval, leaving the watchdog to accept a pause before the agent opens the available `ask_user_question` interaction. The stopping basis matters, not the wording: “I need your approval before publishing” is an approval request even without a question mark.

## What Changes

- Treat an unresolved clarification or approval that can be requested through `ask_user_question` as an available next step when the main agent has only communicated it in prose. The next step is to ask, not to perform the action that needs approval.
- Have unlock review catch the same omission when the initial decision proposes a pause or stop. An eligible correction hands off only the specific question to the main agent; it does not grant authority or change the approval boundary.
- Preserve real pauses for external user actions, explicit stops, and cases where the tool is unavailable or cannot satisfy the interaction. Do not re-ask after an existing request is pending, answered, declined, or cancelled for unchanged scope.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `watchdog-unlock-review`: Detect an actionable, not-yet-issued questionnaire in a proposed end and route it to an ask-only main-agent continuation.
- `decision-response-contract`: Distinguish the immediately executable act of asking for input from the action blocked on that input.

## Impact

Affects initial decision guidance, unlock review policy, and the main-session continuation that delivers the question. Reuses the existing questionnaire tool, continuation budget, and host checks. No new tool, tool dependency, or approval mechanism.
