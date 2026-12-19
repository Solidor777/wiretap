# Wiretap dispatcher mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an MCP client ask for dispatcher mode with `?tools=dispatcher` on the initialize URL, so it lists a small
fixed set of tools and reaches every other Wiretap tool through `list_scripts`, `describe_script`, `run_script` and
`run_change_script`, and give the sidecar built-ins read-only and destructive hints in every session.

**Architecture:** A dispatcher session builds the same tools a normal session builds, but keeps every tool that is not
`read_handle`, `read_skill` or a `requiresUserInteraction` tool in a per-session table (`McpSession.dispatched`) instead
of registering it with the SDK. The four dispatcher tools (new file `server/dispatcher.ts`) look a tool up in that table
at call time, validate the arguments with the tool's own zod object and the SDK's own parse and message functions, and
call the very handler a normal session would register (result enforcer, write log, approval ask, cancel signal and
reply wait included). The table is kept in step by the existing `syncOrEnd` path; only a change to the directly listed
tools sends `tools/list_changed`.

**Tech Stack:** TypeScript sidecar run by tsx, `@modelcontextprotocol/sdk` 1.29.0 (`McpServer`, `server/zod-compat.js`,
`server/zod-json-schema-compat.js`), zod 4.4.3, vitest 4, Socket.IO fake v7 GM clients in tests.

**Spec:** `docs/specs/2026-12-19-wiretap-dispatcher-mode-design.md` (approved by the owner). The owner's own words for
this run: `C:/Users/emper/.claude/work/dispatcher-mode/user-words.md` (reviewers receive both).

**Test order (project testing rule).** New behaviour is run once end to end and shown to the owner before its tests are
written. So Tasks 1 and 2 build the change without new tests (existing tests must stay green), Task 2 ends with one live
run against the real sidecar and a GM client whose output the controller shows the owner, and Tasks 3 to 5 then write
the tests. Each new test must fail without the change: Tasks 3 to 5 prove it by running the new tests against the
product files of the commit before Task 1 (`BASE`, found with
`git log --format=%H -1 --grep="^feat: list read-only and destructive hints"` followed by `~1`).

## Global Constraints

Every task's requirements include these.

- Repository `C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap`, branch `dispatcher-mode` (already checked
  out; do not switch branches). Use absolute paths in commands.
- Load the named `wiretap:*` skills before reading the files a task touches (project rule: they describe the current
  code and nothing loads them by path).
- 120-column wrap. Multi-line `{}` for every conditional scope. Objects with more than one property and arrays with more
  than one entry are multi-line.
- Every variable is typed (TypeScript type, or JSDoc `@type` in JavaScript) with a one-line comment; locals inside test
  bodies are exempt, test helpers are not. Every function has a JSDoc block with purpose, typed params and typed return.
- Comments state what the code does or why, in the present tense; no history, no task, plan or spec references.
- No backwards compatibility: nothing is published, so rename or reshape freely; no shims or aliases.
- No permanent file deletion anywhere, in product code, tests or commands: a file is removed only through the recycle
  bin (`trash` with forward-slash paths, then check the path is gone).
- In a subagent, Bash commands with `grep`, `egrep`, `fgrep`, `sed` or a heredoc are blocked: use the Grep tool, Read
  with offset and limit, PowerShell `Select-String`, and Write then run a file.
- Tests: `npx vitest run <files>` for the touched files plus the tests that read changed code (each task names them);
  the full suite is not needed. Lint: `npx eslint server shared src tests` (never `eslint .`: `test/tmp` is huge).
  Typecheck: `npm run typecheck`.
- No test asserts on a wall-clock duration; every wait inside a test is at most 1000 ms
  (`expect.poll(..., { timeout: 1000 })`). Every test that starts `startMcpServer` passes
  `agentScripts: { root: scratchRoot(...) }` (the harnesses already do). Test data is synthetic (`MOCK_` names,
  `example.com`).
- Commit each task once its tests pass, messages `feat: ...`, `test: ...`, `docs: ...`, each ending with the two lines:
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and
  `Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum`. Do not push.
- Spec values: the MCP body cap 1,048,576 bytes and `INSTRUCTIONS_MAX_CHARS` (600) are unchanged; result budgets (D20)
  apply to every dispatched call exactly as to a direct call; no stdio transport, no world setting or sidecar switch for
  the mode, no per-script picking, no change to how scripts are registered, sanitized or routed.
- The live Foundry server on port 30000 and the sidecar ports 31416-31419 are a one-at-a-time resource: free only when
  `Get-NetTCPConnection -LocalPort 30000,31416,31417,31418,31419 -State Listen` returns nothing and no other e2e run
  (this project's or titan's) is active.

## Review Focus

The five inputs the spec implies but its own test list does not pin, most likely to bite first. Each has a test in the
task named.

