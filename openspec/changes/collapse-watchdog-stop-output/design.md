## Context

See [proposal.md](proposal.md) for the motivation and the [timeline delta](specs/watchdog-event-timeline/spec.md) for the display contract. `src/commands.ts` already renders AI unlock and callback suspension through a single UI-only custom-entry renderer. It ignores Pi's `expanded` render option and always wraps. Pi supplies the current expansion state on entry insertion and refreshes existing custom entries when that state changes; in fullscreen it routes normalized mouse events to their rendered components.

## Goals / Non-Goals

**Goals:** Keep both variants on the same renderer and use Pi's existing expansion, mouse dispatch, and terminal-width primitives.

**Non-Goals:** Do not change the publication path, record shape, transcript spacing, semantic hooks, other renderers, or Pi's global input handling.

## Decisions

1. **Retain the custom entry.** Read `EntryRenderOptions.expanded` rather than registering another `Ctrl+O` listener. This respects remapped keys, keeps newly shown entries in sync, and leaves the reason outside model context. Do not turn the status into a custom message, tool result, or overlay to get interactivity.
2. **Keep one transient view state per rendered entry.** On first render use Pi's state. A primary click inverts the current effective state of that entry; an observed change in Pi's `expanded` input resets that entry to the new global value. Keep the last host value distinct from the current effective value so same-value rebuilds or resize do not erase a local click. Scope state to the entry lifecycle, not to the reason text or a session-wide flag; do not write it to disk. An `always expanded if global is on` rule would prevent local collapse.
3. **Let Pi dispatch and redraw clicks.** Use the existing TUI mouse-component interface, such as `MouseRegion`; handle the primary `click` event only, and request redraw through the event result when state changes. Do not listen for raw terminal mouse input, take focus, or consume press, drag, and wheel events. Regular mode naturally retains only the keyboard path.
4. **Format once, render in two modes.** Preserve the existing status wording and metadata validation. Sanitize before measuring or styling. For the collapsed view, flatten reason line breaks and use Pi's cell-width truncation with an ellipsis where it fits. For the expanded view, reuse the current safe wrapping and preserve the reason's line breaks. Apply the muted theme in both modes. Do not truncate or rewrite the stored entry and do not use string length or raw slicing as a proxy for terminal columns.

## Risks / Trade-offs

- **A host rebuild can look like a global toggle.** Compare the incoming host value with the previous host value rather than resetting on every renderer call; test a rebuild at the same value and a real transition after a local override.
- **Very narrow or mixed-width terminals can clip the reason type or outcome prefix.** Prefer the existing status prefix before preview text, and test tiny widths, CJK, combining characters, and terminal control sequences in both views.
- **A click target can interfere with terminal selection.** Use click rather than press or release, leave drag selection to Pi, and verify the keyboard path in regular mode.

## Migration Plan

None. Existing session entries keep their current meaning and data. Reverting the renderer restores the previous wrapping behavior without touching session files.
