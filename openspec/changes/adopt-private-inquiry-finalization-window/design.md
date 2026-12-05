## Context

Continue uses the shared result-only file profile and does not allocate evidence calls.

## Goals / Non-Goals

Adopt the same installed candidate as the other consumers without introducing an artificial exhaustion threshold or changing the decision protocol.

## Decisions

Keep the result instruction in the initial prompt and the normal correction flow. Verify the unchanged limit and independent reconsideration with the packaged runtime.

## Risks / Trade-offs

Zero allowed helpers must not be interpreted as a spent helper budget that opens a grace window.
