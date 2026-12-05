## ADDED Requirements

### Requirement: A result-only Continue decision cannot exhaust an evidence allowance
The private Continue decision SHALL start with only its designated result action. The absence of evidence tools SHALL NOT open the post-evidence finalization window.

#### Scenario: A result-only model begins its private decision
- **WHEN** the owned decision issues its initial request
- **THEN** it explicitly asks for the designated result file and does not expose any evidence helpers or start a finalization window.
