# Milestone 2 — Build scenes and query: design

Date: 2026-12-05. Status: approved by the owner (2026-12-05; calls of §8 confirmed 2026-12-08). Second of four milestones agreed in the 2026-12-05 brainstorm.
Depends on milestone 1 (`view_scene` and its numbers, `find_files`, the write log). Execution method: parallel
(`parallel-subagent-development`) in two phases. Phase 1: agents write every failing test of the milestone (unit,
integration and e2e), and each test is run and shown to fail. Phase 2: agents do all the work. Then every test runs
together. Several agents may run at once, but all in the same phase: never writing tests and doing work at the same
time.

## 1. Intent

The owner wants agents to populate a scene for a combat encounter and to query and change documents with as little
context as possible. Today:

- A token can be created with `create_documents`, but the agent builds the token data by hand (prototype token,
  linked or unlinked, names) and places it blind.
- A tile can be created the same way, with no sizing help and no picture to check.
- `search_documents` filters match exact text only: no number ranges ("cost between 100 and 500"), no pattern
  match inside a value, no sort, and embedded documents are searched one parent at a time.
- Changing every match costs a search plus an `update_documents` call with every uuid passing through context.

Success: one call places six hidden goblins, reachable from a point without crossing walls, on the right level, added
to the combat tracker; one call places props, map sections or roofs from user-data images; one call finds every item
priced 100 to 500; one call (after a dry run) raises their price by 10%.

## 2. Goals, non-goals, anti-goals

Goals:

- G1. `place_tokens` and `edit_tokens`.
- G2. `place_tiles`.
- G3. `search_documents` filter operators, sort, and search of an embedded class across every parent.
- G4. `update_matching`: change every document that matches a search.

Non-goals:

- Rolling initiative, starting or running combat (owner: left to the GM and other modules).
- Encounter selection, difficulty, or any game-system stat knowledge (a system add-on, later).
- Moving or resizing tiles through a new tool (stays with `update_documents`).

Anti-goals:

- A placement that puts a token where it cannot reach from the given point, or across a wall.
- A bulk edit that changes documents the agent did not see counted first, or with no single GM approval.
- Search results that grow with the data instead of staying within the page budget.

## 3. Constraints

- Milestone 1 constraints apply. Creating never asks; changes and deletes ask under the six write permissions (D36);
  a token or tile is in the `maps` area.
- Foundry APIs (READ): `Actor#getTokenDocument` (`client/documents/actor.mjs:337`) builds token data from the
  prototype token; `Actor#toggleStatusEffect` (`actor.mjs:547`); `TokenDocument.createCombatants`
  (`client/documents/token.mjs:1558`); v14 tokens carry a single `level`; tiles carry `levels`, `occlusion.modes`,
  `restrictions`, `rotation`, `hidden` (`common/documents/tile.mjs:35-69`).
- The agent browser has no drawn canvas: reach and collision are computed from wall documents, not canvas
  collision backends.
- Tool definitions have no size limit, only a warning past 800 B (owner; built in milestone 1), so the nested
  arguments are typed schema fields, not JSON text.

## 4. Approaches considered

- **Token placement.** (A) Exact positions only, refusing off-map and overlapping spots: simple but blind. (B, chosen)
  a point and a count, spread to the nearest free spaces reachable from the point without crossing a wall on the
  token's level; exact positions remain available.
- **Filter syntax.** A pattern match alone can stand in for `=` and contains, but not number comparisons or sort;
  plain contains is dropped because a pattern covers it. Chosen: `=`, `!=`, `<`, `<=`, `>`, `>=`,
  `~/pattern/`, `!~/pattern/`.
- **Bulk edit.** Search then `update_documents` (two calls, every uuid in context) versus one tool taking the search
  and the changes; the owner chose the tool.

## 5. Decided by the owner

- Option B placement. "Invisible" means Foundry's hidden ("hidden until revealed").
- At placement: hidden, conditions, starting values, a name pattern, add to the combat tracker. No initiative.
- `edit_tokens` takes the same options on existing tokens.
- Tiles for props, map sections and overhead pieces.
- The operator set above, sort, cross-parent search, `update_matching`.

