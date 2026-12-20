# Wiretap e2e registry gaps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the four holes of the e2e running list (embedded and pack-document entries, chat messages without the
e2e flavor, E2E hotbar slots that point at a deleted Macro, world and user settings outside the gate list) and stop
`buildScenes.spec.js` deleting combats by hand, so every e2e leak is removed and reported against the spec that made it.

**Architecture:** A record entry keeps `{ documentName, id, uuid, createdBy }`; the uuid alone tells a world, embedded
or pack-document entry apart (`entryKind`), and the page-side inspection and deletion check each kind. A second state
file,
`test/state/run.json` (new module `tests/e2e/runRecord.js`), holds the run-start stamp, the last-settle stamp and a
snapshot of every Setting of the world collection. Each settle sweeps chat messages stamped since the run start, clears
E2E hotbar slots whose Macro is gone, compares the settings with the snapshot (skipping keys whose owner record is still
pending), restores and reports each difference, then moves the last-settle stamp. Global setup recovers a crashed run
only up to its last settle, then takes the new snapshot; global teardown compares once more as a backstop.

**Tech Stack:** Playwright (`@playwright/test`, one worker, headless) against the live Foundry VTT v14 `test-titan`
world, vitest 4 with the in-place page stand-in of `tests/unit/e2eRegistry.test.js`, Node `fs` for the state files.

**Spec:** `docs/specs/2026-12-20-wiretap-e2e-registry-design.md` (the design this plan implements exactly). The owner's
own words for this run: `C:/Users/emper/.claude/work/dispatcher-mode/user-words.md` (reviewers receive both).

**Test order (project testing rule).** New behaviour is run once end to end before its tests are written; the owner is
away, so each such run saves its output under `debug/dumps/` (gitignored) for the controller to show at return. A
behaviour task therefore: builds the change, runs it once live through a scratch spec
`tests/e2e/scratchRegistry.spec.js` (never added to git, recycled at the end of the step), writes the tests, proves the
new tests fail without the change by stashing the changed helper files (`git stash push -m e2e-registry-proof --
<files>`, run, `git stash pop`), then commits. The settings net lands in the two steps the design requires: Task 4 only
logs differences, Task 6 runs the full suite twice to sort them, Task 7 turns on restore and failure. Task 1 takes the
design's first-step readings, with no verdict, before any code changes.

## Controller rulings (2026-12-20)

- The restore skips the settings of a user who no longer exists, with one log line naming the user id; no user is
  recreated. Task 7 adds a unit test for it.
- restoreCrashedRun and the exported listed are accepted. The SETTINGS_IGNORED test is written only for a non-empty list.

## Global Constraints

Every task's requirements include these.

- Repository `C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap`, on the branch the controller names (do not
  switch branches). Use absolute paths in commands.
- Load the named skills before reading the files a task touches (project rule: they describe the current code and
  nothing loads them by path).
- 120-column wrap. Multi-line `{}` for every conditional scope. Objects with more than one property and arrays with
  more than one entry are multi-line.
- Every variable is typed (JSDoc `@type`) with a one-line comment; locals inside test bodies are exempt, test helpers
  and page functions are not. Every function has a JSDoc block with purpose, typed params and typed return.
- Comments state what the code does or why, in the present tense; no history, no task, plan or spec references.
- No backwards compatibility: rename or reshape freely; no shims, aliases or fallbacks to old record shapes.
- No permanent file deletion anywhere, in code or commands: a file is removed only through the recycle bin (`trash` with
  forward-slash paths, then check the path is gone). `tests/unit/noPermanentDelete.test.js` scans `tests/`. Foundry
  documents are removed through Foundry calls (`document.delete()`, `ChatMessage.deleteDocuments`,
  `pack.deleteCompendium()`). The state files under `test/state/` are overwritten, never deleted.
- In a subagent, Bash commands with `grep`, `egrep`, `fgrep`, `sed` or a heredoc are blocked: use the Grep tool,
  Read with offset and limit, PowerShell `Select-String`, and Write then run a file.
- Lint: `npx eslint shared src tests` (never `eslint .`: `test/tmp` is huge; `server/` is not touched here).
  Unit: `npx vitest run tests/unit/e2eRegistry.test.js tests/unit/noPermanentDelete.test.js
  tests/unit/noWallClockBounds.test.js`. Live: only the spec files each task names, plus the full suite where Tasks 6
  and 7 say so.
- No test asserts on a wall-clock duration. Every wait inside an already-loaded page is at most 1000 ms
  (`expect.poll(..., { timeout: 1000 })`, `waitForFunction`, `toPass`); boot, login, reload, the build and scene canvas
  draws are exempt. Headless only; never the Playwright MCP `browser_*` tools.
- The live Foundry server on port 30000 and the sidecar ports 31416-31419 are one-at-a-time: free only when
  `Get-NetTCPConnection -LocalPort 30000,31416,31417,31418,31419 -State Listen` (PowerShell) returns nothing and no
  other e2e run (this project's or TITAN's) is active. `dist/` and the `test-titan` world's module configuration are
  shared the same way. Every `npx playwright test` command below needs them free.
- Unit tests never read or write the real files under `test/state/`: every unit call that reads a running list, a run
  file or an owner record passes a scratch path under `test/tmp/e2e-registry-unit` or mocks the reader.
- No test code in shipping builds and no dynamic imports (nothing here touches `src/`, `server/` or `shared/`).
- Test data is synthetic: e2e documents carry `E2E_PREFIX` (`'Wiretap E2E '`), unit mocks use `MOCK` names.
- Commit each task once its checks pass, messages `test: ...` or `docs: ...`, each ending with the two lines
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and
  `Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum`. Add files by name (the scratch spec must
  never be committed). Do not push.
- Design values: uuid at most 300 characters; name part `^[A-Z][A-Za-z]{1,40}$`; id part 16 alphanumeric characters;
  `SETTINGS_MAX` 5000; the record entry has no `parent`, `packId` or `sceneId`; no hotbar recorder; no client-scope
  setting restore; no change to the gate restore of `tests/e2e/gates.js` or the fixture record of
  `tests/e2e/pluginFixture.js` beyond their new readers; no sweep of unrecorded embedded documents.

## Review Focus

The five inputs the design implies but its own test list does not pin, most likely to bite first. Each has a test in
the task named.

