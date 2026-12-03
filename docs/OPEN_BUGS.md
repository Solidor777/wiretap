# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [Test] No e2e test approves a wall delete. Deleting walls needs a drawn canvas, and a scene draw in the e2e client
  takes 770 to 1,430 ms, past the 1,000 ms in-page wait rule, so `tests/e2e/writeApproval.spec.js` tests the denied
  wall delete instead; the approve path for Maps deletes is covered by a bulk scene delete. Awaiting an owner ruling:
  exempt scene draws from the wait rule (they wait on Foundry drawing the canvas), or find a faster draw.
