# Wiretap: more detail

Facts the main guide leaves out, by tool.

## Search filters, sort and cross-parent search

These apply to `mcp__wiretap__search_documents` and to the search arguments of `mcp__wiretap__update_matching`.

- **Filter operators.** Each `filters` entry is `path<operator>value`, and every filter must match. A filter with no
operator is refused.
  - `=` equal, compared as text: `type=npc`.
  - `!=` not equal, compared as text: `type!=character`.
  - `<` less than a number: `system.attributes.hp.value<10`.
  - `<=` at most a number: `system.details.level<=3`.
  - `>` more than a number: `system.attributes.ac.value>15`.
  - `>=` at least a number: `system.details.cr>=5`.
  - `~/pattern/` matches a JavaScript regular expression, `i` the only flag (ignore case): `name~/^goblin/i`.
  - `!~/pattern/` does not match the pattern: `name!~/boss/i`.
  - A number operator never matches a value that is not a number. A pattern body holds at most 100 characters; a bad
  pattern is `ARGS_INVALID`, and pattern tests that run past 5 s in one call stop it with `PATTERN_TIMEOUT`.
- **`sort`.** `{ "path": "system.details.level", "direction": "desc" }` (`direction` `asc` by default) orders the rows
by the value at `path`: numbers as numbers, any other value as text, numbers first, documents missing the value last,
ties by uuid. Paging with `nextCursor` stays in the same order. A sorted search orders only the documents it reads, so
one that would stop at its cap (2,000 documents read, or 300 exported when a sort or filter reads a path other than
name, type or folder) is refused with `SORT_INCOMPLETE` and returns nothing. At the scan cap filters do not help, since
every document in scope counts: narrow the scope with `parentUuid`, `parentType` or `pack`. At the export cap narrow
`type` or `query`, which pick what is exported. Or call again with `fullSort: true` (also on every later page): it reads
every match with no cap, so the order is exact, but it can be slow on a large collection; its result starts with
`warnings` naming how many documents it read, and `timeoutMs` gives it more than the default 8 s. Pattern filters (`~`,
`!~`) still share their own 5,000 ms limit under `fullSort`, whatever `timeoutMs` is.
- **`parentType`.** An embedded `documentName` with `parentType` (for example `documentName: "Item"`,
`parentType: "Actor"`) searches the embedded documents of every world document of that class; each row has the embedded
uuid. It cannot be combined with `parentUuid` or `pack`.

## Changing every match

- **`mcp__wiretap__update_matching`.** Each `changes` entry has a `path` (the `update_documents` path rules), a `value`
as JSON text and an `op`: `=` sets it (default), `+=` adds a number, `*=` multiplies by a number. `+=` or `*=` on a
missing or non-number value fails that document; the others go on. More than 1,000 matches is refused with the count:
narrow the filters. `dryRun: true` gives the count and the first 10 names and asks nothing; the real run searches again
and asks one approval for the count it found, then writes through the same checks as `update_documents`. It returns
`changed`, `rows` (each changed uuid and its paths) and any `failed` and `failures`; when that is over 4,000 bytes, only
`rows` comes back as a handle (`{ handle, bytes, summary }`, read it with `mcp__wiretap__read_handle`) and the counts
and failures stay in view. Embedded matches are written one parent at a time, not all at once; a locked pack is refused.
Back the matches up with `mcp__wiretap__backup_documents` before the real run, and pass `timeoutMs` for a large edit.
When the approval detail (count, changes and filters) passes 500 characters, the result starts with `warnings`, a dry
run's too: the GM is shown a long change, so ask the GM whether to make such changes in smaller batches.

## Placing tokens

