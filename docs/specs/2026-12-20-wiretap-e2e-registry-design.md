# e2e registry gaps design

Date: 2026-12-20. Status: design. Section 4.8 of `docs/PLAN.md` (test-data cleanup).

## Intent

The e2e suite runs in the shared `test-titan` world. Its running list (`tests/e2e/registryCore.js`, file
`test/state/registry.json`) records what each flow creates, tears it down, then sweeps and counts what is left. Four
holes remain, listed in `docs/TODO.md` (the e2e registry item):

1. Only world documents and whole world packs can be recorded. A flow that adds an embedded document to a document it
   did not create, or a document to a pack it did not create, cannot record it: `entryProblem` refuses any uuid that is
   not `<documentName>.<id>`, and the teardown refuses a document with a `parent` or a `pack`.
2. Chat messages are found only by their `flavor`. A message that does not carry the e2e flavor (a macro that posts
   chat, a missed hook) escapes the teardown, the sweep and the census.
3. Nothing looks at the E2E users' hotbars. Deleting a Macro leaves its hotbar slot pointing at nothing.
4. World settings are put back only from a hand-kept list (`RECORDED_SETTINGS` in `tests/e2e/gates.js`). A spec that
   changes any other world setting is never restored, and nothing reports it.

A fifth item is an addition, not in `docs/TODO.md`, found while researching the four:

5. A Combat has no name, so it cannot pass the identity test; `buildScenes.spec.js` deletes the combats of its scenes by
   hand (`deleteRecordedSceneCombats`). Foundry's server already deletes a scene's combats with the scene, so the
   helper can go.

No current spec trips holes 1 to 3 (every embedded create found has a parent the same spec made and recorded; the only
chat creators, `roll` and `draw_table` with `toChat`, are recorded by `diceTools.spec.js`; nothing assigns a hotbar
slot). They are closed now so the module is release ready and the next spec author does not have to design them under
pressure.

## Goals

- A flow can record an embedded document, or a document inside a world pack, by its uuid, and the teardown deletes it
  with the same safety checks as a world document.
- Every chat message created during the run is found by the census and removed by the sweep, flavored or not.
- A hotbar slot of an E2E user that points at a missing Macro is counted and cleared.
- Every world and user-scope setting a spec changed and did not put back is restored in that spec's settle and
  reported against that spec, so a forgotten restore fails the spec that made it, like an unrecorded document does. The
  end of the run compares once more as a backstop.
- Recovery after a crashed run touches only what that run could have changed: nothing changed after its last settle.
- `buildScenes.spec.js` stops deleting combats by hand.

## Non-goals

- No `parent`, `packId` or `sceneId` fields: the uuid already names all three.
- No recorder for hotbar slots: no flow assigns one, so it would be dead code. The census and sweep are the net.
- No restore of client-scope settings: they live in each browser context's local storage, not in the world.
- No change to the per-spec gate restore in `tests/e2e/gates.js` or to the fixture record in `pluginFixture.js`; the
  settings net sits behind them and skips their keys while their own records are pending.
- No sweep of unrecorded embedded documents: finding them means walking every embedded collection of every document. An
  embedded document under an e2e document dies with it; one under a foreign document must be recorded.
- No change to product code (`src/`, `server/`, `shared/`).

## Anti-goals (a failure even if it works)

- The teardown or sweep deletes anything outside the test world, anything in a system or module pack, or a document that
  does not carry the e2e prefix. Chat messages inside the run's window are the one deliberate exception, and only in the
  test world: from the run start to now during a run, and from the run start to the last settle when recovering a
  crashed run.
- Recovery restores a setting that was changed after the crashed run's last settle, or deletes a message created after
  it.
- A new record field that can disagree with the uuid, so the teardown must pick which one to trust.
- The settings net restores silently: every restore is a reported failure, or a self-writing key is listed by name with
  its reason.
- A spec restores settings against the run's real snapshot: that would put back earlier specs' leaks unreported.
- A test-only switch or mode left in the code to make the first measurement run.

## Constraints

