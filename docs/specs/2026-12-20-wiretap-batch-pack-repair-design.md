# Batch pack repair design

Date: 2026-12-20. Status: approved by the controller under the owner's delegation, after an Opus second opinion.

## Intent

`batch` sends its operations in one Foundry call that is not atomic. When one operation fails, Foundry's server first
validates every request and writes nothing, but it still answers the dry-run results of the requests that passed, and
the GM client applies those answers as if they were real. Wiretap then asks the server what it really holds and
repairs the client. That repair skips every compendium pack operation, so after a failed batch an agent can be told
that a pack write was applied when nothing was written, and the pack's cache and index on the GM client keep
documents the server does not have (or lose documents it still has). An update the server never wrote stays changed in
the client, for world documents as well as pack documents. The repair also leaves the search index, the sidebar and
compendium windows and the canvas showing the echo. This design first tells which of the server's two outcomes
happened, then repairs every echoed operation (world, pack, embedded under a pack document; creates, updates and
deletes) together with everything Foundry's echo touched on the client. It reports an operation as unverified only
when the outcome cannot be told, and refuses a write into a locked pack before anything is sent.

## Goals

- After a failed batch, Wiretap knows for every answered operation whether the server wrote it: world, embedded,
  top-level pack and embedded under a pack document, creates, updates and deletes alike.
- The client is left equal to the server for every document an echoed operation touched: a ghost create is removed
  (from the pack index, the search index and the open windows too), a phantom delete is put back (into the same
  places, and onto the canvas), a phantom update is reverted (in the pack index, the search index, open sheets and
  the canvas too).
- The `WRITE_NOT_APPLIED` text gives the true count. An operation whose outcome cannot be told is counted as
  unverified, never as applied, and its documents are not named as applied.
- A create, update, delete or replace that targets a locked pack is refused `PACK_LOCKED` by Wiretap, on a dry run
  too, before approval and before Foundry is called, so Foundry's error toast never shows. One function holds the
  refusal and its text for every Wiretap tool that writes into a pack.

## Non-goals

- No `pack` on `batch` creates (the tool schema stays as it is; only `ctx.core.batchDocuments` can create in a
  pack inside a batch, as today).
- No undo of hooks that already fired for an echoed write (`createActor`, `updateCompendium` and the rest). No
  repair can reach what a hook handler did.
- No change to a successful batch: the outcome check runs only when an operation `failed`, as today.
- Wiretap never changes a pack's lock.

## Anti-goals (a failure even if it works)

- The repair writes to the server. It only ever changes client collections, client document sources and client views.
- The repair makes the client differ from the server in a new way (for example, replacing a live world document with a
  new instance that open sheets, tokens or combat still point at the old one of, or replacing an embedded collection's
  source from a parent's revert).
- An operation whose outcome was not told is counted or logged as applied.
- The pack read fills the pack cache as a side effect (`CompendiumCollection#getDocuments` adds every document it
  reads; the read must not use it).

## Constraints

- Project rules: no backwards compatibility (nothing published), the 256-byte `WRITE_NOT_APPLIED` message
  (`cleanForLog(..., 256)`), the 512-byte MCP error text, comments state the current code only.
- Foundry 14.364 is the version read. The server backend (`dist/database/backend/server-backend.mjs`) is minified;
  its batch handler is read from the minified text, and anything else about the server is measured.
- The e2e suite runs headless against the shared `test-titan` world; anything a test creates is a throwaway
  `Wiretap E2E ` document, pack or scene, removed in `finally`.

## Approaches considered

1. **Outcome first, then a pack-aware repair in `writeBatchSettle.js` (chosen).** Wiretap first decides which of the
   server's two outcomes happened (below), then repairs every echoed operation. Pack reads go past the pack cache
   (`documentClass.database.get` with `pack`), and pack repairs go through the pack collection's own `set` and
   `delete`, which keep `pack.index` right. A phantom update, world or pack, is reverted in place on the live
   document, on the root keys the update touched. Every repair also does the client follow-through Foundry's echo did
   (search index, windows, canvas). One file owns the repair; the read-then-repair technique the world path already
   uses is extended, not replaced.
2. **Resync by ids.** After any failure, evict every touched id from its client collection, fetch it from the server
   and put back what exists. One code path for every kind. Rejected: it replaces live world documents with new
   instances (open sheets, token and combat references keep the old ones), and loses the instance a failed create left
   in memory. Fine for a pack cache, invasive for the world.
3. **Refuse pack operations in `batch`.** `ARGS_INVALID` for any batch target in a pack or under a pack document.
   Rejected: removes a real capability (batched pack edits and embedded edits under pack documents), changes what
   `ctx.core.batchDocuments` plugins can do, and leaves the world phantom update unrepaired. Kept only as the
   fallback if the first build step shows the server read with `pack` does not work.

Approach 1 differs from the research it builds on in two points. The research replaced a phantom-updated pack document
with the server's instance (`pack.set(id, serverDocument)`) and left world updates compare-only; this design reverts
the live instance in place for both, so open sheets keep the right document and the world gets the same repair. The
research judged each operation on its own; this design decides the batch outcome once, from the server's handler, so
one failed read no longer hides an outcome the other operations prove. The first build step measures that the in-place
revert restores the server state; if it does not, packs fall back to the research's instance replacement and the world
phantom update is logged as a bug (see Left to the builder).

## Design

### The two server outcomes

The server's batch handler (`server-backend.mjs`, the private batch method of the backend, read from the minified
text) runs in two passes:

