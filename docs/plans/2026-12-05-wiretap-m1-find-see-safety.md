# Milestone 23 — Find, see and safety: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: `parallel-subagent-development` (with `dispatching-sdd-agents`). Steps use
> checkbox (`- [ ]`) syntax for tracking. Every task text below is written to be its implementer's whole brief; the
> dispatcher adds the Global Constraints section to each brief.

**Execution method:** parallel (`parallel-subagent-development`), in two phases. Phase 1 (tasks T1 to T14) writes every
failing test of the milestone and shows each one failing for the stated reason. Phase 2 (tasks I1 to I15) does all the
work and then runs every test together. Agents of one phase may run at the same time; no phase-2 task starts before
every phase-1 task has landed and its review group has passed. Owner, 2026-12-05: "they should all either be building
tests, or doing work, and never both at the same time."

**Goal:** Agents can list and find files in Foundry user data, see any scene level with numbered walls, tokens, tiles
and lights, and reset a scene's fog with the GM's approval; the GM can read every agent write in a Foundry window;
browser-to-browser requests have one GM check; only GMs see the Wiretap tab; agents cannot write `_stats`; Wiretap's
size and complexity rules become warnings.

**Architecture:** Four new shipped scripts in the GM client (`browse_files`, `find_files`, `view_scene`, `reset_fog`).
The scene renderer is copied from the add-on `wiretap-markup` into a new client folder `src/bridge/view/` and
generalized, and `ctx.core.viewScene` / `ctx.core.viewNumbers` expose it to add-ons. The sidecar gains a write log
(`server/writeLog.ts`, one JSON line per mutating call) read by a new GM window over a new bridge event. A central query
wrapper (`src/bridge/queryGuard.js`) is the only way a `wiretap.*` query is registered. The router lets
`requires: 'dom'` tools fall back to a human GM tab.

**Tech Stack:** Foundry VTT v14 (source 14.365, e2e server 14.370), ApplicationV2, Svelte 5 runes, Socket.IO, Node
sidecar in TypeScript (tsx), vitest, Playwright (headless).

**Spec:** `docs/specs/2026-12-05-wiretap-find-see-safety-design.md` (owner words:
`.superpowers/sdd/2026-12-05-wiretap-m1-find-see-safety/user-words.md`). The spec calls this "milestone 1 of four"; the
plan numbers the four M23 to M26 because M1 to M4 are taken by finished milestones (see Spec deltas).

## Global Constraints

- The owner's request is the scope. Build only what the task names. If a task seems to need more (a new file, option,
  helper or test not listed), stop and report it; do not build it.
- Phase rule: a phase-1 task writes test files only (plus the test harness edits it lists) and runs them to show they
  fail. A phase-2 task writes product code only (plus `tests/e2e/registryCore.js` in I12) and must not edit a phase-1
  test; a test that looks wrong stops the lane and is reported.
- Foundry v14 only, ApplicationV2 with Svelte 5 runes mounted directly; no middleware. No backwards compatibility: no
  aliases, shims or migrations for renamed things.
- No permanent deletion anywhere: no `rm`, `unlink`, `rmdir` or their sync forms, no `rimraf`/`del`. Only
  `server/backups.ts`, `server/skillFolder.ts` and `server/writeLog.ts` import `trash`
  (`tests/unit/noPermanentDelete.test.js`).
- No dynamic imports in shipping code. No `console.log`; client diagnostics go through the existing loggers
  (`registry.log` / `Wiretap | ...` lines), sidecar diagnostics through the server's `log` option.
- Code style: 120-column wrap; multi-line `{}` for every conditional scope; objects with more than one property and
  arrays with more than one entry multi-line; Svelte components with more than one property multi-line with `>` or
  `/>` on its own line; every variable typed with a one-line comment; every function with a JSDoc block (typed params,
  typed return, async included); no `:global` CSS.
- Comments state what the code does or why, in the present tense; no task IDs, plan or spec references, history or
  reviewer notes. A `TODO:` is plain and logged in `docs/TODO.md`.
- Clean room: the only code copied is Wiretap's own add-on `Data/modules/wiretap-markup/src/view/` and `src/scene/`
  (same author, same rules). No other project's code is copied or referenced.
- Each new listed definition is at most 800 B where it can be (a guideline: larger is a warning, never a refusal).
- Result budgets: a `browse_files` or `find_files` page is at most 4,000 B (`SEARCH_PAGE_MAX_BYTES`); the
  `view_scene` text part is at most 4,000 B; one PNG per result, longest side at most 1,280 px, base64 at most 880,000
  characters.
- Kept hard limits (owner): Socket.IO message 1,000,000 B (engine.io default `maxHttpBufferSize`), the 900,000 B result
  and registry push bounds, the 1,048,576 B MCP request body cap.
- Tests: no assertion on a wall-clock duration (`tests/unit/noWallClockBounds.test.js`); test ports from
  `reservePort()` of `tests/portPool.js`; files written by tests go under the gitignored `test/tmp/`; fixtures are
  synthetic and e2e documents are named with `E2E_PREFIX` (`'Wiretap E2E '`) and recorded with `recordDocument`.
- e2e: headless only, one worker; every wait inside a loaded page is at most 1,000 ms (world boot, login, reload, build
  and a wait on Foundry drawing a scene canvas are exempt). Never use the Playwright MCP `browser_*` tools.
- One-at-a-time resources (project `CLAUDE.md`): the live Foundry server on :30000 with sidecar ports 31416 to 31419
  (free when `Get-NetTCPConnection -LocalPort 30000,31416,31417,31418,31419 -State Listen` returns nothing and no other
  e2e run, this project's or titan's, is active); `dist/` (no build or e2e run in progress).
- Shell on this machine: no `grep`, `sed` or heredocs in Bash; use the Grep tool or `rg`, Read with offset/limit, and
  Write. Absolute paths for .NET file APIs.
- Before reading or editing a subsystem's files, invoke the `wiretap:wiretap-*` skill that owns them (named in each
  task) and `wiretap:wiretap-codebase-core`.
- Commit each task when its own checks pass, message ending with the line
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Do not push.

## Review Focus

1. **A file name with spaces, a percent sign or non-ASCII letters.** `find_files` finds it by its plain name, and the
   path it returns loads as a document image. Pinned by T1: unit `'matches the decoded name'` and e2e
   `'returns a path that loads as an image'` on the fixture file `Wiretap E2E Goblin Art.png`.
2. **A busy scene (600 walls, 200 tokens).** The legend is cut, says how many numbers were left out, and the text part
   stays within 4,000 B; creating a document later leaves the existing numbers as they were. Pinned by T2:
   `'cuts the legend past 4,000 bytes and says how many were left out'` and `'keeps numbers when a document is created
   later'`.
3. **A plugin schema nested 20,000 levels deep**, now that depth is a warning. The sidecar refuses only that tool with a
   "could not be processed" reason, lists the others of the same push, and keeps running; the client registry refuses
   it the same way. Pinned by T10: `'refuses only a schema too deep to walk and keeps the rest of the push'` (sidecar)
   and `'refuses a schema too deep to walk'` (client).
4. **`replace_document` given a full `get_document` export that carries `_stats`.** The replace keeps dropping the
   top-level `_stats` of its replacement as it does today, so a read-edit-replace round trip works and nothing is
   written to `_stats` (session call: the owner's rule is that agents cannot write `_stats`, and this path never
   writes it). A backup restore of the same data still writes. Pinned by T9: `'drops a top-level _stats from replace
   data without writing it'` and `'lets a backup restore carry _stats'`.
5. **The write log cannot be written** (`.wiretap` is a file, or the disk refuses). The tool call still succeeds and
   the sidecar logs one warning line. Pinned by T5: `'an unwritable log never fails the call and logs one warning'`.

## Model/Effort directives

- Loop owner: the mainline session (Opus 5.5), not `sdd-dispatcher`.
- Phase-1 test tasks (T1 to T14): `wiretap:wiretap-coder`.
- Phase-2 client tasks (I1, I2, I4, I6, I7, I8, I9, I13; `src/**/*.js`, `.svelte`, `examples/`):
  `wiretap:foundry-module-dev`.
- Phase-2 other tasks (I3, I5, I10, I11, I12, I14, I15): `wiretap:wiretap-coder`.
- Per review group: `wiretap:wiretap-spec-reviewer`, then `wiretap:wiretap-code-reviewer`; at most three fix rounds per
  task, then stop and report with a diagnosis.
- Final whole-branch review after I15: `sdd-final-reviewer`, its dispatch carrying the project rules above.
- Never pass `model` or `effort` on a dispatch to these agents; their frontmatter fixes them. A BLOCKED or
  complexity-flagged report is re-dispatched one rung up the `dispatching-sdd-agents` ladder.

## Buddy-check directives

Run `buddy-checking` with `wiretap:wiretap-spec-reviewer` and `wiretap:wiretap-code-reviewer` as the two reviewers,
in place of the single review, on these high-risk tasks (with their phase-1 test task in the same check):

- I7 with T7: the central GM check on query handlers and the new `api.registerQuery` (security boundary, public API).
- I8 with T8: the GM-only tab and terminal (security boundary).
- I9 with T9: the `_stats` refusal in the write guard (security boundary).
- I10 and I11 with T10 and T11: refusals becoming warnings in the validators, the registries, the schema converters and
  the result checks (protocol and API change; the depth and node rules guard the sidecar process).

---

## File structure

New client files (phase 2):

- `src/bridge/scripts/files.js`: user-data folder reading shared by both file tools (kind to extensions, one browse,
  name matching, the files cursor).
- `src/bridge/scripts/fileDefinitions.js`: `browseFilesDefinition`, `findFilesDefinition` (relative imports only, so
  `tests/unit/scriptFixtures.js` and `tests/measure/measureContext.mjs` can import them in Node).
- `src/bridge/scripts/browseFiles.js`, `src/bridge/scripts/findFiles.js`: the two handlers.
- `src/bridge/view/plan.js` (region, scale, lattice), `target.js` (scene and level, background checks, image
  loading), `walls.js` (wall kinds and colours), `numbers.js` (view numbers), `overlays.js` (walls, tokens, tiles,
  lights), `render.js` (draw order), `encode.js` (PNG within budget), `viewCore.js` (`viewScene`, `viewNumbers`).
- `src/bridge/scripts/viewDefinitions.js`, `src/bridge/scripts/viewScene.js`: the `view_scene` definition and handler.
- `src/bridge/scripts/fog.js` (core op `resetFog`), `src/bridge/scripts/fogDefinitions.js`,
  `src/bridge/scripts/resetFog.js`.
- `src/bridge/queryGuard.js`: the one registration path for `wiretap.*` queries.
- `src/hooks/OnceSetup.js`: adds the Wiretap tab for GMs only.
- `src/bridge/writeLogRequest.js`, `src/apps/WriteLogApp.js`, `src/components/WriteLog.svelte`,
  `src/settings/writeLogMenu.js`: the write log window.
- `examples/spell-text-plugin/areaTool.js`: example tool drawing on the scene view.

New sidecar file: `server/writeLog.ts` (the log file, its lines, rotation, reads).

Changed: `server/endpoints.ts` (DOM fallback, picked kind), `server/mcp.ts`, `server/foundryBridge.ts`,
`server/server.ts`, `shared/protocol.js` (write log), `src/bridge/foundryBridge.js`, `src/hooks/OnceInit.js`,
`src/index.js`, `lang/en.json`, `src/bridge/sheetQuery.js`, `src/bridge/pluginApi.js`, the write files
(`writeGuard.js`, `writes.js`, `writeReplace.js`, `writeBatch.js`), the validators and registries (`shared/scripts.js`,
`shared/schemaValidate.js`, `shared/budgets.js`, `src/bridge/scripts/registry.js`, `server/toolRegistry.ts`), the
result checks (`src/bridge/scripts/callTool.js`, `server/resultBudget.ts`), the registration (`scripts/index.js`,
`scripts/core.js`, `skills/wiretap/SKILL.md`), `tests/e2e/registryCore.js`, and the docs and skills (I15).

