# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [Writes, Foundry 14.364] Updating or deleting a placeable (wall, light, tile) while the GM client draws its first
  canvas of the session fails with `OP_FAILED: Cannot read properties of undefined (reading 'OBJECTS')`. The fault is
  in Foundry 14.364, not in Wiretap: `RenderFlags#set` and `RenderFlags#clear`
  (`client/canvas/interaction/render-flags.mjs:99` and `:70` of the 14.364 install the e2e server runs) read
  `canvas.pendingRenderFlags[this.priority]`, and `canvas.pendingRenderFlags` is defined only by
  `Canvas#activateTicker` near the end of the first `Canvas#draw`. Foundry 14.370 reads it with `?.` (same file,
  same lines). MEASURED on the e2e world (no active scene, so the GM client has never drawn a canvas): creating the
  first scene activates it and the GM client starts drawing it; a direct `scene.deleteEmbeddedDocuments('Wall', ids)`,
  `wall.delete()`, a wall or light `update`, and a light or tile `delete` all throw this error from
  `Wall.destroy` / `Wall._onUpdate` (the Foundry document API, no Wiretap code on the stack); `delete_documents`
  with Always allow (no window) fails the same way; once `canvas.ready` is true the same `delete_documents` succeeds.
  A wall delete on a scene that is NOT viewed succeeds, by Foundry and by `delete_documents` (the placeable is never
  created, `CanvasDocument#object` returns null while `viewed` is false), so the earlier "scene not viewed" reading
  was wrong. Awaiting a decision: Foundry update to 14.370, or a Wiretap-side handling.