- A client asks `run_change_script` for `save_script` or another `requiresUserInteraction` tool: it is refused and
  nothing is sent, so the per-call prompt cannot be bypassed (Task 4, "refuses a tool that prompts the human through the
  run tools").
- A client sends `args` with a wrong type or, for a strict tool, an undeclared key: the refusal text equals the direct
  call's and nothing is sent (Task 4, "refuses bad arguments with the same text as a direct call").
- A change run through `run_change_script` that needs approval: the question reaches the dispatcher session that made
  the call (Task 4, the test added to `tests/integration/approvalAsk.test.js`).
- A dispatched result over its budget: it comes back as a handle that `read_handle` reads in the same session (Task 4,
  "puts a large dispatched result behind a handle").
- The GM removes a tool between `list_scripts` and `run_script`: the call is refused `SCRIPT_NOT_FOUND` naming
  `list_scripts`, not run on a stale entry (Task 4, "refuses a tool the GM removed after list_scripts").

## File Structure

- Create `server/dispatcher.ts`: the dispatcher's constants, the `DispatchedTool` table type, the split rule, the
  name resolver and the four dispatcher tool registrations. Owned by `wiretap:wiretap-mcp-sessions`.
- Modify `server/mcp.ts`: `ToolRegistration` hints, `toolAnnotations`, the `?tools=` parse, the session table, the split
  in `buildServer` and `syncRegistryTools`, the dispatcher instructions.
- Modify `server/skillTool.ts`: `mutates: false`, the dispatcher guide line.
- Modify `server/backupTools.ts`, `server/agentScriptTools.ts`: the hints of their registrations.
- Create `tests/unit/dispatcher.test.js`, `tests/integration/dispatcherMode.test.js`; modify `tests/unit/mcp.test.js`,
  `tests/unit/skillTool.test.js`, `tests/integration/approvalAsk.test.js`, `tests/integration/writeLog.test.js`,
  `tests/unit/contextBudgetHarness.js`, `tests/unit/contextBudget.test.js` and the test-local tool registrations listed
  in Task 1.
- Docs: `docs/PLAN.md`, `README.md`, `docs/TODO.md`, `docs/PROGRESS.md`; skills under
  `C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/` (outside the repository).
- Scratch (gitignored, recycled in Task 7): `debug/dispatcher-live.mjs` and its dump under `debug/dumps/`.

---

### Task 1: Read-only and destructive hints on the sidecar built-ins

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-mcp-sessions`,
`wiretap:wiretap-mcp-bridge`, `wiretap:wiretap-addon-skills`, `wiretap:wiretap-backups`,
`wiretap:wiretap-agent-scripts`, `wiretap:wiretap-build-test`.

The owner asked for dispatcher mode (spec `docs/specs/2026-12-19-wiretap-dispatcher-mode-design.md`). This task delivers
its "Reading or changing: the sidecar built-ins" part: the built-ins carry `mutates` (and `destructive: false` where it
holds) and every session lists them as MCP annotations, as it already does for registry tools. The dispatcher (a later
task) needs `mutates` to send each built-in to the right run tool. No new tests in this task: the project rule runs new
behaviour end to end before its tests are written, and that run comes after the next task.

**Files:**
- Modify: `server/mcp.ts` (`ToolRegistration` near line 81, `buildServer` near line 616, the annotations in
  `syncRegistryTools` near line 1116)
- Modify: `server/skillTool.ts`, `server/backupTools.ts` (the four registrations, lines 1018-1060),
  `server/agentScriptTools.ts` (`fixed`)
- Modify (test-local tool registrations passed as `tools` to `startMcpServer`): `tests/unit/contextBudget.test.js:48`,
  `tests/unit/contextBudgetHarness.js:130` (`makeHelperTool`), `tests/integration/elicitationProof.test.js:29`,
  `tests/integration/resultHandles.test.js:122,137,143`, `tests/integration/mcpHardening.test.js:243,356,390,520,669`,
  `tests/integration/mcpSessions.test.js:970,1005,1042` (line numbers are the `handler:` lines of each object)

**Interfaces:**
- Produces, in `server/mcp.ts`:
  - `ToolRegistration.mutates: boolean` (required) - whether a call changes the world or a file Wiretap keeps for the GM
    (backups, saved scripts); listed as the inverse of `readOnlyHint`.
  - `ToolRegistration.destructive?: false` - set on a changing tool that never deletes or overwrites existing content;
    listed as `destructiveHint: false`.
  - `toolAnnotations`: `readOnlyHint` is `!tool.mutates`; `destructiveHint: false` is present exactly when
    `tool.destructive === false`. Serves both `ToolRegistration` and `RegistryTool`.

    ```ts
    export function toolAnnotations(tool: { mutates: boolean; destructive?: boolean }): { readOnlyHint: boolean; destructiveHint?: false }
    ```

- [ ] **Step 1: Add the two fields to `ToolRegistration` and export `toolAnnotations` in `server/mcp.ts`**

JSDoc for each field as in Interfaces. `buildServer` registers every tool with `annotations: toolAnnotations(tool)`
beside its description, schema and `_meta`. `syncRegistryTools` replaces its inline `annotations` object with
`toolAnnotations(tool)` (same output for every registry and saved tool; keep the comment that explains the destructive
default). The `read_handle` registration in `buildServer` gets `mutates: false`.

- [ ] **Step 2: Fill in every built-in, with exactly these values**

| Tool | File | `mutates` | `destructive` |
|---|---|---|---|
| `read_handle` | `server/mcp.ts` | `false` | absent |
| `read_skill` | `server/skillTool.ts` | `false` | absent |
| `list_backups` | `server/backupTools.ts` | `false` | absent |
| `backup_documents` | `server/backupTools.ts` | `true` | `false` (adds a file, overwrites nothing) |
| `restore_backup`, `delete_backup` | `server/backupTools.ts` | `true` | absent (protocol default: destructive) |
| `save_script`, `disable_script` | `server/agentScriptTools.ts` | `true` | absent |

`LOGGED_SIDECAR_TOOLS` stays as it is.

- [ ] **Step 3: Add `mutates: false` to every test-local tool registration listed under Files**

They are read-like helpers; none asserts its annotations. This keeps every `ToolRegistration` in the repository
complete.

- [ ] **Step 4: Verify nothing else changed behaviour**

Run: `npm run typecheck` then `npx eslint server shared src tests`
Expected: both exit 0.

Run:

```bash
npx vitest run tests/unit/mcp.test.js tests/unit/skillTool.test.js tests/unit/backupTools.test.js tests/unit/agentScriptTools.test.js tests/unit/contextBudget.test.js tests/integration/userInteractionMeta.test.js tests/integration/scriptRegistry.test.js tests/integration/mcpSessions.test.js tests/integration/mcpHardening.test.js tests/integration/resultHandles.test.js tests/integration/elicitationProof.test.js
```

Expected: every test passes. If an existing test pins the old "no annotations" listing of a built-in, stop and report
it by name (do not change it here); none was found by a search for `annotations` in `tests/`.

- [ ] **Step 5: Commit**

```bash
git add server/mcp.ts server/skillTool.ts server/backupTools.ts server/agentScriptTools.ts tests/unit/contextBudget.test.js tests/unit/contextBudgetHarness.js tests/integration/elicitationProof.test.js tests/integration/resultHandles.test.js tests/integration/mcpHardening.test.js tests/integration/mcpSessions.test.js
git commit -m "feat: list read-only and destructive hints on the sidecar built-ins" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 2: The dispatcher session, its four tools and the guide line, then one live run

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-mcp-sessions`,
`wiretap:wiretap-mcp-bridge`, `wiretap:wiretap-addon-skills`, `wiretap:wiretap-agent-scripts`,
`wiretap:wiretap-build-test`.

The owner asked for dispatcher mode (spec `docs/specs/2026-12-19-wiretap-dispatcher-mode-design.md`, sections "Turning
it on" through "Instructions"). This task builds it in the sidecar and runs it once against the live sidecar and a GM
client; the controller shows that output to the owner before any test is written (project testing rule), so this task
writes no new tests. The previous task gave every `ToolRegistration` a required `mutates` and an optional
`destructive: false`, and exported `toolAnnotations(tool)` from `server/mcp.ts`.

Why the design is this way, so you can judge cases this text does not list: one source of truth. A dispatched call must
behave exactly like the same direct call (same zod check, same handler, so the same routing, gates, write permissions,
approval, write log, result budget, handles, cancel and reply wait), and the dispatcher must never become a way around
the per-call user prompt of a `requiresUserInteraction` tool, which is why such tools stay listed directly.

**Files:**
- Create: `server/dispatcher.ts`
- Modify: `server/mcp.ts` (`ToolRegistration`, `McpSession`, `buildServer`, `startMcpServer` with `syncRegistryTools`,
  `createSession`, `openSession`, `route`), `server/skillTool.ts`
- Scratch (gitignored, not committed): `debug/dispatcher-live.mjs`, `debug/dumps/dispatcher-live-<UTC time>.json`

**Interfaces:**
- Consumes: `ToolRegistration` (with `mutates`, `destructive?`), `toolAnnotations` from `server/mcp.ts`; `RegistryTool`,
  `argumentSchema` from `server/toolRegistry.ts`; `ToolHandler`, `ToolExtra`, `withResultBudget` from
  `server/resultBudget.ts`; `cleanForLog` from `server/logText.ts`; from the SDK `normalizeObjectSchema`,
  `safeParseAsync`, `getParseErrorMessage`, type `AnyObjectSchema` (`@modelcontextprotocol/sdk/server/zod-compat.js`),
  `toJsonSchemaCompat` (`@modelcontextprotocol/sdk/server/zod-json-schema-compat.js`, already imported this way by
  `server/toolRegistry.ts`), `McpError`, `ErrorCode` (`@modelcontextprotocol/sdk/types.js`).
- Produces, in `server/dispatcher.ts` (all exported):
  - `DISPATCHER_QUERY_PARAM: string = 'tools'`, `DISPATCHER_MODE: string = 'dispatcher'`
  - `LIST_SCRIPTS_TOOL = 'list_scripts'`, `DESCRIBE_SCRIPT_TOOL = 'describe_script'`, `RUN_SCRIPT_TOOL = 'run_script'`,
    `RUN_CHANGE_SCRIPT_TOOL = 'run_change_script'` (each typed `string`); `DISPATCHER_TOOL_NAMES: readonly string[]`
    (the four, in that order) lives in `shared/scripts.js` (Step 6) and is re-exported here
  - `TOOL_NAME_PREFIX: string = 'mcp__wiretap__'`, `SCRIPT_NOT_FOUND: string = 'SCRIPT_NOT_FOUND'`,
    `WRONG_RUN_TOOL: string = 'WRONG_RUN_TOOL'`
  - `DISPATCHER_INSTRUCTIONS: string` (exact text in Step 1)
  - `DispatchedTool` (exported interface, fields below)

    ```ts
    interface DispatchedTool { name: string; description: string; mutates: boolean; destructive: boolean; version?: string; schema: AnyObjectSchema; handler: ToolHandler<Record<string, unknown>>; signature?: string }
    ```

    `destructive` is `mutates && declared destructive !== false` (so false for every read-only tool); `schema` is the
    object the SDK would parse for a direct call; `handler` is the handler a direct registration would get (enforcer and
    write log already applied); `signature` is the registry or saved tool's change signature, absent for a fixed tool.
  - `type DispatchTable = Map<string, DispatchedTool>`
  - `isListedInDispatcher(tool: { name: string; requiresUserInteraction?: boolean }): boolean`
  - `dispatchedFromRegistration`

    ```ts
    dispatchedFromRegistration(registration: ToolRegistration, handler: ToolHandler<Record<string, unknown>>): DispatchedTool
    ```
  - `dispatchedFromRegistry(tool: RegistryTool, handler: ToolHandler<Record<string, unknown>>): DispatchedTool`
  - `resolveDispatchName(name: string): string`
  - `createDispatcherTools(table: DispatchTable): ToolRegistration[]`
- Produces, in `server/mcp.ts`: `ToolRegistration.selfEnforced?: true`;
  `McpSession.dispatched: DispatchTable | undefined`.
- Produces, in `server/skillTool.ts`: `export const DISPATCH_GUIDE_LINE: string`; `createSkillTool(bridge)` now returns
  `(endpoint?: EndpointKind, dispatcher?: boolean) => ToolRegistration`.

- [ ] **Step 1: Create `server/dispatcher.ts` with the constants and exact texts**

Start the file with a block comment saying what dispatcher mode is and why the `requiresUserInteraction` tools stay
listed. Exact copy follows, one string per line of each block (wrap each with `+` at 120 columns in the code).

`DISPATCHER_INSTRUCTIONS` (528 characters, under `INSTRUCTIONS_MAX_CHARS` 600; it holds no word "skill" and names only
tools a dispatcher session lists):

```text
Wiretap connects this session to the live Foundry VTT world through a GM browser. Most tools sit behind a dispatcher: list them with mcp__wiretap__list_scripts, read the arguments of one with mcp__wiretap__describe_script, then run it with mcp__wiretap__run_script (reads) or mcp__wiretap__run_change_script (changes). A result over the size cap comes back as a handle: page it with mcp__wiretap__read_handle (offset and length, or paths into the stored JSON). Tools can appear or vanish while the session runs; list them again.
```

Descriptions, in the order `list_scripts`, `describe_script`, `run_script`, `run_change_script`:

```text
List the tools behind the dispatcher as [name, description, mutates] rows, sorted by name.
Show a dispatched tool's description, argument JSON Schema, mutates, destructive and version.
Run a dispatched tool that does not change the world, with its args. A tool that changes it needs run_change_script.
Run a dispatched tool that changes the world or a Wiretap file, with its args. A read-only tool needs run_script.
```

Error texts: an unknown name (all three tools that take a name), `run_script` given a changing tool, `run_change_script`
given a read-only tool. `<shown>` is `cleanForLog(name, 64)`; `<tool>` is the table name (trusted, at most 50
characters).

```text
SCRIPT_NOT_FOUND: no tool named "<shown>" runs through the dispatcher; call list_scripts to list them.
WRONG_RUN_TOOL: <tool> changes the world; run it with run_change_script.
WRONG_RUN_TOOL: <tool> does not change the world; run it with run_script.
```

Bad `args`: the text is the `message` of the SDK error the direct call would produce, which is byte for byte what the
SDK returns for the same direct call (`MCP error -32602: Input validation error: ...`):

```ts
new McpError(ErrorCode.InvalidParams, `Input validation error: Invalid arguments for tool ${tool}: ${getParseErrorMessage(error)}`).message
```

Every error is a one-item text result with `isError: true`.

- [ ] **Step 2: Implement the split rule, the table builders and the name resolver in `server/dispatcher.ts`**

- `isListedInDispatcher`: true for `read_handle`, `read_skill` and any tool with `requiresUserInteraction === true`;
  false otherwise. The rule is by property apart from those two names, so a new tool falls on the right side unchanged.
- `dispatchedFromRegistration`: `schema` is `normalizeObjectSchema(registration.inputSchema)` (the SDK's own wrapping of
  a raw shape), no `version`, no `signature`.
- `dispatchedFromRegistry`: `schema` is `argumentSchema(tool)` (strict when the tool is strict), `version` is
  `tool.version`, `signature` is `tool.signature`, `destructive` is `tool.mutates && tool.destructive`.
- `resolveDispatchName`: a name that starts with `TOOL_NAME_PREFIX` loses it; any other name is returned as it is.

- [ ] **Step 3: Implement `createDispatcherTools(table)` in `server/dispatcher.ts`**

Returns four `ToolRegistration`s in this order, each reading `table` at call time:

| Tool | `inputSchema` (zod shape) | `mutates` | `selfEnforced` | Result |
|---|---|---|---|---|
| `list_scripts` | `{}` | `false` | absent | `{"scripts":[[name, description, mutates], ...]}` sorted by name in code-unit order (default string comparison, as `read_skill` sorts) |
| `describe_script` | `name: z.string().min(1).max(64).describe('Tool name from list_scripts.')` | `false` | absent | `{ name, description, inputSchema, mutates, destructive, version? }` in that key order, `inputSchema` = `toJsonSchemaCompat(entry.schema, { strictUnions: true, pipeStrategy: 'input' })` (the SDK's own listing conversion), `version` only when the entry has one |
| `run_script` | `name` as above, `args: z.record(z.string(), z.unknown()).optional().describe("The tool's arguments; see describe_script.")` | `false` | `true` | the target handler's result, unchanged |
| `run_change_script` | same as `run_script` | `true` | `true` | the target handler's result, unchanged |

A run tool, in order: look up `table.get(resolveDispatchName(name))` (missing: `SCRIPT_NOT_FOUND`; `describe_script`
looks up the name as given, with no prefix stripping, as the spec states the full form for the run tools only); check
the family (`WRONG_RUN_TOOL`); `await safeParseAsync(entry.schema, args ?? {})` (failure: the validation text, handler
not called); then return `entry.handler(parsed.data, extra)` with the run tool's own `extra`, so the abort signal and
the request id of the approval ask are this call's. `args` absent means `{}`.

- [ ] **Step 4: Add `selfEnforced` and the session table to `server/mcp.ts`**

- `ToolRegistration.selfEnforced?: true` - JSDoc: the handler's results already passed a result enforcer (a run tool
  calls another tool's enforced handler, so a second enforcer would put a result inside its own budget behind a handle
  or cut an SDK-identical validation text); the server registers such a handler as it is.
- `McpSession.dispatched: DispatchTable | undefined` - the tools this dispatcher session runs through the dispatcher;
  undefined for a normal session.
- `McpServerOptions.instructions` JSDoc: the text a normal session receives; a dispatcher session receives
  `DISPATCHER_INSTRUCTIONS`.

- [ ] **Step 5: Split the fixed tools in `buildServer`**

New signature:

```ts
buildServer(bridge, store, skillTool, backupTools, agentTools, extraTools, dispatched: DispatchTable | undefined, instructions, ownerKey, ownerLive, logDropped, logPaths): SessionMcpServer
```

Each tool's wrapped handler is the one registered today
(`withResultBudget(handler, { store, ownerKey, ownerLive, toolName, budgetBytes, log })`), or the bare handler when
`selfEnforced`. With `dispatched` undefined, registration is as today (plus annotations). With a table, the server
registers in this order: `read_handle`, `read_skill`, the four tools of `createDispatcherTools(dispatched)`, then every
other built-in or extra tool for which `isListedInDispatcher` is true (today `save_script`); every remaining tool goes
into the table as `dispatchedFromRegistration(tool, wrapped)` and is not registered.

- [ ] **Step 6: Split the synced tools in `syncRegistryTools` (inside `startMcpServer`)**

- Reserve the four dispatcher names for every source: export `DISPATCHER_TOOL_NAMES` (`list_scripts`,
  `describe_script`, `run_script`, `run_change_script`) from `shared/scripts.js` (import it into
  `server/dispatcher.ts` instead of defining it there) and make `validateScriptDefinition` refuse a name in it with
  the same reason text it gives a name in `RESERVED_SCRIPT_NAMES`, for the shipped, plugin and agent routes alike.
  `RESERVED_SCRIPT_NAMES` itself keeps meaning "the sidecar built-ins" and is not extended. No session-side skip is
  needed: a registry or saved tool can no longer carry one of the four names. Task 3 adds a unit test in
  `tests/unit/scripts.test.js`: each of the four names is refused on each route.
- Normal session: unchanged.
- Dispatcher session: of the first-name-wins `listed` map, tools with `isListedInDispatcher(tool)` go through today's
  `session.registered` path (remove gone, replace changed by `signature`, register new, with `_meta` and annotations);
  the rest go to `session.dispatched`: remove every entry that has a `signature` and is gone or changed, add each
  missing one as `dispatchedFromRegistry(tool, handler)` with the handler built exactly as for registration
  (`makeRegistryToolHandler(...)` or `withResultBudget(savedHandler(tool, session), enforcer)`). Entries without a
  `signature` (the fixed tools) are never touched. The return value (whether to send `tools/list_changed`) counts only
  the registered tools, so a table change sends nothing.

- [ ] **Step 7: Parse `?tools=` and open dispatcher sessions**

- `route`: after the `endpoint` check and before the body is read, `url.searchParams.get(DISPATCHER_QUERY_PARAM)` that
  is neither null nor `DISPATCHER_MODE` is refused with
  `sendError(req, res, 400, -32000, 'Bad Request: tools must be dispatcher')`. The parameter is read only on an
  initialize (a request with a session id ignores it). It combines with `endpoint`
  (`/mcp?endpoint=human&tools=dispatcher`).
- `openSession(req, res, body, endpoint, dispatcher: boolean)` and
  `createSession(id, endpoint, dispatcher: boolean, onInitialized)`: a dispatcher session gets `dispatched: new Map()`,
  passes it to `buildServer`, builds `skillTool(endpoint, dispatcher)` and receives `DISPATCHER_INSTRUCTIONS`; a normal
  session gets `dispatched: undefined` and the configured instructions. Both initial syncs pass through the new split.
- Update the JSDoc of `startMcpServer`, `buildServer`, `createSession`, `syncRegistryTools` to describe the current
  behaviour.

- [ ] **Step 8: The guide line in `server/skillTool.ts`**

`DISPATCH_GUIDE_LINE` exact text (168 characters):

```text
Wiretap dispatcher session: a tool named mcp__wiretap__<tool> here is run with run_script or run_change_script and name: "<tool>", or called directly when it is listed.
```

With `dispatcher` true, every file the handler returns (a `name` call, with or without `file`) is
`${DISPATCH_GUIDE_LINE}\n\n${text}`; the skill listing and the error results are unchanged. With `dispatcher` false or
absent, nothing changes. The guide files themselves are not edited.

- [ ] **Step 9: Keep the existing tests green**

Run: `npm run typecheck` then `npx eslint server shared src tests`
Expected: both exit 0.

Run:

```bash
npx vitest run tests/unit/mcp.test.js tests/unit/skillTool.test.js tests/unit/contextBudget.test.js tests/integration/mcpSessions.test.js tests/integration/mcpHardening.test.js tests/integration/userInteractionMeta.test.js tests/integration/scriptRegistry.test.js tests/integration/resultHandles.test.js tests/integration/approvalAsk.test.js tests/integration/agentScripts.test.js tests/integration/readTools.test.js tests/integration/writeLog.test.js
```

Expected: every test passes (a normal session is unchanged apart from the hints).

- [ ] **Step 10: Commit**

```bash
git add server/dispatcher.ts server/mcp.ts server/skillTool.ts
git commit -m "feat: add dispatcher mode for MCP sessions" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

- [ ] **Step 11: Check the shared resource is free**

Run (PowerShell):

```powershell
Get-NetTCPConnection -LocalPort 30000,31416,31417,31418,31419 -State Listen -ErrorAction SilentlyContinue
```
Expected: no output, and no e2e run of this project or titan in progress. If anything listens, stop here and report
"live run blocked: shared resource busy" with the listener; the controller decides (fallback: the integration tests of
the later task over real HTTP with a fake v7 GM become the end-to-end proof, and the owner is told so).

- [ ] **Step 12: Start Foundry and the sidecar with the headless agent user**

No build is needed: the change is sidecar-only and the agent browser loads the existing `dist/`.
Start `npm run foundry:start` (await with a short timeout so it moves to the background), wait until
`http://localhost:30000` answers, then start `npm run server:start -- --mcp-only --agent` the same way (the world
`test-titan` has the permanent agent user "Wiretap Agent", named in `.wiretap/agent.json`). Note both process ids.

- [ ] **Step 13: Write and run `debug/dispatcher-live.mjs`**

An ES module run from the repository root (`node debug/dispatcher-live.mjs`), using the SDK `Client` and
`StreamableHTTPClientTransport`. It opens a dispatcher session (`http://127.0.0.1:31417/mcp?tools=dispatcher`) and a
normal session (`http://127.0.0.1:31417/mcp`), polls `list_scripts` (every 500 ms, at most 60 s, while the agent browser
logs in) until its rows include `list_document_types`, then records into one JSON object:
1. both sessions' `listTools()` as `[name, annotations, _meta]` rows and both instructions texts;
2. the `list_scripts` text and its UTF-8 byte size;
3. `describe_script` for `get_document`, and the normal session's listed `inputSchema` of `get_document` beside it;
4. `run_script` `{ name: 'list_document_types' }` and the same via `name: 'mcp__wiretap__list_document_types'`;
5. `run_script` `{ name: 'get_document', args: { uuid: 5 } }` and the direct `get_document { uuid: 5 }` in the normal
   session, with whether the two texts are equal;
6. `run_script { name: 'create_documents' }` (expects `WRONG_RUN_TOOL`) and `run_change_script { name: 'save_script' }`
   (expects `SCRIPT_NOT_FOUND`);
7. `run_change_script { name: 'backup_documents', args: { documentName: 'JournalEntry', dryRun: true } }` (a dry run:
   it measures and writes no file);
8. the first 400 characters of `read_skill { name: 'wiretap' }` in each session.
It writes no document: no create, update or delete call runs for real on the shared world. It saves the object to
`debug/dumps/dispatcher-live-<UTC time>.json` (time from the clock, `new Date().toISOString()` with `:` replaced by `-`)
and prints the path.

- [ ] **Step 14: Stop what you started and check the ports**

Stop both process trees by the ids from Step 12 (`taskkill /PID <pid> /T /F`; stopping the npm task alone leaves its
children running), then repeat the Step 11 command. Expected: no output.

- [ ] **Step 15: Report**

Report the dump path and, in plain words, what each of the eight records shows, and stop. The controller shows the
owner the output before the test tasks start.

---

### Task 3: Unit tests of the dispatcher, the built-in hints and the guide line

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-mcp-sessions`,
`wiretap:wiretap-addon-skills`, `wiretap:wiretap-backups`, `wiretap:wiretap-agent-scripts`,
`wiretap:wiretap-build-test`.

The owner asked for dispatcher mode; its behaviour is built and was shown to the owner. This task writes the unit tests
the spec lists: the built-in hints table, the guide line of `read_skill` in dispatcher sessions only, the split rule,
the `mcp__wiretap__` name form, the family check of the two run tools, argument refusals, unknown names and
`describe_script`'s schema. Read `server/dispatcher.ts` first: it holds the names, texts and signatures these tests pin.

**Files:**
- Create: `tests/unit/dispatcher.test.js`
- Modify: `tests/unit/mcp.test.js`, `tests/unit/skillTool.test.js`

**Interfaces:**
- Consumes: from `server/dispatcher.ts` every export named in its header (`isListedInDispatcher`, `resolveDispatchName`,
  `dispatchedFromRegistration`, `dispatchedFromRegistry`, `createDispatcherTools`, `SCRIPT_NOT_FOUND`,
  `WRONG_RUN_TOOL`); `toolAnnotations` from `server/mcp.ts`; `createSkillTool`, `DISPATCH_GUIDE_LINE` from
  `server/skillTool.ts`; `sanitizeRegistry`, `argumentSchema` from `server/toolRegistry.ts`; `script`, `registryPayload`
  from `tests/unit/scriptFixtures.js`; `toJsonSchemaCompat`, `normalizeObjectSchema` from the SDK paths used in
  `server/dispatcher.ts`.

- [ ] **Step 1: Write `tests/unit/dispatcher.test.js`**

Build tables by hand: `dispatchedFromRegistration` over small zod shapes with a `vi.fn` handler returning
`{ content: [{ type: 'text', text: 'MOCK_RESULT' }] }`, and `dispatchedFromRegistry` over the tool from

```js
sanitizeRegistry(registryPayload([script('mock_strict', { inputSchema: { type: 'object', properties: { text: { type: 'string' } }, additionalProperties: false } })]), () => undefined).tools[0]
```

Call each tool's `handler(args, extra)`
with a fixed `extra = { signal: new AbortController().signal, requestId: 1 }`.

```js
it('lists read_handle, read_skill and every tool that prompts the human directly, and nothing else', () => {
   expect(isListedInDispatcher({ name: 'read_handle' })).toBe(true);
   expect(isListedInDispatcher({ name: 'read_skill' })).toBe(true);
   expect(isListedInDispatcher({ name: 'mock_x', requiresUserInteraction: true })).toBe(true);
   expect(isListedInDispatcher({ name: 'list_backups' })).toBe(false);
   expect(isListedInDispatcher({ name: 'disable_script', requiresUserInteraction: false })).toBe(false);
});
it('resolves the mcp__wiretap__ form of a name to the tool name', () => {
   expect(resolveDispatchName('mcp__wiretap__get_document')).toBe('get_document');
   expect(resolveDispatchName('get_document')).toBe('get_document');
   expect(resolveDispatchName('mcp__other__get_document')).toBe('mcp__other__get_document');
});
it('lists the dispatched tools as name, description and mutates rows sorted in code-unit order', async () => {
   // table holds mock_b (mutates true), Mod__a, mock_a (mutates false)
   expect(JSON.parse(text(await listScripts.handler({}, extra)))).toEqual({ scripts: [
      ['Mod__a', 'MOCK_A', false],
      ['mock_a', 'MOCK_A', false],
      ['mock_b', 'MOCK_B', true],
   ] });
});
it('describes a fixed tool and a registry tool with the JSON Schema the SDK lists for them', async () => {
   // fixed: inputSchema { text: z.string().max(8) }, mutates true, destructive false
   expect(described.inputSchema).toEqual(toJsonSchemaCompat(normalizeObjectSchema({ text: z.string().max(8) }), {
      strictUnions: true,
      pipeStrategy: 'input',
   }));
   expect(described).toMatchObject({ name: 'mock_fixed', mutates: true, destructive: false });
   expect(described).not.toHaveProperty('version');
   // registry: schema of argumentSchema(tool), version of the definition, destructive false (read-only)
   expect(describedRegistry.inputSchema.additionalProperties).toBe(false);
   expect(describedRegistry.version).toBe(tool.version);
});
it('refuses an unknown name in describe_script, run_script and run_change_script with an error naming list_scripts', ...);
   // each: isError true, text === 'SCRIPT_NOT_FOUND: no tool named "no_such_tool" runs through the dispatcher; call '
   //    + 'list_scripts to list them.'
it('refuses a changing tool in run_script and a read-only tool in run_change_script without calling it', ...);
   // 'WRONG_RUN_TOOL: mock_b changes the world; run it with run_change_script.'
   // 'WRONG_RUN_TOOL: mock_a does not change the world; run it with run_script.'; handlers not called
it('runs a tool named in the mcp__wiretap__ form', ...);
   // run_script { name: 'mcp__wiretap__mock_a' } returns MOCK_RESULT; describe_script of that form describes mock_a
   // (resolveDispatchName is applied by list-free lookups in describe_script, run_script and run_change_script alike)
it('refuses bad arguments with the SDK validation text before calling the handler', ...);
   // text starts 'MCP error -32602: Input validation error: Invalid arguments for tool mock_fixed: ', the rest parses
   // as issues whose first path is ['text']; handler not called
it('refuses an undeclared argument of a strict tool and drops it for a loose one', ...);
   // mock_strict { text: 'a', extra: 1 }: refused, first issue code 'unrecognized_keys'
   // mock_fixed { text: 'a', extra: 1 }: handler called with { text: 'a' }
it('passes the parsed arguments and its own call context to the tool handler', ...);
   // handler called once with ({ text: 'a' }, extra) - the same extra object
it('registers list_scripts and describe_script read-only and enforced, and the run tools self-enforced', ...);
   // [name, mutates, selfEnforced] rows: ['list_scripts', false, undefined], ['describe_script', false, undefined],
   // ['run_script', false, true], ['run_change_script', true, true]
```

- [ ] **Step 2: Add to `tests/unit/mcp.test.js`**

```js
it('lists read-only, changing and non-destructive changing tools with the matching hints', () => {
   expect(toolAnnotations({ mutates: false })).toEqual({ readOnlyHint: true });
   expect(toolAnnotations({ mutates: true })).toEqual({ readOnlyHint: false });
   expect(toolAnnotations({ mutates: true, destructive: false })).toEqual({ readOnlyHint: false, destructiveHint: false });
   expect(toolAnnotations({ mutates: true, destructive: true })).toEqual({ readOnlyHint: false });
});
it('gives the sidecar built-ins the hints of the dispatcher design table', () => {
   // registrations built as tests/unit/backupTools.test.js and tests/unit/agentScriptTools.test.js build them
   expect(hints).toEqual({
      read_skill: [false, undefined],
      backup_documents: [true, false],
      list_backups: [false, undefined],
      restore_backup: [true, undefined],
      delete_backup: [true, undefined],
      save_script: [true, undefined],
      disable_script: [true, undefined],
   });
});
```

(`read_handle` is built inside `buildServer`; its listed hint is pinned by the integration test of the next task.)

- [ ] **Step 3: Add to `tests/unit/skillTool.test.js`**

Use the file's existing fake bridge and skill.

```js
it('puts the dispatcher line before every file it returns in a dispatcher session', async () => {
   // createSkillTool(bridge)(undefined, true): { name } and { name, file } results
   expect(text).toBe(`${DISPATCH_GUIDE_LINE}\n\n${skillMd}`);
   expect(fileText).toBe(`${DISPATCH_GUIDE_LINE}\n\n${referenceMd}`);
});
it('returns the files unchanged in a normal session and lists skills and errors without the line', async () => {
   // createSkillTool(bridge)() and (undefined, false): { name } text === skillMd
   // dispatcher listing {} and SKILL_NOT_FOUND text do not contain DISPATCH_GUIDE_LINE
});
```

- [ ] **Step 4: Run the new tests**

Run: `npx vitest run tests/unit/dispatcher.test.js tests/unit/mcp.test.js tests/unit/skillTool.test.js`
Expected: PASS.

- [ ] **Step 5: Show the new tests fail without the change**

`tests/unit/dispatcher.test.js` tests a module that does not exist at `BASE`, so it fails without the change by import
and is left out of this run. For the other two files, in Git Bash:

```bash
BASE=$(git log --format=%H -1 --grep="^feat: list read-only and destructive hints")~1
git restore --source="$BASE" --worktree -- server/mcp.ts server/skillTool.ts server/backupTools.ts server/agentScriptTools.ts
npx vitest run tests/unit/mcp.test.js tests/unit/skillTool.test.js
git restore --source=HEAD --worktree -- server/mcp.ts server/skillTool.ts server/backupTools.ts server/agentScriptTools.ts
git status --short server
```
Expected: the vitest run shows every new test of the two files failing (older tests may pass), and `git status` prints
nothing for `server`. Report the failing test names.

- [ ] **Step 6: Lint and commit**

Run: `npx eslint server shared src tests` - Expected: exit 0.

```bash
git add tests/unit/dispatcher.test.js tests/unit/mcp.test.js tests/unit/skillTool.test.js
git commit -m "test: cover the dispatcher tools, the built-in hints and the guide line" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 4: Dispatcher sessions over real HTTP

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-mcp-sessions`,
`wiretap:wiretap-mcp-bridge`, `wiretap:wiretap-agent-scripts`, `wiretap:wiretap-agents`, `wiretap:wiretap-write-log`,
`wiretap:wiretap-build-test`.

The owner asked for dispatcher mode; it is built and unit-tested. This task proves it over real HTTP with the SDK client
and fake v7 GM clients: the session listing, dispatched calls equal to direct ones, the table kept in step without
`tools/list_changed`, the `400` for a bad `tools` value, an unchanged normal session, and five inputs the reviewers
flagged (a prompted tool through the run tools, bad arguments, approval, a large result, a tool removed mid-session).
Read `server/dispatcher.ts` for the names and exact texts.

**Files:**
- Create: `tests/integration/dispatcherMode.test.js` (uses `createHarness`, `entry` of
  `tests/integration/mcpHarness.js`, `raw`, `INITIALIZE` of `tests/integration/mcpHttp.js`)
- Modify: `tests/integration/approvalAsk.test.js` (one test, reusing its `askingGm` and `APPROVE_ONCE`),
  `tests/integration/writeLog.test.js` (one test; `connectSidecarClient(query = '')` gains the query appended to the
  URL)

**Interfaces:**
- Consumes: `DISPATCHER_INSTRUCTIONS`, `SCRIPT_NOT_FOUND`, `WRONG_RUN_TOOL` from `server/dispatcher.ts`;
  `RESERVED_SCRIPT_NAMES` from `shared/scripts.js`; `OP_RUN_AGENT_SCRIPT` from `shared/protocol.js`;
  `ToolListChangedNotificationSchema` from the SDK types (count notifications with `client.setNotificationHandler` after
  `harness.connectClient`).

- [ ] **Step 1: Write `tests/integration/dispatcherMode.test.js`**

Fake GM default answer: `(request) => ({ ok: true, result: { echo: request.params.arguments } })`. Registry entries:
`entry('mock_read')`, `entry('mock_write', { mutates: true })`,
`entry('mock_prompt', { mutates: true, requiresUserInteraction: true })`. `D = '?tools=dispatcher'`. Every wait is
`expect.poll(..., { timeout: 1000 })`.

```js
it('lists the fixed tools and the tools that prompt the human, and nothing else', async () => {
   expect(await harness.toolNames(client)).toEqual([
      'describe_script',
      'list_scripts',
      'mock_prompt',
      'read_handle',
      'read_skill',
      'run_change_script',
      'run_script',
      'save_script',
   ]);
   // annotations: list_scripts, describe_script, run_script { readOnlyHint: true }; run_change_script
   // { readOnlyHint: false }; mock_prompt._meta { 'anthropic/requiresUserInteraction': true }
   expect(client.getInstructions()).toBe(DISPATCHER_INSTRUCTIONS);
});
it('lists every other tool through list_scripts with its mutates flag', ...);
   // row names toEqual ['backup_documents', 'delete_backup', 'disable_script', 'list_backups', 'mock_read',
   // 'mock_write', 'restore_backup']; mutates of list_backups and mock_read false, the rest true
it('describes a tool with the schema a normal session lists for it', ...);
   // for mock_write and list_backups: describe_script inputSchema toEqual the normal session's listed inputSchema;
   // mock_write.version === entry('mock_write').version; list_backups has no version
it('runs a read-only registry tool through run_script with the same result and payload as a direct call', ...);
   // dispatched result toEqual direct result; gm.invokes[0].params toEqual gm.invokes[1].params
it('runs a changing tool through run_change_script with the same result as a direct call', ...);
it('accepts the mcp__wiretap__ form of a tool name', ...);
   // run_script { name: 'mcp__wiretap__mock_read', args: { text: 'x' } } equals the plain-name result
it('refuses the wrong run tool and an unknown name without sending anything', ...);
   // exact WRONG_RUN_TOOL texts for mock_write / mock_read and the SCRIPT_NOT_FOUND text for no_such_tool;
   // gm.invokes toHaveLength(0)
it('refuses a tool that prompts the human through the run tools', ...);
   // run_change_script for 'mock_prompt' and for 'save_script' (with valid save args): both SCRIPT_NOT_FOUND;
   // gm.invokes toHaveLength(0); list_scripts lists no agent__ tool
it('refuses bad arguments with the same text as a direct call before sending anything', ...);
   // mock_strict (additionalProperties false): { text: 5 } and { text: 'a', extra: 1 }: the run_script text equals
   // the normal session's direct-call text for each; gm.invokes toHaveLength(0)
it('puts a large dispatched result behind a handle that read_handle reads in the same session', ...);
   // GM answers mock_read with 'x'.repeat(20000): run_script text parses to an object with a string handle;
   // read_handle { handle } in the dispatcher session returns text that starts with 'xxxx'
it('changes list_scripts on a registry push without tools/list_changed', ...);
   // register adds entry('mock_late'); poll until the normal session's count is 1 (the debouncer ran);
   // then list_scripts lists mock_late and the dispatcher session's count is 0
it('sends tools/list_changed when a tool that prompts the human appears', ...);
   // start with no mock_prompt, register it: dispatcher count polls to 1 and toolNames includes mock_prompt
it('refuses a tool the GM removed after list_scripts', ...);
   // register [mock_read], run it once (ok), register [] and poll run_script until its text is SCRIPT_NOT_FOUND
it('runs a saved tool through the dispatcher', ...);
   // pushGates({ allowAgentScripts: true }); save_script called directly in the dispatcher session
   // ({ name: 'mock_saved', description: 'MOCK_SAVED', inputSchema: { type: 'object', properties: {} },
   // code: 'return 1;', requires: 'api', mutates: false }); poll list_scripts for agent__mock_saved;
   // run_script { name: 'agent__mock_saved' }: the GM's last invoke has op OP_RUN_AGENT_SCRIPT
it('routes a dispatcher session with ?endpoint=human to the human endpoint', ...);
   // agent and human GMs both register mock_read, answering 'MOCK_AGENT' / 'MOCK_HUMAN';
   // connectClient('?endpoint=human&tools=dispatcher'): run_script text 'MOCK_HUMAN'; agent invokes 0
it('refuses a tools value other than dispatcher with 400 before reading the body', async () => {
   const res = await raw(harness.mcp().port(), {
      path: '/mcp?tools=all',
      body: INITIALIZE,
   });
   expect(res.status).toBe(400);
   expect(JSON.parse(res.text).error.message).toBe('Bad Request: tools must be dispatcher');
   expect(harness.mcp().sessions()).toBe(0);
});
it('keeps a normal session list and lists the built-ins with their hints', ...);
   // names toEqual [...RESERVED_SCRIPT_NAMES, 'mock_prompt', 'mock_read', 'mock_write'].sort(); none of the four
   // dispatcher names;
   // annotations: read_handle, read_skill, list_backups { readOnlyHint: true }; backup_documents
   // { readOnlyHint: false, destructiveHint: false }; restore_backup, delete_backup, save_script, disable_script
   // { readOnlyHint: false }
```

- [ ] **Step 2: Add to `tests/integration/approvalAsk.test.js`**

```js
it('asks the dispatcher session that made a change run through run_change_script', async () => {
   // harness.start(); askingGm(); a normal session with its own onElicit counter;
   // harness.connectClient('?tools=dispatcher', { onElicit }) answering APPROVE_ONCE
   expect(JSON.parse(result.content[0].text)).toEqual({ answer: 'once' });
   expect(asked).toHaveLength(1);
   expect(asked[0]).toContain('MOCK_REASON');
   expect(other).toHaveLength(0);
});
```
(`run_change_script { name: 'mock_write', args: { text: 'MOCK_TEXT' } }`.)

- [ ] **Step 3: Add to `tests/integration/writeLog.test.js`**

```js
it('logs a change run through run_change_script like a direct call', async () => {
   // GM registers entry('mock_write', { mutates: true }); connectSidecarClient('?tools=dispatcher');
   // run_change_script { name: 'mock_write', args: { text: 'x' } }
   expect(lines[0]).toMatchObject({ tool: 'mock_write', code: 'OK', endpoint: 'human' });
   expect(lines[0].session).toMatch(/^[A-Za-z0-9_-]{22}$/);
});
```

- [ ] **Step 4: Run the new tests**

Run:

```bash
npx vitest run tests/integration/dispatcherMode.test.js tests/integration/approvalAsk.test.js tests/integration/writeLog.test.js
```

Expected: PASS. A test that fails because the product behaves differently from this text is reported, not bent.

- [ ] **Step 5: Show the new tests fail without the change**

Same commands as below; `BASE` is the parent of the hints commit.

```bash
BASE=$(git log --format=%H -1 --grep="^feat: list read-only and destructive hints")~1
git restore --source="$BASE" --worktree -- server/mcp.ts server/skillTool.ts server/backupTools.ts server/agentScriptTools.ts
npx vitest run tests/integration/dispatcherMode.test.js tests/integration/approvalAsk.test.js tests/integration/writeLog.test.js
git restore --source=HEAD --worktree -- server/mcp.ts server/skillTool.ts server/backupTools.ts server/agentScriptTools.ts
git status --short server
```
Expected: every new test fails (the older tests of the two modified files may pass), and `git status` prints nothing for
`server`. Report any new test that passed: it does not test the change.

- [ ] **Step 6: Lint and commit**

Run: `npx eslint server shared src tests` - Expected: exit 0.

```bash
git add tests/integration/dispatcherMode.test.js tests/integration/approvalAsk.test.js tests/integration/writeLog.test.js
git commit -m "test: cover dispatcher sessions over HTTP" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 5: Dispatcher sessions in the context-budget test

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-mcp-sessions`,
`wiretap:wiretap-build-test` (read its `references/context-budget-test.md` before editing).

The owner asked for dispatcher mode; the spec requires the four new tools' listed definitions and representative results
to be held to the budgets in `tests/unit/contextBudgetHarness.js`, and the dispatcher instructions checked like the
normal ones. In a dispatcher session the shipped guides name tools that are not listed but reached through
`list_scripts`, so the mention check must count those.

**Files:**
- Modify: `tests/unit/contextBudgetHarness.js` (`startHarness`, `collectReport`, `FIXTURES`),
  `tests/unit/contextBudget.test.js`

**Interfaces:**
- Consumes: `DISPATCHER_INSTRUCTIONS` from `server/dispatcher.ts`; the harness's own `okAck`, `mockDocumentTypes`,
  `mockAckRows`, `mockCreateArguments`.
- Produces: `startHarness({ tools, instructions, registry, backups, dispatcher })` - `dispatcher: true` connects the SDK
  client to `/mcp?tools=dispatcher`; four new `FIXTURES` keys.

- [ ] **Step 1: Add `dispatcher` to `startHarness` and the four fixtures**

| Tool | Label | Budget | Run |
|---|---|---|---|
| `list_scripts` | `the dispatched tool list` | `RESULT_HARD_CAP_DEFAULT_BYTES` | `list_scripts {}` |
| `describe_script` | `the create_documents description` | `RESULT_HARD_CAP_DEFAULT_BYTES` | `describe_script { name: 'create_documents' }` |
| `run_script` | `list_document_types through the dispatcher` | `DOCUMENT_TYPES_MAX_BYTES` | `setGmAck(okAck(mockDocumentTypes()))`, then `run_script { name: 'list_document_types' }` |
| `run_change_script` | `ack of 50 created documents through the dispatcher` | `ACK_BATCH_MAX_BYTES` | `setGmAck(okAck(mockAckRows(50)))`, then `run_change_script { name: 'create_documents', args: mockCreateArguments() }` |

Each fixture throws with the result text when the result is an error (as the backup fixtures do), so none measures a
refusal.

- [ ] **Step 2: Count dispatched names in `collectReport`'s mention check**

When the listed tools include `list_scripts`, `collectReport` calls it once, and the names of its `scripts` rows join
the listed names the mentions are checked against (a dispatcher session reaches them through the run tools). If its text
parses to an object with a `handle` key, it pushes the failure
`list_scripts: returned a handle, so the dispatched names could not be read for the mention check`. Update the JSDoc of
`collectReport` and `startHarness`.

- [ ] **Step 3: Write the test in `tests/unit/contextBudget.test.js`**

```js
it('keeps a dispatcher session listed tools, fixtures and instructions inside every budget', async () => {
   // startHarness({ dispatcher: true }); collectReport({ client, setGmAck, setGmHandler, fixtures: FIXTURES,
   // runFixtures: ['list_scripts', 'describe_script', 'run_script', 'run_change_script'] }) with the default skills root
   expect(report.failures).toEqual([]);
   expect(report.listing.map((row) => row.name).sort()).toEqual([
      'delete_pack',
      'describe_script',
      'list_scripts',
      'read_handle',
      'read_skill',
      'run_change_script',
      'run_script',
      'save_script',
   ]);
   expect(report.fixtureRuns.map((run) => run.tool).sort()).toEqual([
      'describe_script',
      'list_scripts',
      'run_change_script',
      'run_script',
   ]);
   expect(client.getInstructions()).toBe(DISPATCHER_INSTRUCTIONS);
   expect(DISPATCHER_INSTRUCTIONS.toLowerCase()).not.toContain('skill');
});
```
Give it the 10 s limit "keeps the listed production tools and their fixtures inside every budget" has.

- [ ] **Step 4: Run, then show it fails without the change**

Run: `npx vitest run tests/unit/contextBudget.test.js` - Expected: PASS (every test of the file).

```bash
BASE=$(git log --format=%H -1 --grep="^feat: list read-only and destructive hints")~1
git restore --source="$BASE" --worktree -- server/mcp.ts server/skillTool.ts server/backupTools.ts server/agentScriptTools.ts
npx vitest run tests/unit/contextBudget.test.js -t "dispatcher session"
git restore --source=HEAD --worktree -- server/mcp.ts server/skillTool.ts server/backupTools.ts server/agentScriptTools.ts
git status --short server
```
Expected: the new test fails; `git status` prints nothing for `server`.

- [ ] **Step 5: Record the measured sizes, lint and commit**

Run: `npx tsx tests/measure/measureContext.mjs` and note the listed definition bytes of `read_handle`, `read_skill` and
the built-ins (unchanged by annotations, which are not measured) for the report; the dispatcher tools' sizes come from
the new test's `report.listing` (log them in the report, MEASURED with the command).
Run: `npx eslint server shared src tests` - Expected: exit 0.

```bash
git add tests/unit/contextBudgetHarness.js tests/unit/contextBudget.test.js
git commit -m "test: measure dispatcher sessions in the context budget" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 6: Repository documentation

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-mcp-sessions`.

The owner asked for dispatcher mode; the spec's Documentation section and the project rules require the tracking files
current before the work is complete. `docs/PLAN.md` stays forward-looking: no as-built notes, measured results, counts
or dates there; history goes to `docs/PROGRESS.md`.

**Files:**
- Modify: `docs/PLAN.md` (§2.3 bullet at lines 93-96, D19 row at line 340, the §8 bullet at line 1143),
  `README.md` ("MCP sessions and registered tools" near line 227, "Agents outside Wiretap" near line 130),
  `docs/TODO.md` (lines 5-7), `docs/PROGRESS.md`

- [ ] **Step 1: `docs/PLAN.md`**

- §2.3 bullet: replace its last sentence ("The dispatcher mode for clients that do not defer is DEFERRED (D19, logged in
  `docs/TODO.md`).") with: "Clients that load every tool definition at the start ask for dispatcher mode instead (D19):
  `?tools=dispatcher` on the initialize URL lists a small fixed set of tools, and every other tool is found with
  `list_scripts` and `describe_script` and run with `run_script` or `run_change_script`."
- D19 row, edited in place (one table row; put each tool name and `?tools=dispatcher` / `?endpoint=` in backticks):

  ```text
  | D19 | Dispatcher mode, chosen per session with ?tools=dispatcher on the initialize URL (combines with ?endpoint=): the session lists read_handle, read_skill, list_scripts, describe_script, run_script, run_change_script and every requiresUserInteraction tool; every other tool runs through the dispatcher against its own schema and handler, so a dispatched call meets the same checks as a direct one; the sidecar built-ins carry read-only and destructive hints in every session | DECIDED |
  ```

- §8 ("Out of scope / deferred"): delete the bullet "Dispatcher exposure mode (D19; already in `docs/TODO.md`)." - it is
  no longer deferred.

- [ ] **Step 2: `README.md`**

- In "MCP sessions and registered tools", after the "Endpoint choice" bullet, add a "**Dispatcher mode.**" bullet: what
  `?tools=dispatcher` does and for whom (MCP clients that load every tool definition at the start; Claude Code defers
  them and needs none of this); that it combines with `?endpoint=`; any other value gets `400`; what the session lists;
  what `list_scripts`, `describe_script`, `run_script` and `run_change_script` do; that a dispatched call is checked and
  run exactly like a direct call; that `run_script` is listed read-only and `run_change_script` as changing, so a
  client's per-tool permission rules can allow reads and ask for changes; that `read_skill` adds one line before every
  guide file telling how to run a `mcp__wiretap__<tool>` named there; that a registry change shows at the next
  `list_scripts` without `tools/list_changed`; and the hints table of the sidecar built-ins (from the spec).
- The "Instructions" bullet: "Every session receives" becomes "A normal session receives"; add "A dispatcher session
  receives its own text that points to the dispatcher tools."
- "Agents outside Wiretap": add one sentence: an MCP client other than Claude Code that loads every tool definition at
  the start connects to `http://127.0.0.1:31417/mcp?tools=dispatcher` (link to the Dispatcher mode bullet's section,
  `#mcp-sessions-and-registered-tools`).

