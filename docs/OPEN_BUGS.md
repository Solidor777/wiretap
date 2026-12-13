# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [Permissions] `edit_tokens` can turn a condition off without the change permission on a game system that keeps
  conditions as items. `toggleDeleted` (`src/bridge/scripts/tokenEdits.js`) looks only at the actor's active effects, so
  it finds nothing to delete and no change need is added; the system's own `toggleStatusEffect` then deletes the item.
  Under Ask or Always deny the removal still happens, the write log does not name the item, and a removal a hook stopped
  is not reported. READ in pf2e 8.2.0 (`toggleCondition`, `decreaseCondition`); not reproduced in a live world. Found
  2026-12-12 in the review of the blocked-condition fix; it was there before that fix. Proposed: also add the need when
  the actor has the condition by any other means, and compare the actor's effects and items before and after the toggle.
