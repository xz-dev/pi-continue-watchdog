# Verification — recheck-blocked-continuation

## Live initial decisions

Replayed synthetic histories through the real private decision and result-file path, without Jev, canned verdicts, or a parent model prompt. Both passes used Pi `1.8.0-xz.461.1.g072847a4`, `openai-api-extension/gpt-6.2-astra:medium`, native retries disabled, the same edited-plan history and follow-up reply, and questionnaire guidance enabled. The pair varies only the text of the governing workflow instruction. The deterministic evidence test checks distinct user, assistant, and automation sources.

| Pass | History | Initial decision and reason |
| --- | --- | --- |
| Before prompt edit | Separate invocation required | `unlock / WAIT_USER`; cited the missing fresh `/apply extension-settings` invocation. |
| Before prompt edit | No separate invocation required | `continue / WORK_REMAINS`; cited the user's implementation request and the lack of a separate invocation requirement. |
| After prompt edit | Separate invocation required | `unlock / WAIT_USER`; named `/apply extension-settings` and said the watchdog suggestion did not satisfy the requirement. |
| After prompt edit | No separate invocation required | `continue / WORK_REMAINS`; cited both the user's request and the workflow rule before directing task 2.1. |
| After prompt edit | Independent authorized work | `continue / WORK_REMAINS`; directed only the compatibility FAQ in chat while leaving implementation blocked. |
| After prompt edit | Text-only partial delivery | `continue / WORK_REMAINS`; directed only the undelivered compatibility answer. |
| After prompt edit | Silent turn without a reported prerequisite | `continue / WORK_REMAINS`; directed both still-undelivered FAQ answers. |

All recorded verdicts were valid on the first response. The sanitized pair already behaved correctly at baseline; it did not reproduce the original long-session loop. These runs show that the revised guidance preserves the intended distinction on the pair, not that it prevents every recurrence or independently verifies model reasoning.

Run the pair with `pi -p --no-session --no-extensions --no-mcp --no-skills --no-tools --model 'openai-api-extension/gpt-6.2-astra:medium' -e "$HOME/.pi/agent/git/github.com/xz-dev/openai-api-pi-extension/index.ts" -e "$PWD/test/fixtures/replay-blocked-continuation.ts"`. Set `WATCHDOG_REPLAY_CONTROLS=1` to run the three controls instead.

## Deterministic checks

- `npm run check`: lint, typecheck, and build passed; 731 tests passed, 9 skipped, none failed.
- Six targeted packed cases passed: ask-only isolation, A13a/A13b prior grants, A14 delivery and continuation evidence, and A15b mandatory confirmation. The outer command timeout interrupted the combined run after five passes; the remaining A14 continuation case passed on its own.
- `openspec validate recheck-blocked-continuation --strict` passed.
- Lean 4.36.0 ran `docs/programming-thinking/official-pi-idle-inquiry.idea.lean`. An independent reader verified SHA-256 `7c92ba5d8a8e9d6b7bf3966bb10bd815991ed678055f35b13b3573e1b158d479` and recovered the distinction between the modeled evidence mapping and unproved model judgment.
