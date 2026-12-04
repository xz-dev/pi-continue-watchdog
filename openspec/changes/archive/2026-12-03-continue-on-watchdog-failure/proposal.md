**Disposition: superseded, not implemented.** Archived with 2 of 9 tasks complete (the two offline Procward reproductions). `redesign-watchdog-stop-review` replaces this plan. Its ledger-control and domain-specific evidence deltas were not adopted into the main specifications. The partial working-tree edits were not committed, discarded, or declared complete by this archive.

## Why

A Procward session repeatedly stopped on two watchdog failures: task authority references outlived Pi's retained review context, and the wait verifier could not bind an exact GitHub Actions run from tool output that already identified it. An early pause bypassed existing recovery. After a managed tool completion did start another ordinary turn, the old `paused` state could still suppress wake verification and end the turn silently even though review ran.

## What Changes

- Make ordinary continuation of unfinished, authorized work the default response to a watchdog failure that would otherwise end the turn prematurely. The first three consecutive eligible failures each get one recovery turn; the next failure pauses incomplete. A smaller remaining `maxContinue` allowance still wins.
- Use the same recovery path for unsupported stopping decisions and technical failures establishing or registering an expected wake. Count one logical stop attempt once even if review and wait verification both fail. A verified wake, a real blocker, and a human or permission boundary keep their own behavior.
- Keep applicable task authority attributable across context compaction without exporting discarded transcript text or trusting a summary as authority. When the required facts cannot safely be recovered, do not send a deficient review packet; recover locally if the task remains actionable.
- Accept attributable exact-run observations in supported structured GitHub CLI and REST shapes, including multiline output. Keep repository, run ID, known commit and source checks; assistant prose and mismatched evidence cannot register a wake or satisfy a deliverable.
- Keep unfinished scope visible when recovery runs out. Distinguish a technical pause from a human stop when an already delivered, correlated completion changes the evidence for an existing task. Such a result can prompt reassessment within existing authority, never grant publication, destructive action, or a wider task.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `terminal-outcome-gate`: Share the existing three-turn recovery policy across eligible watchdog failure stages and give it precedence over a provisional pause.
- `implicit-task-loop`: Distinguish technical failure to establish an attributable wake from a genuine external blocker, and preserve task state through recovery.
- `watchdog-unlock-review`: Preserve eligible task authority across context compaction and keep a review admission failure distinct from an accepted stop.

## Impact

The change affects watchdog decision finalization, implicit task state, review projection, and the GitHub run evidence consumer, with regression coverage and corresponding behavior documentation and process models. No new configuration key, retry budget, provider retry policy, Pi API, Jev API, or Procward/release-workflow change is planned.