- **`mcp__wiretap__place_tokens`.** `scene` is a world scene id (required) and `level` a level id (default: the scene's
initial level). Each `groups` entry places `count` tokens (default 1) of one `actor`, a world or compendium uuid; a
compendium actor is imported into the world once and reused. Every compendium actor the call would import is judged as a
`create_documents` `fromUuids` copy before any is imported, so one refusal (such as `GATE_DENIED` for an image held as a
data URI) imports none of them and places no token.
- **Spread.** `at` (a point in scene pixels) places the tokens on free grid spaces in rings around it, nearest first, on
square, hex and gridless scenes. A space is free when no token, nor one placed earlier in the call, covers it; the
spaces a token covers come from its width and height by Foundry's own rules, so a large token on a hex grid takes
exactly the spaces Foundry gives it for its size and shape. It is reachable when the straight line from `at` to its
centre crosses no wall on that level that blocks movement: closed, locked and secret doors block; open doors do not; a
one-way wall blocks only from its blocking side. A token behind a corner can be skipped even when a path exists. Tokens
that find no space are reported as skipped; the rest are placed.
- **Exact points.** `positions` sets each token's top-left point, one per token; `at` and `positions` together are
`ARGS_INVALID`.
- **Levels.** The tokens go on `level`; only walls on that level (or on no level) block the spread.
- **Each group.** `hidden`, `conditions` (status ids from `CONFIG.statusEffects`), `values` (`path` and a JSON
text `value` for the token's own actor data; unlinked tokens only, a linked token is refused: use `update_documents`),
`name` (a pattern such as `Goblin {n}`) and `combat: true`, which adds the tokens to the scene's combat (its active
one, else the first linked to the scene, else a new one), never rolling or starting it. The result lists, per group,
the token ids and the view numbers `mcp__wiretap__view_scene` shows.
- **Failures.** The token tools add `failed` and `failures` (`token`, `code`, `message`) when Foundry did not apply a
condition or a combat entry, for example because another module stopped it; `edit_conditions` keys its failures by
`actor`. The placed tokens stay placed. `place_tokens` also leaves off a condition that may replace another one of a
linked token; use `edit_tokens` for it. Both token tools fail a token, and `edit_conditions` fails an actor, when one
condition of the call replaced another: ask for only one of them.
- **`mcp__wiretap__edit_tokens`.** `move` takes `at` (spread, with the same reach rule) or `positions`, and `level` to
change the level; `combat` is `add` or `remove`. Turning a condition off asks as a change of the token's actor (in the
world for a linked token, under Map changes for an unlinked one), and so does turning one on when the game system may
replace another condition with it; removing from combat asks as a world delete. One approval covers the whole call,
naming the count and the kinds of change.
- **`mcp__wiretap__edit_conditions`.** `actors` lists Actor or Token uuids and `conditions` has `on` and `off` lists of
condition ids; `reason` is optional. A token uuid reaches the token's actor: a linked token's world actor, an unlinked
token's own actor. Two uuids of one actor count once. Compendium entries are refused: put the actor in the world first.
It asks exactly as `edit_tokens` does for the same actor and condition, with one approval for the whole call, and its
failures are keyed by `actor`.

## Placing tiles

- **`mcp__wiretap__place_tiles`.** Each `tiles` entry has `src`, an image path in the Foundry data or an address of a
bucket on the world's S3 storage, read for its natural size (`FILE_NOT_FOUND` or `IMAGE_UNREADABLE` if it cannot be).
Any other address (another website, a local-network address, a `data:` URI) is `ARGS_INVALID` and nothing loads.
- **Size, one form at most.** `spaces`: the width in grid spaces, the aspect kept. `pixelsPerSpace`: the art's own
pixels per space, so one space in the image is one space on the map. `width` and / or `height` in pixels (one alone
keeps the aspect). With none, the image's natural size.
- **Anchors.** `at` with `anchor` `center` (default) or `topLeft` puts that point of the tile on `at`.
- **`next`.** `{ "tile": "i2", "side": "right" }` (a tile id or view number; side `left`, `right`, `top` or
`bottom`) places the tile edge to edge with that tile, top edges aligned for left and right, left edges for top and
bottom, for map sections. It names a tile already on the level before the call, and it must be unrotated; `at` and
`next` together are `ARGS_INVALID`.
- **Layers.** `layer` is `ground` (default) or `overhead`; an overhead tile takes `occlusion` `fade` (default),
`radial`, `vision` or `none`. `rotation` and `hidden` work as on any tile. The result lists the tile ids and
view numbers.

## Other tools

- **`mcp__wiretap__describe_schema`.** Where a field lists `types`, a type name in `path` (`shapes.*.rectangle`) picks
that type's fields; it is not part of a write path, since the data carries it as `type`. Names under `inner` are parts
of the field's rule (such as the key and the value), not keys to write.
- **`mcp__wiretap__create_documents`.** With `idempotencyKey` (up to 64 letters, digits, `._:-`) a retry after a
timeout gets the first ack; the same key with other data is `IDEMPOTENCY_CONFLICT`. A copy made with `fromUuids` gets
a new `_id` (unless `keepId`), no `folder`, `sort` or `flags.wiretap`, and not its source's ownership: Foundry makes
the creating user OWNER. A `User` cannot be copied; rename or adjust a copy with `update_documents`.
- **`mcp__wiretap__batch`.** Each `creates` entry has `documentName`, `data` and `parentUuid`; an unlisted key (`parent`
for `parentUuid`) is refused. Foundry checks every operation first; the rows follow the entries. A write into a locked
pack (create, update, delete, replace or batch) is refused `PACK_LOCKED` before anything is sent, on a dry run too; the
GM unlocks it.
- **`mcp__wiretap__read_handle`.** To write a stored full read, give `"handle:<handle>"` as a `data` text of
`create_documents` or `replace_document`; the gates still judge it (`HANDLE_TOO_LARGE` past 64,000,000 bytes in all;
`HANDLE_NOT_DOCUMENT` if it is not one document).
- **`mcp__wiretap__open_sheet`.** With `userId`, that user needs OBSERVER, and the first answer is reported. With no
human connected no one sees a sheet: read the data instead.
- **`mcp__wiretap__execute_macro`.** A null chat `value`: no message of its own, or its command failed; a `/macro` or
a module may have. `tooLarge: true` (with `bytes`): it ran and its value was dropped, which alone does not show it
worked.
- **`mcp__wiretap__create_pack`, `mcp__wiretap__delete_pack`.** `create_pack` takes an optional `name`. `delete_pack`
removes an unlocked world pack and every document in it for good: there is no undo, so back the pack up first. Claude
Code prompts on every call (per its docs; untested here). `dryRun` works with every gate closed and lists how many
documents the pack holds. `PACK_LOCKED`: the GM unlocks it; `PACK_NOT_FOUND`; system and module packs are refused.
- **`mcp__wiretap__restore_backup`.** `dryRun` checks the real gates and write permissions, as a real run would, and
writes nothing. Embedded documents below the first level (an effect on an item inside an actor) get default ownership.

