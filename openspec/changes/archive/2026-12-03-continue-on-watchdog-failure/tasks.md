## 1. Reproduce the two stops

- [x] 1.1 Create a sanitized offline replay of the Procward wait: compacted task inputs, attributable exact-run output in multiline and URL-less forms, and no verified wake. Verify the existing runtime can warn, record `paused`, and skip the ordinary recovery handoff while authorized checks remain.
- [x] 1.2 Add the later replay: a managed completion is delivered in a live ordinary turn without a new user entry; its tool result identifies a new Release run while required downstream work remains. Verify the existing path can run the inquiry and get `supported` yet produce neither a managed wait, an ordinary continuation nor a new pause notice. Use fake jobs and transport; never run a publish, tag push or branch deletion.

## 2. Route failed stop verification through ordinary recovery

- [ ] 2.1 Refactor runtime finalization so a provisional pause cannot precede the recovery decision. Keep eligible work active at handoff, coalesce simultaneous failure stages, and test exactly one publication and charge for each of the first three consecutive failures and an incomplete pause on the fourth.
- [ ] 2.2 Distinguish technical pause metadata from human stops, exhausted allowance and unknown legacy causes. Test same-task reconciliation for an already delivered, host-correlated completion that adds materially new evidence, and no restart from a duplicate, uncorrelated or stale result. Legacy snapshots must remain readable without upgrading unknown authority or pause provenance.
- [ ] 2.3 Test the permissible stopping boundaries and accounting: a tighter `maxContinue`, accepted non-fallback decision, true lack of a safe next step, `WAIT_USER`, verified callback, Pi terminal error, user stop, ownership or revision race, and rejected or duplicate publication. Verify no duplicate turn or charge and no spending or scope changes across those fences.

## 3. Preserve review authority and bind exact CI evidence

- [ ] 3.1 Preserve bounded eligible authority facts and restrictions on task intake and reconcile them at review. Verify compaction with retained authority still submits a packet, unresolved operative authority yields local `not-submitted` and eligible recovery, and excluded or compacted raw text, sibling data and model-derived permission never enter the packet as authority.
- [ ] 3.2 Normalize bounded attributable GitHub CLI/REST observations, persist or carry the eligible exact result past unrelated evidence churn, and reuse the existing watcher. Test compact and multiline object/list output, safe framing, URL-less results with and without trusted repository provenance, missing or conflicting known SHA, mismatched IDs, non-JSON prose, terminal results and stale branches.

## 4. Verify integrated behavior

- [ ] 4.1 Re-run both sanitized Procward replays through finalization and the ordinary publish path. Assert no user `continue` is needed for an eligible next check, only a verified registration can suspend for a callback, exact success resumes at most once, and no proof about CI closes or authorizes other release work.
- [ ] 4.2 Update behavior documentation and affected `docs/programming-thinking/*.idea.lean` models for recovery ordering, review evidence and pause provenance. Run the affected Lean checks, `npm run check`, and `openspec validate continue-on-watchdog-failure --strict`; record the replay and gate results in the implementation handoff.
