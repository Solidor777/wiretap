# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [Flaky test] `tests/integration/claudeRequests.test.js` "the first of two clients answers and both lists empty"
  failed once in a focused run (received the second client's deny instead of the first client's allow) and passed in
  the full run and three runs alone. Inferred: the two answers travel on two separate socket connections, so their
  arrival order at the sidecar is not guaranteed and the test assumes it.

- [Refused create] `create_documents` and the core op `ctx.core.batchDocuments` refuse a Folder create into a
  compendium pack with `ARGS_INVALID` "Pack '<id>' holds another class.": `resolveCreateTarget` (called by
  `prepareCreate`, `src/bridge/scripts/writes.js` around lines 357-359) compares the pack's `documentName` with the
  created class, although a Foundry pack holds folders of its own (`CompendiumCollection#folders`, read in
  `client/documents/collections/compendium-collection.mjs`, not run). The `batch` tool takes no `pack` on a create, so
  it never reaches this check. The repair in `src/bridge/scripts/writeBatchSettle.js` has a branch for an echoed Folder
  create in a pack; only the core op can reach it, once that create is allowed.