- A unit test that calls `settleRegistry` or `censusPrefixed` without `runFile` reads the real
  `test/state/run.json`, which is pending during a live run: every unit call passes a scratch `runFile` (Task 4, "a
  settle given a run file that does not exist writes none"; Task 5 adds `runFile` to every census call).
- A locked world pack whose leaf delete throws must be locked again (Task 2, "re-locks a world pack when the
  delete inside it throws").
- A corrupt or foreign run file is never replaced: `startRun`, `touchRun` and `endRun` throw and leave its bytes as
  they were (Task 3, "every run-file writer refuses a corrupt file and leaves it as it was").
- The chat window's edges: a message stamped exactly at `runStartedAt` is swept; in a crashed-run settle one stamped
  exactly at `lastActiveAt` is swept and one a millisecond later is left (Tasks 5 tests below).
- The same key held by two users: only the copy that changed is reported and restored, with ` for user <id>` (Task 3,
  "compareSettings finds changed, removed and added settings keyed by key and user"; Task 7, the restore test).

## File Structure

- Modify `tests/e2e/registryCore.js`: `entryKind`, the entry grammar, the per-kind teardown, the chat window, the hotbar
  scan, the settings part of the settle, `settingsSkip`, `listed` exported.
- Create `tests/e2e/runRecord.js`: the run file, its validation, the stamps, the settings snapshot, compare, restore,
  crash recovery.
- Modify `tests/e2e/registry.js` (`inOwnBrowser`, `restorePendingRun`, `beginRun`, `finishRun`),
  `tests/e2e/global-setup.js`, `tests/e2e/global-teardown.js` (call order), `tests/e2e/gates.js`
  (`pendingGateSettingKeys`), `tests/e2e/pluginFixture.js` (`pendingFixtureSettingKeys`),
  `tests/e2e/buildScenes.spec.js` (`deleteRecordedSceneCombats` removed).
- Tests: `tests/unit/e2eRegistry.test.js`, `tests/e2e/registry.spec.js`.
- Docs: `docs/PLAN.md` 4.8, `docs/TODO.md`, `docs/PROGRESS.md`, `docs/OPEN_BUGS.md` / `docs/CLOSED_BUGS.md` as needed,
  `README.md` if it describes the cleanup; skills under
  `C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/` (outside the repository).
- Scratch (never committed): `tests/e2e/scratchRegistry.spec.js`, recycled at the end of each step that writes it;
  dumps under `debug/dumps/` (gitignored), kept for the owner.

---

### Task 1: First-step readings in the live world

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test`,
`wiretap:wiretap-scripts`, `foundry-vtt:foundry-vtt`.

The owner asked for the remaining Wiretap backlog to be closed and the module made release ready; the e2e registry gaps
are one backlog item (design `docs/specs/2026-12-20-wiretap-e2e-registry-design.md`). The design names four facts to
read in the live `test-titan` world before any code is written, recorded as readings with no verdict: the controller
compares them with the design. This task changes no tracked file and makes no commit.

**Files:**
- Scratch: `tests/e2e/scratchRegistry.spec.js` (recycled at the end), `debug/dumps/e2e-registry-readings-<UTC>.json`

- [ ] **Step 1: Check the run file is ignored and the live resources are free**

Run: `git -C C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap check-ignore -v test/state/run.json`
Expected: `.gitignore:28:test/state/	test/state/run.json` (the snapshot can hold module
secrets; it must never be committed). Run the PowerShell port check of Global Constraints. Expected: no output.

- [ ] **Step 2: Write the scratch spec**

One `test` that logs in with `login(page)` from `tests/e2e/fixtures.js` and takes these readings in the page, each
throwaway document named with `E2E_PREFIX` from `tests/e2e/registry.js`, and in a `finally` calls
`sweepUnrecorded(page)` (which deletes the prefixed documents and packs and their `compendiumConfiguration` keys) and
sets `wiretap.terminalScrollback` back to the value read first:

1. `packDocumentUuid`: create a world pack (`foundry.documents.collections.CompendiumCollection.createCompendium` with a
   prefixed `label`, `type: 'Item'`), create a prefixed Item in it (`Item.create(data, { pack: pack.collection })`),
   read `item.uuid`.
2. `combatGoneMs`: create a prefixed Scene and `Combat.create({ scene: scene.id })`; take `performance.now()`, register
   `Hooks.once('deleteCombat', ...)` that takes it again, `scene.delete()`, then wait at most 1000 ms for
   `!game.combats.has(combat.id)`; record the elapsed ms, or null when the combat is still there after 1000 ms.
3. `settingCount` and `userSettingCount`: `game.settings.storage.get('world').size` and how many of those have a
   non-null `user`.
4. `serverTimeBeforeMessage`, `messageTimestamp`, `serverTimeBeforeUpdate`, `settingModifiedTime`: read
   `game.time.serverTime`, create a ChatMessage with the e2e flavor (`flavor: E2E_PREFIX + 'reading'`) and read its
   `timestamp`; read `game.time.serverTime`, set `wiretap.terminalScrollback` to its value plus 1, read
   `game.settings.storage.get('world').getSetting('wiretap.terminalScrollback')._stats.modifiedTime`.

Write the readings with `fs.writeFileSync` to `debug/dumps/e2e-registry-readings-<UTC time, colons replaced by
dashes>.json`.

- [ ] **Step 3: Run it**

Run: `npx playwright test tests/e2e/scratchRegistry.spec.js --reporter=list` (timeout 1,800,000 ms)
Expected: 1 passed, the global teardown passes (nothing left), the dump file exists.

- [ ] **Step 4: Recycle the scratch spec**

Run: `trash C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap/tests/e2e/scratchRegistry.spec.js`, then
`Test-Path` on it. Expected: `False`; `git status --short` shows nothing new under `tests/`.

- [ ] **Step 5: Report the readings verbatim, with no verdict**

The controller compares them with the design: reading 1 `Compendium.world.<pack>.Item.<id>`; reading 2 the combat gone
within 1000 ms; reading 3 well under 5000; reading 4 the three times within a few ms. A different reading 1 or 2 stops
the plan before Task 2 (the design's entry grammar and its combat section rest on them).

---

### Task 2: Embedded and pack-document entries, and combats left to Foundry

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test`,
`wiretap:wiretap-scripts`, `wiretap:wiretap-build`, `foundry-vtt:foundry-vtt`.

The owner asked for the remaining backlog to be closed and the module release ready (design
`docs/specs/2026-12-20-wiretap-e2e-registry-design.md`, sections "Entry kinds (hole 1)" and "Combats (hole 5)"). This
task lets a flow record an embedded document, or a document inside a world pack, by its uuid, and the teardown delete it
with the same safety checks as a world document; and it removes `buildScenes.spec.js`'s hand deletion of combats,
because the Foundry server deletes a scene's combats with the scene (Task 1 read it live). Why the design is this way:
the uuid already names the parent, the pack and the scene, so a second field could only disagree with it; one source of
truth per fact.

**Files:**
- Modify: `tests/e2e/registryCore.js` (`RegistryEntry` typedef, `ALLOWED_DOCUMENT_NAMES` comment, `entryProblem`,
  `inspectRecorded`, `deleteRecorded`, `teardownRecorded`), `tests/e2e/buildScenes.spec.js`
- Test: `tests/unit/e2eRegistry.test.js`, `tests/e2e/registry.spec.js`

**Interfaces:**
- Produces, in `tests/e2e/registryCore.js`:

  ```js
  /** @returns {'world' | 'embedded' | 'packDocument' | null} */
  export function entryKind(uuid) {}
  ```

  Told apart by the parts of `uuid.split('.')`: a uuid starting `Compendium.` is `world` with 3 parts (a whole pack,
  `Compendium.world.<name>`) and `packDocument` with an odd count of 5 or more; any other uuid is `world` with 2
  parts and `embedded` with an even count of 4 or more; everything else is null.
- `RegistryEntry.documentName` and `id` are always the leaf's (the last two uuid parts; a `Compendium` entry keeps
  `world.<name>` as its id).

- [ ] **Step 1: Implement `entryKind` and the entry rules in `entryProblem`**

For every kind: the uuid is a string of at most 300 characters, every id part matches the existing `ID_PATTERN`, every
name part matches `/^[A-Z][A-Za-z]{1,40}$/`, and the last name and id equal `documentName` and `id`. Per kind:

| Kind | uuid | Rule | Refusal text |
|---|---|---|---|
| `world` | `<Name>.<id>`, `Compendium.world.<name>` | as today | as today |
| `embedded` | `<Root>.<id>(.<Name>.<id>)+` | root in `ALLOWED_DOCUMENT_NAMES`, not `Folder` or `Compendium` | `an embedded entry's root '<Root>' is not an allowed world document type` |
| `packDocument` | `Compendium.world.<pack>.<Name>.<id>(.<Name>.<id>)*` | `world.<pack>` matches `PACK_ID_PATTERN` | `a pack document entry's pack 'world.<pack>' is not a world pack id` |

Other texts: a `Compendium.<anything but world>.` uuid of 5 or more parts:
`'a pack document entry is not in a world pack'`; a leaf that disagrees:
`the uuid's last document '<Name>.<id>' is not the entry's documentName and id`; over 300 characters:
`uuid is longer than 300 characters`; `entryKind` null or a bad part:
`uuid '<first 60 characters>' is not a world, embedded or pack document uuid`. Embedded and pack-document leaves are
not limited to `ALLOWED_DOCUMENT_NAMES`; the page checks the class.

- [ ] **Step 2: Inspect and delete each kind in the page**

`teardownRecorded` passes each entry to both page functions as `{ ...entry, kind: entryKind(entry.uuid) }`. World and
`Compendium` entries keep today's checks. In `inspectRecorded` and again right before each delete in `deleteRecorded`:

- `embedded`: `fromUuid` the leaf; null is gone (skipped). The leaf's `documentName` must equal the entry's
  (`<uuid> resolves to a <X>, not a <Y>`); its root (`parent` walked up until none) must not have a `pack`
  (`<uuid> is in a compendium`); the leaf must carry the prefix by `IDENTITY_RULES`, else `name`
  (`<uuid> is not named with the e2e prefix`). The parent's prefix is not checked. Delete with `leaf.delete()`.
- `packDocument`: `game.packs.get('world.<pack>')` missing is gone (skipped); it must have
  `metadata.packageType === 'world'` (`<uuid> is not in a world pack`); the pack need not carry the prefix, the leaf
  must (same text as above); `fromUuid` null is gone. Delete: when `pack.locked`, `pack.configure({ locked: false })`
  first and `pack.configure({ locked: true })` in a `finally`; then `leaf.delete()`.

Order: embedded and pack-document entries first, in reverse record order, before `ChatMessage`; then the world entries
in today's type order.

- [ ] **Step 3: Remove `deleteRecordedSceneCombats` from `tests/e2e/buildScenes.spec.js`**

Remove the function, its call in `afterAll`, and its imports (`readValidRecord`, `DEFAULT_RECORD_FILE`, `TEST_WORLD`
from `./registryCore.js`) when nothing else in the file uses them. No registry change; the census keeps counting every
combat.

- [ ] **Step 4: Run the new behaviour once live**

Scratch spec: a prefixed Actor (not recorded) with a prefixed embedded Item recorded by its uuid; a prefixed world pack
(not recorded) with a prefixed Item recorded by its pack uuid, the pack then locked; a prefixed Scene (recorded) with a
linked Combat; then `teardownRecorded(page)`, then `sweepUnrecorded(page)` in a `finally`. Write
`{ itemGone, actorPresent, packItemGone, packPresent, packLocked, combatGone }` to
`debug/dumps/e2e-registry-entry-kinds-<UTC>.json`. Run it with
`npx playwright test tests/e2e/scratchRegistry.spec.js --reporter=list`, then recycle the scratch spec as in Task 1
Step 4.

- [ ] **Step 5: Write the unit tests in `tests/unit/e2eRegistry.test.js`**

The mock world gains embedded documents (a `parent` chain), pack documents (`pack` set, `fromUuid` resolving
`Compendium.world.<pack>.<Name>.<id>`) and packs whose `configure` is a `vi.fn` (the mock shapes are yours). Change
"throws for a record with a compendium uuid and deletes nothing" to use
`Compendium.mockmodule.pack.Actor.<id>` and expect `/not in a world pack/` (the old uuid is now a valid pack-document
entry).

```js
it('tells the three entry kinds apart by the uuid alone', () => {
   expect(entryKind(`Actor.${idOf(1)}`)).toBe('world');
   expect(entryKind('Compendium.world.pk')).toBe('world');
   expect(entryKind(`Scene.${idOf(1)}.Token.${idOf(2)}`)).toBe('embedded');
   expect(entryKind(`Compendium.world.pk.Item.${idOf(1)}`)).toBe('packDocument');
   expect(entryKind(`Actor.${idOf(1)}.Item`)).toBeNull();
});
it('accepts embedded and pack-document entries whose leaf is the entry', () => {
   // Scene.<a>.Token.<b> as Token <b>; Actor.<a>.Item.<b>.ActiveEffect.<c> as ActiveEffect <c>;
   // Compendium.world.pk.Item.<a> as Item <a>: entryProblem(...) toBeNull() for each
});
it('refuses a leaf that disagrees, a bad root, a foreign pack, a bad pack name and an over-long uuid', () => {
   expect(entryProblem({ ...embedded('Token'), documentName: 'Item' })).toMatch(/last document/);
   expect(entryProblem({ ...embedded('Token'), id: idOf(9) })).toMatch(/last document/);
   expect(entryProblem(embeddedUnder('Folder'))).toMatch(/root 'Folder'/);
   expect(entryProblem(embeddedUnder('Adventure'))).toMatch(/root 'Adventure'/);
   expect(entryProblem(packDocIn('Compendium.system.x'))).toBe('a pack document entry is not in a world pack');
   expect(entryProblem(packDocIn('Compendium.world.bad name!'))).toMatch(/is not a world pack id/);
   expect(entryProblem(longChain(15))).toMatch(/longer than 300 characters/); // Actor.<id> plus 15 .Item.<id>
   expect(entryProblem({ ...embedded('Item'), uuid: `Compendium.${idOf(1)}.Item.${idOf(2)}` })).not.toBeNull();
});
it('deletes a recorded embedded document and leaves its unrecorded parent', ...);
   // deleted toEqual([`Actor.${idOf(1)}.Item.${idOf(2)}`]); documents.has(`Actor.${idOf(1)}`) true
it('refuses an unprefixed embedded document and one whose root is in a pack, deleting nothing', ...);
   // rejects /not named with the e2e prefix/; separately rejects /in a compendium/; deleted toEqual([])
it('deletes a document in a locked world pack and leaves the pack locked', ...);
   // pack.configure calls toEqual([[{ locked: false }], [{ locked: true }]]); pack.locked true; leaf uuid in deleted
it('refuses a document in a module pack, deleting nothing', ...);
   // pack world.pk with metadata.packageType 'module': rejects /not in a world pack/; deleted toEqual([])
it('re-locks a world pack when the delete inside it throws', ...);
   // leaf.delete rejects new Error('MOCK refusal'): teardown rejects /MOCK refusal/;
   // last configure call { locked: true }
it('skips an entry whose recorded parent went first', ...);
   // recorded Actor A and its recorded embedded Item, the Item already gone: no throw, deleted toEqual([`Actor.<A>`])
it('deletes embedded and pack-document entries before world entries, the later-recorded first', ...);
   // record Actor W (world), then embedded E1, then pack document P1: deleted toEqual([P1, E1, W])
```

- [ ] **Step 6: Write the live tests in `tests/e2e/registry.spec.js`**

One test per situation; each makes its unrecorded parents and packs itself and calls `sweepUnrecorded(page)` in a
`finally` (the existing sweep test's way), so `afterEach`'s `assertSettled` sees nothing.

```js
test('tears down a recorded embedded document and leaves its parent', ...);
   // prefixed Actor (not recorded), prefixed embedded Item recorded by item.uuid, teardownRecorded:
   // fromUuid(itemUuid) null; fromUuid(actorUuid) not null
test('tears down a recorded document in a locked world pack and leaves the pack locked', ...);
   // prefixed world pack (not recorded), prefixed Item recorded by its pack uuid, pack.configure({ locked: true }),
   // teardownRecorded: await pack.getDocument(id) null; game.packs.has(pack.collection) true; pack.locked true
test('deleting a recorded scene deletes its combat', ...);
   // prefixed Scene (recorded), Combat.create({ scene }), teardownRecorded:
   // expect.poll(() => game.combats.some((c) => c.scene?.id === sceneId), { timeout: 1000 }) toBe(false)
```

- [ ] **Step 7: Run the tests**

Run the unit command of Global Constraints, `npx eslint shared src tests`, then
`npx playwright test tests/e2e/registry.spec.js tests/e2e/buildScenes.spec.js --reporter=list`.
Expected: all pass; `buildScenes.spec.js`'s census finds no combat.

- [ ] **Step 8: Prove the new tests fail without the change**

`git stash push -m e2e-registry-proof -- tests/e2e/registryCore.js`, run `npx vitest run tests/unit/e2eRegistry.test.js`
and `npx playwright test tests/e2e/registry.spec.js`, then `git stash pop`.
Expected: the unit file fails to load on the missing `entryKind` export; the embedded and pack-document live tests fail
at `recordDocument`. The combat test passes both ways: it pins the Foundry behaviour the suite now relies on, not this
change (the design's purpose for it).

- [ ] **Step 9: Commit**

```bash
git add tests/e2e/registryCore.js tests/e2e/buildScenes.spec.js tests/unit/e2eRegistry.test.js tests/e2e/registry.spec.js
git commit -m "test: record embedded and pack documents by uuid and leave combats to their scene" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 3: The run file and the settings snapshot

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test`,
`wiretap:wiretap-scripts`, `foundry-vtt:foundry-vtt`.

The owner asked for the remaining backlog to be closed and the module release ready (design
`docs/specs/2026-12-20-wiretap-e2e-registry-design.md`, section "Run file (holes 2 and 4)"). This task creates
`tests/e2e/runRecord.js`: the run file `test/state/run.json`, its validation, the run-start and last-settle stamps, the
snapshot of every Setting of the world collection (world and user scope), and the compare. Nothing calls it yet (Task 4
wires it in) and nothing restores yet (Task 7). The stamps and snapshot live in their own file because
`recordDocument` and `teardownRecorded` rewrite `registry.json` many times per spec.

**Files:**
- Create: `tests/e2e/runRecord.js`
- Test: `tests/unit/e2eRegistry.test.js`

**Interfaces:**
- Consumes: `assertTestWorld`, `E2E_SETTING_KEY_PREFIX`, `TEST_WORLD` from `./registryCore.js`. Task 4 makes
  `registryCore.js` import this module, a module cycle: neither module may use the other's bindings at module evaluation
  time (only inside functions and default parameter values).
- Produces, in `tests/e2e/runRecord.js` (typedefs `RunRecord` and `SettingSnapshot` exactly as in the design's "Run
  file" code block, plus):

  ```js
  /**
   * @typedef {object} SettingDifference
   * @property {string} key - The setting key, `<namespace>.<name>`.
   * @property {string | null} user - The user id of a user-scope setting; null for a world one.
   * @property {'changed' | 'removed' | 'added'} kind - How the live setting differs from the snapshot.
   * @property {string | null} value - The snapshot value; null for `added`.
   * @property {number | null} modifiedTime - The live `_stats.modifiedTime`; null for `removed`.
   * @property {string | null} modifiedBy - The name of the user `_stats.lastModifiedBy` names, its id when that user
   * is gone; null for `removed`.
   */
  /** @typedef {{ file?: string, world?: string }} RunOptions */
  export const DEFAULT_RUN_FILE; // path.join(repoRoot, 'test', 'state', 'run.json')
  export const SETTINGS_MAX; // 5000
  export const SETTINGS_IGNORED; // Object.freeze([]), typed readonly { key: string, reason: string }[]
  export function runRecordProblem(record, world) {} // (unknown, string) => string | null
  export function readValidRunRecord(file, world) {} // (string, string) => RunRecord | null; null without a file
  export async function startRun(page, options) {} // (EvaluatePage, RunOptions) => Promise<RunRecord>
  export async function compareSettings(page, snapshot, skip) {} // (EvaluatePage, SettingSnapshot[], Set<string>)
     // => Promise<SettingDifference[]>
  export function differenceLine(difference, verb) {} // (SettingDifference, string) => string
  export async function touchRun(page, options) {} // (EvaluatePage, RunOptions) => Promise<void>
  export async function endRun(page, options) {} // (EvaluatePage, RunOptions) => Promise<string[]>
  ```

- [ ] **Step 1: Implement the module**

- `runRecordProblem`: an object; `pending` a boolean; `world` equal
  (`the run record belongs to world '<w>', not '<world>'`); when pending, `runStartedAt` and `lastActiveAt` finite
  numbers (`runStartedAt is not a number`, `lastActiveAt is not a number`) with `runStartedAt <= lastActiveAt`
  (`lastActiveAt is before runStartedAt`); `settings` an array of at most `SETTINGS_MAX`
  (`settings is not a list of at most 5000`), each `key` a string with a dot, `user` a 16-character id or null
  (`a setting snapshot has a bad user id`), `value` a string or null.
- `readValidRunRecord`: null when no file; throws `e2e run record refuses a file that is not valid JSON: <file>` or
  `e2e run record refuses its file (<file>): <problem>.`; never writes.
- Reading the live list (shared by `startRun` and `compareSettings`, in the page): every Setting of
  `game.settings.storage.get('world')` whose key does not start with `E2E_SETTING_KEY_PREFIX` and is not a
  `SETTINGS_IGNORED` key, as `{ key, user, value }` from `setting._source`, plus `_stats.modifiedTime` and the name
  of `game.users.get(_stats.lastModifiedBy)` (the id when the user is gone). Pass arrays, not a `Set`, to the page.
- `startRun`: `assertTestWorld(page, world)`; `readValidRunRecord` pending throws
  `e2e run record refuses to start a run while <file> is pending: restore it first.`; read `game.time.serverTime` and
  the live list; write `{ pending: true, world, runStartedAt, lastActiveAt: runStartedAt, settings }` and return it.
- `compareSettings`: match by key and user; `changed` when the live value string differs from the snapshot's,
  `removed` when only the snapshot has it, `added` when only the live list has it; leave out the `skip` keys; sort by
  key, then user (null first). Changes nothing.
- `differenceLine`: `Setting <key> <verb> (<kind>)`, then ` for user <id>` when `user` is set, then
  `, last modified <new Date(modifiedTime).toISOString()> by <modifiedBy>` when `modifiedTime` is set.
- `touchRun`: when pending, set `lastActiveAt` to `game.time.serverTime` and write; otherwise write nothing.
- `endRun`: not pending (or no file) returns `[]` and writes nothing; otherwise `compareSettings` with an empty skip,
  write `{ pending: false, world, runStartedAt: null, lastActiveAt: null, settings: [] }`, return
  `differenceLine(d, 'differs')` for each difference. (Task 7 adds the restore.)
- Writes use `fs.mkdirSync(dir, { recursive: true })` and `fs.writeFileSync(file, JSON.stringify(record, null, 3))`,
  like `registryCore.js`; every writer validates the existing file first and throws on a corrupt one.

- [ ] **Step 2: Run it once live**

Scratch spec: `startRun(page, { file })` on `test/tmp/e2e-run-live-<timestamp>.json`, set
`wiretap.terminalScrollback` to its value plus 1, `compareSettings(page, record.settings, new Set())`,
`touchRun(page, { file })`, set the value back, `endRun(page, { file })`. Write
`{ snapshotCount, differences, lastActiveAtMoved, endLines }` to `debug/dumps/e2e-registry-run-file-<UTC>.json`. Run
and recycle as in Task 2 Step 4. The real `test/state/run.json` is not read or written.

- [ ] **Step 3: Write the unit tests**

The mock world gains `game.time.serverTime`, `game.users` with `get(id)`, and `game.settings.storage` (a `Map` whose
`'world'` entry iterates mock Settings `{ key, user, _source: { key, user, value }, _stats: { modifiedTime,
lastModifiedBy } }` and has `getSetting(key, user)`); run files go under the existing scratch root.

```js
it('runRecordProblem refuses a bad pending record and accepts a good one', () => {
   expect(runRecordProblem({ ...pendingRun(), runStartedAt: 'x' }, TEST_WORLD)).toMatch(/runStartedAt is not a number/);
   expect(runRecordProblem({ ...pendingRun(), runStartedAt: 20, lastActiveAt: 10 }, TEST_WORLD))
      .toMatch(/lastActiveAt is before runStartedAt/);
   expect(runRecordProblem(pendingRun([{ key: 'core.a', user: 'bad', value: '1' }]), TEST_WORLD))
      .toMatch(/bad user id/);
   expect(runRecordProblem(pendingRun(Array.from({ length: 5001 }, (_, n) => snap(n))), TEST_WORLD)).toMatch(/5000/);
   expect(runRecordProblem(pendingRun(), 'live-campaign')).toMatch(/belongs to world/);
   expect(runRecordProblem(pendingRun(), TEST_WORLD)).toBeNull();
});
it('every run-file writer refuses a corrupt file and leaves it as it was', async () => {
   // file holds '{ not json': readValidRunRecord, startRun, touchRun, endRun each reject /not valid JSON/;
   // fs.readFileSync(file, 'utf8') still '{ not json'; readValidRunRecord of a missing file is null
});
it('startRun snapshots every world-collection setting but the e2e ones, stamped with the server time', ...);
   // serverTime 1000; settings core.a (world), core.b for user U, wiretap-e2e.x: record toEqual({ pending: true,
   // world: TEST_WORLD, runStartedAt: 1000, lastActiveAt: 1000, settings: [core.a, core.b for U] })
it('startRun refuses a pending run file and leaves it as it was', ...); // rejects /is pending: restore it first/
it('compareSettings finds changed, removed and added settings keyed by key and user', ...);
   // snapshot core.a '1', core.b for U1 '"x"', core.b for U2 '"y"', core.gone '2'; live core.a '3', core.b U1 '"x"',
   // core.b U2 '"z"', core.new '4': toEqual([
   //    { key: 'core.a', user: null, kind: 'changed', value: '1', modifiedTime: 5000, modifiedBy: 'E2E GM 1' },
   //    { key: 'core.b', user: U2, kind: 'changed', value: '"y"', modifiedTime: 5000, modifiedBy: 'E2E GM 1' },
   //    { key: 'core.gone', user: null, kind: 'removed', value: '2', modifiedTime: null, modifiedBy: null },
   //    { key: 'core.new', user: null, kind: 'added', value: null, modifiedTime: 5000, modifiedBy: 'E2E GM 1' },
   // ])
it('compareSettings leaves out e2e keys and the skip keys and changes nothing', ...);
   // changed wiretap-e2e.a and core.skipped with skip new Set(['core.skipped']): toEqual([]); no update or delete call
it('compareSettings gives the modifier id when that user is gone', ...); // modifiedBy 'MOCKGONEUSER0001'
it('differenceLine writes the user and the modifier when known', () => {
   expect(differenceLine({ key: 'core.b', user: U2, kind: 'changed', value: '1', modifiedTime: 0, modifiedBy: 'A' },
      'differs')).toBe(`Setting core.b differs (changed) for user ${U2}, last modified 1970-01-01T00:00:00.000Z by A`);
   expect(differenceLine({ key: 'core.g', user: null, kind: 'removed', value: '1', modifiedTime: null,
      modifiedBy: null }, 'differs')).toBe('Setting core.g differs (removed)');
});
it('touchRun moves lastActiveAt to the server time and writes nothing when not pending', ...);
it('endRun writes the cleared record and returns nothing when nothing differs', ...);
   // returns []; file toEqual({ pending: false, world: TEST_WORLD, runStartedAt: null, lastActiveAt: null,
   // settings: [] })
```

- [ ] **Step 4: Run the tests**

Run the unit command of Global Constraints and `npx eslint shared src tests`. Expected: all pass, lint exit 0.

- [ ] **Step 5: Prove the new tests fail without the change**

`git stash push -u -m e2e-registry-proof -- tests/e2e/runRecord.js` (`-u`: the file is not tracked yet), run
`npx vitest run tests/unit/e2eRegistry.test.js`, `git stash pop`. Expected: the file fails to load on the missing `./runRecord.js` import.

- [ ] **Step 6: Commit**

```bash
git add tests/e2e/runRecord.js tests/unit/e2eRegistry.test.js
git commit -m "test: keep the e2e run stamps and settings snapshot in a run file" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 4: The run file in every settle and in the run order, logging only

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test`,
`wiretap:wiretap-scripts`, `wiretap:wiretap-plugin-api`.

The owner asked for the remaining backlog to be closed and the module release ready (design
`docs/specs/2026-12-20-wiretap-e2e-registry-design.md`, sections "Settings in every settle (hole 4)", "Crashed run" and
"Run order", and "Left to the builder" step 2). The previous task created `tests/e2e/runRecord.js` (`startRun`,
`compareSettings`, `differenceLine`, `touchRun`, `endRun`, `DEFAULT_RUN_FILE`). This task starts a run in global
setup, compares settings in every settle and at the end, and moves the last-settle stamp, but only logs the differences
(no restore, no failure): the design runs the full suite on this first to name the settings Foundry and modules write on
their own, so the failure that comes later is not noise.

**Files:**
- Modify: `tests/e2e/registryCore.js` (`settleRegistry`, new `settingsSkip`, `listed` exported),
  `tests/e2e/gates.js`, `tests/e2e/pluginFixture.js`, `tests/e2e/registry.js`, `tests/e2e/global-setup.js`,
  `tests/e2e/global-teardown.js`
- Test: `tests/unit/e2eRegistry.test.js`

**Interfaces:**
- Consumes: Task 3's exports.
- Produces:
  - `gates.js`: `export function pendingGateSettingKeys()` → `string[]`: `wiretap.<name>` for every
    `RECORDED_SETTINGS` name while `test/state/gate-settings.json` exists with `pending: true`; else `[]`.
  - `pluginFixture.js`: `export function pendingFixtureSettingKeys()` → `string[]`: `['core.moduleConfiguration']`
    while `test/state/plugin-fixture.json` exists with `pending: true`; else `[]`.
  - `registryCore.js`: `export function settingsSkip({ file = DEFAULT_RECORD_FILE, world = TEST_WORLD } = {})` →
    `Set<string>`: the two readers' keys, plus `core.compendiumConfiguration` while `readValidRecord(file, world)` is
    pending with a `Compendium` entry. `export function listed(lines)` (unchanged body).
  - `settleRegistry(page, options)`: options `{ file?, world?, runFile? = DEFAULT_RUN_FILE, crashedRun? = false }`;
    result still `{ swept, census }` (Task 7 adds `settings`).
  - `registry.js`: `inOwnBrowser(fn)` (internal; replaces `settleInOwnBrowser`: launch headless chromium, `login`,
    `return await fn(page)`, close in `finally`); `export async function restorePendingRun()`,
    `export async function beginRun()`, `export async function finishRun()`, each `Promise<void>`.

- [ ] **Step 1: Add the readers, `settingsSkip` and the settings part of the settle**

Each reader parses its record file the way its module's own restore does and returns `[]` without a file. The settle,
after the teardown, the sweep and the census: reads the run file with `readValidRunRecord(runFile, world)`; when it is
pending and `crashedRun` is false, runs `compareSettings(page, record.settings, settingsSkip(options))` and writes each
difference with `e2eLog` (from `./log.js`) as `settings measurement: ${differenceLine(d, 'differs')}`, then calls
`touchRun(page, { file: runFile, world })`. With `crashedRun`, neither runs. A run file that is missing or not pending
does nothing.

- [ ] **Step 2: Add the run steps to `registry.js` and the call order**

- `restorePendingRegistry`: `inOwnBrowser((page) => settleRegistry(page, { crashedRun: true }))`, otherwise as today.
- `restorePendingRun`: when `readValidRunRecord(DEFAULT_RUN_FILE, TEST_WORLD)` is pending,
  `inOwnBrowser((page) => endRun(page))` and `e2eLog` each line as `settings measurement (crashed run): <line>`.
- `beginRun`: `inOwnBrowser((page) => startRun(page))`.
- `finishRun`: `inOwnBrowser((page) => endRun(page))` and `e2eLog` each line as
  `settings measurement (run end): <line>`.
- `global-setup.js`: build, check, install fixture, `restorePendingFixtureRecord`, `restorePendingGateRecord`,
  `restorePendingRegistry`, `restorePendingRun`, `beginRun` (documents before settings, so a crashed run's e2e packs are
  gone before `core.compendiumConfiguration` is compared; the snapshot last, so it holds the clean world).
- `global-teardown.js`: `restorePendingFixtureRecord`, `restorePendingGateRecord`, then `finalizeRegistry()` in a
  `try` and `finishRun()` in its `finally`; when both throw, throw one `Error` whose message is the two messages joined
  by a line break, the registry's first.
- Update both files' doc comments to the new order.

- [ ] **Step 3: Give every unit settle a scratch run file**

Every `settleRegistry(page, { file })` call in `tests/unit/e2eRegistry.test.js` passes `runFile` too (a path under the
scratch root that does not exist unless the test writes it).

- [ ] **Step 4: Run it once live**

Run: `npx playwright test tests/e2e/registry.spec.js tests/e2e/gates.spec.js --reporter=list > debug/dumps/e2e-registry-wiring-<UTC>.txt 2>&1`
then read `test/state/run.json`. Expected: the specs pass; the run file reads `pending: false` with null stamps; any
`settings measurement` lines are data for Task 6, not failures.

- [ ] **Step 5: Write the unit tests**

`vi.mock` `../e2e/gates.js` (`pendingGateSettingKeys`, `restorePendingGateRecord`), `../e2e/pluginFixture.js`
(`pendingFixtureSettingKeys`, `restorePendingFixtureRecord`), `../e2e/log.js` (`e2eLog` as a `vi.fn`),
`../e2e/registry.js` (`restorePendingRegistry`, `restorePendingRun`, `beginRun`, `finalizeRegistry`, `finishRun`),
`../e2e/pluginFixtureInstall.js` (`installFixturePlugin`) and `node:child_process` (`execSync`), each mock pushing its
name to one shared `calls` array.

```js
it('settingsSkip holds the keys whose own record is still pending', ...);
   // gate reader ['wiretap.backupFolder'], fixture reader ['core.moduleConfiguration'], running list pending with a
   // Compendium entry: toEqual(new Set(['wiretap.backupFolder', 'core.moduleConfiguration',
   // 'core.compendiumConfiguration'])); all readers empty and no running list: toEqual(new Set())
it('a settle moves lastActiveAt to the server time when the run file is pending', ...);
   // run file pending with lastActiveAt 1000, serverTime 2000: after settleRegistry lastActiveAt is 2000
it('a crashed-run settle neither compares settings nor moves lastActiveAt', ...);
   // a changed setting; settleRegistry(page, { file, runFile, crashedRun: true }): lastActiveAt still 1000;
   // e2eLog not called with /settings measurement/
it('a settle given a run file that does not exist writes none', ...); // fs.existsSync(runFile) false afterwards
it('global setup restores the fixture, the gates, the documents and a crashed run before it starts the run', ...);
   // await globalSetup(): calls toEqual(['execSync', 'execSync', 'installFixturePlugin',
   // 'restorePendingFixtureRecord', 'restorePendingGateRecord', 'restorePendingRegistry', 'restorePendingRun',
   // 'beginRun'])
it('global teardown runs finishRun when finalizeRegistry throws and reports both failures', ...);
   // finalizeRegistry rejects Error('MOCK registry'): finishRun called; rejects 'MOCK registry';
   // both reject: message toBe('MOCK registry\nMOCK settings')
```

- [ ] **Step 6: Run the tests, then prove they fail without the change**

Run the unit command and lint. Expected: all pass. Then
`git stash push -m e2e-registry-proof -- tests/e2e/registryCore.js tests/e2e/gates.js tests/e2e/pluginFixture.js tests/e2e/registry.js tests/e2e/global-setup.js tests/e2e/global-teardown.js`,
`npx vitest run tests/unit/e2eRegistry.test.js`, `git stash pop`. Expected: fails to load on the missing
`settingsSkip` export.

- [ ] **Step 7: Commit**

```bash
git add tests/e2e/registryCore.js tests/e2e/gates.js tests/e2e/pluginFixture.js tests/e2e/registry.js tests/e2e/global-setup.js tests/e2e/global-teardown.js tests/unit/e2eRegistry.test.js
git commit -m "test: start an e2e run and log its setting changes at every settle" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 5: Chat messages in the run window and broken hotbar slots

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test`,
`wiretap:wiretap-scripts`, `foundry-vtt:foundry-vtt`.

The owner asked for the remaining backlog to be closed and the module release ready (design
`docs/specs/2026-12-20-wiretap-e2e-registry-design.md`, sections "Chat in the run window (hole 2)", "Crashed run" and
"Hotbar (hole 3)"). The run file (`tests/e2e/runRecord.js`, `readValidRunRecord`, `DEFAULT_RUN_FILE`) now holds
`runStartedAt` and `lastActiveAt`, and `settleRegistry` takes `runFile` and `crashedRun`. This task makes every settle
sweep and report the chat messages stamped since the run start, flavored or not, and clear the E2E users' hotbar slots
whose Macro is gone. Message timestamps are the server clock, the same clock as `runStartedAt`. Deleting messages by
time is the one deliberate exception to the e2e prefix rule, so it is bounded: only while a run is pending, and in a
crashed-run recovery only up to that run's last settle, because between runs TITAN's suite and people use the world.

**Files:**
- Modify: `tests/e2e/registryCore.js` (`settleRegistry`, `censusPrefixed`, `countLeftovers`)
- Test: `tests/unit/e2eRegistry.test.js`, `tests/e2e/registry.spec.js`

**Interfaces:**
- Produces: `censusPrefixed(page, { world?, runFile? = DEFAULT_RUN_FILE, crashedRun? = false })`; new census and swept
  lines `ChatMessage <id> (since run start)` and `Hotbar <user name> slot <n>`.

- [ ] **Step 1: Implement the chat window**

The window: no window when the run file is missing or not pending; `timestamp >= runStartedAt` during a run;
`runStartedAt <= timestamp <= lastActiveAt` with `crashedRun`. In `settleRegistry`, after `sweepUnrecorded`, delete in
the page every `game.messages` entry in the window with one `ChatMessage.deleteDocuments(ids)` (none when empty) and
add `ChatMessage <id> (since run start)` per message to `swept`. The census adds the same line for each message in the
window still present. With `crashedRun`, messages stamped after `lastActiveAt` are left and, when any, written with
`e2eLog` as `left <n> chat messages created after the crashed run's last settle: <listed lines>`, each line
`ChatMessage <id> at <ISO time> by <author name>`. The flavor rule for recorded and prefixed messages is unchanged.

- [ ] **Step 2: Implement the hotbar scan**

After the chat sweep: for every User whose `name` starts with `E2E_PREFIX`, plus `game.user`, each
`[slot, macroId]` of `Object.entries(user.hotbar)` with `!game.macros.has(macroId)`: the census line
`Hotbar <user name> slot <slot>`; the sweep calls `user.assignHotbarMacro(null, Number(slot))` and adds the same line to
`swept`. Slots with an existing macro and users outside the set are left alone.

- [ ] **Step 3: Run it once live**

Scratch spec: a message with no flavor (`ChatMessage.create({ content: 'MOCK chat line' })`); a prefixed Macro assigned
to slot 10 of `game.user` then deleted; `censusPrefixed(page)` then `settleRegistry(page)`. Write
`{ census, swept, slotAfter }` to `debug/dumps/e2e-registry-chat-hotbar-<UTC>.json`. Run and recycle as in Task 2
Step 4.

- [ ] **Step 4: Write the unit tests**

The mock world gains `game.messages` (the same collection the ChatMessage sweep reads), `globalThis.ChatMessage` with
`deleteDocuments` as a `vi.fn`, `game.macros` with `has`, and users with `hotbar` and `assignHotbarMacro` as a `vi.fn`.
Every `censusPrefixed` call in the file passes `runFile`. Run file stamps: `runStartedAt` 1000, `lastActiveAt` 2000.

```js
it('sweeps and reports unflavored messages stamped at or after the run start and leaves earlier ones', ...);
   // messages m1 at 1000, m2 at 1500 (no flavor), m0 at 999: census contains 'ChatMessage m1 (since run start)' and
   // m2's line before the settle; ChatMessage.deleteDocuments calls toEqual([[['m1', 'm2']]]); swept contains both
   // lines; m0 untouched
it('touches no chat message when the run file is not pending', ...); // deleteDocuments not called; no window line
it('a crashed-run settle sweeps messages between the two stamps and leaves and warns about later ones', ...);
   // m1 at 1000, m2 at 2000, m3 at 2001: deleteDocuments toEqual([[['m1', 'm2']]]); e2eLog called with
   // /left 1 chat messages created after the crashed run's last settle: ChatMessage m3 at 1970-01-01T00:00:02.001Z/
it('counts and clears a broken hotbar slot of a prefixed user and of the signed-in user', ...);
   // 'Wiretap E2E Player' hotbar { 3: 'MOCKMACROGONE001' }, game.user 'E2E GM 1' hotbar { 7: 'MOCKMACROGONE002' }:
   // census contains 'Hotbar Wiretap E2E Player slot 3' and 'Hotbar E2E GM 1 slot 7'; assignHotbarMacro called with
   // (null, 3) and (null, 7); swept contains both lines
it('leaves a slot whose macro exists and every user outside the set', ...);
   // slot with an existing macro; 'Someone Else' with a broken slot: assignHotbarMacro not called; no Hotbar line
```

- [ ] **Step 5: Write the live tests in `tests/e2e/registry.spec.js`**

Each calls the parts directly and leaves nothing for `afterEach`'s `assertSettled`.

```js
test('sweeps and reports a chat message without the e2e flavor', ...);
   // ChatMessage.create({ content: 'MOCK chat line' }): censusPrefixed contains `ChatMessage ${id} (since run start)`;
   // (await settleRegistry(page)).swept contains it; game.messages.has(id) false
test('clears a hotbar slot whose macro was deleted', ...);
   // prefixed Macro recorded, game.user.assignHotbarMacro(macro, 10), macro.delete(): census contains
   // 'Hotbar <game.user.name> slot 10'; settle swept contains it; game.user.hotbar[10] undefined;
   // finally clears slot 10
```

- [ ] **Step 6: Run the tests**

Unit command and lint, then
`npx playwright test tests/e2e/registry.spec.js tests/e2e/diceTools.spec.js tests/e2e/macroTools.spec.js --reporter=list`.
Expected: all pass (the dice and macro specs make the only chat; a failure there naming a `since run start` line is a
leak to report by name, not to work around).

- [ ] **Step 7: Prove the new tests fail without the change**

`git stash push -m e2e-registry-proof -- tests/e2e/registryCore.js`, run the unit file and
`npx playwright test tests/e2e/registry.spec.js`, `git stash pop`. Expected: the five new unit tests and the two new
live tests fail on their assertions.

- [ ] **Step 8: Commit**

```bash
git add tests/e2e/registryCore.js tests/unit/e2eRegistry.test.js tests/e2e/registry.spec.js
git commit -m "test: sweep chat messages of the e2e run window and broken E2E hotbar slots" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 6: Measurement runs: name the self-writing settings

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test`,
`wiretap:wiretap-scripts`, `foundry-vtt:foundry-vtt`, plus the skill of any spec file you change (the skills list in
`.claude/CLAUDE.md` names the owner of each).

The owner asked for the remaining backlog to be closed and the module release ready (design
`docs/specs/2026-12-20-wiretap-e2e-registry-design.md`, "Left to the builder" step 2). Every settle and the run end now
log `settings measurement` lines (`Setting <key> differs (<kind>)[ for user <id>][, last modified <ISO> by <user>]`)
without restoring. This task runs the full suite twice and sorts every logged key, so that when the next task turns the
lines into failures, each failure is a real spec leak: a key Foundry, the system or a module writes on its own goes in
`SETTINGS_IGNORED` with its reason; a key a spec changed and did not put back is a spec bug, fixed in that spec.

**Files:**
- Modify: `tests/e2e/runRecord.js` (`SETTINGS_IGNORED`), the spec files that leak, `docs/OPEN_BUGS.md` if a fix needs a
  decision
- Test: `tests/unit/e2eRegistry.test.js` (Step 5)
- Dumps: `debug/dumps/e2e-settings-measure-1-<UTC>.txt`, `-2-<UTC>.txt`, `debug/dumps/e2e-settings-sort-<UTC>.md`

- [ ] **Step 1: Run the suite twice, the first right after a cold Foundry start**

Check the resources are free (no listener on 30000 means Playwright starts Foundry cold) and that
`tests/e2e/scratchRegistry.spec.js` does not exist. Run
`npx playwright test --reporter=list > debug/dumps/e2e-settings-measure-1-<UTC>.txt 2>&1` (timeout 7,200,000 ms), then
the same into `-2-`. Record each exit code. Self-writing keys can be intermittent (`core.time` when world time
advances, user-scope keys on a user's first login, a migration key at world launch), hence two runs.

- [ ] **Step 2: Write the sort table**

In `debug/dumps/e2e-settings-sort-<UTC>.md`, one row per logged key and user: the first spec whose settle logged it in
each run (the list reporter prints each test's line after its `afterEach` output), kind, `modifiedBy`, `modifiedTime`,
your class and the reason. Add the `since run start` and `Hotbar` swept lines and every failed test of either run.

- [ ] **Step 3: Sort each key**

- Written by Foundry, the system or a module on its own (`modifiedBy` is not a spec's action, or the key changes with no
  spec writing it): add `{ key, reason }` to `SETTINGS_IGNORED`, the reason one line naming the writer and when it
  writes.
- Changed by a spec and not put back: fix that spec so it reads the value before the change and puts it back in its own
  `finally` or `afterEach`; if the fix needs a decision, log it to `docs/OPEN_BUGS.md` and stop for the controller.
- A chat or hotbar leak: fix the spec to record or remove what it made, the same way.
- A failure unrelated to the registry: one fix attempt only if it is plainly the registry's doing; otherwise hold the
  test by name in the report.
- Stop and report instead of sorting when a key cannot be named key by key (it changes between settles with no
  nameable writer, or shows in one run with no reason found): the design then keeps the end-of-run compare only, or
  goes back to the hand list, and that is the controller's call.

- [ ] **Step 4: Check the changed specs**

Run each changed spec file with `npx playwright test <files> --reporter=list`. Expected: they pass and their settles log
no `settings measurement` line for the keys they fixed.

- [ ] **Step 5: Pin the ignore list in a unit test (only if `SETTINGS_IGNORED` is not empty)**

```js
it('startRun and compareSettings leave out every SETTINGS_IGNORED key', ...);
   // a live setting under SETTINGS_IGNORED[0].key, changed between startRun and compareSettings: not in the snapshot,
   // not in the differences
```

If the list stays empty, write no test and say so in the report. Run the unit command and lint. Expected: pass.

- [ ] **Step 6: Commit**

```bash
git add tests/e2e/runRecord.js tests/unit/e2eRegistry.test.js <each changed spec file> docs/OPEN_BUGS.md
git commit -m "test: name the settings Foundry writes on its own and put back the settings specs changed" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

(Leave out `docs/OPEN_BUGS.md` and the unit file when unchanged.)

---

### Task 7: Restore and report every setting change

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test`,
`wiretap:wiretap-scripts`, `foundry-vtt:foundry-vtt`.

The owner asked for the remaining backlog to be closed and the module release ready (design
`docs/specs/2026-12-20-wiretap-e2e-registry-design.md`, sections "Run file" (`restoreSettings`, `endRun`), "Settings in
every settle", "Crashed run" and "Run order"). The settle and the run end compare settings and log them; the
self-writing keys are in `SETTINGS_IGNORED` and the specs that leaked were fixed. This task restores every difference
and makes it a failure: a settle that restores fails the spec that made the change, like an unrecorded document does;
the run end fails the run; a crashed run is restored only up to its last settle, so a later change by TITAN's suite or a
person is left and listed. No restore is silent, and none runs against the run's real snapshot from inside a spec, which
would put back earlier specs' leaks unreported. 
**Files:**
- Modify: `tests/e2e/runRecord.js`, `tests/e2e/registryCore.js` (`settleRegistry`, `assertSettled`),
  `tests/e2e/registry.js`
- Test: `tests/unit/e2eRegistry.test.js`, `tests/e2e/registry.spec.js`

**Interfaces:**
- Produces, in `tests/e2e/runRecord.js`:
  - `export async function restoreSettings(page, differences)` → `Promise<string[]>`: in the page, `changed` updates
    `game.settings.storage.get('world').getSetting(key, user)` with `{ value }` (the snapshot string as is);
    `removed` calls `Setting.create({ key, user, value })`; `added` deletes that Setting document. Returns
    `differenceLine(d, 'restored')` per difference.
  - `endRun`: compare with an empty skip, `restoreSettings`, write the cleared record, return the restore lines.
  - `export async function restoreCrashedRun(page, options)` → `Promise<{ restored: string[], left: string[] }>`: not
    pending returns both empty and writes nothing; otherwise compare with an empty skip, restore the `removed`
    differences and the `changed` and `added` ones with `modifiedTime <= lastActiveAt`, list the rest as
    `differenceLine(d, 'left as it is')`, write the cleared record.
- `registryCore.js`: `settleRegistry` result `{ swept, census, settings }`; `assertSettled({ swept, census, settings })`
  adds the problem `the settle restored <n> settings the spec changed: <listed lines>`.
- `registry.js`: `finishRun` throws `e2e settings: <n> settings changed by the run were restored: <listed lines>.`;
  `restorePendingRun` uses `restoreCrashedRun` and writes `restored <n> settings a crashed run changed: <listed>` and
  `left <n> settings changed after the crashed run's last settle: <listed>` with `e2eLog`, each only when non-empty.

- [ ] **Step 1: Implement the restore, the failure and the bounded recovery**

The settle's settings part becomes
`restoreSettings(page, await compareSettings(page, record.settings, settingsSkip(options)))`, its lines in `settings`
(empty when the run file is missing, not pending, or `crashedRun`); the measurement logging goes.
`restorePendingRegistry` passes `settings: []` to `assertSettled`. 
- [ ] **Step 2: Run it once live**

Scratch spec with its own scratch run file (as Task 3 Step 2): `startRun`, change `wiretap.terminalScrollback`, then
`restoreSettings` on that key's difference and read the value back; then `endRun`. Write
`{ difference, lines, valueAfter, endLines }` to `debug/dumps/e2e-registry-restore-<UTC>.json`. Run and recycle as in
Task 2 Step 4.

- [ ] **Step 3: Write the unit tests**

Mocks: `globalThis.Setting = { create: vi.fn() }`; mock Settings with `update` and `delete` as `vi.fn`. Update the
existing `assertSettled` calls to pass `settings: []`. `U1`, `U2` are 16-character mock user ids.

```js
it('restoreSettings updates a changed setting, creates a removed one and deletes an added one', ...);
   // changed core.b for U2 (snapshot '"y"'), removed core.gone '2', added core.new; U1's core.b unchanged:
   // U2's update called with { value: '"y"' }, U1's update not called; Setting.create called with
   // { key: 'core.gone', user: null, value: '2' }; core.new delete called; lines toEqual([
   //    `Setting core.b restored (changed) for user ${U2}, last modified 1970-01-01T00:00:05.000Z by E2E GM 1`,
   //    'Setting core.gone restored (removed)',
   //    'Setting core.new restored (added), last modified 1970-01-01T00:00:05.000Z by E2E GM 1',
   // ])
it('endRun restores what differs, clears the record and returns the lines', ...);
it('a settle restores a changed setting, lists it and assertSettled throws', ...);
   // result.settings toEqual(['Setting core.a restored (changed), last modified ... by E2E GM 1']);
   // assertSettled(result) throws /the settle restored 1 settings the spec changed: Setting core\.a restored/
it('a settle skips a gate key while the gate record is pending and restores it once it is not', ...);
   // pendingGateSettingKeys ['wiretap.allowMacroExecution'], that key changed: settings []; reader [] : restored
it('restoreCrashedRun restores up to the last settle and leaves later changes', ...);
   // lastActiveAt 2000: changed core.a modified 2000 and removed core.gone restored; changed core.late modified 2001
   // left: left toEqual(['Setting core.late left as it is (changed), last modified 1970-01-01T00:00:02.001Z by
   // MOCK Person']); record cleared
```

- [ ] **Step 4: Write the live test in `tests/e2e/registry.spec.js`**

```js
test('restores a world setting changed against its own snapshot', ...);
   // file = test/tmp/e2e-run-spec-<Date.now()>.json; old = terminalScrollback; startRun(page, { file });
   // set it to old + 1; differences of compareSettings(page, record.settings, new Set()) for that key:
   // exactly one, kind 'changed'; restoreSettings(page, [that one]); value toBe(old); endRun(page, { file });
   // finally sets old back when still different. The run's real run file is not read or written.
```

- [ ] **Step 5: Run the tests**

Unit command and lint, then `npx playwright test tests/e2e/registry.spec.js --reporter=list`. Expected: all pass.

- [ ] **Step 6: Prove the new tests fail without the change**

`git stash push -m e2e-registry-proof -- tests/e2e/runRecord.js tests/e2e/registryCore.js tests/e2e/registry.js`, run
the unit file and `npx playwright test tests/e2e/registry.spec.js`, `git stash pop`. Expected: the unit file fails to
load on the missing `restoreSettings` export; the live settings test fails on the same import.

- [ ] **Step 7: Run the full suite once**

Run: `npx playwright test --reporter=list > debug/dumps/e2e-registry-full-<UTC>.txt 2>&1` (timeout 7,200,000 ms).
Expected: exit 0 apart from tests Task 6 held by name; no settle fails on `settings`; `finishRun` does not throw;
`test/state/run.json` reads `pending: false`. A new settings failure goes back through Task 6's sort, not into
`SETTINGS_IGNORED` unsorted.

- [ ] **Step 8: Commit**

```bash
git add tests/e2e/runRecord.js tests/e2e/registryCore.js tests/e2e/registry.js tests/unit/e2eRegistry.test.js tests/e2e/registry.spec.js
git commit -m "test: restore and report every setting an e2e spec or run changed" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 8: Documentation, skills and the knowledge graph

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test`,
`wiretap:wiretap-scripts`, `wiretap:wiretap-build`, `wiretap:wiretap-plugin-api`.

The owner asked for the remaining backlog to be closed and the module release ready (design
`docs/specs/2026-12-20-wiretap-e2e-registry-design.md`, section "Documentation"). The e2e registry now records embedded
and pack documents by uuid, keeps `test/state/run.json`, sweeps the chat run window and broken E2E hotbar slots,
restores and reports settings at every settle and at the run end, and recovers a crashed run up to its last settle;
`buildScenes.spec.js` no longer deletes combats. Project rule: a plan is not done until the tracking files and every
`wiretap-*` skill whose files changed describe the current state. Read the code, not this plan, for each claim.

**Files:**
- Modify: `docs/PLAN.md` (section 4.8), `docs/TODO.md`, `docs/PROGRESS.md`, `docs/OPEN_BUGS.md` /
  `docs/CLOSED_BUGS.md` as needed, `README.md` only if it describes the e2e cleanup
- Skills (outside the repository, not committed), under
  `C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/`: `wiretap-build-test/SKILL.md`,
  `wiretap-build-test/references/e2e-pack-registry.md` renamed to `references/e2e-registry.md`,
  `wiretap-build-test/references/test-layout.md`, `wiretap-build-test/references/unit-tests.md`,
  `wiretap-scripts/SKILL.md` and `references/tests.md`, `wiretap-codebase-core/SKILL.md` (subsystem row),
  `wiretap-build/SKILL.md`, `wiretap-plugin-api/SKILL.md`

- [ ] **Step 1: Tracking files**

- `docs/PLAN.md` 4.8, in place and forward-looking (no results, counts or dates): Wiretap's entry is
  `{ documentName, id, uuid, createdBy }`, the uuid locating embedded and pack documents; add the run file, the chat
  run window, the hotbar scan, the per-settle settings compare with its skips and `SETTINGS_IGNORED`, the end-of-run
  backstop, the bounded crash recovery, and that a scene's combats go with the scene.
- `docs/TODO.md`: delete the "e2e registry (docs/PLAN.md section 4.8)" item.
- `docs/PROGRESS.md`: the work entry, naming the combat change as an addition beyond the TODO item, with the Task 1
  readings and Task 6's sort counts.
- `docs/OPEN_BUGS.md` / `docs/CLOSED_BUGS.md`: move every bug Task 6 logged and fixed; report any still open (the
  project rule fixes them before the next milestone).
- `README.md`: search it for `registry`, `running list` and `test/state`; change only matching statements.

- [ ] **Step 2: Skills**

Describe the current code only. Rename the reference with `mv` and update every link to it (Grep the skills folder for
`e2e-pack-registry`; expected afterwards: no match). The new `e2e-registry.md` covers the entry kinds, the run file,
the chat window, the hotbar scan, the settings compare, restore and skips, `SETTINGS_IGNORED`, crash recovery and the
run order. Add `tests/e2e/runRecord.js` wherever `tests/e2e/registryCore.js` is listed as owned. `wiretap-build`:
`buildScenes.spec.js` relies on the scene delete for its combat. `wiretap-plugin-api`: `pendingFixtureSettingKeys`.
Grep the skills folder for `deleteRecordedSceneCombats` and `settleInOwnBrowser`: expected no match.

- [ ] **Step 3: Measure every changed SKILL.md**

Run: `(Get-Item <path>).Length` for each changed `SKILL.md`. Expected: each under 20,000.

- [ ] **Step 4: Release check and graph**

Run `npm run build`, recycle `dist/registerProbe.js`, `dist/registerProbe.js.map`, `dist/TerminalConnection.svelte.js`
and `dist/TerminalConnection.svelte.js.map` with `trash` (those present), then `npm run check:release`. Expected: exit
0. Then `graphify update .`. Expected: exit 0. Confirm `tests/e2e/scratchRegistry.spec.js` does not exist; the dumps
under `debug/dumps/` stay for the owner.

- [ ] **Step 5: Commit**

```bash
git add docs/PLAN.md docs/TODO.md docs/PROGRESS.md
git commit -m "docs: record the e2e registry run file, chat, hotbar and settings nets" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

(Add `docs/OPEN_BUGS.md`, `docs/CLOSED_BUGS.md` and `README.md` when changed.)

---

## Model/Effort directives

Execution method: one at a time (superpowers:subagent-driven-development with dispatching-sdd-agents); loop owner mainline.

Implementer for every task: `wiretap:wiretap-coder` (all changed files are under `tests/` or `docs/`). Reviewers after
each task: `wiretap:wiretap-spec-reviewer`, then `wiretap:wiretap-code-reviewer`; final review `sdd-final-reviewer`.
Task 1 and Task 6 produce readings and sorts: their review checks the dumps and the sort table against the run output.
Tasks 1, 2, 4, 5, 6 and 7 use the live Foundry: run them strictly one at a time, never beside another e2e run.

## Buddy-check directives

None. No task touches a security boundary, the approval or permission path, process spawn or a protocol: every change
is e2e test infrastructure. Its deletion safety (nothing outside the test world, no system or module pack, the chat
window bounds) is in the Review Focus and the per-task tests.
