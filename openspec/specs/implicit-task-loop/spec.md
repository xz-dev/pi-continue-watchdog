# implicit-task-loop Specification

## Purpose
Defines how the watchdog projects the user’s current intent for stop review without turning that intent or legacy task snapshots into execution authority or lifecycle state.

## Requirements

### Requirement: Only user intent supplies the review goal
The watchdog SHALL represent the goal as the applicable user's request and explicit amendments, restrictions and withdrawals in their original meaning and order on the active branch.
It SHALL use eligible user input under the existing provenance and privacy rules.
It SHALL NOT replace the user's goal with a model-authored backlog or accept agent text, tool results, callback messages, workflow boilerplate, reviewer decisions or legacy task snapshots as new user intent.

#### Scenario: Original goal and a later restriction
- **WHEN** the user requests release verification and later says not to publish
- **THEN** review sees both the request and the later restriction; a subsequent tool success or agent claim cannot remove the restriction

#### Scenario: Unavailable or compacted goal
- **WHEN** retained eligible user evidence does not establish the goal or a material restriction
- **THEN** represent the gap without restoring discarded raw text, borrowing sibling history, or deriving permission from the model's account

#### Scenario: A legacy pause survives in history
- **WHEN** Pi already delivered a correlated completion in a current ordinary turn and its branch contains an old `paused` task record but no new user entry
- **THEN** the old record neither stops the turn nor grants permission; assess the new proposal under current ownership and require a real registration before reporting automatic resume

#### Scenario: The goal SHALL be supplied only for reviewing a proposed end to aut...
- **WHEN** this requirement applies
- **THEN** The goal SHALL be supplied only for reviewing a proposed end to automatic work; it SHALL NOT choose a disposition, authorize a new action, create a lock, close work or schedule a continuation.
#### Scenario: Absence of a usable goal SHALL be explicit, not an invented goal or...
- **WHEN** this requirement applies
- **THEN** Absence of a usable goal SHALL be explicit, not an invented goal or a veto on an otherwise eligible continuation.
