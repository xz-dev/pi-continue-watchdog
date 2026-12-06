## Why

In one session the watchdog made ten valid `WORK_REMAINS` decisions for the same implementation step. The work really was unfinished, but after the first continuation the main assistant said it was waiting for a workflow switch; repeating the task description did not establish that it could run now.

## What Changes

- When a continuation returns with a specific unmet prerequisite, require the next private decision to address that prerequisite before directing the same action again. The reason for proceeding must identify evidence that the prerequisite was met or did not apply.
- If the user must act and no other authorized work can proceed, use the existing wait or eligible ask-only path. If existing authorization already resolves the issue, proceed without requesting it again.
- Verify both outcomes at the initial-decision boundary, not just at the stop reviewer. An empty reply or lack of tool calls alone is not a reason to stop.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `decision-response-contract`: distinguish an outstanding deliverable from an executable next action after the main assistant reports a prerequisite for that action.

## Impact

Affects the private decision's evidence and guidance, the behavior contract, and focused decision tests. Uses existing result fields, stop review, questionnaire routing, and continuation budget. No new configuration, public protocol, or review of ordinary continuations.
