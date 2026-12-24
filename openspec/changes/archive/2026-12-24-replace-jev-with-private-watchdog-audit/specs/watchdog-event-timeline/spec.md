## ADDED Requirements

### Requirement: Unresolved disagreement leaves one durable human notice
On the third distinct valid Auditor rejection in a genuine user-message cycle, the host SHALL unlock and record one persistent human-only notice on the owning branch, regardless of the number of negotiations. It SHALL give the rejection count, the Advocate's last grounds, the Auditor's specific objection and the fact that user intervention is needed. It SHALL exclude private prompts, sensitive data, raw lookup output and private locators. It SHALL NOT claim task completion, accepted pause, technical failure or budget exhaustion.

#### Scenario: Third rejection without agreement
- **WHEN** the Auditor rejects the third valid stop over the scope of a signing restriction
- **THEN** the user sees both sanitized positions and 3/3 after reopening history
- **AND** no automatic continuation, callback, additional review, duplicate unlock notice or model-visible message follows for that cycle

#### Scenario: Third rejection in a different negotiation
- **WHEN** two previous negotiations each ended in a concession and the next Auditor rejects a different stop in the same user-message cycle
- **THEN** one unlocked 3/3 notice shows the latest proposal and objection, not an earlier dispute or a continuation-limit notice

#### Scenario: Duplicate or stale delivery
- **WHEN** a final rejection repeats or arrives after takeover
- **THEN** no duplicate notice or effect on replacement work occurs
