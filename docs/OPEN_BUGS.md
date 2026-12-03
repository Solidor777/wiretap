# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [Writes] Approving a wall delete on a scene the GM client is not viewing fails with
  `OP_FAILED: Cannot read properties of undefined (reading 'OBJECTS')`, so an agent cannot delete walls on a scene
  the GM is not looking at. Found while writing the approved wall-delete e2e in `tests/e2e/writeApproval.spec.js`
  (that test views the scene first). Cause not yet traced.
