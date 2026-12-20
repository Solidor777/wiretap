# Dispatcher mode design

Date: 2026-12-19. Status: design, waiting for the owner's approval. Decision D19 in `docs/PLAN.md`.

## Intent

Wiretap lists every script as its own MCP tool. Claude Code defers a tool's schema until the tool is used, so a long
list costs little there. Many other MCP clients load every tool's full definition into the model's context at the start
of a session, so Wiretap's 30-plus tools fill that context before any work begins. Dispatcher mode lets such a client
see a handful of fixed tools and reach every script through them. The owner kept this for people who use an MCP client
other than Claude Code.

## Goals

- A client that asks for dispatcher mode lists a small, fixed set of tools and can find, read and run every tool the
  normal list would show it.
- A call made through the dispatcher behaves exactly like the same call made directly: the same argument check, the same
  routing, gates, write permissions, GM approval, write log, result size limit and handles, cancel and reply wait.
- Sessions that do not ask for dispatcher mode (every Claude Code session) list the same tools as today. The one
  change they see is the read-only and destructive hints on the sidecar built-ins (below), which every session gains.

## Non-goals

- No stdio transport (dropped by the owner).
- No world setting or sidecar switch for the mode.
- No per-script picking of which tools a session sees.
- No change to how scripts are registered or routed. The one sanitizing change: the four dispatcher tool names are
  reserved for every source, so no registered or saved tool can take one.

## Anti-goals (a failure even if it works)

- The dispatcher becomes a way around a protection: the per-call user prompt of a tool that needs one
  (`requiresUserInteraction`: `save_script`, `delete_pack` today), a gate, a write permission or the GM approval.
- A call through the dispatcher is checked against a different schema than the one the normal list would show, so the
  two paths can disagree about what is valid.
- A client's own per-tool permission rules lose the line between reading and changing the world.

## Constraints

- Project rules: no backwards compatibility (nothing published), loopback only, the 1,048,576-byte MCP body, result
  budgets (D20), the context-budget test (`tests/unit/contextBudget.test.js`) and the instructions limit
  (`INSTRUCTIONS_MAX_CHARS`, 600).
- The session's endpoint kind (`?endpoint=`) keeps working and combines freely with the new choice.

## Approaches considered

1. **Sidecar dispatcher over the session's own tool table (chosen).** A dispatcher session builds the same tool set a
   normal session would (built-ins, registry tools for its endpoint, saved tools), but keeps most of them in a private
   table instead of registering them with the MCP server. The dispatcher tools look up a tool in that table and call the
   very handler a normal session would register. One source of truth for schemas and behaviour; built-in and saved
   tools are covered for free.
2. **Client-side dispatcher.** `run_script` sends straight to the GM client's `callTool`. Rejected: the sidecar built-ins
   (backups, `save_script`, `read_skill`) and the agent-saved tools do not live in the client, and the sidecar's own
   argument check, write log and result enforcer would be skipped.
3. **A second MCP server or port for dispatcher clients.** Rejected: duplicates the session layer and its limits for no
   gain over a query parameter.

The owner handed the how to the agent ("pick the best long-term solution"); approach 1 is the agent's call.

## Owner decisions

- The client asks for the mode in the address it connects to, per session (owner picked option A). Other clients are
  untouched.
- Everything else below is the agent's call, made for the long term, which the owner delegated.

## Design

### Turning it on

`?tools=dispatcher` on the initialize URL opens a dispatcher session. Absent means the normal list. Any other value is
refused `400` before the body is read, like `?endpoint=`. The two parameters combine
(`/mcp?endpoint=human&tools=dispatcher`). The name `tools` is the agent's call: `mode` would be confused with
`WIRETAP_MODE` (`full` / `mcp-only`).

### What a dispatcher session lists

- `read_handle` and `read_skill`: unchanged. A client needs the first to read any large result and the second to find
  the guide.
- `list_scripts`, `describe_script`, `run_script`, `run_change_script`: the dispatcher.
- Every tool with `requiresUserInteraction` (today `save_script` and `delete_pack`, when the endpoint lists it),
  registered directly as in a normal session, with its `_meta` entry. This keeps the per-call prompt in clients that
  honour it; hiding such a tool behind `run_change_script` would drop that prompt.

Every other tool of the normal list (the four backup tools, `disable_script`, the registry scripts, the saved tools
`agent__<name>`, and any built-in added later) sits behind the dispatcher. The rule is by property, not by name, so a
new tool falls on the right side without a code change.

### Reading or changing: the sidecar built-ins

The registry and saved tools carry `mutates`; the sidecar built-ins (`ToolRegistration` in `server/mcp.ts`) carry
nothing, and are listed today with no hints. `ToolRegistration` gains a required `mutates` and an optional
`destructive: false`, filled in for every built-in, and every session lists them as hints, as it already does for
registry tools. "Changes" means changes the world or a file Wiretap keeps for the GM (backups, saved scripts), because
both are things a client's permission rule should ask about:

