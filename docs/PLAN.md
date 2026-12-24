# Wiretap plan: document skills for every type, plugin tools, seatless agents

Goals, the context-budget design, decisions, architecture, risk gates, specifications of the milestones still to do,
new skills and agents, risks and deferrals. Nothing else belongs here: work history, results and as-built notes are in
[`docs/PROGRESS.md`](PROGRESS.md), the current state of the code is in the `wiretap-*` skills, and specifications of
completed milestones are archived in [`docs/specs/2026-10-completed-milestone-specs.md`](specs/2026-10-completed-milestone-specs.md).
The documentation index is [`docs/README.md`](README.md).

Evidence labels: **MEASURED** (command or run named), **READ** (source location named), **INFERRED** (not verified; alternatives not excluded). "MEASURED (coord.)"
= measured by the coordinator's experiment agents (claude 2.1.296). Paths
under `foundry/` are relative to `C:\FoundryVTT\V14\dev\foundry\` (v14 stable, build 364, READ `package.json`).

**Project rule in force: compatibility within 1.x** (`.claude/claude.md`, "Compatibility Within 1.x"). Tools, settings,
the plugin API and saved files stay compatible throughout 1.x; a breaking change waits for 2.0. The protocol between the
module and its sidecar is internal and may change in any version. Decisions below that cite a no-backwards-compatibility
rule were made for the versions before 1.0.0.

## 1. Context and goals

Wiretap bridges MCP clients to a live Foundry world: a sidecar (Node) serves MCP over loopback and routes each call to a Foundry client endpoint (a human GM tab or a headless agent), where registered scripts run against Foundry's document APIs. Socket.IO is bound to `127.0.0.1`.

Goals:

- **G0 Minimal context use (TOP PRIORITY, cross-cutting).** Every tool definition, argument, result, image and error
  is budgeted (§2). It overrides convenience in every milestone.
- **G1 Core skills for every document type.** Read (whole, projected or path-scoped), create, update, replace and
  delete (D12) for all v14 primary and embedded types (READ `foundry/common/constants.mjs:332-424`), compendium
  content, open a sheet, rolls and table draws.
- **G2 Plugin tools.** Modules that depend on Wiretap register their own MCP tools; handlers run in the Foundry
  client.
- **G3 No human seat.** Skills work when no human has a GM tab open, on a headless server.
- **G4 System agnostic.** Built and shipped code references no game system and works in any system. Game-system
  support comes from add-on modules that depend on Wiretap (G2). Test machinery may run on an installed system.

What "no seat" means (see §4.3): a Foundry *client* must still run for anything that needs system or module
code, sheets, derived data or plugin handlers. The seat is taken by a headless agent browser, not by a human. A
raw-socket path without any client bypasses all client-side logic and is safe only for reads of stored source data (D1);
it is not built (D27).

## 2. Context budget: top priority

**Requirement (D17):** minimising the MCP client's context use is a huge priority. "Context" = the
agent's context window: tool definitions, call arguments, tool results, screenshots/images and error text. The user
proposed pre-written scripts for actions such as opening a sheet, measuring an element and making an edit (adopted,
D18). Every milestone carries a context-budget acceptance criterion; M13's automated test enforces the budgets in
§2.6.

### 2.1 Cost model (derived)

Budgets are derived from measurements recorded in [`docs/experiments/2026-10-context-cost-model.md`](experiments/2026-10-context-cost-model.md) (tool-definition, result and image costs in Claude Code context tokens; path-scoped slice sizes), from the shipped-surface calibration in [`docs/PROGRESS.md`](PROGRESS.md) "M13 calibration", and from the live token counts of the 32 tools in [`docs/experiments/2026-12-m12-token-calibration.md`](experiments/2026-12-m12-token-calibration.md) (1.97 bytes per token plus about 75 tokens per call).

**Derived (INFERRED, arithmetic on the rows above):**

- **Per-call floor ≈ 170 tokens.** A call with a near-empty result still costs its `tool_use` block plus wrapper.
  A composite script that replaces N calls saves ≈ 170 × (N − 1) plus every intermediate result the agent would
  otherwise have read.
- **≈ 2 bytes of JSON per token** (18,343 B → 8,954; 6,507 B of schema → 3,113). A median dnd5e hero export would
  be ≈ 41k tokens if delivered; its `system` subtree ≈ 2.9k; `system.attributes.hp` sits at the call floor.
- **Embedded collections dominate exports** (91 % of the hero). Reads that address the actor's own data by path never
  pay for them.
- **Claude Code has an inline result cap** between 21.7 KB (the escaped 18 KB export, delivered) and 84.6 KB (refused)
  of text; the exact value was not read. Above it the agent must slice a saved file and pays for whatever it reads.
- **Deferred loading changes the calculus (MEASURED (coord.) R2–R4, R6).** An unused tool costs only its name
  (≈12–14 tokens). A schema costs ≈310 tokens on average once per session when ToolSearch loads it; R4 called `get_document`
  three times after one load. Descriptions are therefore paid on load, not every turn, in Claude Code. Claude Code
  defers by default and loads upfront only for some hosting setups or when `ENABLE_TOOL_SEARCH=false` (READ
  `code.claude.com/docs/en/mcp`, "Configure tool search"); such a client pays every definition on every request:
  ≈10k for the 32 built-in tools.
- **Results dominate.** Definitions cost hundreds of tokens once; one unshaped read costs thousands, or fails.

### 2.2 Mechanisms ranked

| # | Mechanism | Saving (evidence) | Build cost | Risk / mitigation | Where |
|---|---|---|---|---|---|
| 1 | Compact-by-default reads + `fields` projection + `paths` (path-scoped reads, §2.8) | Full 18 KB export 8,954 → projected +266 (≈96 above the floor); hero `system` 5.8 KB instead of 84.6 KB; a hero becomes readable at all (MEASURED (coord.)) | Low | Agent needs a field not in the view → `fields`/`paths` or explicit `mode:"full"` | M4 |
| 2 | Hard result cap + saved-result handles | Removes the "exceeds maximum allowed tokens" failure; export/import/copy without the body entering context (INFERRED from R4) | Medium (sidecar in-memory store) | Memory growth → bounded per-session LRU in memory; no files, so no deletion | M13 |
| 3 | Ack-only writes (`uuid`, changed paths) | +172 vs re-reading the document (+1,037 compact) (MEASURED (coord.)) | Low | Agent cannot see derived side effects → optional `paths` on the ack | M5 |
| 4 | Measurements instead of screenshots | +172 vs +972 for one 800×600 image (MEASURED (coord.), single sample) | Medium (needs DOM endpoint) | Visual-only questions are answered by `view_scene` for scenes and by a picture from `inspect_element` for any other element (D37) | — |
| 5 | Few-call recipes over the generic tools instead of composite scripts: copy by uuid (`create_documents` `fromUuids`) and the two-call actor build, documented in the user-facing skill (D35) | ≈170 per eliminated call + intermediate results (INFERRED from the floor) | Low | Recipe text drifts from the tools → the skill test checks every tool name it mentions | M15a |
| 6 | Skills as the discovery layer (§2.7) | Tool descriptions stay one line; how-to text is paid only when a skill is invoked (INFERRED; not measured) | Low | Skill text drifts from tools → M13 test checks referenced tool names exist | M14 |
| 7 | Pagination: default limit 20, a warning line past 100, continuation cursor | Bounded search results (INFERRED) | Low | Agent pages blindly → result carries `total` | M4 |
| 8 | Short actionable errors (≤ 512 B; first 10 validation failures + count) | Bounded; `getAllFailures()` can list every invalid field (READ `common/data/validation-failure.mjs:374`) | Low | Lost detail → `paths` re-check or `dryRun` | M1, M5 |
| 9 | Change-only reads: a content `version` on `get_document` and `ifChanged` (`{unchanged:true}`) (D35) | An unchanged re-read shrinks to an ack ≤ 256 B (INFERRED) | Low | The version hashes only what the read returns, so a change to a redacted value is not reported (by design: the agent cannot see it); a spurious "changed" costs one re-read | M15a |
| 10 | Description and schema budgets | ≈310 tokens per loaded tool; names ≈13 always (MEASURED (coord.)) | Low | Terse descriptions mislead → skills carry the detail (row 6) | M13 |
| 11 | Server-side summarisation | Only deterministic (counts, tuples); LLM summarisation impossible (sampling `-32601`, MEASURED (coord.)) | — | Folded into compact views | M4 |

### 2.3 Scripts as the unit of work (D18)

Pre-written scripts are adopted, with these modifications:

- **Adopt.** Pre-written, parameterised, schema-validated routines that run in a Foundry client and return budgeted
  results. Measured wins: one call instead of N (≈170 tokens floor each plus intermediate results) and numbers instead
  of screenshots (+172 vs +972).
- **Each script is its own MCP tool**, not a generic `run_script(name, args)` dispatcher. In Claude Code a deferred tool
  costs ≈13 tokens until used and its schema ≈310 tokens once; a dispatcher needs `list_scripts` and `describe_script`
  round trips before the first call and loses the client-side schema check. Clients that load every tool definition at
  the start ask for dispatcher mode instead (D19): `?tools=dispatcher` on the initialize URL lists a small fixed set of
  tools, and every other tool is found with `list_scripts` and `describe_script` and run with `run_script` or
  `run_change_script`.
- **One registry with the core tools.** The generic core tools are shipped scripts of the generic category: one
  registry, one validation path, one result enforcer. Task-shaped scripts call the same op functions (`ctx.core.*`).
- **Skills reference the tools** (§2.7) so descriptions stay short.
- **Combined with result shaping.** The largest measured saving is result shaping (rows 1–3 of §2.2), not the script
  mechanism. Both are required.

### 2.4 Script design

A **script** is a registered, named, versioned routine:

```
{ name, version, description, inputSchema, result: { budgetBytes, shape },
  requires: 'none' | 'api' | 'dom', mutates, gate?, handler(args, ctx) }
