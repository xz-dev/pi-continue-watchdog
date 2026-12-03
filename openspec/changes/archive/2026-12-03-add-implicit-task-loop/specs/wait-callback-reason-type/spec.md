## ADDED Requirements

### Requirement: Managed task wait binds to current wake authority
An implicit task SHALL enter a managed `WAIT_CALLBACK` suspension only after a host or task-owned event source has confirmed an active registration for the exact dependency and owning task. A typed wake and the live registration SHALL match the current task revision, session and branch before the watchdog admits one ordinary resume through existing ownership and activity gates. A matching failure or lost registration SHALL make the task explicitly incomplete if it cannot be resumed safely. Evidence that a job is merely pending, a candidate's assertion that a callback is coming, or a persisted wait record alone SHALL NOT authorize a wake. The watchdog SHALL NOT create a timed-wait or model-polling lifecycle. Existing native callbacks outside managed implicit waiting and the shared allowance for accepted callback suspensions SHALL remain compatible.

#### Scenario: Matching wake arrives during evaluation or busy work
- **WHEN** the exact dependency settles while its wait is being admitted or the owning task is still busy
- **THEN** the event is not lost or delivered twice, and the current task re-evaluates after the established activity fences permit it

#### Scenario: Job text or stale wake does not match
- **WHEN** output merely describes a wake, or an event arrives for a sibling branch, old task revision, or revoked registration
- **THEN** it cannot commit waiting, resume work or consume another allowance

#### Scenario: Resume cannot recover a live wait binding
- **WHEN** a saved task wait is read on resume but its live registration or an authoritative completion receipt cannot be verified
- **THEN** the remaining task is recovered as incomplete without reviving an old lock or fabricating a callback