1. **Validation pass.** It runs every request as a dry run (`{ ...operation, dryRun: true }`) and collects every
   result. If any result has an error, it answers all of them, those after the failing request included, and writes
   nothing (`if(o)return void a({results:r})`).
2. **Sequential pass.** Otherwise it runs the requests for real, one by one, and stops at the first error
   (`if(o)break`), answering only the requests up to and including that one. Every request before the failure is
   written.

So after a failed batch there are only two possibilities: every answered operation is an echo (validation outcome), or
every answered operation before the first failed one is written and nothing after it was answered (sequential
outcome). No mix exists.

### Deciding the outcome: `decideOutcome(entries, states)`

Returns `'validation'`, `'sequential'` or `null` (cannot be told). Rules, in order:

1. **Position rule.** If any operation after the first failed one was answered (its state is `applied` or
   `partial`), the outcome is `validation`; no read is needed.
2. **Decisive check.** Otherwise each answered operation before the failure is checked against the server in order by
   `checkWritten(entry, documents)` until one gives a verdict: `true` gives `sequential`, `false` gives
   `validation`. Because the server wrote all of these or none, one verdict settles them all.
3. If no answered operation before the failure exists, there is nothing to decide. If every check gives `null` (a
   read threw, a pack is gone), the outcome is `null`.

`checkWritten` reads the server copy (`serverDocuments`, below) and changes nothing:

- **create**: `true` when the server holds every reported document, `false` when it holds none, `null` when it
  holds some (no outcome produces that, so it decides nothing).
- **delete**: `true` when the server holds none of the asked documents, `false` when it holds all, `null`
  otherwise.
- **update**: for each update entry, the live client document (`collection.get(id)`, which holds what the client
  applied from the answer) is compared with its server copy on the entry's touched keys (below), `_stats` left out,
  with `foundry.utils.objectsEqual` per key (`common/utils/helpers.mjs` line 1673). `true` when every entry is
  equal on every touched key, `false` when none is, `null` otherwise or when the server no longer holds a document.
  This reads no update operator: the update entries can carry `ForcedReplacement` and `ForcedDeletion` objects
  (the `op` field of a patch, `writeGuard.js` header), and `diffObject` always reports a `ForcedReplacement` as
  a difference (`helpers.mjs` `_diffObject`), so comparing the update with the server copy would call a written
  update unwritten. Inferred: an update that was sent differs from the client copy before the batch (the client drops
  updates that change nothing), so equality means written unless another client changed the same keys to the same
  values meanwhile.

### What `confirmAfterFailure` does with the outcome

- `validation`: every answered operation becomes `echo` and is repaired (`repairEcho`, below).
- `sequential`: every answered operation before the failure stays `applied` (or `partial`); nothing is repaired,
  because the client already holds what the server wrote.
- `null`: every answered operation before the failure becomes the new state `unverified`; nothing is repaired,
  because the right repair is unknown.

