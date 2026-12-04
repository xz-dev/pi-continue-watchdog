## MODIFIED Requirements

### Requirement: Macro evidence preserves effective conversation and source roles
The watchdog SHALL freeze review facts at the qualified parent boundary and select evidence by the candidate's stopping claim and governing user scope. The packet SHALL distinguish the candidate, applicable user authority and subsequent changes, outstanding obligations, ordinary delivery claims, attributable observations, known contrary evidence and, for a wait, verified wake status and remaining authorized actions. It SHALL preserve source identity, relative order and uncertainty for relevant permitted facts. It SHALL NOT export unrelated conversation simply because it is recent, rely solely on the candidate's citations, promote assistant reports or native summaries to proof, or mistake injected instructions for new user permission. Selection SHALL respect active ancestry, compaction and context exclusions.

The watchdog SHALL distinguish applicable authority from historical input references that do not govern the decision. After compaction it SHALL use only eligible retained user evidence or purpose-limited authority facts that were attributed to eligible user input before that evidence was removed from effective context. These facts SHALL remain bound to active ancestry and retain any applicable later restriction or withdrawal. The watchdog SHALL NOT export discarded raw history, substitute a model paraphrase for binding permission, or ignore an absent source when the effective scope cannot be established without it. If operative authority is genuinely unavailable, review SHALL be recorded as not submitted with the applicable cause; an eligible unsupported stop SHALL proceed through bounded ordinary recovery rather than gain stopping authority from non-submission.

#### Scenario: Long workflow, small stopping question
- **WHEN** unrelated or repeated OpenSpec workflow text and many unrelated tool envelopes surround a decision to wait on one CI run
- **THEN** the reviewer receives the governing authorization, remaining acceptance checks, observed CI state, and actual wake status, not verbatim unrelated templates or a last-N suffix

#### Scenario: An older delivery is absent from the latest reply
- **WHEN** a relevant earlier delivery remains in effective context but the latest reply omits it
- **THEN** the labelled earlier report is still visible to the reviewer rather than mistaken for missing work

#### Scenario: A later restriction changes the scope
- **WHEN** a candidate omits an earlier relevant delivery or relies on permission later narrowed by the user
- **THEN** the reviewer can distinguish the earlier delivery, the earlier permission and the later restriction in order even when the candidate did not cite them

#### Scenario: Compaction and a sibling verdict
- **WHEN** compaction summarized earlier work and a sibling has a later verdict
- **THEN** use only eligible retained summary and current branch facts, not discarded raw history or sibling judgments

#### Scenario: Compacted historical IDs do not make review permanently inadmissible
- **WHEN** older input references have been compacted but retained eligible facts still establish the operative scope and restrictions
- **THEN** submit an attributable packet without the deleted transcript; do not reject it just because a non-governing historical reference no longer resolves

#### Scenario: Compaction removed the only usable permission or restriction
- **WHEN** the task still references compacted input but neither retained user evidence nor eligible retained facts establish the operative authority
- **THEN** submit nothing, disclose that the authority evidence is missing, and continue only the remaining authorized step if eligible; do not infer permission from the summary, the latest bare `continue` or any sibling entry

#### Scenario: A private retry wrote a candidate
- **WHEN** the child corrects a malformed result and submits a valid candidate
- **THEN** only its labelled claim accompanies permitted parent evidence; the private correction and file exchanges are not treated as delivery or permission