| Tool | mutates | destructive |
|---|---|---|
| `read_handle`, `read_skill`, `list_backups` | false | - |
| `backup_documents` | true | false (adds a file, overwrites nothing) |
| `restore_backup`, `delete_backup`, `save_script`, `disable_script` | true | true (protocol default) |

The write log keeps its own list (`LOGGED_SIDECAR_TOOLS`) unchanged.

### The dispatcher tools

- **`list_scripts`** (read-only, no arguments): one row per tool behind the dispatcher, `[name, description, mutates]`,
  sorted by name. Large lists go behind a handle through the normal result enforcer.
- **`describe_script`** (read-only, `name`): the tool's description, its argument schema as JSON Schema (the same
  schema the normal list would show for it, produced from the same zod shape), `mutates`, `destructive` and `version`
  where the tool has one. Unknown name: an error naming `list_scripts`.
- **`run_script`** (`name`, `args` object, listed `readOnlyHint: true`): runs a tool that does not change the world.
- **`run_change_script`** (`name`, `args` object, listed as destructive by the protocol default): runs a tool that
  changes the world. Two run tools, not one, so a client's per-tool permission rules can allow reads and ask for
  changes, as they can for the normal list.

`run_script` refuses a changing tool and `run_change_script` a read-only one, with an error that names the right
tool. Both look the tool up in the session's table at call time, check `args` against that tool's own zod shape (strict
when the tool is strict) and refuse a bad call with the same validation issues the SDK would give for a direct call,
before anything is sent. Then they call the tool's own handler, so the result enforcer, write log, approval ask, cancel
signal and reply wait are the ones a direct call uses. An unknown name is an error naming `list_scripts`. One stated exception to "the same check": a run call with no `args`
is checked as `{}`, so a tool whose arguments are all optional runs through the dispatcher even though a direct call
that omits `arguments` entirely is refused by the protocol layer. It only accepts more, never skips a protection.

### Tool changes while the session runs

The table is synced by the same `syncOrEnd` path as a normal session's tools. A registry or saved-tool change updates
the table and sends nothing for it: the client sees the change at its next `list_scripts`. A change to the directly
listed tools (a `requiresUserInteraction` tool appearing or vanishing) still sends `tools/list_changed`.

### The guides

The shipped guide and add-on guides name tools as `mcp__wiretap__<tool>`, which a dispatcher session does not list. In a
dispatcher session `read_skill` puts one fixed line before every file it returns: a tool named
`mcp__wiretap__<tool>` is run with `run_script` or `run_change_script` and `name: "<tool>"` (or called directly when
listed). The guide files themselves are unchanged. The run tools and `describe_script` also accept the full
`mcp__wiretap__<tool>` form of a name, so a name copied from a guide works.

### Instructions

A dispatcher session receives its own instructions text, within `INSTRUCTIONS_MAX_CHARS`: start with `list_scripts`,
read a tool's arguments with `describe_script`, run it with `run_script` or `run_change_script`, page large results
with `read_handle`. The normal text is unchanged.

### Documentation

- `docs/PLAN.md`: D19 becomes DECIDED in place, and the §2.3 bullet that calls it deferred is edited to state the mode.
- `README.md`: "MCP sessions and registered tools" gets a "Dispatcher mode" bullet next to "Endpoint choice";
  "Agents outside Wiretap" points to it.
- `docs/TODO.md`: the dispatcher entry is deleted. The skills `wiretap-mcp-sessions` and `wiretap-mcp-bridge` are
  updated to the built state; `docs/PROGRESS.md` records the work.

### Tests

- Unit: the built-in hints table above, the guide line of `read_skill` in dispatcher sessions only, the dispatch table
  (which tools go behind it, by property), the `mcp__wiretap__` name form, the family check of the two run tools, argument
  refusals matching a direct call's, unknown names, and `describe_script`'s schema matching the normal listing's.
- Integration over real HTTP with the SDK client (`tests/integration/mcpSessions.test.js` style, fake v7 endpoint): a
  `?tools=dispatcher` session lists exactly the expected tools; a registry tool runs through `run_script` and a changing
  one through `run_change_script` with the same result as a direct call; a registry push changes `list_scripts` without
  `tools/list_changed`; a bad `tools` value gets `400`; a normal session's tool list is unchanged.
- Context budget: the new tools' listed definitions and result fixtures in `tests/unit/contextBudgetHarness.js`; the
  dispatcher instructions checked like the normal ones.
- One end-to-end run against the live sidecar and a GM client, shown to the owner before the tests are written (project
  testing rule). No new Playwright spec: the path is sidecar-only and the integration tests cover it.

## Left to the builder

- The error code names for an unknown tool and for the wrong run tool (new codes, or `ARGS_INVALID` with a clear
  message), following the existing code conventions.
- How the table is held inside `McpSession` and how `syncRegistryTools` splits direct from dispatched tools.
- Descriptions of the four dispatcher tools, within the listed-size guideline.
