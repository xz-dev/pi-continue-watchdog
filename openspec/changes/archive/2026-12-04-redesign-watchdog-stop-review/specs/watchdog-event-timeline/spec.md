## MODIFIED Requirements

### Requirement: Quiet human-only AI unlock status
A committed AI unlock SHALL persist one concise, human-only Continue watchdog status with `unlocked`, the normalized reason type and a meaningful, terminal-safe reason. For a pause that releases the lock it SHALL distinguish `paused` from a final stop. Ordinary answers and user questions remain agent messages, not status text. AI unlock and callback suspension SHALL retain their existing muted rendering, one-line width-aware collapsed preview, expandable full reason with preserved line breaks, terminal control sanitization, Pi global expansion state and fullscreen per-entry click behavior. A manual or forced end to automatic work is not exempt from the universal status requirement below.

#### Scenario: Completed work
- **WHEN** the watchdog commits a final `JOB_DONE` unlock with reason `Requested analysis delivered.`
- **THEN** the TUI shows one `Continue watchdog unlocked · JOB_DONE · Requested analysis delivered.` status, not an artificial user message

#### Scenario: Narrow terminal and unusual reason text
- **WHEN** the reason has newlines, controls, or exceeds the available width
- **THEN** collapse to one safe line, mark truncation where possible, and show the full safe reason on expansion

#### Scenario: Global expansion controls existing and new statuses
- **WHEN** Pi's global expansion changes or a new status arrives while expanded
- **THEN** old and new statuses follow the global setting without changing stored content

#### Scenario: Fullscreen click toggles one status independently
- **WHEN** a user clicks a status in fullscreen mode
- **THEN** toggle that entry without intercepting selection; the next global expansion resynchronizes it

#### Scenario: Regular terminal mode keeps the keyboard path
- **WHEN** Pi runs outside fullscreen mode
- **THEN** keep global keyboard expansion without stealing terminal mouse input

## ADDED Requirements

### Requirement: Every committed halt is visible and every continuation speaks once
Whenever Continue watchdog actually ceases driving the current cycle, regardless of the code path, the attached TUI SHALL display one human-readable outcome with the plugin identity, a specific reason, and the actual resulting lock state. A final stop that releases ownership SHALL say `unlocked`; a pause SHALL say `paused` (or `waiting for callback`), identify the resume condition or who can resume, and report `locked`/lock retained or `unlocked` truthfully. This includes accepted AI outcomes, user wait, manual command or shortcut, cancellation/abort, takeover ending this cycle, terminal host error, no viable wake and exhausted allowance or recovery. A user action does not need reviewer approval. Safety-related records and semantic hooks retain their own audience; do not turn them into duplicate TUI stop lines. An existing native notice may serve as the single outcome only if it communicates all required fields. With no TUI, preserve the human-visible history record for later display without sending an extra agent turn.

For every committed normal, reviewer-directed, or fallback continuation, the ordinary attributed continuation message actually delivered to the agent SHALL be visible in the TUI and SHALL be the sole continuation indication: no additional `continued`/lock line, toast, banner, or copy of its reason. Warnings about real failures may remain diagnostically distinct, not echo a continuation or announce a stop that did not commit. An internal reconsideration, stale result, duplicate settlement, or mere attempt to dispatch SHALL NOT announce an operational transition that was not committed.

#### Scenario: Registered waiting versus unlocked waiting
- **WHEN** waiting for a verified callback while holding the lock, or waiting for the user's credentials after releasing it
- **THEN** the former shows the callback reason and retained lock (never `unlocked`); the latter shows the credential prerequisite, `paused` and `unlocked` without promising automatic resumption

#### Scenario: Bypassing review does not bypass the TUI
- **WHEN** a manual unlock, abort, terminal fault or exhausted recovery actually ends automatic work
- **THEN** identify the reason and true lock state once on the owning timeline, even though there was no accepted reviewer answer

#### Scenario: Continue, fallback and duplicate callbacks
- **WHEN** a recovery or ordinary continuation is published and settlement arrives twice
- **THEN** the user sees exactly the one continuation message delivered to the agent, without an extra status/notification or misleading stop line

#### Scenario: No phantom stop from old ownership
- **WHEN** a stale reviewer result arrives after takeover or an old paused record is loaded
- **THEN** no second stop is attributed to the replacement owner; the actual end of the prior cycle has its own reason and truthful outcome