## Inspecting elements

`mcp__wiretap__inspect_element` reads the page of a GM client with a DOM. Give exactly one of `selector` (CSS) and
`window` (an open window's title; an exact match, else a title that contains the text, any case). When several match
and no `match` is given, the result is `{ matches, list }`: the first 10 as `match` (from 1), `tag`, `path`, `label`
and `box`; pass `match` to pick one. `depth` (0 to 3, default 1) sets how many levels of child rows come back, at most
40 rows; `rowsCut` counts the rows left out, and the text is held to 4,000 bytes by cutting rows from the end.

The result names `endpoint`, `agent` or `human`: which kind of tab answered. When an agent browser is connected the
tool inspects the agent's page, not the GM tab, so read `endpoint` before trusting a position or a picture. A session
limited to the human endpoint always inspects the GM tab.

The element row has `tag`, `id`, `classes`, `box` (`[x, y, width, height]` in page pixels), `display`, `position`,
`font`, `color`, `background`, `path` and `rules`. `hidden` is the first reason that applies: `display:none`,
`visibility`, `zero size`, `opacity 0` or `outside parent`; `by` names the ancestor when it is the cause. `cut`
(`scroll` and `client` sizes) means content overflows a clipping box. `rules` holds ten properties, each with the
computed `value` and the `rule` that wins: a selector, `inline` (the style attribute), `none` (no readable rule
declares it), `unknown` (some style sheets could not be read, `sheetsUnread` counts them) or `search stopped` (the
rule search reached its cap, `ruleSearch: "stopped"`). `inherited` names the ancestor that supplies an inherited value.

`picture: true` adds one PNG of the element and a `picture` label: `method` `exact` (a crop of the shared tab) or
`redrawn` (the page drawn again by a library) and `scale` (CSS pixels per image pixel). `method` (`auto`, `exact`,
`redrawn`; needs `picture: true`) defaults to `auto`: exact when tab sharing is on and the element is fully on screen
and uncovered, else redrawn. A human GM turns sharing on with the Allow capture button in the Wiretap tab; the agent
browser starts it itself. If the picture cannot be made the numbers still come back with `picture: { failed:
"CAPTURE_FAILED" }`. The game board is never pictured here: use `view_scene`.

Limits: `@container` rules are treated as matching; nested style rules, `@scope`, `@starting-style` and constructed
(adopted) style sheets are not read; shadow roots and iframes are not reached. A GM who picks a browser tab in the share
prompt is not detected (only a window or screen is refused). In a redraw a few icons can still draw as empty boxes, and
the redraw of a large window is slow (seconds). An inherited property with no author rule names the nearest ancestor's
rule, though the value may come from the browser's default style on the element itself.

## Codes of one tool

`TABLE_EMPTY` (nothing left to draw), `MACRO_FAILED` (did not compile, so nothing ran; or threw, so it may have partly
run), `USER_OFFLINE`, `SHEET_DENIED` (no OBSERVER), `SHEET_UNAVAILABLE`, `SHEET_QUERY_FAILED`, `DELETE_REFUSED` (the
signed-in user or last GM), `BACKUP_NOT_FOUND`, `BACKUP_BUSY` (one at a time; retry), `FILE_NOT_FOUND`,
`IMAGE_UNREADABLE`, `PATTERN_TIMEOUT`, `MATCH_LIMIT` (over 1,000 matches), `PACK_LOCKED`, `ELEMENT_NOT_FOUND` (nothing
or too few matches), `CAPTURE_USE_VIEW_SCENE`, `CAPTURE_NOT_ALLOWED` (sharing is off), `CAPTURE_NOT_VISIBLE` (exact
needs the element fully on screen), `CAPTURE_TOO_LARGE`.

