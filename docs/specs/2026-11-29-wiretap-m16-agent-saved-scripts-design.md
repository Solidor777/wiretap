# M16 Agent-saved scripts: design

Status: approved by the owner 2026-11-29; built in M16 (see docs/PROGRESS.md).

Source requirement: `docs/PLAN.md` M16 and section 2.5 (D21 option (b)).

## Intent

An agent that writes the same Foundry code more than once can save it as a Wiretap tool of its own and call that tool
later by name. The saved tool costs one short call instead of re-sending its code, which serves Wiretap's top priority,
the agent's context budget (PLAN section 2). Saved code runs with GM authority, so the human stays in the loop through
Claude Code's own permission prompts plus a small set of Wiretap safeguards.

## Owner decisions (2026-11-29)

- D21 option (b): Claude Code permission rules and modes, plus the Wiretap safeguards of PLAN section 2.5.
- The store is the sidecar file `.wiretap/agent-scripts.json`.
- `save_script` and every saved tool are behind the world gate `allowAgentScripts` (default OFF). `disable_script`
  works whatever the gate says, because turning code off is the safe direction; the gate's description in
  `shared/gates.js` and the README becomes "Saving and running agent-saved scripts (arbitrary code)."
- Approach A: the sidecar alone holds the scripts; each call of a saved tool sends that version's code and hash to the
  GM client that runs it.

## Goals

- `save_script` saves a new script, or a new version of one, and the tool `agent__<name>` appears in every MCP session
  through `tools/list_changed`.
- `disable_script` turns a script off; its tool disappears from every session.
- A call of `agent__<name>` runs the code in a GM client, under the same runtime as shipped and plugin scripts (argument
  validation, `ctx`, the 8-second timeout, the result wire limit, the sidecar result enforcer).
- Every security invariant S1 to S7 of PLAN section 2.5 holds and has a test.

## Non-goals