`OperationState` gains `'unverified'`; the `unconfirmed` flag on `OperationResult` is removed. Every reader of
the flag reads the state instead: the `recordWritten` filter in `batchDocuments` (`writeBatch.js`) keeps only
`applied` and `partial`, so an unverified operation stays out of the write log. `isComplete` is unchanged (a
batch with an `unverified` operation also has a `failed` one).

### Which pack an operation belongs to

`packOf(entry)` in `writeBatchSettle.js` returns `entry.operation.pack ?? entry.parent?.pack ?? null`. A top-level
pack operation carries `pack` from `buildOperations` (`writeBatch.js`); an embedded operation under a pack document
has a parent whose `pack` is set (an embedded document takes `pack` from its parent,
`common/abstract/document.mjs` lines 55-60). Foundry's static `createDocuments`, `updateDocuments` and
`deleteDocuments` also copy `operation.parent.pack` onto the operation passed in (`document.mjs` lines 609, 652,
697), and `client-backend.mjs` (lines 515-529) passes Wiretap's operation object straight through, so the embedded
operation already carries `pack` after `modifyBatch`. `packOf` reads the parent too, so it does not depend on that.

### Reading the server copy: `serverDocuments(entry, ids)`

Takes the entry (not the operation) so it can see the parent and the pack. Rules:

- Embedded (`entry.parent` set): one `documentClass.database.get(documentClass, { query: { _id: ids[0] }, parent })`
  as today; the children of the parent come back whole. Read: the server finds the database from the parent's uuid
  (`server-backend.mjs` `modifyDocument`, `parseUuid(s)?.collection.db`), so no `pack` is passed beside
  `parent`. The first build step confirms it for a pack parent.
- Top-level pack (`packOf` set, no parent): `documentClass.database.get(documentClass, { query, pack }, game.user)`,
  the call `CompendiumCollection#getDocuments` makes (`compendium-collection.mjs` line ~415) without its
  `this.set` side effect. A `get` is allowed on a locked pack (`common/abstract/backend.mjs`
  `#assertCompendiumUnlocked` returns early for `get`). Documents come back already built with `pack`
  (`client/data/client-backend.mjs` line 42, `fromSource(data, { pack })`).
- World (neither): as today.
- The query: `{ _id__in: ids }`, one read per operation, if the first build step shows the server accepts it for world
  reads; otherwise `{ _id: id }` per id, as the world path does now. Foundry itself sends `_id__in` for pack reads
  (`client-backend.mjs` line 745, `#loadCompendiumDocuments`), which is strong evidence for packs. The existing code
  comment that the object operator `{ $in: [...] }` finds nothing (MEASURED earlier on 14.364) is about a different
  spelling. Unverified: `_id__in` on the server for world reads. Whichever form is kept is used by every path, and the
  code comment states the measured result.

The result stays `Map<id, document>` of the asked ids.

### The client collection: `clientCollection(entry)`

Mirrors Foundry's own lookup (`client-backend.mjs` `#getCollection`, lines 684-692):
`entry.parent` → `parent.getEmbeddedCollection(documentName)` (unchanged); else `packOf(entry)` →
`documentName === 'Folder' ? pack.folders : pack` with `pack = game.packs.get(packOf(entry))`; else
`game.collections.get(documentName)`. A Folder inside a pack lives in `pack.folders`, not in the pack's document
map, so a ghost folder is removed from and a phantom folder put back into `pack.folders`. A pack missing from
`game.packs` (deleted while the batch ran) makes `checkWritten` give `null` and its repair be skipped.

### Touched keys: `touchedKeys(documentClass, update)`

The top-level keys of `foundry.utils.expandObject(update)`, without `_id` and without any key in
`documentClass.hierarchy` (`document.mjs` line 259: the embedded collections and the other child fields).
Embedded children are never judged or reverted through their parent: an embedded operation of the same batch judges
and reverts them itself, and replacing an embedded collection's source from the parent would swap child instances
that open sheets hold. Keys outside the update are never touched, so a change another client made meanwhile stays.

### The repair: `repairEcho(entry, documents)`

Runs only for an operation known to be an echo. Returns nothing. A read that throws skips the repair of that operation
(its state stays `echo`; see Left to the builder). Per kind:

