## 1. Shorten requirement bodies

- [x] 1.1 Add a MODIFIED delta for every main-spec requirement whose body exceeds 500 characters, keeping the SHALL/MUST statement in the body and moving the overflow into scenarios.
- [x] 1.2 Confirm no existing scenario heading is removed and the relocated text still states the original rules.
- [x] 1.3 Run `openspec validate split-long-requirement-text --strict`, archive the change, and confirm `openspec validate --strict --all` passes.
