## MODIFIED Requirements

### Requirement: Final failures disclose truthful session availability to the user
Each current failed logical inquiry SHALL produce at most one new human-only session-retention notice, combined with an existing terminal failure notice where possible. If a final Continue inquiry failure stops automatic work, Continue watchdog SHALL put the diagnostic in its durable human-only terminal failure or pause entry rather than relying on a transient notification for the evidence. Reopening the branch SHALL show that entry without publishing another notice. A failure from which Continue successfully recovers and continues SHALL NOT receive a terminal failure presentation. The notice SHALL identify the watchdog, provide a bounded safe failure summary, and show the full copyable absolute path of its retained JSONL when availability has been verified after settlement. The displayed locator SHALL come from the exact operation's actual native session, not model output, an inferred filename or the currently selected parent session. If no private session was created, or its evidence cannot be retained or verified, the notice SHALL explicitly state that evidence is unavailable and give a bounded safe reason without presenting a missing or unverified file as saved. An evidence failure SHALL NOT hide or replace the original inquiry failure.

#### Scenario: Continue final failure has retained evidence
- **WHEN** a current Continue inquiry fails, automatic work stops, and its private JSONL is accessible after settlement
- **THEN** the durable terminal human diagnostic identifies Continue, the safe failure summary and the full absolute private-session path
- **AND** that path opens the exact failed child's retained JSONL
- **AND** the same evidence is available from session history after reopening without a new notice

#### Scenario: Reflect returns an execution failure
- **WHEN** a current Reflect inquiry returns an execution failure with an accessible private JSONL
- **THEN** the user receives a terminal human diagnostic naming Reflect and that JSONL's full absolute path
- **AND** the failure is not silently treated as an unreported non-success

#### Scenario: Setup fails before a child session exists
- **WHEN** private inquiry setup fails before any private JSONL is created
- **THEN** the human diagnostic reports the inquiry failure and states that no private session was created
- **AND** it does not label the main session or an invented child path as retained evidence

#### Scenario: Setup fails after native fork creation
- **WHEN** setup fails after a private fork JSONL has been created and its locator is known
- **THEN** the same retention and verified-path diagnostic contract applies to that file
- **AND** failure to finish child startup does not by itself discard the known evidence locator

#### Scenario: Evidence becomes unavailable before notification
- **WHEN** a failed operation has a session locator but the file is missing, unreadable or cannot be confirmed as its retained regular session file
- **THEN** the diagnostic states that evidence is unavailable or retention could not be verified
- **AND** it preserves the original safe failure summary without claiming successful retention

#### Scenario: A failed Continue inquiry is followed by successful recovery
- **WHEN** the watchdog commits a recovery continuation instead of stopping after a failed Continue inquiry
- **THEN** the inquiry failure may remain diagnostic but does not create a terminal failure or pause entry
- **AND** the continuation remains the sole indication that work continued
