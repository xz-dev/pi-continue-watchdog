## ADDED Requirements

### Requirement: Private file correction identifies the actual rejection
A current normally completed invalid file decision SHALL use the common inquiry rejection reason to identify the failed submission rule or safe field when known. The re-ask SHALL request one complete designated-file write using Continue's existing action/reason schema. It SHALL NOT echo raw payloads, arbitrary arguments or unintended paths, or alter result-only admission. The shared transition SHALL preserve the current same-child response bound, absence of default whole-child retries, configured native recovery, and separate consumer-authorized reconsideration. Continue's existing live status, warning policy, provider-body exclusion, final failure evidence, decision gates and accounting SHALL remain authoritative.

#### Scenario: Mixed response and wrong destination are distinguishable
- **WHEN** a current response mixes a work tool with a result write, or requests a lone write to the wrong destination
- **THEN** neither rejected batch runs and a permitted same-child correction identifies the corresponding rule without echoing attempted arguments or paths.

#### Scenario: Exhaustion is not another whole attempt or reconsideration
- **WHEN** one file inquiry exhausts its three invalid answers
- **THEN** no new child or semantic review is started for that exhaustion and the existing terminal behavior applies without publishing a raw provider body.