Interfaces every task can rely on (each task's Interfaces block repeats what it uses):

~~~js
// src/bridge/scripts/files.js
export const FILE_KINDS = ['image', 'audio', 'video', 'any'];
export const FIND_FOLDERS_MAX = 200;          // folders one find_files walk visits at most
export const FIND_TIME_MAX_MS = 5000;         // walk time after which find_files stops (script limit is 8,000 ms)
export const FIND_PATTERN_MAX_CHARS = 100;    // longest /pattern/ body
export function extensionsOf(kind) {}         // (kind: string) => string[] | undefined  ('.png' form; undefined for any)
export async function browseFolder(path, kind) {}  // => { path: string, dirs: string[], files: string[] } (full paths)
export function nameMatcher(name) {}          // (name: string) => (fileName: string) => boolean
// src/bridge/view/viewCore.js
export async function viewScene(args, options = {}) {}  // => ImageResult; options.draw?: (context2d, transform) => void | Promise<void>
export function viewNumbers(scene, level, kind) {}      // (sceneId?: string, levelId?: string, kind) => { label: string, id: string }[]
/** @typedef {{ toImage: (x: number, y: number) => [number, number], scale: number,
 *   region: [number, number, number, number] }} ViewTransform */
// src/bridge/scripts/fog.js
export async function resetFog({ scene, reason, approval }) {}  // => { uuid: string, reset: true }
// src/bridge/queryGuard.js
export const QUERY_DENIED = 'QUERY_DENIED';
export function guardQuery(handler) {}        // => (data, context) => Promise<unknown>
export function registerQuery(name, handler) {}  // name must start 'wiretap.'; sets CONFIG.queries[name]
// server/writeLog.ts
export function createWriteLog(options?: WriteLogOptions): WriteLog;
// shared/protocol.js
export const BRIDGE_WRITE_LOG = 'bridge:writeLog';
~~~

---

# Phase 1: failing tests

Every phase-1 task ends the same way: each new or changed test is run and fails for the reason the task states (a
missing module, a missing export, an old behaviour), never for a syntax or setup error in the test itself. A test that
passes before phase 2 stops the lane and is reported. Phase-1 tasks do not run the e2e specs they write; T14 runs them
all once, serialized on the live Foundry server.

### T1: File tool tests

Context: the owner asked that agents can list and find files in Foundry user data ("The name should be enough"; no
upload, no preview). This task writes the failing tests for the two file tools. Load skills `wiretap:wiretap-scripts`
and `wiretap:wiretap-build-test`.

**Files:**
- Create: `tests/unit/browseFiles.test.js`, `tests/unit/findFiles.test.js`
- Create: `tests/e2e/fileFixture.js`, `tests/e2e/fileTools.spec.js`

**Interfaces:**
- Consumes (written in I1): `browseFilesHandler(args, ctx)` from `src/bridge/scripts/browseFiles.js`;
  `findFilesHandler(args, ctx, deps = { now: () => performance.now() })` from `src/bridge/scripts/findFiles.js`;
  `browseFilesDefinition`, `findFilesDefinition` from `src/bridge/scripts/fileDefinitions.js`; the constants of
  `src/bridge/scripts/files.js` above. Errors are `ScriptError` (`src/bridge/scripts/registry.js`) with `code`.
- Mocks: `globalThis.foundry.applications.apps.FilePicker.implementation.browse` (a `vi.fn` resolving
  `{ target, dirs, files }` with full paths, as Foundry returns them); `globalThis.game.user.can`;
  `globalThis.CONST.IMAGE_FILE_EXTENSIONS` / `AUDIO_FILE_EXTENSIONS` / `VIDEO_FILE_EXTENSIONS` (objects keyed by
  extension without the dot).
- Produces: `installFileFixture(dataPath?)` in `tests/e2e/fileFixture.js`, writing
  `<dataPath>/Data/wiretap-e2e-files/` with `tokens/Wiretap E2E Goblin Art.png`, `tokens/notes.txt`,
  `maps/deep/Wiretap E2E Map.png` (a fixed 1x1 PNG); overwrites, never deletes; `dataPath` defaults as
  `DEFAULT_DATA_PATH` of `tests/e2e/pluginFixtureInstall.js` (`FOUNDRY_DATA_PATH`, else three levels above the repo).

- [ ] **Step 1: Write `tests/unit/browseFiles.test.js`**

~~~js
it('lists one folder as names relative to the path, folders first', async () => {
   browse.mockResolvedValue({ target: 'art', dirs: ['art/tokens'], files: ['art/a.png', 'art/b.webp'] });
   expect(await browseFilesHandler({ path: 'art' }, ctx)).toEqual({ path: 'art', dirs: ['tokens'], files: ['a.png', 'b.webp'], total: 3 });
   expect(browse).toHaveBeenCalledWith('data', 'art', {});
});
it('passes the extensions of the kind with a leading dot', async () => {
   await browseFilesHandler({ path: '', kind: 'image' }, ctx);
   expect(browse).toHaveBeenCalledWith('data', '', { extensions: ['.png', '.webp'] });
});
it('pages folders then files with limit and an opaque cursor', async () => {
   // 25 files, limit 10: pages of 10, 10, 5; the last page has no nextCursor.
   expect(first.files).toHaveLength(10); expect(typeof first.nextCursor).toBe('string');
   expect(third.files).toHaveLength(5); expect(third.nextCursor).toBeUndefined();
});
it('keeps a page within 4,000 bytes', async () => {
   // 100 files of 200-character names, limit 100.
   expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(4000); expect(page.nextCursor).toBeDefined();
});
it('refuses a user without FILES_BROWSE and browses nothing', async () => {
   game.user.can.mockReturnValue(false);
   await expect(browseFilesHandler({}, ctx)).rejects.toMatchObject({ code: 'FILES_DENIED' });
   expect(game.user.can).toHaveBeenCalledWith('FILES_BROWSE'); expect(browse).not.toHaveBeenCalled();
});
it('reports a folder Foundry refuses as PATH_NOT_FOUND', async () => {
   browse.mockRejectedValue(new Error('missing does not exist'));
   await expect(browseFilesHandler({ path: 'missing' }, ctx)).rejects.toMatchObject({ code: 'PATH_NOT_FOUND' });
});
it('refuses a cursor made for another folder with ARGS_INVALID', async () => { /* cursor of 'art' used with path 'maps' */ });
it('declares kind as image, audio, video or any, mutates false, requires api', () => {
   expect(browseFilesDefinition.inputSchema.properties.kind.enum).toEqual(['image', 'audio', 'video', 'any']);
   expect(browseFilesDefinition).toMatchObject({ name: 'browse_files', mutates: false, requires: 'api' });
});
~~~

- [ ] **Step 2: Write `tests/unit/findFiles.test.js`**

~~~js
it('finds by case-insensitive contains through subfolders, breadth first, as full paths', async () => {
   // tree: art/{tokens/Goblin.png, maps/Goblin Lair.png}, art/tokens/deep/goblin-2.png
   expect((await findFilesHandler({ path: 'art', name: 'GOBLIN' }, ctx, deps)).files)
      .toEqual(['art/maps/Goblin Lair.png', 'art/tokens/Goblin.png', 'art/tokens/deep/goblin-2.png']);
});
it('matches a /pattern/ as a case-insensitive regular expression', async () => { /* name: '/^goblin-\\d/' finds goblin-2.png only */ });
it('refuses a pattern body over 100 characters and an invalid pattern with ARGS_INVALID', async () => {});
it('stops at 200 folders with cut true and visited 200', async () => {
   // a tree of 300 folders and no match
   expect(result).toMatchObject({ files: [], cut: true, visited: FIND_FOLDERS_MAX });
   expect(browse).toHaveBeenCalledTimes(200);
});
it('stops at limit results with cut true', async () => {});
it('stops between folders once the injected clock passes 5,000 ms, with cut true', async () => {
   // deps.now returns 0, then 6000 after the first folder
   expect(result).toMatchObject({ cut: true, visited: 1 });
});
it('matches the decoded name', async () => {
   // browse returns 'art/Goblin%20Art%20%C3%A9.png'; name 'goblin art é' finds it; the row is the path as returned
   expect(result.files).toEqual(['art/Goblin%20Art%20%C3%A9.png']);
});
it('keeps a page within 4,000 bytes and reports cut when rows were left out', async () => {});
it('declares find_files with mutates false and requires api', () => {});
~~~

- [ ] **Step 3: Write `tests/e2e/fileFixture.js` (`installFileFixture` as in Interfaces) and
  `tests/e2e/fileTools.spec.js`**

The spec calls `installFileFixture()` in `test.beforeAll`, starts the gate sidecar (`startGateSidecar` /
`stopSidecar` of `tests/e2e/sidecar.js`), logs in as the GM (`login` of `tests/e2e/fixtures.js`) and calls tools
through the MCP SDK client as `tests/e2e/writeApproval.spec.js` does. Tests:

~~~js
test('browse_files lists the fixture folder', async () => {
   expect(result).toMatchObject({ path: 'wiretap-e2e-files', dirs: ['maps', 'tokens'], files: [] });
});
test('browse_files with kind image leaves out notes.txt', async () => {});
test('find_files finds the goblin art by plain name', async () => {
   expect(files).toHaveLength(1);
   expect(decodeURIComponent(files[0])).toBe('wiretap-e2e-files/tokens/Wiretap E2E Goblin Art.png');
});
test('returns a path that loads as an image', async () => {
   // in the page: (await fetch(files[0])).status === 200 and the content type starts with image/
});
test('measures a walk from the user-data root', async (info) => {
   // find_files { path: '', name: 'wiretap-no-such-file' }; record visited, cut and the elapsed ms with
   // info.annotations.push({ type: 'find-files-walk', description: ... }); assert only visited <= 200
});
~~~

- [ ] **Step 4: Run the unit tests and see them fail**

Run: `npx vitest run tests/unit/browseFiles.test.js tests/unit/findFiles.test.js`
Expected: FAIL, both files, with "Failed to resolve import" naming `src/bridge/scripts/browseFiles.js` and
`src/bridge/scripts/findFiles.js`.

- [ ] **Step 5: Check the e2e spec compiles without running Foundry**

Run: `npx playwright test tests/e2e/fileTools.spec.js --list`
Expected: the five tests listed, no error.

- [ ] **Step 6: Commit** `git add tests/unit/browseFiles.test.js tests/unit/findFiles.test.js tests/e2e/fileFixture.js tests/e2e/fileTools.spec.js`,
  message `test: failing tests for browse_files and find_files`.

### T2: Scene view tests

Context: the owner asked to "move the ability to see the map into the core wiretap tools" (view option B: one renderer
in core; add-ons draw a layer on top). This task writes the failing tests for the renderer, `view_scene`,
`ctx.core.viewScene` / `viewNumbers` and the example plugin tool that draws on the view. Load skills
`wiretap:wiretap-scripts`, `wiretap:wiretap-markup` (the renderer's source), `wiretap:wiretap-plugin-api`,
`foundry-vtt:foundry-canvas`.

**Files:**
- Create: `tests/unit/viewPlan.test.js`, `tests/unit/viewNumbers.test.js`, `tests/unit/viewRender.test.js`,
  `tests/unit/viewScene.test.js`
- Modify: `tests/unit/examplePlugin.test.js`
- Create: `tests/e2e/viewScenes.js`, `tests/e2e/viewScene.spec.js`

**Interfaces:**
- Consumes (written in I2):
  - `src/bridge/view/plan.js`: `viewRegion(rect, canvasSize, gridSize, { area, region })` →
    `{ x, y, w, h }` (codes `ARGS_CONFLICT`, `REGION_INVALID`); `planView(region, factor = 1)` →
    `{ scale, width, height, imageWidth, imageHeight }`; constants `VIEW_MAX_SIDE` 1280, `MARGIN_TOP` 20,
    `MARGIN_LEFT` 44. Same rules as `Data/modules/wiretap-markup/src/view/plan.js` and its tests.
  - `src/bridge/view/numbers.js`: `viewNumbersOf(documents, kind)` → `{ label, id }[]` (pure ordering of the given
    on-level documents); `onLevel(document, kind, level, scene)` → boolean; `NUMBER_PREFIXES`
    `{ walls: 'w', tokens: 't', tiles: 'i', lights: 'l' }`.
  - `src/bridge/view/render.js`: `renderView(input, deps = DEFAULT_PHASES)` → `HTMLCanvasElement`, where `deps` is
    `{ drawBackground, drawTiles, drawOverlays, drawLattice }` and `input` is
    `{ document, target, region, plan, background, tiles, overlays, numbers, draw }`; `transformOf(region, plan)` →
    `ViewTransform`.
  - `src/bridge/view/overlays.js`: `drawWalls`, `drawTokens`, `drawTileOutlines`, `drawLights`, each
    `(context2d, items, transform, scene)` → void (the numbered overlays).
  - `DEFAULT_PHASES` of `render.js` is `{ drawBackground, drawTiles, drawOverlays, drawLattice }`; its `drawTiles`
    draws the tile images (the `tiles` argument), not the tile overlay.
  - `src/bridge/view/viewCore.js`: `viewScene(args, options = {}, deps)` → `ImageResult`
    (`src/bridge/scripts/imageResult.js`) whose text is `{ scene, level, region, scale, overlays, legend, legendCut? }`;
    `viewNumbers(scene, level, kind)`; `VIEW_TEXT_MAX_BYTES` 4000.
  - `src/bridge/scripts/viewDefinitions.js` `viewSceneDefinition`; `src/bridge/scripts/viewScene.js`
    `viewSceneHandler(args, ctx)` (calls `ctx.core.viewScene(args)`).
  - `examples/spell-text-plugin/areaTool.js`: `spellAreaTool` `{ definition, handler }`, listed as
    `wiretap-example-spells__spell_area`, `requires: 'dom'`, `mutates: false`; its handler calls
    `ctx.core.viewScene({ scene, region }, { draw })` and returns that result.
- Rules the tests pin: numbers per scene, level and kind in creation order, the scene collection's order (v14 placeables
  carry no `_stats`); walls, tiles and lights are on a level when their `levels` set is empty or holds the level id; a
  token is on a level when its `level` is the level id, or is null and the level is the scene's initial level; a tile is
  overhead when its `elevation` is at least the level's `elevation.top`; `tiles` argument `all` (default), `ground`,
  `none`; default overlays `['walls', 'tokens']`.

- [ ] **Step 1: Write `tests/unit/viewPlan.test.js`**

~~~js
const rect = { sceneX: 100, sceneY: 100, sceneWidth: 1000, sceneHeight: 800 };
const canvasSize = { width: 1200, height: 1000 };
it('whole is the scene rectangle without padding', () => {
   expect(viewRegion(rect, canvasSize, 100, { area: 'whole' })).toEqual({ x: 100, y: 100, w: 1000, h: 800 });
});
it('a quarter is half the rectangle plus one space, clipped to the canvas', () => {
   expect(viewRegion(rect, canvasSize, 100, { area: 'nw' })).toEqual({ x: 100, y: 100, w: 600, h: 500 });
   expect(viewRegion(rect, canvasSize, 100, { area: 'se' })).toEqual({ x: 500, y: 400, w: 600, h: 500 });
});
it('clips a region to the canvas and refuses an empty clip with REGION_INVALID', () => {});
it('refuses area and region together with ARGS_CONFLICT', () => {});
it('keeps the longest image side, margins included, at most 1,280 px', () => {});
~~~

- [ ] **Step 2: Write `tests/unit/viewNumbers.test.js`**

~~~js
it('numbers in creation order, then by id, with the kind prefix', () => {
   const walls = [doc('c', 3), doc('b', 1), doc('a', 1)];
   expect(viewNumbersOf(walls, 'walls')).toEqual([{ label: 'w1', id: 'a' }, { label: 'w2', id: 'b' }, { label: 'w3', id: 'c' }]);
});
it('keeps numbers when a document is created later', () => {});
it('uses t, i and l for tokens, tiles and lights', () => {});
it('puts a wall, tile or light on a level when its levels set is empty or holds the level', () => {});
it('puts a token on its level, and a token with no level on the initial level only', () => {});
it('viewNumbers refuses an unknown kind with ARGS_INVALID and an unknown scene with SCENE_NOT_FOUND', () => {});
~~~

- [ ] **Step 3: Write `tests/unit/viewRender.test.js`** (a fake 2D context records calls; `document.createElement`
  returns a fake canvas)

~~~js
it('draws background, tiles, overlays, the draw hook, then the lattice', async () => {
   const order = []; // each injected phase and the hook push their name
   await renderView({ ...input, draw: () => order.push('hook') }, phasesPushing(order));
   expect(order).toEqual(['background', 'tiles', 'overlays', 'hook', 'lattice']);
});
it('passes the hook a transform from scene coordinates to image pixels', async () => {
   // region { x: 100, y: 100, w: 1280, h: 640 } at scale 1
   expect(transform.toImage(100, 100)).toEqual([MARGIN_LEFT, MARGIN_TOP]);
   expect(transform.region).toEqual([100, 100, 1280, 640]);
});
it('draws overhead tiles see-through with a dashed outline', () => {
   // DEFAULT_PHASES.drawTiles with one ground and one overhead tile: globalAlpha 0.5 and a non-empty setLineDash for the overhead one only
});
it('marks a hidden token in its label and greys an off light', () => {
   // a token label contains '(hidden)'; the hidden light is drawn with strokeStyle '#808080'
});
it('appends nothing to the document', async () => { expect(document.body.children.length).toBe(before); });
~~~

- [ ] **Step 4: Write `tests/unit/viewScene.test.js`** (mocked scene, background image and canvas through
  `viewScene`'s `deps`)

~~~js
it('returns one PNG and { scene, level, region, scale, overlays, legend }', async () => {
   expect(result.images).toHaveLength(1); expect(result.images[0].mimeType).toBe('image/png');
   expect(Object.keys(text).sort()).toEqual(['legend', 'level', 'overlays', 'region', 'scale', 'scene']);
   expect(text.legend).toMatchObject({ w1: 'WALL0000000000A1', t1: 'TOKEN000000000A1' });
});
it('draws walls and tokens when overlays is not given', async () => { expect(text.overlays).toEqual(['walls', 'tokens']); });
it('cuts the legend past 4,000 bytes and says how many were left out', async () => {
   // 600 walls, 200 tokens
   expect(Buffer.byteLength(JSON.stringify(text))).toBeLessThanOrEqual(4000);
   expect(text.legendCut).toBeGreaterThan(0); expect(text.legend.w1).toBeDefined();
});
it('calls draw(context2d, transform) once, after the overlays and before the lattice', async () => {});
it('refuses as markup does: NO_BACKGROUND, BACKGROUND_TRANSFORMED, BACKGROUND_UNREADABLE', async () => {});
it('keeps the image within 1,280 px and 880,000 base64 characters, else VIEW_TOO_LARGE after 6 renders', async () => {});
it('declares view_scene with requires dom and mutates false', () => {});
~~~

- [ ] **Step 5: Add to `tests/unit/examplePlugin.test.js`**

~~~js
it('registers spell_area, which draws through ctx.core.viewScene and returns its result', async () => {
   // registerTool receives a definition named 'spell_area' with requires 'dom'; the handler calls
   // ctx.core.viewScene with a draw function and returns exactly the value viewScene resolved
});
~~~

- [ ] **Step 6: Write `tests/e2e/viewScenes.js` and `tests/e2e/viewScene.spec.js`**

`createViewScene(page)` creates and records (`recordDocument`) a prefixed Scene with background `ui/denim075.png`
(Foundry's own file, same origin) and two levels, using the level data shape of
`Data/modules/wiretap-markup/tests/e2e/scenes.js`; one wall with `levels: []`, one wall on level 2, a token of a
recorded prefixed Actor on level 1, a tile with texture `ui/denim075.png` and a light. The spec uses the gate sidecar
with only the human GM tab connected, so a pass also proves the DOM fallback of the router (T3).

~~~js
test('draws level 1 with every overlay and numbers each kind', async () => {
   // view_scene { scene, level: level1, overlays: ['walls', 'tokens', 'tiles', 'lights'] }
   expect(images).toHaveLength(1); expect(images[0].mimeType).toBe('image/png');
   expect(Object.keys(text.legend).sort()).toEqual(['i1', 'l1', 't1', 'w1']);
});
test('draws level 2 with the every-level wall and its own wall only', async () => {
   expect(Object.keys(text.legend).sort()).toEqual(['w1', 'w2']);
});
~~~

- [ ] **Step 7: Run and see them fail**

Run: `npx vitest run tests/unit/viewPlan.test.js tests/unit/viewNumbers.test.js tests/unit/viewRender.test.js tests/unit/viewScene.test.js tests/unit/examplePlugin.test.js`
Expected: the four new files FAIL with "Failed to resolve import" of their `src/bridge/view/` or `viewDefinitions.js`
module; in `examplePlugin.test.js` only the new test fails (no `spell_area` registered), the others pass.
Run: `npx playwright test tests/e2e/viewScene.spec.js --list` — Expected: two tests listed.

- [ ] **Step 8: Commit** the six files, message `test: failing tests for view_scene and the scene renderer`.

### T3: DOM route fallback tests

Context: the owner approved that `requires: 'dom'` tools fall back to a human GM tab when no agent endpoint is
connected ("Yes"; D25 edited). This task changes the router tests to the new rule. Load skills
`wiretap:wiretap-mcp-bridge` and `wiretap:wiretap-build-test`.

**Files:**
- Modify: `tests/unit/endpoints.test.js` (the dom tests near lines 1870 to 1980 and the "router dom option" block near
  line 2472)
- Modify: `tests/integration/scriptRegistry.test.js` (the dom tests near lines 316 to 390)

**Interfaces:**
- Consumes (written in I3): `DOM_ROUTE_ORDER` becomes `['agent', 'human']` in `server/endpoints.ts`; `noEndpoint(kind?,
  dom)` with no kind and `dom` true returns the text below; the object `invokeTool` resolves gains
  `kind: EndpointKind`, the kind of the endpoint that ran the call.

- [ ] **Step 1: Change the unit tests**

~~~js
it('falls back to a DOM-capable human tab for a dom script when no agent endpoint is connected', async () => {
   // only human 'h' (dom true) connected: the invoke goes to 'h'
});
it('routes a dom script to the agent endpoint first when both kinds are connected', async () => {}); // keep
it('names both kinds when no DOM-capable endpoint is connected', async () => {
   await expect(call).rejects.toMatchObject({ code: 'NO_ENDPOINT',
      message: 'No DOM-capable GM endpoint is connected: enable an agent, or open a GM tab in Foundry with Wiretap enabled.' });
});
it('resolves the kind of the endpoint that ran the tool', async () => { expect((await router.invokeTool(...)).kind).toBe('human'); });
// router dom option: a plain invoke with dom set falls back to a DOM-capable human endpoint too
~~~

Replace `'does not fall back from the agent to a human tab for a dom script'` by the first test above. Tests of a
session restricted to one kind (`?endpoint=human` / `agent`) keep their current expectations.

- [ ] **Step 2: Change the integration tests**: `'answers a dom script with only a human tab with a short error naming
  the agent kind'` becomes `'runs a dom script on the human tab when no agent endpoint is connected'`; the
  not-DOM-capable agent case expects the run on a connected DOM-capable human tab, and the new no-kind text when none is.

- [ ] **Step 3: Run and see them fail**

Run: `npx vitest run tests/unit/endpoints.test.js tests/integration/scriptRegistry.test.js`
Expected: only the changed and new tests FAIL (NO_ENDPOINT where a run is expected; `kind` undefined; old message
text); every other test passes.

- [ ] **Step 4: Commit** both files, message `test: dom tools fall back to a human GM tab`.

### T4: reset_fog tests

Context: the owner asked for fog reset in core, asked as a map delete (explored areas cannot be restored). This task
writes its failing tests. Load skills `wiretap:wiretap-write-approval`, `wiretap:wiretap-scripts`,
`foundry-vtt:foundry-canvas`.

**Files:**
- Create: `tests/unit/resetFog.test.js`, `tests/e2e/resetFog.spec.js`

**Interfaces:**
- Consumes (written in I4): `resetFog({ scene, reason, approval })` in `src/bridge/scripts/fog.js` →
  `{ uuid: string, reset: true }`; `resetFogDefinition` in `src/bridge/scripts/fogDefinitions.js` (name
  `reset_fog`, `requires: 'api'`, `mutates: true`, `scene` required, `reason` optional up to 500 characters);
  `resetFogHandler(args, ctx)` in `src/bridge/scripts/resetFog.js` (calls `ctx.core.resetFog(args)`).
- Existing (unchanged): `readPermission(area, action)`, `approveWrite(approval, { dryRun, reason }, prepare)`
  (`src/bridge/approvals/callApproval.js`), `needOf(document, area, action)` (`approvals/needs.js`),
  `permissionDenial(area, action)` (`shared/writePermissions.js`). Foundry: `game.socket.emit('resetFog', sceneId)`
  (`client/canvas/perception/fog.mjs:798`); the server deletes the scene's FogExploration documents and every client
  drops them on `resetFog` (`client/documents/collections/fog-explorations.mjs:21`).

- [ ] **Step 1: Write `tests/unit/resetFog.test.js`**

~~~js
it('sends resetFog for the scene under Always allow and acks its uuid', async () => {
   expect(await resetFog({ scene: 'SCENE00000000001', approval })).toEqual({ uuid: 'Scene.SCENE00000000001', reset: true });
   expect(game.socket.emit).toHaveBeenCalledWith('resetFog', 'SCENE00000000001');
});
it('asks under maps delete when the permission is ask, and sends nothing on a deny', async () => {
   // approval.ask rejects with code APPROVAL_DENIED; the asked need key is 'maps.delete'
   await expect(call).rejects.toMatchObject({ code: 'APPROVAL_DENIED' }); expect(game.socket.emit).not.toHaveBeenCalled();
});
it('refuses under Always deny with GATE_DENIED naming mapDeletes, without asking', async () => {
   await expect(call).rejects.toMatchObject({ code: 'GATE_DENIED', message: permissionDenial('maps', 'delete') });
});
it('stops without sending once the call is cancelled', async () => {});
it('refuses an unknown scene with SCENE_NOT_FOUND and a reason over 500 characters with ARGS_INVALID', async () => {});
it('declares reset_fog with mutates true, requires api and scene required', () => {});
~~~

- [ ] **Step 2: Write `tests/e2e/resetFog.spec.js`** (gate sidecar, GM login, MCP client as in
  `tests/e2e/writeApproval.spec.js`; permissions through `setPermissions` / `recordGateSettings` /
  `restoreGateSettings` of `tests/e2e/gates.js`; a recorded prefixed Scene). Before each test it creates one
  FogExploration for the GM on the scene: `FogExploration.create({ scene: id, user: game.user.id, explored: PNG_1x1 })`
  with a 1x1 PNG data URI. Each test's `finally` sends `game.socket.emit('resetFog', id)` from the page so no fog is
  left behind.

~~~js
test('Ask: the window lists Maps delete with the reason, Approve this request resets the fog', async () => {
   // expect.poll (timeout 1000) on game.collections.get('FogExploration').filter((f) => f.scene === id).length → 0
});
test('Always deny: GATE_DENIED naming mapDeletes, no window, the fog stays', async () => {});
~~~

- [ ] **Step 3: Run and see them fail**

Run: `npx vitest run tests/unit/resetFog.test.js` — Expected: FAIL, "Failed to resolve import" of
`src/bridge/scripts/fog.js`.
Run: `npx playwright test tests/e2e/resetFog.spec.js --list` — Expected: two tests listed.

- [ ] **Step 4: Commit** both files, message `test: failing tests for reset_fog`.

### T5: Write log sidecar tests

Context: the owner chose write log option B: a sidecar file with one line per mutating call, read in a Foundry window.
This task writes the failing tests for the sidecar side and moves every test server start onto a scratch log folder, so
no test writes the real module's `.wiretap/write-log.jsonl`. Load skills `wiretap:wiretap-mcp-bridge`,
`wiretap:wiretap-mcp-sessions`, `wiretap:wiretap-sidecar`, `wiretap:wiretap-build-test`.

**Files:**
- Create: `tests/unit/writeLog.test.js`, `tests/integration/writeLog.test.js`
- Modify: `tests/unit/noPermanentDelete.test.js` (allow-list gains `server/writeLog.ts`),
  `tests/unit/e2eSidecarStore.test.js`
- Modify (harness): every test file or helper that calls `createWiretapServer`: `tests/integration/{agentRunner,
  backupPieces, endpointHealth, endpointRouting, gateState, mcpSessions, originValidation, resultHandles,
  serverDispose, serverModes, serverStartup, terminal, terminalConnectionDrop}.test.js`,
  `tests/integration/mcpHarness.js`, `tests/unit/contextBudgetHarness.js` and `tests/unit/mcp.test.js` where they
  call it, and `tests/e2e/{agentSidecar,fullSidecar,gateSidecar}.mjs` (confirm the list with
  `rg -l "createWiretapServer\(" tests`; edit exactly the files it prints).

**Interfaces:**
- Consumes (written in I5), `server/writeLog.ts`:

~~~ts
export const WRITE_LOG_FILE_NAME = 'write-log.jsonl';      // inside <root>/.wiretap/
export const WRITE_LOG_ROTATE_BYTES = 5_000_000;
export const WRITE_LOG_UUIDS_MAX = 20;
export const WRITE_LOG_PATHS_MAX = 20;
export const WRITE_LOG_READ_DEFAULT = 50;
export const WRITE_LOG_READ_MAX = 200;
export interface WriteLogEntry { time: string; tool: string; endpoint: 'human' | 'agent' | null; session: string | null;
   uuids: string[]; uuidCount: number; paths: string[]; pathCount: number; code: string; dryRun?: true }
export interface WriteLogOptions { root?: string; rotateBytes?: number; now?: () => number;
   trash?: (file: string) => Promise<void>; log?: (line: string) => void }
export interface WriteLogQuery { tool?: string; uuid?: string; limit?: number; cursor?: string }
export interface WriteLogPage { entries: WriteLogEntry[]; nextCursor?: string }
export interface WriteLog { append(entry: Omit<WriteLogEntry, 'time'>): Promise<void>; read(query: WriteLogQuery): Promise<WriteLogPage> }
export function createWriteLog(options?: WriteLogOptions): WriteLog;
export function entryOf(tool: string, outcome: { result?: unknown; code: string; dryRun?: boolean },
   call: { endpoint: 'human' | 'agent' | null; session: string | null }): Omit<WriteLogEntry, 'time'>;
~~~

- `createWiretapServer(port, mcpPort, mode, options)` gains `options.writeLog?: WriteLogOptions`; `code` is `'OK'` for
  a call that succeeded, else the error code that ended it. Uuids come from every string under a key `uuid` in the ack
  and the first item of each array row under a key `rows` (the delete preview); paths from every string in an array
  under a key `changed`. `time` is ISO 8601 from `now()`. Read: newest first, `tool` exact, `uuid` matches an entry
  whose `uuids` hold it; the cursor is opaque.
- Protocol (written in I5): `BRIDGE_WRITE_LOG = 'bridge:writeLog'` in `shared/protocol.js`, client to sidecar with an
  ack: payload `WriteLogQuery`; ack `{ ok: true, page: WriteLogPage }`, or `{ ok: false, code: 'NOT_GM' }` for a socket
  that is not a registered GM endpoint, or `{ ok: false, code: 'ARGS_INVALID' }`.

- [ ] **Step 1: Write `tests/unit/writeLog.test.js`** (scratch roots under `test/tmp/`; `trash` injected as a
  `vi.fn`)

~~~js
it('appends one JSON line with exactly the entry fields', async () => {
   expect(Object.keys(line).sort()).toEqual(['code', 'endpoint', 'pathCount', 'paths', 'session', 'time', 'tool', 'uuidCount', 'uuids']);
});
it('never writes document values', () => {
   // ack { created: [{ uuid: 'Actor.A', name: 'MOCK_NAME_A' }] } → the line text holds no 'MOCK_NAME_A'
});
it('reads uuids from uuid keys and delete preview rows, paths from changed arrays', () => {});
it('caps uuids and paths at 20 each and counts all', () => { /* 45 uuids → uuids.length 20, uuidCount 45 */ });
it('sets dryRun only for a dry run', () => {});
it('moves a full file to the recycle bin through trash and starts a new one', async () => {
   // rotateBytes 300: the append that would pass it calls trash once with <root>/.wiretap/write-log.jsonl first
});
it('reads newest first, filters by tool and by uuid, and pages with a cursor', async () => {});
it('reads 50 entries by default and at most 200', async () => {});
it('an unwritable log never fails the call and logs one warning', async () => {
   // root/.wiretap is a file: append resolves; options.log called once with a line matching /write log/
});
~~~

- [ ] **Step 2: Write `tests/integration/writeLog.test.js`** (real sidecar through `tests/integration/mcpHarness.js`
  with a fake GM endpoint and an MCP SDK client; scratch log root)

~~~js
it('logs a mutating registry tool with the endpoint kind, the session and the ack uuids', async () => {
   expect(entry).toMatchObject({ tool: 'create_documents', endpoint: 'human', code: 'OK', uuids: ['Actor.MOCKACTOR0000001'] });
   expect(typeof entry.session).toBe('string');
});
it('does not log a tool whose definition says mutates false', async () => {});
it('logs a refused call with GATE_DENIED and a failed call with OP_FAILED', async () => {});
it('logs a batch as one line', async () => {});
it('logs restore_backup, delete_backup and save_script with endpoint null', async () => {});
it('answers bridge:writeLog for a registered GM endpoint, newest first', async () => {});
it('refuses bridge:writeLog from a socket that is not a registered GM endpoint with NOT_GM', async () => {});
~~~

- [ ] **Step 3: Harness edits**: in every file the `rg` command prints, pass `writeLog: { root: <the scratch root
  that call already gives agentScripts> }` beside `agentScripts`. In `tests/unit/e2eSidecarStore.test.js` add
  `it('each e2e launcher passes writeLog with a scratch root')` asserting the same of `writeLog` as the file asserts of
  `agentScripts`. In `tests/unit/noPermanentDelete.test.js` add `server/writeLog.ts` to the files allowed to import
  `trash`.

- [ ] **Step 4: Run and see them fail**

Run: `npx vitest run tests/unit/writeLog.test.js tests/integration/writeLog.test.js tests/unit/e2eSidecarStore.test.js tests/unit/noPermanentDelete.test.js`
Expected: `writeLog.test.js` (unit) FAILS with "Failed to resolve import" of `server/writeLog.ts`; the integration file
FAILS (no log file is written; `bridge:writeLog` gets no ack); `e2eSidecarStore.test.js` and
`noPermanentDelete.test.js` PASS (harness and allow-list edits cannot fail before the work; this is the one expected
exception to the red rule, reported as such).
Run: `npx vitest run tests/integration` — Expected: every file other than `writeLog.test.js` passes as before (the new
option is ignored until I5).

- [ ] **Step 5: Commit** every file above, message `test: failing tests for the sidecar write log; scratch log roots`.

### T6: Write log window tests

Context: the write log is read in a Foundry window "Wiretap write log", opened from a GM-only button in the module
settings: newest first, filter by tool and by document, each uuid a link that opens the document, paging bounded. This
task writes its failing tests. Load skills `wiretap:wiretap-client`, `web-ui:svelte-5`, `foundry-vtt:foundry-svelte`.

**Files:**
- Create: `tests/unit/writeLogRequest.test.js`, `tests/unit/WriteLogView.test.js`, `tests/unit/WriteLogApp.test.js`,
  `tests/unit/writeLogMenu.test.js`, `tests/e2e/writeLog.spec.js`
- Modify: `tests/unit/OnceInit.test.js` (one new test)

**Interfaces:**
- Consumes (written in I6):
  - `src/bridge/writeLogRequest.js`: `setWriteLogSocket(socket)`; `readWriteLog(query)` →
    `Promise<WriteLogPage>`, emitting `BRIDGE_WRITE_LOG` with `socket.timeout(WRITE_LOG_REQUEST_MS).emitWithAck`
    (`WRITE_LOG_REQUEST_MS` 5000); it rejects with an `Error` whose `code` is `'NOT_CONNECTED'` without a connected
    socket, or the ack's `code` on a refusal.
  - `src/components/WriteLog.svelte` props `{ read, openUuid }` (`read(query) => Promise<WriteLogPage>`,
    `openUuid(uuid) => void`).
  - `src/apps/WriteLogApp.js` `WriteLogApp` (ApplicationV2 mounting `WriteLog.svelte` as `SkillReviewApp` does).
  - `src/settings/writeLogMenu.js` `registerWriteLogMenu()`: `game.settings.registerMenu('wiretap', 'writeLog',
    { name: 'WIRETAP.WriteLog.MenuName', label: 'WIRETAP.WriteLog.MenuLabel', hint: 'WIRETAP.WriteLog.MenuHint',
    icon: 'fa-solid fa-list', type: WriteLogApp, restricted: true })`, called from `onceInit`.
  - Lang keys under `WIRETAP.WriteLog`: `Title`, `MenuName`, `MenuLabel`, `MenuHint`, `FilterTool`,
    `FilterDocument`, `LoadMore`, `Empty`, `NotConnected`.
  - `BRIDGE_WRITE_LOG` and the `WriteLogPage` shape: see T5.

- [ ] **Step 1: Write the unit tests** (Svelte through `@testing-library/svelte` as `tests/unit/WriteApproval.test.js`
  does)

~~~js
// writeLogRequest.test.js
it('emits bridge:writeLog with the query and resolves the page', async () => {});
it('rejects with NOT_CONNECTED when no socket is connected', async () => {
   await expect(readWriteLog({})).rejects.toMatchObject({ code: 'NOT_CONNECTED' });
});
it('rejects with the code of a refusal ack', async () => { /* ack { ok: false, code: 'NOT_GM' } */ });
// WriteLogView.test.js
it('lists the entries in the order read returns them, with time, tool, code and paths', async () => {});
it('renders each uuid as a link that calls openUuid', async () => {});
it('reads again with { tool, uuid } when a filter is applied', async () => {});
it('Load more reads with nextCursor and appends the entries', async () => {});
it('shows the not-connected text when read rejects with NOT_CONNECTED', async () => {});
// WriteLogApp.test.js: mounts WriteLog with read and openUuid on first render and unmounts on close
// writeLogMenu.test.js
it('registers the write log menu for GMs only', () => {
   expect(registerMenu).toHaveBeenCalledWith('wiretap', 'writeLog', expect.objectContaining({ restricted: true, type: WriteLogApp }));
});
// OnceInit.test.js
it('registers the write log menu', () => { onceInit(); expect(menus.has('writeLog')).toBe(true); });
~~~

- [ ] **Step 2: Write `tests/e2e/writeLog.spec.js`** (gate sidecar, GM login, MCP client; `worldChanges` set to
  allow through `tests/e2e/gates.js`)

~~~js
test('the write log window lists a write and its uuid opens the document', async () => {
   // create_documents one prefixed Actor (recorded); in the page: new (game.settings.menus.get('wiretap.writeLog').type)().render(true)
   // the first row shows create_documents and a link with the Actor's uuid; clicking it renders the Actor's sheet
});
~~~

- [ ] **Step 3: Run and see them fail**

Run: `npx vitest run tests/unit/writeLogRequest.test.js tests/unit/WriteLogView.test.js tests/unit/WriteLogApp.test.js tests/unit/writeLogMenu.test.js tests/unit/OnceInit.test.js`
Expected: the four new files FAIL with "Failed to resolve import"; in `OnceInit.test.js` only the new test fails.
Run: `npx playwright test tests/e2e/writeLog.spec.js --list` — Expected: one test listed.

- [ ] **Step 4: Commit** the six files, message `test: failing tests for the write log window`.

### T7: Central query guard tests

Context: the owner asked for one central GM check on every browser-to-browser request (`CONFIG.queries` handler)
Wiretap or an add-on registers, with a test that proves every registered one refuses a non-GM. Add-ons register
through a new plugin API call, `api.registerQuery`. Load skills `wiretap:wiretap-gameplay` (owns `sheetQuery.js`),
`wiretap:wiretap-plugin-api`, `wiretap:wiretap-client`.

**Files:**
- Create: `tests/unit/queryGuard.test.js`
- Modify: `tests/unit/sheetQuery.test.js`, `tests/unit/pluginApi.test.js`

**Interfaces:**
- Consumes (written in I7):
  - `src/bridge/queryGuard.js`: `QUERY_DENIED`; `guardQuery(handler)` returns `async (data, context) => ...` that
    answers `{ ok: false, code: 'QUERY_DENIED', message: 'Only a GM may send this request.' }` without calling
    `handler` when `context?.user?.isGM !== true` (a missing user too), else returns `handler(data, context)`;
    `registerQuery(name, handler)` throws a `TypeError` for a name that does not start `wiretap.`, else sets
    `CONFIG.queries[name] = guardQuery(handler)`.
  - `registerSheetQueries()` registers through `registerQuery`; the sheet handlers keep their OBSERVER check
    (`SHEET_DENIED`) and no longer check the sender.
  - `pluginApi.registerQuery({ moduleId, name, handler })` → `{ ok: true, name: 'wiretap.<moduleId>__<name>' }` or
    `{ ok: false, reason }`; the same module id, active-module and short-name checks and texts as `registerTool`
    (`name is your query's short name: ...` in place of "tool's"); a repeat name is refused with
    `name "<full name>" is already registered: choose another query name`; registered on every client.

- [ ] **Step 1: Write `tests/unit/queryGuard.test.js`**

~~~js
it('refuses a sender who is not a GM, or no sender, without running the handler', async () => {
   const handler = vi.fn(); const guarded = guardQuery(handler);
   expect(await guarded({}, { user: { isGM: false } })).toEqual({ ok: false, code: 'QUERY_DENIED', message: 'Only a GM may send this request.' });
   expect(await guarded({}, {})).toMatchObject({ code: 'QUERY_DENIED' }); expect(handler).not.toHaveBeenCalled();
});
it('runs the handler for a GM sender', async () => {});
it('refuses a name outside the wiretap namespace', () => { expect(() => registerQuery('other.q', vi.fn())).toThrow(TypeError); });
it('every wiretap query in CONFIG.queries refuses a non-GM', async () => {
   registerSheetQueries(); pluginApi.registerQuery({ moduleId: 'mock-module', name: 'ping', handler: vi.fn() });
   const names = Object.keys(CONFIG.queries).filter((name) => name.startsWith('wiretap.'));
   expect(names.length).toBeGreaterThanOrEqual(3);
   for (const name of names) {
      expect(await CONFIG.queries[name]({}, { user: { isGM: false } })).toMatchObject({ ok: false, code: 'QUERY_DENIED' });
   }
});
it('only queryGuard.js assigns CONFIG.queries in src', () => {
   // scan every file under src/ for the text 'CONFIG.queries[' followed by '] =' and expect the list to be ['src/bridge/queryGuard.js']
});
~~~

- [ ] **Step 2: Change `tests/unit/sheetQuery.test.js`**: the two non-GM tests and the no-sender test call
  `CONFIG.queries[OPEN_SHEET_QUERY]` / `[CLOSE_SHEET_QUERY]` after `registerSheetQueries()` and expect
  `code: 'QUERY_DENIED'`; the other tests are unchanged.

- [ ] **Step 3: Add to `tests/unit/pluginApi.test.js`**

~~~js
it('registerQuery registers wiretap.<moduleId>__<name> behind the GM check', async () => {});
it('registerQuery refuses an inactive module, a prefixed short name, a bad name and a repeat with the registerTool texts', () => {});
it('registerQuery never throws and refuses a call that is not one object', () => {});
~~~

- [ ] **Step 4: Run and see them fail**

Run: `npx vitest run tests/unit/queryGuard.test.js tests/unit/sheetQuery.test.js tests/unit/pluginApi.test.js`
Expected: `queryGuard.test.js` FAILS with "Failed to resolve import" of `src/bridge/queryGuard.js`; in the other two
only the changed and new tests fail (`SHEET_DENIED` where `QUERY_DENIED` is expected; `registerQuery` is not a
function).

- [ ] **Step 5: Commit** the three files, message `test: failing tests for the central query guard`.

### T8: GM-only tab tests

Context: the owner asked that "anything not GM-only must become GM-only": the Wiretap sidebar tab and its terminal
exist only for GM users. Foundry knows the user only after `init` (users are set up before the `setup` hook, the
sidebar is built after it), so the tab moves from `onceInit` into a new `onceSetup`. This task writes the failing
tests. Load skills `wiretap:wiretap-client`, `foundry-vtt:foundry-hooks`.

**Files:**
- Create: `tests/unit/OnceSetup.test.js`, `tests/e2e/gmOnlyTab.spec.js`
- Modify: `tests/unit/OnceInit.test.js` (after T6 has landed: T6 also adds a test there)

**Interfaces:**
- Consumes (written in I8): `onceSetup()` in `src/hooks/OnceSetup.js`, run by `Hooks.once('setup', onceSetup)` in
  `src/index.js`: when `game.user?.isGM === true` and `foundry.applications.sidebar` exists it sets
  `CONFIG.ui.wiretap = WiretapSidebarTab` and `Sidebar.TABS.wiretap = { tooltip: 'WIRETAP.SidebarTab', icon:
  'fa-solid fa-user-secret' }` (the values `onceInit` sets today); otherwise it adds nothing. `onceInit` no longer adds
  the tab.

- [ ] **Step 1: Write the unit tests**

~~~js
// OnceSetup.test.js
it('adds the Wiretap tab for a GM user', () => {
   game.user = { isGM: true }; onceSetup();
   expect(CONFIG.ui.wiretap).toBe(WiretapSidebarTab); expect(Sidebar.TABS.wiretap).toEqual({ tooltip: 'WIRETAP.SidebarTab', icon: 'fa-solid fa-user-secret' });
});
it('adds nothing for a user whose isGM is false', () => {});
it('adds nothing when game.user is null', () => {});
// OnceInit.test.js
it('does not add the sidebar tab at init', () => { onceInit(); expect(CONFIG.ui.wiretap).toBeUndefined(); expect(Sidebar.TABS.wiretap).toBeUndefined(); });
~~~

- [ ] **Step 2: Write `tests/e2e/gmOnlyTab.spec.js`**: as the GM, create and record a prefixed Player user
  (`User.create({ name: E2E_PREFIX + 'Player', role: CONST.USER_ROLES.PLAYER })`, no password); in a second browser
  context log in as that user (`login(page, name)`).

~~~js
test('a player sees no Wiretap tab and has no tab class', async () => {
   await expect(playerPage.locator('#sidebar nav.tabs [data-tab="wiretap"]')).toHaveCount(0);
   expect(await playerPage.evaluate(() => CONFIG.ui.wiretap)).toBeUndefined();
});
test('the GM still sees the Wiretap tab', async () => {});
~~~

- [ ] **Step 3: Run and see them fail**

Run: `npx vitest run tests/unit/OnceSetup.test.js tests/unit/OnceInit.test.js`
Expected: `OnceSetup.test.js` FAILS with "Failed to resolve import" of `src/hooks/OnceSetup.js`; in
`OnceInit.test.js` the new tab test fails (the tab is still added) and T6's menu test fails; all others pass.
Run: `npx playwright test tests/e2e/gmOnlyTab.spec.js --list` — Expected: two tests listed.

- [ ] **Step 4: Commit** the three files, message `test: failing tests for the GM-only tab`.

### T9: _stats refusal tests

Context: owner decision 2 ("B"): agent writes to `_stats` (Foundry's bookkeeping) are refused at any depth: top level,
embedded data inside a create, dotted update paths and values; code `STATS_READ_ONLY`. Copies by uuid and backup
restores build their data inside Wiretap and are not affected. This task writes the failing tests. Load skills
`wiretap:wiretap-write-guard`, `wiretap:wiretap-writes`.

**Files:**
- Create: `tests/unit/statsGuard.test.js`
- Modify: any existing unit test that gives agent data holding `_stats` to `create_documents` (data route),
  `update_documents`, `replace_document` or `batch` and expects it written or silently dropped: find them with
  `rg -n "_stats" tests/unit` and read each hit (`writeCopy.test.js`, backup and mock helpers are not agent data and
  stay as they are). Name each changed test in your report.

**Interfaces:**
- Consumes (written in I9): the `WriteIntent` of `guardWrite(intent)` (`src/bridge/scripts/writeGuard.js`) gains
  `agentData?: boolean`; when true, any key segment `_stats` at any depth of `values`, of a dotted key or of a
  patch path is refused with `ScriptError('STATS_READ_ONLY', "_stats is Foundry's bookkeeping and cannot be written;
  remove _stats from the data.")`, before any gate, on a dry run too. Callers: `createDocuments` passes
  `agentData: true` unless the call is a `fromUuids` copy; `prepareUpdates` always `true`; `prepareReplace`
  `false` (its top-level `_stats` is dropped before the guard, as today); the batch planner (`src/bridge/scripts/writeBatch.js`) `true` for its creates and updates.

- [ ] **Step 1: Write `tests/unit/statsGuard.test.js`** over the mock write world (`tests/unit/mockWriteWorld.js`,
  `tests/unit/writePermissionsFixture.js` `ALLOW_WRITES`), building calls in the shapes the existing write tests use

~~~js
it('refuses create data with a top-level _stats', async () => { await expect(create).rejects.toMatchObject({ code: 'STATS_READ_ONLY' }); });
it('refuses _stats inside embedded create data', async () => {});
it('refuses an update path starting _stats and an update value holding _stats at any depth', async () => {});
it('drops a top-level _stats from replace data without writing it', async () => {
   /* the replace succeeds and the document's _stats is unchanged */
});
it('refuses _stats in batch creates and updates, on a dry run too', async () => {});
it('lets a fromUuids copy carry _stats.compendiumSource', async () => {});
it('lets a backup restore carry _stats', async () => { /* prepareReplace({ ..., restore: true }) and the restore create */ });
~~~

- [ ] **Step 2: Change the existing tests found in Files** to expect `STATS_READ_ONLY`.

- [ ] **Step 3: Run and see them fail**

Run: `npx vitest run tests/unit/statsGuard.test.js` plus each changed file
Expected: the refusal tests FAIL (the call resolves, nothing refused); the copy and restore tests PASS (they pin
behaviour that must stay; reported as the expected exception).

- [ ] **Step 4: Commit**, message `test: failing tests for the _stats refusal`.

### T10: Definition and schema warning tests

Context: the owner: "We shouldn't have a limit on tool definitions. At most a warning", and of the other size and
complexity rules "Warnings not limits. We don't tell other people that they have to follow our own best practices."
Every rule that refuses a shipped, plugin or agent-saved definition or schema for its size or complexity becomes one
warning line. A schema the converter cannot walk at all stays refused, because the sidecar must keep running. This task
writes the failing tests. Load skills `wiretap:wiretap-plugin-api` (the three check groups and their texts),
`wiretap:wiretap-mcp-sessions`, `wiretap:wiretap-scripts`, `wiretap:wiretap-agent-scripts`.

**Files:**
- Modify: `tests/unit/scripts.test.js`, `tests/unit/scriptRegistry.test.js`, `tests/unit/toolRegistry.test.js`,
  `tests/unit/toolRegistry.logs.test.js`, `tests/unit/schemaValidate.test.js`, `tests/unit/budgets.test.js`
- Modify: `tests/unit/agentScriptTools.test.js` and `tests/unit/agentScripts.test.js` only where they expect a size
  or complexity refusal of a saved script (find with `rg -n "800|guideline|over the" tests/unit/agentScript*`)

**Interfaces:**
- Consumes (written in I10): `validateScriptDefinition(input, source)` (`shared/scripts.js`) returns
  `{ ok: true, definition, warnings }` for every source where today only `'plugin'` gets warnings, with the existing
  plugin warning texts (version, semver, W2/W3 description, W4 `result.budgetBytes` clamped to 16000, handleArgs); the
  client registry and `sanitizeTool` / `listTool` (`server/toolRegistry.ts`) warn W5
  `listed definition is <n> bytes, over the 800-byte guideline` for every source; the schema guidelines S1 to S9
  (including S7 no `maxItems` and S8) warn for every source; depth over `SCHEMA_PLUGIN_DEPTH_MAX` (32) warns
  `schema nests <n> levels deep, over the 32-level server guideline` and expanded nodes over
  `SCHEMA_EXPANDED_NODES_MAX` (60,000) warn `schema expands to <n> nodes, over the 60000-node server guideline`, on
  both the client (`shared/schemaValidate.js`) and the sidecar; a schema whose walk exhausts the call stack is refused
  for that tool only, reason `the schema could not be processed: it nests deeper than this process can walk`.
  `shared/budgets.js`: `DEFINITION_MAX_BYTES`, `DESCRIPTION_MAX_CHARS`, `SCRIPT_VERSION_MAX_CHARS`,
  `SCHEMA_ARRAY_ITEMS_MAX` and `IMAGE_DATA_MAX_BYTES` become `BUDGET_SEVERITY.WARN`; `MCP_BODY_MAX_BYTES` stays
  `HARD`. Kept refusals (needed to work): names, name length (32 shipped, 50 plugin), the keyword set, property names,
  non-negative bounds, `requires`, `mutates`, `handler`.

- [ ] **Step 1: Change the tests that expect a size or complexity refusal of a shipped or agent definition to expect
  acceptance plus the warning line**, for example:

~~~js
it('accepts a shipped description over 240 characters with one warning', () => {
   const out = validateScriptDefinition(definitionWith({ description: 'd'.repeat(241) }), 'shipped');
   expect(out.ok).toBe(true); expect(out.warnings).toContain('description is 241 characters, over the 240-character guideline');
});
it('clamps a shipped result.budgetBytes of 20000 to 16000 with a warning', () => {});
it('registers a shipped definition listed at 900 bytes and logs the guideline warning', () => {
   // registry.log receives 'Wiretap | script registry warning for "<name>": listed definition is <n> bytes, over the 800-byte guideline'
});
it('lists a shipped tool whose array has no maxItems, with the S7 warning', () => {});
it('lists a tool whose schema nests 40 levels and one of 70,000 expanded nodes, each with its warning', () => {});
it('refuses only a schema too deep to walk and keeps the rest of the push', () => {
   // sanitizeRegistry with three tools, one nested 20,000 levels: two listed, the deep one refused with the reason above
});
it('refuses a schema too deep to walk', () => { /* client compileSchema / registry.register, same reason */ });
it('marks the five rules WARN and keeps MCP_BODY_MAX_BYTES HARD', () => {});
~~~

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run tests/unit/scripts.test.js tests/unit/scriptRegistry.test.js tests/unit/toolRegistry.test.js tests/unit/toolRegistry.logs.test.js tests/unit/schemaValidate.test.js tests/unit/budgets.test.js tests/unit/agentScriptTools.test.js tests/unit/agentScripts.test.js`
Expected: the changed and new tests FAIL (`ok: false` / refused where acceptance is expected; the deep schema crashes
or is refused for depth 32 instead of the new reason); all others pass.

- [ ] **Step 3: Commit**, message `test: size and complexity rules are warnings`.

### T11: Result, image and context budget tests

Context: the same owner ruling as T10, for results and images, plus the kept limits: the 900,000 B result bound and the
1,048,576 B MCP body cap stay, and their texts name the connection limit (Socket.IO messages of at most 1,000,000 B),
not a best practice. The context budget test reports definition sizes instead of failing, and reports the four new
tools. Load skills `wiretap:wiretap-mcp-bridge`, `wiretap:wiretap-mcp-sessions`, `wiretap:wiretap-build-test` (read its
`references/context-budget-test.md`).

**Files:**
- Modify: `tests/unit/callTool.test.js`, `tests/unit/resultBudget.test.js`, `tests/unit/contextBudget.test.js`,
  `tests/unit/scriptFixtures.js`
- Modify: the test file that pins the 413 answer to an MCP body over 1,048,576 B (find with
  `rg -ln "1048576|1_048_576|413" tests`; if it is a file T5 edits, this task runs after T5 lands)

**Interfaces:**
- Consumes (written in I11): `callTool` (`src/bridge/scripts/callTool.js`) no longer refuses an image for its data size
  (it logs `image data is <n> characters, over the 1000000-character guideline` through the registry log); the PNG
  format checks stay refusals (`IMAGE_LIMIT`); `RESULT_TOO_LARGE` text is
  `The script result is over 900000 bytes; one Socket.IO message to the sidecar carries at most 1000000 bytes.`;
  `server/resultBudget.ts` turns its image data-size refusal into a warning the same way its 1,280 px warning works;
  the 413 JSON-RPC message is `The request body is over 1048576 bytes; a call travels to the GM in one Socket.IO
  message of at most 1000000 bytes.`
- `tests/unit/scriptFixtures.js` imports definitions by relative path; add `../../src/bridge/scripts/fileDefinitions.js`,
  `viewDefinitions.js` and `fogDefinitions.js` (I1, I2, I4).

- [ ] **Step 1: Change and add tests**

~~~js
it('refuses an image over 1,000,000 characters as RESULT_TOO_LARGE naming the connection limit, not IMAGE_LIMIT', async () => {
   await expect(call).rejects.toMatchObject({ code: 'RESULT_TOO_LARGE',
      message: 'The script result is over 900000 bytes; one Socket.IO message to the sidecar carries at most 1000000 bytes.' });
});
it('warns, not refuses, for image data over the guideline on the sidecar', () => {});
it('answers a body over 1,048,576 bytes with 413 naming the connection limit', async () => {});
// contextBudget.test.js: the description, definition-size and registry-size tests become reports
it('reports a description over 240 characters as a warning line and passes', () => {});
it('reports a definition over 800 bytes and passes', () => {});
it('reports the listed size of browse_files, find_files, view_scene and reset_fog', () => {
   // the reported lines name each of the four tools
});
~~~

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run tests/unit/callTool.test.js tests/unit/resultBudget.test.js tests/unit/contextBudget.test.js` plus
the 413 file
Expected: the changed tests FAIL on the old codes and texts; `contextBudget.test.js` FAILS as a whole with "Failed to
resolve import" of the three new definition files, and so does every other test file that imports
`scriptFixtures.js` (list them in your report).

- [ ] **Step 3: Commit**, message `test: result and image sizes warn; kept limits name the connection`.

### T12: e2e sweep test

Context: the owner answered the open sweep question: an unrecorded prefixed Assistant user is reported, never deleted
("I recommend reporting only"). This task changes the unit test of the e2e running list. Load skill
`wiretap:wiretap-build-test`.

**Files:**
- Modify: `tests/unit/e2eRegistry.test.js` (the test `'tears down a prefixed Assistant user'` near line 790)

**Interfaces:**
- Consumes (written in I12): `sweepPrefixed` in `tests/e2e/registryCore.js` treats an unrecorded prefixed `User` whose
  `role >= CONST.USER_ROLES.ASSISTANT` (3) as a violation, like a Gamemaster; `sweepUnrecorded` then throws
  `e2e sweep refuses to delete: User ...` and deletes nothing. A recorded prefixed Assistant is still torn down; an
  unrecorded prefixed Player or Trusted user is still swept.

- [ ] **Step 1: Split the test**

~~~js
it('tears down a recorded prefixed Assistant user', async () => { /* as today, without the sweep line */ });
it('reports an unrecorded prefixed Assistant user and deletes nothing', async () => {
   addDocument('User', 2, { isGM: true, role: 3 });
   await expect(sweepUnrecorded(page)).rejects.toThrow(/refuses to delete: User/); expect(documents.size).toBe(1);
});
it('still sweeps an unrecorded prefixed Player user', async () => {});
~~~

- [ ] **Step 2: Run and see it fail**

Run: `npx vitest run tests/unit/e2eRegistry.test.js`
Expected: `'reports an unrecorded prefixed Assistant user and deletes nothing'` FAILS (the sweep deletes it); every
other test passes.

- [ ] **Step 3: Commit**, message `test: the e2e sweep reports an unrecorded Assistant user`.

### T13: Registration tests

Context: the four new tools must be shipped scripts, `ctx.core` must offer `viewScene`, `viewNumbers` and
`resetFog` to add-ons, and `resetFog` through `ctx.core` must be judged by the calling tool's write approval. This task
writes the failing tests. Load skills `wiretap:wiretap-scripts`, `wiretap:wiretap-write-approval`.

**Files:**
- Create: `tests/unit/shippedScriptList.test.js`
- Modify: `tests/unit/scriptCore.test.js`
- Modify: any test that pins the number or the full list of shipped scripts or listed tools (find with
  `rg -n "SHIPPED_SCRIPTS|toHaveLength\(16\)|24 tools" tests` and read each hit); name each in your report

**Interfaces:**
- Consumes (written in I13): `SHIPPED_SCRIPTS` (`src/bridge/scripts/index.js`) gains `browse_files`, `find_files`,
  `view_scene`, `reset_fog`; `scriptCore` (`src/bridge/scripts/core.js`) gains `viewScene` and `viewNumbers` (from
  `src/bridge/view/viewCore.js`) and `resetFog` (from `src/bridge/scripts/fog.js`); `bindCore(approval).resetFog(params)`
  calls `resetFog({ ...params, approval })`.

- [ ] **Step 1: Write the tests**

~~~js
// shippedScriptList.test.js
it('ships the four new tools with their route and mutation flags', () => {
   const byName = Object.fromEntries(SHIPPED_SCRIPTS.map((entry) => [entry.definition.name, entry.definition]));
   expect(byName.browse_files).toMatchObject({ requires: 'api', mutates: false });
   expect(byName.find_files).toMatchObject({ requires: 'api', mutates: false });
   expect(byName.view_scene).toMatchObject({ requires: 'dom', mutates: false });
   expect(byName.reset_fog).toMatchObject({ requires: 'api', mutates: true });
});
// scriptCore.test.js
it('offers viewScene, viewNumbers and resetFog', () => {});
it('bindCore passes the call approval into resetFog', async () => { /* vi.mock('~/bridge/scripts/fog.js') */ });
~~~

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run tests/unit/shippedScriptList.test.js tests/unit/scriptCore.test.js` plus the changed count files
Expected: the new and changed tests FAIL (names missing, `viewScene` undefined, old counts); others pass.

- [ ] **Step 3: Commit**, message `test: failing tests for the new shipped scripts and core functions`.

### T14: Red run of the new e2e specs

Context: the owner asked that every failing test be shown to fail before the work starts. The e2e specs of T1, T2, T4,
T6 and T8 need the live Foundry server, a one-at-a-time resource, so they run once here, together. Load skill
`wiretap:wiretap-build-test` (read `references/e2e-foundry-server.md`).

**Files:** none changed. Output saved to `debug/dumps/e2e-red-run.txt` (never committed).

**Interfaces:** Consumes the specs `tests/e2e/{fileTools,viewScene,resetFog,writeLog,gmOnlyTab}.spec.js` and helpers
`tests/e2e/{fileFixture,viewScenes}.js`.

- [ ] **Step 1: Check the shared resources are free**

Run (PowerShell): `Get-NetTCPConnection -LocalPort 30000,31416,31417,31418,31419 -State Listen`
Expected: nothing returned, and no other e2e run (this project's or titan's) active. Otherwise wait; do not stop
another run's processes.

- [ ] **Step 2: Run the five specs**

Run: `npx playwright test tests/e2e/fileTools.spec.js tests/e2e/viewScene.spec.js tests/e2e/resetFog.spec.js tests/e2e/writeLog.spec.js tests/e2e/gmOnlyTab.spec.js`
Expected: every test FAILS for its reason: the four tools are not listed (the MCP client reports the tool is not
found); the write log menu is not registered; the player sees the Wiretap tab. `'the GM still sees the Wiretap tab'`
passes (it pins kept behaviour). The global teardown reports no leftover (the census is zero). Any other failure
(login, scene creation, a fixture error) is a test defect: report it and stop this lane.

- [ ] **Step 3: Restore the build output**

Run: `npm run build`, recycle the e2e-only chunks (`registerProbe.js`, `TerminalConnection.svelte.js` and their maps
in `dist/`) with `trash` (forward-slash paths), then `npm run check:release`
Expected: `check:release` passes.

- [ ] **Step 4: Report** each test with its failure line.

---

# Phase 2: the work

Every phase-2 task turns named phase-1 tests green and must not edit any test file (I12 edits the e2e helper
`tests/e2e/registryCore.js`, which is the code under test there). If a named test looks wrong, stop the lane and report
which test, what it asserts and why. Each task ends with its named tests passing, `npx eslint <the files it wrote>`
clean, `npm run typecheck` passing when it touched `server/` or `shared/`, and a commit.

### I1: File tools

Context: the owner asked that agents can list and find files in Foundry user data by name; no upload, no preview, no
other source. This task builds `browse_files` and `find_files` (registration is I13). Load skills
`wiretap:wiretap-scripts`, `foundry-vtt:foundry-vtt`.

**Files:**
- Create: `src/bridge/scripts/files.js`, `src/bridge/scripts/fileDefinitions.js`, `src/bridge/scripts/browseFiles.js`,
  `src/bridge/scripts/findFiles.js`
- Turns green: `tests/unit/browseFiles.test.js`, `tests/unit/findFiles.test.js`

**Interfaces:**
- Produces: the `files.js` exports listed in File structure (`FILE_KINDS`, `FIND_FOLDERS_MAX` 200, `FIND_TIME_MAX_MS`
  5000, `FIND_PATTERN_MAX_CHARS` 100, `extensionsOf`, `browseFolder`, `nameMatcher`); `browseFilesDefinition` /
  `findFilesDefinition`; `browseFilesHandler(args, ctx)` → `{ path, dirs, files, total, nextCursor? }`;
  `findFilesHandler(args, ctx, deps = { now: () => performance.now() })` → `{ path, files, visited, cut? }`.
- Consumes: `ScriptError` (`src/bridge/scripts/registry.js`); `getBudget('SEARCH_PAGE_MAX_BYTES')`,
  `SEARCH_DEFAULT_LIMIT` (20) and `SEARCH_MAX_LIMIT` (100) from `shared/budgets.js` (relative imports only in the
  definitions file).

- [ ] **Step 1: `browseFolder(path: string, kind: string): Promise<{ path, dirs, files }>`** in `files.js`: refuses with
  `FILES_DENIED` unless `game.user.can('FILES_BROWSE')`; calls
  `foundry.applications.apps.FilePicker.implementation.browse('data', path, extensions ? { extensions } : {})`
  (`client/applications/apps/file-picker.mjs:372`); any rejection becomes `PATH_NOT_FOUND` with Foundry's message cut
  to 200 bytes. `extensionsOf(kind)` maps `image` / `audio` / `video` to the keys of `CONST.IMAGE_FILE_EXTENSIONS` /
  `AUDIO_FILE_EXTENSIONS` / `VIDEO_FILE_EXTENSIONS` with a leading dot, `any` to `undefined`.
  `nameMatcher(name)`: a `name` of the form `/body/` is a case-insensitive `RegExp` of `body` (over 100 characters, or
  invalid, is `ARGS_INVALID`); otherwise a case-insensitive contains test. Both test `decodeURIComponent` of the last
  path segment (the raw segment when decoding throws).
- [ ] **Step 2: The cursor**: opaque base64url of `{ path, offset }`; a cursor that does not decode, or names another
  path, is `ARGS_INVALID`.
- [ ] **Step 3: The definitions** (descriptions within 160 characters, listed size within 800 B):
  `browse_files`: "List one folder of Foundry user data: subfolder and file names. Page with cursor."; properties `path`
  (string, max 1000, default root), `kind` (enum of `FILE_KINDS`, default `any`), `limit` (integer 1 to 100),
  `cursor` (string, max 200); `requires: 'api'`, `mutates: false`, `result.budgetBytes` 4000.
  `find_files`: "Find files by name under a user-data folder and its subfolders. name: text or /regex/. Returns full
  paths."; properties `path`, `name` (string 1 to 200, required), `kind`, `limit`; same flags.
- [ ] **Step 4: The handlers**: `browse_files` lists folders then files as one ordered list paged by `limit` (default
  20) and cut further so the serialized page stays within `SEARCH_PAGE_MAX_BYTES` (4,000 B), names relative to
  `path` (the last segment as Foundry returns it), `total` the folder's entry count. `find_files` walks breadth first
  from `path` (folders in the order Foundry lists them), stops at `FIND_FOLDERS_MAX` folders, at `limit` matches, or
  when `deps.now()` has passed `FIND_TIME_MAX_MS` since the start (checked between folders), and then sets
  `cut: true`; rows are full paths as Foundry returns them, cut to fit 4,000 B (also `cut: true`); `visited` counts
  browsed folders.
- [ ] **Step 5: Verify**

Run: `npx vitest run tests/unit/browseFiles.test.js tests/unit/findFiles.test.js` — Expected: PASS.
Run: `npx eslint src/bridge/scripts/files.js src/bridge/scripts/fileDefinitions.js src/bridge/scripts/browseFiles.js src/bridge/scripts/findFiles.js` — Expected: no output.

- [ ] **Step 6: Commit**, message `feat: browse_files and find_files over Foundry user data`.

### I2: Scene renderer, view_scene and the add-on drawing layer

Context: the owner chose one renderer in core with add-ons drawing a layer on top. This task copies the renderer of
Wiretap's own add-on `wiretap-markup` (`Data/modules/wiretap-markup/src/view/{plan,render,walls,encode}.js`,
`src/scene/{target,background}.js`) into `src/bridge/view/`, generalizes it (tokens, tiles, lights, levels, numbers,
the draw hook), and adds `view_scene` and the example plugin tool. Markup itself is not changed. Registration in
`SHIPPED_SCRIPTS` and `scriptCore` is I13. Load skills `wiretap:wiretap-markup`, `wiretap:wiretap-scripts`,
`wiretap:wiretap-plugin-api`, `foundry-vtt:foundry-canvas`, `foundry-vtt:foundry-data-models`.

**Files:**
- Create: `src/bridge/view/{plan,target,walls,numbers,overlays,render,encode,viewCore}.js`,
  `src/bridge/scripts/viewDefinitions.js`, `src/bridge/scripts/viewScene.js`, `examples/spell-text-plugin/areaTool.js`
- Modify: `examples/spell-text-plugin/index.js` (register `spellAreaTool` beside `spell_card`, warn on a refusal),
  `examples/spell-text-plugin/README.md` (a short "Drawing on the scene view" section)
- Turns green: `tests/unit/viewPlan.test.js`, `viewNumbers.test.js`, `viewRender.test.js`, `viewScene.test.js`,
  `examplePlugin.test.js`

**Interfaces:**
- Produces: the exports listed in T2's Interfaces block, with these signatures:
  `viewRegion(rect, canvasSize, gridSize, { area, region })`, `planView(region, factor = 1)`,
  `resolveTarget({ scene, level })`, `requireBackground(target)`, `loadImage(document, src)`, `wallKind(wall)`,
  `KIND_COLORS`, `NUMBER_PREFIXES`, `onLevel(document, kind, level, scene)`, `viewNumbersOf(documents, kind)`,
  `drawWalls / drawTokens / drawTileOutlines / drawLights(context2d, items, transform, scene)`, `DEFAULT_PHASES`,
  `renderView(input, deps = DEFAULT_PHASES)`, `transformOf(region, plan)`, `encodeWithin(render)`,
  `viewScene(args, options = {}, deps)` → `ImageResult`, `viewNumbers(scene, level, kind)` →
  `{ label, id }[]`, `VIEW_TEXT_MAX_BYTES` 4000, `viewSceneDefinition`, `viewSceneHandler(args, ctx)`,
  `spellAreaTool`.
- Consumes: `ScriptError`; `ImageResult` (`src/bridge/scripts/imageResult.js`, the class `ctx.shape.images`
  builds).

- [ ] **Step 1: Copy and adapt** `plan.js`, `walls.js`, `encode.js`, `target.js` (with `loadImage` and the
  unreadable-background mapping) from markup, throwing `ScriptError(code, text)` where markup throws `MarkupError`.
  Codes and numbers as markup: `ARGS_CONFLICT`, `REGION_INVALID`, `SCENE_NOT_FOUND`, `LEVEL_NOT_FOUND`,
  `NO_BACKGROUND`, `BACKGROUND_TRANSFORMED`, `BACKGROUND_UNREADABLE`, `VIEW_TOO_LARGE`; `IMAGE_BASE64_MAX` 880000,
  shrink 0.85, 6 renders; `LATTICE_STEPS` and the 12-line target.
- [ ] **Step 2: `numbers.js`** with the rules in T2's Interfaces block; `viewNumbers` resolves the scene (default the
  viewed scene) and level (default the initial level) through `resolveTarget` and refuses an unknown kind with
  `ARGS_INVALID`.
- [ ] **Step 3: `overlays.js` and `render.js`**: draw order background, tile images (`tiles` `all`: every on-level tile
  in ascending `elevation` then `sort`; `ground`: only tiles that are not overhead; `none`: none; an overhead tile at
  `globalAlpha` 0.5 with a dashed outline; a tile whose image does not load is drawn as its outline only), the chosen
  overlays (walls coloured by `wallKind` with `w<n>` labels; tokens as a circle at the token centre with
  `t<n> <name>`, the name cut to 24 characters, ` (hidden)` added for a hidden token; tiles as outlines with
  `i<n>`; lights as `l<n>` with a solid bright and a dashed dim circle of radius `config.bright` / `config.dim` times
  `scene.dimensions.size / scene.dimensions.distance`, a hidden (off) light in `#808080`), then `await draw(context2d,
  transform)` when given, then the lattice with its labels. Everything is drawn on a canvas made with
  `document.createElement('canvas')` that is never attached; nothing reads Foundry's `canvas` global (the agent browser
  runs with Foundry's canvas off).
- [ ] **Step 4: `viewCore.js`**: `viewScene(args, { draw })` resolves the target, checks the background, plans the
  region (`area` default `whole`), renders and encodes, and returns an `ImageResult` whose text is
  `{ scene, level, region: [x, y, w, h], scale, overlays, legend }`; `legend` maps each drawn label to its document id
  in the order walls, tokens, tiles, lights; when the serialized text passes `VIEW_TEXT_MAX_BYTES`, labels are removed
  from the end until it fits and `legendCut` holds how many were removed. A plugin tool that calls it declares
  `requires: 'dom'` (stated in the JSDoc).
- [ ] **Step 5: `view_scene`**: "Draw one scene level as a PNG with numbered walls, tokens, tiles and lights and a
  coordinate lattice."; properties `scene`, `level` (strings, max 100), `area` (enum whole, nw, ne, sw, se), `region`
  (array of 4 numbers, `minItems` and `maxItems` 4), `overlays` (array of the enum walls, tokens, tiles, lights,
  `maxItems` 4), `tiles` (enum all, ground, none); `requires: 'dom'`, `mutates: false`, `result.budgetBytes` 4000;
  the handler returns `ctx.core.viewScene(args)`.
- [ ] **Step 6: The example**: `spell_area` (args `scene`, `x`, `y`, `radius` in grid spaces) views the square around
  the point and draws the spell's area circle with `transform.toImage`; README section shows the `draw(context2d,
  transform)` contract.
- [ ] **Step 7: Verify**

Run: `npx vitest run tests/unit/viewPlan.test.js tests/unit/viewNumbers.test.js tests/unit/viewRender.test.js tests/unit/viewScene.test.js tests/unit/examplePlugin.test.js` — Expected: PASS.
Run: `npx eslint src/bridge/view src/bridge/scripts/viewDefinitions.js src/bridge/scripts/viewScene.js examples/spell-text-plugin` — Expected: no output.

- [ ] **Step 8: Commit**, message `feat: scene renderer in core, view_scene and the add-on drawing layer`.

### I3: DOM route fallback and the picked kind

Context: the owner approved that `requires: 'dom'` tools run on a human GM tab when no agent endpoint is connected (D25
edited). The write log (I5) also needs the kind of the endpoint that ran a call. Load skill
`wiretap:wiretap-mcp-bridge`.

**Files:**
- Modify: `server/endpoints.ts` (`DOM_ROUTE_ORDER` near line 256, `noEndpoint` near line 789, the object `invokeTool`
  resolves near lines 186 to 190 and 1313 to 1339)
- Turns green: `tests/unit/endpoints.test.js`, `tests/integration/scriptRegistry.test.js`

**Interfaces:**
- Produces: `DOM_ROUTE_ORDER = ['agent', 'human']`; `noEndpoint(undefined, true)` message
  `No DOM-capable GM endpoint is connected: enable an agent, or open a GM tab in Foundry with Wiretap enabled.` (the
  restricted-kind texts stay); `invokeTool(...)` resolves `{ result, tool, images, kind }` with `kind: EndpointKind`.

- [ ] **Step 1: Make the three changes**; a DOM-capable endpoint is still required (`dom: true` in its identity).
- [ ] **Step 2: Verify**

Run: `npx vitest run tests/unit/endpoints.test.js tests/integration/scriptRegistry.test.js` — Expected: PASS.
Run: `npm run typecheck` — Expected: exit 0.

- [ ] **Step 3: Commit**, message `feat: dom tools fall back to a human GM tab`.

### I4: reset_fog

Context: the owner asked for fog reset in core, asked as a map delete. Load skills `wiretap:wiretap-write-approval`,
`wiretap:wiretap-scripts`.

**Files:**
- Create: `src/bridge/scripts/fog.js`, `src/bridge/scripts/fogDefinitions.js`, `src/bridge/scripts/resetFog.js`
- Turns green: `tests/unit/resetFog.test.js`

**Interfaces:**
- Produces: `resetFog({ scene, reason, approval }): Promise<{ uuid: string, reset: true }>`;
  `resetFogDefinition`; `resetFogHandler(args, ctx)` (returns `ctx.core.resetFog(args)`).
- Consumes: `checkReason`, `readPermission`, `approveWrite` (`src/bridge/approvals/callApproval.js`), `needOf`
  (`src/bridge/approvals/needs.js`), `permissionDenial` (`shared/writePermissions.js`), `ScriptError`.

- [ ] **Step 1: `resetFog`**: checks `reason` (`checkReason`); finds `game.scenes.get(scene)` else `SCENE_NOT_FOUND`;
  runs `approveWrite(approval, { dryRun: false, reason }, prepare)` where `prepare(needs)` reads
  `readPermission('maps', 'delete')`, throws `ScriptError('GATE_DENIED', permissionDenial('maps', 'delete'))` for
  `deny`, adds `needOf(scene, 'maps', 'delete')` for `ask`, and returns the scene; then `approval?.stopIfCancelled()`,
  `game.socket.emit('resetFog', scene.id)` and returns `{ uuid: scene.uuid, reset: true }`. The message has no ack in
  Foundry, so the result says the request was sent.
- [ ] **Step 2: The definition**: "Reset a scene's fog of war for every user. Asks the GM as a map delete; explored
  areas cannot be restored."; properties `scene` (string, max 100, required) and `reason` (string, max 500);
  `requires: 'api'`, `mutates: true`, `result.budgetBytes` 256.
- [ ] **Step 3: Verify**

Run: `npx vitest run tests/unit/resetFog.test.js` — Expected: PASS.
Run: `npx eslint src/bridge/scripts/fog.js src/bridge/scripts/fogDefinitions.js src/bridge/scripts/resetFog.js` — Expected: no output.

- [ ] **Step 4: Commit**, message `feat: reset_fog, asked as a map delete`.

### I5: Write log on the sidecar

Context: the owner chose write log option B. The sidecar writes one JSON line per mutating call (shipped, plugin and
agent-saved tools whose definition says `mutates: true`, plus the sidecar's own `restore_backup`, `delete_backup` and
`save_script`), refused, denied, timed-out and failed calls included with their code, never document values; and it
answers the GM window's read request. Load skills `wiretap:wiretap-mcp-bridge`, `wiretap:wiretap-mcp-sessions`,
`wiretap:wiretap-sidecar`, `wiretap:wiretap-backups`, `wiretap:wiretap-agent-scripts`.

**Files:**
- Create: `server/writeLog.ts`
- Modify: `server/mcp.ts` (`makeRegistryToolHandler` near 371, the saved-tool handler near 913, the backup and
  `save_script` composition in `startMcpServer` near 735, `McpServerOptions`), `server/foundryBridge.ts`
  (`FoundryBridgeOptions`, a `BRIDGE_WRITE_LOG` listener beside the `BRIDGE_GATE_STATE` one near 992),
  `server/server.ts` (option and composition near 125 to 140), `shared/protocol.js` (`BRIDGE_WRITE_LOG`)
- Turns green: `tests/unit/writeLog.test.js`, `tests/integration/writeLog.test.js` (and keeps
  `e2eSidecarStore.test.js` and `noPermanentDelete.test.js` green)
- Waits on: I3 (`invokeTool`'s `kind`)

**Interfaces:**
- Produces: everything in T5's Interfaces block; `McpServerOptions.writeLog?: WriteLog` (absent: nothing is logged);
  `FoundryBridgeOptions.writeLog?: WriteLog`; `createWiretapServer(..., { writeLog?: WriteLogOptions })` creates one
  `createWriteLog(options.writeLog ?? {})` (default root: the module root, as backups and agent scripts) and passes the
  same instance to both.
- Consumes: `invokeTool` → `{ result, tool, images, kind }` (I3).

- [ ] **Step 1: `server/writeLog.ts`** with the constants and types of T5. `append` writes one line with
  `fs.promises.appendFile` to `<root>/.wiretap/write-log.jsonl` (creating `.wiretap` when missing); before a line
  that would take the file past `rotateBytes` it calls `trash(file)` (default the `trash` package) and starts a new
  file; any failure is caught and reported once per failure through `options.log` as
  `Wiretap sidecar | write log not written: <message>`, and `append` still resolves. Appends are queued so lines never
  interleave. `read` parses the current file, skips lines that do not parse, filters, and pages newest first;
  `limit` default 50, at most 200 (a larger value is read as 200).
- [ ] **Step 2: Logging in `server/mcp.ts`**: in `makeRegistryToolHandler`, for a tool with `mutates === true`, append
  `entryOf(tool.name, { result, code, dryRun: args.dryRun === true }, { endpoint: kind ?? null, session: connection
  ?? null })` once per call: `code: 'OK'` with the ack on success, else the code of the error that ended the call
  (`GATE_DENIED` before sending, `ENDPOINT_TIMEOUT`, `OP_FAILED`, a script's own code). The append is not awaited by the
  tool result. Saved tools (`agent__<name>`) log the same way from their definition's `mutates`. `restore_backup`,
  `delete_backup` and `save_script` log with `endpoint: null`.
- [ ] **Step 3: The read request**: `BRIDGE_WRITE_LOG` in `shared/protocol.js` (a comment as the other events have);
  `PROTOCOL_VERSION` stays 7 (client and sidecar ship together). In `server/foundryBridge.ts` answer it only when
  `registry.get(socket.id) !== undefined`, else ack `{ ok: false, code: 'NOT_GM' }`; a payload that is not an object
  or carries fields of the wrong type acks `{ ok: false, code: 'ARGS_INVALID' }`; with no write log configured ack
  `{ ok: true, page: { entries: [] } }`.
- [ ] **Step 4: Verify**

Run: `npx vitest run tests/unit/writeLog.test.js tests/integration/writeLog.test.js tests/unit/e2eSidecarStore.test.js tests/unit/noPermanentDelete.test.js` — Expected: PASS.
Run: `npx vitest run tests/integration` — Expected: PASS.
Run: `npm run typecheck` — Expected: exit 0.

- [ ] **Step 5: Report** for each mutating tool whether its ack gives the log uuids, paths, both or neither (read each
  tool's ack builder); I15 copies the list into the README.
- [ ] **Step 6: Commit**, message `feat: sidecar write log of mutating calls and its read request`.

### I6: Write log window

Context: the GM reads the write log in a Foundry window, "Wiretap write log", opened from a GM-only button in the
module settings: newest first, filter by tool and by document, each uuid a link that opens the document, paging bounded.
Load skills `wiretap:wiretap-client`, `web-ui:svelte-5`, `foundry-vtt:foundry-svelte`, `foundry-vtt:foundry-applications`.

**Files:**
- Create: `src/bridge/writeLogRequest.js`, `src/apps/WriteLogApp.js`, `src/components/WriteLog.svelte`,
  `src/settings/writeLogMenu.js`
- Modify: `src/bridge/foundryBridge.js` (call `setWriteLogSocket(socket)` inside the existing `connection.onSocket`
  callback beside `setApprovalSocket(socket)`), `src/hooks/OnceInit.js` (call `registerWriteLogMenu()` beside
  `registerSkillReviewMenu()`), `lang/en.json` (the `WIRETAP.WriteLog` keys)
- Turns green: `tests/unit/writeLogRequest.test.js`, `WriteLogView.test.js`, `WriteLogApp.test.js`,
  `writeLogMenu.test.js`, the menu test of `OnceInit.test.js`
- Waits on: I5 (`BRIDGE_WRITE_LOG` in `shared/protocol.js`)

**Interfaces:**
- Produces: everything in T6's Interfaces block. `WriteLogApp` follows `src/apps/SkillReviewApp.js` (private mount,
  `DEFAULT_OPTIONS` with the title key `WIRETAP.WriteLog.Title`, `_renderHTML` returns props, `_replaceHTML` mounts on
  first render, `_onClose` unmounts) and passes `read: readWriteLog` and
  `openUuid: (uuid) => fromUuid(uuid).then((document) => document?.sheet?.render(true))`.
- Consumes: `BRIDGE_WRITE_LOG` and the `WriteLogPage` shape (I5).

- [ ] **Step 1: Build the four files and the three edits.** The component reads the first page on mount (limit 50),
  shows rows in the order received with columns time, tool, endpoint, code, documents (uuid buttons styled as links;
  "+<n>" when `uuidCount` is larger) and changed paths; a tool filter and a document filter (text inputs, applied when
  Enter is pressed in either one) start a new read; "Load more" appears while a `nextCursor` exists; `NOT_CONNECTED` shows
  `WIRETAP.WriteLog.NotConnected`; an empty page shows `WIRETAP.WriteLog.Empty`. Uuids and paths are shown as text,
  never as HTML.
- [ ] **Step 2: Verify**

Run: `npx vitest run tests/unit/writeLogRequest.test.js tests/unit/WriteLogView.test.js tests/unit/WriteLogApp.test.js tests/unit/writeLogMenu.test.js tests/unit/OnceInit.test.js`
Expected: PASS except `OnceInit.test.js`'s `'does not add the sidebar tab at init'`, which I8 turns green.
Run: `npx eslint src/bridge/writeLogRequest.js src/apps/WriteLogApp.js src/components/WriteLog.svelte src/settings/writeLogMenu.js src/bridge/foundryBridge.js src/hooks/OnceInit.js` and `npm run stylelint` — Expected: clean.

- [ ] **Step 3: Commit**, message `feat: the Wiretap write log window`.

### I7: Central query guard and api.registerQuery

Context: the owner asked for one central GM check on every `CONFIG.queries` handler Wiretap or an add-on registers.
Today only `src/bridge/sheetQuery.js` registers queries, each handler checking the sender itself, and the plugin API has
no query call; this task adds `src/bridge/queryGuard.js` as the only registration path and `api.registerQuery` for
add-ons. Load skills `wiretap:wiretap-gameplay`, `wiretap:wiretap-plugin-api`, `wiretap:wiretap-client`.

**Files:**
- Create: `src/bridge/queryGuard.js`
- Modify: `src/bridge/sheetQuery.js` (register through `registerQuery`; drop the per-handler sender check),
  `src/bridge/pluginApi.js` (`registerQuery` on the frozen API; `createPluginApi` gains no new dependency beyond
  `registerQuery` of `queryGuard.js`, passed in as `registerQuery` for tests)
- Turns green: `tests/unit/queryGuard.test.js`, `tests/unit/sheetQuery.test.js`, `tests/unit/pluginApi.test.js`

**Interfaces:**
- Produces: as in T7's Interfaces block. `createPluginApi({ registry, skills, isModuleActive, isGM, readText,
  registerQuery })`; the API object is `{ apiVersion, registerTool, registerSkill, registerQuery }`, still frozen,
  `apiVersion` still 1.

- [ ] **Step 1: Build `queryGuard.js`, then move the sheet queries onto it, then add `registerQuery`** (never throws;
  each refusal logged through `registry.log` as `Wiretap | plugin query refused "<label>": <reason>`).
- [ ] **Step 2: Verify**

Run: `npx vitest run tests/unit/queryGuard.test.js tests/unit/sheetQuery.test.js tests/unit/pluginApi.test.js tests/unit/OnceInit.test.js`
Expected: PASS except `OnceInit.test.js`'s tab test (I8).
Run: `npx eslint src/bridge/queryGuard.js src/bridge/sheetQuery.js src/bridge/pluginApi.js` — Expected: no output.

- [ ] **Step 3: Commit**, message `feat: one GM check for every wiretap query; api.registerQuery`.

### I8: GM-only tab and terminal

Context: the owner: "anything not GM-only must become GM-only". The Wiretap tab, which holds the terminal, is added
only for GM users. `game.user` is null during `init`; Foundry sets up users before the `setup` hook and builds the
sidebar after it, so the tab is added in a new `setup` hook. The terminal connects only from `onceReady` on a GM client
already. Load skills `wiretap:wiretap-client`, `foundry-vtt:foundry-hooks`.

**Files:**
- Create: `src/hooks/OnceSetup.js`
- Modify: `src/hooks/OnceInit.js` (remove the tab registration near line 35), `src/index.js` (add
  `Hooks.once('setup', onceSetup)` between the `init` and `ready` registrations)
- Turns green: `tests/unit/OnceSetup.test.js`, `tests/unit/OnceInit.test.js`
- Waits on: I6 (also edits `OnceInit.js`)

**Interfaces:**
- Produces: `onceSetup(): void` as described in T8's Interfaces block (same guard on `foundry.applications.sidebar` as
  `onceInit` has today).

- [ ] **Step 1: Move the registration.**
- [ ] **Step 2: Verify**

Run: `npx vitest run tests/unit/OnceSetup.test.js tests/unit/OnceInit.test.js tests/unit/OnceReady.test.js` — Expected: PASS.
Run: `npx eslint src/hooks src/index.js` — Expected: no output.

- [ ] **Step 3: Commit**, message `feat: the Wiretap tab and terminal for GMs only`.

### I9: _stats refused

Context: owner decision 2: agent writes to `_stats` are refused at any depth with `STATS_READ_ONLY`; copies by uuid
and backup restores, which build their data inside Wiretap, are not affected. Load skills `wiretap:wiretap-write-guard`,
`wiretap:wiretap-writes`, `wiretap:wiretap-backups`.

**Files:**
- Modify: `src/bridge/scripts/writeGuard.js` (`guardWrite` near line 431 and the `WriteIntent` typedef),
  `src/bridge/scripts/writes.js` (`prepareCreate` near 443 gains `agentData = false`; `createDocuments` near 662
  passes it; `prepareUpdates` near 1016 passes `agentData: true`), `src/bridge/scripts/writeBatch.js` (its `prepareCreate`
  and `prepareUpdates` calls near 276 and 287 pass `agentData: true`), `src/bridge/scripts/writeReplace.js` (agent
  replacement data drops `_stats` at every depth, embedded documents included, near line 222; a restore keeps its
  current handling)
- Turns green: `tests/unit/statsGuard.test.js` and the tests T9 changed

**Interfaces:**
- Produces: as in T9's Interfaces block. The `_stats` check runs first in `guardWrite`, before the operator rule, and
  reads key segments canonically through `keyNames` of `shared/writeKeys.js` (so a prefixed spelling of `_stats` is
  caught too). The replace path drops `_stats` from agent replacement data at every depth (top level and every embedded
  document), so a full `get_document` export round-trips and nothing reaches `_stats`; a restore keeps its current
  handling. When it drops any `_stats`, the replace result carries, in a `warnings`
  array, the warning `_stats is read-only: it was dropped from the replacement and not written` (owner: "Drop it with a warning").

- [ ] **Step 1: Add the check and pass the flag from each caller.**
- [ ] **Step 2: Verify**

Run: `npx vitest run tests/unit/statsGuard.test.js tests/unit/writeGuard.test.js tests/unit/writeCopy.test.js tests/unit/operatorGrid.test.js` plus the files T9 changed — Expected: PASS.

- [ ] **Step 3: Commit**, message `feat: refuse agent writes to _stats`.

### I10: Definition and schema rules become warnings

Context: the owner: no limit on tool definitions, at most a warning; size and complexity rules are warnings, not
limits, for everyone. Rules needed for a tool to work stay refusals. A schema the converter cannot walk is refused for
that tool only, so a deep schema cannot stop the sidecar. Load skills `wiretap:wiretap-plugin-api` (three check groups),
`wiretap:wiretap-mcp-sessions`, `wiretap:wiretap-scripts`, `wiretap:wiretap-agent-scripts`.

**Files:**
- Modify: `shared/scripts.js` (`validateScriptDefinition`, lines 370 to 545), `shared/schemaValidate.js` (guideline
  refusal near 336; depth and node refusals near 648 to 672), `shared/budgets.js` (severities),
  `src/bridge/scripts/registry.js` (`register`, lines 163 to 235), `server/toolRegistry.ts` (guideline refusal near
  189, depth and node refusals near 231 to 249, `listTool` near 533 to 600, the agent validation near 688),
  `server/agentScriptTools.ts` (`save_script` description and `budgetBytes` bounds near 295 and 304),
  `server/agentScripts.ts` (the 8,000-byte code cap and the 1,000,000-byte store file cap)
- Turns green: the tests T10 changed

**Interfaces:**
- Produces: as in T10's Interfaces block. The stack-exhaustion refusal catches only a `RangeError` thrown by the walk,
  per tool, on both sides. A walk past `SCHEMA_PROCESS_NODES_MAX` (1,000,000 expanded nodes, `shared/schemaValidate.js`)
  stops and refuses that tool only, reason
  `the schema could not be processed: it expands to more than 1000000 nodes, more than this process can walk`
  (owner: protect the sidecar); 60,000 stays a warning. `save_script` and the agent script store warn, never refuse,
  for a description over 240 characters, `budgetBytes` over 16,000 (clamped to 16,000), code over 8,000 bytes and a
  store file over 1,000,000 bytes; the warnings are returned in the `save_script` result and logged (the 256-byte
  save-result bound counts the ack fields only; `warnings` is added beyond it). On both sides the ceiling walk runs
  before any step that serializes the schema (the listed-size measure), so a schema whose shared parts expand past the
  ceiling is refused before a huge string is built.

- [ ] **Step 1: Turn each best-practice refusal into its warning for every source, change the five severities, and add
  the walk refusal.**
- [ ] **Step 2: Verify**

Run: `npx vitest run tests/unit/scripts.test.js tests/unit/scriptRegistry.test.js tests/unit/toolRegistry.test.js tests/unit/toolRegistry.logs.test.js tests/unit/schemaValidate.test.js tests/unit/budgets.test.js tests/unit/agentScriptTools.test.js tests/unit/agentScripts.test.js tests/unit/pluginApi.test.js` — Expected: PASS.
Run: `npm run typecheck` — Expected: exit 0.

- [ ] **Step 3: Commit**, message `feat: size and complexity rules warn for every tool`.

### I11: Result and image sizes warn; kept limits name the connection

Context: the same owner ruling for results and images; the owner kept the Socket.IO message size and the bounds that
keep a message under it, and their texts name the connection limit. Load skills `wiretap:wiretap-mcp-bridge`,
`wiretap:wiretap-mcp-sessions`.

**Files:**
- Modify: `src/bridge/scripts/callTool.js` (image data check near 69 to 76; `RESULT_TOO_LARGE` near 222),
  `server/resultBudget.ts` (near 225 to 255), `server/mcp.ts` (the 413 text near line 1153)
- Turns green: the tests T11 changed (`contextBudget.test.js` also needs I1, I2 and I4 landed)
- Waits on: I5 (also edits `server/mcp.ts`) and I13 (`contextBudget.test.js` imports the new definition files and reads
  the shipped list)

**Interfaces:**
- Produces: the texts in T11's Interfaces block, word for word.

- [ ] **Step 1: Make the changes.**
- [ ] **Step 2: Verify**

Run: `npx vitest run tests/unit/callTool.test.js tests/unit/resultBudget.test.js tests/unit/contextBudget.test.js` plus the 413 file — Expected: PASS.
Run: `npm run typecheck` — Expected: exit 0.

- [ ] **Step 3: Commit**, message `feat: result and image sizes warn; kept limits name the Socket.IO connection`.

### I12: e2e sweep reports an unrecorded Assistant user

Context: the owner answered: report an unrecorded prefixed Assistant user, never delete it. Load skill
`wiretap:wiretap-build-test`.

**Files:**
- Modify: `tests/e2e/registryCore.js` (`sweepPrefixed` near line 483)
- Turns green: `tests/unit/e2eRegistry.test.js`

**Interfaces:**
- Produces: the rule in T12's Interfaces block; the violation text is the existing `refuses to delete: User ...` form.

- [ ] **Step 1: Make the change.** Verify: `npx vitest run tests/unit/e2eRegistry.test.js` — Expected: PASS.
- [ ] **Step 2: Commit**, message `test: the e2e sweep reports an unrecorded Assistant user`.

### I13: Registration and core wiring

Context: the four new tools become shipped scripts and `ctx.core` offers the view and the fog reset to add-ons; the
user-facing skill names the new tools within its line cap. Load skills `wiretap:wiretap-scripts`,
`wiretap:wiretap-write-approval`.

**Files:**
- Modify: `src/bridge/scripts/index.js` (`SHIPPED_SCRIPTS`), `src/bridge/scripts/core.js` (`scriptCore` and
  `bindCore`), `skills/wiretap/SKILL.md`
- Turns green: `tests/unit/shippedScriptList.test.js`, `tests/unit/scriptCore.test.js`, the count tests T13 changed,
  `tests/unit/shippedSkill.test.js` (names every shipped script as `mcp__wiretap__<tool>` within its line cap)
- Waits on: I1, I2, I4

**Interfaces:**
- Consumes: `browseFilesDefinition` / `browseFilesHandler`, `findFilesDefinition` / `findFilesHandler` (I1);
  `viewSceneDefinition` / `viewSceneHandler`, `viewScene`, `viewNumbers` (I2); `resetFogDefinition` /
  `resetFogHandler`, `resetFog` (I4).
- Produces: `scriptCore.viewScene`, `scriptCore.viewNumbers`, `scriptCore.resetFog`;
  `bindCore(approval).resetFog(params) = resetFog({ ...params, approval })`.

- [ ] **Step 1: Register and wire.** In `skills/wiretap/SKILL.md` add the four tools, each with one short line of use,
  and keep the file within the cap `tests/unit/shippedSkill.test.js` sets (measure the line count after the edit).
- [ ] **Step 2: Verify**

Run: `npx vitest run tests/unit/shippedScriptList.test.js tests/unit/scriptCore.test.js tests/unit/shippedSkill.test.js tests/unit/contextBudget.test.js` plus the count files — Expected: PASS.

- [ ] **Step 3: Commit**, message `feat: ship browse_files, find_files, view_scene and reset_fog`.

### I14: Every test together

Context: the owner: "first build the failing tests, make sure they all fail, do all the work, then test them all". This
task runs the whole suite once all of I1 to I13 have landed, and records the measurements the docs need. It changes no
source file. Load skill `wiretap:wiretap-build-test`.

**Files:** none changed; output in `debug/dumps/m23-unit.txt`, `debug/dumps/m23-e2e.json` (never committed).

- [ ] **Step 1: Unit, integration, types and lint**

Run: `npm test` — Expected: every file passes (0 failed); record the counts of files, passed and skipped.
Run: `npm run typecheck`, `npm run eslint`, `npm run stylelint` — Expected: each exits 0.

- [ ] **Step 2: Check the shared resources are free** (the `Get-NetTCPConnection` command of T14, Step 1).
- [ ] **Step 3: The whole e2e suite**

Run (PowerShell): `$env:PLAYWRIGHT_JSON_OUTPUT_NAME = 'debug/dumps/m23-e2e.json'; npx playwright test --reporter=list,json`
Expected: every test passes; the global teardown reports no leftover (census zero). Read the `find-files-walk`
annotation from the JSON (visited, cut, elapsed ms) for I15.

- [ ] **Step 4: Restore the build output**: `npm run build`, recycle the e2e-only chunks in `dist/` with `trash`,
  `npm run check:release` — Expected: passes.
- [ ] **Step 5: Measure the definitions**: `node tests/measure/measureContext.mjs` — record the tool count, total
  definition bytes and each new tool's listed size.
- [ ] **Step 6: Report** the counts, the annotation, the measurements and any failure. Any failure stops everything.

### I15: Documentation, skills and graph

Context: project rule: a plan is complete only when the tracking files and every touched `wiretap-*` skill describe the
current state. Spec 6.9 lists the documentation the owner asked for. Load skill `wiretap:wiretap-codebase-core` (its
skill-maintenance procedure) and each skill named below before editing it.

**Files:**
- Modify: `docs/PLAN.md`, `docs/PROGRESS.md`, `docs/TODO.md`, `README.md`, `docs/README.md`, `.claude/CLAUDE.md`
  (skills list), and `docs/OPEN_BUGS.md` / `docs/POST_WORK_FINDINGS.md` only for bugs or anomalies the run found
- Modify (outside the repo, not committed): skills under
  `C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/`
- Waits on: I14

- [ ] **Step 1: `docs/PLAN.md`** (forward-looking only: no measured results, counts or dates):
  - D25 edited in place: a `requires: 'dom'` tool runs on an agent endpoint first, else on a human GM tab; the line
    near 129 says the same. D37's "No shipped script requires dom" edited in place (`view_scene` does). D17 edited in
    place: Wiretap's size and complexity rules are warnings for every tool; kept limits are the Socket.IO message
    (1,000,000 B), the 900,000 B result and registry push bounds and the 1,048,576 B MCP body cap.
  - New decisions after D38: D39 the scene view (one renderer in core, numbering rule, `ctx.core.viewScene` draw
    layer, `ctx.core.viewNumbers`); D40 the write log (what is logged, the line, rotation by size via `trash`, the GM
    window, plugin tools with `mutates: false` not logged); D41 the GM-only tab and terminal, with the D6 limit.
  - §2.9 rows for `browse_files`, `find_files`, `view_scene`, `reset_fog`.
  - The order line near 569 becomes `... → M22 → M9 → M23 → M24 → M25 → M26 → M12` and a short section per milestone:
    M23 Find, see and safety (spec and plan links; caps: `find_files` 200 folders and 5,000 ms, write log rotation
    5,000,000 B, view text 4,000 B, with the I14 walk measurement as the reason for keeping or changing the folder cap),
    M24 Build scenes and query, M25 Multi-level markup, M26 Lighting add-on wiretap-lumen (one line each: "planned").
- [ ] **Step 2: `docs/PROGRESS.md`**: an M23 row in the completion table with the commits, the I14 counts and the
  definition measurement.
- [ ] **Step 3: `docs/TODO.md`**: delete the owner items closed by this milestone (non-core settings readable, line
  near 94; whispers and blind rolls, near 98; the e2e sweep Assistant user, near 206; user-naming fields, near 210;
  `_stats.createdTime`, near 213; folder and sort, near 215), the delivered survey items "Audit log of agent writes"
  and "One central guard on every CONFIG.queries handler" (near 151 to 158), and correct the stale `ctx.dom` item (near
  89 to 90: `view_scene` now requires dom). Add deferred: file upload, file previews, file sources other than user
  data (core `public` files, S3).
- [ ] **Step 4: `README.md`**: the four tools; DOM routing; the write log (file, line fields, rotation, the window, the
  I5 list of which acks give uuids or paths, plugin tools with `mutates: false` not logged); the GM-only tab and its
  limit (the sidecar trusts any process on the same machine, D6, so a hand-made connection from that machine is not
  stopped); the plugin section: `ctx.core.viewScene` / `viewNumbers`, `api.registerQuery` and the GM check, and the
  check groups where best practice is now a warning for every tool. `docs/README.md` indexes the spec and this plan.
- [ ] **Step 5: Skills** (current state, not a changelog; measure each `SKILL.md` under 20,000 characters after
  editing): `wiretap-codebase-core`, `wiretap-client`, `wiretap-scripts`, `wiretap-mcp-bridge`,
  `wiretap-mcp-sessions`, `wiretap-sidecar`, `wiretap-plugin-api`, `wiretap-gameplay`, `wiretap-write-guard`,
  `wiretap-writes`, `wiretap-write-approval`, `wiretap-agent-scripts`, `wiretap-build-test`. Per the growth rule,
  create `wiretap-view` (owns `src/bridge/view/**`, `viewDefinitions.js`, `viewScene.js`, their tests) and
  `wiretap-write-log` (owns `server/writeLog.ts`, `src/bridge/writeLogRequest.js`, `WriteLogApp.js`,
  `WriteLog.svelte`, `writeLogMenu.js`, their tests), each with a description naming its files and no `paths:`, and
  add both to `.claude/CLAUDE.md`'s skills list and the core skill's subsystem map.
- [ ] **Step 6: Graph**: `graphify update .` — Expected: completes without error.
- [ ] **Step 7: Commit** the repo files, message `docs: M23 find, see and safety in the plan, progress, TODO and README`.

---


## Second gate (owner answers 2026-12-06: "1. B. 2. hide them. 3. Keep. 4. Do it.")

Tests first (T15 to T18, each shown failing), then the work (I16 to I19), then I14 and I15 as written.

### T15: find_files pattern worker tests

Results the tests pin (find_files, the owner's choice B):
- A `/regex/` name is matched off the GM tab's main thread, in a worker created by
  `createPatternMatcher(body: string, deps?: { Worker }): { test(names: string[], timeoutMs: number):
  Promise<boolean[] | null>, close(): void }` in `src/bridge/scripts/patternMatcher.js`. `test` resolves `null` when
  the worker has not answered within `timeoutMs`; the worker is then terminated and `close` is idempotent.
- `findFilesHandler(args, ctx, deps = { now, createPatternMatcher })`: a pattern whose test does not finish stops at
  `FIND_TIME_MAX_MS` (5,000 ms) since the start, and the call returns the matches found so far with `cut: true`; the
  matcher is closed on every path (return, refusal, abort). A plain (non-`/regex/`) name keeps the contains test on the
  main thread.
- The time limit is checked after each file, not only between folders.
- e2e (`tests/e2e/fileTools.spec.js`): with a file whose name is 35 `a` characters in a test folder, `find_files`
  with `/(a+)+b/` returns `cut: true`, and while the call runs the page answers a `page.evaluate` within 1,000 ms.
  The test folder and file are created and recycled by the test as the existing file-tool fixtures are.
Files: `tests/unit/findFiles.test.js`, `tests/unit/patternMatcher.test.js` (new), `tests/e2e/fileTools.spec.js`.

### T16: Hidden player settings tests

Results: on a player's client the four per-client Wiretap settings (`serverUrl`, `terminalCommand`, `terminalTheme`,
`terminalFontSize`) are not shown in Configure Settings (no Wiretap section for a player); a GM still sees all four;
every setting is still registered on every client. Unit test on the hook that decides it, and the player and GM cases
in `tests/e2e/gmOnlyTab.spec.js` (Configure Settings opened, the Wiretap section absent for the player, present for
the GM).
Files: `tests/unit/OnceSetup.test.js`, `tests/e2e/gmOnlyTab.spec.js`.

### T17: Request body cap text tests

Results: the 1,048,576-byte HTTP body cap (`MCP_BODY_MAX_BYTES`) still refuses with 413; its text is exactly
`Request body is over <limit> bytes, the most the Wiretap sidecar reads into memory for one request.` with `<limit>`
the server's configured body limit; it no longer names Socket.IO.
Files: `tests/integration/mcpHardening.test.js`.

### T18: Core tool name length warning tests

Results: `CORE_TOOL_NAME_MAX_CHARS` (32) has severity `WARN`. A shipped tool name of 33 to 50 characters registers
on the client and lists on the sidecar, with one warning on each side worded as the other name-length guideline
warnings are; a name over `PLUGIN_TOOL_NAME_MAX_CHARS` (50) is still refused for every source.
Files: `tests/unit/budgets.test.js`, `tests/unit/scripts.test.js`, `tests/unit/toolRegistry.test.js`,
`tests/unit/contextBudget.test.js`.

### I16: find_files pattern worker

Build `src/bridge/scripts/patternMatcher.js` and change `files.js` / `findFiles.js` so T15 passes. The worker's code
ships inside `dist/index.js` (no extra file in `dist/`, so `npm run check:release` passes; no dynamic import).
Files: `src/bridge/scripts/{patternMatcher,files,findFiles}.js`, `vite.config.mjs` only if the inline worker needs it.

### I17: Hide player settings

Make T16 pass. Files: `src/hooks/{OnceSetup,OnceInit}.js`.

### I18: Request body cap text

Make T17 pass. Files: `server/mcp.ts`.

### I19: Core tool name length warns

Make T18 pass. Files: `shared/{budgets,scripts}.js`, `server/toolRegistry.ts`, `src/bridge/scripts/registry.js`.

## Lanes

Phase 1 (T1 to T14) runs first; every phase-1 task must land and pass its group review before any phase-2 task starts.
Within a phase, tasks with no shared file and no shared resource run at once. "phase 1" in "Waits on" means every
phase-1 task.

| Task | Writes | Shared resources | Waits on | Review group | Review timing | Risky |
|---|---|---|---|---|---|---|
| T1 file tool tests | `tests/unit/{browseFiles,findFiles}.test.js`, `tests/e2e/{fileFixture.js,fileTools.spec.js}` | none | none | R1 files | phase end | no |
| T2 view tests | `tests/unit/{viewPlan,viewNumbers,viewRender,viewScene,examplePlugin}.test.js`, `tests/e2e/{viewScenes.js,viewScene.spec.js}` | none | none | R2 view | phase end | no |
| T3 route tests | `tests/unit/endpoints.test.js`, `tests/integration/scriptRegistry.test.js` | none | none | R3 routing and write log | phase end | yes |
| T4 fog tests | `tests/unit/resetFog.test.js`, `tests/e2e/resetFog.spec.js` | none | none | R4 fog | phase end | yes |
| T5 write log sidecar tests | `tests/unit/{writeLog,noPermanentDelete,e2eSidecarStore}.test.js`, `tests/integration/writeLog.test.js`, every `createWiretapServer` start site (`tests/integration/*.test.js` named in T5, `tests/integration/mcpHarness.js`, `tests/unit/contextBudgetHarness.js`, `tests/unit/mcp.test.js`, `tests/e2e/{agentSidecar,fullSidecar,gateSidecar}.mjs`) | none | none | R3 | phase end | yes |
| T6 write log window tests | `tests/unit/{writeLogRequest,WriteLogView,WriteLogApp,writeLogMenu,OnceInit}.test.js`, `tests/e2e/writeLog.spec.js` | none | none | R3 | phase end | no |
| T7 query guard tests | `tests/unit/{queryGuard,sheetQuery,pluginApi}.test.js` | none | none | R5 GM boundary | phase end | yes |
| T8 GM-only tab tests | `tests/unit/{OnceSetup,OnceInit}.test.js`, `tests/e2e/gmOnlyTab.spec.js` | none | T6 | R5 | phase end | yes |
| T9 _stats tests | `tests/unit/statsGuard.test.js` and the agent-data `_stats` tests its search finds | none | none | R6 stats | phase end | yes |
| T10 definition warning tests | `tests/unit/{scripts,scriptRegistry,toolRegistry,toolRegistry.logs,schemaValidate,budgets}.test.js`, `tests/unit/agentScript{Tools,s}.test.js` where they pin a size refusal | none | none | R7 warnings | phase end | yes |
| T11 result and budget tests | `tests/unit/{callTool,resultBudget,contextBudget}.test.js`, `tests/unit/scriptFixtures.js`, the 413 test file | none | T5 | R7 | phase end | yes |
| T12 sweep test | `tests/unit/e2eRegistry.test.js` | none | none | R8 e2e harness | phase end | no |
| T13 registration tests | `tests/unit/{shippedScriptList,scriptCore}.test.js` and the count tests its search finds | none | none | R9 registration | phase end | no |
| T14 e2e red run | `debug/dumps/e2e-red-run.txt` (rebuilds `dist/`; writes the fixture folder in Foundry `Data/`) | live Foundry :30000 and sidecar ports 31416 to 31419; `dist/` | T1, T2, T4, T6, T8 | R8 | phase end | no |
| I1 file tools | `src/bridge/scripts/{files,fileDefinitions,browseFiles,findFiles}.js` | none | phase 1 | R1 | on landing | no |
| I2 renderer and view_scene | `src/bridge/view/`, `src/bridge/scripts/{viewDefinitions,viewScene}.js`, `examples/spell-text-plugin/{areaTool.js,index.js,README.md}` | none | phase 1 | R2 | on landing | no |
| I3 DOM fallback | `server/endpoints.ts` | none | phase 1 | R3 | on landing | yes |
| I4 reset_fog | `src/bridge/scripts/{fog,fogDefinitions,resetFog}.js` | none | phase 1 | R4 | on landing | yes |
| I5 write log sidecar | `server/{writeLog,mcp,foundryBridge,server}.ts`, `shared/protocol.js` | none | I3 | R3 | on landing | yes |
| I6 write log window | `src/bridge/{writeLogRequest,foundryBridge}.js`, `src/apps/WriteLogApp.js`, `src/components/WriteLog.svelte`, `src/settings/writeLogMenu.js`, `src/hooks/OnceInit.js`, `lang/en.json` | none | I5 | R3 | on landing | no |
| I7 query guard | `src/bridge/{queryGuard,sheetQuery,pluginApi}.js` | none | I2 | R5 | on landing | yes |
| I8 GM-only tab | `src/hooks/{OnceSetup,OnceInit}.js`, `src/index.js` | none | I6 | R5 | on landing | yes |
| I9 _stats | `src/bridge/scripts/{writeGuard,writes,writeBatch,writeReplace}.js` | none | phase 1 | R6 | on landing | yes |
| I10 definition warnings | `shared/{scripts,schemaValidate,budgets}.js`, `src/bridge/scripts/registry.js`, `server/toolRegistry.ts` | none | phase 1 | R7 | on landing | yes |
| I11 result warnings | `src/bridge/scripts/callTool.js`, `server/{resultBudget,mcp}.ts` | none | I5, I13 | R7 | on landing | yes |
| I12 sweep | `tests/e2e/registryCore.js` | none | phase 1 | R8 | on landing | no |
| I13 registration | `src/bridge/scripts/{index,core}.js`, `skills/wiretap/SKILL.md` | none | I1, I2, I4 | R9 | on landing | no |
| I14 full run | `debug/dumps/` (rebuilds `dist/`) | live Foundry :30000 and sidecar ports 31416 to 31419; `dist/` | I1 to I13 | R8 | on landing | no |
| I15 docs and skills | `docs/`, `README.md`, `.claude/CLAUDE.md`, `graphify-out/`, the plugin skills folder | none | I14 | R10 docs | on landing | no |

| Stop | Where | Kind |
|---|---|---|
| Phase gate: no phase-2 task starts until every phase-1 task has landed and its group passed review | between T14 and I1 | stops everything |
| A phase-1 test passes before the work, other than the exceptions each task states | T1 to T13, the "see them fail" step | stops this lane |
| A file a search step finds is listed by another task of the same phase | T5 Files, T9 Files, T10 Files, T11 Files, T13 Files | stops this lane (wait for that task to land, then continue) |
| Live Foundry or a sidecar port is busy, or another e2e run is active | T14 Step 1, I14 Step 2 | stops this lane |
| An e2e test fails in T14 for a reason other than the missing feature | T14 Step 2 | stops this lane |
| A phase-2 implementer finds a phase-1 test wrong | every I task | stops this lane |
| Foundry's server ignores `resetFog` sent by the GM client (the spec's inferred assumption is false) | I14 Step 3 | stops everything (owner decision) |
| Any test, typecheck or lint failure in the full run | I14 | stops everything |
| The e2e census is not zero | T14 Step 2, I14 Step 3 | stops everything |
| A buddy check ends with a disagreement the reviewers did not settle | I7, I8, I9, I10 with I11 | stops this lane |
| A third fix round still leaves review findings open | any task | stops this lane |

---

## Spec deltas

- Owner 2026-12-06: replace drops `_stats` at every depth with a warning in its result; a schema too large for the
  process to walk (over 1,000,000 expanded nodes) is refused for that tool ("protect the sidecar"); the `save_script`
  and agent script store size limits become warnings.

- `replace_document` drops `_stats` from agent replacement data at every depth, embedded documents included (the
  owner's rule is that agents cannot write `_stats`; a full export carries `_stats` on embedded documents too, so a
  refusal would break the read-edit-replace round trip). Test: T9's `'drops _stats at every depth from replace data
  without writing it'`.
- I7 waits on I2: `tests/unit/pluginApi.test.js` imports `scriptFixtures.js`, which imports `viewDefinitions.js`.

- The write log window's component test is `tests/unit/WriteLogView.test.js`: Windows file names ignore case, so
  `WriteLog.test.js` and the sidecar's `writeLog.test.js` would be one file.

Where the spec and the code disagree, the plan follows the code; where the spec leaves a choice, the plan's choice is
listed here.

1. Milestone names: the spec says "milestone 1 of four"; M1 to M4 are finished milestones in `docs/PLAN.md`, so the
   plan uses M23 to M26 (next free numbers after M22) in the order line and progress table.
2. 6.6: "every query an add-on registers through the plugin API": the plugin API has no query call today. The plan adds
   `api.registerQuery({ moduleId, name, handler })` registering `wiretap.<moduleId>__<name>` (new public API).
3. 6.6 / 9: the central refusal answers `{ ok: false, code: 'QUERY_DENIED', message }` (the sheet handlers' answer
   shape; they never throw). A non-GM sheet request now gets `QUERY_DENIED`, no longer `SHEET_DENIED`.
4. 6.7: the tab is registered in `init` today, when `game.user` is still null; the plan moves it to a new `setup` hook
   (`src/hooks/OnceSetup.js`).
5. 6.1: a bad or foreign cursor is `ARGS_INVALID` (the spec's code list), where `search_documents` uses
   `CURSOR_INVALID`. Directories are always listed; `kind` filters files only.
6. 6.2: "reports cut: true with the folders visited" is a count, `visited`; the walk time cap is 5,000 ms (under the
   8,000 ms script limit); the pattern cap is 100 characters.
7. 6.3: the legend is an object label → id plus `legendCut` (count left out); `tiles` defaults to `all`; a tile is
   overhead when its `elevation` is at least the level's `elevation.top`; a token with no level counts on the initial
   level; `scene` and `level` are ids.
8. 6.4: `scene` is required (the spec gives no default); the ack is `{ uuid, reset: true }` because Foundry's message
   has no reply.
9. 6.5: lines carry `dryRun: true` for a dry run; the sidecar's own tools log `endpoint: null`; the MCP session key is
   the session's connection key; a log write failure never fails the call; the read request is a new event
   `bridge:writeLog` and `PROTOCOL_VERSION` stays 7; `invokeTool` resolves the picked endpoint's `kind`.
10. 6.8 / 9: the guard reads a new intent flag `agentData` to tell agent data from copies and restores.
11. G9: schema depth and expanded-node counts become warnings; a schema whose walk exhausts the call stack is refused
    for that tool only ("could not be processed"), so a deep schema cannot stop the sidecar. Image data over
    1,000,000 characters is now refused by the 900,000 B result bound (`RESULT_TOO_LARGE`) instead of `IMAGE_LIMIT`.
    Name length rules (32 shipped, 50 plugin) stay refusals: Claude Code's 64-character tool name limit makes them
    needed to work.
12. 3: `FilePicker.browse` is at `client/applications/apps/file-picker.mjs:372` in 14.365 (spec: 373).

- 2026-12-06 second gate: find_files keeps /regex/ and runs it in a worker stopped at the time limit (T15/I16); the four
  per-client settings are hidden from players (T16/I17); the HTTP body cap stays, its 413 text names memory
  protection (T17/I18); CORE_TOOL_NAME_MAX_CHARS warns (T18/I19); the image-size guideline that cannot show beside an
  accepted image is accepted as is.

- Owner 2026-12-07: `create_documents` (data, including a handle) and `batch` creates drop `_stats` with the warning
  "_stats is read-only: it was dropped from the created data and not written" (a trailing `{ warnings }` row on
  `create_documents`, a top-level `warnings` key on `batch`) instead of refusing `STATS_READ_ONLY`; update paths
  still refuse it. View numbers follow the scene collection's order, not `_stats.createdTime`.