- No deletion of an entry or of the file, by any tool or code path (S6). No "delete script" tool.
- No re-enable tool: saving the same code again makes a new, enabled version.
- No editing tool: any change is a new version through `save_script` (S3).
- No `handleArgs` for saved scripts (builder's call below).
- No copy of saved scripts inside the clients (approach B was rejected).

## Anti-goals

- The saved code is never echoed back in any result, error or log line.
- A gate value never travels in a call's parameters (S1).
- No path where a saved script runs while `allowAgentScripts` is OFF in the client that runs it.

## Approaches considered

- **A. Send the code with each call (chosen).** One copy, on the sidecar. Disabling takes effect at once. Costs up to
  8 KB of loopback traffic per call, never agent context.
- **B. Push every saved script to each GM client on connect** and register it there like a plugin tool. Cheaper calls,
  but every client holds a copy to keep in sync; a stale client could run a disabled version. Rejected for that reason.
- Option (a) of D21 (no gate, no prompt) was rejected by D21.

## The pieces

### Store: `server/agentScripts.ts`

- File `<module root>/.wiretap/agent-scripts.json`, created through `ensureWiretapDir` and `refuseSymbolicLink` of
  `server/mcpConfigFile.ts`, written whole with mode 0o600 on every change (overwrite-only, the same pattern and the
  same lstat-then-write residual risk as the MCP config file).
- Content: `{ version: 1, entries: [...] }`. Each entry: `{ name, version, sha256, code, description, inputSchema,
  requires, mutates, gate?, budgetBytes?, savedAt, enabled }`. `name` is the full tool name `agent__<name>`;
  `version` is an integer counting from 1 per name; `sha256` is the hex SHA-256 of the UTF-8 code.
- Saving a name that exists appends a new entry with the next version and sets `enabled: false` on every older entry
  of that name. At most one entry per name is enabled.
- Disabling sets `enabled: false` on the enabled entry of that name.
- Caps: 8 KB of UTF-8 code per script (PLAN M16); 1 MB for the whole file (builder's call below). A save that would
  pass either is refused and the file is unchanged. Disabled entries count toward the total, because entries are
  never removed; when the file is full, the README tells the GM to move the file to the recycle bin by hand.
- `name` given to `save_script` is the short name; the 50-character limit applies to the full `agent__<name>`.
  `gate` may name any gate of `shared/gates.js`, as for other scripts. Saving identical code again is a new version.
- Read at sidecar start. A missing file is an empty store. An entry that parses and matches its hash but fails the
  current definition validator is not listed and is logged once; the rest of the store stays usable. A file that is not valid store content (unparseable, wrong
  shape, an entry whose `sha256` does not match its code) makes the store unusable: the sidecar logs one line, lists
  no saved tools, and refuses saves, so it never overwrites a file it could not read.
- No API of the module removes a file or an entry (a source-scan unit test asserts it, as PLAN M16 states).

### Tools on the sidecar: `save_script` and `disable_script`

Both are sidecar built-ins like the backup tools (`server/backupTools.ts`), registered in every session.

- `save_script` arguments: `name` (the short name; the tool becomes `agent__<name>`), `description`,
  `inputSchema`, `code`, `requires` (`api` or `dom`), `mutates`, optional `gate`, optional `budgetBytes`. The
  definition is checked by `validateScriptDefinition(entry, 'agent')` of `shared/scripts.js`, which then accepts the
  agent source (its "not supported" refusal goes, and the `docs/TODO.md` item closes), and its schema by the sidecar
  converter with the strict rules of shipped scripts. Listed with `_meta["anthropic/requiresUserInteraction"]: true`
  (S2), so Claude Code shows the human the code on every save in every mode.
- `disable_script` arguments: `name`. Not prompted and not gated (turning code off is the safe direction). It still
  needs a connected GM endpoint (`NO_ENDPOINT` otherwise), so only a world with a GM present can change the store.
- Gate (`save_script` only): it picks a connected GM endpoint and judges `allowAgentScripts` on that endpoint's reported gate state,
  the pattern of `allowBackupAnyFolder` (`server/backupTools.ts`). No endpoint: `NO_ENDPOINT`. Gate closed:
  `GATE_DENIED` with an error of at most 256 bytes.
- Ack at most 256 bytes: `{ ok: true, name, version }` for a save, `{ ok: true, name, disabled: <version> }` for a
  disable. No code, no hash. Errors name what to change and never quote the code.
- After a change the sidecar sends `tools/list_changed` to every session through the existing debouncer.

### Listing the saved tools

- Every enabled entry is listed as `agent__<name>` in every session whose routed endpoint can run its `requires`, the
  same routing rule as shipped and plugin scripts (`dom` routes to a `dom: true` agent endpoint only). A session with
  no such endpoint connected lists none, as it lists no client scripts then.
- Mechanism (builder's call): the store's enabled entries are merged into the `wanted` list that `syncRegistryTools`
  of `server/mcp.ts` receives, each with a signature built from `name`, `version` and `sha256`, so a new version or a
  disable re-registers or removes the tool through the existing sync and `list_changed` debouncer. Their handler is a
  new agent-script handler, not `makeRegistryToolHandler`. A saved name that equals a listed fixed or registry name is
  skipped by the existing first-name-wins rule (it cannot happen while the `agent__` prefix is reserved to this source).
- They are listed whatever the gate state (builder's call): the call is refused while the gate is closed, and the
  listed definitions are small (`DEFINITION_MAX_BYTES` each).
- Annotations as for other scripts: `readOnlyHint: !mutates`.

### Calling a saved tool

1. The sidecar validates the arguments against the converted schema (S4, first check).
2. It re-reads the entry from the in-memory store, checks `enabled` and the hash of the code (S3, sidecar side), and
   sends a new bridge op (a new `OP_*` constant in `shared/protocol.js`) through `bridge:invoke` to the routed GM
   endpoint, carrying `{ name, version, sha256, code, definition, args }`.
3. The GM client checks `allowAgentScripts` in its own `game.settings` (S1) and the entry's own `gate` if any,
   recomputes SHA-256 of the received code and compares it with `sha256` (S3, client side), validates the arguments
   with `shared/schemaValidate.js` (S4, second check), then runs the code as the body of a
   `foundry.utils.AsyncFunction` with `ctx` and `args` (the mechanism of script macros), inside the `callTool`
   runtime of `src/bridge/scripts/callTool.js` (timeout, busy refusal, result wire limit). Builder's call: the op
   builds a one-call registry entry from the received definition and code and hands it to the same `callTool`
   machinery, so `timeoutMs` and every runtime rule apply exactly as for a shipped script with that definition.
   `requireGate` judges the entry's `gate` like any script's.
4. The result returns through the sidecar result enforcer with the entry's `budgetBytes` or the default script budget
   (PLAN section 2.6, as for plugin scripts).

A disabled or replaced version is never sent: the sidecar reads the store at call time. A call already sent finishes
(builder's call); a save or disable does not wait for it.

### Security invariants (PLAN section 2.5) and where each holds

- S1: client gate check before any code runs; parameters never carry a gate value.
- S2: `save_script` listed with the user-interaction meta; integration test asserts it.
- S3: hash checked at load, at call (sidecar) and before run (client); `enabled` checked at call.
- S4: schema validation on the sidecar and in the client before the handler runs.
- S5: unchanged; shipped and plugin scripts keep `requireGate`.
- S6: no remove API; source-scan test.
- S7: known limit stated in the gate hint and the README (a saved script runs with GM authority and can change gates
  or save more scripts).

Inferred limit to state in the README: the hash lives in the same file as the code, so it catches a change that did not
come through `save_script` by accident (a hand edit, a torn write), not a local process that rewrites both.

### README

A section on agent-saved scripts: what the gate allows, the permission model, the residual risks of PLAN section 2.5,
the store-full procedure, and example Claude Code rules such as an `ask` rule for `mcp__wiretap__agent__*` and for
`mcp__wiretap__save_script`.

## Tests (from PLAN M16)

- Unit: store writer under `test/tmp/` (save, new version disables the old, disable, caps refuse and leave the file
  unchanged, a bad file makes the store unusable and is never overwritten); hash mismatch refused (sidecar and client);
  disabled refused; gate closed refused in the client; no file-deletion API in the module (source scan);
  `requiresUserInteraction` present on `save_script`; acks within 256 bytes and never holding the code.
- Integration: a saved script appears through `list_changed` and runs; gate OFF refused with an error of at most
  256 bytes; disable removes the tool.
- E2E on the live world: save, call, disable, the tool disappears.
- Acceptance: each invariant S1 to S6 has a test; S7 is a stated limit.

## Documentation and skills

- `docs/PROGRESS.md` milestone entry; `docs/TODO.md` agent-route item removed; README section.
- A new codebase skill `wiretap:wiretap-agent-scripts` for the new subsystem (store, the two tools, the call route,
  the client runner), and updates to `wiretap-codebase-core`, `wiretap-mcp-sessions`, `wiretap-mcp-bridge` and
  `wiretap-scripts` where their files change; the project `CLAUDE.md` skill table gains the new row.
- The user-facing skill `skills/wiretap/SKILL.md` gets a short paragraph on when to save a script.

## Builder's calls (made by the designer; the owner may override)

- Total file cap 1 MB (1,000,000 bytes, as PLAN counts a KB as 1,000 bytes): about 120 full-size versions before the
  file is full, small next to the 64 MB handle store.
- `disable_script` is not prompted.
- The saved tools merge into the existing registry sync of `server/mcp.ts`; the client run reuses `callTool`.
- An entry that fails the current validator is skipped, not fatal to the store; a call in flight finishes after a
  disable.
- Saved tools are listed whatever the gate state.
- No `handleArgs` for saved scripts: keeps the first version small; a later version can add it.
- The gate for saving is judged on the sidecar from the endpoint's reported state; the gate for running is judged in
  the executing client.

## Left to the plan writer

File split inside `server/` and `src/bridge/`, the op constant's name, error code names, the order of tasks, and which
existing test helpers to reuse.