## 6. The design

### 6.1 `place_tokens`

- Arguments: `scene`, `level`, `groups` (one or more):
  - `actor`: a world or compendium actor uuid; a compendium actor is imported into the world first (a create);
  - `count` (default 1);
  - `at`: a point to spread around, or `positions`: exact points (one per token);
  - `hidden`, `conditions` (status ids from `CONFIG.statusEffects`), `values` (paths and values for the
    token's own actor data), `name` (a pattern such as `Goblin {n}`), `combat` (add to the scene's combat
    tracker; create the combat if the scene has none; never roll or start).
- Token data from `actor.getTokenDocument({ x, y, level, hidden, name })`, created in one call per scene.
- `values` apply only to unlinked tokens; a linked token with `values` is refused, naming `update_documents`.
- Spread: candidate spaces on rings of growing distance around `at`, one space = the scene's grid size (gridless
  too); a space is taken when it overlaps a token already there or placed earlier in the call; it is reachable when
  the segment from `at` to its centre crosses no wall on that level that blocks movement (doors closed block; open
  doors do not). Stops at a set search radius; tokens that found no space are reported, the rest are placed.
- Result: per group, placed count, token ids and the numbers `view_scene` would show; skipped count with reason.
- Writes: creates only, so no approval; an actor import is a create too. Logged in the write log.

### 6.2 `edit_tokens`

- Which tokens: `scene`, `level`, then `tokens` (ids or view numbers) or `filter` (name pattern, actor uuid,
  hidden or visible).
- Changes: `move` (exact points, or spread around a point with the same reach rule; may change the level), `hidden`,
  `conditions` on and off, `values` (unlinked only, as above), `name`, `combat` add or remove.
- One approval for the whole call under `mapChanges`, naming the count and the change kinds.
- Result: changed count, failures with reasons (capped).

### 6.3 `place_tiles`

- Arguments: `scene`, `level`, `tiles` (one or more):
  - `src` (a user-data image path);
  - where: `at` with `anchor` (`center` or `topLeft`), or `next` (an existing tile number or id and a side,
    for edge-to-edge map sections);
  - size, one of: `spaces` (width in spaces, aspect kept), `pixelsPerSpace` (the art's density, so one space in the
    image is one space on the map), `width`/`height` in pixels;
  - `rotation`, `hidden`, `layer` (`ground` default, or `overhead` with an occlusion mode: fade, radial,
    vision, or none).
- The image's natural size is read by loading it in the browser.
- Creates only; no approval. Result: tile ids and view numbers.

### 6.4 Search operators, sort, cross-parent

- Filter strings `path<op>value`: `=`, `!=` (text and numbers), `<`, `<=`, `>`, `>=` (numbers; a non-number
  value never matches), `~/pattern/flags` and `!~/pattern/flags` (JavaScript patterns, length cap, the `i` flag
  allowed; a bad pattern is `ARGS_INVALID`). A value without an operator keeps today's `=` meaning.
- `sort`: a path and a direction; documents whose value is missing sort last; the cursor carries the sort key so
  paging stays stable.
- Cross-parent: an embedded `documentName` with `parentType` (for example `Actor`) and no `parentUuid` searches
  the embedded collection of every world document of that class, within the existing scan and export caps; rows carry
  the embedded uuid.
- The work caps, exclusions and the 4,000 B page stay as they are.

### 6.5 `update_matching`

- Arguments: the search arguments of 6.4 (no cursor, no fields), `changes` (one or more `path = value`,
  `path += n`, `path *= n`, using the `update_documents` path rules), `dryRun`, `reason`.
- At most 1,000 matching documents; more is refused with the count, so the agent narrows the filter.
- Dry run: the match count and the first 10 names; no approval asked.
- Real run: one approval for the whole call under the area's change permission (world, maps or compendiums),
  showing the count, the filter and the changes; then the writes through the same guard as `update_documents`
  (every gate applies). Result: changed count, failed count, the first failures.