```

Sources, in trust order:

| Source | Code origin | Trust | Callable when |
|---|---|---|---|
| Shipped | `src/bridge/scripts/*.js`, static imports in the bundle | Vetted (repo review) | Always; gated categories call `requireGate` |
| Plugin | `api.registerTool` (M7), the same registry | Installed module code | Module listed in `allowedPluginModules` |
| Agent-saved | Source text saved by the agent through `save_script` | Per D21 (DECIDED option (b), §2.5) | Per D21 |
| Ad-hoc `run_js` | — | — | Not built (D22, DECIDED) |

**Execution context `ctx`:** `ctx.core.*` (the core op functions, gates apply; the scene building and bulk edit ops
`placeTokens`, `editTokens`, `placeTiles` and `updateMatching` among them, D42 and D43), `ctx.shape` (projection, path
slices, compact view, ack), `ctx.dom` (only on a DOM-capable endpoint), `ctx.signal` (timeout). Arguments are
validated twice: on the sidecar (zod from JSON Schema, the M7 mechanism) and on the client (same schema). Every result
passes the sidecar enforcer: over budget → `{handle, bytes, summary}`.

**Where scripts run:**

- `api`: any client endpoint (agent or human GM tab). Raw socket (B) only for source reads (D1), if built (D27).
- `dom`: a DOM-capable agent endpoint first, else a DOM-capable human GM tab (D25, DECIDED); a session restricted to one
  endpoint kind (`?endpoint=`) uses that kind alone. `view_scene` requires `dom` (D39). Unit tests cannot measure
  layout: happy-dom (READ `vitest.config.mjs`) performs no layout, so sizes are mocked in unit tests and real only in
  e2e.
- `none`: the sidecar (handle slices).

**Discovery:** standard `tools/list`, deferred by Claude Code; plugin and agent-saved scripts arrive via
`notifications/tools/list_changed` (M3). READ (`code.claude.com/docs/en/mcp`, "Dynamic tool updates"): an
interactive session re-fetches the list on `list_changed`; `-p` and the Agent SDK refresh the tool list. Measured behaviour of late-added tools is in `docs/experiments/2026-10-m3-results.md`.

### 2.5 Agent-saved scripts (D21, option (b))

Agent-saved scripts are governed by Claude Code's own permission rules and modes, plus minimal Wiretap safeguards. Analysis and rejected options: [`docs/specs/2026-10-d21-agent-script-permissions-analysis.md`](specs/2026-10-d21-agent-script-permissions-analysis.md).

Safeguards:

1. World gate `allowAgentScripts`, GM-only, default OFF (D8), for saving and running; `disable_script` needs no gate, because turning code off is the safe direction.
2. `save_script` carries `_meta["anthropic/requiresUserInteraction"]: true`, so a human sees the code on every save in every Claude Code mode.
3. Saved tools are named `agent__<name>`, so a user can write `ask` rules for `mcp__wiretap__agent__*`.
4. Code is hash-pinned at save and verified before each run.
5. Disable instead of delete.

Residual risk (stated, not hidden): only calls that pass through that Claude Code instance are checked, so a local process or non-Claude client can still save code when the gate is ON; calls of saved scripts follow the rules that match their names in each later session; a saved script runs with GM authority (S7). The permission model and example `ask` rules are documented in the README.

**Storage (option a or b), no deletion:** sidecar file `agent-scripts.json` in the data folder (D45; 0o600, symlink
refusal, overwrite-only like `mcpConfigFile.ts`) holding `{name, version, sha256, code, description, inputSchema,
requires, mutates, gate?, budgetBytes?, savedAt, enabled}` entries; a new version marks the older `enabled: false`;
`disable_script` sets `enabled: false`; entries are never removed; per-script code cap 8 KB and a total-size cap. The
sidecar, not a `wiretap.*` world setting, holds them, so the §4.6 hard rule needs no exception. Execution: the client
receives code over the bridge, verifies `sha256`, checks `allowAgentScripts` in its own `game.settings`, and runs it
through `foundry.utils.AsyncFunction` (the mechanism of script macros, READ `client/documents/macro.mjs:146`).

**Security invariants (option b):**

- **S1** No saved script runs unless `allowAgentScripts` is ON in the executing client's `game.settings`; params
  never carry gate values.
- **S2** `save_script` always carries `requiresUserInteraction`; the M13 test asserts it.
- **S3** Execution requires `sha256(code) === entry.sha256` and `enabled: true`; any edit is a new version.
- **S4** Arguments are schema-validated before any handler runs.
- **S5** Shipped and plugin scripts that touch a gated category call `requireGate`.
- **S6** No API deletes an entry; disable only.
- **S7 Known limit (INFERRED).** A saved script runs with GM authority and can change gates or save more scripts;
  enabling `allowAgentScripts` reduces the hard rule to "no tool of Wiretap's own can change a gate" (same caveat as
  `allowMacroExecution`). The gate hint says so.

### 2.6 Final budgets (D20)

Bytes are the enforced unit (deterministic, no API call). Tokens ≈ bytes / 2 (§2.1). In this document and in
`shared/budgets.js`, 1 KB means 1000 bytes (5.8 KB = 5,817 B). **Principle:** everything Wiretap constructs (compact
views, acks, errors, layout trees) has a hard budget that fails CI, and tool definitions have warning sizes (D17);
results the agent explicitly asks for (`paths`, `fields`, `mode:"full"`, `read_handle`) are bounded only by the hard
cap, which the enforcer applies at runtime (over cap → handle).

| Budget | Value | Kind | Rationale |
|---|---|---|---|
| Core/shipped tool name | ≤ 32 chars, no `__` | Warning past 32 (registration and CI report); refused past 50 and with `__` | Names are always in context (≈13 tokens each at ≈25 chars, MEASURED (coord.)) |
| Plugin and agent-saved tool name | ≤ 50 chars | Registration refusal (needed to work) | `<moduleId>__<tool>` and `agent__<name>`: Claude Code lists each tool as `mcp__wiretap__<name>` (14 chars) and the Anthropic API refuses tool names over 64 chars (owner decision) |
| Definition `{name, description, inputSchema}` | ≤ 800 B | Warning for every tool (registration and CI report) | Largest drafted core tool 787 B ≈ 380 tokens when loaded |
| Description | ≤ 160 chars target, ≤ 240 guideline | Warning above 160, another above 240, for every tool | Paid on every load; ToolSearch keyword matching needs some text (INFERRED); skills carry detail (§2.7). Claude Code truncates at 2,048 (READ docs) |
| Ack (write) | ≤ 256 B per document | CI hard | +172 measured at 84 B |
| Compact default view | ≤ 2 KB per document; embedded tuples capped at 40 plus a total count | CI hard (synthetic fixtures) and e2e hard | 1,484 B measured with 31 tuples (≈43 B each); the cap makes the bound data-independent. Measured on titan: max 1,574 B |
| Projection / `paths` result | Hard cap only; ≤ 1 KB per 10 fields is the fixture target | CI warning on fixtures | Size is the agent's request; hero `system` = 5.8 KB is a legitimate request. Titan 10-field projections 199–1,224 B (E9; the 1,224 B one holds a long text leaf), consistent with warning-only |
| Search page | ≤ 4 KB, default limit 20, a warning line past 100 | CI hard | Rows `[uuid, name, type]` |
| Error | ≤ 512 B, first 10 failures + count | CI hard | — |
| Text result hard cap | **8 KB default**, per-call `maxBytes` up to 16 KB; over cap → `{handle, bytes, summary}` | Runtime enforcer; CI hard on the behaviour | 18 KB was +8,954 tokens; 8 KB ≈ 4k tokens fits hero `system` (5.8 KB) and the median item (2.1 KB); 16 KB stays below the measured Claude Code inline lower bound (21.7 KB). Titan full actor exports are 5,738–12,492 B (E9): 3 of the 4 measured exceed 8 KB, so a full actor read returns a handle unless `maxBytes` is raised; titan items (634–1,697 B) fit |
| Image | Tool-result images (`view_scene` and add-on tools): PNG only, plain base64; a warning line past 1,000,000 base64 characters, past 1280 px longest side and past one image per result, never a refusal; the result with its images must fit the 900,000 B result bound. `inspect_element` (D37) pictures follow the same limits as `view_scene`. The 480,000 px default area (D28) belonged to the M15b `screenshot`, which is not built, and is not enforced | Runtime enforcer | +972 measured at 800×600; larger sizes not measured |
| Live recalibration | `tests/measure/measureContext.mjs`, manual, ≤ 6 `claude -p` runs | Report only | Tokenizers and Claude Code behaviour change between versions |

The number of tools and their total definition size are not capped, for Wiretap's own tools or for plugins (owner
decision): each listed name costs ≈13 tokens per session in Claude Code, and a client that does not defer tools pays
every full definition on every request. The per-tool rows above (name, definition, description) are warnings for every
tool, Wiretap's own included; only a name over 50 characters is refused, because no client could call it.

**Counting rule.** Every byte budget counts the raw UTF-8 bytes of the text a tool returns, not the JSON-escaped bytes
of the MCP wire message: quotes, backslashes and control characters in a result are escaped on the wire, so the wire
form of a result at the cap can be larger than the cap. Runtime bounds that protect the sidecar rather than the client
context: one stored result ≤ 8,000,000 B (`HANDLE_ENTRY_MAX_BYTES`), ≤ 1,024 stored results (`HANDLE_MAX_COUNT`), each
entry accounted as the larger of its UTF-8 size and twice its character count plus 256 B inside the 64 MB total, and
`image/png` images only (`IMAGE_DATA_MAX_BYTES`, 1,000,000 base64 characters, is a warning). The 480,000 px image area
is a capture-time default, not enforced by the result enforcer.

### 2.7 Skills as the discovery layer (D18)

Wiretap skills reference the MCP tools to point agents to them.

- **Developer skills** (`wiretap:wiretap-*`, plugin `wiretap@personal-skills`) and **user-facing skills shipped for MCP users** name the exact
  tools and the recipe ("read one field: `mcp__wiretap__get_document` with `paths`"). Tool descriptions then stay one
  line; examples and caveats live in skill bodies.
- **Interaction with deferral.** Claude Code lists skill names and descriptions at session start and loads a skill's
  body when it is invoked (INFERRED from how skills appear in this session's own context; not measured for cost). A
  skill that names tools lets the agent load exactly those schemas with `ToolSearch select:` (≈800 tokens for three,
  MEASURED (coord.) R4) instead of keyword-searching. The MCP server's `instructions` field is loaded at session start
  and truncated at 2,048 chars (READ docs, "Tool search for MCP server authors"); Wiretap uses it for a ≤ 600-char
  pointer to the skill and the tool families.
- **Not used by default:** `_meta["anthropic/alwaysLoad"]` (READ docs) would load a tool's schema upfront; it trades
  ≈310 tokens always against one ToolSearch round trip when needed.
- **Delivery of the user-facing skill:** automatic (M20). `skills/wiretap/` travels as the shipped skill `wiretap`: a
  `claude` that Wiretap's terminal launches gets it as a file through `--add-dir`, and every MCP agent can read it with
  `read_skill`. The README's manual copy is only for a `claude` Wiretap does not launch. A test checks that every tool
  name a shipped skill mentions exists.
- **Plugin tools and add-on guide skills (M7, M20):** a plugin tool must work from its name and description alone; a
  module may also register guide skills with `api.registerSkill` that name its tools as
  `mcp__wiretap__<moduleId>__<tool>`. Wiretap delivers them automatically, the same two ways as its own skill, behind
  `allowedPluginModules` and the held-skill rule (§4.6). The README author guide covers both, descriptions first.

### 2.8 Path-scoped reads and writes (D26)

**Feasibility (READ).** `foundry.utils.getProperty` resolves dot paths and array indices but not embedded ids, and it
does not skip `__proto__`/`constructor`/`prototype` (only `setProperty` does) (READ
`common/utils/helpers.mjs:821-868`). v14 has explicit update operators `_replace` / `_del` (`ForcedReplacement`,
`ForcedDeletion`; READ `common/global.d.mts:6-7`, `common/abstract/data.mjs:867-874`). Wiretap therefore ships its
own small path resolver over the canonical export; writes reuse Foundry's update paths.

**A `paths` parameter on `get_document`, not a new tool.** Zero additional tool names (≈13 tokens
saved per session versus a new tool, MEASURED rate); `get_document`'s definition grows by an estimated 150 B
(INFERRED) and stays under 800 B; the same grammar serves `read_handle`, `update_documents` and `describe_schema`.

**Grammar (one resolver, shared by reads, writes, handles and schema):**

- Dot segments over the canonical export (§4.4, `keepId: true`): `system.attributes.hp`.
- Embedded collections by id: `items.<_id>.system.uses` (resolved by `_id`, not array order). Plain arrays by integer
  index: `system.traits.languages.value.0`.
- One wildcard segment per path, only over an embedded collection or array, returns `{<id or index>: value}`:
  `items.*.name`.
- `paths: string[]`, any number of paths per call (a warning line past 20); the result is `{values: {<path>: value},
  missing: [<path>]}`. A missing path is listed in `missing`, not an error; all paths missing still returns `ok`.
- Refused segments: `__proto__`, `constructor`, `prototype`; error ≤ 256 B naming the segment.

**Source vs derived.** Default `source` (the export). `derived: true` resolves the same paths against the prepared
document (e.g. `system.attributes.hp.max` after `prepareData`); values are serialized through `toObject()` where
present and `Set` → array. Derived reads are client-only (never raw socket B).

**Interaction with D14/D24.** No `paths`/`fields` → the compact view (D24). `paths` → slices of the canonical export
with ids kept (D14), so `items.*.name` answers come back keyed by `_id` ready for writes. `mode:"full"` → the whole
export. All three pass the enforcer: a path result over the cap (e.g. `items` on the hero, 77 KB) becomes a handle,
and `read_handle(handle, path)` slices it with the same grammar.

**Path-scoped writes = `update_documents`, extended (no new tool).** `changes: {<path>: value}` with the same grammar:

- Paths on the document itself → `doc.update({...})` (dot keys merge recursively, as today).
- Paths into an embedded document (`items.<_id>.system.uses.value`) → grouped into one
  `parent.updateEmbeddedDocuments('Item', [{_id, 'system.uses.value': v}])` per collection.
- Per-patch `op: "set" | "replace" | "delete"` maps to a plain value, `_replace(value)` or `_del` on the client
  (operators cannot cross the JSON wire, so the client builds them).
- Wildcard writes are refused (an explicit id list is required).
- The result is the ack `{uuid, changed: [paths]}`, optionally with `paths` read back.

There is no separate `edit(uuid, patch)` script; `update_documents` covers it.

**Schema by example for a path.** `describe_schema(documentName, subtype, path)` returns the blank export's subtree
at `path` plus the field-walker constraints for that subtree (D15 scoping), so an agent can learn the shape of
`system.attributes` without the whole schema.

**Savings (INFERRED from the measured slices, §2.1):** reading `system.attributes.hp` instead of the hero export is
86 B vs 84,564 B (≈170 tokens at the floor vs an undeliverable result); `system` is 5,817 B (≈2.9k tokens) vs 84,564
B; `items.*.name` on the hero returns 31 short strings instead of 77 KB of items.

### 2.9 Script catalogue (shipped)

Budgets are the result cap in serialized bytes. "Replaces" counts the calls a generic-tools-only agent would make.

| Script | Purpose | Requires | Result budget | Gate | Replaces |
|---|---|---|---|---|---|
| `get_document(uuid, paths? \| fields? \| mode?, derived?, ifChanged?)` | Compact view by default; path slices (§2.8); full export. The compact, `paths` and `fields` results carry a content `version` (a hash of the export the read returns, §4.4); `ifChanged` equal to it returns `{unchanged:true}` | api | 2 KB compact; 256 B unchanged ack; hard cap otherwise | — | full re-reads |
| `create_documents(documentName, data[] \| fromUuids[], parentUuid?, pack?, keepId?, dryRun?, idempotencyKey?)` | Create from data, or copy world, embedded or compendium documents by uuid (`fromUuids`, one or more) into the world, a parent or a pack; the source body never enters context, and a copy meets every check the same data would | api | 256 B ack per document, 4 KB per call | per category | read + create with the body in context |
| `update_documents(updates[], dryRun?)` | Path-scoped writes incl. embedded paths and `op` (§2.8) | api | 256 B ack per document | per category | read + update + re-read |
| `delete_documents(uuids[], dryRun?, reason?)` | Document deletion through Foundry document calls (D12) | api | 256 B ack; `dryRun` lists names | write permissions (D36) | — |
| `open_sheet(uuid, userId?)` | Render a sheet on the client of the connected user named by `userId` via the `wiretap.openSheet` query, else on the client running the call; never broadcast | api | 128 B `{ok, appId}` | — | — |
| `close_sheet(uuid, userId?)` | Close it the same way, via the `wiretap.closeSheet` query (READ `client/applications/api/application.mjs:950` `close`) | api | 128 B | — | — |
| `roll(formula, toChat=false)` | `{total, formula, dice}` | api | 512 B | — | — |
| `read_handle(handle, paths? , offset?, length?)` | Slice a stored result (§2.8 grammar) | none | hard cap | — | — |
| `read_skill(name?, file?)` | List the guide skills the GM allows (Wiretap's and add-on modules'), or read one's `SKILL.md` or another of its files | none | hard cap | — | a manual skill install |
| `save_script(...)` / `disable_script(name)` | §2.5, only if D21 builds it | none | 256 B | `allowAgentScripts` for `save_script` and running; none for `disable_script` | — |
| `browse_files(path?, kind?, limit?, cursor?)` | List one folder of Foundry user data: subfolder names, then file names, relative to the folder; `kind` (`image`, `audio`, `video`, `any`) filters files; paged by a cursor | api | 4 KB page | — (needs Foundry's `FILES_BROWSE`) | guessed file paths |
| `find_files(name, path?, kind?, limit?)` | Find files by name (a case-insensitive text, or a `/pattern/` of at most 100 characters tested in a worker) under a folder and its subfolders, breadth first, within 200 folders and 5,000 ms; full paths, `visited`, `cut` | api | 4 KB | — (needs `FILES_BROWSE`) | one browse per folder |
| `view_scene(scene?, level?, area? \| region?, overlays?, tiles?)` | One PNG of a scene level with numbered walls, tokens, tiles and lights and a coordinate lattice; a legend maps numbers to ids (D39) | dom | 4 KB text plus one PNG | — | coordinate reads of every wall and token |
| `reset_fog(scene, reason?)` | Reset a scene's fog of war for every user; asked as a map delete, since explored areas cannot be restored | api | 256 B ack | `mapDeletes` write permission (D36) | — |
| `search_documents(documentName, type?, query?, filters?, fields?, pack? \| parentUuid? \| parentType?, sort?, limit?, cursor?)` | Find documents by subtype, name text and filters with the operators `=`, `!=`, `<`, `<=`, `>`, `>=`, `~/pattern/`, `!~/pattern/`; `sort` by a path; `parentType` searches an embedded class across every world parent (D43) | api | 4 KB page | — | one read per candidate |
| `place_tokens(scene, level?, groups[])` | Place each group's tokens of one actor, spread around a point to reachable free spaces or at exact points, with hidden, conditions, values, a name pattern and the scene combat (D42) | api | 4 KB | — (creates never ask) | hand-built token data and blind placement |
| `edit_tokens(scene, level?, tokens[] \| filter, move?, hidden?, conditions?, values?, name?, combat?, reason?)` | Change tokens chosen by id, view number or filter with one approval for the whole call (D42) | api | 4 KB | write permissions (D36) | one update per token |
| `edit_conditions(actors[], conditions, reason?)` | Turn conditions on or off for actors named by actor or token uuid, with no scene, through the toggle, write permissions and single approval of `edit_tokens`; a compendium actor or token is refused (D42) | api | 4 KB | write permissions (D36) | an effect created with `create_documents`, which skips the toggle |
| `place_tiles(scene, level?, tiles[])` | Place tiles from images in the Foundry data or the world's S3 storage, sized by spaces, pixels per space or pixels, at a point or beside a tile, on the ground or overhead (D42) | api | 4 KB | — (creates never ask) | hand-sized tile data |
| `update_matching(search arguments, changes[], dryRun?, reason?, timeoutMs?)` | Change every match of a search (at most 1,000) with `=`, `+=` or `*=`, one approval, after a dry run (D43) | api | 4 KB | write permissions (D36) | a search plus an update with every uuid in context |

The other generic core tools (M4/M5: `list_document_types`, `describe_schema`,
`replace_document`, `batch`, `draw_table`, `execute_macro`) are
entries of the same registry with the budgets of §2.6.

## 3. Decisions log

| # | Decision | Status |
|---|---|---|
| D1 | Seatless execution: headless browser client (A) and raw socket (B), B only where it adds no risk. **Boundary:** B-eligible = reads of stored source data only; every create, update and delete is A only (rule in §4.3, evidence in `docs/experiments/2026-10-m0-raw-socket-boundary.md`) | DECIDED |
| D2 | Runs on a machine with Chrome or Edge installed: `playwright-core` drives the installed browser (`browserPath` in the agent file, else the Chrome channel, else the Edge channel); nothing is downloaded. Agent profile: headless, one context, 1920x1080, `core.noCanvas` on | DECIDED |
| D3 | Agent user: the agent logs in from the local agent file `agent.json` in the data folder (D45; `user`, optional `password` with a warning at every start when absent, `foundryUrl`, `browserPath`), read only by the sidecar. No settings form, no `bridge:credentials` push, no env-var credential file | DECIDED |
| D4 | Agent role: **ASSISTANT**, on a dedicated user per agent. An ASSISTANT has `isGM === true`, runs every Wiretap op tested, never outranks a GAMEMASTER for `activeGM`, and cannot promote anyone to GAMEMASTER; so a human GAMEMASTER always stays the active GM when online. Implication: with no GAMEMASTER online the agent **is** the active GM and runs any system/module automation gated on `activeGM` in the headless page (with `core.noCanvas` on; whether such automation needs the canvas is not measured). A GAMEMASTER agent would compete with humans by id order (`wtx-gm` won over `E2E GM 1`). Agents never share a human's user: the stock join form refuses an already-active user (E1) | DECIDED |
| D5 | Routing: prefer an agent endpoint, fall back to a human GM tab, per-call `endpoint` override | DECIDED |
| D6 | Trust: loopback unauthenticated (same machine is trusted). External access is not built (D38): both ports stay on loopback, and remote use is Claude Code remote control on the same machine | DECIDED |
| D7 | Acting user: optional advisory `actAs` pre-check (`testUserPermission` / `canUserModify`); the write runs as the endpoint user | DECIDED |
| D8 | Every risky operation has a GM-only world setting (a gate), default OFF; gate settings can never be changed by any skill. Risky = irreversible, overwriting, arbitrary code, privilege or ownership escalation, file removal, external exposure or data at rest (rule in §4.6). Changing and deleting documents is judged by the six write permissions instead of boolean gates (D36) | DECIDED |
| D9 | Plugin handlers run client-side only, in the GM's browser; no Node plugin code runs in the sidecar. An add-on module ships its tools as browser code and its skills as text files | DECIDED |
| D10 | Plugin surface: `Hooks.callAll('wiretap.registerTools', api)`, integer `apiVersion`, names `<moduleId>__<name>`, no dots; `api.registerTool` for tools and `api.registerSkill` for guide skills (M20) | DECIDED |
| D11 | MCP transport moves to stateful Streamable HTTP sessions with `notifications/tools/list_changed`; no sampling | DECIDED |
| D12 | Deletion: the ban is on deleting **files**. Foundry documents may be created, updated and deleted through Foundry document calls | DECIDED |
| D12a | Deletion is risky and judged by the write permissions (D36, default Ask); `User` deletion additionally needs `allowUserWrites`, `Setting` deletion `allowSettingWrites`; `dryRun` previews; Claude Code `ask` rules remain a second layer (README shows `"ask": ["mcp__wiretap__delete_documents"]`); compendium **pack** deletion is D30 | DECIDED |
| D13 | Replace semantics fire normal update hooks (not `importFromJSON`'s `noHook: true`) | DECIDED |
| D14 | Canonical document representation = the `toCompendium` export format (as used by `exportToJSON`), with `keepId: true` for reads | DECIDED |
| D15 | `describe_schema` = "schema by example" (blank export per type/subtype) first; DataModel field-walker for constraints second, scoped by path (§2.8 grammar). **E8-driven design (M4):** without `path` it returns the blank export (titan Actor 4.85 KB, Items ≤ 648 B) plus a one-level outline of the schema; full constraints only with `path`, because the walker output for an Actor is 19.9 KB (above the 16 KB maximum cap) and Adventure 26.5 KB. For the 7 classes whose blank construction fails (ActorDelta, Drawing, Folder, Setting, TableResult, Tile, Wall) the example is built with the minimal required fields (parent, `type`, `key`) or omitted with the walker output only (approach INFERRED; M4 tests it) | DECIDED |
| D16 | `create_actor` is removed when `create_documents` lands; no alias (no-backwards-compatibility rule) | DECIDED |
| D17 | Context minimisation is a top-priority, cross-cutting requirement; every milestone has a context-budget criterion. Wiretap's size and complexity rules are warnings for every tool (shipped, plugin and agent-saved), never refusals: definition, description, name and version lengths, the schema guidelines, schema depth and expanded-node counts, result and image sizes, and the agent script store sizes. Kept limits protect the connection and the sidecar and refuse: the Socket.IO message (1,000,000 B, the engine.io default `maxHttpBufferSize`; a larger message closes the GM's connection), the 900,000 B result and registry push bounds that keep a message under it, the 1,048,576 B MCP request body cap (sidecar memory), the schema processing ceiling (1,000,000 expanded nodes, 256 nested values) and tool names of at most 50 characters (Claude Code lists `mcp__wiretap__<name>` and the Anthropic API accepts at most 64) | DECIDED |
| D18 | Pre-written scripts, adopted as described in §2.3 (one registry with the core tools; each script its own deferred MCP tool; combined with result shaping); skills may reference tools as the discovery layer (§2.7) | DECIDED |
| D19 | Dispatcher mode, chosen per session with `?tools=dispatcher` on the initialize URL (combines with `?endpoint=`): the session lists `read_handle`, `read_skill`, `list_scripts`, `describe_script`, `run_script`, `run_change_script` and every `requiresUserInteraction` tool; every other tool runs through the dispatcher against its own schema and handler, so a dispatched call meets the same checks as a direct one; the sidecar built-ins carry read-only and destructive hints in every session | DECIDED |
| D20 | Budgets of §2.6 enforced in bytes; constructed outputs CI-hard, requested outputs bounded by the runtime hard cap | DECIDED |
| D21 | Agent-saved scripts are governed by Claude Code permissions plus minimal Wiretap safeguards (§2.5) | DECIDED: option (b) |
| D22 | Ad-hoc agent code `run_js` is not built. Rationale: arbitrary GM-authority code per call defeats the gate hard rule (§4.6); its code travels in every call's arguments (the opposite of the context goal); `execute_macro` (gated) and D21 cover reuse | DECIDED |
| D23 | Saved-result handles: sidecar store per MCP session, LRU-bounded (64 MB total, 30 min idle). In memory only and lost on sidecar restart (D32) | DECIDED |
| D24 | Default read view = compact; the canonical D14 export with `mode:"full"` or by `paths`, all under the hard cap | DECIDED |
| D25 | DOM scripts (`requires: 'dom'`) route to a DOM-capable agent endpoint first, else to a DOM-capable human GM tab; a session restricted to one endpoint kind (`?endpoint=`) routes to that kind alone. Drawing on an offscreen canvas does not change what the person at the tab sees | DECIDED |
| D26 | Path-scoped reads and writes (§2.8): `paths` parameter on `get_document`, same grammar in `update_documents`, `read_handle`, `describe_schema`; no new tools; `edit` merged into `update_documents` | DECIDED |
| D27 | The raw-socket executor (M11) is not built; it is logged in `docs/TODO.md`. It could only serve source reads and valid system-field updates when no client is live, and the sidecar cannot tell valid from invalid values without the system's DataModels, which exist only in a client (§4.3); the agent runner (M9) provides a client (idle cost in `docs/experiments/2026-10-m0-results.md`, E3) | DROPPED |
| D28 | Screenshot default expressed as pixel area (≤ 480,000 px, the 800×600 area, aspect kept) instead of an 800×600 box ( in §2.6) | DECIDED |
| D29 | No undo history (M17 is not built; it is logged in `docs/TODO.md`). Write previews (`dryRun`), the write permissions (D36) that ask the GM before a change or delete, Claude Code `ask` rules and Foundry's world backups cover the risk. An undo would need a pre-write copy of every touched document, turn boundaries the MCP connection does not carry, drift checks, and still could not reverse macros, chat messages or system side effects | DROPPED |
| D30 | Compendium pack tools `create_pack` and `delete_pack` for any unlocked world pack, with `create_pack` needing no gate (creating never asks, D36) and `delete_pack` behind `allowPackDeletion`, with `dryRun`; `delete_pack` carries `_meta["anthropic/requiresUserInteraction"]: true` so Claude Code prompts on every call at every permission level; the Foundry server, not Wiretap code, removes pack files (M18) | DECIDED |
| D31 | Add-on skills reach agents as files in the folder a terminal-launched `claude` receives with `--add-dir`, and through the sidecar tool `read_skill`, behind `allowedPluginModules`; a risky skill (one that can run commands, §4.6) reaches them only once the GM allows its exact version (M20) | DECIDED |
| D32 | Handles are not persisted (M19 is not built; it is logged in `docs/TODO.md`). A handle lost to a sidecar restart costs one repeated read, handles expire after 30 minutes idle anyway, and a restart also resets the MCP session; saving world data to disk would need an at-rest protection design and a security review for that small gain | DROPPED |
| D33 | Document backups instead of undo: `backup_documents`, `list_backups`, `restore_backup`, `delete_backup`; the GM client exports and applies, the sidecar writes JSON Lines files to `backups/` in the data folder (D45; changeable by the `backupFolder` world setting) or any folder the call names behind `allowBackupAnyFolder`; new files only; the user-facing skill tells the agent to make or offer a backup before bulk or risky changes. Design: [`specs/2026-11-21-wiretap-backups-design.md`](specs/2026-11-21-wiretap-backups-design.md) (M21) | DECIDED |
| D34 | Wiretap code removes a file only by moving it to the recycle bin through the `trash` npm package; no permanent-delete API appears in product code or tests | DECIDED |
| D35 | M15a fills gaps only: `fromUuids` on `create_documents`, a content `version` with `ifChanged` on `get_document`, no composite tools (`build_actor`, `copy_document`, `add_embedded`, `export_to_handle`, `import_from_handle`; their jobs are documented recipes over the generic tools), no `diff_since`. Design: [`plans/2026-11-21-wiretap-m15a-design.md`](plans/2026-11-21-wiretap-m15a-design.md) | DECIDED |
| D36 | Changing and deleting documents is judged by six three-way write permissions, not boolean gates: world, maps and compendiums, each for changes and for deletes (GM-only world settings, default Ask, choices Always allow, Ask, Always deny; a stored value that is none of the three reads as Ask). An Ask opens a window on the GM client that runs the write, with "Approve this request", "Approve for this turn" and "Deny", the agent's optional `reason` (at most 500 characters, plain text, never stored or logged) and a summary of what is touched. "Approve for this turn" lasts 5 minutes, covers every area and action the window lists, and applies only to that MCP session's connection. Creating never asks; a `dryRun` never asks and is never refused by a permission. The window waits 120 s and then denies; a closed window, a cancelled call and a dropped socket also deny. Targets are planned again after the answer, and the write is refused when they changed. A question can carry the tool's own plain-text detail line (never cut or refused for its length, scrolling in a box of fixed height in the window and sent whole to an MCP client; past 500 characters the tool's result, and a dry run's in advance, starts with a warning that the GM was shown a long change and should be asked about smaller batches; hidden characters are shown as `\uXXXX` escapes), and `edit_tokens`, `edit_conditions` and `update_matching` ask once for the whole call, naming the count and the changes. Add-on tools can return PNG images beside their result, so a plugin can show the agent a picture; the sidecar accepts any number and logs a warning above one. There are no gates for deletes, replaces or compendium writes, and `create_pack` needs no gate (M22) | DECIDED |
| D37 | One core tool, `inspect_element`, takes the place of the M15b DOM scripts `element_size`, `sheet_layout`, `inspect_sheet` and `screenshot`, which are not built. It lets an agent see how any rendered element of the Foundry page (a sheet, a dialog, a sidebar) is drawn, named by a CSS selector or an open window's title. It returns layout numbers by default (box, hidden or cut off and why, font and colours, the stylesheet rule that set each property) and a picture only on request. The picture is exact by tab sharing in the GM tab after the GM clicks Allow capture in the Wiretap tab, and in the agent browser under its auto-accept launch switch; otherwise it is redrawn with `html-to-image` and labelled as redrawn. The picture follows `view_scene`'s image limits. The game board (the PIXI canvas) is left to `view_scene`. The tool is a `dom` script, routed as D25 says | DECIDED |
| D38 | External access (M10) is not built; logged in `docs/TODO.md`. Remote use is Claude Code remote control of a session on the same machine (M9), so the sidecar stays loopback only (D6) | DROPPED |
| D39 | The scene view is in core: one renderer (`src/bridge/view/`) draws one scene level as one PNG (longest side at most 1,280 px) with the background, the tiles, numbered walls (`w1`..), tokens (`t1`..), tiles (`i1`..) and lights (`l1`..) and a coordinate lattice in scene coordinates. `view_scene` is its tool (`requires: 'dom'`, D25); add-ons reuse it through `ctx.core.viewScene(args, { draw })`, whose `draw(context2d, transform)` adds a layer above the overlays and below the lattice, and `ctx.core.viewNumbers(scene, level, kind)`, which returns the same numbering. A number counts a level's documents of one kind in the scene collection's order, which is creation order (Foundry v14 placeables carry no `_stats`), so a create never renumbers existing documents and a delete renumbers the ones after it; the legend maps each shown number to the document id. The view's text part is at most 4,000 B; a legend past it is cut and counted (`legendCut`). The markup add-on's `map_view` draws through this renderer, painting its draft with the `draw` hook | DECIDED |
| D40 | Write log: the sidecar writes one JSON line per call of a tool whose definition says `mutates: true` (shipped, plugin and agent-saved) and of `restore_backup`, `delete_backup` and `save_script`, to `write-log.jsonl` in the data folder (D45): time, tool, endpoint kind, MCP session key, at most 20 uuids and 20 changed paths read from the ack with their counts (a tool whose ack does not name the documents it wrote, as the scene building tools name tokens and tiles by id, lists their uuids in a separate `writtenUuids` field of its ack, which the sidecar reads for the line and removes before the agent sees the result; a call that fails after it wrote something names those documents through the same field of the GM client's error ack, at most 20 uuids with the full count, read for the line only and never shown to the agent; a call whose GM client never answers names none), the result code (refused, denied, timed-out and failed calls too) and `dryRun`; never a document value. A line that would take the file past 5,000,000 B first moves the file to the recycle bin with `trash` (D34) and a new file starts. The GM reads it in the Wiretap write log window, opened from a GM-only button in the module settings, through the bridge request `bridge:writeLog` (newest first, filters by tool and by document, pages of at most 200). A plugin tool that writes but declares `mutates: false` is not logged | DECIDED |
| D41 | The Wiretap sidebar tab and its terminal exist only for GM users; a player's Configure Settings hides the five per-client terminal settings. Limit: the sidecar trusts every process on the same machine (D6), so a hand-made connection from that machine is not stopped; the browser check closes the normal route | DECIDED |
| D42 | Scene building: `place_tokens`, `edit_tokens` and `place_tiles` work on one scene level without a drawn canvas. A spread puts each token on the nearest free grid space around a point: breadth-first rings over the grid's neighbours (a gridless scene uses a lattice of squares of the grid size), at most 12 rings after the space holding the point. A space is taken when a token already covers it or the call placed one there earlier; the pixel size of every token comes from its width and height in spaces by Foundry's own token size rule (`TokenDocument#getSize`); on a square grid a token covers the block of spaces of its width and height, and on a hex grid exactly the spaces Foundry's own hex token shape gives for its width, height and shape (`BaseToken._getHexagonalOffsets`, laid from the token's first space as `TokenDocument#getOccupiedGridSpaceOffsets` lays them), with new tokens placed from their first space as Foundry places them. A space is reachable when the straight line from the point to its centre crosses no wall that blocks movement on that level (a wall with no levels is on every level); closed, locked and secret doors block, open doors do not, a one-way wall blocks only from its blocking side, and a wall the point lies on is ignored. A token behind a corner can be skipped even when a path exists. Tokens that find no space are reported; the rest are placed. Token data comes from `Actor#getTokenDocument` with the scene as parent; `values` go into the delta of unlinked tokens only. A compendium actor is reused when a world actor was already imported from it (`_stats.compendiumSource`), else it is imported once at the world root, after it is judged as a `create_documents` `fromUuids` copy of it would be; a refusal imports nothing and places no token. `combat` adds tokens to the scene's active combat, else the first combat linked to the scene, else a new one, and never rolls initiative, starts or activates it. A tile is sized by `spaces` (width in spaces, aspect kept), `pixelsPerSpace` (the image's pixels per space) or `width` and `height` in pixels, from the image's natural size read by a plain image load; the image is a path in the Foundry data or an address of a bucket on the world's S3 storage, and any other address is refused before anything loads it; it is placed at a point (centre or top-left) or edge to edge against an unrotated tile. A ground tile sits at the level's base with no occlusion; an overhead tile sits at the level's top with one occlusion mode (fade by default, radial, vision or none). Placing only creates, so it never asks; a condition that may replace another one of a linked token is left off and reported, unless the actor's change permission is Always allow. `edit_tokens` asks once for the whole call: token changes under the map permissions, turning a condition off, or turning one on when the game system's own toggle may take another condition away, as a change of the token's actor in the actor's area, and removing a combatant as a world delete. `edit_conditions` turns conditions on and off for actors named by actor or token uuid (a linked token's world actor, an unlinked token's own actor) with no scene, through the same toggle and ask rules as `edit_tokens` and one approval for the whole call; every entry is checked before anything is asked or written, an actor or token in a compendium is refused, two entries naming one actor are one subject, and failures are keyed `actor`. Core ops: `ctx.core.placeTokens`, `editTokens`, `editConditions`, `placeTiles` (M24) | DECIDED |
| D43 | Query and bulk edit: a `search_documents` filter is `path<operator>value` with `=`, `!=` (as text), `<`, `<=`, `>`, `>=` (a number value only) and `~/pattern/` or `!~/pattern/` (a JavaScript pattern of at most 100 characters, `i` the only flag); `path=value` keeps its plain equals meaning, and a filter with no operator is refused. Pattern tests run in a worker, and the tests of one call share 5,000 ms, so no pattern can hang the GM's tab. `sort` orders by the value at a path: numbers before text, missing values last in both directions, ties by uuid; a sorted page's cursor carries the sort key, and a sorted call that a work cap would cut is refused (`SORT_INCOMPLETE`) with a text that says why and names `fullSort` and `timeoutMs`; `fullSort: true` lifts the scan and export caps of a sorted call so the order covers every candidate, and its result warns how many documents it read; `search_documents` takes the shared `timeoutMs`. `parentType` searches one embedded class across every world document of a parent class, within the same caps. `update_matching` takes the search arguments and `changes` (`=`, `+=`, `*=`) and changes every match, at most 1,000 (more is refused with the count); a dry run returns the count and the first 10 names and asks nothing; a real run asks one approval with the count, the changes and the filters, searches again after the answer and refuses a different set of matches, then writes each match through the `update_documents` guard, one parent at a time and not atomically; a real run's result over its budget keeps the counts and failures inline and puts only the list of changed documents behind a handle (a sidecar rule for this tool only). Core op: `ctx.core.updateMatching` (M24) | DECIDED |
| D44 | Terminal buttons instead of a separate chat: while the terminal runs `claude`, a second row types Stop, Compact, New session and pastes saved prompts as one bracketed paste (markers always sent), and a panel answers Claude's questions and permission requests; the terminal stays the interface and every question can be answered there or with a button, whichever comes first. The questions come through Claude's own `PermissionRequest` hook (with `PostToolUse` and `PostToolUseFailure` to clear a request answered in the terminal, and the `SWEEP_EVENTS` hook `SessionEnd` to clear what an ended session leaves open), not from reading the screen: the sidecar adds the hooks with `--settings` to a wired `claude` launch and serves the route `/claude-hook` on the MCP server's loopback port. The sidecar, not the browser, decides from the keys it passes to the terminal that the terminal answered a permission request, takes it off every panel and holds its hook connection until Claude resolves it (a finish for an allowed call, a hang-up for a denied one); every answer the sidecar sends on its own carries no decision. The answer carries picks only (option indexes, or allow or deny); the sidecar builds the tool input from the stored request, so a client cannot inject tool input. `PreToolUse` is not used; "don't ask again", plan approval and free-text answers stay in the terminal. A failure in any of it drops only the buttons | DECIDED |
| D45 | Data folder: everything the sidecar keeps (backups, `agent-scripts.json`, `agent.json`, `write-log.jsonl`, the generated `mcp-<port>.json`, `skills-<port>/` and the terminal's `workspace/`) is in one folder, `<user data>/Wiretap` beside Foundry's `Data`, because Foundry replaces the module folder on an update and serves `Data` to every visitor. `WIRETAP_DATA_DIR` names another absolute folder; one inside `Data` is refused, and a module outside a Foundry user data folder needs it. A terminal launch with no folder set starts in `workspace/` | DECIDED |
| D46 | Sidecar runtime: `node server/index.ts` on Node's own type stripping, with no build step and no `tsx`. The Node floor is `^22.18.0 \|\| >=24.0.0`, one value in `engines`, `NODE_RANGE` (`scripts/check-node.mjs`) and the workflows. `dependencies` holds exactly the packages `server/` and `shared/` import; what the client bundles or only development needs is in `devDependencies`. The start scripts check Node, run `npm ci --omit=dev` only when the install is missing or out of date, and start the sidecar | DECIDED |
| D47 | Allowed Foundry origins: the sidecar accepts the `localhost` and `127.0.0.1` pages at the port and scheme of `<user data>/Config/options.json` (Foundry's default address when the file gives none), or the one origin `WIRETAP_FOUNDRY_ORIGIN` names, and always the Vite dev-server pair on port 30001. The match is exact: accepting any loopback port would let every local page reach a server that starts terminals. The Socket.IO handshake, `/mcp` and the agent file's `foundryUrl` use this one list | DECIDED |
| D48 | Releases: a pushed tag `v<version>` on a commit of `main` runs the CI workflow, then builds on Linux, stages the files of an allow-list (`RELEASE_FILES`, `scripts/stage-release.mjs`), smoke-tests the staged sidecar and publishes the zip and its manifest with the `gh` CLI. The tag, `module.json`, `package.json` and `package-lock.json` must name one version, with a `CHANGELOG.md` section for it. A run by hand is a dry run: it keeps the zip as a workflow artifact and publishes nothing; a green one comes before the first release. The workflows use only GitHub's own actions, pinned to their major tags | DECIDED |

## 4. Architecture

### 4.1 Components and where they run

| Component | Runs in | Role |
|---|---|---|
| MCP session server (`server/mcp*.ts`) | Sidecar (Node) | Stateful Streamable HTTP sessions; tool list = core tools + scripts + plugin tools of the routed endpoint; server `instructions` pointer (§2.7); sends `list_changed` |
| Result budget enforcer (`server/resultBudget.ts`) | Sidecar | Applies §2.6 caps to every tool result; over cap → handle + summary; caps error text |
| Handle store (`server/handles.ts`) | Sidecar, memory only | Per-session LRU of large results (D23); slices for `read_handle`, `handle:<id>` input for the `data` of `create_documents` and `replace_document` |
| Budget constants (`shared/budgets.js`) | Both | The §2.6 numbers; one source for enforcer, registration checks and tests |
| Path resolver (`shared/docPath.js`) | Both | §2.8 grammar: parse, refuse unsafe segments, resolve over an export, group embedded writes |
| Endpoint registry + router (`server/endpoints.ts`, replaces `gmSockets`) | Sidecar | Tracks identified GM endpoints `{socketId, userId, userName, kind: agent\|human, dom: bool, registeredAt}` (plus `gateState`, and `tools`); routes per D5, DOM scripts per D25 |
| Script registry (`src/bridge/scripts/registry.js`) | Foundry client | Shipped and plugin scripts (core tools included), and agent-saved scripts if D21; validates args; emits `bridge:registry` |
| Shipped scripts (`src/bridge/scripts/*.js`) | Foundry client | §2.9 catalogue; static imports only |
| Op dispatcher (`src/bridge/ops/*`) | Foundry client (human GM tab or agent tab) | Core ops on `documentClass` APIs; gate checks; `actAs` pre-check; `ctx.core.*` for scripts |
| Gate settings (`src/settings/gates.js`) | Foundry client, world scope, `restricted` | Risk options (§4.6) |
| Agent-script store (`server/agentScripts.ts`) | Sidecar | `agent-scripts.json` in the data folder (D45), overwrite/version/disable only; only if D21 builds it |
| Data folder (`server/dataFolder.ts`) | Sidecar | Chooses the folder of every file the sidecar keeps (D45) |
| Allowed origins (`server/foundryOrigins.ts`) | Sidecar | Chooses the page origins the sidecar accepts (D47) |
| Agent file (`server/agentFile.ts`) | Sidecar | Reads `agent.json` in the data folder (read only, symlink refusal, no password in any problem text) |
| Agent runner (`server/agentRunner.ts`, `server/agentBrowser.ts`) | Sidecar host | Launches and supervises one headless browser logged in as the agent user |
| Approval question (`server/approvalElicit.ts`) | Sidecar | Puts an agent client's Ask to the MCP session that made the call, as a form elicitation |
| `wiretap.openSheet` user query | Every client with Wiretap (players too) | Renders a sheet on the chosen user's client (`CONFIG.queries`, READ `client/documents/user.mjs:289-321`) |

### 4.2 Data flow

```
MCP client ──HTTP (session id)──► sidecar MCP session server
   tools/list ◄── core tools + scripts + registry[routed endpoint].skills ──► list_changed on registry change
   tools/call ──► zod validation ──► router (D5: agent > human; DOM → agent per D25)
      └─► Socket.IO bridge:invoke {op|script, params, actAs?} ──► client registry ──► ops ──► Document APIs
   result ◄── resultBudget enforcer (cap → handle store) ◄── raw result
agent runner: agent file → playwright-core → /join as the agent user → /game → identifies as kind=agent
```

### 4.3 Why a Foundry client is required (D1)

- B authenticates as a user: `POST /join` (`userId`, `password`) creates a session (READ `dist/sessions.mjs`
  `authenticateUser`). The socket needs the `session` cookie (READ `dist/server/sockets.mjs` `activate`).
- Server-side work runs on B: `cleanData`, `canUserModify`, server `_preCreate`/`_onCreate`, `validate({strict})`
  (READ `dist/database/backend/server-backend.mjs` `_createDocuments`).
- B skips all client pre-work: system `_preCreate`, module `preCreate*` hooks, cleaning against the system DataModel
  (READ `client/data/client-backend.mjs:76-123`).
- The server has no system DataModels: `TypeDataField.getModelForType` reads `globalThis.CONFIG?.[doc].dataModels`
  (READ `common/data/fields.mjs` near line 4290), and a grep of `dist/` for `dataModels` finds nothing (MEASURED,
  grep). INFERRED: `system` data written over B is stored unvalidated. E2 measures this.
- There is no document REST API; the only route is `/api/status` (READ `dist/server/views/api.mjs`).

**Rule (D1).** An operation class may use a raw socket only if a client-path comparison shows no difference, invalid input is handled identically, no client `_pre*` hook exists for the class and the operation needs nothing client-only. Only reads of stored source data qualify; everything else runs on a client endpoint (agent or human tab). The raw-socket path is not built (D27). Rule detail and the measured table: [`docs/experiments/2026-10-m0-raw-socket-boundary.md`](experiments/2026-10-m0-raw-socket-boundary.md).

### 4.4 Canonical document representation (D14, view per D24, paths per D26)

- **Full reads** (`mode:"full"`) produce `doc.toCompendium(null, {clearSource: false, keepId: true, clearSort: false,
  clearOwnership: false})` plus `uuid`. The defaults would drop `_id`, `sort`, `ownership` and `author` (READ
  `client-document.mjs:1113-1134`). Optionally prepared values are added under a separate `derived` key.
- **Default reads** return the compact view: `uuid`, `name`, `type`, `version` (a content hash of the export the read
  returns, embedded documents included, keys sorted; compared by `ifChanged`), the `system` leaves whose key matches the
  default key-name pattern, and embedded
  documents as `[id, name, type]` tuples (first 40 plus a total count). `fields` returns a projection, `paths` path
  slices (§2.8), both of the canonical form, each with the same `version`; a `derived: true` read hashes the prepared
  export it returns.
- **Exclusions and redaction** apply in the one export function, so every read path (compact, `fields`, `paths`, full,
  search rows and filters, `describe_schema` examples) inherits them: a `Setting` in the `wiretap.` namespace, in the
  credential denylist (`core.rtcWorldSettings`: `client/av/settings.mjs:97-102` defines the TURN `username` and
  `password`, `:162-167` registers the world setting; the other core settings registered in `client/` hold interface,
  canvas, sheet and keybinding preferences) or with a key that names a secret is `DOC_EXCLUDED`. Every key matching
  `/pass(word|phrase)?|secret|token|api[-_]?key|credential|private[-_]?key/i` is dropped from a `Setting` `value` (JSON
  text) and from every `flags` object of the export, to depth 24 and 50,000 nodes per walk (the setting value and the
  rest of the export have separate budgets; a list is cut at the first member beyond a bound, so kept indexes never
  move; what lies beyond is dropped and the export is marked `partial: true`). A string inside that data which itself
  holds JSON (an object, a list or a string of JSON) is parsed and redacted with the same bounds, up to 4 levels of
  nesting (each level doubles the escaping); text that is not JSON is left as it is. A pack index path is never asked
  for when one of its segments matches the pattern (`PATH_EXCLUDED`), because index entries are raw source data. The
  `User` password fields are removed. Limitations: name-only matching (a secret under another name is exposed; `bypass`,
  `passive` or `tokenId` inside flags or a setting value are dropped); core schema fields and `system` data are not
  scanned because core names such as `prototypeToken` match the pattern; the setting-key test is narrower (it omits a
  bare `token`, which would refuse `core.tokenAutoRotate`); settings of other modules are readable. Owner decisions are
  in `docs/TODO.md`.
- **Create** takes the canonical shape. `exportToJSON` drops `_id`, `sort`, `ownership` and `author` by default; reads
  keep them (`keepId`, D14), and `create_documents` with `fromUuids` builds each copy with `toCompendium` and drops
  `_id` (unless `keepId`), `sort`, `folder`, every `ownership` and `flags.wiretap`, so a copy gets a new id and needs no
  ownership gate.
- **Replace** = `fromImport` → `collection.fromCompendium` → strip `preserveOnImport` → `update(data, {diff: false,
  recursive: false})` **with hooks** (D13). Input may be a handle.
- `exportToJSON` / `importFromJSON` themselves are world-documents only and trigger a download / notification (READ
  `:928-944`, `:1049-1068`). Wiretap calls the underlying steps and also covers embedded and compendium documents.

### 4.5 Bridge protocol additions (`shared/protocol.js`)

A mismatched `protocolVersion` is refused, not translated (no-backwards-compatibility rule).

- `bridge:identify` gains: `kind`, `dom` (can render and measure), `protocolVersion`,
  `gateState` (from M2).
- `bridge:registry` carries `{apiVersion, scripts: [ScriptDefinition]}`.
  Wire shape and routing: the `wiretap:wiretap-mcp-bridge`, `wiretap:wiretap-mcp-sessions` and `wiretap:wiretap-scripts` skills.
- `bridge:approvalAsk` (client → sidecar, with an ack) carries `{ requestId, connection, rows, reason }` and is acked
  `{ answer: 'once' | 'turn' | 'deny', cause? }`. It is accepted only from a registered agent endpoint, for a call the
  sidecar sent to that socket and has not answered, whose connection key matches; otherwise it is acked `deny` with
  cause `cancelled`.
- `bridge:writeLog` (GM client → sidecar, with an ack) carries `{ tool?, uuid?, limit?, cursor? }` and is acked `{ ok:
  true, page: { entries, nextCursor? } }` or `{ ok: false, code }` (`NOT_GM` from a socket that is not a registered
  endpoint, `ARGS_INVALID`, `OP_FAILED`); it reads the write log (D40).
- `terminal:requests` (sidecar → every client) carries `{ requests }`, the open Claude requests (questions and
  permission requests), oldest first, sent on connect and on every change. `terminal:answer` (client → sidecar) carries
  the answer to one request: `{ id, picks }` for a question (per question, the indexes of the picked options) or `{ id,
  allow }` for a permission request; the sidecar ignores one that does not fit the open request. The sidecar's MCP HTTP
  server also serves `POST /claude-hook`, the route of Claude's hooks (D44). These are terminal events and a route, not
  bridge events: the protocol version stays 7.
- The protocol version is 7 (`PROTOCOL_VERSION`).
- `bridge:invoke` gains `actAs?`, `dryRun?`, `requestId`, and `code` + `sha256` for agent-saved scripts (if D21).

### 4.6 Risk gates (D8)

World-scope settings, `restricted: true` (GM only), `config: true`, default off (`false`, or an empty list), except
`skillDecisions`, which is `config: false` (hidden from the settings window) and empty by default:

| Gate | Unlocks | Notes |
|---|---|---|
| `allowMacroExecution` | `execute_macro`; any write that sets a Macro's `command`, changes a Macro's `type` to script, writes an Adventure's stored `macros`, or stores an `executeScript` RegionBehavior's code (directly or in an Adventure's `scenes`) | Arbitrary code; see the known limit below |
| `allowBackupAnyFolder` | `backup_documents`, `list_backups`, `restore_backup`, `delete_backup` with a `folder` other than the default or `backupFolder` | Writes, reads and trashes Wiretap backup files only; new files only (D33) |
| `allowPackDeletion` | `delete_pack` | Removes pack files through the Foundry server; always prompts (D30) |
| `allowUserWrites` | Create/update/delete of `User` documents (incl. role) | Password fields always refused |
| `allowSettingWrites` | `Setting` documents and world/user settings via skills | `wiretap.*` always refused |
| `allowFileUpload` | Data URIs (inline file data) in any written value | Server also requires `FILES_UPLOAD` (READ `dist/database/sanitization.mjs`) |
| `allowOwnershipWrites` | Writes to `ownership` | Escalation-capable |
| `allowModuleConfigWrites` | `core.moduleConfiguration` | Escalation-capable |
| `allowedPluginModules` | Plugin tools per module id | Default: none enabled |
| `skillDecisions` | A risky add-on skill (shell-command line, `allowed-tools`, `hooks`, or YAML that can hide them), per skill and exact version | `config: false`, written by Review add-on skills; judged by the sidecar, not by `requireGate` |
| `allowAgentScripts` | `save_script` and running agent-saved scripts; `disable_script` is ungated | Only with D21 option (b); arbitrary-code caveat |


**Write permissions (D36).** Changing and deleting documents is not a boolean gate. Six world-scope, GM-only String settings (`worldChanges`, `worldDeletes`, `mapChanges`, `mapDeletes`, `compendiumChanges`, `compendiumDeletes`) hold Always allow, Ask or Always deny, default Ask. The area of a write is `compendiums` for a document inside a pack, `maps` for a Scene or a document whose parent chain reaches a world Scene, else `world`; `update_documents` and `replace_document` are changes, `delete_documents` is a delete, and an update or replace that removes embedded documents is both. Creating never asks and a `dryRun` never asks. The gates `allowUserWrites`, `allowSettingWrites`, `allowOwnershipWrites`, `allowFileUpload`, `allowModuleConfigWrites`, `allowMacroExecution` and the rest above still apply.

**Risky-operation rule (D8).** Any tool, option or capability that is irreversible, overwrites data, runs arbitrary code, escalates privilege or ownership, removes files, exposes the sidecar externally or stores world data at rest has a world-scope `restricted` setting, default OFF, with a label and hint in `lang/en.json`, enforced on the executing client by `requireGate`. A milestone that adds such an operation adds its gate in the same milestone, and a test fails when a mutating script of a risky class declares no gate. Operations that only read, or write ordinary document data that a later `update_documents` can restore, need no gate. A capability that runs outside the browser, as a delivered skill's shell lines, `allowed-tools` and `hooks` do, is held by the sidecar until the GM allows that exact version, because no Foundry client runs it.

**Hard rule.** No skill can change a gate. Enforcement:

1. Every write path refuses any `Setting` whose key starts with `wiretap.`, whatever the gate state. This covers the
   generic CRUD path (incl. path-scoped writes and deletes), the settings skills, batch, replace, scripts'
   `ctx.core.*`.
2. Gates are read only from `game.settings` on the executing client; params never carry a gate value.
3. Tests assert each path refuses `wiretap.*`.

**Known limit (INFERRED, stated in the UI hint).** Any arbitrary-code capability (`allowMacroExecution`,
`allowAgentScripts`, any enabled plugin module) can call `game.settings.set` directly. When a GM enables one, the
guarantee is reduced to "no tool of Wiretap's own can change a gate". Any active module's browser code runs with GM
authority and can write `skillDecisions` as it can any setting, so the skill review guards against skill text, not
against a module's own code.

### 4.7 Trust boundaries

- **Default (D6):** both ports on `127.0.0.1`, no tokens. Any local process is trusted. This includes claiming a GM
  endpoint and receiving invocations (READ `server/foundryBridge.ts:40-44`), and calling any MCP tool without passing
  through Claude Code's permission system (§2.5 item 1).
- **No external access (D38):** reaching the sidecar from another machine is not built (`docs/TODO.md`).
- **Agent file:**
  - `agent.json` in the data folder (D45) is written by the owner and read only by the sidecar, never written by it. A
    symbolic link at the file or at the data folder is refused.
  - Unknown keys, a wrong type, a missing `user` or a file that does not parse stop the runner (not the sidecar) with
    one log line naming the problem, never the file's text.
  - The `foundryUrl` origin must be one of the allowed Foundry origins (D47), else the runner does not start and logs
    why.
  - The agent password never appears in any log line, MCP result, socket payload or error text, and no Playwright or
    JSON parser error text is logged from a path that saw it.
- **Handles** hold world data scoped to the MCP session that created them: in sidecar memory only (D32).

### 4.8 Test-data cleanup pattern (adopted from TITAN, READ)

TITAN (`Data/systems/titan/tests/e2e/`) removes its e2e documents through Foundry document calls, never by touching
files:

- **Running list.** Every flow that creates a document records `{documentName, id, parent, packId?, sceneId?,
  createdBy}` in `test/state/registry.json` (READ `registry.js:5-20`, `record` at `:130`). The file outlives a spec,
  a reload and the worker process; it is overwritten, never deleted (READ `global-teardown.js:237-240`).
- **Teardown order** (READ `global-teardown.js:20-117`): tokens first (`token.parent.deleteEmbeddedDocuments`), then
  other embedded documents, world documents (`document.delete()`), folders, and last world compendia (unlocked, then
  `pack.deleteCompendium()`); chat messages since the run start via `ChatMessage.deleteDocuments(ids)` (`:150-155`);
  world settings restored to their recorded prior values.
- **Safety net.** A census counts `E2E `-prefixed documents of every world kind plus all combats, tokens whose actor
  does not resolve, and the E2E users' broken hotbar entries; a sweep deletes them (READ `census.js:5-35`,
  `:137-200`). The run **fails** if the sweep found anything the list did not record, or if the census is not zero
  (READ `global-teardown.js:250-260`).
- **World guard.** Census and sweep throw unless the page is in world `test-titan` (READ `census.js:21-35`).
- **Crash recovery.** `global-setup.js` tears down a list that a crashed run left before starting (READ
  `global-setup.js`, first lines of `globalSetup`).

Wiretap adopts the same pattern for its e2e suite, with its own prefix `Wiretap E2E ` (it does not start with
`E2E `, so TITAN's sweep never touches Wiretap documents and TITAN's documents never match Wiretap's census), and
widens it:

- **Running list.** `test/state/registry.json`, gitignored, overwritten, never deleted. An entry is
  `{ documentName, id, uuid, createdBy }`, and the uuid alone locates the document and tells its kind: a world document
  `<Type>.<id>`, a world pack `Compendium.world.<name>`, an embedded document `<Root>.<id>(.<Name>.<id>)+`, or a
  document inside a world pack `Compendium.world.<pack>.<Name>.<id>(.<Name>.<id>)*`. The entry has no `parent`,
  `packId` or `sceneId`. Embedded and pack-document entries are torn down before the world entries, the last recorded
  first, each judged on its own leaf (recorded class, e2e prefix; an embedded root in no pack, a pack document in a
  world pack); a locked world pack is unlocked for the delete and locked again even when it throws. Unrecorded
  embedded documents are not swept.
- **Combats go with their scene.** Foundry deletes a scene's combats when the scene is deleted, so a spec that makes a
  combat on a recorded test scene leaves it to the scene's teardown and deletes no combat itself.
- **Run GM.** The specs log in as `Wiretap GM`, a Gamemaster no person and no other suite uses. The global setup creates
  it once, logged in as `E2E GM 1`; it has no password and is never deleted. Its name does not carry the prefix (the
  sweep covers prefixed users) and sorts after `E2E GM 1`, because other suites log in as the first "GM" of the join
  list. The setup refuses a user of that name without the Gamemaster role. `FOUNDRY_USER` replaces the login user and
  nothing is created; what other people do as that user then counts as the run's own, which the setup logs.
- **Run file.** `test/state/run.json`, gitignored, overwritten, never deleted:
  `{ pending, world, runStartedAt, lastActiveAt, settings, runUserIds, acceptedIds }`. The global setup starts the run
  after every restore; the stamps read `Date.now()` in the page, because `game.time.serverTime` counts from the world
  launch. The suite runs on one machine, so the page clock is the clock that stamps documents; a server on another
  machine with a skewed clock would shift the run window (a known limit). A corrupt or foreign-world run file is never
  replaced: the run fails instead.
- **Run users.** `runUserIds` holds the run's GM first, then every user named with the prefix and every recorded user,
  added before a teardown deletes them, so what a deleted test user made is still the run's. Run users are matched by
  id, never by name. A chat message or a changed or added setting is cleaned up only when a run user made it, and a
  hotbar slot only when it is a run user's. A combat counts as the run's when a run user last changed it, and a token
  whose actor is gone when a run user last changed its scene, because a token does not record who changed it. The
  signed-in user always counts as a run user there, so a combat the run GM left stops the next setup.
- **Foreign items.** A chat message or a changed or added setting of anyone else inside the run, and any other combat or
  token whose actor is gone, is left as it is, fails the one settle that finds it, and is then accepted in the run file
  (the document id joins `acceptedIds`, the setting's live value joins the snapshot), so later settles do not report it.
  Accepting is the settle's last step: a settle that throws accepts nothing. Crash recovery only logs them.
- **Chat run window.** Every settle deletes the run users' chat messages stamped at or after `runStartedAt` with one
  `ChatMessage.deleteDocuments` call, and the census counts them. This is the one deletion not keyed on the prefix, so
  it is bounded to the run and its users: other suites and people use the world too.
- **Hotbar scan.** Every settle empties the hotbar slots of the run users whose Macro is gone and reports them on their
  own line, and the census counts them. There is no hotbar recorder.
- **Settings compare.** The run start snapshots every Setting of the world setting collection (world and user scope)
  except the `wiretap-e2e.` keys and `SETTINGS_IGNORED` (keys that Foundry, the system or a module write on their own,
  each with a one-line reason; empty while no such key is found). Every settle compares the live settings with the
  snapshot by key and user, puts back what a run user changed or added (a changed value is set back, an added one
  written its registered default), fails the spec on any restore and moves `lastActiveAt`. A removed Setting names
  nobody who removed it, so a live run creates it again and reports it, whoever removed it. A stored value equal to the
  setting's registered default counts as no stored Setting, in both directions, so the registry empties a setting by
  writing its default, never by deleting it: a deleted Setting calls no `onChange`, and `core.compendiumConfiguration`'s
  `onChange` refreshes the pack configuration Foundry caches. Only an added key with no registered config, or with a
  default that does not serialize to JSON, is deleted. The settle skips the keys whose own record is still pending and
  puts them back later: the gate record's keys, the fixture record's `core.moduleConfiguration`, and
  `core.compendiumConfiguration` while the running list holds a world pack. A user-scope setting of a user who no longer
  exists is left and logged; no user is recreated. Client-scope settings are not restored.
- **Settle after every test.** Every spec imports `test` from `tests/e2e/settledTest.js`, whose automatic fixture
  settles after each test on the test's own page, so a leak fails the test that made it. The spec's own `afterEach`
  hooks run first, so the gate and fixture values they restore are compared too. A spec whose tests share documents made
  in `beforeAll` sets `settleScope: 'file'` and settles in its `afterAll` instead. Unit scans fail a spec that takes
  `test` from elsewhere, a per-file spec without that settle, and a hand-written settle in any other spec but
  `registry.spec.js`.
- **One worker.** Every spec shares one world and one set of ports, so the global setup refuses a run with more than one
  worker. It returns the teardown instead of the Playwright config naming one: Playwright runs a configured teardown
  even when the setup threw, and that teardown would take a crashed run's pending file for its own.
- **Heartbeat.** While a run lives, the Playwright runner writes `test/state/heartbeat.json` (gitignored, overwritten,
  never deleted) every 2 s: `{ runStartedAt, beatAt }`, the first naming the run. A beat is written to
  `heartbeat.json.next` and renamed over the file, so a reader never sees half a beat; a missing or unusable file counts
  as no heartbeat. The first beat is written before the setup's browser closes, and the setup fails when it cannot be
  written; a later beat that fails is skipped. The setup refuses to go on while the run file is pending and its run's
  last beat is under 30 s old, so it also refuses for 30 s after a crash. It looks three times: before the build, which
  would overwrite the live run's `dist/`, before the first restore, and before it ends a pending run. The bound is well
  above the time a saturated machine can starve a process, because taking a live run for a crashed one deletes its
  documents.
- **End-of-run backstop.** The global teardown restores the fixture and gate records, settles the running list, then
  ends the run even when the settle failed: it compares with no skip, puts back every difference a run user made and
  every removed setting, leaves and names the others, clears the run file and fails the run when it restored or left any
  setting.
- **Changed-documents line.** Before the run ends, one log line names the world documents without the prefix changed
  since the run started, split into those last changed by a run user (probable leaks) and by anyone else. It changes
  nothing and fails nothing. Chat messages, settings, packs and the run GM's own User are left out.
- **Bounded crash recovery.** The global setup cleans up a crashed run only up to its last sign of life: the later of
  `lastActiveAt` and the last beat of that same run. A crashed-run settle tears down the recorded and prefixed documents
  and deletes the run users' messages stamped from `runStartedAt` to that time; later ones and those of anyone else are
  logged and left. Then the settings a run user changed or added up to that time are put back; the removed ones (a
  missing Setting carries no time and no user), those with no modified time, the later ones and those of anyone else are
  logged and left. A crashed run's leftovers are warnings, not failures of the new run.
- **Run order.** Setup: worker check, live-run check, build, build check, fixture install, run GM, live-run check,
  fixture record, gate record, crashed-run settle, live-run check, crashed run's settings, run start with its first
  beat. Teardown: fixture record, gate record, settle, changed-documents line, run end, heartbeat stop.
- **Stated limits.**
  - The server changes `core.time` without naming a user, so a spec that advances the time fails one settle as a foreign
    change.
  - The gate and fixture restores put their own settings back whoever changed them since.
  - The prefix sweep deletes a document named with the prefix whoever made it.
  - A token whose actor is gone is judged by who last changed its scene, which is not always who placed it.
  - A run that begins between two live-run checks of another setup is not seen until the next one. If it begins during
    the build, its `dist/` is overwritten; if it begins while the setup restores the records and documents of an earlier
    run, or logs in to end a pending one, it is cleaned up as a crashed run and can lose documents and messages. Start
    one run at a time.
  - `FOUNDRY_PASSWORD` is typed only for the user `FOUNDRY_USER` names; the users the suite makes have none.

Constraint (READ `census.js:91-96,158-162`): TITAN's sweep deletes **every** combat and every orphan token in
`test-titan` and fails its run when it does; Wiretap tests must therefore not leave combats or orphan tokens in that
world, and must not run concurrently with a TITAN e2e run. The Wiretap suite uses `E2E GM 1`, which it shares with other
suites, only to create `Wiretap GM` (READ `tests/e2e/users.js`).

## 5. Milestones

Every milestone follows `.claude/claude.md`:

- Consent at the start for any architecture, dependency, layout, naming or public-API choice it introduces.
- Compatibility within 1.x: no milestone breaks a tool, a setting, the plugin API or a saved file.
- TDD.
- 120-column formatting, typed and commented declarations.
- No stubs.
- No permanent file deletion in product or test code (no `fs.rm*`/`unlink*`/`rmdir*`, no recursive removal helpers);
  a file is removed only by moving it to the recycle bin with the `trash` package (D34), mocked in unit and integration
  tests: tests write under `test/tmp/` or mock `node:fs`. Foundry **documents** may be deleted through Foundry
  document calls (D12); test documents are cleaned up with the §4.8 pattern.
- e2e in-page waits ≤ 1000 ms.
- No dynamic imports in shipping builds.
- Implementation via `wiretap:wiretap-coder` (sidecar, shared, tests) or `wiretap:foundry-module-dev` (client `.js`/`.svelte`), then
  `wiretap:wiretap-spec-reviewer` → `wiretap:wiretap-code-reviewer`. `buddy-checking` for M9, M16 (security or
  protocol).
- **Context-budget criterion (required, D17):** each milestone states one; from M13 on, every tool and result it adds
  is covered by the M13 budget test, and a budget breach fails the milestone. A budget is raised only by the user.
- **Final step (required): docs + `wiretap-*` skills + `graphify update .`**:
  - Update `docs/TODO.md`, `docs/OPEN_BUGS.md`, `docs/CLOSED_BUGS.md` and README as touched.
  - Update every `wiretap-*` skill whose paths changed, describing the current state; skills that reference MCP tools
    (§2.7) are updated with the tools.
  - Run `graphify update .`.
  - Commit each logical unit.

Test tiers:

- **Unit:** vitest with Foundry mocks in `tests/setup.js` (happy-dom: no layout, so DOM sizes are mocked).
- **Integration:** a real sidecar plus a **fake GM client** (`socket.io-client` answering `bridge:invoke` /
  `bridge:registry`) plus the SDK MCP client over Streamable HTTP.
- **Context budget (M13):** byte budgets over the real tool list and over representative results (synthetic
  fixtures), in CI.
- **Live e2e:** Playwright against Foundry on `:30000`, only where real Foundry behaviour is the subject; documents
  recorded and torn down per §4.8.

**Order:** M5 → M6 → M21 → M18 → M15a → M7 → M20 → M16 (if D21) → M22 → M9 → M23 → M24 → M25 → M26 → M12. M11 is
dropped (D27); M17 is dropped (D29); M15b is replaced by `inspect_element` (D37); M10 is dropped (D38); M19 is dropped
(D32).

### M5 — Core write tools

**Goal:** `create_documents`, `update_documents` (§2.8 path grammar incl. embedded paths and `op`),
`replace_document` (§4.4, hooks fire), `delete_documents` (D12; gate per D12a), `batch`
(`foundry.documents.modifyBatch`: validated first, **not atomic**, READ `server-backend.mjs` `#r`), `dryRun`
everywhere, advisory `actAs`. All registered as M14 scripts. `create_actor` is removed in this milestone, with its
tests and skill text (D16). **Depends on:** M2, M4. **In:**

- Gated `User`/`Setting`/file/ownership writes and deletes.
- Validation failures returned via `DataModelValidationError.getAllFailures()` (READ
  `common/data/validation-failure.mjs:374`), capped per the M1 error contract.
- Ack-only results `{uuid, changed[]}`; optional `paths` read back on the ack.
- `create_documents` and `replace_document` accept a handle instead of inline data.
- `delete_documents` `dryRun` returns `[uuid, name, type]` of what would be deleted, including embedded cascades.
- Optional idempotency key stored as a module flag.

**Out:** raw socket (M11); compendium pack deletion (not exposed, §9). **Tests:**

- Unit per op: happy path, validation failure, gate off/on, `wiretap.*` deny, `actAs` denial, ack shape, path
  grouping into `updateEmbeddedDocuments`, `op: replace|delete` → `_replace`/`_del`.
- Integration: fake client.
- e2e: create/update (incl. an embedded path)/replace/delete a test Actor with an embedded Item and an ActiveEffect;
  assert a `preUpdateActor` hook fired on replace; every created document is on the §4.8 running list.

**Acceptance:** every write path has the deny test; `create_actor` no longer exists anywhere in code, tests, README
or skills. **Context budget:** ack ≤ 256 B per document; a 50-document `batch` ack ≤ 4 KB; a validation error with 30
failures ≤ 512 B; `delete_documents` `dryRun` within the hard cap. **Risks:** batch partial commits (documented in
the tool description); irreversible deletes (D12a, `dryRun`).

### M6 — Sheets and gameplay

**Goal:**

- `open_sheet(uuid, userId?)`, a normal (`api`) tool: with `userId`, via the `wiretap.openSheet` user query on that
  connected user's client; without it, a local render on the client running the call. It never broadcasts. The query
  handler checks that the sender is a GM and that the target has OBSERVER.
- `close_sheet(uuid, userId?)`, the same way: with `userId`, via the `wiretap.closeSheet` user query on that user's
  client (the handler checks that the sender is a GM); without it, on the client running the call.
- `roll(formula, toChat=false)`.
- `draw_table(uuid, toChat?)`, `toChat` default false.
- `execute_macro(uuid, actorUuid?, tokenUuid?, timeoutMs?)` (gate `allowMacroExecution`): `actorUuid` and `tokenUuid`
  name the Actor and the Token (on the scene the executing client views) the macro acts on. A macro that finished is
  never reported as failed because of its value: a value too large for the wire comes back as a success with `tooLarge:
  true`, and the user-facing skill says such a result does not by itself show the macro did what was wanted. A macro
  that threw is `MACRO_FAILED` ("it may have partly run").
- `timeoutMs` (integer, 1 to 2,147,481,647, default 8,000; a warning line past 300,000) is a shared optional argument:
  any script whose input schema declares it runs under that call's limit on the executing client, and the sidecar waits
  `timeoutMs` + 2 s for that call's reply. Scripts without it keep the 8 s limit and the 10 s wait. Only `execute_macro`
  declares it.
- A write that sets a Macro's `command` (create, update, replace or batch) also needs `allowMacroExecution`: the command
  is code that runs when a user executes the macro. So do an update that changes a Macro's `type` to script (stored text
  becomes code; re-saving a script Macro's type is not refused), a write of an Adventure's stored `macros` (importing it
  creates them), and a write that stores an `executeScript` RegionBehavior's code, directly or in an Adventure's stored
  `scenes` (the code runs on region events).

All as M14 scripts. **Depends on:** M2, M5, M14. **Tests:** unit
(query handler checks); integration; e2e with a GM tab and a `wtx-player` context: the sheet opens on the player
client only with permission; an offline user gives a clear error (READ `user.mjs:306`); rolls with `toChat: true`
are recorded and torn down (§4.8). **Acceptance:** open-sheet semantics documented: on a chosen live user's client;
with no human connected, only data or measurements. **Context budget:** `open_sheet` / `close_sheet` ≤ 128 B; `roll`
≤ 512 B; `draw_table` ≤ 1 KB; `execute_macro` results pass the hard cap. **Risks:** ChatMessage spam from rolls.
Tool option `toChat` default false.

### M21 — Document backups

**Goal:** D33 and D34. **Depends on:** M5, M14. **In:** the four backup tools, the chunked bridge transport (protocol
v5), the `backupFolder` setting carrier, the `allowBackupAnyFolder` gate, the `trash` dependency and the recycle-bin
rule, and the user-facing skill guidance, all as specified in
[`specs/2026-11-21-wiretap-backups-design.md`](specs/2026-11-21-wiretap-backups-design.md).

**Tests:** unit (file store: naming, exclusive create, symbolic-link refusal, header check, bounds, `trash` mocked;
client export and restore with mocked `game`: replace, keep-id create, folder order, redacted-key carry, per-document
gate denial, dry run); integration with the fake client (pieces both ways, a lost piece, a disconnect mid-backup, busy
refusal, the gate on another folder); e2e on throwaway `Wiretap E2E ` documents: back up, change and delete, restore,
compare, and trash the backup file under `test/tmp/`. **Acceptance:** a restored document equals its backed-up export
apart from documented system side effects; no document text appears in any MCP message of a backup or restore
(asserted on the SDK client's received payloads). **Context budget:** backup ack ≤ 256 B; list ≤ 2 KB; restore
≤ 4 KB; delete ≤ 128 B. **Risks:** a restore is not atomic and runs hooks; the tool description says so.

### M18 — Compendium pack tools

**Goal:** D30. `create_pack(label, type, name?)` and `delete_pack(id)` for world packs, `dryRun` on both.
**Depends on:** M5. **In:**

- Pack creation through Foundry's compendium creation call; deletion through `deleteCompendium` of an unlocked pack; a
  locked pack is refused with `PACK_LOCKED` and the GM unlocks it (Wiretap never changes a lock); `create_pack` needing no
  gate (D36), `delete_pack` behind `allowPackDeletion`; both refused for system and module packs.
- `delete_pack` always prompts the human, at every Claude Code permission level: the tool carries
  `_meta["anthropic/requiresUserInteraction"]: true` (§2.5 safeguard 2), carried by the script definition's
  `requiresUserInteraction` flag, which the sidecar maps to `_meta` and forces for the name `delete_pack`. A test asserts the annotation is present and cannot be removed by a
  plugin or setting. The prompt is enforced by Claude Code, so a non-Claude client or local process is not prompted
  (§2.5 residual risk); the gate stays the Wiretap-side control.
- `dryRun` lists the pack and its document count; the tool description states that deletion is irreversible.
- Wiretap code never touches pack files; the Foundry server does (READ the server path at the milestone start).

**Tests:** unit with mocked collections (gate off/on, system pack refusal, dryRun no-write); e2e on a throwaway world
pack created and deleted through the tools, recorded on the §4.8 list. **Acceptance:** no permanent file-deletion API
in Wiretap code (D34; the Foundry server removes pack files). **Context budget:** ack ≤ 256 B. **Risks:** deleting a
pack with content the user wants; `dryRun` and the always-on prompt are the guard.

### M15a — Copy by uuid and content versions

**Goal:** D35. Fill the gaps the generic tools leave, with no new tool name: copy documents by uuid without the source
body entering the agent's context, an exact change-only read, and documented recipes in place of composite tools.
Design: [`plans/2026-11-21-wiretap-m15a-design.md`](plans/2026-11-21-wiretap-m15a-design.md). **Depends on:** M5, M6,
M13, M14. **In:**

- `fromUuids` on `create_documents`: one or more uuids of world, embedded or compendium documents of the given class, in
  place of `data` (exactly one of the two); each copy is built in the GM client from the source's `toCompendium`
  export with `_id` (unless `keepId`), `sort`, `folder`, every `ownership` and `flags.wiretap` removed, then goes
  through the same checks as `data` (gates, `guardWrite`, validation, `actAs`, `dryRun`, `refuseTakenIds`). A `User`,
  a missing source, a source of another class and a source a read refuses write nothing. `idempotencyKey` hashes
  `fromUuids` as given.
- A content `version` on `get_document` (compact, `paths` and `fields` results) and `ifChanged`, which returns
  `{unchanged:true}` when the version is equal; there is no timestamp-based check (`ifModifiedSince`, `modified`). The
  version covers everything the read returns, embedded documents included, so an embedded create, update or delete
  changes the parent's version.
- Recipes in the user-facing skill: copy by uuid in one call; build an actor in two calls (the actor with its own items
  and effects inline in `data`, then compendium items by `fromUuids` under it); re-read only on change (`version`
  passed as `ifChanged`).

**Out:** `diff_since` (`docs/TODO.md`), a "to handle" option on `get_document`, `overrides` on copies, `fromUuids` on
`batch`, and the tools `build_actor`, `copy_document`, `add_embedded`, `export_to_handle`, `import_from_handle`.

**Tests:** unit with mocked `game` (copies for world, pack and embedded targets, the exactly-one-of rule, every refusal
writing nothing, cleared fields, gates and `dryRun` through `prepareCreate`; version stability under key reorder, change
on an embedded create, update and delete, redacted values excluded, `ifChanged` equal and unequal, no version in full
mode); integration through the fake client running the real shipped scripts; e2e on titan: `ifChanged` on a parent
after an embedded update, create and delete, world items copied onto a recorded actor, and a world item copied into a
throwaway world pack and back, torn down per §4.8. **Acceptance:** a `fromUuids` copy of a 100 KB synthetic source
whose body appears in no MCP message the SDK client receives; the actor recipe in exactly two `tools/call` requests,
counted by an integration test. **Context budget:** `create_documents` and `get_document` definitions ≤ 800 B listed,
the compact view ≤ 2 KB, the unchanged ack ≤ 256 B, all by the existing CI budget tests.
**Risks:** a false "unchanged" (the bug the version fixes) → the version hashes the whole export the read returns; a
copy that skips a check → it enters the same create path as `data`.

### M7 — Plugin tools

**Goal:** D9/D10: any module author can give the agent tools through a public client API, and the GM decides which
modules' tools the agent sees. Design:
[`specs/2026-11-23-wiretap-m7-plugin-tools-design.md`](specs/2026-11-23-wiretap-m7-plugin-tools-design.md).
**Depends on:** M3, M5, M14. **In:**

- `api.apiVersion` (integer, `SCRIPT_API_VERSION`) and `api.registerTool({ moduleId, name, version, description,
  inputSchema, handler, mutates, requires, result?, gate?, handleArgs?, strictNested?, requiresUserInteraction? })`,
  which returns `{ ok: true, name }` or `{ ok: false, reason }` and never throws. `result` defaults to the §2.6
  compact budget (2 KB); `requires` and `mutates` stay required, never defaulted.
- `Hooks.callAll('wiretap.registerTools', api)` once from Wiretap `ready` on every client, after the shipped tools are
  registered. `registerTool` also works later in the session. Only GM clients push a registry, so only their tools
  reach the agent.
- Names `<moduleId>__<tool>`: `moduleId` names a module active in this world, in Foundry's id alphabet (letters of
  either case, digits, `_` and `-`; no dots), matched exactly; `<tool>` uses the same alphabet; at most 50 characters
  in all (§2.6). A short name that already starts with `<moduleId>__` is refused, a shipped name may not hold `__`, and
  a name already registered is refused.
- Three check groups. Per-tool best practices (§2.6 definition size, description length, result budget, version form
  and length, `handleArgs` count, the schema complexity guidelines, schema depth 32 and 60,000 expanded schema nodes)
  warn for every tool, shipped and plugin alike (D17). Rules a tool needs to work refuse both, with a reason that says
  what to change. Server protections (the 1,000,000-byte Socket.IO message, the registry push rate, the schema
  processing ceiling of 1,000,000 expanded nodes and 256 nested values, the handle store, the MCP body limit) refuse.
- No cap on the number of tools or on their total definition size, for shipped and plugin tools.
- The `allowedPluginModules` gate: a plugin tool is listed only while its module is allowed; the sidecar checks the
  module gate and the tool's declared gate on the picked endpoint before sending, and the client checks both again. A
  settings change updates the listing without a reload.
- `ctx.core.*` = the same functions as the core ops (gates still apply).
- `bridge:registry` on change → `list_changed`. When the registry message would pass the Socket.IO bound, the client
  leaves out plugin tools, largest listed definition first, with one console line per tool; shipped tools always go.
- The sidecar's existing converter `jsonSchemaToZodShape` stays the one JSON Schema → zod converter (zod
  `fromJSONSchema` is not used), so plugin and shipped tools share one schema rule set; the plugin difference is only
  warn versus refuse.
- No limits on the GM's choices (design section of that name): per-call and setup limits become best-practice sizes
  with one warning line past them, protections stay, reply budgets stay, and every silent cut gets a notice.

**Out:** Node-side plugin handlers (D9: none are planned); an unregister call; a Wiretap tool that serves a plugin's
guide text (M20, `read_skill`); an MCP resource for it; proof of which module is calling. **Tests:**

- Unit: the plugin route of the shared validator (each best practice warns for every tool; each needed-to-work rule
  refuses both); the name builder; `apiVersion`; collision; the active-module check; the gate; many tools accepted on
  both sides.
- Integration: a fake client registers a plugin tool mid-session → `tools/list_changed` → the tool is callable; an
  oversized plugin result becomes a handle; a tool of a module not in `allowedPluginModules` is not listed and a call
  is `GATE_DENIED`; a settings change updates the listing.
- e2e: the fixture module `wiretap-e2e-plugin` (source under `tests/e2e/`, written to
  `<Foundry Data>/modules/wiretap-e2e-plugin` and enabled in the test world for the run, the world's module
  configuration restored after) registers `wiretap-e2e-plugin__echo` through the real hook, and a call runs
  `ctx.core.createDocuments` with §4.8 teardown; it asserts the hook fires after every module's code has run.

**Deliverables:** the README plugin-author guide (the API, the hook timing, naming, the three check groups with each
warning and refusal explained, descriptions that stand alone, an optional guide skill that names the tools, the context
cost of many tools, the module-identity limit); the example spell-text → Item plugin under `examples/` (not shipped):
the LLM parses, the handler maps deterministically and calls `dryRun` first, its descriptions work without a guide, and
it ships a small guide skill. **Acceptance:** the fixture plugin works end to end; a disabled module's tools disappear
after reload. **Context budget:** shipped and plugin tools get the §2.6 per-tool checks as warnings (D17). **Risks:**
load-order assumptions → the hook fires at `ready`, after every module's code has run (e2e asserts it); many plugin
tools cost context → the guide states the cost; any module can claim any id → the guide says the gate is not a wall
between modules.

### M16 — Agent-saved scripts (only if D21 builds them)

**Goal:** §2.5 per the chosen option, no file or entry deletion. **Depends on:** M2, M7, M14. **Consent at start:**
D21 option, the store file `agent-scripts.json`, gate `allowAgentScripts` (option b). **In (option b; option a omits
items marked b):**

- `save_script` (b: gated, `_meta["anthropic/requiresUserInteraction"]: true`) and `disable_script` (ungated); tool
  names `agent__<name>`.
- `server/agentScripts.ts`: overwrite-only JSON store (0o600, symlink refusal like `mcpConfigFile.ts`), versions,
  `enabled` flag, an 8,000 B code guideline and a 1,000,000 B file guideline, each a warning (D17).
- Client execution: (b) gate check, `sha256` verification, `AsyncFunction` with `ctx`.
- README: the permission model, including the residual risks of §2.5 and example `ask` rules.

**Tests:** unit (store writer under `test/tmp/`; hash mismatch refused; disabled refused; no file-deletion API in the
module, asserted by a source grep test; (b) `requiresUserInteraction` present on `save_script`); integration (saved
script appears via `list_changed` and runs; (b) gate OFF → refused with a ≤ 256 B error); e2e (save → call → disable
→ the tool disappears). **Acceptance:** each invariant of the chosen option has a test. **Context budget:**
`save_script` ack ≤ 256 B; the saved script's code is never echoed back in any result; saved scripts obey §2.6 like
plugin scripts. **Risks:** §2.5 residual risks of the chosen option.

### M22 — Write permissions with GM approval, and images from add-on tools

**Goal:** D36. The GM decides, per area and action, whether an agent may change or delete documents, and answers a
window when the setting says Ask; add-on tools can send an image to the agent. **Depends on:** M5, M7, M18, M21.
**Consent at start:** the six settings replace three gates, protocol version 6, `reason` on the write tools. **In:**

- `shared/writePermissions.js`: the areas, actions, choices, limits and codes; `src/settings/writePermissions.js`:
  the six settings and their lang group.
- `src/bridge/approvals/`: the area of each document, the need list of a write, the turn grants, the per-call
  approval and the window queue; `WriteApprovalApp` and `WriteApproval.svelte`: the window, sized to its content.
- `guardWrite` judges the permissions; a plan is made, asked about, then planned again (`approveWrite`) and refused
  with `APPROVAL_STALE` when it changed. An Always deny is `GATE_DENIED` naming the setting.
- `reason` on `update_documents`, `delete_documents`, `replace_document`, `batch` and `restore_backup`.
- Bridge protocol 6: a per-session connection key on `bridge:invoke`, `bridge:replyWait` so the sidecar keeps
  waiting while the GM decides, `bridge:cancel` when the agent cancels or the sidecar's reply wait runs out.
- Image results: `ImageResult` on the client (PNG only, size bounds, `IMAGE_LIMIT`) and image items on the sidecar.
- The example plugin returns an image.
- README, user-facing skill, `wiretap-*` skills and graph updated.

**Tests:** unit: the permission registry (one world-scope GM setting each, default Ask, a missing or unknown value read
as Ask, the lang texts); the area rules (a document in a pack is compendiums, a world scene and anything under it is
maps, the rest is world); the need list (one need per key and uuid, order-independent signature, a summary of five names
per area and action); the turn grant (covers its own connection for 5 minutes, none for a call with no key); the reason
bound (500 accepted, 501 or a non-string refused); the window and queue (one window at a time, a queued request covered
by a later grant opens none, 120 s deny, a cancelled call, a closed window and a second answer, the reason shown as
text, the three buttons); guard judgement (a change asks and writes only after approval, Always deny names the setting
and writes nothing, a dry run and a create never ask, an update or replace that drops embedded documents asks for both
change and delete, a batch asks once for both areas, a restore asks once per area and action, a plan that changed while
the GM was asked is refused as stale); the reply hold (renewed, capped, refused from an unregistered socket or for an
unknown request, moves a pending restore piece ack), the connection key (22 characters per MCP session) and
`bridge:cancel`; the call deadline (paused while the GM is asked, pauses nest, a restore deadline moves by the time
taken, one approval covers later writes of the same area and action in a call, a plugin cannot pass its own approval, an
agent-saved script write made through `ctx.core` goes through the same approval, while code that writes through
Foundry directly or sets a permission is not judged); image checks (none or a valid list, text first and images
after, a registry tool or agent-saved script image reaches the agent, a non-PNG, non-base64 or oversize image and a
message past the Socket.IO bound are refused, a malformed images ack passes nothing on); integration: connection key,
wait extension, cancel, image items over the real sidecar; e2e: the write specs run on permissions set to Always allow,
and the approval window specs (the reason shown and a write after Approve this request, nothing written after Deny,
closing the window counts as Deny, a turn grant covers the same MCP session and not another, a scene wall delete listed
under Maps once for the whole list, Always deny refuses without a window, the fixture plugin image returned as an image
item); the 120 s timeout is unit-tested, not run in e2e. **Acceptance:** no write that changes or deletes a document reaches Foundry while its
permission is Ask and the GM has not approved, a deny writes nothing, and the three removed gates appear nowhere.
**Context budget:** each definition stays within 800 B with the `reason` argument; an image result adds one image item.
**Risks:** an agent browser's Ask is asked through the MCP session by elicitation (M9); a client without form
elicitation is refused at once with the settings named; a turn grant is held in the GM client's memory only.

### M9 — Headless agent runner with agent users

**Goal:** the agent's work runs without a Foundry tab on the owner's screen, and the owner can drive it from a Claude
Code session on the same machine through remote control. G1: the sidecar can run one hidden (headless) browser that
logs into Foundry as a dedicated agent user and identifies as a Wiretap endpoint of the `agent` kind. G2: setup is one
small local file plus one start option. G3: the runner recovers on its own from a Foundry restart, a world that is not
yet running and a browser crash. G4: a write that needs approval (Ask) and runs in the agent browser is asked of the
person through the MCP session that made the call (MCP elicitation), never through a pop-up nobody can see.
**Depends on:** M1 (identify acknowledgement), M22 (write permissions and the approval rules). **New runtime
dependency:** `playwright-core` (approved). **In:**

- **Start option:** `npm run server:start -- --agent` (also with `--mcp-only`). Without `--agent` nothing about the
  runner runs. With `--agent` and no agent file, one log line says where the file goes and the sidecar runs without an
  agent.
- **Agent file (D3):** `agent.json` in the data folder (D45), written by the owner, read only by the sidecar, never
  written by it: `{ "user": string (required), "password"?: string, "foundryUrl"?: string (default: the first allowed
  Foundry origin, D47), "browserPath"?: string }`. Unknown keys, a wrong type, a missing `user` or a file that does not
  parse stop the runner (not the sidecar) with one log line naming the problem and never the file's text. A symbolic
  link at the file or at the data folder is refused. The `foundryUrl` origin must be one of the allowed Foundry origins
  (D47), else the runner does not start and logs why. A missing password is allowed and warned at every start: anyone
  who can reach Foundry's login page can log in as that Assistant GM.
- **Browser (D2):** `playwright-core` drives the installed browser: `browserPath` when set (alone), else the Chrome
  channel, else the Edge channel; never a download. No browser found: one log line naming `browserPath`, and the
  runner stops while the sidecar keeps running. Headless, one browser, one context, viewport 1920x1080. Before any page
  script, localStorage holds `core.noCanvas` = `true` and `wiretap.endpointKind` = `"agent"` (Foundry stores a client
  setting under `<namespace>.<key>` as `JSON.stringify(value)`).
- **Login:** open `<foundryUrl>/join`, wait for the join form's user list, choose the user by name, fill the password
  when given, submit, then wait for `/game` and `game.ready` (a bounded wait; a process start, exempt from the 1,000 ms
  rule). The agent is ready only when the sidecar's endpoint registry holds an `agent` endpoint for that user id (the
  identify ack, M1). A Gamemaster agent user logs a warning (it competes with human GMs, D4). A user below
  Assistant GM (role below 3) would never identify, because the Wiretap client connects to the sidecar only on a GM
  client: right after the login the runner logs `<user> is not an Assistant GM or Gamemaster; Wiretap connects only GM
  clients`, ends the session and retries after 60 s, like a wrong password, with no identify wait. An
  identify the sidecar refuses (for example `PROTOCOL_MISMATCH` from an older client) is told to the runner by the
  sidecar's identify handler.
- **Recovery and back-off:** watched are the page leaving `/game` (Foundry restarted or the session ended), the page,
  context or browser closing or crashing, a login failure (Foundry not reachable, no world running, wrong password,
  unknown user, a user below Assistant GM, a load that does not finish) and an identify that never arrives or is
  refused. Recovery discards the context and logs in again in a fresh one; a closed browser is relaunched. Retries back
  off from 1,000 ms, doubling, capped at 60,000 ms, and the delay resets after the agent has stayed ready for 300,000
  ms. A wrong password, an unknown user, a user below Assistant GM or a refused identify retries at the cap. While
  recovering, the agent endpoint is gone from the registry, so calls fall back to a human GM tab (D5) or get
  `NO_ENDPOINT`. A loss never stops the sidecar.
- **Log lines** (sidecar log, prefixed `Wiretap agent | `, never the password and never Playwright or JSON parser
  error text from a path that saw it): starting, logged in as `<user>`, ready, lost (with cause), retrying in `<n>` s,
  login failed (with a failure word), stopped.
- **Disposal:** disposing the sidecar stops the runner and starts closing the browser before the bridge and the servers
  close.
- **Approval by elicitation (G4):** a client whose `endpointKind` is `agent` asks the sidecar with
  `bridge:approvalAsk` `{ requestId, connection, rows, reason }` → ack `{ answer: 'once' | 'turn' | 'deny', cause? }`;
  a human tab keeps its window queue. The sidecar accepts the question only from a registered agent endpoint, for a
  call it sent to that socket and has not answered, whose connection key matches the call's; anything else is acked
  `deny` with cause `cancelled`. It puts the question to the MCP session that made the call as a form elicitation
  related to that call's request: a message of at most 2,000 bytes listing the summary rows and the reason as plain
  text, and one required choice of "Approve this request", "Approve for this turn" or "Deny". Decline, cancel or Deny
  give `deny`. A session whose client did not declare form elicitation is refused at once (`APPROVAL_DENIED`, at most
  256 bytes, naming the permission settings to set to Always allow, or saying to open a GM tab). `APPROVAL_WAIT_MS`
  (120,000) applies to the question; the question ends when the call is cancelled or settles. One question at a time
  per MCP session (connection key), first come first served, turn grants re-checked before each. Turn grants stay on
  the agent client, per connection key, for 5 minutes.
- **Protocol 7:** `bridge:approvalAsk` is added; nothing keeps protocol 6.

**Non-goals:** external access to the sidecar (not built, D38); a picture of the game board from `inspect_element`
(`view_scene` draws scenes, D37); a `list_endpoints` tool and more than one agent browser (`docs/TODO.md`); a Foundry
settings form for agent logins, a `bridge:credentials` push and an env-var credential file; creating Foundry users or
changing roles (the owner creates the agent user by hand); downloading a browser.

**Tests:** unit: agent file parsing and every refusal; no password in any log line (a logger spy over every path); the
browser pick order; the supervisor with a fake launcher (login, ready only after the registry shows the agent, leaving
`/game`, a crash, back-off timings with fake timers, the reset after 5 minutes, dispose); the client service choice by
`endpointKind`; the sidecar's `bridge:approvalAsk` checks; the elicitation message and the choice mapping.
Integration: a fake agent GM client and the SDK MCP client with an elicitation handler: approve once, approve for the
turn (a second write asks nothing), deny, decline, a client without the capability (immediate refusal), a wrong
connection key, a human endpoint sending the event, a cancel during the question. E2E (headless, shared Foundry): the
runner logs in as an Assistant test user, identifies, and a `create_documents` round trip succeeds with no human tab;
an update set to Ask is answered through an SDK client's elicitation handler; a Foundry restart through the harness,
after which the agent is ready again without a human. Test users and documents are cleaned up per §4.8.

**Acceptance:** all of the above green; `npm test`, `npm run typecheck`, `npm run eslint`, the e2e suite and
`npm run check:release` pass; the agent's idle memory and CPU on this machine are measured once and recorded next to
the M0 E3 numbers. Owner check (manual, once): a real Claude Code CLI session shows the question and its answer reaches
the write; it does not block the milestone. **Context budget:** no new MCP tool (`tests/unit/contextBudget.test.js`
unchanged); the elicitation message at most 2,000 bytes; the no-capability refusal and every new error text at most
256 bytes. **Risks:** RAM and CPU on small hosts; with no GAMEMASTER online the agent becomes the active GM and runs
`activeGM` automation headless (D4); whether Claude Code shows the question is Unverified until the owner check.

### M20 — Add-on skills

**Goal:** D9, D10, D31: a Foundry module that requires Wiretap ships guide skills (Claude Code skill folders) beside its
tools, registers them at startup, and every agent can read the ones the GM allows. Design:
[`specs/2026-11-26-wiretap-m20-addon-skills-design.md`](specs/2026-11-26-wiretap-m20-addon-skills-design.md).
**Depends on:** M7, M3. **In:**

- `api.registerSkill({ moduleId, name, files })` on the plugin API: a Promise that never rejects and resolves
  `{ ok: true, name }` or `{ ok: false, reason }`. The registered name is `<moduleId>__<name>`; `files` are paths
  relative to the module folder, `SKILL.md` first, all under its folder; the GM client reads them from the Foundry
  server. The `SKILL.md` frontmatter needs one `name` and one one-line `description`.
- The `skills` list in `bridge:registry` (`{ apiVersion, scripts, skills }`). The sidecar checks every skill again
  (paths, frontmatter, names, sizes from `shared/skills.js`), because any local process can claim a GM endpoint.
- The `allowedPluginModules` gate covers skills as it covers tools: a skill of a module the GM has not listed reaches
  no agent, by file or by tool.
- The skill folder `skills-<mcpPort>/.claude/skills/` in the data folder (D45), kept equal to the allowed skills, and
  `--add-dir` on a `claude` launched from Wiretap's terminal. The folder exists only in the sidecar's `full` mode with
  an MCP port above 0 (owner ruling). A removed skill goes to the recycle bin (D34); a symbolic link is never followed.
- `read_skill`, a sidecar tool in every MCP session: lists the allowed skills, or reads one's `SKILL.md` or another
  file.
- The shipped `wiretap` skill (`skills/wiretap/SKILL.md`) delivered the same way, never held.
- Power detection: a skill whose `SKILL.md` holds a shell-command line, `allowed-tools`, `hooks`, or frontmatter YAML
  that can hide them is risky, with one reason per kind. A risky skill is held until the GM allows that exact version
  (a sha256 over its files) in `skillDecisions` (§4.6); Block keeps it held, and a changed skill is held again.
- The review window "Review add-on skills" (a settings menu button, and a startup notice when a skill waits for a
  choice), with Allow and Block per skill.

**Out:** Node handlers in the sidecar (D9); Claude Code "skills over MCP" (it can later replace the skill folder);
an unregister call for skills; any change to how tools register; checks of `@` file references in a skill (owner
ruling: a stated README limit). **Tests:**

- Unit: the entry, path and frontmatter rules and their texts; power detection and the hash; the client and sidecar
  registries; the push's leave-out order; the module and held-skill filters; the skill folder's sync, recycling and
  link handling; the mirror; `read_skill`; the review rows, window, menu and notice; the `wiretap.skillDecisions`
  write refusal.
- Integration: a fake GM client's push reaches the folder and `read_skill`; a skill of a module not allowed, a refused
  skill and a held skill reach neither until allowed; the folder keeps its skills while no GM endpoint has pushed.
- e2e: the fixture module's two skills (one plain, one risky) on disk, through `read_skill` and through the review
  window.

**Acceptance:** an allowed add-on skill loads in a terminal-launched `claude` without a restart and is readable by any
MCP agent; a risky skill reaches neither until the GM allows its exact version. **Context budget:** one more built-in
tool definition (`read_skill`, within §2.6). **Risks:** a delivered skill is a local Claude Code skill and can act on
the host → the held-skill rule and the README's stated limits; agent edits inside the skill folder load live until the
next sync → a stated README limit, with a folder watcher as an optional later feature (`docs/TODO.md`).

### M23 — Find, see and safety

**Goal:** an agent finds files in Foundry user data by name, sees any scene level with its walls, tokens, tiles and
lights drawn and numbered, and resets a scene's fog of war with the GM's approval; the GM reads every agent write in a
Foundry window; only GMs see the Wiretap tab; agents cannot write `_stats`; Wiretap's size and complexity rules are
warnings. Design:
[`specs/2026-12-05-wiretap-find-see-safety-design.md`](specs/2026-12-05-wiretap-find-see-safety-design.md); plan:
[`plans/2026-12-05-wiretap-m1-find-see-safety.md`](plans/2026-12-05-wiretap-m1-find-see-safety.md). **In:**

- `browse_files` and `find_files` over Foundry user data (names only; no upload, no preview, no other file source).
- `view_scene` and the core scene renderer with `ctx.core.viewScene` and `ctx.core.viewNumbers` (D39); `requires: 'dom'`
  tools fall back to a human GM tab (D25).
- `reset_fog`, asked under the `mapDeletes` write permission (D36).
- The write log and its GM window (D40).
- One GM check on every `wiretap.*` user query (`CONFIG.queries`), Wiretap's own and those an add-on registers with
  `api.registerQuery`; a sender who is not a GM gets `QUERY_DENIED`.
- The GM-only tab and terminal (D41).
- `_stats` is Foundry's bookkeeping and agents cannot write it: an update path or value holding `_stats` is refused with
  `STATS_READ_ONLY`; `create_documents`, `batch` creates and `replace_document` drop it from agent data with a warning.
  Copies by uuid and backup restores build their own data and keep it.
- Size and complexity rules become warnings for every tool, with the kept limits of D17.

**Caps:** a `find_files` walk browses at most 200 folders and stops after 5,000 ms (below the 8,000 ms script limit),
between folders, between files and inside a `/pattern/` test; the folder cap stays at 200 because a 200-folder walk on
the e2e machine ends inside the time cap (measured in `docs/PROGRESS.md`). A `/pattern/` is at most 100 characters. The
write log is recycled at 5,000,000 B. A view's text part is at most 4,000 B. **Context budget:** the four new
definitions are reported by the M13 budget test (a warning past 800 B); file pages and the view text at most 4,000 B;
one PNG per view.

### M24 — Build scenes and query

**Goal:** an agent places tokens and tiles on a scene level and changes existing tokens in one call each, finds
documents by number ranges, patterns and sort order across every parent, and changes every match of a search with one
GM approval. Design:
[`specs/2026-12-05-wiretap-build-scenes-query-design.md`](specs/2026-12-05-wiretap-build-scenes-query-design.md);
plan: [`plans/2026-12-08-wiretap-m24-build-scenes-query.md`](plans/2026-12-08-wiretap-m24-build-scenes-query.md).
**In:** `place_tokens`, `edit_tokens` and `place_tiles` (D42); the `search_documents` operators, `sort` and
`parentType`, and `update_matching` (D43); the approval detail line (D36). **Out:** rolling initiative or running a
combat, encounter choice and game-system rules, moving or resizing tiles (that stays with `update_documents`).

### M25 — Multi-level markup

**Goal:** in the add-on wiretap-markup, an agent marks stairs and ladders between the levels of a scene, marks walls
as shared by several levels or every level, sees where two level drafts hold the same wall, and commits. Design:
[`wiretap-markup/docs/specs/2026-12-05-wiretap-markup-m2-multilevel-design.md`](../../wiretap-markup/docs/specs/2026-12-05-wiretap-markup-m2-multilevel-design.md);
plan:
[`wiretap-markup/docs/plans/2026-12-10-wiretap-markup-m2-multilevel.md`](../../wiretap-markup/docs/plans/2026-12-10-wiretap-markup-m2-multilevel.md)
(paths in the add-on's own repository). **In:** level links (stairs walked, ladders climbed) committed as Foundry
regions with the v14 `changeLevel` behaviour, one region per link; shared walls: a run's `levels` (a list or every
level) written once as one wall with those levels, owned by the level whose draft holds it (its home level); `map_check`
rows for links and for runs of two level drafts that lie on each other within the Merge tolerance, a world setting in
grid spaces (default 0.5); a re-commit replaces only the walls and regions whose flag names the committed level as
home, never hand-made ones; `map_view` on the core renderer (D39) through `ctx.core.viewScene` and its `draw` hook,
with markup's own renderer removed. **Out:** detecting stairs from the map; moving walls committed before home levels
existed. No Wiretap code changes.

### M26 — Lighting add-on wiretap-lumen

**Goal:** in the add-on wiretap-lumen, an agent lights a scene level: it places lights from presets or its own fields,
adds window daylight from a window wall or a window it reads in the map art, finds the lights of a scene and changes
them by id, view number or filter, sets the scene's mood and global light, and saves light and mood presets with the
GM's approval; the GM edits the presets in a settings window. Lumen works without wiretap-markup. Design:
`docs/specs/2026-12-05-wiretap-lumen-m1-lighting-design.md`; plan: `docs/plans/2026-12-10-wiretap-lumen-m1-lighting.md`
(paths in the add-on's own repository, `Data/modules/wiretap-lumen`).

**In (Wiretap):** `ctx.core.approveChange({ area, action, items, reason?, detail?, dryRun? })`, a public ask-the-GM call
for a change that is not a document (an add-on's own stored data), judged under the write permission of its area and
action like a document write: Always deny refuses with `GATE_DENIED`, Always allow passes, Ask puts one row per item
(its label and type; items of one owner that share a label count as one item; a label or type blank once cleaned for the
question is refused with `ARGS_INVALID` before anything is asked) to the GM with the reason and detail, and Approve for
this turn grants that area and action to the connection for that module only (key `<area>.<action>@<moduleId>`): it
covers the same module's later questions of that area and action, never a document write or another module's question,
and a document grant does not cover it. The call writes nothing; the caller makes its own write after it and calls
`ctx.core.stopIfCancelled()` right before that write, so a call cancelled after the answer writes nothing. Each item is
owned by the calling tool's module id, never a parameter. A dry run asks nothing and still meets Always deny. Wiretap's
version becomes 1.0.0, which lumen requires.

**In (lumen):** `place_lights`, `find_lights`, `edit_lights`, `set_mood` and `save_preset`; nine light presets and five
moods in a world setting with a GM editor; the guide skill. Lights and the mood are written through `ctx.core` (creates
never ask; changes and deletes ask under Map changes and Map deletes); a preset save asks under World changes through
`approveChange`. Every placed light is plain Foundry light data carrying the name of its preset; a light the GM placed
by hand changes only by a call that names it; changing a preset never changes a placed light. Radii are grid spaces in
arguments, presets and the editor. Fields and filters are `key=value` strings, so every definition stays under the
800-byte listing guideline; results are at most 4,000 bytes and `find_lights` pages with a cursor.

**Out:** an automatic light finder (the agent reads the map art); light fields beyond the preset fields and rotation;
ordering preset saves made in two GM browsers at once; any change to a placed light when its preset changes.

### M12 — Live e2e matrix and documentation

**Goal:** end-to-end coverage for human-tab and agent endpoints. Close the related `docs/TODO.md` entries (live bridge
e2e, auto-wiring e2e, live token calibration). Final README, including a "Context budget" section with §2.6 and the
permission guidance of §2.5. **Depends on:** M6, M7, M9, M15a, M16. **Acceptance:** full `npm test`,
`npm run typecheck`, `npm run eslint`, `npm run test:e2e` green with output reported; the Wiretap census (§4.8) is zero
after the run. **Context budget:** the e2e matrix asserts the §2.6 budget of every tool's live result on titan;
`tests/measure/measureContext.mjs` re-run against the real sidecar and recorded next to §2.1.

## 6. New skills and agents (core skill rule 3)

Evaluate at the end of the named milestone:

- `wiretap-agents` (`server/agentFile.ts`, `server/agentBrowser.ts`, `server/agentRunner.ts`,
  `server/approvalElicit.ts`, `shared/approvalAsk.js`, `src/bridge/approvals/sidecarApproval.js`,
  `src/bridge/approvals/approvalService.js`): at M9, a new subsystem.
- Matching `-coder` / `-code-reviewer` agent variants only if those domains need specialised context.

Each creation also updates the subsystem table in `wiretap:wiretap-codebase-core` and the skill list in `.claude/claude.md`.

## 7. Risks and open questions

- **The Foundry server accepts invalid `system` data over a raw socket** (MEASURED (coord.) M0 E2): wrong types and
  non-integers in integer fields are stored as sent, and a raw create with invalid `system` produces a document that
  live clients never show and a fresh load lists in `invalidDocumentIds`. Any GM-authenticated socket can do this, not
  only Wiretap. Wiretap never writes over B (D1), and its client path validates through the system DataModels.
- **Foundry server error noise** (MEASURED (coord.) M0): each rejected `modifyDocument` logs `TypeError: Cannot read
  properties of undefined (reading 'length')` in the server log (140 lines during M0); the caller still gets its reply.
  Log readers and e2e log assertions must not treat it as a Wiretap failure; it is a Foundry defect, not Wiretap's.
- **Anonymous user listing** (MEASURED (coord.) M0 P1): a session from `GET /join` without login receives every user's
  name and role. Relevant if external access is ever built (D38): agent users would need passwords and neutral names.
- **Active GM with only the agent online** (MEASURED (coord.) M0 E4): an ASSISTANT agent becomes `activeGM` when no
  GAMEMASTER is online and runs `activeGM`-gated automation headless with `core.noCanvas` on; whether titan or other
  modules' automation needs the canvas is not measured. A GAMEMASTER agent would compete with humans by id order.
- **Runner recovery is login, not reconnect** (MEASURED (coord.) M0 E7): Foundry's restart drops sessions and sends the
  page to `/join`; any runner that only waits for a socket reconnect stays offline.
- `modifyBatch` is not atomic; users may assume transactions.
- Document deletes are irreversible apart from backups; `dryRun` and Claude Code `ask` rules are the guard (D12a).
- The arbitrary-code capabilities weaken the gate hard rule (§4.6), including agent-saved scripts (§2.5 S7).
- Claude Code permissions protect only calls made through Claude Code; loopback callers bypass them (§2.5).
- Elicitation carries agent-browser approvals (M9). Whether Claude Code shows the form is Unverified until the owner
  check; a client without form elicitation is refused at once with the settings named.
- Dev `options.json` has `upnp: true` (READ). INFERRED: Foundry `:30000` may be reachable externally. The agent password
  is optional; a missing one is warned at every start.
- Context measurements are single runs on one model's tokenizer (`claude-haiku-5-5`); other models may count
  differently. Byte budgets plus the recalibration script contain this.
- Claude Code's deferral, inline-result cap and `_meta` annotations are client behaviour that can change between
  versions (MEASURED (coord.) on 2.1.296; docs READ). The budgets do not depend on deferral; the per-script-tool
  exposure (D18) and D21 option (b) do.
- Script catalogue sprawl raises the always-listed name cost (≈13 tokens per tool); there is no cap (owner decision), so
  growth is a review question, not a CI failure.
- Shared `test-titan` world with TITAN e2e (§4.8): leftover combats or orphan tokens fail TITAN's run.

## 8. Out of scope / deferred (each logged in `docs/TODO.md`)

- MCP stdio transport: not planned; Streamable HTTP is the only transport.
- MCP sampling (unsupported by Claude Code, MEASURED (coord.)).
- Offline LevelDB/compendium writes while the world is stopped; a Foundry REST layer.
- True per-user execution for non-agent users via `User#query` (`actAs` stays advisory).
- Rate limiting / quotas per MCP session.
- Structured chat UI: not planned; the terminal tab, with its buttons and answer panel (D44), is the interface.

## 9. Open questions

- **Agent-saved script store growth.** No file or entry deletion is allowed, so `agent-scripts.json` only grows with
  versions; past the 1,000,000 B file guideline a save is written with a warning, and nothing prunes it. Clearing
  it is a manual user action outside Wiretap.
- **Scripts as code execution.** Agent-saved scripts are arbitrary GM-authority code; the residual risk of §2.5 option
  (b) is stated there and is not removed by it.