- **create**: every reported document is a ghost, so no read is needed. Each is removed with
  `collection.delete(id)`. On a pack collection this also drops the index entry (`compendium-collection.mjs`
  `delete`, lines 315-318). Then `game.documentIndex.removeDocument(document)`, which the echo's `_onCreate` had
  added (`client-document.mjs` `_onCreate`, `client/helpers/document-index.mjs` `removeDocument`, line 191).
- **delete**: the asked documents are read; each the server holds and the client lacks is put back with
  `collection.set(id, document)`. A top-level pack document is the server's instance as read (already pack-bound);
  `set` indexes it (`compendium-collection.mjs` `set`, lines 302-310). A world or embedded document is rebuilt
  with `documentClass.fromSource(document.toObject(), { parent: entry.parent, pack: packOf(entry) })`, which is
  `null` for the world and the parent's pack for an embedded document under a pack document. Then
  `game.documentIndex.addDocument(document)`, after `set`: for a pack document it builds the entry from
  `pack.index`, and it skips classes that are not indexed and embedded pack documents itself
  (`document-index.mjs` `addDocument`, line 174).
- **update**: the updated documents are read. For each update entry, the live client document is reverted in place by
  `revertToServer(document, serverDocument, keys)` with `keys = touchedKeys(...)`. An entry whose document the
  server no longer holds is not reverted (nothing to revert to).
- After the repair of one operation, the touched collection's views are re-rendered once, as the echo's
  `_onModifyContents` did: a world collection with `collection.render(false)` (`document-collection.mjs` line
  206), a pack with `pack.render(false)` (`compendium-collection.mjs` line 987, which also renders its documents),
  an embedded collection through `entry.parent.render(false)`.
- Under a parent: `entry.parent.reset()` as today. When the root document lives in a pack (and is not a Folder),
  also `pack.indexDocument(root)` so index fields drawn from embedded data stay right (`compendium-collection.mjs`
  `indexDocument`, line 659). `root` is the top-level ancestor of `entry.parent`.

### `revertToServer(document, serverDocument, keys)`

New function in `writeBatchSettle.js`. Puts the server's values back into the live document's source, without a
server write and without hooks:

1. `server = serverDocument.toObject()`, `client = document.toObject()`.
2. `changed` = the keys of `[...keys, '_stats']` for which `foundry.utils.objectsEqual(client[key], server[key])` is
   false. `objectsEqual` compares both ways, so a key the echo added inside an object (a new flag) counts as a
   difference; `diffObject(client, server)` would not see it, because it walks only the keys of its second argument
   (`helpers.mjs` `_diffObject`, unless `bidirectional`). `_stats` is reverted because the echo changed its
   `modifiedTime`; it is never compared in `checkWritten`.
3. When `changed` is empty, stop.
4. `reverted = Object.fromEntries(changed.map((key) => [key, server[key]]))`;
   `document.updateSource(reverted, { recursive: false })`. `recursive: false` turns each root key into a forced
   replacement (`common/abstract/data.mjs` `updateSource`, `#performNonRecursiveUpdate`), so a key the echo added
   inside an object is removed too.
5. The client follow-through Foundry ran for the echo's update (`client-backend.mjs` lines 324-339: `updateSource`,
   `collection.set`, then `doc._onUpdate`), done step by step:
   - `document.render(false, { renderContext: 'update' + document.documentName, renderData: reverted })` so an
     open sheet shows the reverted values (`client-document.mjs` `_onUpdate`).
   - A top-level pack document that is not a Folder: `pack.indexDocument(document)` (`_onUpdate` does the same).
   - When `'name' in reverted`: `game.documentIndex.replaceDocument(document)` (`_onUpdate` does the same;
     `document-index.mjs` line 206).
   - A document on the viewed scene is redrawn by the canvas rule below.

`revertToServer` does not call `document._onUpdate` itself. Inferred: `_onUpdate` forwards to the system data
model's `_onUpdate` and the placeable's, and game systems commonly start new writes there when the user id is the
GM's; that would break the first anti-goal.

Unverified: that step 4 leaves `document.toObject()` equal to `server` on every reverted key for a world Actor, a
pack Actor and a Token, and that it throws for no document class Wiretap writes. The first build step measures it.

### Redrawing the canvas

