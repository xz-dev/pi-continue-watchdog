# watchdog-configuration Specification

## Purpose

Defines which configuration keys the continue watchdog honors and how removed keys are reported, so a setting never appears accepted while having no effect.

## Requirements

### Requirement: Effective configuration keys
The watchdog SHALL honor these configuration keys with existing per-field validation and precedence of built-ins, global, then trusted project:
- `maxContinue`, the plugin-specific primary non-fallback allowance for accepted callback suspensions and accepted, durably published non-recovery continuations per genuine user-message cycle, defaulting to `10`; the hard total automatic continuation ceiling is three times the effective allowance;

#### Scenario: Default plugin allowance
- **WHEN** no valid `maxContinue` is configured
- **THEN** the effective primary non-fallback allowance is ten
- **AND** the derived hard total automatic continuation ceiling is thirty
- **AND** unrelated Pi/provider retry settings remain unchanged

#### Scenario: Custom reason types
- **WHEN** a valid `reasonTypes` list is configured
- **THEN** the host uses exactly that effective list to validate stop output labels, including whether the built-in callback effect is enabled
- **AND** private guidance presents task outcomes, not a list of lock controls; no public result function is introduced

#### Scenario: Continuation-only retry accounting
- **WHEN** `maxContinue` is two and a cycle accepts one published non-recovery continuation and then callback suspension
- **THEN** two primary units and two hard total units are consumed
- **AND** the final callback wait is retained until actual resumed work settles, without a separate waiting budget

#### Scenario: Recovery uses only the derived hard ceiling
- **GIVEN** `maxContinue` is two and no units have been consumed in the current user-message cycle
- **WHEN** one `WATCHDOG_RECOVERY` continuation is accepted and durably published
- **THEN** one hard total unit is consumed and zero primary units are consumed

#### Scenario: Obsolete instructions in a custom prompt
- **WHEN** custom decision guidance still suggests `action: "wait"` or `unlock` with `WAIT_CALLBACK`
- **THEN** the fixed private contract and runtime validation retain only `CONTINUE`, `BLOCKED` and `DONE`
- **AND** the plugin does not edit the user's configuration to migrate it

#### Scenario: Restored decision configuration
- **WHEN** valid `decisionPrompt` and `continueReasonTypes` values are loaded
- **THEN** the decision prompt includes the configured guidance before the fixed contract, and the host uses the effective continuation types for output
- **AND** neither key produces a removed-key diagnostic

#### Scenario: Invalid higher-precedence reason configuration
- **WHEN** a higher-precedence configuration supplies an invalid reason list
- **THEN** mapping and runtime validation use the same existing valid fallback
- **AND** no empty list or contradictory declaration is published

#### Scenario: Invalid higher-precedence allowance
- **GIVEN** a global `maxContinue` value of four
- **WHEN** trusted project configuration supplies zero, eleven, a fractional value, or a numeric string for `maxContinue`
- **THEN** the invalid value is diagnosed and the effective allowance remains four

#### Scenario: Default decision thinking cap
- **WHEN** no valid `decisionThinkingCap` is configured
- **THEN** the effective cap is `medium`

#### Scenario: Valid decision thinking cap override
- **GIVEN** a global `decisionThinkingCap` value of `low`
- **WHEN** trusted project configuration supplies `inherit`
- **THEN** the effective cap is `inherit`

#### Scenario: Invalid decision thinking cap
- **GIVEN** a global `decisionThinkingCap` value of `inherit`
- **WHEN** trusted project configuration supplies `High`, `" medium"`, `none`, `true` or a number
- **THEN** the invalid value is diagnosed and the effective cap remains `inherit`

#### Scenario: Default exclusion list
- **WHEN** no valid `decisionThinkingCapExclude` is configured
- **THEN** the effective list is `claude-3`, `claude-opus-4`, `claude-sonnet-4`, `claude-haiku-4`, `gpt-5`, `/o1`, `/o3` and `/o4-`

