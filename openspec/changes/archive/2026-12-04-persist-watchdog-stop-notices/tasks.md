## 1. Durable TUI records

- [x] 1.1 Add typed human-only outcome rendering for exhaustion and runtime disablement using Pi's persisted entry API. Verify that new records show the reason and actual lock state, that legacy events retain their original position, and that reopening the branch displays one record without starting work or replaying notices.
- [x] 1.2 Keep any existing model-facing terminal state evidence separate from the human card, without adding a second visible outcome. Verify actual ordinary, native compaction, and branch-summary requests exclude human-only stopping text and preserve accepted continuation guidance and unrelated evidence.

## 2. Exhaustion publication

- [x] 2.1 Persist and confirm the exhaustion record on the owning branch when the final ordinary work actually settles. Verify that an unstarted or queued final continuation, an unresolved final-budget callback suspension, a stale claim, or an unconfirmed append does not cause a premature hook or a second record.
- [x] 2.2 Consume the existing `EXHAUSTED` hook once per exhausted cycle after entry confirmation and the existing idle fences. Verify the live callback sequence: settle the exhausted cycle, start and settle background callback work without relocking, then assert one saved outcome and one unchanged hook. Also verify that a new cycle can announce its own exhaustion and that stale or reentrant publication cannot duplicate it.

## 3. Failure and disablement notices

- [x] 3.1 Carry the exact private decision's retention evidence into the existing terminal failure or pause entry. Verify both final execution-error and invalid-result cases: a verified JSONL path or a truthful unavailable reason remains visible on reopen; raw data and the locator are absent from model input and hooks; successful recovery does not add a stop card.
- [x] 3.2 Record the first confirmed runtime coordination disablement while the owning Pi session remains writable. Verify one sanitized persisted outcome, no notice for transient faults or stale ownership, no additional hook, unchanged fail-closed cleanup, and unchanged startup fatal-exit behavior.

## 4. Integration and verification

- [x] 4.1 Verify through the packed host and relevant native-summary coverage that the TUI timeline, saved branch, provider input, and hook delivery agree. Recheck that manual unlock is unchanged and automatic main-error unlock, AI pause or stop, callback suspension, and wake failure do not gain duplicate presentation.
- [x] 4.2 Update and typecheck any affected `docs/programming-thinking/*.idea.lean` model for the record-before-hook and per-cycle deduplication rules. Run `npm run check`, the applicable `npm run test:e2e` coverage, and `openspec validate persist-watchdog-stop-notices --strict`; keep any failing gate visible rather than marking the work complete.
