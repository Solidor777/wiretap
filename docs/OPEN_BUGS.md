# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [Refused create] `create_documents` and `batch` refuse a Folder create into a compendium pack with `ARGS_INVALID`
  "Pack '<id>' holds another class.": the pack check of `prepareCreate` in `src/bridge/scripts/writes.js` (around lines
  358-360) compares the pack's `documentName` with the created class, although a Foundry pack holds folders of its own
  (`CompendiumCollection#folders`, read in `client/documents/collections/compendium-collection.mjs`, not run). The
  `batch` repair in `src/bridge/scripts/writeBatchSettle.js` has a branch for an echoed Folder create in a pack; it
  applies once that create is allowed.
