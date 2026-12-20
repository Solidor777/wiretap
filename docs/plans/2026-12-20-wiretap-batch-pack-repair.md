# Wiretap batch pack repair Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After a failed `batch`, tell which of the server's two outcomes happened, repair every echoed operation
(world, top-level pack, embedded under a world or pack document; creates, updates and deletes) together with the search
index, the open windows and the canvas, count an operation whose outcome cannot be told as `unverified`, and refuse
every write into a locked pack with one shared `PACK_LOCKED` check before anything is sent.

**Architecture:** `src/bridge/scripts/writeBatchSettle.js` keeps `settle` and replaces `confirm` with three steps:
`decideOutcome` (position rule, then one decisive server check by `checkWritten`), then `repairEcho` for every
answered operation when the outcome is the validation pass, then one canvas redraw when a repaired document is on the
viewed scene. Pack reads go past the pack cache (`documentClass.database.get` with `pack`), pack repairs use the pack
collection's own `set` and `delete`, and a phantom update is reverted in place on the live document
(`revertToServer`). `refuseLockedPack(packId)` in `writes.js` is called by the four planners and by
`update_matching`, `delete_pack` and the backup restore.

**Tech Stack:** Foundry VTT 14.364 client API (`foundry.documents.modifyBatch`, `CompendiumCollection`,
`DataModel#updateSource`, `game.documentIndex`, `canvas.draw`), JavaScript ES modules, vitest 4 over
`tests/unit/mockWriteWorld.js`, Playwright headless e2e against the shared `test-titan` world.

**Spec:** `docs/specs/2026-12-20-wiretap-batch-pack-repair-design.md` (the approved design; every task implements
exactly it). The owner's own words for this run: `~/.claude/work/dispatcher-mode/user-words.md`
(reviewers receive both).

**Test order (project testing rule).** The design's first build step is a measurement with no verdict (Task 1). New
behaviour is then run once end to end and its output saved under `debug/dumps/` before its tests are written (the owner
is away; the controller shows the output on return). So Tasks 2 to 4 build the change without new tests (existing tests
stay green, and an existing test that pins the old behaviour is changed in the task that changes the behaviour), Task 5
is the live run, and Tasks 6 to 8 write the tests. Each new test must fail without the change: Tasks 6 to 8 prove it by
running the new tests against the product files of `BASE`, the parent of Task 2's commit
(`git log --format=%H -1 --grep="^feat: refuse every write into a locked pack"`, then that hash followed by `~1`).

**Measured readings that steer the build.** Task 1 saves `debug/dumps/batch-pack-measure-<UTC time>.json` with the
fields named there. Tasks 3, 4 and 9 read the newest such file themselves and follow the rule each names:

- `idIn.world === 2 && idIn.pack === 2`: every server read uses `{ _id__in: ids }`, one read per operation.
  Otherwise every read uses `{ _id: id }` per id (world, pack and embedded alike; the embedded read stays one read of
  the parent's children).
- `parentRead.count === 1`: embedded operations under a pack document are read through `parent` with no `pack`.
  Otherwise `checkWritten` gives `null` and `repairEcho` does nothing for them, and Task 9 logs the bug the design
  names.
- `revert.worldActor && revert.packActor && revert.token` all `true`: the in-place revert of Task 4. Otherwise the
  design's fallback: a top-level pack document is replaced with `pack.set(id, serverDocument)`, an embedded document
  under a pack root is repaired by `root.reset()` after the server copy of its parent's children is written into the
  root's source through `root.updateSource({ [collection]: children }, { recursive: false })` (the root read from the
  server), a world update is not reverted, and Task 9 logs the bug "a world update only echoed by a failed batch stays
  changed in the client until reload". Task 4's report names which branch it built.

## Controller rulings (2026-12-20)

- A Token's `delta` is repaired with its Token update: the touched-key revert of an echoed Token update covers the
  `delta` keys it wrote, so a failed batch leaves no changed delta in the client. Task 4 builds it; Task 6 adds a test
  that fails without it.
- An update with no checkable keys is no evidence: it is never counted applied and reports as `unverified`.
- The canvas check compares by uuid, as planned. The `wiretap-write-log` skill is updated in Task 10.

- The repair compares with `foundry.utils.equals`, not `objectsEqual`: in Foundry 14.365+ `objectsEqual` is deprecated
  (`common/utils/helpers.mjs`), warns on every call and only forwards to `equals`. Where the design or a task says
  `objectsEqual`, read `equals`.

## Global Constraints

Every task's requirements include these.

- Repository `C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap`, the branch already checked out (do not switch
  branches). Use absolute paths in commands.
- Load the named `wiretap:*` skills before reading the files a task touches (project rule: they describe the current
  code and nothing loads them by path). Client tasks also load `foundry-vtt:foundry-vtt` and read Foundry source from
  `~/.claude/corpora/foundry-source/14.365/` (the design's line numbers are 14.364; the mirror is 14.365,
  so search by name, not by line).
- 120-column wrap. Multi-line `{}` for every conditional scope. Objects with more than one property and arrays with more
  than one entry are multi-line.
- Every variable is typed (JSDoc `@type`) with a one-line comment; locals inside test bodies are exempt, test helpers
  are not. Every function has a JSDoc block with purpose, typed params (`{Type} [optional] - description`) and typed
  return.
- Comments state what the code does or why, in the present tense; no history, no task, plan or spec references. Fix any
  comment the change makes stale in the touched scope (the `writeBatchSettle.js` header among them).
- No backwards compatibility: nothing is published; `unconfirmed` is removed, not aliased.
- No permanent file deletion anywhere, in product code, tests or commands: a file is removed only through the recycle
  bin (`trash` with forward-slash paths, then check the path is gone).
- In a subagent, Bash commands with `grep`, `egrep`, `fgrep`, `sed` or a heredoc are blocked: use the Grep tool, Read
  with offset and limit, PowerShell `Select-String`, and Write then run a file.
- Tests: `npx vitest run <files>` for the touched files plus the tests that read changed code (each task names them);
  the full suite is not needed. Lint: `npx eslint shared src tests` (never `eslint .`: `test/tmp` is huge). Typecheck:
  `npm run typecheck` only when `server/` changes (no task here changes it).
- No test asserts on a wall-clock duration. Every e2e wait inside a loaded page is at most 1000 ms; exempt: world boot,
  login, reload, the build, per-test limits and waits on Foundry drawing a scene's canvas. Test data is synthetic
  (`MOCK_` names in unit tests, `Wiretap E2E ` names in e2e, removed in `finally` or by the e2e teardown).
- No test code in shipping builds; no dynamic imports.
- The live Foundry server on port 30000 and the sidecar ports 31416-31419 are a one-at-a-time resource: free only when
  `Get-NetTCPConnection -LocalPort 30000,31416,31417,31418,31419 -State Listen -ErrorAction SilentlyContinue` returns
  nothing and no other e2e run (this project's or titan's) is active. If busy, stop and report "blocked: shared resource
  busy" with the listener.
- Spec values: `WRITE_NOT_APPLIED` text through `cleanForLog(..., 256)`; MCP error text at most 512 bytes; the lock text
  is exactly `The pack is locked; unlock it in Foundry first.` with code `PACK_LOCKED`; the `batch` tool schema and
  every tool description stay unchanged; Wiretap never changes a pack's lock; the repair never writes to the server and
  never calls `CompendiumCollection#getDocuments` or `document._onUpdate`.
- Commit each task once its tests pass, messages `feat: ...`, `test: ...`, `docs: ...`, each ending with the two lines
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and
  `Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum`. Do not push.

## Review Focus

The five inputs the design implies but its own test list does not pin, most likely to bite first. Each has a test in
the task named.