- Project rules: no backwards compatibility; no deletion API in tests (`tests/unit/noPermanentDelete.test.js`); no
  wall-clock bound in a test (`noWallClockBounds.test.js`); every in-page wait at most 1000 ms; headless only; the state
  files under `test/state/` are overwritten, never deleted.
- Playwright runs one worker with `fullyParallel: false` (`playwright.config.mjs`), and TITAN's e2e must not run at the
  same time (`docs/PLAN.md` 4.8), so a time window cannot catch another suite's messages while a run is live. Between
  runs, TITAN's suite and people work in the same world, so recovery after a crash needs an upper bound too.
- Read in Foundry source: the server sets a new ChatMessage's `timestamp` to the operation's `modifiedTime` when the
  creator left it null (`dist/database/documents/chat-message.mjs`, `_preCreate`), so timestamps are server clock.
- Read in Foundry source: user-scope settings are Setting documents in the same world collection as world settings, with
  a `user` id (`client/helpers/client-settings.mjs`: the user storage is the world storage;
  `WorldSettings.getSetting(key, user)`). A setting is identified by `key` plus `user`. Deleting a User deletes its
  user-scope Settings on the server (`dist/database/documents/user.mjs`, `_onDelete`) and in each client
  (`client/documents/user.mjs:410-415`), so a deleted E2E user leaves no stale setting.
- Read in Foundry source: a Setting has `_stats` (`common/documents/setting.mjs:47`, `DocumentStatsField`), so
  `_stats.modifiedTime` (server clock, the same clock as chat timestamps) and `_stats.lastModifiedBy` (a user id) are
  available for every live setting.
- Read in Foundry source: `value` is a `JSONField`, whose `_cast` returns a string that is already valid JSON
  unchanged (`common/data/fields.mjs`, `class JSONField`), and every stored `_source.value` is valid JSON. So
  `setting.update({ value: source })` and `Setting.create({ key, user, value: source })` store the snapshot string as
  is.
- Read in Foundry source: the client `Setting` calls the registered `onChange` in `_onCreate` and `_onUpdate` and has no
  `_onDelete` (`client/documents/setting.mjs`), so restoring an `added` setting by deleting it fires no `onChange`; the
  setting reads its default from then on. Accepted: the restore is reported as a failure either way.
- Read in Foundry source: `core.time` is rewritten by the server's `Setting.advanceTime`
  (`dist/database/documents/setting.mjs`) whenever world time advances, so some keys change without any spec asking.
- Read in Foundry source: `user.assignHotbarMacro(null, slot)` removes the slot from `hotbar` and updates the user
  (`client/documents/user.mjs:158-187`); a Macro is put in a slot only by that call or by `options.hotbarSlot` on its
  create (`client/documents/macro.mjs:169-170`).
- Read in Foundry source (minified server code, not run): deleting a Scene deletes the combats linked to it.
  `dist/database/documents/scene.mjs` `_onDeleteOperation` calls `Combat._onDeleteScenes`
  (`dist/database/documents/combat.mjs`), which does a `findDelete` on `scene__in` and pushes a delete side effect, so
  every client drops the combats too. It is skipped for scenes in a pack.

## Approaches considered

1. **The uuid carries the locator; the safety net grows by time window, hotbar scan and settings snapshot (chosen).**
   The record entry keeps its four fields and `uuid` may be an embedded or pack-document uuid; the run gets a small
   second state file holding the run-start stamp, the last-settle stamp and a snapshot of the settings. Each settle
   compares the settings with the snapshot, so a leak is named against the spec that made it. One source of truth per
   fact, no spec edits for holes 1 to 4, and each net reports what it fixes.
2. **Copy TITAN's record (`parent`, `packId`, `sceneId`, `hotbar[]`, `settings[]` with a `recordSetting` call at every
   set site).** Rejected: three derived fields that can drift from the uuid, a hotbar recorder nothing calls, and about
   25 `game.settings.set` sites over 15 spec files to edit, any new one of which can forget.
3. **Keep the hand list and add a unit scan** that requires every literal `game.settings.set('wiretap', <name>` in
   `tests/e2e` to be in `RECORDED_SETTINGS`. Rejected as the main net: it misses core and other modules' settings, and
   computed names. It stays the fallback if the measurement runs show noise that cannot be named key by key.
