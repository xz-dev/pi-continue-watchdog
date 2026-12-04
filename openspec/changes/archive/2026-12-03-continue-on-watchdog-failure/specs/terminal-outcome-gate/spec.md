## MODIFIED Requirements

### Requirement: Bounded ordinary recovery from watchdog failure
For a settled current Continue watchdog failure that prevents a usable outcome, the watchdog SHALL prioritize an ordinary main-session continuation of unfinished authorized work over stopping on that failure alone. This includes private execution failure, exhausted private format correction, required review without a usable stopping basis, and a technical failure to verify or register an expected external wake when an authorized step remains. A provisional pause SHALL NOT short-circuit this decision or become the active task state before an eligible recovery turn. Multiple failure stages from the same logical stop attempt SHALL result in at most one recovery turn. A warning on an otherwise valid, locally verified outcome SHALL NOT consume a recovery turn.

The watchdog SHALL publish at most three consecutive failure continuations in the same live work cycle. A fourth consecutive failure SHALL stop automatic work, report that the three recovery turns were used, and leave the task visibly incomplete with its unresolved scope and safe cause. A lower remaining `maxContinue` allowance SHALL stop recovery sooner. A handoff SHALL state its extension origin, actual failure stage and concrete authorized next step without claiming a verdict, exposing private diagnostics or increasing authority.

Only a durably published handoff SHALL spend one shared unit and advance the streak once. An accepted valid non-fallback decision SHALL clear the streak without replenishing shared allowance. Starting genuine new user work retains existing fresh-cycle rules. A new inquiry ID, task-revision increment, ordinary progress, fallback publication/settlement, different failure stage or native provider retry SHALL NOT reset the streak. A fallback SHALL use the existing fenced ordinary continuation delivery path, not a new wire action, watchdog retry, timer or restored historical lock. Duplicate settlement and publication failure SHALL NOT duplicate turns, hooks or charges. Manual stop, abort, takeover, stale owner, exhaustion, authoritative main-session terminal error, a real permission boundary, a genuine prerequisite with no authorized way forward, and a verified callback suspension SHALL NOT be converted into fallback work.

#### Scenario: Three recovery turns, then stop
- **GIVEN** sufficient shared budget, a live owner and unfinished authorized work
- **WHEN** four consecutive logical watchdog checks fail across different stages, each after the preceding ordinary turn settles
- **THEN** checks one, two and three each start one ordinary main turn and collectively spend three units; check four starts none and visibly leaves the task incomplete

#### Scenario: Review and wake binding fail together
- **WHEN** a single proposed stop hits both review non-submission and technical wake binding failure, and an authorized verification step remains
- **THEN** the task remains active for one ordinary recovery turn, one shared unit is spent, and neither warning is presented as a final stop or a verified wait

#### Scenario: A real decision resets only the streak
- **WHEN** two failure continuations are followed by a valid accepted non-fallback continuation, then another eligible failure
- **THEN** the latter failure is the first of a new streak, subject to the unchanged remaining shared budget

#### Scenario: A tighter budget or cancellation wins
- **WHEN** only one unit remains before the first fallback, or the human stops before publication
- **THEN** at most one ordinary recovery turn starts in the former case and none in the latter; no later settlement restores permission or reports completion

#### Scenario: Genuine hard boundaries are not system failures
- **WHEN** a verified owned wait, a required human approval, or an authoritative terminal Pi error is reached while work remains
- **THEN** no recovery turn starts and the existing wait, approval or error behavior preserves the unfinished task

#### Scenario: Delivery must commit once
- **WHEN** the same failed decision is observed twice or publication is rejected before commitment
- **THEN** one successful handoff emits ordinary continuation effects once, and an uncommitted one starts no work, spends no unit and cannot recursively retry itself
