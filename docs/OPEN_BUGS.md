# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [Wrong count] `batch` reports compendium pack operations as applied after a failed batch even when the server wrote
  nothing: `confirm` in `src/bridge/scripts/writeBatchSettle.js` returns early for any operation with
  `operation.pack` (around line 195), so pack operations (and embedded operations under a pack document, since Foundry
  sets `operation.pack` in place) are never re-checked. `tests/unit/writtenOnFailure.test.js` (around line 211) pins
  "1 of 2" for a case whose true count is 0 (read, not run). The pack cache and index can also keep ghost entries.
  Fixed together with the batch pack repair backlog entry.