4. **Compare settings only at the end of the run.** Rejected as the only compare: the failure names no spec, and a crash
   leaves a window of the whole run. It stays as the backstop behind the per-spec compare.

The stamps and the snapshot go in their own file, not in `registry.json`: `recordDocument` and `teardownRecorded`
rewrite `registry.json` many times per spec and would each have to carry the run fields through. The run file is
written at the run start, once per settle (the last-settle stamp) and at the run end.

The snapshot holds every namespace's settings, not only Wiretap's and core's, because the restore needs the values and a
spec can change any module's setting. Some modules keep secrets (API keys) in world settings; they land in
`test/state/run.json` in plain text. That file is under `test/state/`, which `.gitignore` lists, so it is never
committed; the plan's first task checks `git check-ignore test/state/run.json`.

## Design

### Files

- `tests/e2e/registryCore.js`: entry grammar, teardown of embedded and pack documents, chat window, hotbar scan, the
  settings part of the settle.
- `tests/e2e/runRecord.js` (new): the run file, the stamps, the settings snapshot, compare and restore.
- `tests/e2e/registry.js`: `restorePendingRun`, `beginRun`, `finishRun`, one shared own-browser helper.
- `tests/e2e/global-setup.js`, `tests/e2e/global-teardown.js`: call order.
- `tests/e2e/buildScenes.spec.js`: `deleteRecordedSceneCombats` removed (see Combats).
- `tests/unit/e2eRegistry.test.js`, `tests/e2e/registry.spec.js`: tests.

### Entry kinds (hole 1)

`RegistryEntry` keeps `{ documentName, id, uuid, createdBy }`. `documentName` and `id` are always the leaf's: the last
two uuid parts. `entryProblem` accepts three kinds, told apart by the uuid alone (`entryKind(uuid)`, exported for
tests):

| Kind | uuid | Rules in `entryProblem` |
|---|---|---|
| `world` | `<Name>.<id>` | as today: name in `ALLOWED_DOCUMENT_NAMES`; a `Compendium` id is `world.<name>` |
| `embedded` | `<Root>.<id>(.<Name>.<id>)+` | root in `ALLOWED_DOCUMENT_NAMES`, not `Folder` or `Compendium` |
| `packDocument` | `Compendium.world.<pack>.<Name>.<id>(.<Name>.<id>)*` | pack name matches the `world.<name>` pattern |

For all three: every id part is a 16-character id, every name part matches `^[A-Z][A-Za-z]{1,40}$`, the last name and id
equal `documentName` and `id`, and the uuid is at most 300 characters. A `Compendium.<anything but world>.` uuid is
refused (`'a pack document entry is not in a world pack'`). Embedded and pack-document leaves are not limited to
`ALLOWED_DOCUMENT_NAMES`; the page checks the class.

Unverified: that v14 builds pack-document uuids as `Compendium.world.<pack>.<Type>.<id>`. The first build step reads one
live (step 1 below).

In the page, `inspectRecorded` and `deleteRecorded` add, per kind:

- `embedded`: `fromUuid` the leaf; null means gone (skipped, as today). The leaf's `documentName` must equal the
  entry's; the root (`leaf.parent` walked up until it has no parent) must not be in a pack; the leaf must carry the e2e
  prefix by its identity rule (`IDENTITY_RULES`, else `name`). The parent's prefix is not checked. An embedded type with
  no name field (a Wall, a Tile) therefore cannot be recorded: the violation says `<uuid> is not named with the e2e
  prefix`. Delete with `leaf.delete()`.
- `packDocument`: `game.packs.get('world.<pack>')` must exist and have `metadata.packageType === 'world'`; a missing
  pack means gone (skipped). The pack itself need not carry the prefix (the flow did not make it); the leaf must.
  Delete: if `pack.locked`, `pack.configure({ locked: false })` first and `pack.configure({ locked: true })` in a
  `finally`; then `leaf.delete()`.