- [ ] **Step 3: `docs/TODO.md` and `docs/PROGRESS.md`**

Delete the "Script dispatcher mode for MCP clients that do not defer tool schemas" entry (lines 5-7). In
`docs/PROGRESS.md` add an entry in the style of the latest one: what was built (dispatcher mode, built-in hints), the
test files and their pass counts (MEASURED with the command below; copy the counts), the live run and what it showed,
and the D19 row change in the decision table (line 1219 area: D19 DECIDED).

```bash
npx vitest run tests/unit/dispatcher.test.js tests/unit/mcp.test.js tests/unit/skillTool.test.js tests/unit/contextBudget.test.js tests/integration/dispatcherMode.test.js tests/integration/approvalAsk.test.js tests/integration/writeLog.test.js
```

- [ ] **Step 4: Check and commit**

Run (PowerShell):

```powershell
Select-String -Path docs/PLAN.md,docs/TODO.md,README.md -Pattern 'DEFERRED \(D19|Dispatcher exposure'
```
Expected: no match. Check every edited line is at most 120 characters.

```bash
git add docs/PLAN.md README.md docs/TODO.md docs/PROGRESS.md
git commit -m "docs: record dispatcher mode" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 7: Skills, graph and scratch cleanup

**Agent:** `wiretap:wiretap-coder`. **Load first:** every skill this task edits (listed below).

The project requires every `wiretap-*` skill whose files the work touched to describe the built state (current state
only, no changelog) before the plan is complete. The skill files live in
`C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/`, outside the repository, so their edits are not
committed. Each `SKILL.md` must stay under 20,000 characters (Claude Code re-attaches only that much after a
compaction); several are close (measured before this work: `wiretap-mcp-sessions` 19,106, `wiretap-mcp-bridge` 19,716,
`wiretap-backups` 19,878, `wiretap-agent-scripts` 19,173, `wiretap-codebase-core` 19,810), so put detail in a
`references/` file and leave a one-line pointer in `SKILL.md`; move existing detail out rather than cut it. Record only
what you read from the code or measured.

**Files (all under the skills folder above):**
- Create: `wiretap-mcp-sessions/references/dispatcher.md` (the dispatcher: query parameter, split rule, table and sync,
  the four tools with their texts, codes and results, instructions, guide line, fixed-name skip)
- Modify: `wiretap-mcp-sessions/SKILL.md` (description owns `server/dispatcher.ts` and its tests; HTTP step 4 names
  `?tools=dispatcher`; per-session server and `syncRegistryTools` name the split; pointer to the new reference),
  `wiretap-mcp-sessions/references/tests.md` (the new and extended tests),
  `wiretap-mcp-sessions/references/listing-hints.md` (built-in hints, `toolAnnotations`)
- Modify: `wiretap-mcp-bridge/SKILL.md` (built-ins carry `mutates`/`destructive`; "Adding a tool or op" step 3 needs
  `mutates`; `read_skill` section names the guide line)
- Modify: `wiretap-addon-skills/SKILL.md` (the `read_skill` section: the guide line in dispatcher sessions),
  `wiretap-backups/SKILL.md` (the four tools' hints), `wiretap-agent-scripts/SKILL.md` (the two tools' hints;
  `save_script` listed directly and saved tools behind the dispatcher in dispatcher sessions)
- Modify: `wiretap-build-test/references/context-budget-test.md` (the `dispatcher` harness option, the four fixtures,
  the `list_scripts` names in the mention check, the new test), `wiretap-write-log/SKILL.md` and
  `wiretap-agents/SKILL.md` (only where they list what `tests/integration/writeLog.test.js` or
  `tests/integration/approvalAsk.test.js` covers), `wiretap-codebase-core/SKILL.md` (the MCP sessions row of the
  subsystem map gains `server/dispatcher.ts` and its tests)

- [ ] **Step 1: Edit the skills as listed, reading the code for every claim**

- [ ] **Step 2: Measure every edited `SKILL.md`**

Run (PowerShell), for each edited `SKILL.md`: `(Get-Content -Raw <path>).Length`
Expected: each below 20000. Report the numbers.

- [ ] **Step 3: Update the graph**

Run: `graphify update .` from the repository root - Expected: exits 0.

- [ ] **Step 4: Recycle the scratch files**

Recycle `debug/dispatcher-live.mjs` and the `debug/dumps/dispatcher-live-*.json` dump (the owner has seen it) with
`trash` using forward-slash paths, then check each path is gone (`Test-Path` false).

- [ ] **Step 5: Report**

The skills edited with their measured sizes, the graph update result, and any skill claim found wrong and fixed.

---

## Model/Effort directives

Execution method: one at a time (superpowers:subagent-driven-development with dispatching-sdd-agents); implementers
wiretap:wiretap-coder, reviewers wiretap:wiretap-spec-reviewer then wiretap:wiretap-code-reviewer, final review
sdd-final-reviewer.

Loop owner: mainline (owner delegated process calls 2026-12-19).

## Buddy-check directives

Owner 2026-12-19: buddy check Task 2 only, with wiretap:wiretap-spec-reviewer and wiretap:wiretap-code-reviewer as the
two reviewers (project rule for high-risk work), in place of Task 2's ordinary review pair. Focus: no dispatched call
skips a requiresUserInteraction prompt, a gate, a write permission or the GM approval, and a dispatched call matches
the direct call.