- A pack deleted while the batch ran (`game.packs.get` gives `undefined` at repair time): no throw, its operations
  `unverified` when they alone decide, nothing repaired for them (Task 6, "a pack gone before the repair decides
  nothing and throws nothing").
- An echoed `op: delete` (a `ForcedDeletion`) of a flag key: the revert puts the server's key back (Task 6, "an echoed
  op delete of a flag key is put back").
- A token update that touches only `delta` (a `hierarchy` key of Token): `touchedKeys` is empty, so the entry
  gives no verdict and is never counted applied on its own (Task 6, "an update with no touched keys gives no
  verdict").
- No viewed scene (`canvas.scene` null, or `canvas` undefined in a client with the canvas off): no draw call and no
  throw (Task 6, "no viewed scene draws nothing").
- A phantom pack delete put back is pack-bound (`document.pack` is the pack id and the index entry exists), so a later
  `update_documents` on its uuid reaches the pack (Task 6, the pack delete test asserts `pack` and `index`).

## File Structure

- Modify `src/bridge/scripts/writeBatchSettle.js` (owned by `wiretap:wiretap-writes`): header, typedefs,
  `packOf`, `serverDocuments`, `clientCollection`, `touchedKeys`, `checkWritten`, `decideOutcome`,
  `revertToServer`, `repairEcho`, the canvas redraw, `confirmAfterFailure`, `incomplete`.
- Modify `src/bridge/scripts/writeBatch.js`: the `recordWritten` filter and its comment.
- Modify `src/bridge/scripts/writes.js` (`refuseLockedPack` and its calls in `prepareCreate`,
  `prepareUpdates`, `prepareDeletes`), `src/bridge/scripts/writeReplace.js` (`prepareReplace`),
  `src/bridge/scripts/matching.js`, `src/bridge/scripts/deletePack.js` (owned by `wiretap:wiretap-packs`),
  `src/bridge/backup/restoreBackup.js` (owned by `wiretap:wiretap-backups`).
- Create `tests/unit/mockPacks.js` (the mock `CompendiumCollection`); modify `tests/unit/mockWriteWorld.js`.
- Create `tests/unit/writeBatchPack.test.js`, `tests/unit/packLocked.test.js`; modify
  `tests/unit/writtenOnFailure.test.js`, `tests/unit/restoreBackup.test.js`, `tests/integration/writeToolsB.test.js`,
  `tests/e2e/writeTools.spec.js`.
- Docs: `docs/TODO.md`, `docs/OPEN_BUGS.md`, `docs/CLOSED_BUGS.md`, `docs/PROGRESS.md`, `README.md`,
  `skills/wiretap/reference.md`; skills under `~/.claude/plugins/local/personal-skills/wiretap/skills/`
  (outside the repository).
- Scratch (never committed, recycled in Task 10): `tests/e2e/batchPackProbe.spec.js` (Playwright reads specs only from
  `tests/e2e/`) and its dumps under `debug/dumps/`.

---
### Task 1: Measure the three unknowns (a reading, no verdict)

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-writes`,
`wiretap:wiretap-packs`, `wiretap:wiretap-build-test`, `foundry-vtt:foundry-vtt`.

The owner asked for the remaining Wiretap items to be closed and the module release ready; this design repairs a failed
`batch` (spec `docs/specs/2026-12-20-wiretap-batch-pack-repair-design.md`, section Tests, "First build step"). Three
facts about the Foundry 14.364 server are not known and steer the build: whether the server answers
`{ _id__in: [...] }` for world and pack reads, whether an embedded read through a pack parent answers without `pack`,
and whether `updateSource(reverted, { recursive: false })` puts a live document back to the server copy. This task
records them and judges nothing. It changes no product or test file that is committed.

**Files:**
- Create (scratch, never committed): `tests/e2e/batchPackProbe.spec.js`
- Output: `debug/dumps/batch-pack-measure-<UTC time>.json` (gitignored)

- [ ] **Step 1: Check the shared resource is free**

Run (PowerShell): `Get-NetTCPConnection -LocalPort 30000,31416,31417,31418,31419 -State Listen -ErrorAction
SilentlyContinue`. Expected: no output, and no e2e run of this project or titan in progress; otherwise stop and report.

- [ ] **Step 2: Write `tests/e2e/batchPackProbe.spec.js`**

One `test.describe` with one test, set up and torn down exactly like `tests/e2e/packTools.spec.js` (gate sidecar in
`beforeAll`/`afterAll`, `login`, `restoreGateSettings`, `teardownRecorded`, `recordGateSettings`, the MCP client, and
`settleRegistry` / `assertSettled` in `afterEach`). The test:

1. Creates a world pack with `create_pack`
   `` { label: `Wiretap E2E Pack <Date.now()>`, type: 'Actor' } `` and records it
   (`recordDocument` with `documentName: 'Compendium'`, `uuid: 'Compendium.<id>'`). A world pack is unlocked by default
   (`CompendiumCollection#locked` is `config.locked ?? packageType !== 'world'`); the probe asserts
   `game.packs.get(id).locked === false` and does not change the lock.
2. Creates two world actors with one item each through `create_documents` (records them), and two pack actors with one
   item each in the pack through `create_documents` with `pack` then `parentUuid` (they go with the pack).
3. Creates the throwaway scene and Actor with `createBuildScene(page)` (`tests/e2e/buildScenes.js`) and one token on
   it through `create_documents` `{ documentName: 'Token', parentUuid: <scene uuid> }` with that actor's id.
4. Records in the page, in one `page.evaluate` per reading:
   - `idIn.world`: `(await Actor.database.get(Actor, { query: { _id__in: [a, b] } })).length` for the two world actors;
     `idIn.pack`: the same with `pack: <pack id>` for the two pack actors.
   - `parentRead.count`: `(await Item.database.get(Item, { query: { _id: itemId }, parent: packActor })).length`, where
     `packActor` is `await fromUuid(<pack actor uuid>)` and `itemId` its item; `parentRead.error` the message if it
     throws.
   - `revert.worldActor`, `revert.packActor`, `revert.token`: for each live document (world actor from
     `game.actors`, pack actor from `await pack.getDocument(id)`, token from `scene.tokens`): read
     `serverDocument` (`database.get` by `_id`; with `pack` for the pack actor, with `parent: scene` for the token);
     apply a local change with `document.updateSource({ name: 'Wiretap E2E Probe', 'flags.world.wiretapProbe': 1 })`
     for the actors and `{ x: <x + 100>, 'flags.world.wiretapProbe': 1 }` for the token; then run the design's
     `revertToServer` steps 1-4 inline (`toObject()` both, `changed` = the keys of `['name', 'flags', '_stats']` (token:
     `['x', 'flags', '_stats']`) where `foundry.utils.objectsEqual` is false, `updateSource(reverted, { recursive:
     false })`); record `true` when `objectsEqual(document.toObject()[key], serverDocument.toObject()[key])` for every
     key of that list afterwards, else `false`, plus `revertError` with any thrown message.
5. Saves `{ foundryVersion: game.version, idIn, parentRead, revert }` to
   `debug/dumps/batch-pack-measure-<new Date().toISOString() with ':' replaced by '-'>.json` from the Node side
   (`node:fs` `writeFileSync`; create `debug/dumps` with `mkdirSync(..., { recursive: true })`).

The world actors, the scene and the pack are removed by the registry teardown; nothing is written to the server
except the creates (no update of a stored document is sent; `updateSource` is local).

- [ ] **Step 3: Run it**

Run: `npx playwright test tests/e2e/batchPackProbe.spec.js`
Expected: 1 passed, and the dump file exists. A failed setup is fixed once; a second failure stops the task with the
error reported.

- [ ] **Step 4: Report**

The dump path and its JSON verbatim, with no verdict. Leave the spec in place (Task 5 extends it). Do not commit.

---

### Task 2: One locked-pack refusal for every write into a pack

**Agent:** `wiretap:foundry-module-dev`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-writes`,
`wiretap:wiretap-write-guard`, `wiretap:wiretap-packs`, `wiretap:wiretap-backups`, `wiretap:wiretap-scripts`,
`foundry-vtt:foundry-vtt`.

The owner asked for the remaining Wiretap items to be closed and the module release ready. This task delivers the
design's "Locked packs" part: a create, update, delete or replace that targets a locked pack is refused `PACK_LOCKED`
by Wiretap, on a dry run too, before `guardWrite`, approval and Foundry, so Foundry's error toast never shows; one
function holds the refusal and its text for every Wiretap tool that writes into a pack. No new tests here: the project
rule runs new behaviour end to end before its tests are written (a later task). The one existing test that pins the old
restore text changes here, so the suite stays green.

**Files:**
- Modify: `src/bridge/scripts/writes.js` (new export near `refuseUnsafeData`; calls in `prepareCreate` after
  `resolveCreateTarget` near line 554, `prepareUpdates` before the `guardUpdate` loop near line 1172, `prepareDeletes`
  after `resolveDeletions` near line 1472)
- Modify: `src/bridge/scripts/writeReplace.js` (`prepareReplace`, right after `resolveWritable` near line 386)
- Modify: `src/bridge/scripts/matching.js` (`findMatches`, the loop near lines 221-227)
- Modify: `src/bridge/scripts/deletePack.js` (the `pack.locked` throw)
- Modify: `src/bridge/backup/restoreBackup.js` (`checkTarget`, the lock throw near line 208)
- Modify: `tests/unit/restoreBackup.test.js` (the expected row near line 566)

**Interfaces:**
- Produces, in `src/bridge/scripts/writes.js`:

  ```js
  /**
   * @param {string | null | undefined} packId - The id of the pack a write lands in, or none for the world.
   * @returns {void}
   * @throws {ScriptError} PACK_LOCKED when the pack exists and is locked.
   */
  export function refuseLockedPack(packId)
  ```

  Throws `new ScriptError('PACK_LOCKED', 'The pack is locked; unlock it in Foundry first.')` when `packId` is neither
  `null` nor `undefined` and `game.packs.get(packId)?.locked === true`; otherwise returns. A comment states why
  `locked` is the right test: it is `config.locked ?? packageType !== 'world'` (`compendium-collection.mjs`
  `get locked`), the setting and fallback Foundry's own check reads (`common/abstract/backend.mjs`
  `#assertCompendiumUnlocked`), so a system or module pack the GM never unlocked is refused as Foundry would.

- [ ] **Step 1: Add `refuseLockedPack` and call it in the three planners of `writes.js`**

- `prepareCreate`: `refuseLockedPack(target.pack ?? target.parent?.pack ?? null)` right after the target is resolved,
  before `refuseUndeletableFolders` and `guardWrite`.
- `prepareUpdates`: `refuseLockedPack(plan.document.pack)` for each plan, after the plans are built and before the
  `guardUpdate` loop (an embedded document inherits its parent's `pack`).
- `prepareDeletes`: `refuseLockedPack(document.pack)` for each resolved document, before the `guardWrite` loop.
- Add `PACK_LOCKED` to each planner's `@throws` list.

- [ ] **Step 2: Call it in `prepareReplace`**

`refuseLockedPack(target.pack)` right after `resolveWritable(uuid)`, before the class checks and `guardReplace`; add
`PACK_LOCKED` to its `@throws`.

- [ ] **Step 3: Route the three existing lock checks through it**

- `matching.js` `findMatches`: the loop calls `refuseLockedPack(PACK_DOCUMENT_UUID.exec(match.uuid)?.[1] ?? null)`
  in place of its own `if` and throw. The loop stays where it is: it refuses before the per-match judging, which catches
  only `VALIDATION_FAILED`. Import `refuseLockedPack` beside `prepareUpdates`.
- `deletePack.js`: `refuseLockedPack(args.id)` in place of its `if (pack.locked)` throw, after the `PACK_NOT_FOUND`
  and world-pack checks; keep the comment on what `locked` means for a world pack, reworded for the call. The
  `@throws` list is unchanged.
- `restoreBackup.js` `checkTarget`: keep the `PACK_GONE` check; replace the lock throw with
  `refuseLockedPack(line.pack)`. `checkTarget` still runs before `prepareReplace` and `prepareCreate`.

- [ ] **Step 4: Change the restore test that pins the old text**

In `tests/unit/restoreBackup.test.js` ("fails a document whose pack is gone or locked, or whose type or subtype is
gone") the second row becomes (multi-line, as the file writes rows):

```js
['Compendium.mock.locked.Actor.MOCKPACKLOCKED01', 'failed', 'PACK_LOCKED: The pack is locked; unlock it in Foundry first.']
```

- [ ] **Step 5: Run the tests that read the changed code**

Run: `npx eslint shared src tests` - Expected: exit 0.

Run:

```bash
npx vitest run tests/unit/restoreBackup.test.js tests/unit/deletePack.test.js tests/unit/updateMatching.test.js tests/unit/writeCreate.test.js tests/unit/writeUpdate.test.js tests/unit/writeDelete.test.js tests/unit/writeReplace.test.js tests/unit/writeReplaceRestore.test.js tests/unit/writeReplaceStrict.test.js tests/unit/writeBatch.test.js tests/unit/writeBatchStrict.test.js tests/unit/writtenOnFailure.test.js tests/unit/riskGates.test.js tests/unit/operatorGrid.test.js tests/unit/writeCopyCreate.test.js tests/unit/placeTokens.test.js tests/integration/packTools.test.js
```

Expected: every test passes. A failure other than a pinned old lock text is reported by name, not changed.

- [ ] **Step 6: Commit**

```bash
git add src/bridge/scripts/writes.js src/bridge/scripts/writeReplace.js src/bridge/scripts/matching.js src/bridge/scripts/deletePack.js src/bridge/backup/restoreBackup.js tests/unit/restoreBackup.test.js
git commit -m "feat: refuse every write into a locked pack with one shared check" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 3: The mock world gains packs, a separate server copy and the client follow-through

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-writes`,
`wiretap:wiretap-write-guard`, `wiretap:wiretap-build-test`, `foundry-vtt:foundry-vtt`.

The owner asked for the remaining Wiretap items to be closed and the module release ready; the batch repair (spec
`docs/specs/2026-12-20-wiretap-batch-pack-repair-design.md`, section Tests, "Unit") needs the unit mock to behave as
Foundry 14.364 does after a failed batch, and today it does not: the server map holds the live client objects, so a
change only the client made cannot be told from a server write; the dry-run echo of an update changes nothing in the
client (Foundry's client applies it); pack documents have world uuids; there is no pack cache, index, search index or
canvas. This task changes test helpers only. Every existing test that uses the mock must stay green against the
current product code, which this task does not touch.

Read first: `tests/unit/mockWriteWorld.js` whole; in the Foundry source mirror, `client/documents/collections/
compendium-collection.mjs` (`set`, `delete`, `indexDocument`, `get locked`), `client/data/client-backend.mjs`
(`#handleUpdateDocuments`, `#getCollection`), `common/utils/helpers.mjs` (`objectsEqual`) and `common/abstract/
data.mjs` (`updateSource` with `recursive: false`).

**Files:**
- Create: `tests/unit/mockPacks.js`
- Modify: `tests/unit/mockWriteWorld.js`
- Modify: `tests/unit/writtenOnFailure.test.js` ("a failed batch leaves out a compendium create, which cannot be
  confirmed" only: its `globalThis.game.packs.get = () => ({ documentName: 'Actor' })` override becomes the
  `packs: { 'world.mock-pack': { documentName: 'Actor' } }` option of `installWriteWorld` for that test, since the mock
  now reaches the pack through `game.packs.get`; its expectations stay as they are)

**Interfaces:**
- Produces, in `tests/unit/mockPacks.js`:

  ```js
  /**
   * @param {(implementation?: Function) => Function} fn - The mock-function factory (vi.fn).
   * @param {string} id - The pack id, for example 'world.mock-pack'.
   * @param {{ documentName: string, locked?: boolean, packageType?: string, folders?: Map<string, object> }} options
   * @returns {MockPack}
   */
  export function createMockPack(fn, id, options)
  ```

  `MockPack` (a `@typedef` in the file): `collection` (= `id`), `documentName`, `locked` (default `false`),
  `metadata: { id, label: id, packageType }` (`packageType` default `'world'`), `title` (= `id`), `index`
  (`Map<string, { _id, name, uuid }>`), `folders` (the given map or a new `Map`; Folder documents of the pack),
  `get(id)`, `has(id)`, `values()`, `size`, `set(id, document)` (caches and writes the index entry, like Foundry's
  `set`), `delete(id)` (uncaches and drops the index entry, like Foundry's `delete`), `indexDocument` (a `fn` spy that
  rewrites the entry), `render` (a `fn` spy), `getDocuments` (a `fn` spy that throws
  `'getDocuments fills the pack cache'`, so a test fails loudly if product code reads through it).

- Changes to `installWriteWorld(fn, options)` and its return (`tests/unit/mockWriteWorld.js`):
  - `options.packs` entries become `createMockPack(fn, id, entry)`; `game.packs.get(id)` returns them; the world
    object gains `packs` (the same record).
  - `server` becomes `Map<string, Record<string, unknown>>`: by uuid, a snapshot of each stored document's own
    `_source` (`structuredClone`, embedded collections left out). `world.server.has(uuid)` and `world.server.size` keep
    their meaning. Every real write refreshes the snapshot of each document it touches (construction of a stored
    document, `update`, `updateEmbeddedDocuments`, a real `perform`); a real delete removes it; a ghost (dry-run echo)
    changes the client only.
  - A document built with `{ pack }` and no parent has the uuid `Compendium.<pack>.<documentName>.<id>` (an embedded
    document under it keeps `<parent uuid>.<documentName>.<id>`); `world.add(name, data, { pack })` also puts it in that
    pack's cache with `pack.set` (a Folder into `pack.folders`). `byUuid` keeps it, so `fromUuid` resolves it.
  - `MockDoc` gains `updateSource(changes, { recursive = true } = {})` (`applyChanges(this._source, cleanFor(...),
    recursive)`, then refreshes `name`, `flags` and `_stats` from `_source`; no server change) and `render` (a `fn`
    spy).
  - `database.get(documentClass, { query, parent, pack })` answers from `server` only and builds fresh documents with
    `{ parent, pack, restoring: true }`: with `parent`, the snapshots whose uuid starts with
    `<parent.uuid>.<documentName>.` (the whole child list, whatever the query, as Foundry answers a parent read); with
    `pack`, that pack's top-level snapshots; else the world's top-level snapshots of the class. It matches `query._id`
    (a string) everywhere, and `query._id__in` (an array) in the scopes the newest
    `debug/dumps/batch-pack-measure-*.json` shows Foundry honours (`idIn.world === 2` for the world, `idIn.pack === 2`
    for packs; elsewhere `_id__in` finds nothing). The existing comment on the object operator `{ $in }` stays true and
    is kept.
  - `findTarget` and `perform` reach a top-level pack document through `game.packs.get(operation.pack)` (`get`; a
    create echo or write `set`s it; a delete `delete`s it), as Foundry's `#getCollection` does; a Folder operation in a
    pack uses `pack.folders`.
  - `perform(update, false)` (the echo) applies the update to the client document's `_source` (and refreshes `name`)
    and not to `server`, as Foundry's client applies the dry-run answer.
  - `game.documentIndex = { addDocument: fn(), removeDocument: fn(), replaceDocument: fn() }`, returned as
    `world.documentIndex`.
  - `globalThis.canvas = { scene: null, level: null, draw: fn(async () => undefined) }`, returned as `world.canvas`.
  - World collections (`game.collections.get(name)`) gain `render`, one `fn` spy per class kept across calls.
  - `foundry.utils.objectsEqual(a, b)`: Foundry's `objectsEqual` (`common/utils/helpers.mjs`): equal primitives, or
    two arrays or two plain objects of the same keys whose values are `objectsEqual` in both directions.
  - The `installWriteWorld` JSDoc lists the new options and return members.

- [ ] **Step 1: Write `tests/unit/mockPacks.js`**

As in Interfaces. Typed and commented like product code (test helpers follow the rule).

- [ ] **Step 2: Change `tests/unit/mockWriteWorld.js` as listed in Interfaces**

- [ ] **Step 3: Run every test that uses the mock**

Run (PowerShell):

```powershell
npx vitest run ((Get-ChildItem tests/unit,tests/integration -Filter *.test.js -Recurse | Select-String -List -Pattern 'mockWriteWorld' | ForEach-Object { $_.Path }) + 'tests/unit/writeFields.test.js')
```

Expected: every test passes (36 files use the mock today). A test that fails only because it relied on the server and
the client sharing one object is reported by name with the line, and fixed in the mock, not in the test.

Run: `npx eslint shared src tests` - Expected: exit 0.

- [ ] **Step 4: Commit**

```bash
git add tests/unit/mockPacks.js tests/unit/mockWriteWorld.js tests/unit/writtenOnFailure.test.js
git commit -m "test: model packs, a separate server copy and echoed updates in the write mock" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 4: Tell the outcome, repair every echoed operation and count the unverified

**Agent:** `wiretap:foundry-module-dev`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-writes`
(and its `references/batch-settle.md`), `wiretap:wiretap-write-log`, `foundry-vtt:foundry-vtt`,
`foundry-vtt:foundry-canvas`.

The owner asked for the remaining Wiretap items to be closed and the module release ready. This task delivers the
design's whole "Design" section except "Locked packs" (spec `docs/specs/2026-12-20-wiretap-batch-pack-repair-design.md`;
read it in full first, it is the source of every rule below). Today `confirm` skips every pack operation, so after a
failed `batch` an agent can be told a pack write was applied when nothing was written, the pack cache and index keep
ghosts, a phantom update stays in the client and the search index, windows and canvas show the echo. No new tests here
(the project rule runs the behaviour end to end first, in the next task); existing tests stay green, and the one that
pins the old pack count changes here.

Read the newest `debug/dumps/batch-pack-measure-*.json` first and build the branches it selects; name them in the
report:

- Query: `idIn.world === 2 && idIn.pack === 2` → every server read uses `{ _id__in: ids }`, one read per operation;
  otherwise every read uses `{ _id: id }` per id (the embedded read stays one read of the parent's children).
- Parent read: `parentRead.count === 1` → an embedded operation under a pack document is read through `parent` alone;
  otherwise `checkWritten` gives `null` and `repairEcho` does nothing for such an operation.
- Revert: `revert.worldActor`, `revert.packActor` and `revert.token` all `true` → the in-place `revertToServer` below;
  otherwise the fallback named in Step 5.

**Files:**
- Modify: `src/bridge/scripts/writeBatchSettle.js` (whole file below `settle`; the header comment and typedefs)
- Modify: `src/bridge/scripts/writeBatch.js` (the `recordWritten` filter and its comment, lines 352-363)
- Modify: `tests/unit/writtenOnFailure.test.js` (the pinned pack case near line 211)

**Interfaces:**
- Consumes: `SettleEntry` (`kind`, `expected`, `parent`, `operation`) and `settle` as they are today.
- Produces, in `writeBatchSettle.js` (only `settle`, `confirmAfterFailure`, `isComplete` and `incomplete` stay
  exported):
  - `OperationState` gains `'unverified'` (an answered operation before the first failure whose write could not be
    told; its documents are never named as applied). `OperationResult` is `{ state, documents }`; `unconfirmed` is
    removed.
  - `function packOf(entry: SettleEntry): string | null` = `entry.operation.pack ?? entry.parent?.pack ?? null`.
  - `function clientCollection(entry: SettleEntry): object | null`: `entry.parent` →
    `parent.getEmbeddedCollection(documentName)`; else `packOf(entry)` → `documentName === 'Folder' ? pack.folders :
    pack` with `pack = game.packs.get(packOf(entry))`, `null` when that pack is gone; else
    `game.collections.get(documentName)`.
  - `async function serverDocuments(entry: SettleEntry, ids: string[]): Promise<Map<string, object>>`: embedded → one
    `database.get(documentClass, { query, parent })` (no `pack`); top-level pack → `database.get(documentClass,
    { query, pack }, game.user)`; world → `database.get(documentClass, { query })`. `query` per the measured branch.
    Returns the asked ids only. The code comment states the measured query result. Never `getDocuments`.
  - `function touchedKeys(documentClass: Function, update: Record<string, unknown>): string[]`: the top-level keys of
    `foundry.utils.expandObject(update)` without `_id` and without any key of `documentClass.hierarchy`.
  - `async function checkWritten(entry: SettleEntry, documents: object[]): Promise<boolean | null>`: reads, changes
    nothing; rules as the design's `checkWritten` (create: all held → true, none → false, some → null; delete: none
    held → true, all → false, else null; update: per update entry, live `collection.get(id)` against the server copy
    with `foundry.utils.objectsEqual` per touched key, `_stats` never compared). An update entry with no touched keys
    gives no verdict: `true` needs at least one entry with touched keys and every such entry equal, `false` every such
    entry unequal, else `null`. A missing pack, a missing server document of an update, or a throw → `null`.
  - `async function decideOutcome(entries: SettleEntry[], states: OperationResult[]): Promise<'validation' |
    'sequential' | null>`: the design's rules in order (position rule with no read; then `checkWritten` on each
    answered operation before the first failed one, in order, until one gives a verdict; none answered before the
    failure, or every check `null` → `null`).
  - `function revertToServer(document: object, serverDocument: object, keys: string[]): Record<string, unknown> |
    null`: the design's steps 1-5; returns `reverted`, or `null` when nothing differed. Never calls `_onUpdate`.
  - `async function repairEcho(entry: SettleEntry, documents: object[]): Promise<void>`: the design's per-kind repair,
    the per-operation render, the parent `reset` and the pack root `indexDocument`. A read that throws skips that
    operation (state stays `echo`).
  - `export async function confirmAfterFailure(entries, states): Promise<void>`: `decideOutcome`, then:
    `'validation'` → every `applied` or `partial` operation becomes `echo` and is repaired; `'sequential'` → nothing
    changes; `null` → every `applied` or `partial` operation before the first failed one becomes `unverified`, nothing
    repaired. After the repairs, at most one `await canvas.draw(canvas.scene, { level: canvas.level?.id })` when
    `canvas?.scene` is set and any repaired operation's root (the top-level ancestor of `entry.parent`, or the reported
    document itself when there is no parent) has `canvas.scene.uuid` as its uuid.
  - `export function incomplete(states)`: `count('applied')` counts `applied` only; `'<n> unverified'` goes after
    `'partly cancelled by a hook'` and before `'cancelled by a hook'`; uuids from `applied` and `partial` only; still
    `cleanForLog(..., 256)`.

- [ ] **Step 1: Rewrite the header comment and the typedefs**

The header states the two server outcomes (validation pass: every request dry-run, nothing written, all answered;
sequential pass: written one by one up to the first error, nothing after it answered; no mix), with the source
(`dist/database/backend/server-backend.mjs`, the backend's private batch method, read from the minified text:
`if(o)return void a({results:r})` and `if(o)break`), the decisive check, and that the repair changes client
collections, sources and views only.

- [ ] **Step 2: Add `packOf`, `clientCollection`, `serverDocuments` and `touchedKeys`**

As in Interfaces. Replace the old `serverDocuments(operation, parent, ids)` and `clientCollection`.

- [ ] **Step 3: Add `checkWritten` and `decideOutcome`; remove `confirm`**

A comment on the update rule gives the design's reason for comparing the live client copy instead of the update: an
update entry can carry `ForcedReplacement` and `ForcedDeletion`, and `diffObject` always reports a
`ForcedReplacement` as a difference.

- [ ] **Step 4: Add `revertToServer`**

`server = serverDocument.toObject()`, `client = document.toObject()`; `changed` = the keys of
`[...keys, '_stats']` where `foundry.utils.objectsEqual(client[key], server[key])` is false; empty → `null`;
`reverted = Object.fromEntries(changed.map((key) => [key, server[key]]))`;
`document.updateSource(reverted, { recursive: false })`; then
`` document.render(false, { renderContext: `update${document.documentName}`, renderData: reverted }) ``; a top-level
pack document that is not a Folder → `game.packs.get(document.pack).indexDocument(document)`; `'name' in reverted` →
`game.documentIndex.replaceDocument(document)`. A comment gives the design's reason for not calling `_onUpdate` (system
and placeable handlers may start new writes).

- [ ] **Step 5: Add `repairEcho`**

Per the design's "The repair": create → `collection.delete(id)` for each reported document, then
`game.documentIndex.removeDocument(document)`; delete → read, and each held id the client lacks is put back with
`collection.set(id, document)` (a top-level pack document: the server instance as read; otherwise
`documentClass.fromSource(document.toObject(), { parent: entry.parent, pack: packOf(entry) })`), then
`game.documentIndex.addDocument(document)`; update → read, then `revertToServer(collection.get(id), server, keys)` per
update entry whose server copy exists. Then the per-operation render (world collection `render(false)`, pack
`pack.render(false)` also for `pack.folders`, embedded `entry.parent.render(false)`), `entry.parent.reset()` when
there is a parent, and `pack.indexDocument(root)` when the root lives in a pack and is not a Folder. A `null`
`clientCollection` skips the operation. Under the revert fallback branch: top-level pack update:
`pack.set(id, serverDocument)`; embedded under a pack root:
`root.updateSource({ [collection]: children }, { recursive: false })` from the server read, then `root.reset()`; world
update: no repair.

- [ ] **Step 6: Rewrite `confirmAfterFailure` and `incomplete`**

As in Interfaces. Example text the design fixes:
`1 of 3 operations applied, 1 unverified, 1 failed; the batch is not atomic: Compendium.world.e2e.Actor.abc.`

- [ ] **Step 7: The write log filter in `writeBatch.js`**

The `recordWritten` filter keeps only `applied` and `partial` (drop the `unconfirmed` test); its comment says an
`unverified` or `echo` operation is left out because the server may not hold it.

- [ ] **Step 8: Change the pinned pack case of `writtenOnFailure.test.js`**

"a failed batch leaves out a compendium create, which cannot be confirmed" becomes "a failed batch counts an echoed
compendium create as not written and records nothing": expect `message: expect.stringContaining('0 of 2 operations
applied')` and `[...written]` equal to `[]`.

- [ ] **Step 9: Run the tests that read the changed code**

Run: `npx eslint shared src tests` - Expected: exit 0.

```bash
npx vitest run tests/unit/writeBatch.test.js tests/unit/writeBatchStrict.test.js tests/unit/writtenOnFailure.test.js tests/unit/batchHandler.test.js tests/unit/callApprovalWiring.test.js tests/unit/operatorGrid.test.js tests/unit/riskGates.test.js tests/unit/macroCommandGate.test.js tests/unit/statsGuard.test.js tests/unit/writePhaseB.test.js tests/unit/writeActAs.test.js tests/integration/writeToolsB.test.js
```

Expected: every test passes. An existing test that pins the old behaviour (an echoed pack operation counted applied,
an `unconfirmed` flag) is reported by name; change it only when the design states the new expectation, and list it.

- [ ] **Step 10: Commit**

```bash
git add src/bridge/scripts/writeBatchSettle.js src/bridge/scripts/writeBatch.js tests/unit/writtenOnFailure.test.js
git commit -m "feat: repair every echoed batch operation, packs and updates included" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 5: Run the repair once end to end and save what it shows

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-writes`,
`wiretap:wiretap-packs`, `wiretap:wiretap-build-test`.

The owner asked for the remaining Wiretap items to be closed and the module release ready. The project rule runs new
behaviour once end to end and shows it to the owner before its tests are written; the owner is away, so the output is
saved for the controller to show on return. This task runs the built repair and the locked-pack refusal against the
live world through the real MCP tools and records what happened. It judges nothing and commits nothing.

**Files:**
- Modify (scratch, never committed): `tests/e2e/batchPackProbe.spec.js` (add a second test beside the measurement)
- Output: `debug/dumps/batch-pack-live-<UTC time>.json`

- [ ] **Step 1: Check the shared resource is free**

As in Global Constraints; if busy, stop and report.

- [ ] **Step 2: Add the test "live: a failed batch repairs packs, world updates, embedded documents and the canvas"**

Set up like the measurement test. A ghost world actor (client-only) is made exactly as
`tests/e2e/writeTools.spec.js` "repairs the client after the server rejects a batch it had validated on the client"
makes it (a `modifyBatch` whose second request reuses a taken embedded id); its update fails the server's validation
pass. With a throwaway world pack (`create_pack`, type `Actor`) holding two actors with one item each, a world actor
whose sheet is open (`actor.sheet.render(true)`), and a `createBuildScene(page)` scene viewed with
`game.scenes.get(id).view()` holding two tokens, record into one JSON object:

1. The text of a `batch` with a pack actor delete, a pack actor rename, a world actor rename, an item create, an item
   rename and an item delete under the other pack actor, and the ghost rename. After it, in the page: for the deleted
   pack actor `pack.get(id) !== undefined` and `pack.index.has(id)`; for each renamed actor whether it is the same
   object as before (kept on `window` before the call), its name, a fresh `database.get` name, the index entry name and
   `game.documentIndex` lookup by uuid; the open sheet's title text; the item rows of the pack actor and a fresh read
   through the parent.
2. The text of a `batch` with a token move (`x` + 200), a token delete and the ghost rename; after a canvas draw wait
   (exempt from the 1,000 ms rule), the moved placeable's `document.x` and `x`, and whether
   `canvas.tokens.get(<deleted id>)` exists.
3. The pack locked with `pack.configure({ locked: true })`: the text of a `batch` renaming a pack actor, whether
   `ui.notifications.error` was called (spied before the call), and the actor's name; then
   `pack.configure({ locked: false })` in `finally` before the teardown.
4. The text of `update_documents` and of `delete_documents` with `dryRun: true` on a pack actor while the pack is
   locked (same `finally`).

Save it to `debug/dumps/batch-pack-live-<new Date().toISOString() with ':' replaced by '-'>.json` and print the path.

- [ ] **Step 3: Run it**

Run: `npx playwright test tests/e2e/batchPackProbe.spec.js -g "live:"`
Expected: the test finishes and the dump exists (the test asserts only that each call returned). A wrong setup is fixed
once; a second failure stops the task with the error.

- [ ] **Step 4: Report**

The dump path and, in plain words, what each of the four records shows (counts in the error texts, which documents
came back, the canvas, the refusals). Stop; the controller shows the owner before the test tasks start.

---

### Task 6: Unit tests of the outcome, the repair and the error text

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-writes`,
`wiretap:wiretap-write-log`, `wiretap:wiretap-build-test`.

The owner asked for the remaining Wiretap items to be closed and the module release ready; the batch repair is built
and its live run was saved. This task writes the unit tests the design lists for it (spec
`docs/specs/2026-12-20-wiretap-batch-pack-repair-design.md`, section Tests, "Unit", every bullet except `PACK_LOCKED`)
plus four cases for inputs the design implies. Read `src/bridge/scripts/writeBatchSettle.js` and
`tests/unit/mockWriteWorld.js` / `tests/unit/mockPacks.js` first: they hold the names these tests use. Tests go through
`batchDocuments` (`src/bridge/scripts/writeBatch.js`), with a `createCallApproval` whose `recordWritten` collects
into `written` as `tests/unit/writtenOnFailure.test.js` does, so the write log filter is covered too.

**Files:**
- Create: `tests/unit/writeBatchPack.test.js`

**Interfaces:**
- Consumes: `installWriteWorld(vi.fn, { packs, embedded })` returning `world` with `packs`, `server`,
  `documentIndex`, `canvas`, `batch.failure = { index, phase }`, `add`, `addChild`; `createMockPack`;
  `batchDocuments`; `incomplete` from `src/bridge/scripts/writeBatchSettle.js`; `settingsGetter` from
  `tests/unit/writePermissionsFixture.js` (as `writeBatchStrict.test.js` sets
  the permissions to allow).

Fixture: a pack `'world.mock-pack'` (`documentName: 'Actor'`, unlocked, world); pack actors `MOCK_pack_a` and
`MOCK_pack_b` (each with one item) added with `{ pack: 'world.mock-pack' }`; world actors `MOCK_world_a` and
`MOCK_world_b`; a `Scene` with two `Token` children for the canvas cases (`embedded` includes `Token: 'tokens'`).

- [ ] **Step 1: Write the tests**

```js
describe('the outcome of a failed batch', () => {
   it('an answered operation after the failure gives the validation outcome with no server read', ...);
      // failure { index: 0, phase: 1 }; ops: failing ghost update, then a world rename
      // expect(databaseGetSpies.every((spy) => spy.mock.calls.length === 0)).toBe(true); message '0 of 2'
   it('a create the server lacks before the failure makes every earlier operation an echo', ...);
      // failure { index: 2, phase: 1 }; ops: world create, world rename, failing op -> '0 of 3'
   it('a delete the server no longer holds before the failure keeps every earlier operation applied', ...);
      // failure { index: 2, phase: 2 }; ops: world delete, world rename, failing op -> '2 of 3', both uuids named
   it('the first check throwing and the second deciding still decides', ...);
      // first database.get call rejects once (mockRejectedValueOnce); the second operation decides -> echo for both
   it('every check throwing leaves the earlier operations unverified and repairs nothing', ...);
      // every database.get rejects: message contains '0 of 3 operations applied, 2 unverified, 1 failed'
      // the ghost create still in its collection; [...written] equals []
   it('a written update carrying op replace is judged written', ...);
      // failure { index: 1, phase: 2 }; update with a ForcedReplacement patch, then the failing op -> '1 of 2'
});
describe('the repair of the validation outcome', () => {
   it('removes a ghost pack create from the cache, the index and the search index', ...);
      // pack.get(id) undefined, pack.index.has(id) false, documentIndex.removeDocument called with the ghost,
      // pack.render called, '0 of 2 operations applied'
   it('puts back a phantom pack delete, pack-bound and indexed', ...);
      // pack.get(id).pack === 'world.mock-pack', pack.index.has(id), documentIndex.addDocument called,
      // world.server.has(uuid) true and unchanged
   it('reverts a phantom pack update and a phantom world update in place', ...);
      // live object identity kept (toBe the object held before); name equals the server snapshot name;
      // the flag key the echo added is gone; a key outside the update changed locally before the batch stays changed;
      // document.render called; pack.indexDocument called with the pack actor; documentIndex.replaceDocument called
   it('an echoed op delete of a flag key is put back', ...);
      // patch { path: 'flags.world.mockKey', op: 'delete' }: afterwards _source.flags.world.mockKey equals the server's
   it("never replaces a parent's embedded collection from its own revert", ...);
      // an update entry with an items key: the parent's items Map holds the same child objects as before
   it('repairs an embedded create, update and delete under a pack actor', ...);
      // ghost item gone, phantom item back with pack 'world.mock-pack', item name reverted,
      // pack.indexDocument called with the pack actor (the root)
   it('repairs a Folder create and delete in a pack through pack.folders', ...);
      // pack.folders changes; pack.get never holds the folder; pack.indexDocument not called
   it('redraws the canvas once for any number of repaired documents on the viewed scene', ...);
      // canvas.scene = the scene, canvas.level = { id: 'MOCKLEVEL' }: a token move and a token delete echoed ->
      // expect(world.canvas.draw).toHaveBeenCalledTimes(1); toHaveBeenCalledWith(scene, { level: 'MOCKLEVEL' })
   it('does not redraw when no repaired document is on the viewed scene', ...);
});
describe('the sequential outcome', () => {
   it('keeps the operations before the failure applied and touches nothing', ...);
      // phase 2: no collection.delete/set, no render, no draw; uuids named; later operations 'failed'
});
describe('the error text and the write log', () => {
   it.each([
      [['applied', 'unverified', 'failed'], '1 of 3 operations applied, 1 unverified, 1 failed; the batch is not atomic: Actor.MOCKA.'],
      [['unverified', 'unverified', 'failed'], '0 of 3 operations applied, 2 unverified, 1 failed; the batch is not atomic.'],
      [['partial', 'unverified', 'cancelled', 'failed'], '0 of 4 operations applied, 1 partly cancelled by a hook, 1 unverified, 1 cancelled by a hook, 1 failed; the batch is not atomic: Actor.MOCKP.'],
   ])('words %j', ...);
      // incomplete(states) called directly; an applied state carries { uuid: 'Actor.MOCKA' }, a partial one
      // { uuid: 'Actor.MOCKP' }, the others no documents; expect(error.message).toBe(text)
   it('keeps the text within 256 bytes with long uuids and an unverified part', ...);
      // three applied documents with 120-character uuids, one unverified, one failed:
      // new TextEncoder().encode(error.message).length <= 256
   it('leaves an unverified operation out of the write log and out of the named uuids', ...);
   it('reads the server once per operation', ...);
      // only when the measured branch kept _id__in: a 3-document world delete -> one database.get call
      // (otherwise this case asserts one call per id)
});
describe('inputs the design implies', () => {
   it('a pack gone before the repair decides nothing and throws nothing', ...);
      // game.packs.get returns undefined after modifyBatch: its operations unverified when they alone decide
   it('an update with no touched keys gives no verdict', ...);
      // a token update of delta only, the only operation before the failure -> '0 of 2 operations applied,
      // 1 unverified, 1 failed'
   it('no viewed scene draws nothing', ...);
      // canvas.scene null, then globalThis.canvas undefined: no draw call, no throw
   it('a mixed batch with the failure in the middle repairs every kind', ...);
      // world create, pack update, embedded item update under a pack actor, failing op, world delete
});
```

The `...` stand for the bodies; every comment line is an assertion the test makes with these values.

- [ ] **Step 2: Run it**

Run: `npx vitest run tests/unit/writeBatchPack.test.js` - Expected: every test passes.

- [ ] **Step 3: Prove each new test fails without the change**

Run `git checkout <BASE> -- src/bridge/scripts/writeBatchSettle.js src/bridge/scripts/writeBatch.js` (`BASE`: the
parent of the commit found by `git log --format=%H -1 --grep="^feat: refuse every write into a locked pack"`), run the
file again, record which tests fail, then `git checkout HEAD -- src/bridge/scripts/writeBatchSettle.js
src/bridge/scripts/writeBatch.js` and check `git status` shows them unchanged. Expected: every test fails at BASE except
the ones that pin behaviour BASE already had (the sequential outcome, a create echo in the world); list those by name in
the report.

- [ ] **Step 4: Lint and commit**

Run: `npx eslint shared src tests` - Expected: exit 0.

```bash
git add tests/unit/writeBatchPack.test.js
git commit -m "test: cover the batch outcome, the pack-aware repair and the unverified count" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 7: Unit and integration tests of the locked-pack refusal

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-writes`,
`wiretap:wiretap-packs`, `wiretap:wiretap-backups`, `wiretap:wiretap-scripts`, `wiretap:wiretap-write-approval`,
`wiretap:wiretap-build-test`.

The owner asked for the remaining Wiretap items to be closed and the module release ready; the shared locked-pack
refusal is built and was run live. This task writes the design's `PACK_LOCKED` unit bullet and its integration line
(spec `docs/specs/2026-12-20-wiretap-batch-pack-repair-design.md`, section Tests). Read `refuseLockedPack` in
`src/bridge/scripts/writes.js` first.

**Files:**
- Create: `tests/unit/packLocked.test.js`
- Modify: `tests/integration/writeToolsB.test.js`

**Interfaces:**
- Consumes: `createDocuments`, `updateDocuments`, `deleteDocuments` (`writes.js`),
  `replaceDocument` (`writeReplace.js`), `batchDocuments` (`writeBatch.js`), `updateMatching` (`matching.js`, as
  `tests/unit/updateMatching.test.js` calls it), `deletePackHandler` (`deletePack.js`), `installWriteWorld` with
  `packs` holding `'world.locked-pack'` (`{ documentName: 'Actor', locked: true }`) and `'world.open-pack'`
  (`{ documentName: 'Actor' }`).

- [ ] **Step 1: Write `tests/unit/packLocked.test.js`**

The expected refusal everywhere is
`{ code: 'PACK_LOCKED', message: 'The pack is locked; unlock it in Foundry first.' }`.
Spy on `approveWrite` through the call approval (as `tests/unit/callApprovalWiring.test.js` observes it) and on the
Foundry calls of the mock (`world.calls` stays free of `createDocuments`, `update`, `updateEmbeddedDocuments`,
`deleteDocuments`, `modifyBatch` and `deleteCompendium`).

```js
it.each([false, true])('refuses create_documents with pack into a locked pack (dryRun %s)', ...);
it.each([false, true])('refuses update_documents of a locked pack document and of an item under it (dryRun %s)', ...);
it.each([false, true])('refuses delete_documents of a locked pack document (dryRun %s)', ...);
it.each([false, true])('refuses replace_document of a locked pack document (dryRun %s)', ...);
it.each(['create', 'update', 'delete'])('refuses a batch %s into a locked pack, embedded under a pack document too', ...);
   // create: an embedded create with parentUuid of a locked pack actor (the batch tool has no pack on creates)
it('refuses update_matching on a match in a locked pack', ...);
it('refuses delete_pack of a locked world pack on a real run and a dry run', ...);
it('passes every tool on an unlocked world pack', ...);
   // the same calls on 'world.open-pack' with dryRun: true resolve, no PACK_LOCKED
it('refuses before the write guard and the approval', ...);
   // a locked pack write that also breaks a gate (an ownership key with allowOwnershipWrites closed) -> PACK_LOCKED,
   // not GATE_DENIED; approveWrite never called
```

- [ ] **Step 2: Extend `tests/integration/writeToolsB.test.js`**

Add `'PACK_LOCKED'` beside `IDEMPOTENCY_CONFLICT` and `WRITE_NOT_APPLIED` in the `it.each` of "shows %s as a code with
its message", and one new test "shows an unverified batch count and a lock refusal within 512 bytes": the fake GM
answers `{ ok: false, error: { code: 'WRITE_NOT_APPLIED', message: '1 of 3 operations applied, 1 unverified, 1 failed;
the batch is not atomic: Compendium.world.e2e.Actor.abc.' } }`, then `PACK_LOCKED` with the lock text; each
`textOf(result)` equals `<code>: <message>` and is at most 512 bytes (`new TextEncoder().encode(text).length`).

- [ ] **Step 3: Run**

Run:
`npx vitest run tests/unit/packLocked.test.js tests/integration/writeToolsB.test.js tests/unit/restoreBackup.test.js`
and `npx vitest run tests/unit/deletePack.test.js tests/unit/updateMatching.test.js` - Expected: every test passes.

- [ ] **Step 4: Prove the new unit tests fail without the change**

As in Task 6 Step 3, with the files `src/bridge/scripts/writes.js src/bridge/scripts/writeReplace.js
src/bridge/scripts/matching.js src/bridge/scripts/deletePack.js src/bridge/backup/restoreBackup.js` at `BASE` (the
parent of the commit found by `git log --format=%H -1 --grep="^feat: refuse every write into a locked pack"`); restore
them with `git checkout HEAD -- <the same files>` and check `git status`. Expected: the create, update, delete, replace,
batch and "before the write guard" cases fail at BASE (the test file imports only the tools, so it loads there); the
`update_matching`, `delete_pack` and unlocked-pack cases pass at BASE (that behaviour is older); list each by name.

- [ ] **Step 5: Lint and commit**

Run: `npx eslint shared src tests` - Expected: exit 0.

```bash
git add tests/unit/packLocked.test.js tests/integration/writeToolsB.test.js
git commit -m "test: cover the shared locked-pack refusal across the write tools" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 8: E2E tests of the pack, world, embedded and canvas repair and the lock refusal

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-writes`,
`wiretap:wiretap-packs`, `wiretap:wiretap-build-test` (and its `references/e2e-tool-specs.md` and
`references/e2e-pack-registry.md`).

The owner asked for the remaining Wiretap items to be closed and the module release ready. This task writes the
design's three e2e cases in `tests/e2e/writeTools.spec.js` beside "repairs the client after the server rejects a batch
it had validated on the client" (spec `docs/specs/2026-12-20-wiretap-batch-pack-repair-design.md`, section Tests,
"E2E"). `tests/e2e/batchPackProbe.spec.js` (an uncommitted scratch spec) holds a working setup for every case: reuse
its steps, not its file.

**Files:**
- Modify: `tests/e2e/writeTools.spec.js`

**Interfaces:**
- Consumes: the spec's `callText`, `callJson`, `record`, `openGate`; `createArguments`, `firstSubtype`, `idOf`,
  `patch` (`tests/e2e/writeHelpers.js`); `recordDocument`, `E2E_PREFIX` (`tests/e2e/registry.js`);
  `createBuildScene` (`tests/e2e/buildScenes.js`). Add one local helper beside `record`:

  ```js
  /**
   * Make a ghost world actor: the first request of a modifyBatch whose second request reuses a taken embedded id is
   * only echoed, so the client lists an actor the server does not hold, and any update of it fails the server's
   * validation pass.
   * @param {import('@playwright/test').Page} page - The Foundry page.
   * @param {{ parentUuid: string, itemUuid: string, name: string }} params - A recorded actor, its item, the ghost name.
   * @returns {Promise<string>} The ghost actor's id.
   */
  async function makeGhostActor(page, params)
  ```

  The existing ghost test switches to it (same behaviour, its `page.evaluate` moved into the helper).

- [ ] **Step 1: Write the three tests**

All three share a throwaway unlocked world pack made with `create_pack`
`` { label: `Wiretap E2E Pack <Date.now()>`, type: 'Actor' } `` and recorded as `Compendium` (as
`tests/e2e/packTools.spec.js` `createPack` does, with `createdBy: 'writeTools.spec'`), holding two actors with one item
each.

1. "repairs pack, world and embedded echoes of a batch the server rejected": a world actor with an open sheet; one
   `batch` with a pack actor delete, a pack actor rename, a world actor rename, an item create, an item rename and an
   item delete under the other pack actor, and the ghost rename. Expect `isError`, `'WRITE_NOT_APPLIED'`,
   `'0 of 7 operations applied'`, at most `ERROR_MAX` bytes. In the page: `pack.get(id)` defined and
   `pack.index.has(id)` true for the deleted actor; both renamed actors are the objects held before the batch
   (`window.__wiretapE2eBefore` set before the call, cleared in `finally`) and hold their old names, equal to a fresh
   `database.get`; the pack index entry and `game.documentIndex` show the old names; the open sheet's title shows the
   old name; no ghost item, the renamed item has its old name and the deleted item is back, each equal to a fresh read
   through the parent.
2. "redraws the viewed scene after a rejected batch moved and deleted its tokens": `createBuildScene(page)`, two tokens
   by `create_documents` with `parentUuid` the scene, `game.scenes.get(id).view()` and a canvas draw wait (exempt).
   One `batch` with a token move (`x` + 200), a token delete and the ghost rename. Expect `'0 of 3 operations
   applied'`; after a canvas draw wait, the moved placeable's `document.x` is the old `x` and
   `canvas.tokens.get(<deleted id>)` exists. Leave the scene view in `finally` by viewing the scene that was viewed
   before (recorded at the start).
3. "refuses a batch into a locked pack before Foundry is called": `pack.configure({ locked: true })`, spy
   `ui.notifications.error`, one `batch` renaming a pack actor. Expect `'PACK_LOCKED: The pack is locked; unlock it in
   Foundry first.'`, the spy not called, the actor's name unchanged; `pack.configure({ locked: false })` in `finally`.

Every wait inside the loaded page is at most `POLL_MS` (1000) except the canvas draw waits.

- [ ] **Step 2: Check the shared resource and run**

As in Global Constraints. Run:
`npx playwright test tests/e2e/writeTools.spec.js -g "rejects a batch|rejected|locked pack before Foundry"`
Expected: 4 passed (the three new tests and the existing ghost test). Then run the
same command once more to see the new tests pass a second time (a test that passes once and fails once is reported
and rebuilt, not retried).

- [ ] **Step 3: Prove the new tests fail without the change**

Run `git checkout <BASE> -- src/bridge/scripts/writeBatchSettle.js src/bridge/scripts/writeBatch.js
src/bridge/scripts/writes.js src/bridge/scripts/writeReplace.js` (`BASE` as in Task 6), run only the three new tests
(the e2e build rebuilds `dist/`), then `git checkout HEAD -- <the same files>` and `git status`. Expected: all three
fail at BASE. Rebuild with `npm run build:e2e` after restoring, so `dist/` holds the current code.

- [ ] **Step 4: Lint and commit**

Run: `npx eslint shared src tests` - Expected: exit 0.

```bash
git add tests/e2e/writeTools.spec.js
git commit -m "test: cover the batch repair of packs, world updates and the canvas end to end" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 9: Repository documentation and the shipped guide

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-scripts` (its
`references/user-facing-skill.md`), `wiretap:wiretap-addon-skills`.

The owner asked for the remaining Wiretap items to be closed and the module release ready; the project requires the
tracking files current before the work is complete. `docs/PLAN.md` stays forward-looking (no as-built notes, measured
results, counts or dates); history goes to `docs/PROGRESS.md`.

**Files:**
- Modify: `docs/TODO.md` (lines 38-39), `docs/OPEN_BUGS.md` (lines 5-10), `docs/CLOSED_BUGS.md`, `docs/PROGRESS.md`
  (the batch sentence near line 558 and a new entry), `README.md` (the `batch` text near lines 418-422),
  `skills/wiretap/reference.md` (the `batch` bullet near line 104). `docs/PLAN.md` was read and needs no change (its
  M5 line already says the batch is validated first and not atomic); leave it.

- [ ] **Step 1: `docs/TODO.md`, `docs/OPEN_BUGS.md`, `docs/CLOSED_BUGS.md`**

Delete the "`batch` cannot re-check compendium pack operations after a failure" entry from `docs/TODO.md`. Move the
"[Wrong count] `batch` reports compendium pack operations as applied..." entry from `docs/OPEN_BUGS.md` to
`docs/CLOSED_BUGS.md` in that file's Was / Cause / Fixed form (read two existing entries for the form): Was - the
count and the client copies after a failed batch; Cause - `confirm` returned early for any pack operation; Fixed - the
outcome check and the pack-aware repair in `writeBatchSettle.js`, with the test file names. Then read the newest
`debug/dumps/batch-pack-measure-*.json`: when `parentRead.count !== 1`, add to `docs/OPEN_BUGS.md` "[Wrong state]
After a failed batch, an embedded operation under a compendium pack document is not checked or repaired: the server
read through its pack parent does not answer." When any `revert.*` is `false`, add "[Wrong state] A world update only
echoed by a failed batch stays changed in the client until reload." Neither entry is added when its reading passed.

- [ ] **Step 2: `docs/PROGRESS.md`**

Add an entry in the style of the latest one: what was built (the two outcomes and the decisive check, the repair of
every echoed operation with its search-index, window and canvas follow-through, the `unverified` state, the shared
`PACK_LOCKED` refusal), the measured readings of Task 1 (copy the JSON values), the live run and what it showed, the
test files and their pass counts (MEASURED with the command below; copy the counts). Correct the sentence near line
558 that says the batch cannot check pack operations, if it says so; leave the schema facts (no `pack` on batch creates)
as they are.

```bash
npx vitest run tests/unit/writeBatchPack.test.js tests/unit/packLocked.test.js tests/unit/writeBatchStrict.test.js tests/unit/writtenOnFailure.test.js tests/unit/restoreBackup.test.js tests/integration/writeToolsB.test.js
```

- [ ] **Step 3: `README.md`**

In the `batch` text, "applied, unchanged, cancelled, failed or not written" becomes "applied, unchanged, cancelled,
unverified, failed or not written", followed by: "After a failure Wiretap asks the server which outcome happened and
puts the GM client back to the server's state for every operation that was only echoed (world and compendium
documents, embedded documents, the search index, open windows and the viewed scene); an operation whose outcome cannot
be told is counted as unverified, never as applied. A write into a locked pack is refused `PACK_LOCKED` before
anything is sent." Re-wrap the paragraph to 120 characters.

- [ ] **Step 4: `skills/wiretap/reference.md`**

The guide lists write refusals (its codes line near line 157 names `PACK_LOCKED` for `update_matching` and
`delete_pack`), so add one sentence to the `mcp__wiretap__batch` bullet: "A write into a locked pack (create, update,
delete, replace or batch) is refused `PACK_LOCKED` before anything is sent, on a dry run too; the GM unlocks it." Keep
lines at most 120 characters. Run `npx vitest run tests/unit/shippedSkills.test.js tests/unit/skills.test.js` -
Expected: pass (they bound the shipped guide's size).

- [ ] **Step 5: Check and commit**

Run (PowerShell): `Select-String -Path docs/TODO.md,docs/OPEN_BUGS.md -Pattern 'cannot re-check compendium|reports
compendium pack operations as applied'` - Expected: no match. Check every edited line is at most 120 characters.

```bash
git add docs/TODO.md docs/OPEN_BUGS.md docs/CLOSED_BUGS.md docs/PROGRESS.md README.md skills/wiretap/reference.md
git commit -m "docs: record the batch pack repair and the shared lock refusal" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 10: Skills, graph, build output and scratch cleanup

**Agent:** `wiretap:wiretap-coder`. **Load first:** every skill this task edits (listed below) and
`wiretap:wiretap-codebase-core`.

The project requires every `wiretap-*` skill whose files the work touched (or whose claims it made wrong) to describe
the built state, current state only, before the plan is complete. The skill files live in
`~/.claude/plugins/local/personal-skills/wiretap/skills/`, outside the repository, so their edits are not
committed. Each `SKILL.md` must stay under 20,000 characters (Claude Code re-attaches only that much after a
compaction). Measured before this work: `wiretap-writes` 19,997, `wiretap-backups` 19,878, `wiretap-scripts` 19,492,
`wiretap-write-guard` 16,510, `wiretap-packs` 9,993, `wiretap-build-test` 9,218. So put detail in a `references/` file
and leave a one-line pointer in `SKILL.md`; move existing detail out rather than cut it. Record only what you read from
the code or measured.

**Files (skills folder above unless a repository path is given):**
- Modify: `wiretap-writes/references/batch-settle.md` (the two outcomes and their source, `decideOutcome` and
  `checkWritten`, the query form kept and its measured result, `serverDocuments`, `clientCollection` with
  `pack.folders`, `touchedKeys`, `repairEcho` and its follow-through, `revertToServer` or the fallback built, the
  canvas redraw, the `unverified` state, the error text with the example)
- Modify: `wiretap-writes/SKILL.md` (the batch paragraph names the outcome check and the repair of every echoed
  operation in one sentence pointing to `references/batch-settle.md`; "Each run function calls
  `approval.recordWritten`" line; the planners refuse `PACK_LOCKED` through `refuseLockedPack`; the codes list gains
  `PACK_LOCKED`; the Tests paragraph names `writeBatchPack`, `packLocked` and the mock's pack model, moving the test
  list into a new `wiretap-writes/references/tests.md` if the file would pass 20,000 characters)
- Modify: `wiretap-write-log/SKILL.md` (lines 59 and 70: a failed batch records only `applied` and `partial`
  operations; `unverified` and `echo` are left out; no `unconfirmed` flag)
- Modify: `wiretap-packs/SKILL.md` (`delete_pack` check 4 calls the shared `refuseLockedPack` of `writes.js`, also
  used by the write planners, `update_matching` and the backup restore)
- Modify: `wiretap-backups/SKILL.md` (line 183: the lock refusal is the shared `refuseLockedPack` with its text) and
  `wiretap-backups/references/tests.md` if it quotes the old restore text
- Modify: `wiretap-scripts/references/update-matching.md` (line 21: the refusal comes from `refuseLockedPack`)
- Modify: `wiretap-build-test/references/unit-tests.md` (`writeBatchPack.test.js`, `packLocked.test.js`,
  `mockPacks.js` and the mock's separate server copy) and `wiretap-build-test/references/e2e-tool-specs.md` (the three
  new `writeTools.spec.js` tests and `makeGhostActor`)
- Check and leave: `wiretap-write-guard/SKILL.md` (nothing of the guard changes; confirm no claim names the old lock
  check)

- [ ] **Step 1: Edit the skills as listed, reading the code for every claim**

- [ ] **Step 2: Measure every edited `SKILL.md`**

Run (PowerShell), for each: `(Get-Content -Raw <path>).Length` - Expected: each below 20000. Report the numbers.

- [ ] **Step 3: Update the graph**

Run: `graphify update .` from the repository root - Expected: exits 0.

- [ ] **Step 4: Put `dist/` back to the release state**

Check the shared resource is free (Global Constraints), then run `npm run build`, recycle the e2e-only files that
exist among `dist/registerProbe.js`, `dist/registerProbe.js.map`, `dist/TerminalConnection.svelte.js` and
`dist/TerminalConnection.svelte.js.map` with `trash` (forward-slash paths; check each is gone with `Test-Path`), then
run `npm run check:release` - Expected: exit 0.

- [ ] **Step 5: Recycle the scratch spec**

Recycle `tests/e2e/batchPackProbe.spec.js` with `trash` and check it is gone; `git status --short` then shows no
untracked file from this work. Keep `debug/dumps/batch-pack-measure-*.json` and `debug/dumps/batch-pack-live-*.json`
(gitignored): the owner has not seen them yet; the controller recycles them after the owner does.

- [ ] **Step 6: Report**

The skills edited with their measured sizes, the graph update result, the release check output, and any skill claim
found wrong and fixed.

---

## Model/Effort directives

Execution method: one at a time (superpowers:subagent-driven-development with dispatching-sdd-agents); loop owner
mainline.

Implementers as each task names: `wiretap:foundry-module-dev` for Tasks 2 and 4 (client `.js`), `wiretap:wiretap-coder`
for the rest. Reviewers after each task: `wiretap:wiretap-spec-reviewer` then `wiretap:wiretap-code-reviewer`; Tasks 1
and 5 produce readings and no committed code, so their review is the controller's check of the dump against the
task's list. Final review: `sdd-final-reviewer`, with the project rules of this plan's Global Constraints in its
dispatch. Tasks 1, 5 and 8 (and Task 10 Step 4) use the live Foundry and sidecar ports: never two at once.

## Buddy-check directives

Task 2 is a buddy-check task (it adds a refusal to every write planner ahead of the write guard and the approval path),
with `wiretap:wiretap-spec-reviewer` and `wiretap:wiretap-code-reviewer` as the two reviewers in place of its ordinary
review pair (owner pre-authorized buddy checks for such tasks). Focus: the refusal runs before `guardWrite` and
`approveWrite` on every route that writes into a pack (create with `pack` or a pack parent, update incl. embedded,
delete, replace, batch, `update_matching`, `delete_pack`, the backup restore), on dry runs too, and nothing that was
refused before is now let through.