- The check right before each delete repeats the inspection, as today.

Order: embedded and pack-document entries are deleted first, before `ChatMessage`, in reverse record order, so a leaf
recorded after its own recorded parent goes first. If a recorded parent was deleted earlier anyway, the leaf resolves to
null and is skipped.

### Run file (holes 2 and 4)

`test/state/run.json` (gitignored with the rest of `test/state/`), overwritten, never deleted:

```js
/**
 * @typedef {object} RunRecord
 * @property {boolean} pending - True from the run start until its settings were compared and restored.
 * @property {string} world - The id of the test world.
 * @property {number | null} runStartedAt - The server time, in ms, when the run started; null when not pending.
 * @property {number | null} lastActiveAt - The server time, in ms, of the run start or the last settle, whichever is
 * later; null when not pending.
 * @property {SettingSnapshot[]} settings - The settings at the run start; empty when not pending.
 */
/** @typedef {{ key: string, user: string | null, value: string | null }} SettingSnapshot */
```

`runRecordProblem(record, world)` validates it like `recordProblem`: booleans, world match, `runStartedAt` and
`lastActiveAt` finite numbers with `runStartedAt <= lastActiveAt` when pending, at most `SETTINGS_MAX` (5000) snapshots,
each `key` a string with a dot, `user` a 16-character id or null, `value` a string or null.
`readValidRunRecord(file, world)` throws on a corrupt file and never replaces it.

`runRecord.js` exports `DEFAULT_RUN_FILE`, `SETTINGS_IGNORED` (`readonly { key: string, reason: string }[]`, empty until
the measurement runs), `runRecordProblem`, `readValidRunRecord`, `startRun(page, options)`,
`compareSettings(page, snapshot, skip)`, `restoreSettings(page, differences)`, `touchRun(page, options)` and
`endRun(page, options)`. Options are `{ file?, world? }` as in the registry.

- `startRun`: `assertTestWorld`; read in the page `game.time.serverTime` (the client's estimate of the server clock, the
  clock that stamps messages) and every Setting of `game.settings.storage.get('world')` whose key does not start with
  `E2E_SETTING_KEY_PREFIX` and is not in `SETTINGS_IGNORED`, as `{ key, user, value }` from `setting._source`; write
  `{ pending: true, world, runStartedAt, lastActiveAt: runStartedAt, settings }`. Refuses (throws) when the file is
  already pending: the caller must restore first.
- `compareSettings`: reads the live list the same way, leaves out the keys in `skip` (a `Set` of keys), and returns
  `SettingDifference[]`: `{ key, user, kind: 'changed' | 'removed' | 'added', value, modifiedTime, modifiedBy }`.
  `value` is the snapshot value (null for `added`); `modifiedTime` is the live `_stats.modifiedTime` and
  `modifiedBy` the name of the user `_stats.lastModifiedBy` names (its id when the user is gone); both are null for
  `removed`. Values are compared as strings. It changes nothing.
- `restoreSettings`: in the page, for each difference: `changed` updates the Setting found by `getSetting(key, user)` to
  the snapshot value; `removed` creates `Setting` with `{ key, user, value }`; `added` deletes the Setting document (a
  registered setting then reads its default). The snapshot string is passed as is (see Constraints, `JSONField`).
  Returns one line per difference: `Setting <key> restored (<kind>)`, with ` for user <id>` for a user-scope one and
  `, last modified <ISO time> by <user>` when the difference has a `modifiedTime`, so a later surprise can be sorted
  from the failure text alone.
- `touchRun`: if pending, sets `lastActiveAt` to `game.time.serverTime` and writes the file; else does nothing.
- `endRun`: if not pending, returns `[]`. Else compare (no skip), restore, write
  `{ pending: false, world, runStartedAt: null, lastActiveAt: null, settings: [] }`, return the lines.

### Settings in every settle (hole 4)

`settleRegistry(page, options)` gains `runFile` in its options (default `DEFAULT_RUN_FILE`) and reads the run file with
`readValidRunRecord`. Its result gains a third list: `{ swept, census, settings }`, and `assertSettled` fails on a
non-empty `settings` as it does on `swept` (`the settle restored <n> settings the spec changed: <lines>`).

