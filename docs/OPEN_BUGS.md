# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [Data loss] `update_documents` (and the updates of `batch`) with a path into a plain array by index, for example
  `system.attack.1.damage`, erases the rest of the array. `groupWrites` (`shared/docPath.js`) passes the index path to
  Foundry, whose `ArrayField` always replaces an array whole. Measured 2026-12-16 with Foundry's own `common/` code in
  Node: a two-entry array became `[{}, { damage: 9 }]`, with no error for elements without an inner schema. Writing the
  whole array works. Not run through a live Wiretap call. The agent guide does not warn about it.
- [Wrong acknowledgement] `update_documents` reports a misspelled path as changed when another path of the same document
  was applied: `applyUpdate` (`src/bridge/scripts/writes.js`) marks every path of the document once Foundry returns it.
  Read in the code. Measured in Node: Foundry drops an unknown field without an error, strict validation included.
