# Milestone 24 — Build scenes and query: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: `parallel-subagent-development` (with `dispatching-sdd-agents`). Steps use
> checkbox (`- [ ]`) syntax for tracking. Every task text below is written to be its implementer's whole brief; the
> dispatcher adds the Global Constraints section to each brief.

**Execution method:** parallel (`parallel-subagent-development`), in two phases. Phase 1 (tasks T1 to T11) writes every
failing test of the milestone and shows each one failing for the stated reason. Phase 2 (tasks I1 to I13) does all the
work, then runs every test together, then updates the documents. Agents of one phase may run at the same time; no
phase-2 task starts before every phase-1 task has landed and its review group has passed. Owner, 2026-12-05: "first
build the failing tests, make sure they all fail, do all the work, then test them all" and "Multiple agents can run at
once, but they should all either be building tests, or doing work, and never both at the same time."

**Goal:** Agents can place tokens of an actor on a scene level in one call (spread around a point to reachable free
spaces, or at exact points; hidden, with conditions, starting values, a name pattern, added to the combat tracker),
change placed tokens with one GM approval, place tiles (props, map sections, roofs) sized from the image, search with
number ranges, patterns, sort and across every parent of an embedded class, and change every document a search matches
with one call (after a dry run) and one GM approval.

**Architecture:** Four new shipped scripts in the GM client: `place_tokens`, `edit_tokens`, `place_tiles` and
`update_matching`. Each is a thin handler over a new core operation added to `ctx.core` (`placeTokens`, `editTokens`,
`placeTiles`, `updateMatching`), bound to the call's approval by `bindCore` the way `resetFog` is. Placement geometry
(spread rings, wall reach, overlap) is a pure module over wall documents and Foundry's grid classes on `scene.grid`, so
it needs no drawn canvas. `search_documents` gains filter operators, `sort` and `parentType`; its pattern filters run
in the existing pattern worker. `edit_tokens` and `update_matching` ask once through `approveWrite` and write through
`prepareUpdates` / `runUpdates` (the `update_documents` guard path), and the approval question gains a plain-text
`detail` line (count, filters, changes) carried from the GM client through the sidecar to the window and the MCP
client's question.

**Tech Stack:** Foundry VTT v14 (source 14.365 at `C:/FoundryVTT/V14/foundry`, e2e server 14.370), ApplicationV2,
Svelte 5 runes, Socket.IO, Node sidecar in TypeScript (tsx), vitest (happy-dom), Playwright (headless).

**Spec:** `docs/specs/2026-12-05-wiretap-build-scenes-query-design.md` (approved 2026-12-05; its §8 calls confirmed
2026-12-08). Owner words: `.superpowers/sdd/2026-12-08-wiretap-m24-build-scenes-query/user-words.md`. The spec calls
this "milestone 2 of four"; the plan numbers it M24, as `docs/PLAN.md` §5 does.

## Global Constraints

- The owner's request is the scope. Build only what the task names. If a task seems to need more (a new file, option,
  helper or test not listed), stop and report it; do not build it.
- Phase rule: a phase-1 task writes test files only (plus the test helpers it lists) and runs them to show they fail.
  A phase-2 task writes product code only and must not edit a phase-1 test; a test that looks wrong stops the lane and
  is reported with the test name, what it asserts and why it looks wrong.
- Foundry v14 only, ApplicationV2 with Svelte 5 runes mounted directly; no middleware. No backwards compatibility: no
  aliases, shims or migrations for renamed things. No new dependency (none is approved for M24).
- No permanent deletion anywhere: no `rm`, `unlink`, `rmdir` or their sync forms, no `rimraf`/`del`. Recycle with
  `trash` only, forward-slash paths. Only `server/backups.ts`, `server/skillFolder.ts` and `server/writeLog.ts` import
  `trash` (`tests/unit/noPermanentDelete.test.js`).
- No dynamic imports in shipping code; no test code in builds. No `console.log` in shipping code: client diagnostics go
  through the existing loggers (`registry.log` / `Wiretap | ...` lines), sidecar diagnostics through the server's
  `log` option.
- Code style: 120-column wrap; multi-line `{}` for every conditional scope; objects with more than one property and
  arrays with more than one entry multi-line; Svelte components with more than one property multi-line with `>` or
  `/>` on its own line; every variable typed with a one-line comment; every function with a JSDoc block (typed params,
  typed return, async included); classes and objects typed with `@typedef` / `@extends`; no `:global` CSS.
- Comments state what the code does or why, in the present tense; no task IDs, plan or spec references, history or
  reviewer notes. A `TODO:` is plain and logged in `docs/TODO.md`. Cite the Foundry source (path and line) for every
  Foundry rule the code mirrors.
- Size and complexity rules warn, never refuse, for every tool (owner: "At most a warning."). A limit that protects a
  process from hanging or crashing refuses and also writes one warning line: throw `ScriptError(code, message,
  { limit: { budget, value, limit } })` and `callTool` writes the `limitWarning` line of `shared/budgets.js`
  (`src/bridge/scripts/callTool.js:297-304`).
- Definitions: no size limit; past 800 B listed is a warning only. Nested arguments are typed schema fields
  (`strictNested: true`), never JSON text, except a free document value, which is JSON text as in `update_documents`.
- Results: each new tool declares `result.budgetBytes` `getBudget('ACK_BATCH_MAX_BYTES').value` (4,000 B); the
  existing result enforcer turns a larger ack into a handle. Failure lists keep the first 10 entries
  (`ERROR_MAX_FAILURES`), each message cut to 120 bytes, with the true count beside them.
- Privacy: no PII or secrets; fixtures are synthetic (`MOCK_` names, `example.com`); e2e documents are named with
  `E2E_PREFIX` (`'Wiretap E2E '`) and recorded with `recordDocument`.
- Tests: no assertion on a wall-clock duration (`tests/unit/noWallClockBounds.test.js`); test ports from
  `reservePort()` of `tests/portPool.js`; files written by tests go under the gitignored `test/tmp/`.
- e2e: headless only, one worker; never the Playwright MCP `browser_*` tools. Every wait inside a loaded page is at most
  1,000 ms (`expect.poll`, `waitForFunction`, `toPass`, explicit `timeout:`); world boot, login, reload, the build,
  per-test limits and a wait on Foundry drawing a scene canvas are exempt. Scenes are created with `active: false` unless
  the test needs the canvas drawn (Foundry activates the first scene created when none is active, and a drawn canvas
  holds the page past 1,000 ms waits).
- One-at-a-time resources (project `CLAUDE.md`): the live Foundry server on :30000 with sidecar ports 31416 to 31419
  (free when `Get-NetTCPConnection -LocalPort 30000,31416,31417,31418,31419 -State Listen` returns nothing and no other
  e2e run, this project's or titan's, is active); `dist/` (no build or e2e run in progress); the Foundry `Data/` folder
  and the `test-titan` world's module configuration (no e2e run in progress).
- Shell on this machine: no `grep`, `sed` or heredocs in Bash; use the Grep tool or `rg`, Read with offset/limit, and
  Write. Absolute paths for .NET file APIs.
- Before reading or editing a subsystem's files, invoke `wiretap:wiretap-codebase-core` and the `wiretap:wiretap-*`
  skill that owns them (named in each task); code wins over skills.
- Commit each task when its own checks pass, message ending with the lines
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and
  `Claude-Session: https://claude.ai/code/session_01GuTjnVkCtNrh5CKHrTD4rX`. Do not push.

## Review Focus

1. **A one-way wall, seen from each side.** A one-way wall blocks only when the spread point lies on its blocking side,
   by Foundry's rule (`client/canvas/geometry/clockwise-sweep.mjs:269-276` with `Edge#orientPoint`,
   `client/canvas/geometry/edges/edge.mjs:238-242`: the wall is ignored when the point's side equals the wall's `dir`, or
   when the point is collinear). Pinned by T1: `'a one-way wall blocks from its blocking side only'`.
2. **Doors in every state.** A closed, locked or secret door blocks reach; an open door (normal or secret) does not; a
   wall with movement `NONE` never blocks; a wall on another level does not block. Pinned by T1:
   `'doors block when closed, locked or secret-closed and not when open'` and `'a wall on another level does not
   block; a wall with no levels blocks on every level'`.
3. **The documents change between the dry run and the real run, or while the GM is asked.** The real run searches
   again and asks with the count it found; a change while the question is open is `APPROVAL_STALE` and nothing is
   written. Pinned by T6: `'the real run searches again and asks with the count it finds'` and
   `'a change while the GM is asked is APPROVAL_STALE and writes nothing'`.
4. **Matches in a pack, locked or not, and embedded matches in scenes.** Matches in an unlocked pack are loaded and
   asked about under `compendiumChanges`; tiles or tokens matched in scenes are asked about under `mapChanges`; a match
   in a locked pack refuses the whole call with `PACK_LOCKED` before anything is asked or written. Pinned by T6:
   `'loads compendium matches and asks under compendiumChanges'`, `'asks under mapChanges for embedded matches in
   scenes'` and `'a match in a locked pack refuses the call with PACK_LOCKED before any ask'`.
5. **A filter whose value holds operator characters.** `name=a<b` is path `name`, operator `=`, value `a<b` (the
   operator is the first operator character); `flags.world.x!=3` is `!=`, not `=`; a `~` value that is not
   `/body/` or `/body/i` is `ARGS_INVALID`. Pinned by T5: `'splits at the first operator character'` and
   `'reads !~ and != before ~ and ='`.

## Model/Effort directives

Loop owner: the mainline session (controller), as in M23; the owner was away and the plan records it here.

- Plan written by sdd-plan-writer-opus (owner chose a dispatched plan writer).
- Execution method: parallel (parallel-subagent-development), two phases.
- Loop owner: the mainline session, not `sdd-dispatcher`.
- Phase-1 test tasks (T1 to T11): `wiretap:wiretap-coder`.
- Phase-2 client tasks (I1, I3, I4, I5, I6, I7, I8, I10, I11; `src/**/*.js`, `.svelte`): `wiretap:foundry-module-dev`.
- Phase-2 other tasks (I2, I9, I12, I13; `server/`, `shared/`, tests, docs): `wiretap:wiretap-coder`.
- Per review group: `wiretap:wiretap-spec-reviewer`, then `wiretap:wiretap-code-reviewer`; at most three fix rounds per
  task, then stop and report with a diagnosis.
- Final whole-branch review after I13: `sdd-final-reviewer`, its dispatch carrying the Global Constraints above.
- Never pass `model` or `effort` on a dispatch to these agents; their frontmatter fixes them. A BLOCKED or
  complexity-flagged report is re-dispatched one rung up the `dispatching-sdd-agents` ladder.

## Buddy-check directives

Run `buddy-checking` (two blind reviewers, then a debate) with `wiretap:wiretap-spec-reviewer` and
`wiretap:wiretap-code-reviewer` as the two reviewers, in place of the single group review, on these security-boundary
tasks, each together with its phase-1 test task:

- I8 with T6: the `update_matching` approval and guard path. One approval covers up to 1,000 writes, so the check
  confirms every write still passes `guardWrite` (every gate, the six write permissions, `_id` / `flags.wiretap` /
  `_stats` rules), Always deny refuses before any ask, the re-plan after the answer is compared (`APPROVAL_STALE`), and a
  cancel stops the writes.
- I5 with T3: `edit_tokens`' approval: one question for the whole call, the needs of every write it makes (token
  changes, effect deletes on linked and unlinked actors, combatant deletes under `worldDeletes`), Always deny refusing
  first.
- I9 and I10 with T7: the approval question's new `detail` field, a protocol change crossing the GM client, the sidecar
  check and the MCP client's question (agent text shown to the GM and the person asked).

Every other task gets the ordinary group review.

---


## File structure

New client files (phase 2), all in `src/bridge/scripts/` (owned by the `wiretap-scripts` skill; the token and tile
files are new rows in that skill):

- `buildDefinitions.js`: `placeTokensDefinition`, `editTokensDefinition`, `placeTilesDefinition`.
  `matchDefinitions.js`: `updateMatchingDefinition`. Relative imports only, so `tests/unit/scriptFixtures.js` and
  `tests/measure/measureContext.mjs` can import them in Node.
- `placement.js`: the spread rings, wall reach and overlap rules (pure; reads wall data and `scene.grid`).
- `combat.js`: the scene's combat and adding or listing combatants.
- `tokens.js` (core op `placeTokens`), `tokenEdits.js` (core op `editTokens`), `tiles.js` (core op `placeTiles` and the
  tile sizing math), `matching.js` (core op `updateMatching`), `searchFilters.js` (filter grammar, value tests, sort
  order).
- Handlers: `placeTokens.js`, `editTokens.js`, `placeTiles.js`, `updateMatching.js`.

Changed: `src/bridge/scripts/{search,searchDocuments,patternMatcher,definitions,index,core}.js`,
`src/bridge/approvals/{callApproval,sidecarApproval}.js`, `src/components/WriteApproval.svelte`,
`shared/{approvalAsk,writePermissions,protocol,schemaValidate}.js`, `server/{foundryBridge,approvalElicit}.ts`,
`skills/wiretap/{SKILL,reference}.md`, and the docs and skills (I13).