The echo drew, moved or destroyed placeable objects (`client/documents/abstract/canvas-document.mjs` `_onCreate`
draws a new object, `_onUpdate` forwards to the object, `_onDeleteOperation` destroys it); `collection.set`,
`collection.delete` and `updateSource` do none of that. So after every echoed operation is repaired, when any
repaired document is the viewed scene or has it as its top-level ancestor (`root === canvas.scene`), Wiretap awaits
one `canvas.draw(canvas.scene, { level: canvas.level?.id })` (`client/canvas/board.mjs` `draw`, line 1065). The
scene is passed because a bare `canvas.draw()` draws `game.scenes.current`, the active scene, not the viewed one
(`#draw`, line 1087), and the level is passed so the viewer stays on the level they had (`#draw` reads
`viewOptions.level`, line 1112; `get level`, line 443). A full redraw runs only on this failure path, and it covers
every case at once: a removed ghost's object, a restored phantom's missing object, a reverted placeable's position
and look, and the lighting and vision that depend on them.

### The error text: `incomplete(states)`

`count('applied')` counts `applied` only. A part `'<n> unverified'` is added after `partly cancelled by a hook`
and before `cancelled by a hook`; the uuid list keeps `applied` and `partial` only. Example:
`1 of 3 operations applied, 1 unverified, 1 failed; the batch is not atomic: Compendium.world.e2e.Actor.abc.`
Still `cleanForLog(..., 256)`. No structured details are added.

### Locked packs: `refuseLockedPack(packId)`

New exported function in `writes.js`: when `packId` is not null and `game.packs.get(packId)?.locked === true`,
throw `ScriptError('PACK_LOCKED', 'The pack is locked; unlock it in Foundry first.')`, the code and text
`delete_pack` and `update_matching` use today. `CompendiumCollection#locked` is `config.locked ?? packageType
!== 'world'` (`compendium-collection.mjs` line 227), the same setting and fallback Foundry's own check reads
(`backend.mjs` lines 270-276), so a system or module pack the GM never unlocked is refused too, as Foundry would.
Called first, right after the targets are resolved and before `guardWrite`, on dry runs too:

