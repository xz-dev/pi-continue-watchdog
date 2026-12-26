## Why

The main agent, Advocate and Auditor use the same model. All three can overlook an authorized next step, so a premature stop can pass the first review without ever triggering reconsideration.

## What Changes

- On the first reviewable stop of a negotiation, ask the already-loaded `pi-llm-as-jev` service for one classification of the remaining work. Accept compatible classifiers other than Jev.
- Put a single `IMPORTANT` advisory at the end of the Auditor's first prompt, after the proposed stop. Ask the Auditor to give the opinion significant weight while deciding independently from evidence and user instructions.
- If no usable opinion arrives, send the original prompt unchanged. Watchdog makes no retry or substitute LLM call. The plugin retains its own backend policy.
- Keep the private Auditor as the only reviewer. A classification cannot grant permission, trigger a continuation, count as a rejection or force a rebuttal.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `watchdog-unlock-review`: Allow optional, one-shot advice for the private Auditor instead of prohibiting all JEV discovery. Specify its placement, isolation and behavior on failure.

## Impact

Watchdog's review input, private Auditor prompt, tests and user documentation change. A bounded, filtered task view may reach the plugin's configured provider, with additional latency and possible cost. No required package, plugin changes, new configuration, public tools or budget changes.