When the run file is pending, after the document, chat and hotbar parts, the settle runs `compareSettings` against the
run snapshot and `restoreSettings` on the differences, and puts the lines in `settings`. It skips the keys whose own
record is still pending, because their owners put them back later:

- the gate keys (`RECORDED_SETTINGS` in `tests/e2e/gates.js`) while `test/state/gate-settings.json` is pending;
- `core.moduleConfiguration` while the fixture record (`test/state/plugin-fixture.json`) is pending;
- `core.compendiumConfiguration` while the running list still holds a `Compendium` entry.

`gates.js` and `pluginFixture.js` each export a small reader of their record's `pending` flag and keys for this; their
records and restores are unchanged. Specs already restore their gates before settling (`agentTools.spec.js`:
`restoreGateSettings` then `settleRegistry`), so the skip only matters in a per-test settle while a gate record is open.

Last, the settle calls `touchRun`, so `lastActiveAt` is the time of the last settle. The end-of-run compare in
`finishRun` stays as the backstop for anything a settle skipped or a spec with no settle changed.

### Chat in the run window (hole 2)

When the run file is pending:

- the sweep, after `sweepUnrecorded`, deletes in the page every `game.messages` entry with `timestamp >= runStartedAt`
  through `ChatMessage.deleteDocuments(ids)` and adds `ChatMessage <id> (since run start)` per message to `swept`;
- the census adds the same line for every such message still present.

Recorded messages are torn down before this and prefixed ones are swept by flavor first, so the window only finds
messages nothing else accounted for. The flavor rule stays: a recorded message must still carry the e2e flavor. When the
run file is not pending, the chat part does nothing. A message created with an explicit older `timestamp` escapes the
window; accepted.

This runs in every spec's `afterEach` settle, so the leak is reported against the spec that made it.

### Crashed run (holes 2 and 4)

`settleRegistry` takes `crashedRun: true` in its options for the global setup's crash settle. With it, the chat window
has an upper bound, `runStartedAt <= timestamp <= lastActiveAt`, the settings part is skipped and `touchRun` is not
called. Messages after `lastActiveAt` are left alone and listed in a warning with their time and author; prefixed e2e
messages are still swept by flavor.

`restorePendingRun` then restores the crashed run's settings with the same bound: `compareSettings` (no skip), then
`restoreSettings` on the `removed` differences and on the `changed` and `added` ones whose `modifiedTime <=
lastActiveAt`. A later-modified setting is left as it is and listed in the warning with its `modifiedTime` and
`modifiedBy`. Then it writes the cleared record. The crash window is at most one spec, because every settle moves
`lastActiveAt` forward.

### Hotbar (hole 3)

The settle, after the document sweep and the chat sweep, scans the E2E users: every User whose name starts with
`E2E_PREFIX`, plus `game.user` (the signed-in GM, `E2E GM 1` by default). For each `[slot, macroId]` of `user.hotbar`
with `!game.macros.has(macroId)`:

- census line `Hotbar <user name> slot <n>`;
- the sweep calls `user.assignHotbarMacro(null, Number(slot))` and adds the same line to `swept`.

It runs after documents are deleted, because deleting a Macro leaves its slot. A slot whose macro exists, and every user
outside the set, is left alone.

### Combats (hole 5)