- `prepareCreate`: `target.pack ?? target.parent?.pack ?? null`.
- `prepareUpdates`: `plan.document.pack` for each plan (embedded documents inherit the parent's pack).
- `prepareDeletes`: `document.pack` for each resolved document.
- `prepareReplace` (`writeReplace.js`): `target.pack`.

Every other lock check calls the same function, so one function holds the refusal and its text:

- `update_matching` (`matching.js`) replaces its own loop's throw with a call to `refuseLockedPack`. Its early
  check stays where it is (it refuses before the per-match judging, which catches only `VALIDATION_FAILED`).
- `delete_pack` (`deletePack.js`) replaces its own throw with `refuseLockedPack(args.id)`, after its
  `PACK_NOT_FOUND` and world-pack checks.
- The backup restore (`src/bridge/backup/restoreBackup.js` `checkTarget`) keeps its `PACK_GONE` check and replaces
  its own lock throw (`'unlock the pack to restore into it.'`) with `refuseLockedPack(line.pack)`, so a restore
  into a locked pack fails its row with the shared text. `checkTarget` still runs before `prepareReplace` and
  `prepareCreate`, which would refuse the same line.

Each planner's and caller's `@throws` lists `PACK_LOCKED`; the tool descriptions are not changed (the code reaches
the agent as `PACK_LOCKED: <message>`).

### Files touched

`src/bridge/scripts/writeBatchSettle.js` (header comment, `decideOutcome`, `checkWritten`, `repairEcho`,
`packOf`, `serverDocuments`, `clientCollection`, `touchedKeys`, `revertToServer`, the canvas redraw,
`confirmAfterFailure`, `incomplete`, the typedefs; `confirm` is replaced by `checkWritten` and `repairEcho`),
`src/bridge/scripts/writeBatch.js` (the `recordWritten` filter and its comment), `src/bridge/scripts/writes.js`
(`refuseLockedPack` and its calls), `src/bridge/scripts/writeReplace.js`, `src/bridge/scripts/matching.js`,
`src/bridge/scripts/deletePack.js`, `src/bridge/backup/restoreBackup.js`, the tests below.

## Tests

First build step (a measurement, no verdict, before any code): one headless Playwright run in `test-titan` that makes
a throwaway world pack (`create_pack`, type Actor, label `Wiretap E2E Pack <time>`), unlocks it, puts two actors with
one item each in it, makes a throwaway viewed scene with one token, and records in the page:

1. `Actor.database.get(Actor, { query: { _id__in: [a, b] } })` on two world actors, and the same with `pack` on the
   pack actors: how many come back.
2. `Item.database.get(Item, { query: { _id: itemId }, parent: packActor })` without `pack`: does it answer (expected
   yes, from the parent's uuid).
3. `revertToServer`'s steps 1-4 on a world actor, a pack actor and the token after a local `updateSource` that
   changes a field, adds a flag key and (for the actors) changes `name`: `toObject()` equal to the server copy on
   the reverted keys afterwards.

The pack, actors, scene and world actors are removed in `finally`. The results set the query form and the revert
path; the rest of the design does not change with them. Then, per the project testing rule, the repair is run once end
to end and shown before the tests below are written.

Unit (vitest, `tests/unit/mockWriteWorld.js` gains a pack model first: `game.packs.get` returns a mock
`CompendiumCollection` with `collection`, `documentName`, `locked`, a cache map, a `folders` map, an `index`
map, `get`, `set` that indexes, `delete` that unindexes, `indexDocument`, `render`; pack documents in the server
copy keyed by `Compendium.<pack>.<Name>.<id>`; `database.get` reading the server copy with `pack`, `parent` and
the kept query form; `updateSource` with `recursive: false`; `game.documentIndex` with `addDocument`,
`removeDocument` and `replaceDocument` spies; `render` and `canvas.draw` as spies). In `writeBatchStrict.test.js`
or a new `writeBatchPack.test.js`:

- Outcome rules: an answered operation after the failure gives `validation` with no `database.get` call; with none
  after it, the first decisive check settles every earlier operation (a create the server lacks → all `echo`; a
  delete the server no longer holds → all `applied`); the first check throwing and the second deciding still decides;
  every check throwing gives `unverified` for all of them, nothing repaired.
- Validation outcome, pack create (core API) before the failed operation: `0 of 2 operations applied`, the ghost
  gone from the cache, the index and the document index, `pack.render` called. The pinned case in
  `writtenOnFailure.test.js` ("a failed batch leaves out a compendium create, which cannot be confirmed") changes to
  expect `0 of 2 operations applied` and is renamed for what it now shows.
- Same, pack delete: the document back in the cache, the index and the document index, server unchanged.
- Same, pack update and world update: the live instance (same object) holds the server values on the touched keys,
  the flag key the echo added is gone, a key outside the update that differs from the server is left alone, `render`
  called, `indexDocument` called for the pack document, `replaceDocument` called when `name` was reverted; state
  `echo`.
- An update that touches `items` (a hierarchy key) on the parent: the parent's `items` source is not replaced.
- Same, embedded create, update and delete under a pack actor: ghost removed, phantom restored with the parent's pack,
  update reverted, `indexDocument` called for the root.
- A Folder create and delete in a pack: the repair uses `pack.folders`, never the document map, and
  `indexDocument` is not called.
- A repaired document on the viewed scene: `canvas.draw` called once with `canvas.scene` and the viewed level,
  for any number of repaired canvas documents; not called when none is on the viewed scene.
- Sequential outcome: operations before the failure stay `applied`, nothing removed or reverted, uuids named;
  operations after it `failed` and untouched.
- A written update carrying a `ForcedReplacement` (a patch with `op`) is judged written by `checkWritten`.
- `incomplete` text for every state combination with `unverified`, at most 256 bytes; the write log skips an
  `unverified` operation and its uuid is not named.
- One read per operation when `_id__in` is kept (spy on `database.get`).
- `PACK_LOCKED` with the shared text from `create_documents` with `pack`, `update_documents`,
  `delete_documents`, `replace_document`, `batch` (each kind, embedded under a pack document too),
  `update_matching` and `delete_pack`, dry run included, with `approveWrite` and Foundry never called; an unlocked
  world pack passes. `tests/unit/restoreBackup.test.js` changes its locked-pack case to expect
  `PACK_LOCKED: The pack is locked; unlock it in Foundry first.`
- A mixed batch (world, pack, embedded under a pack document) with the failure in the middle.

Each new test fails without the change and passes with it. The existing riskGates and operator grid cases are
unchanged (an unlocked pack, or none).

Integration (`tests/integration/writeToolsB.test.js`, fake GM): a `WRITE_NOT_APPLIED` with `unverified` and a
`PACK_LOCKED` reach the agent as `<code>: <message>` within 512 bytes.

E2E (`tests/e2e/writeTools.spec.js`, beside the existing ghost and phantom repair test, which makes a world ghost
actor whose update fails the server's validation pass). With a throwaway unlocked world pack holding two actors with
one item each, and a world actor with an open sheet:

- A `batch` with a pack delete, a pack update (name), a world actor update (name), an embedded item create, update
  and delete under a pack actor, and the failing ghost update. Expect `WRITE_NOT_APPLIED` with
  `0 of 7 operations applied`. In the page: `pack.get(id)` and `pack.index.has(id)` for the deleted actor; the
  updated pack actor and world actor are the same objects as before the batch and hold their old names, equal to a
  fresh `database.get`; the pack index entry and `game.documentIndex` show the old names; the open sheet shows the
  old name; no ghost item, the updated item reverted and the deleted item back, each equal to a fresh read through
  the parent.
- A canvas case on a throwaway viewed scene with two tokens: a `batch` with a token move, a token delete and the
  failing ghost update. Expect the moved token's placeable back at its old position and the deleted token's placeable
  drawn again, after the canvas redraw (a canvas draw wait, exempt from the 1,000 ms rule).
- A locked-pack case: lock the pack and run a batch with a pack update: `PACK_LOCKED`, no
  `ui.notifications.error`, nothing changed.

The pack, scene and world documents are deleted in `finally`. A sequential-pass failure has no reliable trigger in
the suite and stays unit-only.

## Documentation

- `docs/TODO.md`: the "batch cannot re-check compendium pack operations" entry is deleted.
- `docs/OPEN_BUGS.md`: the wrong-count entry moves to `docs/CLOSED_BUGS.md` in its Was / Cause / Fixed form.
- `docs/PROGRESS.md`: the work is recorded; the batch limit sentence about packs is corrected.
- Skills: `wiretap-writes` (batch section, `references/batch-settle.md`: the two outcomes, the decisive check, the
  repair and its follow-through, the canvas redraw, the `unverified` state, the text), `wiretap-packs`
  (`PACK_LOCKED` comes from the shared `refuseLockedPack`, also used by the write planners), `wiretap-backups`
  (the restore's lock refusal uses the shared function and text), `wiretap-write-guard` (nothing of the guard
  changes; checked and left), `wiretap-scripts` references for `update_matching` (the shared `refuseLockedPack`).
- `skills/wiretap` (the shipped guide): one line that a write into a locked pack is refused `PACK_LOCKED`, if the
  guide lists write refusals; otherwise unchanged.

## Left to the builder

- If measurement 1 shows the server ignores `_id__in` for world reads, keep per-id reads for every path and leave the
  fan-out as it is (a large delete fires one read per id after a failure, as a large world delete does today). A cap
  on the number of reads in flight was not asked for; raise it with the controller if a measured run shows harm.
- If measurement 2 shows the parent read does not answer for a pack parent, embedded operations under pack documents
  give `null` from `checkWritten` (the outcome then rests on the other operations) and their repair is skipped;
  this is logged as a bug in `docs/OPEN_BUGS.md`.
- If measurement 3 shows the in-place revert does not restore the server state: packs replace the cached instance with
  `pack.set(id, serverDocument)` (and an embedded document under a pack root through the root's reset), and the world
  phantom update is logged as a bug in `docs/OPEN_BUGS.md` ("a world update only echoed by a failed batch stays
  changed in the client until reload") instead of being repaired.
- A repair read that throws in the validation outcome leaves that operation's client copy as the echo made it until a
  reload; its state stays `echo`, which is true. Wiretap's client code has no logger to report it; the case needs the
  sidecar or the pack to vanish mid-repair and is not built for.
- Hooks that fired for echoed writes stay fired; a second client sees nothing wrong (the echo is not broadcast:
  the validation pass answers only the caller, `a({results:r})`, and broadcasts nothing).
- The order of the new part in the error text and the test file split.