#### Scenario: Configured exclusion list replaces the default
- **GIVEN** a global `decisionThinkingCapExclude` of `["gpt-5"]`
- **WHEN** trusted project configuration supplies `[" My-Gateway/ "]` or `[]`
- **THEN** the effective list is `["my-gateway/"]` or empty respectively

#### Scenario: Invalid exclusion list
- **GIVEN** a global `decisionThinkingCapExclude` of `["gpt-5"]`
- **WHEN** trusted project configuration supplies `"gpt-5"`, `[""]`, `["  "]` or `["ok", 1]`
- **THEN** the invalid value is diagnosed and the effective list remains `["gpt-5"]`

#### Scenario: decisionPrompt, internal guidance before the fixed two-action decis...
- **WHEN** this requirement applies
- **THEN** `decisionPrompt` supplies internal guidance before the fixed three-class assessment contract
#### Scenario: continuePrompt, configured continuation guidance retained alongside...
- **WHEN** this requirement applies
- **THEN** - `continuePrompt`, configured continuation guidance retained alongside the accepted next-action reason;
#### Scenario: reasonTypes, allowed types for the unlock wire action, including th...
- **WHEN** the host validates a stop reason for an AI decision
- **THEN** `reasonTypes` constrains stop labels including the built-in callback policy, not the private action vocabulary

