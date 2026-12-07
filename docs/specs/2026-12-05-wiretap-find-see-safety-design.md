# Milestone 1 — Find, see and safety: design

Date: 2026-12-05. Status: draft for owner approval. First of four milestones agreed in the 2026-12-05 brainstorm
(find and see plus safety; build scenes plus query; multi-level markup; the lighting add-on wiretap-lumen), all before
M12. Execution method: parallel
(`parallel-subagent-development`) in two phases. Phase 1: agents write every failing test of the milestone (unit,
integration and e2e), and each test is run and shown to fail. Phase 2: agents do all the work. Then every test runs
together. Several agents may run at once, but all in the same phase: never writing tests and doing work at the same
time.

## 1. Intent

The owner uses Wiretap so agents can build content inside Foundry: actors, items, scenes, walls, tiles and lights.
Two things block that today:

- **Agents work blind on maps and files.** No tool lists the files in Foundry's user data, so an agent cannot find
  token art, icons or map images and guesses paths. The only map picture is the markup add-on's `map_view`, and only
  when that add-on is installed.
- **Some safety work is still open:** no record of what agents wrote, per-handler GM checks on browser-to-browser
  requests, a terminal tab shown to every user, and agent-writable Foundry bookkeeping (`_stats`).

Success: an agent finds an image by name in user data, sees any scene level with its walls, tokens, tiles and lights
drawn and numbered, and can reset a scene's fog of war with the GM's approval. The GM can read every agent write in a
Foundry window. Only GMs see the Wiretap tab.

## 2. Goals, non-goals, anti-goals

Goals:

- G1. `browse_files`: list one folder of Foundry user data.
- G2. `find_files`: find files by name under a folder, through its subfolders, within caps.
- G3. `view_scene`: one PNG of one scene level with optional overlays (walls, tokens, tiles, lights) and a coordinate
  lattice, plus a public way for add-on tools to draw their own layer on the same picture.
- G4. `reset_fog`: reset a scene's fog of war, asked as a map delete.
- G5. Write log: one line per mutating call in a sidecar file, and a Foundry window to read it.
- G6. One central GM check on every browser-to-browser request (`CONFIG.queries` handler) Wiretap or an add-on
  registers, with a test that proves every registered one refuses a non-GM.
