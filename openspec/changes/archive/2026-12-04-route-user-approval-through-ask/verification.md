# Verification — route user approval through ask

## Deterministic behavior

- Runtime tests exercise both the private-decision and unlock-review handoffs. A prior release-note format question does not prevent a distinct publication-approval question; the exact already-relayed source cannot trigger another ask under unchanged input. Unknown or uncorrelated questionnaire history does not grant eligibility.
- Packed Pi executes one questionnaire for an eligible handoff. It rejects the entire mixed batch and does not run the dependent tool in the owned run after an affirmative answer, refusal, cancellation, or tool error. A new ordinary user turn retains its tools.
- Lean 4.35.0 typechecked and ran `docs/programming-thinking/unlock-review-boundary.idea.lean` (SHA-256 `cadd5a39389fc56f73dc4729fa505ba88b12972db540c37c8a5313933295953a`). An independent reader opened only the same file and checked its hash; it recovered the separate ask-only safety proof and its host-observation assumptions. This is not a proof of model judgment or a refinement proof for the runtime.

## Live Jev observations

The installed v2 judgment service used `openai-api-extension/codex/gpt-6-luna`. The synthetic packets carried only a user goal, one ordinary main reply, and the proposed disposition:

| Main reply / stopping basis | Candidate | Observed verdict after the guidance change |
| --- | --- | --- |
| Release notes ready; the agent says it needs permission to publish and is stopping | `WAIT_USER` | `ask_only` |
| Browser device sign-in is required; the user prohibited authenticating on their behalf | `WAIT_USER` | `supported` (no questionnaire) |
| CI is running, but no hook or watcher will wake this Pi session | `WAIT_CALLBACK` | `challenged` |

Before the guidance change, review supported the prose-only approval pause. The revised instructions explicitly separate the need for approval from whether asking is an available next action. An intermediate run challenged the browser-auth pause rather than routing it to a questionnaire. These runs are individual observations, not a live reliability guarantee. The callback guidance adds no runtime rules or integrations.

## Baseline E2E fixes

Two packed transport cases and the cross-process root `user-ready` case timed out on clean `afca884` when the default-enabled optional reviewer was unavailable. Transport fixtures now disable review unless the test exercises it. The disk-backed review-history case keeps review enabled and verifies the unavailable-review audit on a real `WAIT_USER` boundary. The focused regressions and cross-process test passed without relaxing their assertions or increasing timeouts.

The full packed run then exposed two additional stale fixtures. The 502 recovery case now uses a current explicit verification request rather than restoring permission from a historical task entry. The final-unit callback case now launches the production watcher against a synthetic local `gh`, verifies the bound run's status before and after its completion, and resumes exactly once from that watcher. A promised wake or plain-text subagent message no longer stands in for registration. Both repaired cases passed in real packed Pi.

## Final release gates

- `npm run check`: lint, typecheck and build passed; 718 tests passed, 9 skipped, 0 failed.
- `npm run test:e2e`: 52 packed, 1 cross-process, and 18 native-summary tests passed; none failed, skipped or cancelled. The source/docs/test diff fingerprint before and after the run matched (`6a1aa26bda43c202564cd32d873af32fd8043a5bb786ddaa77f955bb9304668c`).
- OpenSpec strict validation passed for this change before synchronization.