#### Scenario: continueReasonTypes, allowed continue types defaulting to WORK_REMA...
- **WHEN** the host validates a continuation label
- **THEN** `continueReasonTypes` constrains continuation labels, defaulting to `WORK_REMAINS` and `VERIFYING`
- **AND** a configured value in one family cannot bypass validation in the other
#### Scenario: unlockShortcut
- **WHEN** this requirement applies
- **THEN** - `unlockShortcut`;
#### Scenario: unlockReviewEnabled, governed by the unlock-review capability, whos...
- **WHEN** this requirement applies
- **THEN** `unlockReviewEnabled` governs review of `BLOCKED` and `DONE` before the host decides an effect, including a potential callback suspension
#### Scenario: decisionThinkingCap, the highest thinking level of the private deci...
- **WHEN** this requirement applies
- **THEN** - `decisionThinkingCap`, the highest thinking level of the private decision child, governed by the private-fork-decisions capability, defaulting to `medium`;
#### Scenario: decisionThinkingCapExclude, model substrings for which the private-...
- **WHEN** this requirement applies
- **THEN** - `decisionThinkingCapExclude`, model substrings for which the private-fork-decisions capability skips that cap, defaulting to `claude-3`, `claude-opus-4`, `claude-sonnet-4`, `claude-haiku-4`, `gpt-5`, `/o1`, `/o3` and `/o4-`.
#### Scenario: maxContinue SHALL be a safe integer from 1 through 10
- **WHEN** this requirement applies
- **THEN** `maxContinue` SHALL be a safe integer from 1 through 10.
#### Scenario: The hard total automatic continuation ceiling SHALL be exactly thre...
- **WHEN** this requirement applies
- **THEN** The hard total automatic continuation ceiling SHALL be exactly three times the effective `maxContinue` and SHALL NOT be separately configurable.
#### Scenario: Invalid higher-precedence values SHALL preserve valid lower-precede...
- **WHEN** this requirement applies
- **THEN** Invalid higher-precedence values SHALL preserve valid lower-precedence values, without coercion or clamping.
#### Scenario: This setting SHALL NOT change Pi/provider transport retries, decisi...
- **WHEN** this requirement applies
- **THEN** This setting SHALL NOT change Pi/provider transport retries, decision-format allowances, or review/reconsideration limits.
#### Scenario: decisionThinkingCap SHALL be exactly one of the strings inherit, of...
- **WHEN** this requirement applies
- **THEN** `decisionThinkingCap` SHALL be exactly one of the strings `inherit`, `off`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`; any other value, including other letter case or surrounding whitespace, SHALL be diagnosed and SHALL preserve the valid lower-precedence value.
#### Scenario: decisionThinkingCap SHALL NOT change the main session's thinking level
- **WHEN** this requirement applies
- **THEN** `decisionThinkingCap` SHALL NOT change the main session's thinking level.
#### Scenario: decisionThinkingCapExclude SHALL be an array whose entries are stri...
- **WHEN** this requirement applies
- **THEN** `decisionThinkingCapExclude` SHALL be an array whose entries are strings that are nonblank after trimming; entries SHALL be trimmed and compared case-insensitively as substrings of the lowercase `provider/id`.
#### Scenario: A valid list, including an empty list, SHALL replace the default; a...
- **WHEN** this requirement applies
- **THEN** A valid list, including an empty list, SHALL replace the default; an empty list disables exclusion.
#### Scenario: A non-array, or an array with any non-string or blank entry, SHALL...
- **WHEN** this requirement applies
- **THEN** A non-array, or an array with any non-string or blank entry, SHALL be diagnosed and SHALL preserve the valid lower-precedence value.
#### Scenario: Existing prompt length, nonblank reason-list validation, normalizat...
- **WHEN** this requirement applies
- **THEN** Existing prompt length, nonblank reason-list validation, normalization, safe fallback, and diagnostics SHALL remain unchanged.
#### Scenario: idleDelaySeconds SHALL remain accepted for compatibility without al...
- **WHEN** this requirement applies
- **THEN** `idleDelaySeconds` SHALL remain accepted for compatibility without altering the fixed fence.
#### Scenario: No duration setting, callback-specific budget, or template language...
- **WHEN** this requirement applies
- **THEN** No duration setting, callback-specific budget, or template language SHALL replace retired timed waits.
#### Scenario: Configured prompt text SHALL NOT bypass runtime authorization or re...
- **WHEN** this requirement applies
- **THEN** Configured prompt text SHALL NOT bypass runtime authorization or restore acceptance of the wait action.
#### Scenario: Effective reason types SHALL appear using their configured spelling...
- **WHEN** an effective label is matched for output
- **THEN** the host retains its configured identity before applying existing display normalization; no model-facing enum or public `cw` schema is needed
- **AND** a `ß` label displayed as `SS` does not make `SS` an input alias

#### Scenario: Schema generation, argument preparation, and runtime validation SHA...
- **WHEN** the effective policy changes before commitment
- **THEN** the host cannot use a stale list to commit a newly disallowed effect

### Requirement: Removed keys produce an error diagnostic
A configuration layer containing `maxRetries` or `jevWaitCheck` SHALL produce an error-level diagnostic naming that key as removed and without effect.
`maxRetries` SHALL NOT be a compatibility alias for `maxContinue`; its diagnostic SHALL identify `maxContinue` as the replacement without echoing the removed value.
Diagnostics SHALL NOT print nested values or credentials.
`decisionPrompt` and `continueReasonTypes` SHALL remain active keys rather than removed keys.

#### Scenario: Old config with decisionPrompt
- **WHEN** valid `decisionPrompt`, `continueReasonTypes`, and `maxContinue` settings are present
- **THEN** all apply without removed-key diagnostics

#### Scenario: Removed key is not reported as merely unsupported
- **WHEN** `jevWaitCheck` is present with credentials or `enabled: false`
- **THEN** the diagnostic identifies the removed key without exposing its nested values
- **AND** that key activates no classifier request and valid neighboring values still apply

#### Scenario: Old config with jevWaitCheck
- **GIVEN** global config sets `jevWaitCheck` with an API key and `maxContinue: 5`
- **WHEN** configuration loads
- **THEN** an error diagnostic names `jevWaitCheck` as removed without displaying its values
- **AND** `maxContinue` five applies, load succeeds, and no jev request occurs because of the removed key

#### Scenario: Only the old budget key is present
- **WHEN** config contains `maxRetries: 2` with no valid `maxContinue` in any layer
- **THEN** the removed-key error is reported and the effective `maxContinue` is ten, not two
- **AND** the user configuration file is left unchanged

#### Scenario: Both budget keys are present
- **WHEN** one layer supplies `maxContinue: 3` and `maxRetries: 7`
- **THEN** three is the valid plugin allowance and `maxRetries` still produces its removed-key error
- **AND** the old value neither overrides nor supplements the allowance

#### Scenario: Removed high-precedence key cannot override the new key
- **GIVEN** global config sets `maxContinue: 4`
- **WHEN** project config contains only `maxRetries: 1` for the budget
- **THEN** the effective allowance remains four and the project key is diagnosed as removed

#### Scenario: Other valid values SHALL still apply and extension load SHALL NOT fail
- **WHEN** this requirement applies
- **THEN** Other valid values SHALL still apply and extension load SHALL NOT fail.
#### Scenario: Configuration migration SHALL NOT modify credentials, environment v...
- **WHEN** this requirement applies
- **THEN** Configuration migration SHALL NOT modify credentials, environment variables, consumer settings, or user configuration files.

### Requirement: Removed integration does not resolve shared credentials
The continue watchdog SHALL NOT resolve TypeSafe or OpenRouter credentials itself for a jev classifier or review, infer enablement from their availability, or activate the removed `jevWaitCheck` integration.
Unlock review SHALL use only its separately specified already-loaded shared service, whose owner handles backend selection and credentials.
This callback/configuration change SHALL NOT expand that service integration or introduce direct provider requests.

#### Scenario: Shared key remains available
- **WHEN** Pi or the environment contains TypeSafe or OpenRouter credentials
- **THEN** ordinary settlement and decision processing make no direct jev classification or review request using those credentials
- **AND** those credentials remain unchanged for unrelated users of them

#### Scenario: The watchdog SHALL NOT remove or modify credentials or integrations...
- **WHEN** this requirement applies
- **THEN** The watchdog SHALL NOT remove or modify credentials or integrations used by other providers or extensions.

### Requirement: Runtime labels describe effects without creating them
The runtime SHALL select reasons from the effective family after determining the applicable effect. With defaults it SHALL use `WORK_REMAINS` for ordinary progress, `VERIFYING` for host-directed verification, `JOB_DONE` for delivery, `WAIT_USER` for a user prerequisite, `JOB_BLOCKED` for an external blocker and `WAIT_CALLBACK` only for verified suspension. Host failure, cancellation and exhaustion notices SHALL retain their separate existing policies.

If a preferred label is unavailable, the host SHALL use the first permitted continuation label for progress or the first opaque custom stop label for an actual unlock, in configured order. It MUST NOT assign new control semantics to a custom label, substitute a misleading built-in, or restore a removed default. If no truthful output exists, the host SHALL visibly pause and unlock with a configuration diagnostic, not manufacture an accepted AI verdict, start work or charge a suspension.

#### Scenario: Callback explicitly excluded
- **WHEN** `reasonTypes` contains `JOB_DONE` and `JOB_BLOCKED` but not `WAIT_CALLBACK`, a live child blocks all work and no safe action remains
- **THEN** the host reports `JOB_BLOCKED` without holding the lock or promising a wake

#### Scenario: Custom-only stop labels
- **WHEN** `reasonTypes` contains only `NeedReview` and an external blocker has no verified wake
- **THEN** the actual pause uses normalized `NEEDREVIEW` with a truthful explanation and no callback behavior

#### Scenario: Only a completion label is available
- **WHEN** `reasonTypes` contains only `JOB_DONE` and the task is blocked
- **THEN** a configuration diagnostic reports the incomplete pause without reporting successful delivery or generating a correction loop

#### Scenario: Configured continuation order
- **WHEN** the host can perform verification but the effective continuation list contains only `CheckAgain`
- **THEN** the ordinary authorized handoff uses `CHECKAGAIN` without reintroducing `VERIFYING`
