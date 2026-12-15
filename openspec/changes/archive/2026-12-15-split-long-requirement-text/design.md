## Context

Strict OpenSpec validation warns when a requirement body exceeds 500 characters, and `--strict` fails on warnings. The current main specs contain 89 such bodies. Their scenario headings already carry many of the cases; the remaining body text is still normative and must stay in the requirement.

## Goals / Non-Goals

**Goals:** Make every main-spec requirement body at most 500 characters while keeping the same rules and the same scenario headings.

**Non-Goals:** Do not drop, weaken, or add a rule. Do not rename a requirement. Do not remove a scenario heading. Do not change runtime code.

## Decisions

### 1. Keep the leading normative text and relocate the overflow

Split each over-limit body on sentence boundaries, then semicolons, until every fragment fits. The leading fragments stay in the requirement body up to the limit. Each remaining fragment becomes a new scenario whose THEN line is that fragment verbatim, with a neutral WHEN step so the scenario has a trigger and an outcome. Existing scenarios are copied unchanged.

### 2. One modified requirement per over-limit requirement

The delta uses MODIFIED, which replaces the whole requirement. Every current scenario heading is repeated so archive does not treat the move as scenario loss.

## Risks / Trade-offs

- **A fragment split could change emphasis.** The relocated text is verbatim, and a check joins the body and the new THEN lines back to the original wording.
- **A later change edits one of these requirements.** That change must repeat the relocated scenario headings.

## Migration Plan

Archive this change so the main specs pick up the shorter bodies. No data migration.
