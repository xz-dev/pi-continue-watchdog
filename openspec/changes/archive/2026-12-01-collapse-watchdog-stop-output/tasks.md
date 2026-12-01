## 1. Quiet status rendering

- [x] 1.1 Add one-line previews and full expanded rendering to the existing AI-unlock and callback-suspension entry renderer. Verify both variants with renderer tests for short reasons, narrow widths, mixed-width characters, multiline reasons, and inert terminal controls.
- [x] 1.2 Connect Pi's expansion option and fullscreen click handling to transient per-entry state. Verify click-to-expand and click-to-collapse in either global mode, isolated clicks across two entries, same-value rebuilds, synchronization on the next global toggle, and that non-click mouse events are not consumed.

## 2. Host behavior and regressions

- [x] 2.1 Run a Pi terminal smoke test with existing and newly inserted quiet statuses: exercise the default `Ctrl+O` action and primary click in fullscreen, including drag selection, then verify that `Ctrl+O` still works in regular mode without taking mouse input. Record the observations.
- [x] 2.2 Run `npm run check`, `npm run test:e2e:packed`, and `npm run test:e2e:native-summary`. Verify that the stored and notified reasons remain complete, neither status reaches model input, and continuation, exhaustion, decision failure, and manual/abort/error output retain their existing behavior.

### Terminal smoke observations

Verified with Pi `1.7.0-xz.445.1.g64eca51f` at 100 columns using isolated session files. In fullscreen, stored AI-unlock and callback entries began collapsed; `Ctrl+O` expanded both, and a newly inserted entry inherited expansion. Single clicks changed only the selected entry in either global mode, drag highlighted the selection without toggling, and the next global toggle synchronized all entries. In regular mode, `Ctrl+O` worked in both directions and Pi emitted no mouse-tracking enable sequence.
