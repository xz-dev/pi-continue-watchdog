## ADDED Requirements

### Requirement: Result-only corrections retain the original bound
A Continue decision SHALL use the existing three-invalid-answer limit without adding grace rounds. A consumer-authorized reconsideration SHALL remain separately bounded in the same child.

#### Scenario: The result-only decision never submits valid output
- **WHEN** the child returns three normally settled invalid terminal answers
- **THEN** the decision ends through existing failure policy without a fourth correction or a finalization prompt.