- G7. The Wiretap sidebar tab and its terminal exist only for GM users.
- G8. Agent writes to `_stats` are refused.
- G9. Wiretap's size and complexity rules are warnings, never refusals (owner: "we don't tell other people that
  they have to follow our own best practices"). Every rule that refuses a shipped, plugin or agent-saved tool, its
  definition, schema or result becomes one warning line: definition and description sizes, schema guidelines, schema
  depth and node counts, result and image sizes. The context budget test reports sizes instead of failing. Kept and
  enforced (owner): the Socket.IO message size, left at the engine.io default of 1,000,000 B
  (`maxHttpBufferSize`, READ `node_modules/engine.io/build/server.js:44`; a larger message closes the GM's
  connection), and Wiretap's bounds that keep a message under it: the 900,000 B result and registry push bounds, and
  the 1,048,576 B MCP request body cap (a call's arguments travel to the GM over the same connection). Their
  refusal texts name the connection limit, not a best practice.

Non-goals:

- Uploading files, file previews (owner: names are enough), sources other than user data (core `public` files, S3).
- Token, tile and search tools (milestone 2); markup's own changes (milestone 3); light placement (milestone 4).
- Gates on user-naming fields (owner decision 1: stay open; Wiretap is GM-only), on `folder` and `sort` (decision
  3: no gate), on module settings (decision 4: keep the secret-name redaction), on whispers and blind rolls
  (decision 5: agents see what the GM sees). These close the matching `docs/TODO.md` owner items.

Anti-goals:

- A file tool that walks without bounds and floods the agent's context or stalls the GM's browser.
- A view that needs a visible canvas, or that changes what the GM sees.
- A write log that holds document contents.

## 3. Constraints

- Project rules (`.claude/CLAUDE.md`): system agnostic, no backwards compatibility, recycle bin only (`trash`),
  no dynamic imports, 1,000 ms in-page e2e waits, headless e2e, the context budget (D17).
- Tools are scripts registered in the GM client (`src/bridge/scripts/`), each definition at most 800 B listed.
- Images in results: PNG only, plain base64 within the data limit; the enforcer warns past 1,280 px longest side and
  past one image per result (`server/resultBudget.ts`).
- The agent browser runs with Foundry's canvas off; nothing here may need `canvas`.
- Foundry APIs (READ): `FilePicker.browse(source, target, options)` at
  `client/applications/apps/file-picker.mjs:373`, which needs the user permission `FILES_BROWSE`; fog reset is
  the `resetFog` socket message (`client/canvas/perception/fog.mjs:796-798`, the reset needs a drawn canvas, so the
  tool sends the message itself; Inferred: the server accepts it from a GM).

## 4. Approaches considered

- **Where map viewing lives.** (A) Core `view_scene` plus markup keeps its own `map_view`: two renderers that
  drift. (B, chosen by the owner) one renderer in core; add-ons draw a layer on top through `ctx.core`; markup's
  `map_view` becomes a thin tool over it (milestone 3). (C) Move all of `map_view` into core with its draft overlay:
  puts markup-only ideas in core.
- **Core or add-on.** Owner rule: building blocks that are thin, system-agnostic wrappers over Foundry and needed by
  more than one workflow go in core; heavy or opinionated workflows go in add-ons; game-system knowledge goes in system
  add-ons. A separate "scenes" add-on was rejected (a dependency chain between add-ons for no gain).
- **Write log reading.** (A) File only; (B, chosen) file plus a Foundry window; (C) a journal entry, ruled out because
  it writes world data on every call.

## 5. Decided by the owner

- File tools search user data only, return names only, no preview, no upload.
- View option B; tokens, tiles and lights overlays; numbered markers whose numbers other tools accept.
- Fog reset is in core and asks as a map delete.
- `requires: 'dom'` tools fall back to a human GM tab when no agent endpoint is connected (D25 edited).
- No size limit on tool definitions, at most a warning.
- Write log option B. Central GM check as in the backlog. GM-only tab and terminal ("anything not GM-only must become
  GM-only").
- `_stats` writes refused (decision 2); decisions 1, 3, 4, 5 leave behaviour as it is.
- Parallel execution in two phases: all failing tests first, then all the work, then every test run together.

## 6. The design

### 6.1 `browse_files`

- Arguments: `path` (folder in user data, default the root), `kind` (`image`, `audio`, `video`, `any`;
  default any; maps to Foundry's extension lists in `CONST`), `limit` and `cursor` (paging as in
  `search_documents`).
- Result: `{ path, dirs: [name], files: [name], total, nextCursor? }`; names relative to `path`; page within the
  search page budget (4,000 B).
- Codes: `PATH_NOT_FOUND` (Foundry refuses the folder), `FILES_DENIED` (no `FILES_BROWSE`), `ARGS_INVALID`.
- Mutates nothing; no gate.

### 6.2 `find_files`

- Arguments: `path` (start folder), `name` (case-insensitive contains, or `/pattern/` with a length cap), `kind`,
  `limit`.
- Walks subfolders breadth first with `FilePicker.browse`, at most a fixed number of folders (builder sets the cap by
  measurement; proposed 200) and `limit` results; stops at either cap and reports `cut: true` with the folders
  visited, so the agent can narrow `path`.
- Result rows are full paths, usable directly as an image path in documents.
- Pattern matching runs with a length cap and a time check between folders, so a bad pattern cannot freeze the GM's
  browser.

### 6.3 `view_scene`

- Arguments: `scene` (default the viewed scene), `level` (default the scene's initial level), `area` (`whole`,
  `nw`, `ne`, `sw`, `se`) or `region` `[x, y, w, h]` in scene coordinates, `overlays` (any of `walls`,
  `tokens`, `tiles`, `lights`; default walls and tokens), `tiles` (`all`, `ground`, `none` for drawing the
  tile images themselves).
- Picture: the level background, then tiles in Foundry's stacking order (overhead tiles see-through with a dashed
  outline), then the overlays, then the lattice with coordinate labels. Longest side at most 1,280 px; one PNG.
- Overlays:
  - walls numbered `w1..`, coloured by kind (wall, door, secret door, window, fence, curtain);
  - tokens as a numbered marker `t1..` with the token name (hidden tokens marked);
  - tiles as numbered outlines `i1..`;
  - lights as numbered markers `l1..` with their bright and dim radius, off lights greyed.
- Result: the PNG plus `{ scene, level, region, scale, overlays, legend }`; `legend` maps each shown number to the
  document id, so numbers can be passed to later tools; a legend past its budget is cut and says so.
- Levels: only documents on that level, or on every level, are drawn.
- Coordinates and the lattice follow the markup rules (scene coordinates including padding; one space =
  `scene.dimensions.size`, also on gridless scenes). The renderer is moved from markup's `src/view/` into core and
  generalized, with a clean-room review of anything not written for Wiretap.
- Add-on drawing layer: `ctx.core.viewScene(args, { draw })`, where `draw(context2d, transform)` is called after
  the overlays and before the lattice; `transform` maps scene coordinates to image pixels. The add-on gets the same
  result shape back and returns it as its own result. This is a new public add-on API (part of `apiVersion` 1; no
  compatibility shims). The plugin API docs and the example plugin show it.
- Where it runs: any GM endpoint, the agent endpoint first. Builder note: today `requires: 'dom'` routes only to an
  agent endpoint (D25), which would make the view fail for an owner working without `--agent`; drawing on an offscreen
  canvas does not change the GM's screen. The design asks for `view_scene` to run on a human GM tab when no agent
  endpoint is connected, and D25 is edited to say so (owner approved 2026-12-05).
- Background checks as markup's: no background, a moved or scaled background, an unreadable image each have a code.

### 6.4 `reset_fog`

- Arguments: `scene`, `reason`.
- Asks the GM under the `mapDeletes` write permission (explored areas cannot be restored), then sends Foundry's
  `resetFog` message for the scene. Result: an ack.
- Logged in the write log.

### 6.5 Write log

- Sidecar side: one JSON line per mutating tool call (shipped, plugin and agent-saved tools) in
  `.wiretap/write-log.jsonl`: time, tool, endpoint kind, MCP session key, document uuids (capped per line with a
  count), changed paths (capped), result code. Never document values.
- Size: when the file passes a set size (proposed 5 MB), it is moved to the recycle bin with `trash` and a new file
  starts. No permanent delete.
- Foundry window "Wiretap write log", opened from a button in the module settings (GM only): newest entries first,
  filter by tool and by document, each uuid a link that opens the document. The window reads entries from the sidecar
  through a bridge request; paging bounded.
- Where uuids and paths come from: the sidecar reads them from the tool's ack; tools whose ack does not carry them log
  the tool and code only. The builder lists which tools these are.

### 6.6 Central GM check on browser requests

- One registration path for every `wiretap.*` query handler and every query an add-on registers through the plugin
  API: the handler is wrapped so a sender that is not a GM is refused before it runs.
- A test registers the shipped handlers, lists every `wiretap.*` handler in `CONFIG.queries`, and asserts each
  refuses a non-GM, with a floor on the count so an empty list fails.
- The existing per-handler checks in `src/bridge/sheetQuery.js` move into the central path.

### 6.7 GM-only tab and terminal

- The Wiretap sidebar tab is added only when the user is a GM. Today `src/hooks/OnceInit.js:35` adds it for
  everyone, and nothing on the terminal path checks the role.
- Limit (stated in the README): the sidecar trusts any process on the same machine (D6), so a hand-made connection
  from that machine is not stopped; the browser check closes the normal route.

### 6.8 `_stats` refused

- `guardWrite` refuses any agent-given `_stats` key in create, update, replace and batch data, with a code and a
  short text. Copies by uuid build their data internally and are not affected.
- This closes the TODO owner item on `_stats.createdTime`.

### 6.9 Documentation

- PLAN.md: D25 edit (6.3), new decisions for the view, the write log and the GM-only tab; §2.9 rows for the new tools;
  the order line gains the four milestones before M12.
- The user-facing skill `skills/wiretap` names the new tools within its line cap.
- README: write log, GM-only tab and its limit.
- TODO.md: remove the five closed owner items; log upload, previews and other file sources as deferred.

## 7. Tests and acceptance

- Unit: argument checks, paging and caps of the file tools with a mocked `FilePicker`; renderer layout math, overlay
  numbering, legend bounds and the draw hook with a mocked canvas; write-log line shape, caps and rotation with
  `trash` mocked; the query guard test (6.6); `_stats` refusals.
- Integration: write-log lines from fake GM acks through the real sidecar; the window's read request.
- e2e (written in phase 1 with the other tests, run with them after phase 2): browse and find against a fixture folder in user data; `view_scene` on a
  test scene with walls, tokens, tiles and lights on two levels; `reset_fog` with Ask and Always deny; a non-GM user
  sees no Wiretap tab; the write-log window lists a write.
- Context budget: each new definition's listed size reported (a warning past 800 B, no failure); `browse_files` and `find_files` pages at most 4,000 B;
  `view_scene` one image within the size limits and its text part within a stated budget.
- Acceptance: `npm test`, typecheck, eslint and the batched e2e green; the e2e census zero after the run.

## 8. Left to the builder

- Caps: folders per `find_files` walk, write-log rotation size, legend budget (set by measurement, stated in PLAN).
- Which acks carry uuids and paths for the write log; how a plugin tool's writes are attributed.
- Module layout of the renderer in core and how markup's renderer code is moved (milestone 3 removes markup's copy).
- Session calls the owner should check: file pattern matching uses `/pattern/` with a length cap; rotation by size, not by date.

