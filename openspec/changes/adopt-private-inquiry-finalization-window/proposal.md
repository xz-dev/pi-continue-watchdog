## Why

Continue shares the private runtime but starts with result-only execution. Adopting the same tested runtime revision must not turn its bounded result corrections into a grace window.

## What Changes

- Adopt the shared runtime revision and verify the initial file instruction and unchanged three-invalid-result limit and reconsideration behavior.
- Update the shared dependency pin, lockfile and applicable approval entry.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `watchdog-private-fork-decisions`: specify why result-only execution does not enter evidence finalization.
- `decision-response-contract`: preserve initial result instruction and bounded corrections.

## Impact

Private result-only decisions and packaging. Implements the Continue slice of `pi-extension-utils` change `add-private-inquiry-finalization-window`.