Interfaces every task can rely on (each task's Interfaces block repeats what it uses):

~~~js
// src/bridge/scripts/placement.js
export const SPREAD_RINGS_MAX = 12;   // rings searched around a spread point; ring step is one grid space
/** @typedef {{ x: number, y: number }} Point */
/** @typedef {{ x: number, y: number, width: number, height: number }} Rect  (scene pixels) */
/** @typedef {{ c: number[], move: number, door: number, ds: number, dir: number, levels: Iterable<string> }} WallData */
export function blocksMovement(wall, levelId, origin) {}   // => boolean
export function crossesWall(from, to, walls, levelId) {}   // (Point, Point, WallData[], string) => boolean
export function spreadPositions({ grid, sceneRect, at, count, size, occupied, walls, levelId }) {}
//   grid: scene.grid; size: { width, height } in spaces; occupied: Rect[];
//   => { positions: Point[] (token top-left points, nearest first), skipped: number }
// src/bridge/scripts/combat.js
export async function sceneCombat(scene) {}               // => Combat (active, else first linked, else created inactive)
export async function addToCombat(scene, tokens) {}       // (Scene, TokenDocument[]) => Promise<number> added
export function combatantsOf(scene, tokenIds) {}          // => Combatant[] of every combat of the scene
// src/bridge/scripts/tokens.js
export async function worldActorFor(uuid) {}              // => Actor (reused by _stats.compendiumSource, else imported)
export async function placeTokens({ scene, level, groups }) {}
//   => { groups: Array<{ placed: number, tokens: Array<{ id: string, label: string }>, skipped?: number, reason?: string }> }
// src/bridge/scripts/tokenEdits.js
export const EDIT_KINDS = ['move', 'hidden', 'conditions', 'values', 'name', 'combat'];
export async function editTokens({ scene, level, tokens, filter, move, hidden, conditions, values, name, combat,
   reason, approval }) {}  // => { changed: number, failed?: number, failures?: Array<{ token, code, message }> }
// src/bridge/scripts/tiles.js
export function tileSize(natural, size, gridSize) {}      // => { width, height } (integers)
export function tilePosition(placement, size, neighbour) {} // => { x, y } (integers)
export async function naturalSize(src) {}                 // => { width, height }; FILE_NOT_FOUND / IMAGE_UNREADABLE
export async function placeTiles({ scene, level, tiles }) {} // => { tiles: Array<{ id: string, label: string }> }
// src/bridge/scripts/searchFilters.js
export const FILTER_PATTERN_MAX_CHARS = 100;
export const FILTER_PATTERN_TIME_MAX_MS = 5000;
/** @typedef {{ path: string, op: '='|'!='|'<'|'<='|'>'|'>='|'~'|'!~', value: string,
 *   number?: number, pattern?: { body: string, flags: ''|'i' } }} FilterOp */
export function parseFilterOp(filter) {}                  // (string) => FilterOp; ARGS_INVALID
export function matchesValue(actual, filter) {}          // (scalar | undefined, FilterOp) => boolean; not for ~ / !~
export function compareSortEntries(a, b, direction) {}   // ({ value, uuid }, { value, uuid }, 'asc'|'desc') => number
// src/bridge/scripts/patternMatcher.js (changed)
export function createPatternMatcher(body, deps = { Worker: globalThis.Worker }, flags = 'i') {}
// src/bridge/scripts/matching.js
export const MATCH_MAX = 1000;
export const DRY_RUN_NAMES_MAX = 10;
export async function updateMatching({ documentName, type, query, filters, pack, parentUuid, parentType, sort,
   changes, dryRun, reason, approval, signal }) {}
//   dry run => { dryRun: true, count, names }; real => { changed, failed, failures? }
// src/bridge/approvals/callApproval.js (changed)
export async function approveWrite(approval, { dryRun, reason, detail }, prepare) {}   // detail?: string
//   CallApproval.ask(needs, reason, detail); ApprovalRequest.detail?: string
// shared/writePermissions.js (new export)
export const DETAIL_MAX_CHARS = 500;
// shared/approvalAsk.js (new export)
export const APPROVAL_DETAIL_MAX_BYTES = 1500;
// server/approvalElicit.ts (changed)
export type ApprovalQuestion = { rows: ...; detail?: string; reason?: string };
~~~

Arguments of the four new tools (the definitions of I1; the handlers pass them to the core op unchanged):

~~~text
place_tokens   { scene: string, level?: string,
                 groups: [{ actor: string, count?: integer >= 1 (default 1), at?: {x, y}, positions?: [{x, y}],
                            hidden?: boolean, conditions?: string[], values?: [{ path: string, value: string(JSON) }],
                            name?: string, combat?: boolean }] (minItems 1) }
edit_tokens    { scene: string, level?: string, tokens?: string[], filter?: { name?: string, actor?: string,
                 hidden?: boolean }, move?: { at?: {x, y}, positions?: [{x, y}], level?: string }, hidden?: boolean,
                 conditions?: { on?: string[], off?: string[] }, values?: [{ path, value: string(JSON) }],
                 name?: string, combat?: 'add' | 'remove', reason?: string }
place_tiles    { scene: string, level?: string,
                 tiles: [{ src: string, at?: {x, y}, anchor?: 'center' | 'topLeft' (default center),
                           next?: { tile: string, side: 'left' | 'right' | 'top' | 'bottom' },
                           spaces?: number > 0, pixelsPerSpace?: number > 0, width?: integer >= 1,
                           height?: integer >= 1, rotation?: number, hidden?: boolean,
                           layer?: 'ground' | 'overhead' (default ground),
                           occlusion?: 'fade' | 'radial' | 'vision' | 'none' (default fade) }] (minItems 1) }
update_matching { documentName: string, type?, query?, filters?: string[], pack?, parentUuid?, parentType?,
                  sort?: { path: string, direction?: 'asc' | 'desc' },
                  changes: [{ path: string, op?: '=' | '+=' | '*=' (default '='), value: string(JSON) }] (minItems 1),
                  dryRun?: boolean, reason?: string }
search_documents gains  sort?: { path: string, direction?: 'asc' | 'desc' }, parentType?: string
~~~

Points are scene pixels. `at` is the point to spread around (or the tile anchor); `positions` are token top-left
points as Foundry stores `x` / `y`; `scene` is a world scene id, `level` a level id (default: the level `view_scene`
uses, through `resolveTarget` of `src/bridge/view/target.js:38`), `tokens` entries are token ids or view numbers
(`t3`, from `viewNumbers(scene, level, 'tokens')`, `src/bridge/view/viewCore.js:268`), `next.tile` a tile id or view
number (`i2`).

---

# Phase 1: failing tests

Every phase-1 task ends the same way: each new or changed test is run and fails for the reason the task states (a
missing module, a missing export, an old behaviour), never for a syntax or setup error in the test itself. A test that
passes before phase 2 stops the lane and is reported, except a test the task names as pinning kept behaviour. Each
task also searches all of `tests/` (Grep tool or `rg`) for existing tests that pin the old behaviour it replaces, or
that set up state the new code path reads, and changes them in the same task: phase-2 builders may not edit tests.
Phase-1 tasks do not run the e2e specs they write; T11 runs them all once, serialized on the live Foundry server.


### T1: Placement geometry tests

> **Controller amendment (2026-12-08): occupancy on gridded scenes.** On square and hex grids, a candidate is taken
> when any grid space it would cover is covered by a token already there or placed earlier: the spaces a token covers are
> the grid offsets of its block of spaces (its size in spaces is the inverse of Foundry's
> `TokenDocument#getSize`, `common/documents/token.mjs:481-495`, so a 2-high token on a row hex grid, 1.75 `sizeY`
> tall, covers 2 rows), starting from the space
> that holds the centre of its first space (`grid.getOffset` of a point inside the space, never of the bounding
> rectangle's corner, which on a hex grid lies in a neighbouring space), compared as offset keys. Rectangle overlap is used only on gridless scenes. Reason: hex spaces interlock, so neighbouring hex
> tokens' bounding rectangles overlap and a rectangle test would refuse every neighbour of a placed token.

Context: the owner asked that `place_tokens` spread tokens around a point to the nearest free spaces reachable from it
without crossing a wall on the token's level (spec 6.1, §9 "Reach rules"; owner call 2026-12-08: reach is the straight
line from the point, so a space behind a corner may be skipped). This task writes the failing tests of the pure
geometry module. Load skills `wiretap:wiretap-scripts`, `wiretap:wiretap-build-test`, `foundry-vtt:foundry-canvas`.

**Files:**
- Create: `tests/unit/placement.test.js`

**Interfaces:**
- Consumes (written in I3), from `src/bridge/scripts/placement.js`: `SPREAD_RINGS_MAX` (12), `blocksMovement(wall,
  levelId, origin)`, `crossesWall(from, to, walls, levelId)`, `spreadPositions({ grid, sceneRect, at, count, size,
  occupied, walls, levelId })` → `{ positions, skipped }` (types in File structure).
- The module reads only `grid.type`, `grid.size`, `grid.sizeX`, `grid.sizeY`, `grid.getOffset(point)`, `grid.getAdjacentOffsets(offset)`,
  `grid.getTopLeftPoint(offset)`, `grid.getCenterPoint(offset)`, `CONST.GRID_TYPES.GRIDLESS`, the `CONST.WALL_*` and
  `CONST.EDGE_DIRECTIONS` values, and `foundry.utils.orient2dFast` / `foundry.utils.lineSegmentIntersects`.
- Test setup: `globalThis.CONST` with `GRID_TYPES { GRIDLESS: 0, SQUARE: 1 }`, `WALL_MOVEMENT_TYPES { NONE: 0, NORMAL: 20
  }`, `WALL_DOOR_TYPES { NONE: 0, DOOR: 1, SECRET: 2 }`, `WALL_DOOR_STATES { CLOSED: 0, OPEN: 1, LOCKED: 2 }`,
  `EDGE_DIRECTIONS { BOTH: 0, LEFT: 1, RIGHT: 2 }` (Foundry's values, `common/constants.mjs:580, 1481, 1530, 1551,
  1586`); `globalThis.foundry.utils` with Foundry's two formulas (`common/utils/geometry.mjs:18-20, 33-44`:
  `orient2dFast(a, b, c) = (a.y - c.y) * (b.x - c.x) - (a.x - c.x) * (b.y - c.y)` and `lineSegmentIntersects` as
  written there). A fake square grid of size 100 (offset `{ i: floor(y / 100), j: floor(x / 100) }`, eight neighbours,
  top-left `{ x: j * 100, y: i * 100 }`, centre plus 50), a fake hex grid (six neighbours from a fixed table), and a
  gridless grid `{ type: 0, size: 100 }`. A wall is `{ c: [x1, y1, x2, y2], move: 20, door: 0, ds: 0, dir: 0, levels:
  [] }` unless a test says otherwise; the level id is `'LEVEL00000000001'`.

- [ ] **Step 1: Write the tests**

~~~js
it('places the first token on the space holding the point, then ring 1, nearest centre first', () => {
   const { positions } = spreadPositions({ grid: square, sceneRect: { x: 0, y: 0, width: 1000, height: 1000 },
      at: { x: 550, y: 550 }, count: 5, size: { width: 1, height: 1 }, occupied: [], walls: [], levelId: L1 });
   expect(positions[0]).toEqual({ x: 500, y: 500 });
   // the four orthogonal neighbours (centre 100 px away) come before any diagonal (141 px)
   for (const p of positions.slice(1)) expect(Math.abs(p.x - 500) + Math.abs(p.y - 500)).toBe(100);
});
it('skips a space a token already covers and the spaces placed earlier in the call', () => {
   // occupied: [{ x: 500, y: 500, width: 100, height: 100 }], count 9: no position equals {500,500}; no duplicates
});
it("uses the token's full size in spaces for overlap", () => {
   // size { width: 2, height: 2 }, occupied 100x100 at (600, 500): no 200x200 rect at a position intersects it
});
it('keeps every token inside the scene rectangle and reports the rest as skipped', () => {
   // sceneRect { x: 200, y: 200, width: 300, height: 300 }, at (350, 350), count 20
   expect(result.positions).toHaveLength(9); expect(result.skipped).toBe(11);
});
it('a wall between the point and a space blocks that space', () => {
   // walls: [{ c: [700, 0, 700, 1000], ... }], at (550, 550), count 30: every centre has x < 700
});
it('a wall with movement NONE never blocks', () => {
   expect(blocksMovement({ ...wall, move: 0 }, L1, { x: 550, y: 550 })).toBe(false);
});
it('doors block when closed, locked or secret-closed and not when open', () => {
   expect(blocksMovement({ ...wall, door: 1, ds: 0 }, L1, origin)).toBe(true);
   expect(blocksMovement({ ...wall, door: 1, ds: 2 }, L1, origin)).toBe(true);
   expect(blocksMovement({ ...wall, door: 2, ds: 0 }, L1, origin)).toBe(true);
   expect(blocksMovement({ ...wall, door: 1, ds: 1 }, L1, origin)).toBe(false);
   expect(blocksMovement({ ...wall, door: 2, ds: 1 }, L1, origin)).toBe(false);
});
it('a one-way wall blocks from its blocking side only', () => {
   // wall c [700, 0, 700, 1000]; orient2dFast(a, b, (550, 550)) < 0, so (550, 550) is on the LEFT side
   expect(blocksMovement({ ...wall, dir: 1 }, L1, { x: 550, y: 550 })).toBe(false);
   expect(blocksMovement({ ...wall, dir: 2 }, L1, { x: 550, y: 550 })).toBe(true);
   expect(blocksMovement({ ...wall, dir: 1 }, L1, { x: 850, y: 550 })).toBe(true);
   expect(blocksMovement({ ...wall, dir: 2 }, L1, { x: 850, y: 550 })).toBe(false);
});
it('a wall on another level does not block; a wall with no levels blocks on every level', () => {
   expect(blocksMovement({ ...wall, levels: ['LEVEL00000000002'] }, L1, origin)).toBe(false);
   expect(blocksMovement({ ...wall, levels: [L1] }, L1, origin)).toBe(true);
   expect(blocksMovement({ ...wall, levels: [] }, L1, origin)).toBe(true);
});
it('crossesWall is true only when the segment meets a blocking wall', () => {
   expect(crossesWall({ x: 550, y: 550 }, { x: 850, y: 550 }, [wall], L1)).toBe(true);
   expect(crossesWall({ x: 550, y: 550 }, { x: 650, y: 550 }, [wall], L1)).toBe(false);
});
it('spreads on a gridless scene over a square lattice of the grid size', () => {
   // gridless, at (550, 550), count 5: first top-left (500, 500) (the point minus half a space); every position
   // differs from (500, 500) by multiples of 100 on both axes
});
it('spreads on a hex grid by grid adjacency', () => {
   // count 7: the point's space and its six neighbours, as getTopLeftPoint of those offsets
});
it('stops after 12 rings and reports the rest as skipped', () => {
   // square grid, sceneRect 10,000 x 10,000, at (5050, 5050), count 700: rings 0 to 12 hold 25 x 25 = 625 spaces
   expect(result.positions).toHaveLength(625); expect(result.skipped).toBe(75); expect(SPREAD_RINGS_MAX).toBe(12);
});
~~~

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run tests/unit/placement.test.js`
Expected: FAIL with "Failed to resolve import" naming `src/bridge/scripts/placement.js`.

- [ ] **Step 3: Commit** `git add tests/unit/placement.test.js`, message `test: failing tests for token placement
  geometry`.

### T2: place_tokens tests

> **Controller amendment (2026-12-08): placement creates pass the write guard.** `place_tokens` and `place_tiles`
> judge their create data with the write guard's create path (as `create_documents` does, through `prepareCreate` or
> `guardWrite` with action `create`), so its gates and path rules (`_id`, `flags.wiretap`, `_stats`, ownership) apply;
> creates are still never judged by the six write permissions, so nothing is asked. Every argument check of a call,
> the guard included, runs before any write, and a compendium actor is imported only after them. Reason: token values
> are agent-supplied paths written into token data, and every other write path is guarded.

Context: the owner asked for one call that places groups of an actor's tokens on a scene level: spread or exact,
hidden ("hidden until revealed"), conditions, starting values on unlinked tokens, a name pattern, added to the combat
tracker, never rolling or starting combat (spec 6.1, §9 "Compendium import", "Combat"). This task writes the failing
tests of `placeTokens` and the scene combat helpers. Load skills `wiretap:wiretap-scripts`, `wiretap:wiretap-view`,
`wiretap:wiretap-build-test`, `foundry-vtt:foundry-combat`.

**Files:**
- Create: `tests/unit/placeTokens.test.js`, `tests/unit/sceneCombat.test.js`

**Interfaces:**
- Consumes (written in I4): `placeTokens({ scene, level, groups })` and `worldActorFor(uuid)` from
  `src/bridge/scripts/tokens.js`; `sceneCombat(scene)`, `addToCombat(scene, tokens)`, `combatantsOf(scene, tokenIds)`
  from `src/bridge/scripts/combat.js`. Errors are `ScriptError` (`src/bridge/scripts/registry.js`) with `code`.
- Mocks in `placeTokens.test.js`: `vi.mock('~/bridge/scripts/placement.js')` (`spreadPositions` returns fixed points),
  `vi.mock('~/bridge/scripts/combat.js')` (`addToCombat` spy), `vi.mock('~/bridge/view/viewCore.js')` (`viewNumbers`
  returns `[{ label: 't1', id }, ...]` for the created ids); `game.scenes.get` → a scene with `dimensions { sceneX:
  0, sceneY: 0, sceneWidth: 1000, sceneHeight: 1000, size: 100 }`, `grid`, `levels` (`LEVEL00000000001`),
  `walls`, `tokens`, `createEmbeddedDocuments` (a `vi.fn` returning documents with fresh ids); actors with
  `getTokenDocument = vi.fn(async (data, options) => ({ toObject: () => ({ ...prototype, ...data }) }))` where
  `prototype` holds `actorLink`, `width: 1`, `height: 1`, `delta: {}`; `fromUuid`; `game.actors` with
  `importFromCompendium` (a `vi.fn`); `game.packs.get`; `CONFIG.statusEffects = [{ id: 'poisoned' }, { id: 'prone'
  }]`. Synthetic fixtures (`MOCK_Goblin`).

- [ ] **Step 1: Write `tests/unit/placeTokens.test.js`**

~~~js
it('builds each token from getTokenDocument with x, y, level, hidden and name, the scene as parent', async () => {
   await placeTokens({ scene: SCENE_ID, level: L1, groups: [{ actor: goblin.uuid, positions: [{ x: 100, y: 200 }],
      hidden: true, name: 'MOCK_Goblin {n}' }] });
   expect(goblin.getTokenDocument).toHaveBeenCalledWith(
      { x: 100, y: 200, level: L1, hidden: true, name: 'MOCK_Goblin 1' }, { parent: scene });
});
it('creates every token of the call in one createEmbeddedDocuments call', async () => {
   // two groups, 3 + 2 tokens
   expect(scene.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
   expect(scene.createEmbeddedDocuments.mock.calls[0][0]).toBe('Token');
   expect(scene.createEmbeddedDocuments.mock.calls[0][1]).toHaveLength(5);
});
it('numbers names from the pattern within each group', async () => {
   // name 'MOCK_Goblin {n}', count 3 -> 'MOCK_Goblin 1', 'MOCK_Goblin 2', 'MOCK_Goblin 3'
});
it('passes the spread inputs: the point, the count, the token size, the tokens already there and the level walls', async () => {
   expect(spreadPositions).toHaveBeenCalledWith(expect.objectContaining({ at: { x: 550, y: 550 }, count: 6,
      size: { width: 1, height: 1 }, levelId: L1 }));
});
it('refuses values on a linked actor, naming update_documents, and creates nothing', async () => {
   await expect(placeTokens(linkedWithValues)).rejects.toMatchObject({ code: 'ARGS_INVALID',
      message: expect.stringContaining('update_documents') });
   expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
});
it('writes values into the delta of an unlinked token', async () => {
   // values [{ path: 'system.hp.value', value: '7' }] -> created data delta.system.hp.value === 7
});
it('refuses a value that is not JSON with ARGS_INVALID', async () => {});
it('refuses at with positions', async () => {
   await expect(placeTokens(bothAtAndPositions)).rejects.toMatchObject({ code: 'ARGS_INVALID',
      message: 'at and positions exclude each other.' });
});
it('refuses a group with neither at nor positions, and positions whose length is not count', async () => {});
it('reports tokens that found no space as skipped and places the rest', async () => {
   spreadPositions.mockReturnValue({ positions: [p1, p2, p3], skipped: 2 });
   expect(result.groups[0]).toMatchObject({ placed: 3, skipped: 2, reason: expect.any(String) });
});
it('lists token ids and view numbers', async () => {
   expect(result.groups[0].tokens).toEqual([{ id: 'TOKEN00000000001', label: 't1' }]);
});
it('reuses a world actor imported from the same compendium entry', async () => {
   // game.actors holds an actor whose _stats.compendiumSource is the pack uuid
   expect(game.actors.importFromCompendium).not.toHaveBeenCalled();
   expect(imported.getTokenDocument).toHaveBeenCalled();
});
it('imports a compendium actor once, at the world root, for two groups of it', async () => {
   expect(game.actors.importFromCompendium).toHaveBeenCalledTimes(1);
   expect(game.actors.importFromCompendium).toHaveBeenCalledWith(pack, 'ACTOR0000000PACK', {}, { clearFolder: true });
});
it('turns each condition on for every placed token', async () => {
   expect(createdToken.actor.toggleStatusEffect).toHaveBeenCalledWith('poisoned', { active: true });
});
it('refuses an unknown condition id before creating anything', async () => {});
it('adds the tokens of combat groups to the scene combat', async () => {
   expect(addToCombat).toHaveBeenCalledWith(scene, [createdA, createdB]);
});
it('refuses an unknown scene with SCENE_NOT_FOUND and an unknown level with LEVEL_NOT_FOUND', async () => {});
it('refuses an actor uuid that names no Actor with DOC_NOT_FOUND', async () => {});
~~~

- [ ] **Step 2: Write `tests/unit/sceneCombat.test.js`**

Mocks: `game.combats` (a list with `find` / `filter`; each combat has `active`, `scene`, `started`, `combatants`,
`startCombat`, `update` spies); `foundry.utils.getDocumentClass('Combat')` returning a class whose `create` is a
`vi.fn`; `CONFIG.Token.documentClass.createCombatants` a `vi.fn`.

~~~js
it('uses the active combat of the scene', async () => { expect(await sceneCombat(scene)).toBe(activeOfScene); });
it('else the first combat linked to the scene', async () => {});
it('else creates one for the scene, not active', async () => {
   expect(Combat.create).toHaveBeenCalledWith({ scene: scene.id, active: false });
});
it('adds only tokens not already in that combat, through createCombatants with the combat', async () => {
   expect(CONFIG.Token.documentClass.createCombatants).toHaveBeenCalledWith([tokenB], { combat });
});
it('never starts, activates or updates the combat', async () => {
   expect(combat.startCombat).not.toHaveBeenCalled(); expect(combat.update).not.toHaveBeenCalled();
});
it('lists the combatants of the given tokens in every combat of the scene', () => {});
~~~

- [ ] **Step 3: Run and see them fail**

Run: `npx vitest run tests/unit/placeTokens.test.js tests/unit/sceneCombat.test.js`
Expected: FAIL, both files, with "Failed to resolve import" naming `src/bridge/scripts/tokens.js` and
`src/bridge/scripts/combat.js`.

- [ ] **Step 4: Commit** the two files, message `test: failing tests for place_tokens and the scene combat`.

### T3: edit_tokens tests

Context: the owner asked that `edit_tokens` take the same options as `place_tokens` on existing tokens and ask once
for the whole call, naming the count and the change kinds (spec 6.2, §9 "One approval for many documents",
"Combat": removing a combatant asks under `worldDeletes`). This is a security-boundary task (buddy-checked). Load skills
`wiretap:wiretap-scripts`, `wiretap:wiretap-write-approval`, `wiretap:wiretap-writes`, `wiretap:wiretap-view`,
`wiretap:wiretap-build-test`.

**Files:**
- Create: `tests/unit/editTokens.test.js`

**Interfaces:**
- Consumes (written in I5): `editTokens({ scene, level, tokens, filter, move, hidden, conditions, values, name, combat,
  reason, approval })` and `EDIT_KINDS` from `src/bridge/scripts/tokenEdits.js`; the call approval
  `createCallApproval({ connection, service })` of `src/bridge/approvals/callApproval.js` with a fake `service`
  (`request` a `vi.fn` resolving `{ answer: 'once', route: 'window' }`, `grants` that cover nothing), and the write
  permission settings mocked as `tests/unit/resetFog.test.js` does.
- Mocks: `vi.mock('~/bridge/scripts/writes.js')` keeping the real module but spying `prepareUpdates` / `runUpdates`
  (`prepareUpdates` adds one `maps.change` need per token patched, through `needOf`); `vi.mock('~/bridge/scripts/
  placement.js')`; `vi.mock('~/bridge/scripts/combat.js')` (`addToCombat`, `combatantsOf`); `vi.mock('~/bridge/view/
  viewCore.js')` (`viewNumbers` → `t1`..`t3`). Tokens: three on `L1`, two unlinked (`actor.isToken` true), one linked;
  each actor has `statuses` (a `Set`), `effects` and `toggleStatusEffect` (a `vi.fn`).

- [ ] **Step 1: Write the tests**

~~~js
it('selects tokens by id and by view number', async () => {});
it('selects tokens by filter: a name pattern, an actor uuid, hidden or visible', async () => {});
it('refuses tokens with filter, and a call naming neither', async () => {}); // ARGS_INVALID
it('refuses a call with no change', async () => {}); // ARGS_INVALID
it('asks once for the whole call with the count and the change kinds', async () => {
   await editTokens({ scene: SCENE_ID, level: L1, tokens: ['t1', 't2', 't3'], move: { at: { x: 550, y: 550 } },
      hidden: true, conditions: { on: ['poisoned'] }, combat: 'remove', approval });
   expect(service.request).toHaveBeenCalledTimes(1);
   expect(service.request.mock.calls[0][0]).toMatchObject({
      keys: ['maps.change', 'world.delete'],
      detail: 'edit_tokens: 3 tokens; changes: move, hidden, conditions, combat' });
});
it('writes token changes as one update of the scene through prepareUpdates and runUpdates', async () => {
   expect(prepareUpdates.mock.calls.at(-1)[0]).toEqual([{ uuid: scene.uuid, patches: expect.arrayContaining([
      { path: 'tokens.TOKEN00000000001.hidden', value: true }]) }]);
   expect(runUpdates).toHaveBeenCalledTimes(1);
});
it('moves by exact positions, or spreads with the reach rule leaving the moved tokens out of the occupied spaces', async () => {});
it('moves to another level with move.level', async () => {}); // patch tokens.<id>.level
it('renames with the name pattern', async () => {});        // 'MOCK_Guard {n}' -> 1, 2, 3 in selection order
it('writes values on unlinked tokens as delta patches', async () => {
   // values [{ path: 'system.hp.value', value: '3' }] -> patch { path: 'tokens.<id>.delta.system.hp.value', value: 3 }
});
it('refuses values when a selected token is linked, naming update_documents, and asks nothing', async () => {});
it('turning a condition on asks nothing and toggles it on', async () => {
   expect(service.request).not.toHaveBeenCalled();
   expect(actor.toggleStatusEffect).toHaveBeenCalledWith('poisoned', { active: true });
});
it('turning a condition off asks under worldDeletes for a linked actor and mapDeletes for an unlinked one', async () => {
   expect(service.request.mock.calls[0][0].keys).toEqual(['maps.delete', 'world.delete']);
});
it('adding to combat asks nothing and uses addToCombat', async () => {});
it('removing from combat asks under worldDeletes and deletes those combatants', async () => {});
it('Always deny refuses with GATE_DENIED before any ask or write', async () => {
   // mapChanges 'deny'
   expect(service.request).not.toHaveBeenCalled(); expect(runUpdates).not.toHaveBeenCalled();
});
it('a deny writes nothing', async () => {}); // service answers deny -> APPROVAL_DENIED, no toggle, no runUpdates
it('reports failures capped at 10 with the true count, naming tokens under token', async () => {
   // 12 tokens whose toggleStatusEffect rejects
   expect(result).toMatchObject({ changed: 0, failed: 12 }); expect(result.failures).toHaveLength(10);
   expect(result.failures[0]).toEqual({ token: 'TOKEN00000000001', code: expect.any(String),
      message: expect.any(String) });
});
it('lists the change kinds in a fixed order', () => {
   expect(EDIT_KINDS).toEqual(['move', 'hidden', 'conditions', 'values', 'name', 'combat']);
});
~~~

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run tests/unit/editTokens.test.js`
Expected: FAIL with "Failed to resolve import" naming `src/bridge/scripts/tokenEdits.js`.

- [ ] **Step 3: Commit**, message `test: failing tests for edit_tokens and its single approval`.

### T4: place_tiles tests

Context: the owner asked for a call that places props, map sections and overhead pieces from user-data images, sized
by spaces, by the art's pixels per space or in pixels, on a level, with roofs fading by default (spec 6.3, §9 "Images",
"Overhead tiles"; owner call 2026-12-08: fade, radial, vision or none, default fade). Load skills
`wiretap:wiretap-scripts`, `wiretap:wiretap-view`, `wiretap:wiretap-build-test`, `foundry-vtt:foundry-canvas`.

**Files:**
- Create: `tests/unit/placeTiles.test.js`

**Interfaces:**
- Consumes (written in I6), from `src/bridge/scripts/tiles.js`: `tileSize(natural, size, gridSize)` with `size` one
  of `{ spaces }`, `{ pixelsPerSpace }`, `{ width?, height? }` or `{}`; `tilePosition(placement, size, neighbour)`
  with `placement` `{ at, anchor }` or `{ next: { side } }` and `neighbour` the tile's `{ x, y, width, height,
  rotation }`; `naturalSize(src, deps = { fetch: globalThis.fetch, Image: globalThis.Image })`; `placeTiles({ scene,
  level, tiles })`.
- Mocks: a scene as in T2 with `tiles` and `createEmbeddedDocuments`; levels `L1` with `elevation { bottom: 0, top: 20,
  base: 0 }` and `L2` with `elevation { bottom: 0, top: Infinity, base: 0 }`; `CONST.OCCLUSION_MODES { NONE: 0, FADE:
  1, SURFACE: 2, RADIAL: 4, VISION: 8 }` (`common/constants.mjs:1040`); `vi.mock('~/bridge/view/viewCore.js')`
  (`viewNumbers` → `i1`..); a fake `fetch` and `Image` for `naturalSize`.

- [ ] **Step 1: Write the tests**

~~~js
it('sizes by spaces, keeping the aspect', () => {
   expect(tileSize({ width: 400, height: 200 }, { spaces: 2 }, 100)).toEqual({ width: 200, height: 100 });
   expect(tileSize({ width: 300, height: 200 }, { spaces: 1 }, 100)).toEqual({ width: 100, height: 67 });
});
it("sizes by the art's pixels per space", () => {
   expect(tileSize({ width: 400, height: 200 }, { pixelsPerSpace: 200 }, 100)).toEqual({ width: 200, height: 100 });
});
it('sizes by width, height or both in pixels; one alone keeps the aspect', () => {
   expect(tileSize(nat, { width: 300 }, 100)).toEqual({ width: 300, height: 150 });
   expect(tileSize(nat, { height: 50 }, 100)).toEqual({ width: 100, height: 50 });
   expect(tileSize(nat, { width: 300, height: 300 }, 100)).toEqual({ width: 300, height: 300 });
});
it('keeps the natural size when no size is given', () => {
   expect(tileSize({ width: 400, height: 200 }, {}, 100)).toEqual({ width: 400, height: 200 });
});
it('anchors at the centre by default, or at the top-left', () => {
   expect(tilePosition({ at: { x: 500, y: 500 } }, { width: 200, height: 100 })).toEqual({ x: 400, y: 450 });
   expect(tilePosition({ at: { x: 500, y: 500 }, anchor: 'topLeft' }, size)).toEqual({ x: 500, y: 500 });
});
it('places next to a tile edge to edge, top or left edges aligned', () => {
   const n = { x: 0, y: 0, width: 200, height: 100, rotation: 0 };
   expect(tilePosition({ next: { side: 'right' } }, { width: 50, height: 60 }, n)).toEqual({ x: 200, y: 0 });
   expect(tilePosition({ next: { side: 'left' } }, { width: 50, height: 60 }, n)).toEqual({ x: -50, y: 0 });
   expect(tilePosition({ next: { side: 'bottom' } }, { width: 50, height: 60 }, n)).toEqual({ x: 0, y: 100 });
   expect(tilePosition({ next: { side: 'top' } }, { width: 50, height: 60 }, n)).toEqual({ x: 0, y: -60 });
});
it('refuses next against a rotated tile', async () => {}); // ARGS_INVALID
it('refuses at with next', async () => {
   await expect(placeTiles(both)).rejects.toMatchObject({ code: 'ARGS_INVALID',
      message: 'at and next exclude each other.' });
});
it('refuses more than one size form and a next tile that is not on the level', async () => {}); // ARGS_INVALID
it('puts ground tiles at the level base with no occlusion', async () => {
   expect(created[0]).toMatchObject({ elevation: 0, levels: [L1], occlusion: { modes: [] } });
});
it('puts overhead tiles at the level top, fading by default', async () => {
   expect(created[0]).toMatchObject({ elevation: 20, occlusion: { modes: [1] } });
});
it('maps radial, vision and none to their occlusion modes', async () => {}); // [4], [8], []
it('refuses an overhead tile on a level with no finite top', async () => {}); // L2 -> ARGS_INVALID
it('creates every tile of the call in one createEmbeddedDocuments call with src, size, position, rotation and hidden', async () => {
   expect(scene.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
   expect(created[0]).toMatchObject({ texture: { src: 'maps/MOCK_room.webp' }, width: 200, height: 100, x: 400,
      y: 450, rotation: 0, hidden: false });
});
it('reads the natural size by loading the image', async () => {
   expect(await naturalSize('maps/a.webp', deps)).toEqual({ width: 400, height: 200 });
});
it('reports a missing file as FILE_NOT_FOUND and an unreadable one as IMAGE_UNREADABLE', async () => {});
it('resolves next by tile view number or id', async () => {});
it('lists the created tile ids and view numbers', async () => {
   expect(result.tiles).toEqual([{ id: 'TILE000000000001', label: 'i1' }]);
});
~~~

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run tests/unit/placeTiles.test.js`
Expected: FAIL with "Failed to resolve import" naming `src/bridge/scripts/tiles.js`.

- [ ] **Step 3: Commit**, message `test: failing tests for place_tiles`.


### T5: Search operator, sort and cross-parent tests

Context: the owner chose the filter operators `=`, `!=`, `<`, `<=`, `>`, `>=`, `~/pattern/`, `!~/pattern/` (no plain
contains), a sort, and search of an embedded class across every parent (spec 6.4, §9 "Sort"; owner call 2026-12-08: a
filter without an operator keeps meaning "equals", which today's grammar already gives: `path=value`). The work caps,
exclusions and the 4,000 B page stay as they are. Load skills `wiretap:wiretap-scripts`, `wiretap:wiretap-build-test`.

**Files:**
- Create: `tests/unit/searchFilters.test.js`
- Modify: `tests/unit/searchDocuments.test.js` (new tests; the definition test that pins the listed size within 800 B
  and an empty warning list is changed to assert the new properties instead, since size is a warning only),
  `tests/unit/patternMatcher.test.js`
- Search `tests/` for other tests that pin the old filter parsing (the text "is not path=value", `parseFilter`,
  `passesFilters`) or the `search_documents` property list, and change them here.

**Interfaces:**
- Consumes (written in I7): from `src/bridge/scripts/searchFilters.js` `parseFilterOp(filter)` → `FilterOp`,
  `matchesValue(actual, filter)`, `compareSortEntries(a, b, direction)`, `FILTER_PATTERN_MAX_CHARS` (100),
  `FILTER_PATTERN_TIME_MAX_MS` (5000); `searchDocuments(params, signal, deps = { createPatternMatcher })` of
  `src/bridge/scripts/search.js` with `params.sort` and `params.parentType`; `createPatternMatcher(body, deps,
  flags = 'i')` of `src/bridge/scripts/patternMatcher.js`.
- Uses the mock world of `tests/unit/mockDocuments.js` (`installWorld`, `mockDocument`) as the file does today; the
  pattern tests inject `deps.createPatternMatcher` returning a matcher whose `test(values, timeoutMs)` runs the
  pattern in-process, or resolves `null` to stand for a timed-out test.

- [ ] **Step 1: Write `tests/unit/searchFilters.test.js`**

~~~js
it('reads every operator', () => {
   expect(parseFilterOp('flags.world.price>=100')).toEqual({ path: 'flags.world.price', op: '>=', value: '100', number: 100 });
   // also =, !=, <, <=, >, ~, !~ with their values
});
it('splits at the first operator character', () => {
   expect(parseFilterOp('name=a<b')).toMatchObject({ path: 'name', op: '=', value: 'a<b' });
});
it('reads !~ and != before ~ and =', () => {
   expect(parseFilterOp('flags.world.x!=3').op).toBe('!=');
   expect(parseFilterOp('name!~/gob/').op).toBe('!~');
});
it('reads a pattern with no flags or the i flag', () => {
   expect(parseFilterOp('name~/^gob/i').pattern).toEqual({ body: '^gob', flags: 'i' });
});
it('refuses a pattern that is not /body/ or /body/i, longer than 100 characters, or invalid', () => {}); // ARGS_INVALID
it('refuses a number comparison whose value is not a number', () => {
   expect(() => parseFilterOp('cost<abc')).toThrow(expect.objectContaining({ code: 'ARGS_INVALID' }));
});
it('refuses a filter with no operator character, naming the filter', () => {});
it('compares = and != as text, numbers included', () => {
   expect(matchesValue(100, parseFilterOp('cost=100'))).toBe(true);
   expect(matchesValue('a', parseFilterOp('name!=b'))).toBe(true);
});
it('compares < <= > >= as numbers; a non-number value never matches', () => {
   expect(matchesValue('150', parseFilterOp('cost>100'))).toBe(false);
});
it('never matches a missing value, for every operator including !=', () => {});
it('sorts numbers before text, numbers as numbers, ties by uuid', () => {
   // values [10, 9, 'b', 'a', undefined] with uuids -> asc order 9, 10, 'a', 'b', missing
});
it('reverses present values for desc and keeps missing values last', () => {});
~~~

- [ ] **Step 2: Add to `tests/unit/searchDocuments.test.js`**

~~~js
it('filters by a number range', async () => {
   // items priced 50, 100, 250, 500, 900 under flags.world.price; filters >=100 and <=500 -> the three in between
});
it('matches a pattern filter in the pattern worker with its flags', async () => {
   expect(deps.createPatternMatcher).toHaveBeenCalledWith('^gob', expect.anything(), 'i');
});
it('!~ leaves out the matches and never matches a missing value', async () => {});
it('refuses with PATTERN_TIMEOUT when the pattern tests pass 5,000 ms, naming the limit', async () => {
   await expect(searchDocuments(params, undefined, timedOut)).rejects.toMatchObject({ code: 'PATTERN_TIMEOUT',
      limit: { budget: 'FILTER_PATTERN_TIME_MAX_MS', limit: 5000 } });
});
it('sorts by a number path ascending and descending, missing last, ties by uuid', async () => {});
it('pages a sorted search with a stable cursor', async () => {
   // 30 documents, limit 10: the three pages joined are the whole sorted order, each uuid once
});
it('refuses a cursor made for another sort with CURSOR_INVALID', async () => {});
it('sorts the scanned candidates and says cut when the scan cap is hit', async () => {});
it('counts the sort path among the pack index paths', async () => {});
it('searches an embedded class across every parent of parentType', async () => {
   // three actors holding items: rows carry the embedded uuids Actor.<id>.Item.<id>
});
it('refuses parentType with parentUuid or with pack, and a parentType that does not embed the class', async () => {});
it('keeps the scan cap across parents and says cut', async () => {});
it('declares sort and parentType', () => {
   expect(searchDocumentsDefinition.inputSchema.properties.sort.properties.direction.enum).toEqual(['asc', 'desc']);
   expect(searchDocumentsDefinition.inputSchema.properties.parentType).toEqual({ type: 'string' });
});
~~~

- [ ] **Step 3: Add to `tests/unit/patternMatcher.test.js`**

~~~js
it('compiles with the flags given, i by default', async () => {
   // fake Worker records its messages: createPatternMatcher('gob', deps) sends flags 'i';
   // createPatternMatcher('gob', deps, '') sends flags '' and 'Gob' does not match
});
~~~

- [ ] **Step 4: Run and see them fail**

Run: `npx vitest run tests/unit/searchFilters.test.js tests/unit/searchDocuments.test.js tests/unit/patternMatcher.test.js`
Expected: `searchFilters.test.js` FAILS to resolve `src/bridge/scripts/searchFilters.js`; every new
`searchDocuments` and `patternMatcher` test FAILS (unknown operator refused as `ARGS_INVALID`, no sort, no
`parentType`, flags ignored); the existing tests of both files still PASS (they pin kept behaviour).

- [ ] **Step 5: Commit**, message `test: failing tests for search operators, sort and cross-parent search`.

### T6: update_matching tests

> **Controller amendment (2026-12-08): `update_matching` timeout.** `update_matching` declares the shared `timeoutMs`
> argument with `execute_macro`'s bounds (1 to 2^31 - 1 - 2,000 ms; the sidecar reads it and waits `timeoutMs` + 2 s),
> so an edit of many documents can run past the 8,000 ms script limit; the guide skill tells the agent to pass one for a
> large edit. Reason: up to 1,000 writes one parent at a time may not fit 8,000 ms, and a timeout stops the call partway.

Context: the owner asked for one tool that changes every document a search matches: dry run first, one GM approval,
at most 1,000 documents, `+=` and `*=` (spec 6.5, §9 "update_matching details"; anti-goal: no bulk edit that changes
documents the agent did not see counted first, or without a single approval). This is a security-boundary task
(buddy-checked). Load skills `wiretap:wiretap-scripts`, `wiretap:wiretap-writes`, `wiretap:wiretap-write-guard`,
`wiretap:wiretap-write-approval`, `wiretap:wiretap-build-test`.

**Files:**
- Create: `tests/unit/updateMatching.test.js`

**Interfaces:**
- Consumes (written in I8): `updateMatching({ documentName, type, query, filters, pack, parentUuid, parentType, sort,
  changes, dryRun, reason, approval, signal })`, `MATCH_MAX` (1000), `DRY_RUN_NAMES_MAX` (10) from
  `src/bridge/scripts/matching.js`. The real write path (`prepareUpdates` / `runUpdates` of `writes.js`, the real
  guard) runs on the mock world of `tests/unit/mockDocuments.js`; the approval is `createCallApproval` with a fake
  `service` as in T3; the write permission and gate settings are mocked as `tests/unit/resetFog.test.js` and
  `tests/unit/writePermissionGuard.test.js` do.

- [ ] **Step 1: Write the tests**

~~~js
it('a dry run returns the count and the first 10 names and asks nothing', async () => {
   expect(await updateMatching({ ...priced, dryRun: true, approval })).toEqual({ dryRun: true, count: 12,
      names: first10Names });
   expect(service.request).not.toHaveBeenCalled();
});
it('refuses more than 1,000 matches with MATCH_LIMIT and the count, writing nothing', async () => {
   // 1,001 matching items
   await expect(run).rejects.toMatchObject({ code: 'MATCH_LIMIT', message: expect.stringContaining('1001') });
});
it('pages through the whole search past the scan and export caps', async () => {
   // 2,500 world items, 400 matching a flags.world.price filter: the dry run counts 400
});
it('asks once with the count, the filters and the changes', async () => {
   expect(service.request).toHaveBeenCalledTimes(1);
   expect(service.request.mock.calls[0][0]).toMatchObject({ keys: ['world.change'], detail:
      'update_matching: 3 Item documents; filters: flags.world.price>=100 | flags.world.price<=500; ' +
      'changes: flags.world.price *= 1.1' });
});
it('the real run searches again and asks with the count it finds', async () => {
   // dry run counts 3; a fourth match is added; the real run's detail starts 'update_matching: 4 Item documents'
});
it('a change while the GM is asked is APPROVAL_STALE and writes nothing', async () => {
   // service.request adds a match before answering once
   await expect(run).rejects.toMatchObject({ code: 'APPROVAL_STALE' }); expect(updateSpies).not.toHaveBeenCalled();
});
it('Always deny refuses with GATE_DENIED before any ask', async () => {}); // worldChanges 'deny'
it('every gate still applies: an ownership change is GATE_DENIED while allowOwnershipWrites is off', async () => {});
it('refuses a change to _stats with STATS_READ_ONLY', async () => {});
it('computes += and *= from the current number', async () => {
   // price 100: { op: '+=', value: '5' } -> 105; { op: '*=', value: '2' } -> 200
});
it('refuses a += or *= value that is not a finite number with ARGS_INVALID', async () => {});
it('fails a document whose value is missing or not a number for += and *=, and writes the rest', async () => {
   expect(result).toMatchObject({ changed: 2, failed: 1, failures: [{ target: badUuid, code: 'VALUE_NOT_NUMBER' }] });
});
it("fails a document Foundry's validation rejects, and writes the rest", async () => {}); // VALIDATION_FAILED
it('writes embedded matches one parent at a time', async () => {
   // parentType Actor, three items on two actors -> updateEmbeddedDocuments once per actor
});
it('asks under mapChanges for embedded matches in scenes', async () => {}); // parentType Scene, Tile -> 'maps.change'
it('loads compendium matches and asks under compendiumChanges', async () => {});
it('a match in a locked pack refuses the call with PACK_LOCKED before any ask', async () => {});
it('reports failures capped at 10 with the true failed count', async () => {});
it('names failed documents under target, never uuid, so the write log does not list them as written', async () => {
   expect(Object.keys(result.failures[0])).toEqual(['target', 'code', 'message']);
});
it('refuses with PATTERN_TIMEOUT when a pattern filter passes its time', async () => {});
it('a cancelled call stops writing', async () => {}); // signal aborted after the answer -> APPROVAL_DENIED, no write
~~~

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run tests/unit/updateMatching.test.js`
Expected: FAIL with "Failed to resolve import" naming `src/bridge/scripts/matching.js`.

- [ ] **Step 3: Commit**, message `test: failing tests for update_matching`.

### T7: Approval detail tests

Context: the spec asks that the single approval of `update_matching` show "the count, the filter and the changes", and
that of `edit_tokens` name "the count and the change kinds" (spec 6.2, 6.5). Today a question carries only summary rows
and the agent's reason, so it gains one plain-text `detail` line built by the tool, carried from the GM client through
the sidecar's check to the approval window and to the MCP client's question. This is a protocol change (buddy-checked).
Load skills `wiretap:wiretap-write-approval`, `wiretap:wiretap-agents`, `wiretap:wiretap-build-test`.

**Files:**
- Modify: `tests/unit/callApproval.test.js`, `tests/unit/sidecarApproval.test.js`, `tests/unit/approvalAsk.test.js`,
  `tests/unit/approvalElicit.test.js`, `tests/unit/WriteApproval.test.js`, `tests/integration/approvalAsk.test.js`
- Search `tests/` for tests that pin the exact shape of an `ApprovalRequest`, a `bridge:approvalAsk` payload or an
  `ApprovalQuestion` with `toEqual` (they now may carry `detail`), and change them here.

**Interfaces:**
- Consumes (written in I9 and I10): `approveWrite(approval, { dryRun, reason, detail }, prepare)`; `CallApproval.ask(
  needs, reason, detail)`; `ApprovalRequest.detail`; `DETAIL_MAX_CHARS` (500) of `shared/writePermissions.js`;
  `APPROVAL_DETAIL_MAX_BYTES` (1500) of `shared/approvalAsk.js`; `ApprovalQuestion.detail` and
  `elicitationMessage(question)` of `server/approvalElicit.ts` (bound `ELICITATION_MAX_BYTES` 2000).

- [ ] **Step 1: Write the tests**

~~~js
// callApproval.test.js
it('passes the detail to the question', async () => {
   await approveWrite(approval, { dryRun: false, reason: 'r', detail: 'edit_tokens: 3 tokens; changes: move' }, prepare);
   expect(service.request.mock.calls[0][0].detail).toBe('edit_tokens: 3 tokens; changes: move');
});
it('cuts a detail to 500 characters', async () => {}); // 600 characters given -> 500 sent
it('sends no detail when none is given', async () => {
   expect(service.request.mock.calls[0][0]).not.toHaveProperty('detail');
});
// sidecarApproval.test.js
it('sends the detail with the ask', async () => {}); // emitted bridge:approvalAsk payload has detail
// approvalAsk.test.js
it('keeps a detail of at most 500 characters, cleaned', () => {});
it('refuses a detail that is not a string of at most 500 characters', () => {
   expect(sanitizeApprovalAsk({ ...ask, detail: 'x'.repeat(501) })).toEqual({ ok: false,
      reason: 'the detail is not a string of at most 500 characters' });
});
// approvalElicit.test.js
it('puts the detail after the row lines and before the reason', () => {
   const text = elicitationMessage({ rows, detail: 'update_matching: 3 Item documents', reason: 'raise prices' });
   expect(text.indexOf('update_matching: 3 Item documents')).toBeGreaterThan(text.indexOf(rowLine));
   expect(text.indexOf('raise prices')).toBeGreaterThan(text.indexOf('update_matching: 3 Item documents'));
});
it('cuts the reason first, then the detail, to 2,000 bytes', () => {});
// WriteApproval.test.js
it('shows the detail as plain text', () => {
   expect(target.querySelector('.wiretap-approval__detail').textContent).toBe('edit_tokens: 3 tokens; changes: move');
});
it('shows no detail paragraph when the request has none', () => {});
// tests/integration/approvalAsk.test.js
it('the detail reaches the question the MCP client is asked', async () => {});
~~~

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run tests/unit/callApproval.test.js tests/unit/sidecarApproval.test.js tests/unit/approvalAsk.test.js tests/unit/approvalElicit.test.js tests/unit/WriteApproval.test.js tests/integration/approvalAsk.test.js`
Expected: each new test FAILS (no `detail` is carried, `DETAIL_MAX_CHARS` / `APPROVAL_DETAIL_MAX_BYTES` are not
exported); every existing test still PASSES.

- [ ] **Step 3: Commit**, message `test: failing tests for the approval detail line`.


### T8: Definition, registration and budget tests

> **Controller amendment (2026-12-08): `update_matching` timeout.** `update_matching` declares the shared `timeoutMs`
> argument with `execute_macro`'s bounds (1 to 2^31 - 1 - 2,000 ms; the sidecar reads it and waits `timeoutMs` + 2 s),
> so an edit of many documents can run past the 8,000 ms script limit; the guide skill tells the agent to pass one for a
> large edit. Reason: up to 1,000 writes one parent at a time may not fit 8,000 ms, and a timeout stops the call partway.

Context: the four new tools must be listed, registered and measured like every shipped script (spec §7: "definitions
within budget; results within budget through the sidecar"; "definition sizes reported; acks within stated budgets"),
and the user-facing skill must teach the operators, sort, placing tokens and tiles, and the dry-run-first and
back-up-first rule (spec 6.5, 6.6). Load skills `wiretap:wiretap-scripts`, `wiretap:wiretap-mcp-bridge`,
`wiretap:wiretap-build-test`.

**Files:**
- Create: `tests/unit/buildDefinitions.test.js`
- Modify: `tests/unit/scriptFixtures.js` (import the four definitions and add them to `shippedScripts()`),
  `tests/unit/contextBudgetHarness.js` (new `FIXTURES`), `tests/unit/contextBudget.test.js` (tool lists near lines 141
  and 257), `tests/unit/shippedScriptList.test.js`, `tests/unit/scriptCore.test.js` (key list near line 43, binding
  tests), `tests/unit/writeScripts.test.js` (mutating tool list near line 145), `tests/unit/schemaStrict.test.js`,
  `tests/unit/shippedSkill.test.js`, `tests/integration/readTools.test.js` (tool lists near lines 81 and 113)
- Search `tests/` for any other list of every shipped tool name or every `scriptCore` key (search for `'reset_fog'`
  and `resetFog`) and add the new names there.

**Interfaces:**
- Consumes (written in I1): `placeTokensDefinition`, `editTokensDefinition`, `placeTilesDefinition` from
  `src/bridge/scripts/buildDefinitions.js`; `updateMatchingDefinition` from `src/bridge/scripts/matchDefinitions.js`
  (relative imports in the fixtures, as for the other definitions). (written in I2) `UNCAPPED_LIST_TOOLS` of
  `shared/schemaValidate.js`. (written in I11) `scriptCore.placeTokens` / `editTokens` / `placeTiles` /
  `updateMatching` and `bindCore` of `src/bridge/scripts/core.js`, `SHIPPED_SCRIPTS` of
  `src/bridge/scripts/index.js`, `skills/wiretap/{SKILL,reference}.md`.
- Harness fixture shape (`tests/unit/contextBudgetHarness.js:458`): `{ label, budget, run: ({ client, setGmAck }) =>
  ... }`.

- [ ] **Step 1: Write `tests/unit/buildDefinitions.test.js`**

~~~js
it('declares the four tools as mutating api scripts with the 4,000 B batch ack budget', () => {
   for (const d of [placeTokensDefinition, editTokensDefinition, placeTilesDefinition, updateMatchingDefinition]) {
      expect(d).toMatchObject({ mutates: true, requires: 'api', strictNested: true, result: { budgetBytes: 4000 } });
   }
});
it('place_tokens takes scene, level and groups of actor, count, at or positions, hidden, conditions, values, name, combat', () => {
   expect(placeTokensDefinition.inputSchema.required).toEqual(['scene', 'groups']);
   expect(Object.keys(placeTokensDefinition.inputSchema.properties.groups.items.properties)).toEqual(['actor',
      'count', 'at', 'positions', 'hidden', 'conditions', 'values', 'name', 'combat']);
});
it('edit_tokens offers combat add or remove and a reason', () => {
   expect(editTokensDefinition.inputSchema.properties.combat.enum).toEqual(['add', 'remove']);
});
it('place_tiles offers the anchors, sides, layers and occlusion modes', () => {
   // anchor ['center', 'topLeft'], side ['left', 'right', 'top', 'bottom'], layer ['ground', 'overhead'],
   // occlusion ['fade', 'radial', 'vision', 'none']
});
it('update_matching takes the search arguments without cursor or fields, the changes, dryRun and reason', () => {
   const p = updateMatchingDefinition.inputSchema.properties;
   expect(p.cursor).toBeUndefined(); expect(p.fields).toBeUndefined(); expect(p.limit).toBeUndefined();
   expect(p.changes.items.properties.op.enum).toEqual(['=', '+=', '*=']);
});
it('every new definition compiles with no error', () => {}); // compileSchema of shared/schemaValidate.js
~~~

- [ ] **Step 2: Change the existing lists and add the budget fixtures**

~~~js
// shippedScriptList.test.js
expect(byName.place_tokens).toMatchObject({ mutates: true, requires: 'api' }); // and edit_tokens, place_tiles, update_matching
// scriptCore.test.js
it('offers placeTokens, editTokens, placeTiles and updateMatching', () => {});
it('bindCore passes the call approval into editTokens and updateMatching', async () => {});
// schemaStrict.test.js
it('lists the four new tools among the uncapped-list tools', () => {
   expect(UNCAPPED_LIST_TOOLS).toEqual(expect.arrayContaining(['place_tokens', 'edit_tokens', 'place_tiles',
      'update_matching']));
});
// contextBudget.test.js
it('reports the listed size of place_tokens, edit_tokens, place_tiles and update_matching', async () => {});
// shippedSkill.test.js
it('tells the agent to dry-run update_matching and to back up the matches first', () => {
   expect(text).toContain('update_matching'); expect(text).toContain('dryRun'); expect(text).toContain('backup_documents');
});
it('lists the filter operators, sort and parentType in its reference', () => {
   for (const word of ['!=', '<=', '>=', '~/', '!~/', 'sort', 'parentType']) expect(reference).toContain(word);
});
~~~

`contextBudgetHarness.js` `FIXTURES` gain, each checked by the existing loop that every ack through the sidecar stays
within its budget: `'place_tokens ack of three groups of 20 tokens'`, `'edit_tokens ack with 10 failures'`,
`'place_tiles ack of 20 tiles'`, `'update_matching dry run'`, `'update_matching ack with 10 failures'`,
`'search_documents sorted page'`, each with `budget: 4000` (the page: `SEARCH_PAGE_MAX_BYTES`).

- [ ] **Step 3: Run and see them fail**

Run: `npx vitest run tests/unit/buildDefinitions.test.js tests/unit/shippedScriptList.test.js tests/unit/scriptCore.test.js tests/unit/schemaStrict.test.js tests/unit/contextBudget.test.js tests/unit/shippedSkill.test.js tests/unit/writeScripts.test.js tests/integration/readTools.test.js`
Expected: FAIL, with "Failed to resolve import" naming `buildDefinitions.js` / `matchDefinitions.js` in every file that
imports `scriptFixtures.js`. Every other unit test file that imports `scriptFixtures.js` fails the same way until I1
lands; record their names in the report.

- [ ] **Step 4: Commit**, message `test: failing definition, registration and budget tests for the M24 tools`.

### T9: e2e tokens and tiles

> **Controller note (2026-12-08): e2e scene for T9.** Both levels carry the background `ui/denim075.png` (`view_scene`
> refuses a level with none) and test 4 asks `view_scene` for the `tiles` overlay (the default overlays are walls and
> tokens). Both are required for the tests to pass; they are not defects.

Context: spec §7 e2e: "place goblins in a walled test scene on two levels and assert none crosses a wall; edit them
(move, hide, conditions, combat) with Ask; place three kinds of tiles and view them". Written now, run in T11 (red) and
I12 (green). Load skills `wiretap:wiretap-build-test` (read its e2e reference), `wiretap:wiretap-write-approval`,
`wiretap:wiretap-view`.

**Files:**
- Create: `tests/e2e/buildScenes.js`, `tests/e2e/buildScenes.spec.js`

**Interfaces:**
- Produces: `createBuildScene(page)` in `tests/e2e/buildScenes.js`, modelled on `createViewScene` of
  `tests/e2e/viewScenes.js`: creates in the page an Actor `Wiretap E2E Goblin` (type: the first of
  `game.documentTypes.Actor` that is not `base`; prototype token unlinked) and a Scene `Wiretap E2E Build` with
  `active: false`, a square grid of size 100, 2000 x 2000 px, padding 0, two levels Ground (elevation 0 to 20) and
  Upper (20 to 40), and on Ground only: a solid wall `[1300, 0, 1300, 2000]` and a wall `[0, 1300, 1300, 1300]` split by
  a closed door `[900, 1300, 1100, 1300]` (door 1, ds 0); records both documents with `recordDocument`; returns
  `{ sceneId, actorUuid, ground, upper }` (level ids).
- Consumes: `startGateSidecar` / `stopSidecar` (`tests/e2e/sidecar.js`), `login` (`tests/e2e/fixtures.js`), the MCP SDK
  client as `tests/e2e/writeApproval.spec.js` uses it, `setPermissions` / `recordGateSettings` (`tests/e2e/gates.js`),
  the approval window selector `.wiretap-write-approval` and its first button (approve once), `installFileFixture()`
  (`tests/e2e/fileFixture.js`, writes `wiretap-e2e-files/maps/deep/Wiretap E2E Map.png`, a 1 x 1 PNG).
- Cleanup: an `afterAll` deletes, in the page, every combat whose scene is a recorded test scene, before the recorded
  documents are deleted (the global census counts every combat, and a Combat has no name to record).

- [ ] **Step 1: Write the tests**

~~~js
test('places six hidden goblins reachable from the point on the ground level', async () => {
   // place_tokens { scene, level: ground, groups: [{ actor, count: 6, at: { x: 1050, y: 1050 }, hidden: true,
   //   name: 'Wiretap E2E Goblin {n}', conditions: [<CONFIG.statusEffects[0].id>],
   //   values: [{ path: 'flags.world.e2eMark', value: '1' }], combat: true }] }
   expect(result.groups[0].placed).toBe(6);
   // in the page, for each placed token: hidden true, level === ground, name 'Wiretap E2E Goblin <n>',
   // delta flags.world.e2eMark === 1, actor statuses has the id, and the segment from (1050, 1050) to its centre
   // meets no Ground wall (foundry.utils.lineSegmentIntersects); the scene has one combat holding the six,
   // combat.started false and combat.round 0
});
test('a ground-level wall does not stop tokens on the upper level', async () => {
   // count 12 at (1250, 1050) on upper: at least one token centre has x > 1300
});
test('edits the goblins with one Ask approval: move, hide, conditions and combat', async () => {
   // mapChanges, mapDeletes and worldDeletes set to 'ask'; edit_tokens { tokens: <the six labels>,
   //   move: { at: { x: 600, y: 600 } }, hidden: false, conditions: { off: [<id>] }, combat: 'remove' }
   // exactly one approval window opens; its detail reads 'edit_tokens: 6 tokens; changes: move, hidden, conditions,
   // combat'; approve once; result.changed 6; tokens moved, visible, without the status, out of the combat
});
test('places a prop, two edge-to-edge map sections and a roof, and view_scene shows them', async () => {
   // src 'wiretap-e2e-files/maps/deep/Wiretap E2E Map.png'; first call: prop { at: { x: 500, y: 500 }, spaces: 1 },
   // section A { at: { x: 0, y: 0 }, anchor: 'topLeft', pixelsPerSpace: 1 }, roof { at: { x: 1000, y: 1000 },
   // spaces: 4, layer: 'overhead' }; second call: section B { next: { tile: <A's returned label>, side: 'right' },
   // pixelsPerSpace: 1 }
   // B is at x 100, y 0; the roof has elevation 20 and occlusion.modes [1]; view_scene { scene, level: ground }
   // returns an image and its text names the four returned labels
});
test('a missing image is FILE_NOT_FOUND', async () => {});
~~~

- [ ] **Step 2: Check the spec compiles without running Foundry**

Run: `npx playwright test tests/e2e/buildScenes.spec.js --list`
Expected: the five tests listed, no error.

- [ ] **Step 3: Commit**, message `test: failing e2e tests for placing and editing tokens and placing tiles`.

### T10: e2e search and update_matching

Context: spec §7 e2e: "range search and `update_matching` with dry run, Ask and Always deny"; success in spec §1: one
call finds every item priced 100 to 500, one call (after a dry run) raises their price. Written now, run in T11 and I12.
Load skills `wiretap:wiretap-build-test`, `wiretap:wiretap-write-approval`.

**Files:**
- Create: `tests/e2e/searchMatching.spec.js`

**Interfaces:**
- Consumes the helpers named in T9. `beforeAll` creates five Items `Wiretap E2E Price 1` to `5` (type: the first of
  `game.documentTypes.Item` that is not `base`) with `flags.world.price` 50, 100, 250, 500 and 900, recorded with
  `recordDocument`; the gate settings are saved with `recordGateSettings` and restored after.

- [ ] **Step 1: Write the tests**

~~~js
test('finds the items priced 100 to 500, sorted by price', async () => {
   // search_documents { documentName: 'Item', query: 'Wiretap E2E Price', filters: ['flags.world.price>=100',
   //   'flags.world.price<=500'], sort: { path: 'flags.world.price', direction: 'desc' } }
   expect(rows.map((row) => row[1])).toEqual(['Wiretap E2E Price 4', 'Wiretap E2E Price 3', 'Wiretap E2E Price 2']);
});
test('a pattern filter finds by name', async () => {}); // filters ['name~/price [24]$/i'] -> two rows
test('a dry run counts and names the matches and asks nothing', async () => {
   // update_matching { ...range, changes: [{ path: 'flags.world.price', op: '*=', value: '2' }], dryRun: true }
   expect(result).toMatchObject({ dryRun: true, count: 3 }); // no approval window, prices unchanged
});
test('with Ask, one approval raises the prices', async () => {
   // worldChanges 'ask'; the window's detail starts 'update_matching: 3 Item documents' and names both filters;
   // approve once; result { changed: 3, failed: 0 }; prices 200, 500, 1000
});
test('Always deny refuses and changes nothing', async () => {
   // worldChanges 'deny': the tool error names GATE_DENIED and worldChanges; prices unchanged
});
~~~

- [ ] **Step 2:** Run `npx playwright test tests/e2e/searchMatching.spec.js --list` — Expected: the five tests listed,
  no error.
- [ ] **Step 3: Commit**, message `test: failing e2e tests for range search and update_matching`.

### T11: Red run of the new e2e specs

Context: the owner asked that every failing test be shown to fail before the work starts. The e2e specs of T9 and T10
need the live Foundry server, a one-at-a-time resource, so they run once here. Load skill `wiretap:wiretap-build-test`.

**Files:** none changed. Output saved to `debug/dumps/m24-e2e-red-run.txt` (never committed).

- [ ] **Step 1: Check the shared resources are free**

Run (PowerShell): `Get-NetTCPConnection -LocalPort 30000,31416,31417,31418,31419 -State Listen`
Expected: nothing returned, and no other e2e run (this project's or titan's) active. Otherwise wait; do not stop
another run's processes.

- [ ] **Step 2: Run the two specs**

Run: `npx playwright test tests/e2e/buildScenes.spec.js tests/e2e/searchMatching.spec.js`
Expected: every test FAILS for its reason: `place_tokens`, `edit_tokens`, `place_tiles` and `update_matching` are not
listed (the MCP client reports the tool is not found), and the operator filters are refused as `ARGS_INVALID`. The
global teardown reports no leftover (the census is zero). Any other failure (login, scene or item creation, a fixture
error) is a test defect: report it and stop this lane.

- [ ] **Step 3: Restore the build output**: `npm run build`, recycle the e2e-only chunks (`registerProbe.js`,
  `TerminalConnection.svelte.js` and their maps in `dist/`) with `trash` (forward-slash paths), then
  `npm run check:release` — Expected: passes.
- [ ] **Step 4: Report** each test with its failure line.

---

# Phase 2: the work

Every phase-2 task turns named phase-1 tests green and must not edit any test file. If a named test looks wrong, stop
the lane and report which test, what it asserts and why. Each task ends with its named tests passing, `npx eslint <the
files it wrote>` clean, `npm run typecheck` passing when it touched `server/` or `shared/`, and a commit.


### I1: Definitions of the four tools and the search arguments

> **Controller amendment (2026-12-08): `update_matching` timeout.** `update_matching` declares the shared `timeoutMs`
> argument with `execute_macro`'s bounds (1 to 2^31 - 1 - 2,000 ms; the sidecar reads it and waits `timeoutMs` + 2 s),
> so an edit of many documents can run past the 8,000 ms script limit; the guide skill tells the agent to pass one for a
> large edit. Reason: up to 1,000 writes one parent at a time may not fit 8,000 ms, and a timeout stops the call partway.

Context: the owner asked for `place_tokens`, `edit_tokens`, `place_tiles` and `update_matching`, and for
`search_documents` sort and cross-parent search (spec 6.1 to 6.5). Tool definitions have no size limit, only a warning
past 800 B listed, so nested arguments are typed schema fields (spec §3). This task writes the definitions only;
registration is I11. Load skills `wiretap:wiretap-scripts`, `wiretap:wiretap-mcp-bridge`.

**Files:**
- Create: `src/bridge/scripts/buildDefinitions.js`, `src/bridge/scripts/matchDefinitions.js`
- Modify: `src/bridge/scripts/definitions.js` (`searchDocumentsDefinition`, line 80)
- Turns green: `tests/unit/buildDefinitions.test.js`, `tests/unit/searchDocuments.test.js` `'declares sort and
  parentType'`; unblocks every unit test that imports `tests/unit/scriptFixtures.js`.

**Interfaces:**
- Produces `placeTokensDefinition`, `editTokensDefinition`, `placeTilesDefinition`, `updateMatchingDefinition`, each
  `{ name, version: '1.0.0', description, inputSchema, result: { budgetBytes: getBudget('ACK_BATCH_MAX_BYTES').value },
  requires: 'api', mutates: true, strictNested: true }`, with the argument shapes of File structure (property order as
  listed there; every object `additionalProperties: false`; points `{ x: number, y: number }` required both; `count`
  integer `minimum: 1`; `spaces` and `pixelsPerSpace` numbers with `minimum:
  0.01`; `reason` string `maxLength: 500` (`REASON_MAX_CHARS`); no array declares `maxItems`).
- Relative imports only (`../../../shared/budgets.js`), as `macroDefinitions.js` does, so Node scripts can import them.

- [ ] **Step 1:** Write the four definitions. Descriptions (one sentence each, plain): `place_tokens` "Place tokens of
  actors on a scene level: spread around a point to reachable free spaces, or at exact points." `edit_tokens` "Change
  tokens on a scene level (move, hide, conditions, values, name, combat) with one GM approval." `place_tiles` "Place
  tiles from user-data images on a scene level, sized by spaces, pixels per space or pixels." `update_matching` "Change
  every document a search matches (at most 1,000); dry-run first; one GM approval."
- [ ] **Step 2:** `searchDocumentsDefinition` gains `sort: { type: 'object', properties: { path: { type: 'string' },
  direction: { type: 'string', enum: ['asc', 'desc'] } }, required: ['path'], additionalProperties: false }` and
  `parentType: { type: 'string' }`; its description names the operators in at most 160 characters, for example "Search
  documents of one class by name, type or filters (= != < <= > >= ~/re/ !~/re/); sort; pages of [uuid, name, type]
  rows."; `strictNested: true`.
- [ ] **Step 3: Verify** — Run: `npx vitest run tests/unit/buildDefinitions.test.js` — Expected: PASS. Run:
  `npx eslint src/bridge/scripts/buildDefinitions.js src/bridge/scripts/matchDefinitions.js src/bridge/scripts/definitions.js`
  — Expected: no output.
- [ ] **Step 4: Commit**, message `feat: definitions of the scene building and bulk edit tools`.

### I2: The new tools' lists carry no item cap

Context: owner rule: size and complexity rules are warnings, never refusals, for every tool. A `maxItems` refuses, so
the new tools' list arguments declare none, which `tests/unit/schemaStrict.test.js` allows only for the tools in
`UNCAPPED_LIST_TOOLS` (as for `create_documents` and the other write tools). Load skill `wiretap:wiretap-scripts`.

**Files:**
- Modify: `shared/schemaValidate.js` (`UNCAPPED_LIST_TOOLS`, line 232)
- Turns green: `tests/unit/schemaStrict.test.js` `'lists the four new tools among the uncapped-list tools'` and
  `'declares no maxItems on a list argument of the uncapped-list tools and one on every other'`

- [ ] **Step 1:** Add `'place_tokens'`, `'edit_tokens'`, `'place_tiles'` and `'update_matching'` to
  `UNCAPPED_LIST_TOOLS`.
- [ ] **Step 2: Verify** — Run: `npx vitest run tests/unit/schemaStrict.test.js` and `npm run typecheck` — Expected:
  PASS (after I1 has landed).
- [ ] **Step 3: Commit**, message `feat: the scene building and bulk edit tools take lists with no item cap`.

### I3: Placement geometry

> **Controller amendment (2026-12-08): occupancy on gridded scenes.** On square and hex grids, a candidate is taken
> when any grid space it would cover is covered by a token already there or placed earlier: the spaces a token covers are
> the grid offsets of its block of spaces (its size in spaces is the inverse of Foundry's
> `TokenDocument#getSize`, `common/documents/token.mjs:481-495`, so a 2-high token on a row hex grid, 1.75 `sizeY`
> tall, covers 2 rows), starting from the space
> that holds the centre of its first space (`grid.getOffset` of a point inside the space, never of the bounding
> rectangle's corner, which on a hex grid lies in a neighbouring space), compared as offset keys. Rectangle overlap is used only on gridless scenes. Reason: hex spaces interlock, so neighbouring hex
> tokens' bounding rectangles overlap and a rectangle test would refuse every neighbour of a placed token.

Context: the owner asked that a spread places each token on the nearest free space reachable from the point without
crossing a wall on the token's level (spec 6.1, §9 "Reach rules"; owner call: the straight segment from the point).
The agent browser has no drawn canvas, so reach is computed from wall documents and Foundry's grid classes on
`scene.grid`, which exist without a canvas (spec §3). Load skills `wiretap:wiretap-scripts`,
`foundry-vtt:foundry-canvas`.

**Files:**
- Create: `src/bridge/scripts/placement.js`
- Turns green: `tests/unit/placement.test.js`

**Interfaces:** `SPREAD_RINGS_MAX = 12`, `blocksMovement(wall, levelId, origin)`, `crossesWall(from, to, walls,
levelId)`, `spreadPositions({ grid, sceneRect, at, count, size, occupied, walls, levelId })` → `{ positions,
skipped }` (File structure).

- [ ] **Step 1: `blocksMovement`** returns false when `wall.move === CONST.WALL_MOVEMENT_TYPES.NONE`; when
  `wall.levels` is not empty and does not hold `levelId`; when `wall.door !== NONE` and `wall.ds ===
  CONST.WALL_DOOR_STATES.OPEN`; when `wall.dir !== CONST.EDGE_DIRECTIONS.BOTH` and the origin's side equals
  `wall.dir`, or the origin is collinear. The side is Foundry's: `orient2dFast(a, b, origin)` with `a = (c[0], c[1])`,
  `b = (c[2], c[3])`; negative is `LEFT`, positive `RIGHT`, zero `BOTH` (`client/canvas/geometry/edges/edge.mjs:238-242`;
  the movement sweep ignores an edge whose side equals its direction, `client/canvas/geometry/clockwise-sweep.mjs:269-276`).
  Otherwise true. `crossesWall` is true when a wall that `blocksMovement` from `from` meets the segment
  (`foundry.utils.lineSegmentIntersects(from, to, a, b)`, `common/utils/geometry.mjs:33`).
- [ ] **Step 2: `spreadPositions`**: rings are breadth-first steps over grid adjacency from the offset holding `at`
  (`grid.getOffset`, `grid.getAdjacentOffsets`; ring step one grid space), at most `SPREAD_RINGS_MAX` rings after
  ring 0. On a gridless grid (`grid.type === CONST.GRID_TYPES.GRIDLESS`, whose `getAdjacentOffsets` returns `[]`,
  `common/grid/gridless.mjs:58-60`) the lattice is squares of `grid.size` whose ring 0 top-left is `at` minus half a
  space, with eight neighbours each. Within a ring, candidates are ordered by the distance from `at` to their centre,
  then by `y`, then by `x`. A candidate's rectangle is its top-left (`grid.getTopLeftPoint`) with `size.width *
  grid.size` by `size.height * grid.size`; it is taken when it lies inside `sceneRect`, overlaps no `occupied`
  rectangle or position chosen earlier, and `crossesWall(at, centre, walls, levelId)` is false. `skipped` is `count`
  minus the positions found. Cite the sources above in the comments.
- [ ] **Step 3: Verify** — Run: `npx vitest run tests/unit/placement.test.js` — Expected: PASS. `npx eslint
  src/bridge/scripts/placement.js` — Expected: no output.
- [ ] **Step 4: Commit**, message `feat: token spread geometry over walls and grids without a canvas`.

### I4: place_tokens and the scene combat

> **Controller call (2026-12-08): compendium groups.** For a compendium actor with no world copy, the agent's values and
> every other argument are checked before the import; the token data built from the imported actor is then judged by
> the create guard before any token is created. A refusal at that second check leaves the imported actor in the world
> (it is the reusable world copy, found again by `_stats.compendiumSource`), and the refusal text says so.

> **Controller amendment (2026-12-08): token value paths.** Each `values` path of `place_tokens` and `edit_tokens` is
> checked with the same path rules `update_documents` uses (`shared/docPath.js`), so an unsafe segment such as `_id` is
> `PATH_UNSAFE_SEGMENT`, before the data reaches the guard's create or update path.

> **Controller amendment (2026-12-08): placement creates pass the write guard.** `place_tokens` and `place_tiles`
> judge their create data with the write guard's create path (as `create_documents` does, through `prepareCreate` or
> `guardWrite` with action `create`), so its gates and path rules (`_id`, `flags.wiretap`, `_stats`, ownership) apply;
> creates are still never judged by the six write permissions, so nothing is asked. Every argument check of a call,
> the guard included, runs before any write, and a compendium actor is imported only after them. Reason: token values
> are agent-supplied paths written into token data, and every other write path is guarded.

Context: the owner asked for one call placing groups of tokens: spread or exact, hidden ("hidden until revealed"),
conditions, starting values on unlinked tokens, a name pattern, added to the combat tracker; never rolling or starting
combat (spec 6.1; §9 "Compendium import", "Combat"). Creates only, so nothing is asked. Load skills
`wiretap:wiretap-scripts`, `wiretap:wiretap-view`, `wiretap:wiretap-writes`, `foundry-vtt:foundry-combat`.

**Files:**
- Create: `src/bridge/scripts/combat.js`, `src/bridge/scripts/tokens.js`, `src/bridge/scripts/placeTokens.js`
- Turns green: `tests/unit/placeTokens.test.js`, `tests/unit/sceneCombat.test.js`
- Waits on: I3

**Interfaces:**
- Produces: `sceneCombat(scene)`, `addToCombat(scene, tokens)`, `combatantsOf(scene, tokenIds)` (`combat.js`);
  `worldActorFor(uuid)`, `placeTokens({ scene, level, groups })` (`tokens.js`); `placeTokensHandler(args, ctx)`
  (`placeTokens.js`) returning `ctx.core.placeTokens(args)`.
- Consumes: `resolveTarget({ scene, level })` (`src/bridge/view/target.js:38`; `SCENE_NOT_FOUND`, `LEVEL_NOT_FOUND`),
  `viewNumbers(scene, level, 'tokens')` (`src/bridge/view/viewCore.js:268`), `spreadPositions` (I3), `parseJson`
  (`src/bridge/scripts/writeArgs.js`), `ScriptError`.

- [ ] **Step 1: `combat.js`**: `sceneCombat` returns the combat of `game.combats` that is active and whose scene is
  this scene, else the first whose scene is this scene, else `foundry.utils.getDocumentClass('Combat').create({ scene:
  scene.id, active: false })`. `addToCombat` calls `CONFIG.Token.documentClass.createCombatants(newTokens, { combat
  })` (`client/documents/token.mjs:1558`; passing `combat` keeps Foundry from creating an active one, lines 1561-1566)
  with the tokens that have no combatant in that combat, and returns how many it added. No call starts, activates or
  updates a combat.
- [ ] **Step 2: `worldActorFor(uuid)`**: a world actor uuid resolves to that actor; a compendium actor uuid
  (`fromUuid`, pack document) resolves to the first world actor whose `_stats.compendiumSource` equals the uuid, else
  to `game.actors.importFromCompendium(pack, id, {}, { clearFolder: true })`
  (`client/documents/abstract/world-collection.mjs:80`, `fromCompendium` sets `_stats.compendiumSource` at line 115),
  once per call for the same uuid. Not an Actor: `DOC_NOT_FOUND`.
- [ ] **Step 3: `placeTokens`**, in this order, all checks before any write: resolve the scene and level; per group
  check `at` with `positions` (`ARGS_INVALID` "at and positions exclude each other."), neither (`ARGS_INVALID`),
  `positions.length !== count` when both are given (`ARGS_INVALID`), each condition id in `CONFIG.statusEffects`
  (`ARGS_INVALID`), each value parsed by `parseJson`; resolve the actor (`worldActorFor`); a linked prototype token
  (`prototypeToken.actorLink`) with `values` is `ARGS_INVALID` with a message that names `update_documents` and the
  actor uuid. Spread groups call `spreadPositions` with `at`, `count`, the prototype size, the scene's tokens on the
  level plus tokens placed earlier in the call as `occupied`, the scene's walls (`c, move, door, ds, dir, levels`) and
  `sceneRect` from `scene.dimensions` (`sceneX`, `sceneY`, `sceneWidth`, `sceneHeight`). Each token's data is
  `(await actor.getTokenDocument({ x, y, level, hidden, name }, { parent: scene })).toObject()` (`actor.mjs:337`; the
  `parent` is passed because the agent browser has no `canvas.scene`, line 340), with `{n}` in `name` replaced by 1 to
  `count` within the group, and each value set at `delta.<path>`. One `scene.createEmbeddedDocuments('Token', data)`
  for the whole call. Then for each created token, `token.actor.toggleStatusEffect(id, { active: true })` per
  condition (`actor.mjs:547`), and `addToCombat(scene, tokens)` with the tokens of the groups that set `combat`.
- [ ] **Step 4: Result**: `{ groups: [{ placed, tokens: [{ id, label }], skipped?, reason? }] }` where `label` is the
  token's view number and `skipped` / `reason` ("no free reachable space within 12 rings of the point") appear only
  when a group placed fewer than `count`.
- [ ] **Step 5: Verify** — Run: `npx vitest run tests/unit/placeTokens.test.js tests/unit/sceneCombat.test.js` —
  Expected: PASS. ESLint on the three files — Expected: no output.
- [ ] **Step 6: Commit**, message `feat: place_tokens places spread or exact tokens and adds them to the scene combat`.

### I5: edit_tokens

> **Controller amendment (2026-12-08): token value paths.** Each `values` path of `place_tokens` and `edit_tokens` is
> checked with the same path rules `update_documents` uses (`shared/docPath.js`), so an unsafe segment such as `_id` is
> `PATH_UNSAFE_SEGMENT`, before the data reaches the guard's create or update path.

Context: the owner asked that `edit_tokens` take `place_tokens`' options on existing tokens with one approval for the
whole call under `mapChanges`, naming the count and the change kinds (spec 6.2; §9: removing a combatant asks under
`worldDeletes`). Security boundary: every write still goes through the write guard and the six write permissions, and
the call asks once. Load skills `wiretap:wiretap-scripts`, `wiretap:wiretap-write-approval`, `wiretap:wiretap-writes`,
`wiretap:wiretap-write-guard`, `wiretap:wiretap-view`.

**Files:**
- Create: `src/bridge/scripts/tokenEdits.js`, `src/bridge/scripts/editTokens.js`
- Turns green: `tests/unit/editTokens.test.js`
- Waits on: I3, I4 (`combat.js`), I10 (`detail`)

**Interfaces:**
- Produces: `EDIT_KINDS`, `editTokens({ scene, level, tokens, filter, move, hidden, conditions, values, name, combat,
  reason, approval })` → `{ changed, failed?, failures? }`; `editTokensHandler(args, ctx)` returning
  `ctx.core.editTokens(args)`.
- Consumes: `approveWrite(approval, { dryRun: false, reason, detail }, prepare)`, `checkReason`, `readPermission`
  (`src/bridge/approvals/callApproval.js`); `needOf` (`needs.js`), `areaOf` (`writeAreas.js`); `prepareUpdates`,
  `runUpdates` (`writes.js:1051, 1136`); `permissionDenial` (`shared/writePermissions.js`); `spreadPositions`;
  `addToCombat`, `combatantsOf`; `viewNumbers`; `createPatternMatcher` for a `/body/flags` name filter.

- [ ] **Step 1: Selection**: exactly one of `tokens` (ids or view numbers of the level) and `filter`, else
  `ARGS_INVALID`; at least one change, else `ARGS_INVALID`; `filter.name` is `/body/` or `/body/i` (a pattern, run in
  the pattern worker) or plain text matched exactly; `filter.actor` an actor uuid (`token.actor` of a linked token, or
  the actor the token was made from, `actorId`); `filter.hidden` true or false. The selection is in view-number order.
- [ ] **Step 2: Approval**: one `approveWrite` whose `detail` is `edit_tokens: <count> tokens; changes: <kinds>` (the
  kinds of `EDIT_KINDS` the call uses, in that order, joined by `', '`). Its `prepare(needs)`: token changes (move by
  positions or by spread with the moved tokens left out of `occupied`; `move.level`; `hidden`; `name` with `{n}` in
  selection order; `values` as `delta.<path>`, refused as `ARGS_INVALID` naming `update_documents` when a selected
  token is linked) become one `UpdateEntry` on the scene with patches `tokens.<id>.<field>`, passed to
  `prepareUpdates([entry], { needs })` (the `update_documents` guard: every gate and the `mapChanges` need); a
  condition turned off on an actor that has it adds `needOf(actor, areaOf(actor), 'delete')` (a linked actor is
  `world`, a token's synthetic actor `maps`); `combat: 'remove'` adds `needOf(combatant, 'world', 'delete')` for each
  combatant of `combatantsOf`. A `readPermission(area, action)` of `deny` for a manual need throws `GATE_DENIED` with
  `permissionDenial(area, action)` before anything is asked. Creates (conditions on, combat add) add no need.
- [ ] **Step 3: Writes**, after the approval: `runUpdates(plans, { approval })`; `toggleStatusEffect(id, { active
  })` per condition and token; `addToCombat` or the deletion of the listed combatants
  (`combat.deleteEmbeddedDocuments('Combatant', ids)`); `approval.stopIfCancelled()` before each. A failure of one
  token's condition or combat write is recorded and the rest go on. Result `{ changed }` plus, when any failed,
  `failed` and `failures` (first 10, `{ token: id, code, message }` with the message cut to 120 bytes). The key is
  `token`, not `uuid`, so the write log does not list a failed token as written.
- [ ] **Step 4: Verify** — Run: `npx vitest run tests/unit/editTokens.test.js` — Expected: PASS. ESLint on both files
  — Expected: no output.
- [ ] **Step 5: Commit**, message `feat: edit_tokens changes placed tokens with one GM approval`.

### I6: place_tiles

> **Controller amendment (2026-12-08): placement creates pass the write guard.** `place_tokens` and `place_tiles`
> judge their create data with the write guard's create path (as `create_documents` does, through `prepareCreate` or
> `guardWrite` with action `create`), so its gates and path rules (`_id`, `flags.wiretap`, `_stats`, ownership) apply;
> creates are still never judged by the six write permissions, so nothing is asked. Every argument check of a call,
> the guard included, runs before any write, and a compendium actor is imported only after them. Reason: token values
> are agent-supplied paths written into token data, and every other write path is guarded.

Context: the owner asked for tiles from user-data images: props, map sections placed edge to edge, and overhead pieces
(spec 6.3; §9 "Images", "Overhead tiles"; owner call: fade, radial, vision or none, default fade). Creates only, so
nothing is asked. Load skills `wiretap:wiretap-scripts`, `wiretap:wiretap-view`, `foundry-vtt:foundry-canvas`.

**Files:**
- Create: `src/bridge/scripts/tiles.js`, `src/bridge/scripts/placeTiles.js`
- Turns green: `tests/unit/placeTiles.test.js`

**Interfaces:**
- Produces: `tileSize`, `tilePosition`, `naturalSize(src, deps = { fetch: globalThis.fetch, Image: globalThis.Image
  })`, `placeTiles({ scene, level, tiles })` → `{ tiles: [{ id, label }] }`; `placeTilesHandler(args, ctx)` returning
  `ctx.core.placeTiles(args)`.
- Consumes: `resolveTarget`, `viewNumbers(scene, level, 'tiles')`, `ScriptError`.

- [ ] **Step 1: Sizing** (`tileSize`; results `Math.round`ed, since tile `width` / `height` are integers,
  `common/documents/tile.mjs`): `spaces n` → width `n * gridSize`, height by the natural aspect; `pixelsPerSpace p`
  → both natural sides times `gridSize / p`; `width` and `height` as given, one alone keeping the aspect; none → the
  natural size. More than one form is `ARGS_INVALID`.
- [ ] **Step 2: Position** (`tilePosition`): `anchor: 'center'` (default) puts the tile's centre on `at`,
  `'topLeft'` its top-left; `next` puts it against the neighbour's side with the top edges aligned (left, right) or
  the left edges aligned (top, bottom), as the T4 values show. `at` with `next` is `ARGS_INVALID` "at and next exclude
  each other."; neither is `ARGS_INVALID`; a neighbour not found on the level, or with a non-zero `rotation`, is
  `ARGS_INVALID`.
- [ ] **Step 3: `naturalSize`**: `deps.fetch(src, { method: 'HEAD' })` that is not ok (or rejects) is
  `FILE_NOT_FOUND`; then an `Image` load giving `naturalWidth` / `naturalHeight`, its error event `IMAGE_UNREADABLE`.
  A plain image load needs no canvas (spec §9).
- [ ] **Step 4: Layer**: `ground` → `elevation: level.elevation.base`, `occlusion.modes: []`; `overhead` →
  `elevation: level.elevation.top` (Foundry's tile palette sets an overhead tile's elevation to the level's top,
  `client/applications/sheets/palette/tile-palette.mjs:93-97`),
  `ARGS_INVALID` when that top is not finite; `occlusion.modes` `[CONST.OCCLUSION_MODES.FADE]` (default),
  `[RADIAL]`, `[VISION]`, or `[]` for `none` (`common/constants.mjs:1040`, `common/documents/tile.mjs:60`).
- [ ] **Step 5: Create**: every tile of the call in one `scene.createEmbeddedDocuments('Tile', data)` with
  `texture.src`, `width`, `height`, `x`, `y`, `rotation` (default 0), `hidden` (default false), `elevation`,
  `occlusion` and `levels: [level id]`. `next` names a tile that exists before the call. Result: ids and view numbers.
- [ ] **Step 6: Verify** — Run: `npx vitest run tests/unit/placeTiles.test.js` — Expected: PASS. ESLint — no output.
- [ ] **Step 7: Commit**, message `feat: place_tiles places sized props, map sections and roofs`.


### I7: Search operators, sort and cross-parent search

Context: the owner chose the operators `=` `!=` `<` `<=` `>` `>=` `~/pattern/` `!~/pattern/`, a sort, and search of an
embedded class across every parent; a filter without an operator keeps meaning "equals" (spec 6.4, §9 "Sort"; owner
call 2026-12-08). The work caps (`SEARCH_SCAN_MAX` 2,000, `SEARCH_EXPORT_MAX` 300), the exclusions and the 4,000 B page
stay as they are. A JavaScript pattern can run for a very long time on some inputs, so patterns run in the existing
pattern worker (`src/bridge/scripts/patternMatcher.js`, chosen for `find_files`) under a time limit that refuses and
writes one warning line. Load skills `wiretap:wiretap-scripts`.

**Files:**
- Create: `src/bridge/scripts/searchFilters.js`
- Modify: `src/bridge/scripts/search.js`, `src/bridge/scripts/searchDocuments.js` (passes `sort` and `parentType`),
  `src/bridge/scripts/patternMatcher.js`
- Turns green: `tests/unit/searchFilters.test.js`, the new tests of `tests/unit/searchDocuments.test.js` and
  `tests/unit/patternMatcher.test.js`

**Interfaces:**
- Produces: `FILTER_PATTERN_MAX_CHARS = 100`, `FILTER_PATTERN_TIME_MAX_MS = 5000`, `parseFilterOp`, `matchesValue`,
  `compareSortEntries` (File structure); `searchDocuments(params, signal, deps = { createPatternMatcher })` with
  `params.sort` `{ path, direction }` and `params.parentType`; `createPatternMatcher(body, deps = { Worker:
  globalThis.Worker }, flags = 'i')`.

- [ ] **Step 1: Grammar** (`parseFilterOp`): the operator starts at the first of the characters `= ! < > ~` in the
  filter and is the longest of `!~`, `!=`, `<=`, `>=`, `<`, `>`, `=`, `~` found there; the path is the text before it
  (checked by today's `parseSearchPath`), the value the text after. No operator character is `ARGS_INVALID` naming the
  filter (cut as today). `<` `<=` `>` `>=` need a value that is a finite number (`number` set), else `ARGS_INVALID`.
  `~` / `!~` need `/body/` or `/body/i`, `body` at most 100 characters and compiling with its flags, else
  `ARGS_INVALID`.
- [ ] **Step 2: Matching** (`matchesValue`): a missing or non-scalar value never matches, for every operator; `=` is
  today's `String(actual) === value` and `!=` its negation; `<` `<=` `>` `>=` match only a value of type number. A
  cheap top-level `name` / `type` / `folder` value is tested without an export, as today, for every operator. Pattern
  filters are tested after the other filters of the candidate pass, in batches (`SEARCH_BATCH_SIZE`), through one
  matcher per pattern filter per call (`test(values, remaining)`, `remaining` = 5,000 ms minus the pattern time used
  so far); a `null` answer throws `ScriptError('PATTERN_TIMEOUT', 'A filter pattern ran past 5000 ms; nothing was
  returned. Use a simpler pattern.', { limit: { budget: 'FILTER_PATTERN_TIME_MAX_MS', value: <ms used>, limit: 5000 }
  })` (`callTool` writes the warning line). Matchers close in a `finally` and on abort. `!~` is the negation of the
  pattern result for a present value.
- [ ] **Step 3: Sort**: a sort entry is `{ value, uuid }` where `value` is the scalar at `sort.path` (numbers kept as
  numbers, other scalars as `String`, missing `undefined`). `compareSortEntries`: present before missing in both
  directions; `asc` puts numbers before text, numbers by value, text by `localeCompare` with no locale argument; `desc`
  reverses the order of present values; ties by uuid ascending. With `sort`, the call scans candidates in today's name
  order within the caps, orders the matches, and returns those after the cursor's position; the cursor is base64url
  JSON `{ s: '<path> <direction>', v: <value>, u: <uuid> }`, and a cursor made without a sort, or for another path or
  direction, is `CURSOR_INVALID`. A sorted page cut by a cap is ordered over the scanned candidates and says `cut`
  (spec §9). The sort path is exported like a filter path and counts among the pack index paths (`indexPathsOf`, at
  most 5).
- [ ] **Step 4: Cross-parent**: `parentType` with `parentUuid` or `pack` is `ARGS_INVALID` "parentType excludes
  parentUuid and pack."; a `parentType` whose class does not embed `documentName`
  (`CONFIG[parentType].documentClass.metadata.embedded`) is `ARGS_INVALID`. The candidates are the embedded documents
  of that class in every readable world document of `parentType`, judged and exported like `parentUuid` candidates,
  under the same caps; rows carry the embedded uuid.
- [ ] **Step 5: `patternMatcher.js`**: the worker compiles `new RegExp(body, flags)` with the flags sent; `findFiles`
  keeps the default `'i'`.
- [ ] **Step 6: Verify** — Run: `npx vitest run tests/unit/searchFilters.test.js tests/unit/searchDocuments.test.js tests/unit/patternMatcher.test.js tests/unit/findFiles.test.js`
  — Expected: PASS. ESLint on the four files — no output.
- [ ] **Step 7: Commit**, message `feat: search_documents filter operators, sort and cross-parent search`.

### I8: update_matching

> **Controller amendment (2026-12-08): `update_matching` timeout.** `update_matching` declares the shared `timeoutMs`
> argument with `execute_macro`'s bounds (1 to 2^31 - 1 - 2,000 ms; the sidecar reads it and waits `timeoutMs` + 2 s),
> so an edit of many documents can run past the 8,000 ms script limit; the guide skill tells the agent to pass one for a
> large edit. Reason: up to 1,000 writes one parent at a time may not fit 8,000 ms, and a timeout stops the call partway.

Context: the owner asked for one tool that changes every document a search matches, with a dry run, one GM approval,
at most 1,000 documents, and `+=` / `*=` (spec 6.5, §9 "update_matching details"). Security boundary: one approval
covers up to 1,000 writes, so every write still passes the `update_documents` guard (every gate and the six write
permissions), Always deny refuses before anything is asked, the documents are counted again after the answer, and a
cancel stops the writes. Load skills `wiretap:wiretap-scripts`, `wiretap:wiretap-writes`, `wiretap:wiretap-write-guard`,
`wiretap:wiretap-write-approval`.

**Files:**
- Create: `src/bridge/scripts/matching.js`, `src/bridge/scripts/updateMatching.js`
- Turns green: `tests/unit/updateMatching.test.js`
- Waits on: I7, I10

**Interfaces:**
- Produces: `MATCH_MAX = 1000`, `DRY_RUN_NAMES_MAX = 10`, `updateMatching({ documentName, type, query, filters, pack,
  parentUuid, parentType, sort, changes, dryRun = false, reason, approval, signal })`; `updateMatchingHandler(args,
  ctx)` returning `ctx.core.updateMatching({ ...args, signal: ctx.signal })`.
- Consumes: `searchDocuments` (I7), `compareSortEntries`, `approveWrite` / `checkReason`, `prepareUpdates` /
  `runUpdates` (`writes.js:1051, 1136`), `parseJson`, `ScriptError`, `getBudget('SEARCH_MAX_LIMIT')`.

- [ ] **Step 1: Arguments**: `checkReason(reason)`; each change's `value` through `parseJson`; `op` default `=`; a `+=`
  or `*=` value that is not a finite number is `ARGS_INVALID`.
- [ ] **Step 2: Matches**: page through `searchDocuments` with the search arguments, no sort, `limit`
  `SEARCH_MAX_LIMIT`, `fields: [sort.path]` when sorting, following `nextCursor` until there is none (so the scan and
  export caps bound each page, not the call), counting every match. More than `MATCH_MAX` is `ScriptError('MATCH_LIMIT',
  '<count> documents match; at most 1000 can be changed in one call. Narrow the search.')`, in a dry run too (a size
  rule, so no warning line). A match in a locked pack (`game.packs.get(id).locked`) is `PACK_LOCKED` with today's text
  "The pack is locked; unlock it in Foundry first." before anything is asked.
- [ ] **Step 3: Dry run**: `{ dryRun: true, count, names }` with the first `DRY_RUN_NAMES_MAX` names, ordered by
  `compareSortEntries` over the sort values when `sort` is given, else in search order. Nothing is asked.
- [ ] **Step 4: Real run**: count the matches (Step 2), then `approveWrite(approval, { dryRun: false, reason, detail
  }, prepare)` with `detail` `update_matching: <count> <documentName> documents; filters: <items>; changes:
  <changes>`, where the filter items are `type=<type>` (when given), `query=<query>` (when given), then each filter,
  joined by `' | '` (`none` when there are none), and the changes are `<path> <op> <value text>` joined by `' | '`.
  `prepare(needs)` uses the matches of Step 2 on its first run and searches again on its second, so a change while the
  GM is asked makes the need signatures differ (`APPROVAL_STALE`, nothing written). For each match it builds one
  `UpdateEntry`: a world or pack document `{ uuid, patches }`; an embedded document `{ uuid: <parent uuid>, patches:
  [{ path: '<collection>.<id>.<path>' }] }` with the parent's collection name for the class (`docPath` addresses an
  embedded document by `_id`, `shared/docPath.js` header). `+=` / `*=` read the current value from the document's
  source; a missing or non-number value records `{ target: uuid, code: 'VALUE_NOT_NUMBER', message }`. Each entry is
  judged alone by `prepareUpdates([entry], { needs: <a scratch need list> })`: `VALIDATION_FAILED` records a failure
  for that document; any other error refuses the call (a gate, a permission deny, a path rule). The entries that pass
  are grouped (one entry per world or pack document, one per parent holding all its passing embedded documents) and
  passed to `prepareUpdates(grouped, { needs })`, whose plans are returned.
- [ ] **Step 5: Writes**: each plan by `runUpdates([plan], { approval })` in turn (one parent at a time, not atomic,
  as `batch`), catching an error as a failure of that plan's documents and going on; `approval.stopIfCancelled()`
  before each plan. Result `{ changed, failed }` plus `failures` (first 10, `{ target, code, message }`, message cut
  to 120 bytes) when any failed. The key is `target`, not `uuid`, so the write log does not list a failed document as
  written.
- [ ] **Step 6: Verify** — Run: `npx vitest run tests/unit/updateMatching.test.js` — Expected: PASS. ESLint — no output.
- [ ] **Step 7: Commit**, message `feat: update_matching changes every match of a search with one GM approval`.

### I9: Approval detail on the sidecar

Context: the single approvals of `edit_tokens` and `update_matching` must show the count, the filter and the changes
(spec 6.2, 6.5). The sidecar checks every `bridge:approvalAsk` payload before it puts a question to the MCP client, so
the new `detail` text is checked and cleaned there like the reason. Protocol change (buddy-checked). Load skills
`wiretap:wiretap-write-approval`, `wiretap:wiretap-agents`, `wiretap:wiretap-sidecar`.

**Files:**
- Modify: `shared/writePermissions.js` (after `REASON_MAX_CHARS`, line 78), `shared/approvalAsk.js`,
  `shared/protocol.js` (`BridgeApprovalAsk` typedef), `server/foundryBridge.ts` (the question built near lines 979-982),
  `server/approvalElicit.ts`
- Turns green: the new tests of `tests/unit/approvalAsk.test.js`, `tests/unit/approvalElicit.test.js`,
  `tests/integration/approvalAsk.test.js`

**Interfaces:**
- Produces: `DETAIL_MAX_CHARS = 500` (`shared/writePermissions.js`); `APPROVAL_DETAIL_MAX_BYTES = 1500`
  (`shared/approvalAsk.js`); `sanitizeApprovalAsk` keeps an optional `detail` (a string of at most 500 characters,
  else refused with the reason "the detail is not a string of at most 500 characters"), cleaned with `cleanForLog` to
  1,500 bytes; `ApprovalQuestion.detail?: string`; `elicitationMessage` writes the row lines, then the detail line,
  then the reason; past `ELICITATION_MAX_BYTES` (2,000) it cuts the reason first, then the detail.

- [ ] **Step 1:** Make the changes above. **Step 2: Verify** — Run: `npx vitest run tests/unit/approvalAsk.test.js tests/unit/approvalElicit.test.js tests/integration/approvalAsk.test.js`
  and `npm run typecheck` — Expected: PASS. ESLint on the five files — no output.
- [ ] **Step 3: Commit**, message `feat: approval questions carry a detail line through the sidecar`.

### I10: Approval detail in the GM client

Context: as I9, on the GM client side: the tool's `detail` goes through `approveWrite` into the question, to the
approval window and to the sidecar. Load skills `wiretap:wiretap-write-approval`, `wiretap:wiretap-client`,
`web-ui:svelte-5`, `foundry-vtt:foundry-svelte`.

**Files:**
- Modify: `src/bridge/approvals/callApproval.js`, `src/bridge/approvals/sidecarApproval.js` (the emit near line 52),
  `src/components/WriteApproval.svelte`
- Turns green: the new tests of `tests/unit/callApproval.test.js`, `tests/unit/sidecarApproval.test.js`,
  `tests/unit/WriteApproval.test.js`
- Waits on: I9 (`DETAIL_MAX_CHARS`)

**Interfaces:**
- Produces: `approveWrite(approval, { dryRun, reason, detail }, prepare)` passing `detail` (cut to `DETAIL_MAX_CHARS`)
  to `approval.ask(missing, reason, detail)`; `ask` adds `detail` to the `ApprovalRequest` only when given;
  `ApprovalRequest.detail?: string`; `sidecarApproval.js` emits `detail` when present; the window shows it as plain
  text in `<p class="wiretap-approval__detail">` before the reason, styled in the component's own block (no `:global`).
  Check that the approval queue and `WriteApprovalApp.js` pass the request object through unchanged; if either copies
  listed fields, stop and report (that file is not in this task).

- [ ] **Step 1:** Make the changes above. **Step 2: Verify** — Run: `npx vitest run tests/unit/callApproval.test.js tests/unit/sidecarApproval.test.js tests/unit/WriteApproval.test.js tests/unit/WriteApprovalApp.test.js`
  — Expected: PASS. `npx eslint` on the three files and `npm run stylelint` — clean.
- [ ] **Step 3: Commit**, message `feat: the approval window shows the tool's detail line`.

### I11: Registration, core operations and the user-facing skill

> **Controller amendment (2026-12-08): `update_matching` timeout.** `update_matching` declares the shared `timeoutMs`
> argument with `execute_macro`'s bounds (1 to 2^31 - 1 - 2,000 ms; the sidecar reads it and waits `timeoutMs` + 2 s),
> so an edit of many documents can run past the 8,000 ms script limit; the guide skill tells the agent to pass one for a
> large edit. Reason: up to 1,000 writes one parent at a time may not fit 8,000 ms, and a timeout stops the call partway.

Context: the four tools reach agents only once registered; plugin tools reach the same operations through
`ctx.core`, bound to the call's approval as `resetFog` is (`src/bridge/scripts/core.js:107-138`). The guide skill
teaches the operators, sort, placing tokens and tiles, and the rule to dry-run `update_matching` first and back up the
matches with `backup_documents` first (spec 6.5, 6.6). Load skills `wiretap:wiretap-scripts`,
`wiretap:wiretap-addon-skills`.

**Files:**
- Modify: `src/bridge/scripts/index.js`, `src/bridge/scripts/core.js`, `skills/wiretap/SKILL.md`,
  `skills/wiretap/reference.md`
- Turns green: `tests/unit/{shippedScriptList,scriptCore,writeScripts,contextBudget,shippedSkill}.test.js`,
  `tests/integration/readTools.test.js`, and with I2 `tests/unit/schemaStrict.test.js`
- Waits on: I1, I2, I4, I5, I6, I8

**Interfaces:**
- `SHIPPED_SCRIPTS` gains, after `reset_fog`: `place_tokens` (`placeTokensHandler`), `edit_tokens`
  (`editTokensHandler`), `place_tiles` (`placeTilesHandler`), `update_matching` (`updateMatchingHandler`).
- `scriptCore` gains `placeTokens`, `editTokens`, `placeTiles`, `updateMatching`; `bindCore` binds all four.

- [ ] **Step 1:** Register and bind.
- [ ] **Step 2: Skill**: `SKILL.md` names the four tools as `mcp__wiretap__<tool>` and says to run `update_matching`
  with `dryRun: true` first and to save the matches with `backup_documents` before the real run, staying within the 86
  lines `tests/unit/shippedSkill.test.js` allows (it is at 86 today: merge or move lines into `reference.md` to make
  room); `reference.md` holds the filter operators with one example each, `sort`, `parentType`, and how to place
  tokens (spread, reach, levels, combat) and tiles (the three size forms, anchors, `next`, layers).
- [ ] **Step 3: Verify** — Run: `npx vitest run tests/unit/shippedScriptList.test.js tests/unit/scriptCore.test.js tests/unit/writeScripts.test.js tests/unit/contextBudget.test.js tests/unit/shippedSkill.test.js tests/unit/schemaStrict.test.js tests/integration/readTools.test.js`
  — Expected: PASS. ESLint on the two code files — no output.
- [ ] **Step 4: Commit**, message `feat: register place_tokens, edit_tokens, place_tiles and update_matching`.

### I12: Every test together

Context: the owner: "first build the failing tests, make sure they all fail, do all the work, then test them all". This
task runs the whole suite once I1 to I11 have landed and records the measurements the docs need. It changes no source
file. Load skill `wiretap:wiretap-build-test`.

**Files:** none changed; output in `debug/dumps/m24-unit.txt`, `debug/dumps/m24-e2e.json` (never committed).

- [ ] **Step 1:** Run `npm test` — Expected: 0 failed; record files, passed and skipped. Run `npm run typecheck`,
  `npm run eslint`, `npm run stylelint` — Expected: each exits 0.
- [ ] **Step 2:** Check the shared resources are free (T11, Step 1).
- [ ] **Step 3:** Run (PowerShell) `$env:PLAYWRIGHT_JSON_OUTPUT_NAME = 'debug/dumps/m24-e2e.json'; npx playwright test --reporter=list,json`
  — Expected: every test passes, the new specs included; the global teardown reports no leftover (census zero).
- [ ] **Step 4:** `npm run build`, recycle the e2e-only chunks in `dist/` with `trash` (forward-slash paths),
  `npm run check:release` — Expected: passes.
- [ ] **Step 5:** `node tests/measure/measureContext.mjs` — record the tool count, the total definition bytes and each
  new tool's listed size (and which pass 800 B).
- [ ] **Step 6: Report** the counts and measurements. Any failure in Steps 1 to 4 stops everything.

### I13: Documentation, skills and graph

Context: project rule: a plan is complete only when the tracking files and every touched `wiretap-*` skill describe the
current state; spec 6.6 lists the documents the owner asked for. Load `wiretap:wiretap-codebase-core` (its
skill-maintenance procedure) and each skill named below before editing it.

**Files:**
- Modify: `docs/PLAN.md`, `docs/PROGRESS.md`, `docs/TODO.md`, `README.md`, `docs/README.md`; `docs/OPEN_BUGS.md` /
  `docs/POST_WORK_FINDINGS.md` only for bugs or anomalies the run found
- Modify (outside the repo, not committed): skills under
  `C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/`
- Waits on: I12

- [ ] **Step 1: `docs/PLAN.md`** (forward-looking only: no measured results, counts of work or dates): D36 edited in
  place (an approval question carries the tool's plain-text detail line; `edit_tokens` and `update_matching` ask once
  for the whole call); new D42 "Scene building" (the four placement rules: spread rings and their 12-ring radius, the
  straight-line reach rule and the wall, door and one-way rules, token data from `getTokenDocument`, compendium actor
  reuse, the combat rule, the tile size forms, layers and occlusion modes) and D43 "Query and bulk edit" (the operator
  grammar, the sort order, cross-parent search, the pattern worker and its 5,000 ms limit, `update_matching`'s 1,000
  cap, re-search and single approval); the decision or section that lists the `ctx.core` operations (search PLAN.md for
  `ctx.core`) gains the four; §2.9 rows for `place_tokens`, `edit_tokens`, `place_tiles`, `update_matching` and the
  changed `search_documents` row; the M24 section (line near 1007, "Planned.") becomes a short description with the
  spec and plan links.
- [ ] **Step 2: `docs/PROGRESS.md`**: an M24 row with the commits, the I12 counts and the definition measurement.
- [ ] **Step 3: `docs/TODO.md`**: delete the range-and-sort item (lines 147-148); narrow the condition-toggle item
  (lines 149-150) to actors that have no token on a scene (tokens' conditions are toggled by `edit_tokens` and
  `place_tokens`); delete anything else M24 delivered.
- [ ] **Step 4: `README.md`**: the four tools in the tool list, the new `search_documents` arguments, the approval
  detail line, and the four new `ctx.core` operations in the plugin section. `docs/README.md` indexes the spec and
  this plan.
- [ ] **Step 5: Skills** (current state, not a changelog; measure each `SKILL.md` under 20,000 characters after
  editing): `wiretap-scripts` (the new files, the search grammar), `wiretap-write-approval` (the detail line),
  `wiretap-writes` (the two tools that write through `prepareUpdates`), `wiretap-view` (the new users of
  `viewNumbers`), `wiretap-mcp-bridge` (the tool list), `wiretap-agents` (the elicitation message order),
  `wiretap-codebase-core` (subsystem map), `wiretap-build-test` (the new e2e specs and helper). If `wiretap-scripts`
  passes roughly 250 lines, apply the growth rule: create a `wiretap-build` skill owning
  `src/bridge/scripts/{placement,combat,tokens,tokenEdits,tiles,placeTokens,editTokens,placeTiles,buildDefinitions}.js`
  and their tests, and add it to `.claude/CLAUDE.md`'s skills list and the core skill's subsystem map.
- [ ] **Step 6: Graph**: `graphify update .` — Expected: completes without error.
- [ ] **Step 7: Commit** the repo files, message `docs: M24 build scenes and query in the plan, progress, TODO and
  README`.

---


## Lanes

Phase 1 (T1 to T11) runs first; every phase-1 task must land and pass its group review before any phase-2 task starts.
Within a phase, tasks with no shared file and no shared resource run at once, at most 4 builders at the same time.
Test tasks and work tasks never run at the same time. e2e runs (T11, I12) run one at a time. "phase 1" in "Waits on"
means every phase-1 task has landed and its group passed.

| Task | Writes | Shared resources | Waits on | Review group | Review timing |
|---|---|---|---|---|---|
| T1 placement tests | `tests/unit/placement.test.js` | none | none | R1 tokens | phase end |
| T2 place_tokens tests | `tests/unit/{placeTokens,sceneCombat}.test.js` | none | none | R1 | phase end |
| T3 edit_tokens tests | `tests/unit/editTokens.test.js` | none | none | R1 (buddy check with I5) | phase end |
| T4 place_tiles tests | `tests/unit/placeTiles.test.js` | none | none | R2 tiles | phase end |
| T5 search tests | `tests/unit/{searchFilters,searchDocuments,patternMatcher}.test.js` and the old-grammar tests its search finds | none | none | R3 query | phase end |
| T6 update_matching tests | `tests/unit/updateMatching.test.js` | none | none | R3 (buddy check with I8) | phase end |
| T7 approval detail tests | `tests/unit/{callApproval,sidecarApproval,approvalAsk,approvalElicit,WriteApproval}.test.js`, `tests/integration/approvalAsk.test.js` | none | none | R4 approval (buddy check with I9, I10) | phase end |
| T8 definition and registration tests | `tests/unit/{buildDefinitions,shippedScriptList,scriptCore,writeScripts,contextBudget,schemaStrict,shippedSkill}.test.js`, `tests/unit/{scriptFixtures,contextBudgetHarness}.js`, `tests/integration/readTools.test.js` | none | none | R5 registration | phase end |
| T9 e2e tokens and tiles | `tests/e2e/{buildScenes.js,buildScenes.spec.js}` | none | none | R6 e2e | phase end |
| T10 e2e search and matching | `tests/e2e/searchMatching.spec.js` | none | none | R6 | phase end |
| T11 e2e red run | `debug/dumps/m24-e2e-red-run.txt` (rebuilds `dist/`; writes the file fixture in Foundry `Data/`) | live Foundry :30000 and sidecar ports 31416 to 31419; `dist/`; Foundry `Data/` and the `test-titan` world configuration | T9, T10 | R6 | phase end |
| I1 definitions | `src/bridge/scripts/{buildDefinitions,matchDefinitions,definitions}.js` | none | phase 1 | R5 | on landing |
| I2 uncapped lists | `shared/schemaValidate.js` | none | phase 1 | R5 | on landing |
| I3 placement | `src/bridge/scripts/placement.js` | none | phase 1 | R1 | on landing |
| I4 place_tokens | `src/bridge/scripts/{combat,tokens,placeTokens}.js` | none | I3 | R1 | on landing |
| I5 edit_tokens | `src/bridge/scripts/{tokenEdits,editTokens}.js` | none | I3, I4, I10 | R1 (buddy check with T3) | on landing |
| I6 place_tiles | `src/bridge/scripts/{tiles,placeTiles}.js` | none | phase 1 | R2 | on landing |
| I7 search | `src/bridge/scripts/{searchFilters,search,searchDocuments,patternMatcher}.js` | none | phase 1 | R3 | on landing |
| I8 update_matching | `src/bridge/scripts/{matching,updateMatching}.js` | none | I7, I10 | R3 (buddy check with T6) | on landing |
| I9 approval detail, sidecar | `shared/{writePermissions,approvalAsk,protocol}.js`, `server/{foundryBridge,approvalElicit}.ts` | none | phase 1 | R4 (buddy check with T7, I10) | on landing of I10 |
| I10 approval detail, client | `src/bridge/approvals/{callApproval,sidecarApproval}.js`, `src/components/WriteApproval.svelte` | none | I9 | R4 (buddy check with T7, I9) | on landing |
| I11 registration and skill | `src/bridge/scripts/{index,core}.js`, `skills/wiretap/{SKILL,reference}.md` | none | I1, I2, I4, I5, I6, I8 | R5 | on landing |
| I12 every test together | `debug/dumps/` (rebuilds `dist/`) | live Foundry :30000 and sidecar ports 31416 to 31419; `dist/`; Foundry `Data/` and the `test-titan` world configuration | I1 to I11 | R6 | on landing |
| I13 docs and skills | `docs/`, `README.md`, `.claude/CLAUDE.md` (only if a skill is added), `graphify-out/`, the plugin skills folder | none | I12 | R7 docs | on landing |

A suggested phase-2 order within the 4-builder cap: I1, I2, I3, I7 first; then I4, I6, I9; then I10; then I5, I8; then
I11; then I12; then I13.

| Stop | Where | Kind |
|---|---|---|
| Phase gate: no phase-2 task starts until every phase-1 task has landed and its group passed review | between T11 and I1 | stops everything |
| A phase-1 test passes before the work, other than those a task names as pinning kept behaviour | T1 to T10, the "see them fail" step | stops this lane |
| A file a T task's search finds is listed by another task of the same phase | T5, T7, T8 Files | stops this lane (wait for that task to land, then continue) |
| Live Foundry or a sidecar port is busy, or another e2e run is active | T11 Step 1, I12 Step 2 | stops this lane |
| An e2e test fails in T11 for a reason other than the missing feature | T11 Step 2 | stops this lane |
| The e2e census is not zero | T11 Step 2, I12 Step 3 | stops everything |
| A phase-2 implementer finds a phase-1 test wrong | every I task | stops this lane |
| The approval queue or `WriteApprovalApp.js` copies listed request fields, so `detail` cannot reach the window within I10's files | I10 | stops this lane |
| The write guard or path grammar refuses a `tokens.<id>.delta.<path>` patch, so token values cannot go through the `update_documents` guard | I5, I12 | stops everything (controller decision on how values are written) |
| Any test, typecheck, lint or build failure in the full run | I12 | stops everything |
| A buddy check ends with a disagreement the reviewers did not settle | I5 with T3, I8 with T6, I9 and I10 with T7 | stops this lane |
| A third fix round still leaves review findings open | any task | stops this lane |

---

## Spec deltas and controller calls

**Controller call (2026-12-08): compendium groups.** For a compendium actor with no world copy, the agent's values and
every other argument are checked before the import; the token data built from the imported actor is then judged by
the create guard before any token is created. A refusal at that second check leaves the imported actor in the world
(it is the reusable world copy, found again by `_stats.compendiumSource`), and the refusal text says so.


**Controller amendment (2026-12-08): token value paths.** Each `values` path of `place_tokens` and `edit_tokens` is
checked with the same path rules `update_documents` uses (`shared/docPath.js`), so an unsafe segment such as `_id` is
`PATH_UNSAFE_SEGMENT`, before the data reaches the guard's create or update path.


**Controller amendment (2026-12-08): placement creates pass the write guard.** `place_tokens` and `place_tiles`
judge their create data with the write guard's create path (as `create_documents` does, through `prepareCreate` or
`guardWrite` with action `create`), so its gates and path rules (`_id`, `flags.wiretap`, `_stats`, ownership) apply;
creates are still never judged by the six write permissions, so nothing is asked. Every argument check of a call,
the guard included, runs before any write, and a compendium actor is imported only after them. Reason: token values
are agent-supplied paths written into token data, and every other write path is guarded.


**Controller amendment (2026-12-08): occupancy on gridded scenes.** On square and hex grids, a candidate is taken
when any grid space it would cover is covered by a token already there or placed earlier: the spaces a token covers are
the grid offsets of its block of spaces (its size in spaces is the inverse of Foundry's
> `TokenDocument#getSize`, `common/documents/token.mjs:481-495`, so a 2-high token on a row hex grid, 1.75 `sizeY`
> tall, covers 2 rows), starting from the space
that holds the centre of its first space (`grid.getOffset` of a point inside the space, never of the bounding
rectangle's corner, which on a hex grid lies in a neighbouring space), compared as offset keys. Rectangle overlap is used only on gridless scenes. Reason: hex spaces interlock, so neighbouring hex
tokens' bounding rectangles overlap and a rectangle test would refuse every neighbour of a placed token.


**Controller amendment (2026-12-08): `update_matching` timeout.** `update_matching` declares the shared `timeoutMs`
argument with `execute_macro`'s bounds (1 to 2^31 - 1 - 2,000 ms; the sidecar reads it and waits `timeoutMs` + 2 s),
so an edit of many documents can run past the 8,000 ms script limit; the guide skill tells the agent to pass one for a
large edit. Reason: up to 1,000 writes one parent at a time may not fit 8,000 ms, and a timeout stops the call partway.


Values a builder cannot choose alone (spec §8 "Left to the builder"), each a **controller call** the owner can see:

1. **Spread radius: 12 rings; ring step: one grid space** (`SPREAD_RINGS_MAX`). Controller call. Reason: rings 0 to 12
   hold 625 spaces on a square grid (25 x 25), more than any encounter group, while bounding the work per group.
2. **Failure caps: the first 10 failures, each message cut to 120 bytes, with the true count** (`ERROR_MAX_FAILURES`
   of `shared/budgets.js`, the cap `ScriptError` details already use). Controller call. Reason: ten failures with
   their codes are enough to act on, and the ack stays within 4,000 B however many of 1,000 documents fail.
3. **Pattern length cap: 100 characters** (`FILTER_PATTERN_MAX_CHARS`). Controller call. Reason: the same cap
   `find_files` uses (`FIND_PATTERN_MAX_CHARS`), so one rule holds for every Wiretap pattern.
4. **Pattern time: 5,000 ms per call, refused with `PATTERN_TIMEOUT` and one warning line**. Controller call.
   Reason: a pattern can run for a very long time on some inputs; 5,000 ms is `find_files`' walk time and stays under
   the 8,000 ms script limit; the owner's rule makes a process-protecting limit refuse and warn.

Choices the spec leaves open, recorded so a reviewer can check them:

- `update_matching` pages through the whole search, each page under today's scan and export caps, instead of stopping
  at the first page's caps (G4: "change every document that matches a search"; with one page, 300 exports would be the
  real limit, not 1,000). More than 1,000 matches is refused with the full count, in a dry run too.
- The approval question gains a plain-text `detail` line, carried through `approveWrite`, the `bridge:approvalAsk`
  payload, the sidecar check and the MCP client's question (spec 6.2 and 6.5 ask the question to show the count, the
  filter and the changes; today it shows only rows and the agent's reason).
- `ctx.core` gains `placeTokens`, `editTokens`, `placeTiles` and `updateMatching`, bound to the call's approval as
  `resetFog` is, because a handler reaches its call's approval only through `ctx.core`. Plugin tools can call them.
- The four new tools join `UNCAPPED_LIST_TOOLS`: their lists declare no `maxItems`, since an item cap would refuse
  (owner: size rules warn).
- `positions` are token top-left points (Foundry's `x` / `y`); `at` is the point to spread around or the tile anchor.
- `edit_tokens` writes token changes as one update of the scene (`tokens.<id>.<field>` patches through
  `prepareUpdates`), and values as `delta.<path>` patches; `values` with a linked token refuses the whole call naming
  `update_documents`, as `place_tokens` does (spec 6.2 "unlinked only, as above").
- `filter.name` of `edit_tokens` is `/body/` or `/body/i` (run in the pattern worker) or exact text.
- Sort `desc` reverses the order of present values (text before numbers); missing values are last in both directions.
- Failure entries name a document under `target` (`update_matching`) or `token` (`edit_tokens`), never `uuid`, because
  the write log lists every string under a `uuid` key as a written document (`server/writeLog.ts:119-168`).
- A new combat is `{ scene, active: false }`; Wiretap passes it to `createCombatants` so Foundry never creates an
  active one.
- `FILE_NOT_FOUND` comes from a `HEAD` fetch that is not ok; `IMAGE_UNREADABLE` from the image load's error.
- A ground tile's elevation is the level's `elevation.base` (Foundry's default for a new tile on a level,
  `client/canvas/placeables/tile.mjs:461`).
- e2e combats have no name to record, so the tokens spec deletes the combats of its test scenes in `afterAll`.