- The guide skill tells the agent to dry-run first and to back up matches with `backup_documents` first.

### 6.6 Documentation

- PLAN.md: decisions and §2.9 rows; README tool list.
- User-facing skill: the operators, sort, the dry-run-first and back-up-first rule, placing tokens and tiles, within
  the line cap (detail in its `reference.md`).
- TODO.md: remove the range-and-sort backlog item.

## 7. Tests and acceptance

- Unit: spread and reach geometry (walls, doors, gridless, levels, crowding); token data through a mocked
  `getTokenDocument`; linked refusal; tile sizing math (three size forms, anchors, `next`); filter parsing and
  matching for every operator; sort and cursor stability; cross-parent caps; `update_matching` cap, dry run, guard
  and approval wiring.
- Integration: definitions within budget; results within budget through the sidecar.
- e2e (written in phase 1, run after phase 2): place goblins in a walled test scene on two levels and assert none crosses a wall; edit
  them (move, hide, conditions, combat) with Ask; place three kinds of tiles and view them; range search and
  `update_matching` with dry run, Ask and Always deny.
- Context budget: definition sizes reported; acks within stated budgets.
- Acceptance as milestone 1.

## 8. Left to the builder

- Search radius and ring step for spreading; failure caps in results; pattern length cap.
- How `edit_tokens` and `update_matching` reuse the approval and guard paths without a second approval.
- Owner-confirmed calls (2026-12-08): a filter without an operator keeps the `=` meaning; reach is checked on the
  straight line from the point (a token behind a corner may be skipped even when a path exists); overhead occlusion
  modes offered as fade, radial, vision or none, default fade.

## 9. Settled after the builder check

- **Milestone 1 first.** This plan is written after milestone 1 lands and codes against its view numbers
  (`ctx.core.viewNumbers`) and `view_scene`.
- **Reach rules (call).** A wall blocks when its movement restriction is not none, on the token's level (its `levels`
  include the level, or it has none). Doors block when closed, locked or secret-closed; open doors do not. One-way walls
  block only from their blocking side. The test is the straight segment from the point to the candidate centre; a
  candidate also must not overlap a token, using the token's full size in spaces. Square, hex and gridless scenes use
  Foundry's grid classes on `scene.grid`, which exist without a drawn canvas.
- **One approval for many documents.** The existing approval already asks once for a call holding many documents
  (`delete_documents` takes a uuid list and asks once); `edit_tokens` and `update_matching` use it the same way.
- **Compendium import (call).** A world actor already imported from the same compendium entry
  (`_stats.compendiumSource`) is reused; otherwise one import, at the world root.
- **`update_matching` details (call).** Compendium matches are loaded documents; a locked pack is refused. Embedded
  matches are written one parent at a time, not atomically (as `batch`). One approval covers every row whatever its
  area. The real run searches again and asks with the count it found. `+=` and `*=` on a missing or non-number
  value fail that document; Foundry's validation decides integer fields; failures are reported and the rest proceed.
- **Sort (call).** Numbers compare as numbers, everything else as text, numbers first; ties by uuid. When the scan cap
  is hit, the page is sorted over the scanned candidates and says `cut`.
- **Combat (call).** The scene's active combat, else the first combat linked to the scene, else a new one, never
  started or activated. Combat documents are world documents, so removing a combatant asks under `worldDeletes`.
- **Images.** The natural size is read with a plain image load, which needs no canvas; a missing or unreadable file is
  `FILE_NOT_FOUND` or `IMAGE_UNREADABLE`. `next` places against an unrotated neighbour; a rotated neighbour is
  `ARGS_INVALID`.
- **Overhead tiles.** The builder maps ground and overhead to v14 fields by reading `tile.mjs` and the level's
  elevation rules; with no occlusion mode, overhead uses fade.
- **Exclusive arguments.** `at` with `positions`, or `at` with `next`, is `ARGS_INVALID` in the existing text
  style.