## 9. Settled after the builder check

Answered from the code or the conversation, or the session's call (marked "call"):

- **View numbers (call).** Numbers are assigned per scene, level and kind in creation order, which is the scene
  collection's order (Foundry v14 walls, tokens, tiles and lights carry no `_stats`), so creating documents never
  renumbers existing ones; a delete renumbers the ones after it. Every tool that accepts a number also accepts the id.
  `ctx.core.viewNumbers(scene, level, kind)` returns the same mapping to add-ons, so wiretap-lumen and wiretap-markup
  number their rows the same way.
- **Which calls are logged.** The sidecar logs calls to tools whose definition says `mutates: true` (every shipped,
  plugin and agent-saved definition carries it; `shared/scripts.js`), plus the sidecar's own mutating tools (backups
  restore and delete, `save_script`). A plugin tool that writes but declares `mutates: false` is not logged; the
  plugin API docs say so.
- **Failed calls (call).** Refused, denied, timed-out and failed mutating calls are logged too, with their code. A
  `batch` is one line, its uuids and paths capped.
- **The GM check.** Foundry passes the sending user to a query handler (`context.user`, used today by
  `src/bridge/sheetQuery.js:96`); the central wrapper uses the same `isGM` test and refuses a missing user. The unit
  test passes a fake `context.user`.
- **Routing of the view.** `ctx.core.viewScene` runs on whatever endpoint runs the calling tool. The fallback to a
  human GM tab is one router rule for every `requires: 'dom'` tool: an agent endpoint first, else a human GM tab.
- **`area` and `region`.** As markup's rules: `whole` is the scene rectangle without padding; a `region` is
  clipped to the canvas and an empty clip is `REGION_INVALID`.
- **Markup during this milestone.** The renderer is copied and generalized into core; markup is untouched until its
  own milestone, which removes its copy and moves `map_view` onto core.
- **`_stats` (call).** Refused at any depth: top level, embedded data inside a create, and dotted update paths
  starting `_stats`; code `STATS_READ_ONLY`.
