## MODIFIED Requirements

### Requirement: Gate only at true settlement
The watchdog SHALL evaluate only authoritative current settlements. Pi/native transport retries are not independent logical failures and SHALL NOT charge a continuation or correction, open another watchdog inquiry or publish transient terminal errors. Final error settlement of the **ordinary main run** SHALL retain its existing immediate error-unlock behavior. Final execution failure of the **private watchdog inquiry** SHALL accept no private outcome and be routed once to bounded recovery, not mistaken for a main-run terminal error. Existing cancellation, busy and ownership checks SHALL still apply.

#### Scenario: During automatic retry
- **WHEN** Pi is retrying a private request or the request eventually succeeds
- **THEN** intermediate provider failures are not settlements, do not change the streak and do not produce a failure handoff

#### Scenario: Decision request recovers or exhausts native retries
- **GIVEN** a private provider request failed transiently
- **WHEN** a native retry succeeds
- **THEN** the private runner handles the recovered result without a failure charge
- **WHEN** four transport errors instead exhaust one current private inquiry without a candidate
- **THEN** there is one logical watchdog failure, zero Jev business calls, no accepted decision, and at most one ordinary recovery handoff
- **AND** the failed private session retains its human-only path diagnostic; no new child or provider fallback retries the failed call

#### Scenario: Stale settlement ignored
- **WHEN** the source is invalidated before the staged settlement is applied
- **THEN** it causes neither unlock nor automatic recovery on the new work

## ADDED Requirements

### Requirement: Bounded ordinary recovery from watchdog failure
For a settled current Continue watchdog failure (private execution failure, exhausted private format correction, or required review without a usable stopping basis), the watchdog SHALL prioritize an ordinary main-session continuation of existing authorized work over stopping on that failure alone. It SHALL publish at most three consecutive failure continuations in the same live work cycle. A fourth consecutive failure SHALL stop automatic work, report that the three recovery turns were used and show unresolved scope and the safe cause. A lower remaining `maxContinue` allowance SHALL stop recovery sooner. The handoff SHALL identify its extension origin, actual failure stage and outstanding next step without claiming a model verdict, exposing private diagnostics to the model or increasing authority.

Only a durably published handoff SHALL spend one shared unit and advance the streak once. An accepted valid non-fallback decision SHALL clear the streak without replenishing shared allowance. Starting genuine new user work retains existing fresh-cycle rules. A new inquiry ID, task-revision increment, ordinary progress, fallback publication/settlement or native provider retry SHALL NOT reset the streak. A fallback SHALL use the existing fenced ordinary continuation delivery path, not a new wire action, watchdog retry, timer or restored historical lock. Duplicate settlement and publication failure SHALL NOT duplicate turns, hooks or charges. Manual stop, abort, takeover, stale owner, exhaustion, a real permission boundary and a verified callback suspension SHALL NOT be converted into fallback work.

#### Scenario: Three recovery turns, then stop
- **GIVEN** sufficient shared budget, a live owner and unfinished authorized work
- **WHEN** four consecutive logical watchdog checks fail, each after the preceding ordinary turn settles
- **THEN** checks one, two and three each start one ordinary main turn and collectively spend three units; check four starts none and visibly leaves the task incomplete

#### Scenario: A real decision resets only the streak
- **WHEN** two failure continuations are followed by a valid accepted non-fallback continuation, then another eligible failure
- **THEN** the latter failure is the first of a new streak, subject to the unchanged remaining shared budget

#### Scenario: A tighter budget or cancellation wins
- **WHEN** only one unit remains before the first fallback, or the human stops before publication
- **THEN** at most one ordinary recovery turn starts in the former case and none in the latter; no later settlement restores permission or reports completion

#### Scenario: Delivery must commit once
- **WHEN** the same failed decision is observed twice or publication is rejected before commitment
- **THEN** one successful handoff emits ordinary continuation effects once, and an uncommitted one starts no work, spends no unit and cannot recursively retry itself
