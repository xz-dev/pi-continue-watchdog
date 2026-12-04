## Why

An automatic watchdog stop can be hard to understand from Pi's current chat even when a push arrives: the stop card may be much earlier in the conversation, or the useful diagnostic may appear only in a transient notification. A confirmed stop or disablement should leave a reason the user can find again after reopening the session.

## What Changes

- Present a confirmed continuation-budget exhaustion as one durable, human-only Pi chat entry. Record it when the stop first qualifies to be announced, before an existing `EXHAUSTED` notification can publish. A later background callback returning the same stopped cycle to idle must not create another card or resend the exhaustion notification. A different cycle may report a new exhaustion.
- Put the bounded, safe final private-decision diagnostic in the existing durable failure or pause entry. Include the verified retained private-session JSONL location, or accurately state why it is unavailable, rather than leaving that information only in a toast. Do not expose raw model responses or private session contents. A failure that recovers and continues must not appear as a terminal stop.
- When a coordination failure definitively disables the watchdog while Pi remains open and can record session history, show one durable entry that explains the watchdog is disabled and why. A transient coordination error must not appear as a disablement. Fatal startup failures that exit Pi are outside this change.
- Reuse Pi's persisted extension entries for the human notices. State the actual outcome, including the lock state where relevant. Rendering or reopening a notice must not start a model turn, restore runtime state, or inject the human notice into model context. Keep any existing model-facing state evidence separate from the human notice.
- Leave manual unlock and other user-initiated controls unchanged. Preserve the existing durable presentation for automatic main-error unlock, AI pause or stop, callback suspension, and wake failure without adding a second card. Intermediate retry progress, optional review warnings, and on-demand status are not terminal notices.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `watchdog-event-timeline`: Define one durable human-only presentation for a confirmed exhaustion or runtime disablement and avoid duplicating existing stopping outcomes.
- `watchdog-inquiry-diagnostics`: Keep safe final private-decision evidence available in durable human history instead of only in a transient notification.
- `watchdog-semantic-hooks`: Publish existing exhaustion notifications only after the corresponding durable notice is recorded, at most once per exhausted cycle while preserving the existing eligibility guards.

## Impact

Affects the watchdog's terminal outcome publication, Pi TUI entry rendering, session history, and `EXHAUSTED` notification deduplication. Verification should cover the post-exhaustion background-callback sequence, reopening saved history, final failure with and without retained evidence, confirmed disablement versus transient faults, and unchanged manual unlock and existing automatic-stop presentations. No dependency, user-configuration, or notification payload changes are proposed.