Recording a Combat is not needed: deleting a recorded Scene already deletes its combats on the server and in every
client (read in Foundry's server code, see Constraints). Step 1 confirms it live. Then remove
`deleteRecordedSceneCombats` and its call from `buildScenes.spec.js`, and its imports if unused. No registry change.
The live check in `registry.spec.js` pins the behaviour the suite now relies on. If step 1 shows otherwise, stop and
redesign this part with the controller.

The census keeps counting every combat (TITAN fails on any).

### Run order

`registry.js` replaces `settleInOwnBrowser` with `inOwnBrowser(fn)` (log in as the GM in a fresh headless browser, run
`fn(page)`, close) and adds:

- `restorePendingRun()`: if the run file is pending (a crashed run): the bounded settings restore above, and log the
  restored and left-alone counts and lines through `e2eLog` as a warning, as `restorePendingRegistry` does for swept
  documents.
- `beginRun()`: `startRun`.
- `finishRun()`: `endRun`; throws `e2e settings: <n> settings changed by the run were restored: <lines>.` when it
  restored any (bounded by `listed`).

`restorePendingRegistry` settles with `crashedRun: true`.

`global-setup.js`: build, check, install fixture, `restorePendingFixtureRecord`, `restorePendingGateRecord`,
`restorePendingRegistry` (the run file still pending, so its bounded chat window applies), `restorePendingRun`,
`beginRun`. Documents go before settings, in the same order as teardown, so the crashed run's e2e packs are gone before
`core.compendiumConfiguration` is compared. The snapshot is taken last, after every restore, so it holds the clean
world.

`global-teardown.js`: `restorePendingFixtureRecord`, `restorePendingGateRecord`, then `finalizeRegistry` in a `try` and
`finishRun` in its `finally`; when both throw, one error carries both messages. The settings compare runs after the gate
and fixture restores and after the registry removed `wiretap-e2e.` Settings and e2e pack keys of
`core.compendiumConfiguration`, so it sees only what those did not put back.

## Tests

Unit, `tests/unit/e2eRegistry.test.js` (its mock world gains `fromUuid` for embedded and pack uuids, `game.messages`,
`game.users`, `game.macros`, `game.time.serverTime` and a mock `game.settings.storage` whose Settings carry `_stats`;
scratch files under its existing `test/tmp/e2e-registry-unit` root):

- `entryKind` / `entryProblem`: accepts `Scene.<id>.Token.<id>`, `Actor.<id>.Item.<id>.ActiveEffect.<id>`,
  `Compendium.world.pk.Item.<id>`; refuses a leaf that disagrees with `documentName` or `id`, an embedded root of
  `Folder`, `Compendium` or an unlisted type, `Compendium.system.x.Item.<id>`, a bad pack name, an over-long uuid.
- teardown: deletes a recorded embedded document and leaves its unrecorded parent; refuses an unprefixed embedded
  document and one whose root is in a pack, deleting nothing; deletes a document in a locked world pack and leaves the
  pack locked; refuses one in a module pack; skips an entry whose recorded parent went first; embedded entries are
  deleted before world entries.
- chat: with a pending run file, a message after the stamp with no flavor is in the census, swept and reported; one
  before the stamp is untouched; with no pending run file nothing is swept. With `crashedRun`, a message between the two
  stamps is swept and one after `lastActiveAt` is left and warned about.
- hotbar: a prefixed user's and the signed-in user's slot with a missing macro is counted and cleared through
  `assignHotbarMacro(null, slot)`; a slot with an existing macro and a user outside the set are untouched.
- run file: `runRecordProblem` refusals (non-number stamp while pending, `lastActiveAt` before `runStartedAt`, bad user
  id, too many snapshots, other world); `startRun` refuses a pending file; `compareSettings` finds changed, removed and
  added, keyed by key and user, carries `modifiedTime` and `modifiedBy`, and leaves out `wiretap-e2e.` keys,
  `SETTINGS_IGNORED` and the `skip` keys; `restoreSettings` makes the three calls and returns the lines with the
  modifier; `touchRun` moves `lastActiveAt`; `endRun` writes the cleared record and returns `[]` when nothing differs.
- settle settings: a changed setting is restored and listed in `settings` and `assertSettled` throws; a gate key is
  skipped while the gate record is pending and compared once it is not; `core.compendiumConfiguration` is skipped while
  a `Compendium` entry is pending; `crashedRun` skips the settings part and does not touch `lastActiveAt`.
- crashed run: `restorePendingRun` restores a `changed` setting modified at `lastActiveAt` and a `removed` one, leaves
  a setting modified after `lastActiveAt` and lists it in the warning.
- order: global teardown runs `finishRun` when `finalizeRegistry` throws; global setup runs `restorePendingRegistry`
  before `restorePendingRun`.

Live, `tests/e2e/registry.spec.js` (one test per situation, in-page waits at most 1000 ms; each test removes in a
`finally` what it made outside the record; no test restores against the run's real snapshot):

- embedded: create a prefixed Actor, not recorded (the sweep finds it after a crash), embed a prefixed Item, record the
  Item's uuid, `teardownRecorded`, expect the Item gone and the Actor present.
- pack document: create a prefixed world pack, not recorded (the sweep finds it by title after a crash), add a prefixed
  Item, record the Item's pack uuid, lock the pack, `teardownRecorded`, expect the Item gone, the pack present and
  locked.
- chat: create a message with no flavor, expect its line in the census, then in the `swept` of a `settleRegistry` call.
- hotbar: create a prefixed Macro (recorded), assign it to a slot of the signed-in user, delete the Macro, expect the
  census line, settle, expect the slot empty and the line in `swept`.
- settings: `startRun(page, { file: <scratch run file> })` takes the test's own snapshot, change
  `wiretap.terminalScrollback` (world scope, not in `RECORDED_SETTINGS`), `compareSettings` against the scratch
  snapshot, expect exactly one `changed` difference for that key, `restoreSettings` it, expect the old value; then
  `endRun` on the scratch file. The run's real run file is not read or written.
- combat: create a prefixed Scene (recorded) and a Combat linked to it, `teardownRecorded`, expect no combat linked to
  that scene id.

The tests that expect a reported sweep line call the parts directly and do not let `afterEach`'s `assertSettled` see
them, as the existing sweep test does.

## Documentation

- `docs/PLAN.md` 4.8: replace the running-list line with Wiretap's entry (uuid locates embedded and pack documents), add
  the run file, the chat window, the hotbar scan, the per-settle settings compare and the bounded crash recovery to the
  safety net, in place.
- `docs/TODO.md`: delete the e2e registry item. `docs/PROGRESS.md`: the work entry, naming hole 5 as an addition beyond
  the TODO item.
- Skills (plugin folder, not in the Wiretap commit): `wiretap:wiretap-build-test` (rules, and
  `references/e2e-pack-registry.md` renamed and widened to `references/e2e-registry.md` covering entry kinds, run file,
  chat, hotbar, settings, crash recovery), `wiretap:wiretap-scripts` (owns `tests/e2e/registry*.js`; add
  `runRecord.js`), and `wiretap:wiretap-build` for the `buildScenes.spec.js` change.

## Left to the builder

Step 1, before any other code: measure and record (no verdicts) in the live test world, with throwaway e2e-prefixed
documents cleaned up in a `finally`:

1. The uuid of a document in a world pack (expected `Compendium.world.<pack>.<Type>.<id>`).
2. Whether deleting a Scene removes its linked Combat from `game.combats` in the client, and how fast.
3. The number of Setting documents in `test-titan` (to check `SETTINGS_MAX`).
4. That `game.time.serverTime`, a new message's `timestamp` and a Setting's `_stats.modifiedTime` after an update agree
   within a few ms.

Step 2, the measurement runs for the settings net: land `startRun`, `compareSettings` and `touchRun` with the settle
and `finishRun` only logging the differences, with their `modifiedTime` and `modifiedBy` (no restore, no failure).
Run the full e2e suite at least twice, one of them right after a cold Foundry start, because self-writing keys can be
intermittent (`core.time` on world time advancing, user-scope keys on a user's first login, a system migration key at
world launch). The first spec whose settle logs a key is the spec that changed it. Sort every reported key: a key
Foundry, the system or a module writes on its own goes in `SETTINGS_IGNORED` with a one-line reason; a key a spec
changed and did not put back is a spec bug, fixed in that spec (or logged to `docs/OPEN_BUGS.md`). Then add restore and
the failure in the next commit. If the per-spec compare shows noise that cannot be named key by key, keep the
end-of-run compare only and bring it to the controller; if the end-of-run compare is noisy too, bring approach 3 back.

Also: the exact wording of lines and errors, helper names inside the page functions, whether `entryKind` returns a
string or a parsed object, and the mock shapes in the unit harness.
