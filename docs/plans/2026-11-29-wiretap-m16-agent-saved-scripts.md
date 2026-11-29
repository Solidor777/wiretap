# Wiretap M16 "Agent-saved scripts" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development with
> `dispatching-sdd-agents` to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking. Every
> task brief is the task's text plus the whole "Global Constraints" section, copied verbatim: the implementer does not
> read this file.

**Goal:** an agent saves Foundry client code as a Wiretap tool of its own (`save_script`), calls it later as
`agent__<name>`, and turns it off (`disable_script`); saving and running sit behind the world gate `allowAgentScripts`,
Claude Code shows the human the code on every save, the code is hash-pinned, and no entry or file is ever removed.

**Architecture:** the sidecar alone holds the scripts in `<module root>/.wiretap/agent-scripts.json`
(`server/agentScripts.ts`, overwrite-only, 0o600, symbolic-link refusal). Two sidecar built-ins
(`server/agentScriptTools.ts`) save and disable; the enabled entries are merged into each session's registry tool sync
in `server/mcp.ts`, so `tools/list_changed` follows every change. A call of a saved tool re-reads the entry, checks it
is the listed version and that its code matches its sha256, and sends `{ name, version, sha256, code, definition, args
}` with the new op `runAgentScript` to the routed GM client. The client (`src/bridge/scripts/agentScript.js`) checks
`allowAgentScripts` in its own settings, recomputes the hash, compiles the code with `foundry.utils.AsyncFunction` and
hands a one-call registry entry to the existing `callTool` runtime (gate, argument validation, concurrency, timeout,
wire limit). The result returns through the sidecar result enforcer.

**Tech Stack:** TypeScript sidecar under `server/` run by `tsx`, plain shared modules under `shared/`, the Foundry v14
client under `src/` (JavaScript ES modules), zod 4.4.3, MCP SDK 1.29.0, vitest 4 (happy-dom), Playwright (headless) on
the live `test-titan` world. No new dependency.

**Spec:** `docs/specs/2026-11-29-wiretap-m16-agent-saved-scripts-design.md` (approved by the owner 2026-11-29), with
`docs/PLAN.md` section 2.5 (invariants S1 to S7), section 2.6 (budgets) and `### M16`. The user's words for this run:
`C:/Users/emper/.claude/work/m16/user-words.md`. Where this plan decides something the design leaves open, or reads the
design where it does not fit the code, the line is in "Decisions this plan makes".

## Model/Effort directives

Execution method: one at a time (superpowers:subagent-driven-development with dispatching-sdd-agents)

- Why one at a time: each task builds on the interfaces of the one before (store, then tools, then wiring, then the
  client, then the tests over both), and the e2e and final tasks hold the shared `dist/` and live Foundry resources.
- Implementers (project rule, `.claude/CLAUDE.md`): `wiretap:foundry-module-dev` for client `.js` work under `src/`
  (Task 5); `wiretap:wiretap-coder` for everything else (`server/`, `shared/`, `lang/`, `skills/`, tests, docs:
  Tasks 1, 2, 3, 4, 6, 7, 8, 9, 10). Each task header names its agent. The `dispatching-sdd-agents` tiers choose only
  the model and effort these agents run at.
- Per-task review: `wiretap:wiretap-spec-reviewer`, then `wiretap:wiretap-code-reviewer`; at most 3 fix rounds per
  task; a third round that leaves findings open goes to the drift check of `dispatching-sdd-agents`, then the owner.
- Escalation of a BLOCKED implementer (or DONE_WITH_CONCERNS citing complexity): the `dispatching-sdd-agents` ladder
  (Sonnet high, then Opus high); Opus high blocked goes to the owner.
- Final review: `sdd-final-reviewer` once on the whole branch (`git diff main...m16-agent-scripts`); its dispatch
  carries the Global Constraints below and the user's-words file path, because it starts without any `CLAUDE.md`.

## Buddy-check directives

- Flagged tasks: Tasks 2, 3, 4 and 5. Their review is one `buddy-checking` run with `wiretap:wiretap-spec-reviewer`
  and `wiretap:wiretap-code-reviewer` as the two reviewers, in place of the ordinary review; at most 3 fix rounds.
  - Task 2: the store (file writes, symbolic-link refusal, hash check at load, no removal: S3, S6).
  - Task 3: the save gate (`allowAgentScripts` judged on the endpoint's snapshot) and the sidecar call route (enabled
    and hash checks, the new bridge op, S3).
  - Task 4: the tools reach every session (S2 meta entry, the merge into the registry sync, reserved names).
  - Task 5: the client run (S1 gate, S3 hash, S4 validation, code compiled with GM authority).
- Ordinary review: Tasks 1, 6, 7, 8, 9 and 10.
- An ordinary task that shows a risk signal (it changes a trust-boundary check, a file write, or a gate judgment beyond
  its text) stops; the controller asks the owner whether it gets a buddy check.

## Branch

- [ ] **Step 0: Confirm the work branch.** Run `git -C C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap
  branch --show-current`. Expected: `m16-agent-scripts`. Every task commits on it; nothing is pushed.

## Decisions this plan makes

The design leaves these to the plan writer, or does not fit the code as written; each is the smallest change that keeps
the design's intent.

1. **Names.** Op `OP_RUN_AGENT_SCRIPT = 'runAgentScript'`. Codes that cross the wire (`shared/protocol.js`):
   `AGENT_SCRIPT_HASH_MISMATCH`, `AGENT_SCRIPT_INVALID`. Store codes (`server/agentScripts.ts`, never on the wire):
   `AGENT_SCRIPTS_UNUSABLE`, `AGENT_SCRIPTS_FULL`, `AGENT_SCRIPT_TOO_LARGE`, `AGENT_SCRIPT_NOT_FOUND`,
   `AGENT_SCRIPTS_WRITE_FAILED`. A disabled or replaced version at call time is the existing `TOOL_GONE`.
   `PROTOCOL_VERSION` stays 5: the op is additive and an older client answers "Unknown op" (unpublished module).
2. **Caps in bytes.** PLAN section 2.6 counts 1 KB as 1000 bytes, so the code cap is 8,000 UTF-8 bytes and the file cap
   1,000,000 bytes of the written text. Inferred: with entry overhead about 120 full-size versions fit, not the
   design's "at least 128" (that figure assumes binary units).
3. **Size cap scope.** The file cap refuses saves only. A disable is never refused for size (it grows the file by one
   byte, `true` to `false`), because turning code off is the safe direction.
4. **Stored definition.** An entry's integer `version` is listed as the script version `'<version>.0.0'` (the shared
   validator needs a semver-like string); an absent `budgetBytes` is the default result cap
   `RESULT_HARD_CAP_DEFAULT_BYTES` (8000). The listed tool's change signature is
   `JSON.stringify(['agent', name, '<version>.0.0', sha256])`.
5. **`disable_script` takes the short name**, as `save_script` does (`name: 'double'` disables `agent__double`).
6. **Routing of a saved call.** `InvokeOptions` gains `dom?: boolean`, so a saved `requires: 'dom'` script routes and
   lists exactly as a registry `dom` script does; the router exports `noEndpoint` and `toolReplyWaitMs` for the
   saved-tool handler. The sidecar does not judge `allowAgentScripts` on a run (the design's builder's call: the
   executing client judges it, S1); it judges it on a save only.
7. **Shared concurrency.** `createCallTool` takes a `slots` counter object shared with the saved-script op, so
   `SCRIPT_CONCURRENCY_MAX` (8) counts both kinds of call, as "every runtime rule applies" requires.
8. **Code that does not compile** is answered with the fixed text `AGENT_SCRIPT_INVALID: The saved code does not
   compile; save a corrected version.`: the engine's syntax message can quote the code (anti-goal). An error the code
   throws while it runs keeps the existing `OP_FAILED` path of every script.
9. **Test isolation.** `startMcpServer` creates its store from `options.agentScripts` (default: the module root, the
   pattern of the backup store). The module root is this live install, so every test helper that starts an MCP server
   and connects a GM (`mcpHarness.js`, `contextBudgetHarness.js`, `mcpSessions.test.js`, `resultHandles.test.js`)
   passes a `scratchRoot` under `test/tmp/`, and the e2e gate sidecar passes one too, so no test reads or writes the
   real store. Tests that only start `createWiretapServer` without a GM read the real file once, read-only.
10. **Server instructions.** `WIRETAP_INSTRUCTIONS` says today that every tool but the backup tools and the guide reader
    is a script the GM client registers; with two more sidecar tools and saved scripts that is false, so its sentence is
    rewritten (Task 4, exact text there).
11. **User-facing skill length.** `skills/wiretap/SKILL.md` is at its 82-line cap and must name every reserved tool
    (`tests/unit/shippedSkill.test.js`); the new bullet is at most 3 lines and the cap rises by exactly the lines it adds
    (at most 85).
12. **The `agent__` prefix is not reserved** in the code: a plugin module whose id is `agent` can register
    `agent__<tool>`. The design says such a clash cannot happen; it can. This plan keeps the design's first-name-wins
    rule (registry tools first, so the plugin tool is listed and the saved one is skipped with the existing log line),
    tests it, and does not change the plugin API (a public API change needs the owner). The question is in the status
    file.
13. **E2E store.** The e2e gate sidecar (`tests/e2e/gateSidecar.mjs`, test code) passes a new scratch root per launch,
    so the e2e saves never reach the module's real store.

## Global Constraints

Every task's requirements include each line below. Repository root: `C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap`
(paths below are relative to it). Branch `m16-agent-scripts`; commit each task when its tests pass; never push.

- **Scope.** The owner asked for M16 as `docs/specs/2026-11-29-wiretap-m16-agent-saved-scripts-design.md` states it.
  Build exactly that. Non-goals: no deletion of an entry or of the file by any tool or code path; no re-enable tool; no
  editing tool; no `handleArgs` for saved scripts; no copy of saved scripts inside the clients. Nothing outside the
  task's own files changes; a defect found elsewhere is reported, logged to `docs/OPEN_BUGS.md`, not fixed.
- **Builders carry this line word for word:** "No unrequested features, shims or defensive code. A guard against input
  the product cannot send is not requested." The sidecar does check what a GM client or an MCP client sends, and the
  client checks what the sidecar sends, because any local process can claim either side: that input is real.
- **Anti-goals.** The saved code is never echoed back in any result, error or log line (an ack holds no code and no
  hash). A gate value never travels in a call's parameters (S1). No path runs a saved script while
  `allowAgentScripts` is off in the client that runs it.
- **Formatting.** 120-character wrap; multi-line `{}` for every conditional scope; an object with more than 1 property
  and an array with more than 1 entry are written multi-line.
- **Typing and comments.** Every variable typed (JSDoc `@type` in `.js`, a type annotation in `.ts`) with a one-line
  descriptive comment; every function with a multi-line JSDoc (purpose, typed params as `{Type} [optional] - text`,
  typed return, async included). Comments state what the code does or why, in the present tense: no task numbers, plan
  or spec references, history or notes to a reviewer. A `TODO:` is a plain description of the work and is logged in
  `docs/TODO.md`.
- **Builds.** No dynamic imports in shipping builds; no test code in shipping builds; no `:global` CSS.
- **Recycle bin only.** No permanent deletion anywhere: no `unlink`, `rm`, `rmdir` or their sync forms, no
  `rimraf` or `del` (`tests/unit/noPermanentDelete.test.js` enforces it). Only `server/backups.ts` and
  `server/skillFolder.ts` import `trash`; `server/agentScripts.ts` and `server/agentScriptTools.ts` import neither.
  Tests write only under unique roots in the gitignored `test/tmp/` (`scratchRoot(prefix)` of
  `tests/unit/backupTestHelpers.js`). A shell removal of a file uses the `trash` command with forward-slash paths, then
  a check that the file is gone.
- **E2E.** Playwright headless only (`playwright.config.mjs`); every wait inside a loaded page is at most 1000 ms
  (`expect.poll`, `waitForFunction`, `toPass`, explicit `timeout:`); the run starts its own Foundry and sidecar; the
  live Foundry on port 30000, sidecar ports 31416-31419, `dist/` and the `test-titan` world are shared: one e2e run at a
  time, this project's or titan's; the world is left clean (PLAN section 4.8: running list, census, gate record restore).
- **No backwards compatibility.** No aliases, shims or migrations for old names or shapes (unpublished module).
- **Logging.** Sidecar diagnostics go through the injected `log` sink (default `console.log`) as one line starting
  `Wiretap sidecar | `, client lines start `Wiretap | ` and go through the registry's log sink; caller text in a line
  goes through `cleanForLog`; no raw `console.log` left behind.
- **Tracking.** Bugs found go to `docs/OPEN_BUGS.md`, deferrals to `docs/TODO.md`, mid-run anomalies to
  `docs/POST_WORK_FINDINGS.md`.
- **Commands.** `npm test` (vitest unit and integration), `npx vitest run <files>`, `npm run typecheck`,
  `npm run eslint`, `npm run stylelint`, `npm run test:e2e` or `npx playwright test <spec>` (headless; starts its own
  Foundry and sidecar), `npm run build`, `npm run check:release`.
- **Names and values pinned by this plan** (used across tasks; do not rename):
  - Tools: `save_script`, `disable_script`; a saved tool is `agent__<name>`, at most 50 characters in all (so the
    short name is at most 43), lowercase `a-z`, `0-9`, `_`, `-`, starting with a letter.
  - Store file `<root>/.wiretap/agent-scripts.json`, content `{ version: 1, entries: AgentScriptEntry[] }`, written
    whole as `formatAgentScriptsFile(content)` (`JSON.stringify(content, null, 3) + '\n'`) with mode 0o600.
  - `AgentScriptEntry` = `{ name, version, sha256, code, description, inputSchema, requires, mutates, gate?,
    budgetBytes?, savedAt, enabled }` (`name` the full `agent__<name>`; `version` an integer from 1 per name;
    `sha256` 64 lowercase hex digits of the UTF-8 code by `sha256Hex` of `shared/skills.js`; `requires` `'api'` or
    `'dom'`; `savedAt` an ISO 8601 text).
  - Caps: `AGENT_SCRIPT_CODE_MAX_BYTES = 8000`, `AGENT_SCRIPTS_FILE_MAX_BYTES = 1_000_000` (`server/agentScripts.ts`).
  - Op `OP_RUN_AGENT_SCRIPT = 'runAgentScript'` with params `RunAgentScriptParams` = `{ name, version, sha256, code,
    definition, args }` (`shared/protocol.js`).
  - Acks: `{"ok":true,"name":"agent__<name>","version":<n>}` for a save, `{"ok":true,"name":"agent__<name>",
    "disabled":<n>}` for a disable; each at most 256 bytes; every error text of the two tools at most 256 bytes.

## Review Focus

Each line's test is in the named task.

1. **Code that fails at run time** (throws, never settles, returns a value that does not serialize, or a value over the
   wire limit): the call answers `OP_FAILED`, `SCRIPT_TIMEOUT` (8 s, or the call's `timeoutMs` when the saved schema
   declares it), `RESULT_INVALID` or `RESULT_TOO_LARGE`, the slot frees, and no error text holds the saved code. Tests:
   Task 5 (`stops a script at 8 s unless it declares and sets timeoutMs`, `answers a thrown error and an unserializable
   result like any script`).
2. **Code that does not compile** (saving does not compile it): the call answers the fixed `AGENT_SCRIPT_INVALID` text,
   which never quotes the code. Test: Task 5 (`answers code that does not compile with a fixed text that never quotes
   the code`).
3. **A store file changed outside `save_script`** (a hand edit, a torn write, a hash that does not match, two enabled
   versions of one name, a junction at `.wiretap`): no saved tool is listed, saves and disables are refused, the file is
   never rewritten. Tests: Task 2 (`treats an unusable file as unusable and never overwrites it`, `refuses a junction at
   .wiretap and writes nothing through it`).
4. **Code measured in characters instead of bytes:** code of 8,000 one-byte characters is accepted, code of 2 one-byte and 2,667
   three-byte characters (2,669 characters, 8,003 bytes) is refused.
   Test: Task 2 (`refuses code over 8000 UTF-8 bytes and leaves the file unchanged`).
5. **A saved name that a registry tool already lists** (a plugin module with id `agent`): the plugin tool stays listed
   and callable, the saved tool is skipped with one log line, the save still acks. Test: Task 6 (`skips a saved tool
   whose name a plugin tool already lists`).

## File structure

| File | Responsibility |
|---|---|
| `server/agentScripts.ts` (new) | The store: load and its checks, `save`, `disable`, `listed`, `find`, `subscribe`, the caps, the file format |
| `server/agentScriptTools.ts` (new) | `save_script` and `disable_script` registrations, the saved-tool listing filter, the saved-tool call handler |
| `server/toolRegistry.ts` | `sanitizeAgentDefinition`: the shared validator with the agent source, the strict schema converter, the listed size |
| `server/endpoints.ts` | `InvokeOptions.dom`; `noEndpoint` and `toolReplyWaitMs` exported |
| `server/mcp.ts` | `ToolRegistration.requiresUserInteraction`, the store and tools in `startMcpServer`, saved tools merged into `syncRegistryTools`, `WIRETAP_INSTRUCTIONS` |
| `server/server.ts` | `createWiretapServer` option `agentScripts` passed to `startMcpServer` |
| `shared/scripts.js` | The agent source accepted; `RESERVED_SCRIPT_NAMES` gains `save_script` and `disable_script` |
| `shared/protocol.js` | `OP_RUN_AGENT_SCRIPT`, `AGENT_SCRIPT_HASH_MISMATCH`, `AGENT_SCRIPT_INVALID`, `RunAgentScriptParams` |
| `shared/gates.js`, `lang/en.json` | The `allowAgentScripts` description and hint |
| `src/bridge/scripts/agentScript.js` (new) | `createRunAgentScript`: the client op handler |
| `src/bridge/scripts/callTool.js` | The shared `slots` counter |
| `src/bridge/scripts/registry.js` | `register` accepts the `'agent'` source |
| `src/bridge/foundryBridge.js` | The op table entry and the shared counter |
| `skills/wiretap/SKILL.md` | The "Save a script" bullet |
| `tests/e2e/gateSidecar.mjs`, `tests/e2e/agentScripts.spec.js` (new) | The e2e store root and the live-world spec |
| `README.md`, `docs/*`, `.claude/CLAUDE.md` | Docs, tracking files, the skill table row |

---

### Task 1: The shared contract accepts agent scripts

Agent: `wiretap:wiretap-coder`. The owner asked for M16, agent-saved scripts; this task delivers the shared rules and
wire names every later task uses: the shared definition validator accepts the `agent` source, the sidecar gains one
function that turns an agent definition into a listable tool, and the protocol gains the new op and its two codes. Load
`wiretap:wiretap-codebase-core`, `wiretap:wiretap-mcp-sessions` (the tool registry and `sanitizeTool`),
`wiretap:wiretap-mcp-bridge` (`shared/protocol.js`) and `wiretap:wiretap-build-test` before reading code.

**Files:**
- Modify: `shared/scripts.js` (the `source === 'agent'` refusal near line 496 goes; the JSDoc of
  `validateScriptDefinition` near line 358 and the file header near lines 15-16, 24 and 57 say the agent source is
  accepted through `save_script`), `shared/protocol.js` (next to `OP_BACKUP_RESTORE` near line 141 and the error
  codes), `shared/gates.js` (line 30 typedef comment and line 105 description), `lang/en.json`
  (`AllowAgentScripts.Hint`, line 95), `server/toolRegistry.ts` (new exported `sanitizeAgentDefinition` sharing the
  body of `sanitizeTool` near line 517), `docs/TODO.md` (the "Agent-saved script route" item, lines 73-74, is removed:
  this task builds the route's validator)
- Test: `tests/unit/scripts.test.js` (the cases near lines 357-362 and 511-519), `tests/unit/toolRegistry.test.js`,
  and `tests/unit/gates.test.js` or `tests/unit/gateSettings.test.js` wherever one pins the old description or hint

**Interfaces:**
- Consumes: `validateScriptDefinition(input, source)`, `definitionBytes` (`shared/scripts.js`); `jsonSchemaToZodShape`,
  `argumentSchema`, `RegistryTool` (`server/toolRegistry.ts`); `getBudget` (`shared/budgets.js`).
- Produces:
  - `shared/protocol.js`: `export const OP_RUN_AGENT_SCRIPT = 'runAgentScript'`, `export const
    AGENT_SCRIPT_HASH_MISMATCH = 'AGENT_SCRIPT_HASH_MISMATCH'`, `export const AGENT_SCRIPT_INVALID =
    'AGENT_SCRIPT_INVALID'`, and the typedef `RunAgentScriptParams` = `{ name: string, version: number, sha256: string,
    code: string, definition: import('./scripts.js').ScriptDefinition, args: Record<string, unknown> }` (the params of
    `bridge:invoke` for that op). Neither code joins the reserved codes: the client sends both.
  - `server/toolRegistry.ts`: `export type AgentToolOutcome = { ok: true; tool: RegistryTool; definition:
    ScriptDefinition } | { ok: false; reason: string }` and `export function sanitizeAgentDefinition(definition:
    unknown, sha256: string): AgentToolOutcome`.

**Rules this task pins:**
- `validateScriptDefinition(entry, 'agent')` applies its existing agent rules (name `agent__<name>` of at most 50
  characters of the lowercase pattern, `moduleId` refused, the shipped limits for description, version, budget and
  definition size) and then accepts; the agent definition is normalized like a shipped one.
- `sanitizeAgentDefinition` runs `validateScriptDefinition(definition, 'agent')`, refuses `requires: 'none'` with the
  existing text, converts the schema with `jsonSchemaToZodShape(inputSchema, strictNested === true, 'shipped', name)`
  (the strict rules of shipped scripts), refuses a listed definition over `DEFINITION_MAX_BYTES` with the existing
  `listed definition is <n> bytes, at most 800 bytes` text, and builds the `RegistryTool` as `sanitizeTool` does for
  the shipped route except: `gates` is `[{ gate }]` when one is declared, else `[]`; `requiresUserInteraction` is
  `false`; `signature` is `JSON.stringify(['agent', name, version, sha256])`. `definition` is the validator's
  normalized definition. Share the body with `sanitizeTool` (one helper both call); do not copy it.
- `GATES.allowAgentScripts` description, exact: `Saving and running agent-saved scripts (arbitrary code).` (the typedef
  comment at line 30 already says it).
- `lang/en.json` `AllowAgentScripts.Hint`, exact: `Lets agents save scripts of their own and run them. A saved script
  is arbitrary code with GM authority: it can call game.settings.set, so enabling this lets an agent change any gate or
  save more scripts; only enable it for agents you trust. Turning a saved script off works with this gate off.`

- [ ] **Step 1: Write the failing tests.** In `tests/unit/scripts.test.js` replace the two "not supported" cases:

```js
it('leaves "__" names to the plugin and agent rules on their routes', () => {
   expect(validateScriptDefinition(script('my-mod__echo', { moduleId: 'my-mod' }), 'plugin').ok).toBe(true);
   expect(validateScriptDefinition(script('agent__saved'), 'agent').ok).toBe(true);
});

it('validates an agent script by the agent rules and accepts it', () => {
   const outcome = validateScriptDefinition(script('agent__saved'), 'agent');
   expect(outcome.ok).toBe(true);
   expect(outcome.definition).toEqual({
      ...script('agent__saved'),
      result: { budgetBytes: 2000 },
   });
   expect(validateScriptDefinition(script('saved'), 'agent').reason).toBe('name must be agent__<name>');
   expect(validateScriptDefinition(script('agent__saved', { moduleId: 'my-module' }), 'agent').reason)
      .toBe('moduleId is only allowed on a plugin script');
   expect(validateScriptDefinition(script('agent__' + 'a'.repeat(43)), 'agent').ok).toBe(true);
   expect(validateScriptDefinition(script('agent__' + 'a'.repeat(44)), 'agent').ok).toBe(false);
});
```

  (the last two names are 50 and 51 characters).
  In `tests/unit/toolRegistry.test.js` add, with `SHA = 'a'.repeat(64)`:

```js
describe('sanitizeAgentDefinition', () => {
   it('builds a listed tool whose signature is its name, version and sha256', () => {
      const definition = script('agent__double', {
         version: '2.0.0',
         gate: 'allowDelete',
      });
      const outcome = sanitizeAgentDefinition(definition, SHA);
      expect(outcome.ok).toBe(true);
      expect(outcome.tool.name).toBe('agent__double');
      expect(outcome.tool.signature).toBe(JSON.stringify(['agent', 'agent__double', '2.0.0', SHA]));
      expect(outcome.tool.gates).toEqual([{ gate: 'allowDelete' }]);
      expect(outcome.tool.requiresUserInteraction).toBe(false);
      expect(outcome.tool.handleArgs).toEqual([]);
      expect(outcome.definition).toEqual(validateScriptDefinition(definition, 'agent').definition);
   });

   it('holds the schema to the strict rules of shipped scripts', () => {
      const uncapped = {
         type: 'object',
         properties: { list: { type: 'array', items: { type: 'string' } } },
      };
      expect(sanitizeAgentDefinition(script('agent__list', { inputSchema: uncapped }), SHA).ok).toBe(false);
      expect(sanitizeAgentDefinition(script('agent__pattern', {
         inputSchema: {
            type: 'object',
            properties: { text: { type: 'string', pattern: 'a+' } },
         },
      }), SHA).ok).toBe(false);
   });

   it('refuses requires none, a shipped name and a listed definition over 800 bytes', () => {
      expect(sanitizeAgentDefinition(script('agent__x', { requires: 'none' }), SHA).reason)
         .toBe('requires none scripts run on the sidecar; a client cannot register them');
      expect(sanitizeAgentDefinition(script('plain'), SHA).reason).toBe('name must be agent__<name>');
      expect(sanitizeAgentDefinition(script('agent__long', { description: 'x'.repeat(240), inputSchema: {
         type: 'object',
         properties: Object.fromEntries(Array.from({ length: 20 }, (_, index) => ['p' + index, { type: 'string' }])),
      } }), SHA).ok).toBe(false);
   });
});
```

  Update any gates or settings test that pins the old description or
  hint to the texts above.
- [ ] **Step 2: Run to verify they fail.** Run `npx vitest run tests/unit/scripts.test.js tests/unit/toolRegistry.test.js`.
  Expected: FAIL (agent definitions are still refused; `sanitizeAgentDefinition` is not exported).
- [ ] **Step 3: Implement** the `shared/scripts.js`, `shared/protocol.js`, `shared/gates.js`, `lang/en.json` and
  `server/toolRegistry.ts` changes as pinned, and remove the `docs/TODO.md` item.
- [ ] **Step 4: Run to verify they pass.** Run `npm test && npm run typecheck && npm run eslint`. Expected: PASS, exit 0.
- [ ] **Step 5: Commit.**

```bash
git add shared/scripts.js shared/protocol.js shared/gates.js lang/en.json server/toolRegistry.ts docs/TODO.md \
   tests/unit/scripts.test.js tests/unit/toolRegistry.test.js
git commit -m "feat(scripts): accept agent script definitions and add the runAgentScript op"
```

  (add the gates or settings test file if Step 1 changed one). Every commit message of this plan ends with a blank line
  and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

---

### Task 2: The agent script store

Agent: `wiretap:wiretap-coder` (buddy-checked). The owner chose the sidecar file `.wiretap/agent-scripts.json` as the
only home of saved scripts; this task builds that store: load with its checks, save with versions, disable, the two
caps, and no way to remove anything. Load `wiretap:wiretap-codebase-core` (the recycle-bin rule and the MCP config file
pattern), `wiretap:wiretap-sidecar`, `wiretap:wiretap-backups` (the store pattern, `scratchRoot`) and
`wiretap:wiretap-build-test`. Read `server/mcpConfigFile.ts` (`ensureWiretapDir`, `refuseSymbolicLink`,
`defaultConfigRoot`) before writing the file code.

**Files:**
- Create: `server/agentScripts.ts`
- Test: `tests/unit/agentScripts.test.js` (new)

**Interfaces:**
- Consumes: Task 1's `sanitizeAgentDefinition(definition, sha256)` and `AgentToolOutcome` (`server/toolRegistry.ts`),
  `AGENT_SCRIPT_INVALID` (`shared/protocol.js`); `ensureWiretapDir(root)`, `refuseSymbolicLink(target, purpose)`,
  `defaultConfigRoot()` (`server/mcpConfigFile.ts`); `sha256Hex(text)` (`shared/skills.js`); `getBudget`;
  `cleanForLog`, `describeCause` (`server/logText.ts`); `scratchRoot(prefix)` (`tests/unit/backupTestHelpers.js`).
- Produces (`server/agentScripts.ts`):
  - Constants: `AGENT_SCRIPTS_FILE_NAME = 'agent-scripts.json'`, `AGENT_SCRIPTS_FORMAT_VERSION = 1`,
    `AGENT_SCRIPT_PREFIX = 'agent__'`, `AGENT_SCRIPT_CODE_MAX_BYTES = 8000`, `AGENT_SCRIPTS_FILE_MAX_BYTES =
    1_000_000`; codes `AGENT_SCRIPTS_UNUSABLE`, `AGENT_SCRIPTS_FULL`, `AGENT_SCRIPT_TOO_LARGE`,
    `AGENT_SCRIPT_NOT_FOUND`, `AGENT_SCRIPTS_WRITE_FAILED` (each the string of its own name).
  - Types: `AgentScriptEntry` (Global Constraints); `AgentScriptsFile = { version: 1; entries: AgentScriptEntry[] }`;
    `AgentScriptInput = { name: string; description: string; inputSchema: Record<string, unknown>; code: string;
    requires: 'api' | 'dom'; mutates: boolean; gate?: string; budgetBytes?: number }` (`name` is the full
    `agent__<name>`); `AgentScriptListing = { entry: AgentScriptEntry; tool: RegistryTool; definition:
    ScriptDefinition }`; `StoreFailure = { ok: false; code: string; message: string }`; `SaveOutcome = { ok: true;
    name: string; version: number } | StoreFailure`; `DisableOutcome = { ok: true; name: string; disabled: number } |
    StoreFailure`; `AgentScriptStoreOptions = { root?: string; log?: (line: string) => void; now?: () => Date }`.
  - `export function formatAgentScriptsFile(content: AgentScriptsFile): string` (`JSON.stringify(content, null, 3) +
    '\n'`).
  - `export function createAgentScriptStore(options?: AgentScriptStoreOptions): AgentScriptStore`, where
    `AgentScriptStore = { file: string; usable(): boolean; listed(): AgentScriptListing[]; find(name: string):
    AgentScriptListing | undefined; save(input: AgentScriptInput): SaveOutcome; disable(name: string): DisableOutcome;
    subscribe(listener: () => void): () => void }` and nothing else.

**Rules this task pins:**
- Defaults: `root` `defaultConfigRoot()`, `log` `(line) => console.log(line)`, `now` `() => new Date()`. `file` is
  `path.join(root, '.wiretap', AGENT_SCRIPTS_FILE_NAME)`.
- **Load** runs once, in `createAgentScriptStore`, and creates nothing. `refuseSymbolicLink` on `<root>/.wiretap` and on
  the file; a missing file (ENOENT) is an empty, usable store. Otherwise the file is read as UTF-8 and judged; any of
  these makes the store **unusable** (one log line `Wiretap sidecar | agent scripts unusable, no saved tool is listed
  and saving is off: <reason>`, reason through `cleanForLog(reason, 200)`): a link (`.wiretap or the file is a symbolic
  link`), a read failure (`the file could not be read: <describeCause>`), not JSON (`the file is not valid JSON`), not
  an object with `version: 1` and an `entries` array and no other key (`the file is not { version: 1, entries: [...]
  }`), an entry with a missing, extra or wrong-typed field (`entry <index> is malformed`: the twelve fields of
  `AgentScriptEntry` and no other; `version` a positive safe integer; `sha256` `/^[0-9a-f]{64}$/`; `inputSchema` a
  non-array object; `gate` absent or a string; `budgetBytes` absent or an integer), an entry whose `sha256Hex(code)`
  differs (`entry <index> does not match its sha256`), a repeated name and version (`entry <index> repeats <name>
  version <version>`), or two enabled entries of one name (`<name> has more than one enabled entry`). An unusable store
  lists nothing and refuses every save and disable with `AGENT_SCRIPTS_UNUSABLE`, and never writes the file.
- A usable store judges each enabled entry with `sanitizeAgentDefinition(definitionOf(entry), entry.sha256)` once at
  load and after each change; `definitionOf(entry)` is `{ name, version: '<version>.0.0', description, inputSchema,
  result: { budgetBytes: entry.budgetBytes ?? RESULT_HARD_CAP_DEFAULT_BYTES }, requires, mutates, gate? }`. A refused
  enabled entry is not listed and is logged once per load: `Wiretap sidecar | agent script <name> version <version> is
  not listed: <reason>`. `listed()` returns the accepted enabled entries in file order (fresh arrays, entries copied);
  `find(name)` returns the accepted enabled entry of that full name.
- **Save**: unusable → `AGENT_SCRIPTS_UNUSABLE`; UTF-8 code bytes over `AGENT_SCRIPT_CODE_MAX_BYTES` →
  `AGENT_SCRIPT_TOO_LARGE`; the definition of the new entry refused by `sanitizeAgentDefinition` →
  `AGENT_SCRIPT_INVALID` with the validator's reason as the message; the new file text over
  `AGENT_SCRIPTS_FILE_MAX_BYTES` UTF-8 bytes → `AGENT_SCRIPTS_FULL`. Otherwise it appends `{ name, version: 1 + the
  highest version of that name in the file (0 when none), sha256: sha256Hex(code), code, description, inputSchema,
  requires, mutates, gate?, budgetBytes?, savedAt: now().toISOString(), enabled: true }`, sets `enabled: false` on every
  older entry of that name, writes, logs `Wiretap sidecar | agent script <name> version <version> saved` and notifies.
  Saving identical code again is a new version.
- **Disable**: unusable → `AGENT_SCRIPTS_UNUSABLE`; no enabled entry of that full name → `AGENT_SCRIPT_NOT_FOUND`.
  Otherwise it sets `enabled: false` on that entry, writes (never refused for size), logs `Wiretap sidecar | agent
  script <name> version <version> disabled` and notifies. An enabled entry the validator refused can be disabled too.
- **Write**: the next content is built first; `ensureWiretapDir(root)`, `refuseSymbolicLink(file, 'write the agent
  scripts')`, then `fs.writeFileSync(file, formatAgentScriptsFile(next), { mode: 0o600 })`; only after it succeeds does
  the in-memory store take the new content. A throw → `AGENT_SCRIPTS_WRITE_FAILED` and the line `Wiretap sidecar | agent
  scripts could not be written: <describeCause>`; memory unchanged. Same residual lstat-then-write gap as the MCP config
  file, stated in the file comment.
- Messages, exact (each at most 256 bytes, never holding code): unusable `The saved-script file agent-scripts.json could
  not be read, so saving is off; the GM can move it from the module's .wiretap folder to the recycle bin by hand.`; full
  `The saved-script file would pass 1000000 bytes; the GM can move .wiretap/agent-scripts.json to the recycle bin by
  hand to start an empty one.`; too large `code is <bytes> bytes of UTF-8, at most 8000; shorten it or split it into two
  scripts.`; not found `No enabled saved script named "<cleanForLog(name, 64)>"; list the tools to see the agent__
  names.`; write failed `The saved-script file could not be written; nothing changed.`
- Listeners: `subscribe` returns the unsubscribe function; a listener runs after each save and disable that wrote, never
  after a refusal; a throwing listener is logged and skipped.

- [ ] **Step 1: Write the failing tests** in `tests/unit/agentScripts.test.js` (`// @vitest-environment node`). Each test
  makes its own `root = scratchRoot('agent-scripts')` and a store with `now: () => new Date('2026-11-29T00:00:00.000Z')`
  and `log: (line) => lines.push(line)`. Helpers: `input(overrides)` returns `{ name: 'agent__double', description:
  'Double a number.', inputSchema: { type: 'object', properties: { n: { type: 'number' } }, required: ['n'],
  additionalProperties: false }, code: 'return args.n * 2;', requires: 'api', mutates: false, ...overrides }`;
  `entryOf(input, version, enabled)` builds the stored entry with `sha256Hex(input.code)`; `writeFile(root, text)`
  creates `.wiretap` and writes the text; `bytes(store)` reads the file as a Buffer.

```js
it('starts empty and usable when the file is missing, and creates nothing', () => {
   expect(store.file).toBe(path.join(root, '.wiretap', 'agent-scripts.json'));
   expect(store.usable()).toBe(true);
   expect(store.listed()).toEqual([]);
   expect(fs.existsSync(path.join(root, '.wiretap'))).toBe(false);
});

it('saves version 1 and writes the whole file with every entry field', () => {
   expect(store.save(input())).toEqual({ ok: true, name: 'agent__double', version: 1 });
   expect(JSON.parse(fs.readFileSync(store.file, 'utf8'))).toEqual({
      version: 1,
      entries: [entryOf(input(), 1, true)],
   });
   expect(fs.readFileSync(store.file, 'utf8')).toBe(formatAgentScriptsFile({ version: 1, entries: [entryOf(input(), 1, true)] }));
   expect(store.listed().map((listing) => listing.tool.name)).toEqual(['agent__double']);
   expect(store.find('agent__double').definition.version).toBe('1.0.0');
   if (process.platform !== 'win32') {
      expect(fs.statSync(store.file).mode & 0o777).toBe(0o600);
   }
});

it('makes a new version that disables the older ones and keeps every entry', () => {
   store.save(input());
   store.save(input({ code: 'return args.n * 3;' }));
   expect(store.save(input({ code: 'return args.n * 3;' }))).toEqual({ ok: true, name: 'agent__double', version: 3 });
   const { entries } = JSON.parse(fs.readFileSync(store.file, 'utf8'));
   expect(entries.map((entry) => [entry.version, entry.enabled])).toEqual([[1, false], [2, false], [3, true]]);
   expect(store.find('agent__double').entry.version).toBe(3);
   expect(store.listed()).toHaveLength(1);
});

it('disables the enabled entry, keeps it in the file, and lets a later save make a new version', () => {
   store.save(input());
   expect(store.disable('agent__double')).toEqual({ ok: true, name: 'agent__double', disabled: 1 });
   expect(JSON.parse(fs.readFileSync(store.file, 'utf8')).entries).toHaveLength(1);
   expect(store.listed()).toEqual([]);
   expect(store.find('agent__double')).toBeUndefined();
   expect(store.disable('agent__double').code).toBe('AGENT_SCRIPT_NOT_FOUND');
   expect(store.save(input())).toEqual({ ok: true, name: 'agent__double', version: 2 });
});

it('refuses code over 8000 UTF-8 bytes and leaves the file unchanged', () => {
   expect(store.save(input({ code: '//' + 'x'.repeat(7998) })).ok).toBe(true);
   const before = bytes(store);
   const refused = store.save(input({ code: '//' + '€'.repeat(2667) }));
   expect(refused).toEqual({
      ok: false,
      code: 'AGENT_SCRIPT_TOO_LARGE',
      message: 'code is 8003 bytes of UTF-8, at most 8000; shorten it or split it into two scripts.',
   });
   expect(bytes(store).equals(before)).toBe(true);
});

it('refuses a save past 1,000,000 bytes, leaves the file unchanged, and still disables', () => {
   // 126 disabled entries of 8000-byte code and one enabled entry: the file is over the cap before the save.
   writeFile(root, formatAgentScriptsFile({ version: 1, entries: [...overCapEntries(), entryOf(input({ name: 'agent__keep' }), 1, true)] }));
   const full = createAgentScriptStore(options);
   const before = bytes(full);
   expect(full.save(input({ name: 'agent__tiny', code: 'return 1;' })).code).toBe('AGENT_SCRIPTS_FULL');
   expect(bytes(full).equals(before)).toBe(true);
   expect(full.disable('agent__keep')).toEqual({ ok: true, name: 'agent__keep', disabled: 1 });
});

it.each([
   ['not JSON', '{'],
   ['another format version', '{"version":2,"entries":[]}'],
   ['entries not an array', '{"version":1,"entries":{}}'],
   ['a hash that does not match', 'MISMATCH'],
   ['an extra entry key', 'EXTRA'],
   ['a repeated name and version', 'REPEAT'],
   ['two enabled versions of one name', 'TWO_ENABLED'],
])('treats an unusable file (%s) as unusable and never overwrites it', (label, kind) => {
   writeFile(root, badFile(kind));
   const bad = createAgentScriptStore(options);
   const before = bytes(bad);
   expect(bad.usable()).toBe(false);
   expect(bad.listed()).toEqual([]);
   expect(bad.save(input()).code).toBe('AGENT_SCRIPTS_UNUSABLE');
   expect(bad.disable('agent__double').code).toBe('AGENT_SCRIPTS_UNUSABLE');
   expect(bytes(bad).equals(before)).toBe(true);
   expect(lines.filter((line) => line.startsWith('Wiretap sidecar | agent scripts unusable'))).toHaveLength(1);
});

it('skips an entry that fails the current validator, logs it once and keeps the rest usable', () => {
   writeFile(root, formatAgentScriptsFile({ version: 1, entries: [
      entryOf(input({ name: 'agent__good' }), 1, true),
      entryOf(input({ name: 'agent__bad', requires: 'none' }), 1, true),
   ] }));
   const mixed = createAgentScriptStore(options);
   expect(mixed.usable()).toBe(true);
   expect(mixed.listed().map((listing) => listing.tool.name)).toEqual(['agent__good']);
   expect(lines.filter((line) => line.includes('agent script agent__bad version 1 is not listed: '))).toHaveLength(1);
   expect(mixed.save(input({ name: 'agent__other' })).ok).toBe(true);
});

it('refuses a junction at .wiretap and writes nothing through it', () => {
   const target = path.join(root, 'elsewhere');
   fs.mkdirSync(target);
   fs.symlinkSync(target, path.join(root, '.wiretap'), 'junction');
   const linked = createAgentScriptStore(options);
   expect(linked.usable()).toBe(false);
   expect(linked.save(input()).code).toBe('AGENT_SCRIPTS_UNUSABLE');
   expect(fs.readdirSync(target)).toEqual([]);
});

it('refuses an invalid definition with the validator reason and writes nothing', () => {
   expect(store.save(input({ name: 'agent__Bad' }))).toEqual({
      ok: false,
      code: 'AGENT_SCRIPT_INVALID',
      message: 'name must be 1 to 50 characters of a-z, 0-9, _ or -, starting with a letter',
   });
   expect(store.save(input({ inputSchema: { type: 'object', properties: { t: { type: 'string', pattern: 'a' } } } })).code)
      .toBe('AGENT_SCRIPT_INVALID');
   expect(fs.existsSync(store.file)).toBe(false);
});

it('reports a write failure and keeps the store as it was', () => {
   fs.mkdirSync(store.file, { recursive: true });
   expect(store.save(input()).code).toBe('AGENT_SCRIPTS_WRITE_FAILED');
   expect(store.listed()).toEqual([]);
   expect(lines.some((line) => line.startsWith('Wiretap sidecar | agent scripts could not be written: '))).toBe(true);
});

it('keeps every refusal within 256 bytes and never quotes the code', () => {
   const marker = 'MARKER_CODE_TEXT';
   const messages = [
      store.save(input({ code: marker + '€'.repeat(2667) })).message,
      store.save(input({ name: 'agent__Bad', code: marker })).message,
      store.disable('agent__' + 'x'.repeat(200)).message,
   ];
   for (const message of messages) {
      expect(Buffer.byteLength(message)).toBeLessThanOrEqual(256);
      expect(message).not.toContain(marker);
   }
});

it('notifies subscribers after a save and a disable, never after a refusal', () => {
   const listener = vi.fn();
   const unsubscribe = store.subscribe(listener);
   store.save(input());
   store.save(input({ name: 'agent__Bad' }));
   store.disable('agent__double');
   expect(listener).toHaveBeenCalledTimes(2);
   unsubscribe();
   store.save(input());
   expect(listener).toHaveBeenCalledTimes(2);
});

it('exposes no way to remove an entry or the file', () => {
   expect(Object.keys(store).sort()).toEqual(['disable', 'file', 'find', 'listed', 'save', 'subscribe', 'usable']);
   for (const source of AGENT_SCRIPT_SOURCES) {
      const text = fs.readFileSync(source, 'utf8');
      for (const pattern of REMOVAL_PATTERNS) {
         expect(pattern.test(text), source + ' ' + pattern).toBe(false);
      }
   }
});
```

  `overCapEntries()` returns 126 disabled entries named `agent__s0` to `agent__s125`, each with `'//' +
  'x'.repeat(7998)` as code; the test asserts `Buffer.byteLength(formatAgentScriptsFile(...)) > 1_000_000` before it
  writes. `badFile(kind)` returns the literal text for the first three rows and, for the last four, a
  `formatAgentScriptsFile` text whose entry has another `sha256`, an extra key `note`, a second entry with the same
  name and version, or a second enabled entry with version 2. `AGENT_SCRIPT_SOURCES` is
  `[path.join(MODULE_ROOT, 'server', 'agentScripts.ts')]` (Task 3 adds `agentScriptTools.ts`).
  `REMOVAL_PATTERNS` are built from joined strings so this test file does not match itself: a call of `unlink`, `rm`,
  `rmdir`, `rename` or `truncate` (each optionally with `Sync`, followed by `(`), an import of `trash`, and the array
  removals `.splice(`, `.pop(` and `.shift(`.
- [ ] **Step 2: Run to verify they fail.** Run `npx vitest run tests/unit/agentScripts.test.js`. Expected: FAIL
  (`server/agentScripts.ts` does not exist).
- [ ] **Step 3: Implement** `server/agentScripts.ts` as pinned. The file comment states the format, the caps, the
  no-removal rule, the overwrite-only write and its residual lstat-then-write gap, and that the hash lives in the same
  file as the code, so it catches a change that did not come through `save_script` (a hand edit, a torn write), not a
  local process that rewrites both.
- [ ] **Step 4: Run to verify they pass.** Run `npx vitest run tests/unit/agentScripts.test.js
  tests/unit/noPermanentDelete.test.js && npm run typecheck && npm run eslint`. Expected: PASS, exit 0.
- [ ] **Step 5: Commit.**

```bash
git add server/agentScripts.ts tests/unit/agentScripts.test.js
git commit -m "feat(sidecar): the agent script store with versions, disable and no removal"
```

---

### Task 3: `save_script`, `disable_script` and the saved-tool call route

Agent: `wiretap:wiretap-coder` (buddy-checked). The design makes the two tools sidecar built-ins like the backup tools,
gates `save_script` on the GM endpoint's reported `allowAgentScripts`, leaves `disable_script` ungated, and sends each
call of a saved tool's enabled version to the routed GM client; this task builds those three pieces in one module and
the two router changes they need. Load `wiretap:wiretap-codebase-core`, `wiretap:wiretap-mcp-bridge` (read
`references/bridge-pieces.md` before changing `server/endpoints.ts`), `wiretap:wiretap-mcp-sessions`,
`wiretap:wiretap-backups` (`server/backupTools.ts` is the pattern: a fixed tool reading `bridge.snapshot` and judging
a gate with `gateDenial`) and `wiretap:wiretap-build-test`.

**Files:**
- Create: `server/agentScriptTools.ts`
- Modify: `server/endpoints.ts` (`InvokeOptions` near line 76 gains `dom?: boolean`; `pick` near line 919 defaults its
  `dom` parameter to `options.dom === true`; `dispatch` near line 958 uses `listed?.requires === 'dom' || options.dom
  === true`; `noEndpoint` near line 747 and `toolReplyWaitMs` near line 308 become exported), `server/mcp.ts` (the
  `ToolRegistration` interface near line 57 gains `requiresUserInteraction?: true`; nothing else in this task)
- Test: `tests/unit/agentScriptTools.test.js` (new), `tests/unit/endpoints.test.js`, `tests/unit/agentScripts.test.js`
  (`AGENT_SCRIPT_SOURCES` gains `server/agentScriptTools.ts`)

**Interfaces:**
- Consumes: Task 2's `createAgentScriptStore`, `AgentScriptStore`, `AgentScriptListing`, `AGENT_SCRIPT_PREFIX`; Task 1's
  `OP_RUN_AGENT_SCRIPT`, `AGENT_SCRIPT_HASH_MISMATCH`; `BridgeError`, `EndpointKind`, `EndpointSnapshot`,
  `InvokeOptions` (`server/endpoints.ts`); `gateDenial` (`shared/gates.js`); `TOOL_GONE`, `GATE_DENIED` (`shared/protocol.js`);
  `ToolRegistration` (`server/mcp.ts`); `failureResult`, `ToolHandler` (`server/resultBudget.ts`); `RegistryTool`;
  `sha256Hex`. Neither registration sets `budgetBytes`: the acks are held to 256 bytes by
  their own shape and tested.
- Produces (`server/agentScriptTools.ts`):
  - `SAVE_SCRIPT_TOOL = 'save_script'`, `DISABLE_SCRIPT_TOOL = 'disable_script'`, `SAVE_SCRIPT_DESCRIPTION`,
    `DISABLE_SCRIPT_DESCRIPTION` (texts below).
  - `export interface AgentScriptBridge { invoke(op: string, params: object, options?: InvokeOptions):
    Promise<unknown>; snapshot(options?: InvokeOptions): EndpointSnapshot | undefined }`.
  - `export interface AgentScriptTools { fixed(endpoint?: EndpointKind): ToolRegistration[]; listed(endpoint?:
    EndpointKind): RegistryTool[]; handler(tool: RegistryTool, endpoint?: EndpointKind): ToolHandler<Record<string,
    unknown>> }` and `export function createAgentScriptTools(deps: { bridge: AgentScriptBridge; store:
    AgentScriptStore; log?: (line: string) => void }): AgentScriptTools`.
- Produces (`server/endpoints.ts`): `InvokeOptions.dom`; `export function noEndpoint(kind?: EndpointKind, dom?:
  boolean): BridgeError`; `export function toolReplyWaitMs(listed: RegistryTool, args: Record<string, unknown>):
  number` (bodies unchanged).

**Rules this task pins:**
- `fixed(endpoint)` returns, in order, `save_script` then `disable_script`, each built for that endpoint kind.
- `save_script`: description, exact (`SAVE_SCRIPT_DESCRIPTION`): `Save Foundry client code as the tool agent__<name>
  (a new version if it exists). The human sees the code. Needs allowAgentScripts.` `requiresUserInteraction: true`.
  Input shape: `name: z.string().min(1).max(43).describe('Short name; the tool is agent__<name>.')`, `description:
  z.string().min(1).max(240)`, `inputSchema: z.record(z.string(), z.unknown()).describe('JSON Schema of the
  arguments.')`, `code: z.string().min(1).describe('Body of an async function (ctx, args).')`, `requires:
  z.enum(['api', 'dom'])`, `mutates: z.boolean()`, `gate: z.string().max(64).optional()`, `budgetBytes:
  z.number().int().min(1).max(16000).optional()`.
  Order: `bridge.snapshot(route)` undefined → `throw noEndpoint(endpoint)`; `gateDenial(snapshot.gateState,
  'allowAgentScripts')` not null → `new BridgeError(GATE_DENIED, denial.message)`; then
  `store.save({ name: AGENT_SCRIPT_PREFIX + args.name, ... })`; a `StoreFailure` becomes `new BridgeError(code,
  message)`; success answers the text `JSON.stringify({ ok: true, name, version })`. Every failure is answered with
  `failureResult(cause)` (`<code>: <message>`).
- `disable_script`: description, exact (`DISABLE_SCRIPT_DESCRIPTION`): `Turn off the saved tool agent__<name>; it
  disappears. Works with every gate closed; saving its code again makes a new version.` Input shape: `name:
  z.string().min(1).max(43).describe('Short name; the tool is agent__<name>.')`. No user-interaction flag, no gate.
  Order: snapshot undefined → `noEndpoint(endpoint)`; then
  `store.disable(AGENT_SCRIPT_PREFIX + args.name)`; success text `JSON.stringify({ ok: true, name, disabled })`.
- `route` for an endpoint kind is `endpoint === undefined ? {} : { endpoint }`.
- `listed(endpoint)` returns `store.listed()`'s tools whose `requires` can be routed now: those for which
  `bridge.snapshot({ ...route, dom: entry.requires === 'dom' })` is defined (the same routing rule as registry
  scripts: `dom` only on a `dom: true` endpoint of the agent kind, or of the session's restricted kind).
- `handler(tool, endpoint)` (the arguments reach it already validated by the SDK against the listed shape, S4):
  1. `found = store.find(tool.name)`; missing, or `found.tool.signature !== tool.signature` → `TOOL_GONE` `The saved
     script was disabled or replaced; list the tools again.` Nothing is sent.
  2. `sha256Hex(found.entry.code) !== found.entry.sha256` → `AGENT_SCRIPT_HASH_MISMATCH` `The saved code does not match
     its sha256; it is not run.` and the line `Wiretap sidecar | agent script <name> version <version> does not match
     its sha256; the call was refused`. Nothing is sent.
  3. `result = await bridge.invoke(OP_RUN_AGENT_SCRIPT, { name, version: found.entry.version, sha256:
     found.entry.sha256, code: found.entry.code, definition: found.definition, args }, { ...route, dom:
     found.entry.requires === 'dom', replyWaitMs: toolReplyWaitMs(found.tool, args) })`.
  4. The answer is one text item: a string result as is, anything else `JSON.stringify(result ?? null)`. A throw →
     `failureResult(cause)`. The result enforcer is applied by the caller (Task 4) with `tool.budgetBytes`.
  A call already sent finishes after a disable or a new save: the store is read once, before the send.

- [ ] **Step 1: Write the failing tests.** `tests/unit/agentScriptTools.test.js` (`// @vitest-environment node`) uses
  the real store over `scratchRoot('agent-script-tools')` and a fake bridge: `snapshot: vi.fn((options) => (options.dom
  && !domConnected ? undefined : snap))` with `snap = { socketId: 's1', gateState: { ...closedGateState(),
  allowAgentScripts: true }, settings: defaultBridgeSettings(), skillsPushed: true }` and `invoke: vi.fn(async () =>
  ({ doubled: 4 }))`. `saveArgs(overrides)` is `{ name: 'double', description: 'Double a number.', inputSchema: { type:
  'object', properties: { n: { type: 'number' } }, required: ['n'], additionalProperties: false }, code: 'return
  args.n * 2; // MARKER_CODE_TEXT', requires: 'api', mutates: false, ...overrides }`; `text(result)` is
  `result.content[0].text`; `byName(tools, name)` finds a registration.

```js
it('defines save_script with the user-interaction flag and disable_script without it', () => {
   const [save, disable] = tools.fixed();
   expect([save.name, disable.name]).toEqual(['save_script', 'disable_script']);
   expect(save.requiresUserInteraction).toBe(true);
   expect(disable.requiresUserInteraction).toBeUndefined();
   expect(save.description).toBe(SAVE_SCRIPT_DESCRIPTION);
   expect(disable.description).toBe(DISABLE_SCRIPT_DESCRIPTION);
   expect(save.description.length).toBeLessThanOrEqual(160);
   expect(disable.description.length).toBeLessThanOrEqual(160);
   expect(Object.keys(save.inputSchema).sort())
      .toEqual(['budgetBytes', 'code', 'description', 'gate', 'inputSchema', 'mutates', 'name', 'requires']);
   expect(Object.keys(disable.inputSchema)).toEqual(['name']);
});

it('saves through the store and acks the name and version only', async () => {
   const result = await save(saveArgs());
   expect(JSON.parse(text(result))).toEqual({ ok: true, name: 'agent__double', version: 1 });
   expect(Buffer.byteLength(text(result))).toBeLessThanOrEqual(256);
   expect(text(result)).not.toContain('MARKER_CODE_TEXT');
   expect(text(result)).not.toContain(store.find('agent__double').entry.sha256);
});

it('refuses save_script while the endpoint reports allowAgentScripts closed, in at most 256 bytes', async () => {
   snap.gateState = closedGateState();
   const result = await save(saveArgs());
   expect(result.isError).toBe(true);
   expect(text(result).startsWith('GATE_DENIED: ')).toBe(true);
   expect(Buffer.byteLength(text(result))).toBeLessThanOrEqual(256);
   expect(fs.existsSync(store.file)).toBe(false);
});

it('answers NO_ENDPOINT for both tools when no GM endpoint is connected', async () => {
   bridge.snapshot.mockReturnValue(undefined);
   expect(text(await save(saveArgs())).startsWith('NO_ENDPOINT: ')).toBe(true);
   expect(text(await disable({ name: 'double' })).startsWith('NO_ENDPOINT: ')).toBe(true);
});

it('disables whatever the gate says', async () => {
   await save(saveArgs());
   snap.gateState = closedGateState();
   expect(JSON.parse(text(await disable({ name: 'double' })))).toEqual({ ok: true, name: 'agent__double', disabled: 1 });
   expect(tools.listed()).toEqual([]);
});

it('names what to change in a refused save and never quotes the code', async () => {
   for (const args of [saveArgs({ code: '// MARKER_CODE_TEXT ' + '€'.repeat(2667) }), saveArgs({ name: 'Bad' })]) {
      const result = await save(args);
      expect(result.isError).toBe(true);
      expect(Buffer.byteLength(text(result))).toBeLessThanOrEqual(256);
      expect(text(result)).not.toContain('MARKER_CODE_TEXT');
   }
});

it('lists an enabled script only while its requires can be routed', async () => {
   await save(saveArgs({ name: 'on_api' }));
   await save(saveArgs({ name: 'on_dom', requires: 'dom' }));
   domConnected = false;
   expect(tools.listed().map((tool) => tool.name)).toEqual(['agent__on_api']);
   expect(bridge.snapshot).toHaveBeenCalledWith({ dom: true });
   tools.listed('human');
   expect(bridge.snapshot).toHaveBeenCalledWith({ endpoint: 'human', dom: false });
   domConnected = true;
   expect(tools.listed().map((tool) => tool.name)).toEqual(['agent__on_api', 'agent__on_dom']);
});

it('sends the code, hash, definition and arguments of the enabled version to the routed endpoint', async () => {
   await save(saveArgs());
   const listing = store.find('agent__double');
   const result = await tools.handler(listing.tool, 'human')({ n: 2 });
   expect(bridge.invoke).toHaveBeenCalledWith(OP_RUN_AGENT_SCRIPT, {
      name: 'agent__double',
      version: 1,
      sha256: listing.entry.sha256,
      code: listing.entry.code,
      definition: listing.definition,
      args: { n: 2 },
   }, {
      endpoint: 'human',
      dom: false,
      replyWaitMs: 10_000,
   });
   expect(text(result)).toBe('{"doubled":4}');
});

it('refuses a call of a disabled or replaced version without sending', async () => {
   await save(saveArgs());
   const first = store.find('agent__double').tool;
   await save(saveArgs({ code: 'return args.n * 3;' }));
   expect(text(await tools.handler(first)({ n: 1 }))).toBe(
      'TOOL_GONE: The saved script was disabled or replaced; list the tools again.',
   );
   const second = store.find('agent__double').tool;
   await disable({ name: 'double' });
   expect(text(await tools.handler(second)({ n: 1 })).startsWith('TOOL_GONE: ')).toBe(true);
   expect(bridge.invoke).not.toHaveBeenCalled();
});

it('refuses a call whose stored code no longer matches its sha256, without sending', async () => {
   await save(saveArgs());
   const listing = store.find('agent__double');
   const tampered = createAgentScriptTools({
      bridge,
      log,
      store: { ...store, find: () => ({ ...listing, entry: { ...listing.entry, code: 'return 0;' } }) },
   });
   expect(text(await tampered.handler(listing.tool)({ n: 1 }))).toBe(
      'AGENT_SCRIPT_HASH_MISMATCH: The saved code does not match its sha256; it is not run.',
   );
   expect(bridge.invoke).not.toHaveBeenCalled();
   expect(lines.some((line) => line.includes('does not match its sha256; the call was refused'))).toBe(true);
});

it('waits timeoutMs plus 2 s for a script that declares and sets timeoutMs', async () => {
   await save(saveArgs({ inputSchema: { type: 'object', properties: { timeoutMs: { type: 'integer', minimum: 1, maximum: 60000 } } } }));
   await tools.handler(store.find('agent__double').tool)({ timeoutMs: 5000 });
   expect(bridge.invoke.mock.calls[0][2].replyWaitMs).toBe(7000);
});

it('lets a call already sent finish after a disable', async () => {
   await save(saveArgs());
   let answer;
   bridge.invoke.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
   const pending = tools.handler(store.find('agent__double').tool)({ n: 2 });
   await disable({ name: 'double' });
   answer({ doubled: 4 });
   expect(text(await pending)).toBe('{"doubled":4}');
});
```

  `save(args)` and `disable(args)` call `byName(tools.fixed(), name).handler(args)`. In `tests/unit/endpoints.test.js`
  add, with the file's existing router helpers:

```js
it('gives the snapshot of a DOM-capable agent endpoint only when dom is set', () => {
   // a human endpoint with dom: true and an agent endpoint with dom: false are registered
   expect(router.snapshot({ dom: true })).toBeUndefined();
   // an agent endpoint with dom: true registers as 'a2'
   expect(router.snapshot({ dom: true }).socketId).toBe('a2');
   expect(router.snapshot({ endpoint: 'human', dom: true }).socketId).toBe('h1');
});

it('routes a plain invoke with dom set to a DOM-capable agent endpoint, or names the DOM requirement', async () => {
   await expect(router.invoke('runAgentScript', {}, { dom: true })).rejects.toMatchObject({
      code: 'NO_ENDPOINT',
      message: expect.stringContaining("No DOM-capable 'agent' GM endpoint is connected"),
   });
});
```

- [ ] **Step 2: Run to verify they fail.** Run `npx vitest run tests/unit/agentScriptTools.test.js
  tests/unit/endpoints.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `server/agentScriptTools.ts` and the `endpoints.ts` and `mcp.ts` type changes as pinned.
- [ ] **Step 4: Run to verify they pass.** Run `npm test && npm run typecheck && npm run eslint`. Expected: PASS, exit 0.
- [ ] **Step 5: Commit.**

```bash
git add server/agentScriptTools.ts server/endpoints.ts server/mcp.ts tests/unit/agentScriptTools.test.js \
   tests/unit/endpoints.test.js tests/unit/agentScripts.test.js
git commit -m "feat(mcp): save_script, disable_script and the saved-tool call route"
```

---

### Task 4: The two tools and the saved tools in every MCP session

Agent: `wiretap:wiretap-coder` (buddy-checked). The design lists `save_script` and `disable_script` in every session
(`save_script` with the user-interaction meta entry, S2) and merges the store's enabled entries into each session's
registry tool sync, so a save or a disable reaches every session through the existing `tools/list_changed` debouncer;
this task wires Tasks 2 and 3 into `server/mcp.ts` and the composition, reserves the two names, and brings the tests
that pin exact tool lists up to date. Load `wiretap:wiretap-codebase-core`, `wiretap:wiretap-mcp-sessions`
(`buildServer`, `syncRegistryTools`, `fixedNames`, `WIRETAP_INSTRUCTIONS`; read its `references/tests.md`),
`wiretap:wiretap-mcp-bridge`, `wiretap:wiretap-scripts` (the user-facing skill rules) and `wiretap:wiretap-build-test`
(read `references/context-budget-test.md` before touching the context-budget harness). This task reads many test
files: change only the lines named here and the exact name lists a failing run points to.

**Files:**
- Modify: `server/mcp.ts` (`McpServerOptions`, `buildServer`, `syncRegistryTools` and its three call sites near lines
  861, 940 and 975, `createSession`, `startMcpServer` and its `close`, `WIRETAP_INSTRUCTIONS` and its comment),
  `server/server.ts` (the `options` parameter of `createWiretapServer` and the `startMcpServer` call),
  `shared/scripts.js` (`RESERVED_SCRIPT_NAMES` near line 149), `skills/wiretap/SKILL.md`
- Test: `tests/integration/userInteractionMeta.test.js` (one new case), `tests/unit/shippedSkill.test.js` (the line
  cap), `tests/unit/scripts.test.js` (the `RESERVED_SCRIPT_NAMES` list), `tests/unit/contextBudget.test.js` (the
  listed-names array near line 120), `tests/unit/contextBudgetHarness.js` (store roots, the fake GM's gate, two
  fixtures), `tests/integration/mcpHarness.js` (store roots), `tests/integration/mcpSessions.test.js` and
  `tests/integration/resultHandles.test.js` (store roots), and every exact tool-name list in
  `tests/integration/mcpSessions.test.js`, `tests/integration/scriptRegistry.test.js`,
  `tests/integration/mcpHardening.test.js` and `tests/integration/readTools.test.js`

**Interfaces:**
- Consumes: Task 2's `createAgentScriptStore`, `AgentScriptStoreOptions`; Task 3's `createAgentScriptTools`,
  `AgentScriptTools`, `ToolRegistration.requiresUserInteraction`; `USER_INTERACTION_META_KEY`; `withResultBudget`;
  `scratchRoot(prefix)` (`tests/unit/backupTestHelpers.js`); `closedGateState()`.
- Produces: `McpServerOptions.agentScripts?: AgentScriptStoreOptions`; `createWiretapServer(port, mcpPort, mode,
  options: { backups?; skills?; agentScripts?: AgentScriptStoreOptions })`; `RESERVED_SCRIPT_NAMES` ending
  `'delete_backup', 'save_script', 'disable_script'`; the harness option `createHarness().start({ agentScripts })` and
  reader `agentScriptsRoot()` (`tests/integration/mcpHarness.js`), used by Task 6.

**Rules this task pins:**
- `startMcpServer` builds one store `createAgentScriptStore({ log, ...options.agentScripts })` and one
  `createAgentScriptTools({ bridge, store, log })`. After the debouncer exists it subscribes `() => { if (manager.size()
  > 0) { debouncer.trigger(); } }` to the store; `close()` unsubscribes it with the bridge listener.
- `buildServer(bridge, store, skillTool, backupTools, agentTools, extraTools, instructions, ownerKey, ownerLive,
  logDropped, logPaths)`: the list is `read_handle`, `read_skill`, the four backup tools, `save_script`,
  `disable_script`, the extra tools. A registration with `requiresUserInteraction: true` is registered with `_meta: {
  [USER_INTERACTION_META_KEY]: true }`; no other fixed tool has a `_meta`. `createSession` passes
  `agentTools.fixed(endpoint)`.
- `syncRegistryTools(session, wanted, saved)`: `wanted` (`bridge.tools(...)`) first, then `saved`
  (`agentTools.listed(session.endpoint)`), through the same first-name-wins map and the same two skip lines. A saved tool
  is registered with its description, `argumentSchema(tool)`, `annotations: { readOnlyHint: !tool.mutates }`, no
  `_meta`, and the handler `withResultBudget(agentTools.handler(tool, session.endpoint), { store, ownerKey: session.id,
  ownerLive, toolName: tool.name, budgetBytes: tool.budgetBytes, log: logDroppedFields })`. Change detection by
  `signature` is unchanged. All three call sites pass both lists.
- `WIRETAP_INSTRUCTIONS`, exact: `Wiretap connects this session to the live Foundry VTT world through a GM browser. A
  result over the size cap comes back as a handle: page it with mcp__wiretap__read_handle (offset and length, or paths
  into the stored JSON). The backup tools, the guide reader, save_script and disable_script run in this sidecar; every
  other tool is a script the GM client registers or an agent saved, and those can appear or vanish while the session
  runs (the server sends tools/list_changed).` Its comment says the same and still notes it holds no "skill".
- `createWiretapServer` passes `{ backups: options.backups, agentScripts: options.agentScripts }` to `startMcpServer`.
- `skills/wiretap/SKILL.md` gains one bullet after "Backups." of at most 3 lines, text: `- **Save a script.** Code you
  would send twice: mcp__wiretap__save_script (name, description, inputSchema, code: the body of an async function of
  ctx and args, requires, mutates) makes the tool agent__<name>; saving again makes a new version. Needs
  allowAgentScripts; the human sees the code. mcp__wiretap__disable_script (name) turns one off.` with the tool names
  and argument names in backticks, wrapped at 120 columns. Never write `mcp__wiretap__agent__` (the skill test reads it
  as a tool that does not exist). `tests/unit/shippedSkill.test.js` raises its cap from 82 to the file's new line count,
  at most 85.
- Test helpers: `mcpHarness.start` takes `agentScripts` (default `{ root: scratchRoot('agent-scripts-harness') }`) for
  its `startMcpServer` and passes `{ agentScripts: { root: scratchRoot('agent-scripts-sidecar') }, ...serverOptions }`
  to `createWiretapServer`; `agentScriptsRoot()` returns the first root. `contextBudgetHarness.js` `startHarness`,
  `mcpSessions.test.js` and `resultHandles.test.js` give each `startMcpServer` and `createWiretapServer` they call a
  fresh `scratchRoot` the same way, so no test reads or writes the module's real `.wiretap/agent-scripts.json`. The
  context-budget harness's fake GM reports `allowAgentScripts: true` in its gate state, and `FIXTURES` gains
  `save_script` (label `save ack`, budget `ACK_MAX_BYTES`: saves `{ name: 'budget_probe', description: 'Budget probe.',
  inputSchema: { type: 'object', properties: {} }, code: 'return null;', requires: 'api', mutates: false }`, disables it
  again so no saved tool stays listed, and returns the save result) and `disable_script` (label `disable ack`, budget
  `ACK_MAX_BYTES`: saves the same script and returns the disable result).
- Exact tool-name lists in the four integration files gain `'save_script'` and `'disable_script'` (after
  `'delete_backup'` in a listing-order list, in sorted place in a sorted list); in `mcpHardening.test.js` the length
  near line 581 becomes `count + 8` and the comment above it names `read_handle`, `read_skill`, the four backup tools,
  `save_script` and `disable_script`. Assertions built from `RESERVED_SCRIPT_NAMES` follow on their own.

- [ ] **Step 1: Write the failing tests.** In `tests/integration/userInteractionMeta.test.js` add:

```js
it('lists save_script with the meta entry, and disable_script and a saved tool without one', async () => {
   harness = createHarness();
   await harness.start();
   const gm = await harness.connectGm();
   await gm.pushGates({ ...closedGateState(), allowAgentScripts: true });
   const { client } = await harness.connectClient();
   await client.callTool({
      name: 'save_script',
      arguments: {
         name: 'probe',
         description: 'Probe.',
         inputSchema: { type: 'object', properties: {} },
         code: 'return 1;',
         requires: 'api',
         mutates: false,
      },
   });
   await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('agent__probe');
   const { tools } = await client.listTools();
   const listed = (name) => tools.find((tool) => tool.name === name);
   expect(listed('save_script')._meta).toEqual({ 'anthropic/requiresUserInteraction': true });
   expect(listed('disable_script')._meta).toBeUndefined();
   expect(listed('agent__probe')._meta).toBeUndefined();
   expect(listed('agent__probe').annotations).toEqual({ readOnlyHint: true });
});
```

  `tests/unit/scripts.test.js`: the `RESERVED_SCRIPT_NAMES` list ends `'delete_backup', 'save_script',
  'disable_script'`. `tests/unit/contextBudget.test.js`: add both names to the listed-names array. Update the four
  integration files' exact lists and the harness roots as pinned.
- [ ] **Step 2: Run to verify they fail.** Run `npx vitest run tests/integration/userInteractionMeta.test.js
  tests/unit/scripts.test.js tests/unit/contextBudget.test.js`. Expected: FAIL (the tools are not registered).
- [ ] **Step 3: Implement** the `mcp.ts`, `server.ts`, `shared/scripts.js` and `SKILL.md` changes and the harness
  changes as pinned.
- [ ] **Step 4: Run to verify they pass.** Run `npm test && npm run typecheck && npm run eslint`. Expected: PASS, exit
  0; the context-budget test reports both definitions within 800 B and both acks within 256 B. Record the two listed
  definition sizes that `npx tsx tests/measure/measureContext.mjs` prints, for the docs task. If `save_script`'s listed
  definition is over 800 B, drop the `describe` of `inputSchema`, then of `code`, then shorten its description, and
  report what was cut; no other change to the pinned shape.
- [ ] **Step 5: Commit.**

```bash
git add server/mcp.ts server/server.ts shared/scripts.js skills/wiretap/SKILL.md tests/unit/shippedSkill.test.js \
   tests/unit/scripts.test.js tests/unit/contextBudget.test.js tests/unit/contextBudgetHarness.js \
   tests/integration/mcpHarness.js tests/integration/userInteractionMeta.test.js \
   tests/integration/mcpSessions.test.js tests/integration/resultHandles.test.js \
   tests/integration/scriptRegistry.test.js tests/integration/mcpHardening.test.js tests/integration/readTools.test.js
git commit -m "feat(mcp): list save_script, disable_script and the saved tools in every session"
```

---

### Task 5: The client runs a saved script

Agent: `wiretap:foundry-module-dev` (buddy-checked). The design has the GM client that receives a saved script check
`allowAgentScripts` in its own settings (S1), recompute the code's SHA-256 (S3), and run the code as the body of a
`foundry.utils.AsyncFunction` inside the existing `callTool` runtime (argument validation S4, the entry's own gate,
concurrency, timeout, wire limit); this task builds that op handler and wires it into the client bridge. Load
`wiretap:wiretap-codebase-core`, `wiretap:wiretap-client`, `wiretap:wiretap-scripts` (`callTool.js`, `registry.js`,
`ctx.js`), `wiretap:wiretap-mcp-bridge` (`src/bridge/foundryBridge.js`, the op table), `wiretap:wiretap-build-test`
and `foundry-vtt:foundry-vtt`. `foundry.utils.AsyncFunction` is `(async function() {}).constructor` (Foundry source
`common/utils/_module.mjs` line 20; `client/documents/macro.mjs` line 146 runs script macros with it).

**Files:**
- Create: `src/bridge/scripts/agentScript.js`
- Modify: `src/bridge/scripts/callTool.js` (`CallToolOptions` gains `slots`; the local `running` counter near line 59
  becomes `slots.running`), `src/bridge/scripts/registry.js` (the `source` typedef and JSDoc of `register` name
  `'agent'`), `src/bridge/foundryBridge.js` (the op table near line 200 and its comment; the JSDoc that lists the ops)
- Test: `tests/unit/agentScript.test.js` (new), `tests/unit/callTool.test.js` (one new case),
  `tests/unit/foundryBridge.scripts.test.js` (one new case)

**Interfaces:**
- Consumes: Task 1's `OP_RUN_AGENT_SCRIPT`, `AGENT_SCRIPT_HASH_MISMATCH`, `AGENT_SCRIPT_INVALID`, `RunAgentScriptParams`
  and the accepted `'agent'` source; `createCallTool`, `SCRIPT_TIMEOUT_MS` (`callTool.js`); `createScriptRegistry`,
  `ScriptError` (`registry.js`); `requireGate(name)` (`src/bridge/gates.js`); `sha256Hex` (`$shared/skills.js`);
  `cleanForLog` (`$shared/logText.js`); `truncateUtf8` (`$shared/utf8.js`); `ERROR_MESSAGE_MAX_BYTES` (`core.js`);
  `GATE_DENIED`, `OP_FAILED` (`$shared/protocol.js`).
- Produces:
  - `callTool.js`: `@typedef {object} CallSlots` with `@property {number} running` (the handlers running now, shared by
    every op handler given the same object); `createCallTool({ registry, timeoutMs = SCRIPT_TIMEOUT_MS, slots = {
    running: 0 } })`.
  - `agentScript.js`: `export function createRunAgentScript({ log, slots, timeoutMs = SCRIPT_TIMEOUT_MS })` returning
    `(params: unknown) => Promise<unknown>`, the `runAgentScript` op handler.

**Rules this task pins:**
- `runAgentScript(params)`, in this order (a denied call learns nothing about what follows):
  1. Shape: an object with `name` a string, `version` a positive safe integer, `sha256` matching `/^[0-9a-f]{64}$/`,
     `code` a string, `definition` a non-null object whose `name` equals `name`, `args` a non-null non-array object;
     else `ScriptError(OP_FAILED, 'runAgentScript needs { name, version, sha256, code, definition, args }.')`.
  2. `requireGate('allowAgentScripts')` not null → `ScriptError(GATE_DENIED, denial.message)` (S1, read from this
     client's own `game.settings` at call time).
  3. `sha256Hex(code) !== sha256` → `ScriptError(AGENT_SCRIPT_HASH_MISMATCH, 'The received code does not match its
     sha256; it is not run.')` (S3).
  4. Compile `new foundry.utils.AsyncFunction('ctx', 'args', code)`; a throw →
     `ScriptError(AGENT_SCRIPT_INVALID, 'The saved code does not compile; save a corrected version.')`. The engine's
     message is never used: a syntax error message can quote the code.
  5. A fresh `registry = createScriptRegistry({ log })`; `registry.register(definition, (callArgs, ctx) => compiled(ctx,
     callArgs), 'agent')`; a refusal → `ScriptError(AGENT_SCRIPT_INVALID, truncateUtf8('The saved definition is
     refused: ' + cleanForLog(reason, 200), ERROR_MESSAGE_MAX_BYTES))`.
  6. `return createCallTool({ registry, timeoutMs, slots })({ name, arguments: args })`: the entry's own `gate`,
     argument validation, `SCRIPT_BUSY`, the timeout (`timeoutMs` of a schema that declares it), `RESULT_INVALID` and
     `RESULT_TOO_LARGE` are exactly those of every script.
- The code runs as `compiled(ctx, args)`: `ctx` is the frozen context `callTool` builds (`core`, `shape`, `signal`,
  `log`, and `dom` for `requires: 'dom'`), `args` the validated arguments.
- `foundryBridge.js`: one `/** @type {CallSlots} */ const slots = { running: 0 }` per `initFoundryBridge` call; the op
  table holds `[OP_CALL_TOOL]: createCallTool({ registry: scripts, slots })` and `[OP_RUN_AGENT_SCRIPT]:
  createRunAgentScript({ log: scripts.log, slots })`, so `SCRIPT_CONCURRENCY_MAX` (8) counts both ops.
- The file comment of `agentScript.js` states that the code arrives with each call from the sidecar's store, that the
  client keeps no copy, and that a saved script runs with the GM's authority (it can change any gate).

- [ ] **Step 1: Write the failing tests.** `tests/unit/agentScript.test.js` stubs `globalThis.game.settings.get` over a
  `stored` map as `tests/unit/callTool.test.js` lines 18-33 do, with `stored.allowAgentScripts = true`, and
  `globalThis.foundry = { utils: { AsyncFunction: (async function() {}).constructor } }`; `afterEach` deletes both and
  calls `vi.useRealTimers()`. `params(overrides)` returns `{ name: 'agent__double', version: 1, sha256:
  sha256Hex(CODE), code: CODE, definition: script('agent__double', { inputSchema: { type: 'object', properties: { n: {
  type: 'number' } }, required: ['n'], additionalProperties: false } }), args: { n: 2 }, ...overrides }` with `CODE =
  'return { doubled: args.n * 2, hasCore: typeof ctx.core.readDocument === "function" };'`; when `overrides.code` is
  given without `sha256`, `params` hashes that code. `failure(promise)` returns the rejection.

```js
it('runs the code as an async function of ctx and args and returns its result', async () => {
   await expect(run(params())).resolves.toEqual({ doubled: 4, hasCore: true });
});

it('refuses every call while allowAgentScripts is off in this client, before anything else is checked', async () => {
   stored.allowAgentScripts = false;
   const error = await failure(run(params({ sha256: '0'.repeat(64) })));
   expect(error).toBeInstanceOf(ScriptError);
   expect(error.code).toBe(GATE_DENIED);
   expect(error.message).toBe(gateDenial(closedGateState(), 'allowAgentScripts').message);
});

it('refuses code whose sha256 does not match, without running it', async () => {
   const ran = vi.fn();
   globalThis.ran = ran;
   const error = await failure(run(params({ code: 'globalThis.ran();', sha256: sha256Hex('return 1;') })));
   expect(error.code).toBe(AGENT_SCRIPT_HASH_MISMATCH);
   expect(ran).not.toHaveBeenCalled();
   delete globalThis.ran;
});

it('answers code that does not compile with a fixed text that never quotes the code', async () => {
   const error = await failure(run(params({ code: 'return MARKER_CODE_TEXT +;' })));
   expect(error.code).toBe(AGENT_SCRIPT_INVALID);
   expect(error.message).toBe('The saved code does not compile; save a corrected version.');
});

it('refuses a definition the registry refuses, and a malformed request', async () => {
   const refused = await failure(run(params({ definition: script('agent__double', { requires: 'none' }) })));
   expect(refused.code).toBe(AGENT_SCRIPT_INVALID);
   expect(refused.message.startsWith('The saved definition is refused: ')).toBe(true);
   for (const bad of [null, params({ version: 0 }), params({ sha256: 'ABC' }), params({ definition: script('agent__other') })]) {
      expect((await failure(run(bad))).code).toBe(OP_FAILED);
   }
});

it('validates the arguments against the saved schema before the code runs', async () => {
   const error = await failure(run(params({ args: { n: 'two' } })));
   expect(error.code).toBe('ARGS_INVALID');
});

it('judges the entry gate from this client', async () => {
   const gated = params({ definition: script('agent__double', { gate: 'allowDelete', inputSchema: { type: 'object', properties: {} } }), args: {} });
   expect((await failure(run(gated))).code).toBe(GATE_DENIED);
   stored.allowDelete = true;
   await expect(run(gated)).resolves.toEqual({ doubled: null, hasCore: true });
});

it('stops a script at 8 s unless it declares and sets timeoutMs', async () => {
   vi.useFakeTimers();
   const hanging = 'await new Promise(() => {});';
   const plain = run(params({ code: hanging, args: {}, definition: script('agent__double', { inputSchema: { type: 'object', properties: {} } }) }));
   const plainError = failure(plain);
   await vi.advanceTimersByTimeAsync(SCRIPT_TIMEOUT_MS);
   expect((await plainError).code).toBe('SCRIPT_TIMEOUT');
   const declared = script('agent__double', { inputSchema: { type: 'object', properties: { timeoutMs: { type: 'integer', minimum: 1, maximum: 60000 } } } });
   const long = failure(run(params({ code: hanging, args: { timeoutMs: 20000 }, definition: declared })));
   let settled = false;
   long.then(() => { settled = true; });
   await vi.advanceTimersByTimeAsync(SCRIPT_TIMEOUT_MS);
   expect(settled).toBe(false);
   await vi.advanceTimersByTimeAsync(12000);
   expect((await long).code).toBe('SCRIPT_TIMEOUT');
});

it('answers a thrown error and an unserializable result like any script', async () => {
   await expect(run(params({ code: 'throw new Error("boom");' }))).rejects.toThrow('boom');
   expect((await failure(run(params({ code: 'return 10n;' })))).code).toBe('RESULT_INVALID');
});

it('shares the concurrency slots with callTool', async () => {
   const slots = { running: getBudget('SCRIPT_CONCURRENCY_MAX').value };
   const busy = createRunAgentScript({ log: () => {}, slots });
   expect((await failure(busy(params()))).code).toBe('SCRIPT_BUSY');
   expect(slots.running).toBe(getBudget('SCRIPT_CONCURRENCY_MAX').value);
});

it('never puts the code in an error message', async () => {
   const marker = 'MARKER_CODE_TEXT';
   const cases = [
      params({ code: marker + ' +;' }),
      params({ code: '// ' + marker, sha256: '0'.repeat(64) }),
      params({ code: '// ' + marker, args: { n: 'x' } }),
   ];
   for (const call of cases) {
      expect((await failure(run(call))).message).not.toContain(marker);
   }
});
```

  `run` is `createRunAgentScript({ log: () => {}, slots: { running: 0 } })`, made in `beforeEach`. Wherever a case passes a
  `definition` whose schema has no `n`, the `CODE` result reads `args.n` as `undefined` and `doubled` is `NaN`, which
  serializes as `null` (the gate case above relies on it). In `tests/unit/callTool.test.js` add:

```js
it('counts the handlers of every op handler that shares its slots', async () => {
   const slots = { running: getBudget('SCRIPT_CONCURRENCY_MAX').value - 1 };
   const shared = createCallTool({ registry, slots });
   let release;
   registry.register(script('echo'), () => new Promise((resolve) => { release = resolve; }));
   const first = shared({ name: 'echo', arguments: { text: 'a' } });
   await vi.waitFor(() => expect(slots.running).toBe(getBudget('SCRIPT_CONCURRENCY_MAX').value));
   await expect(shared({ name: 'echo', arguments: { text: 'b' } })).rejects.toMatchObject({ code: SCRIPT_BUSY });
   release('done');
   await first;
   expect(slots.running).toBe(getBudget('SCRIPT_CONCURRENCY_MAX').value - 1);
});
```

  In `tests/unit/foundryBridge.scripts.test.js` add a case, with that file's fake socket and stubs (adding the
  `foundry.utils.AsyncFunction` stub and `allowAgentScripts: true` to its settings stub), that fires
  `BRIDGE_INVOKE` with `{ op: OP_RUN_AGENT_SCRIPT, params: <a valid request for code 'return 1;'>, requestId: 'r1' }` and
  expects the ack `{ ok: true, result: 1 }`, then sets `allowAgentScripts` false and expects the ack `{ ok: false,
  error: { code: GATE_DENIED, message: gateDenial(closedGateState(), 'allowAgentScripts').message } }`.
- [ ] **Step 2: Run to verify they fail.** Run `npx vitest run tests/unit/agentScript.test.js tests/unit/callTool.test.js
  tests/unit/foundryBridge.scripts.test.js`. Expected: FAIL (`agentScript.js` does not exist; `slots` is not read).
- [ ] **Step 3: Implement** `agentScript.js`, the `slots` option and the op table entry as pinned.
- [ ] **Step 4: Run to verify they pass.** Run `npm test && npm run typecheck && npm run eslint`. Expected: PASS, exit 0.
- [ ] **Step 5: Commit.**

```bash
git add src/bridge/scripts/agentScript.js src/bridge/scripts/callTool.js src/bridge/scripts/registry.js \
   src/bridge/foundryBridge.js tests/unit/agentScript.test.js tests/unit/callTool.test.js \
   tests/unit/foundryBridge.scripts.test.js
git commit -m "feat(client): run agent-saved scripts behind allowAgentScripts and their hash"
```

---

### Task 6: Saved scripts end to end through the sidecar

Agent: `wiretap:wiretap-coder`. The design's integration tests run a saved script through the real sidecar, MCP server,
Socket.IO bridge and SDK client: it appears through `list_changed` and runs, a closed gate refuses the save, a disable
removes it, and arguments that do not match the saved schema never leave the sidecar (S4); this task writes them,
with a fake GM that answers `runAgentScript` with the real client runner of Task 5.
Load `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test`, `wiretap:wiretap-mcp-sessions` (read its
`references/tests.md`) and `wiretap:wiretap-scripts`. Read `tests/integration/mcpHarness.js`,
`tests/integration/copyTools.test.js` (a fake GM whose answer runs real client code; the transport recorders) and
`tests/integration/userInteractionMeta.test.js` before writing. Change no product file; a product defect the tests
expose is reported, not fixed here.

**Files:**
- Create: `tests/integration/agentScripts.test.js`

**Interfaces:**
- Consumes: Task 4's `createHarness().start({ agentScripts })` and `agentScriptsRoot()`; `connectGm({ kind, dom,
  answer })` with `register` and `pushGates`; `connectClient()`; `toolNames(client)`; Task 5's
  `createRunAgentScript`; `OP_RUN_AGENT_SCRIPT`, `OP_CALL_TOOL`; `sha256Hex`; `closedGateState`; `script` and
  `registryPayload` (`tests/unit/scriptFixtures.js`).
- Produces: the test file only.

**Rules this task pins:**
- The fake GM's `answer(request)`: for `request.op === OP_RUN_AGENT_SCRIPT` it returns `{ ok: true, result: await
  runner(request.params) }`, or `{ ok: false, error: { code: cause.code ?? 'OP_FAILED', message: cause.message } }`
  when the runner throws; any other op answers `{ ok: true, result: 'done' }`. `runner` is `createRunAgentScript({
  log: () => {}, slots: { running: 0 } })`. `globalThis.game.settings.get` is stubbed over a `clientGates` map
  (`allowAgentScripts: true` unless a test changes it) and `globalThis.foundry = { utils: { AsyncFunction: (async
  function() {}).constructor } }`; both are removed in `afterEach`. Use the test environment and import aliases
  `copyTools.test.js` uses.
- The sidecar's gate view comes from `gm.pushGates({ ...closedGateState(), allowAgentScripts: true })` (or closed);
  the client's own view from `clientGates`. Every wait on a listing is `expect.poll(..., { timeout: 1000 })`.
- `SAVE` is `{ name: 'double', description: 'Double a number.', inputSchema: { type: 'object', properties: { n: {
  type: 'number' } }, required: ['n'], additionalProperties: false }, code: 'return { doubled: args.n * 2 }; //
  MARKER_CODE_TEXT', requires: 'api', mutates: false }`.

- [ ] **Step 1: Write the tests** in `tests/integration/agentScripts.test.js`:

```js
it('lists a saved script in every session through list_changed and runs it on the GM client', async () => {
   const a = await harness.connectClient();
   const b = await harness.connectClient();
   const saved = await a.client.callTool({ name: 'save_script', arguments: SAVE });
   expect(JSON.parse(saved.content[0].text)).toEqual({ ok: true, name: 'agent__double', version: 1 });
   for (const { client } of [a, b]) {
      await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('agent__double');
   }
   const result = await b.client.callTool({ name: 'agent__double', arguments: { n: 2 } });
   expect(result.content[0].text).toBe('{"doubled":4}');
   const sent = gm.invokes.filter((request) => request.op === OP_RUN_AGENT_SCRIPT);
   expect(sent).toHaveLength(1);
   expect(sent[0].params).toMatchObject({
      name: 'agent__double',
      version: 1,
      sha256: sha256Hex(SAVE.code),
      code: SAVE.code,
      args: { n: 2 },
   });
   expect(sent[0].params.definition).toMatchObject({ name: 'agent__double', version: '1.0.0' });
});

it('refuses save_script while the GM reports allowAgentScripts closed, in at most 256 bytes, and writes nothing', async () => {
   await gm.pushGates(closedGateState());
   const { client } = await harness.connectClient();
   const refused = await client.callTool({ name: 'save_script', arguments: SAVE });
   expect(refused.isError).toBe(true);
   expect(refused.content[0].text.startsWith('GATE_DENIED: ')).toBe(true);
   expect(Buffer.byteLength(refused.content[0].text)).toBeLessThanOrEqual(256);
   expect(fs.existsSync(path.join(harness.agentScriptsRoot(), '.wiretap', 'agent-scripts.json'))).toBe(false);
});

it('disables with every gate closed and the tool leaves every session', async () => {
   const a = await harness.connectClient();
   const b = await harness.connectClient();
   await a.client.callTool({ name: 'save_script', arguments: SAVE });
   await expect.poll(() => harness.toolNames(b.client), { timeout: 1000 }).toContain('agent__double');
   await gm.pushGates(closedGateState());
   const disabled = await a.client.callTool({ name: 'disable_script', arguments: { name: 'double' } });
   expect(JSON.parse(disabled.content[0].text)).toEqual({ ok: true, name: 'agent__double', disabled: 1 });
   for (const { client } of [a, b]) {
      await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).not.toContain('agent__double');
   }
});

it('refuses a saved call in the GM client while allowAgentScripts is off there', async () => {
   const { client } = await harness.connectClient();
   await client.callTool({ name: 'save_script', arguments: SAVE });
   await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('agent__double');
   clientGates.allowAgentScripts = false;
   const refused = await client.callTool({ name: 'agent__double', arguments: { n: 2 } });
   expect(refused.isError).toBe(true);
   expect(refused.content[0].text.startsWith('GATE_DENIED: ')).toBe(true);
});

it('refuses arguments that do not match the saved schema before anything is sent', async () => {
   const { client } = await harness.connectClient();
   await client.callTool({ name: 'save_script', arguments: SAVE });
   await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('agent__double');
   const outcome = await client.callTool({ name: 'agent__double', arguments: { n: 'two' } })
      .catch((cause) => ({ isError: true, cause }));
   expect(outcome.isError).toBe(true);
   expect(gm.invokes.some((request) => request.op === OP_RUN_AGENT_SCRIPT)).toBe(false);
});

it('never sends the saved code to an MCP client', async () => {
   const { client, received } = await recordedClient();
   await client.callTool({ name: 'save_script', arguments: SAVE });
   await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('agent__double');
   await client.callTool({ name: 'agent__double', arguments: { n: 2 } });
   await client.callTool({ name: 'save_script', arguments: { ...SAVE, name: 'Bad' } });
   await client.callTool({ name: 'disable_script', arguments: { name: 'double' } });
   expect(received.length).toBeGreaterThan(0);
   for (const message of received) {
      expect(JSON.stringify(message)).not.toContain('MARKER_CODE_TEXT');
   }
});

it('lists a dom script only while a DOM-capable agent endpoint is connected', async () => {
   const { client } = await harness.connectClient();
   await client.callTool({ name: 'save_script', arguments: { ...SAVE, name: 'on_dom', requires: 'dom' } });
   await client.callTool({ name: 'save_script', arguments: { ...SAVE, name: 'on_api' } });
   await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('agent__on_api');
   expect(await harness.toolNames(client)).not.toContain('agent__on_dom');
   const agent = await harness.connectGm({ kind: 'agent', dom: true, answer });
   await agent.register([script('probe_tool')]);
   await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('agent__on_dom');
});

it('replaces the old version with a new one in every session', async () => {
   const { client } = await harness.connectClient();
   await client.callTool({ name: 'save_script', arguments: SAVE });
   const second = await client.callTool({ name: 'save_script', arguments: { ...SAVE, code: 'return { tripled: args.n * 3 };' } });
   expect(JSON.parse(second.content[0].text)).toEqual({ ok: true, name: 'agent__double', version: 2 });
   await expect.poll(async () => (await client.callTool({ name: 'agent__double', arguments: { n: 2 } })).content[0].text,
      { timeout: 1000 }).toBe('{"tripled":6}');
   expect((await harness.toolNames(client)).filter((name) => name === 'agent__double')).toHaveLength(1);
});

it('finishes a call already sent after a disable', async () => {
   const { client } = await harness.connectClient();
   await client.callTool({ name: 'save_script', arguments: SAVE });
   await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('agent__double');
   hold = deferred();
   const pending = client.callTool({ name: 'agent__double', arguments: { n: 2 } });
   await expect.poll(() => gm.invokes.some((request) => request.op === OP_RUN_AGENT_SCRIPT), { timeout: 1000 }).toBe(true);
   await client.callTool({ name: 'disable_script', arguments: { name: 'double' } });
   hold.resolve();
   expect((await pending).content[0].text).toBe('{"doubled":4}');
});

it('skips a saved tool whose name a plugin tool already lists', async () => {
   await gm.pushGates({ ...closedGateState(), allowAgentScripts: true, allowedPluginModules: ['agent'] });
   await gm.register([script('agent__x', { moduleId: 'agent' })]);
   const { client } = await harness.connectClient();
   await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('agent__x');
   const saved = await client.callTool({ name: 'save_script', arguments: { ...SAVE, name: 'x' } });
   expect(JSON.parse(saved.content[0].text)).toEqual({ ok: true, name: 'agent__x', version: 1 });
   await expect.poll(() => logLines.some((line) => line.includes('skipped registry tool agent__x')), { timeout: 1000 }).toBe(true);
   await client.callTool({ name: 'agent__x', arguments: { text: 'hi' } });
   expect(gm.invokes.at(-1).op).toBe(OP_CALL_TOOL);
   expect(gm.invokes.some((request) => request.op === OP_RUN_AGENT_SCRIPT)).toBe(false);
});
```

  Setup: `beforeEach` makes `harness = createHarness()`, `await harness.start({ sessions: { log: (line) =>
  logLines.push(line) } })` (check in `mcpHarness.js` and `server/mcp.ts` which log sink receives the
  `skipped registry tool` line and pass the sink there), `gm = await harness.connectGm({ answer })`, `await
  gm.register([])` and `await gm.pushGates({ ...closedGateState(), allowAgentScripts: true })`; `afterEach` runs
  `harness.cleanup()`. `answer` awaits `hold?.promise` before running the runner, and `hold` is reset to `undefined`
  in `beforeEach`. `deferred()` returns `{ promise, resolve }`. `recordedClient()` connects a client whose transport
  `onmessage` is wrapped to push every message it receives into `received`, as `copyTools.test.js` does.
- [ ] **Step 2: Run them.** Run `npx vitest run tests/integration/agentScripts.test.js`. Expected: PASS, every case. A
  case that fails names a product defect or a wrong assumption here: find which by reading the code it calls, fix the
  test only when the test is wrong, otherwise stop and report the defect with the failing case.
- [ ] **Step 3: Run the whole suite.** Run `npm test && npm run typecheck && npm run eslint`. Expected: PASS, exit 0.
- [ ] **Step 4: Commit.**

```bash
git add tests/integration/agentScripts.test.js
git commit -m "test(integration): agent-saved scripts through the sidecar, the bridge and the SDK client"
```

---

### Task 7: Saved scripts on the live world

Agent: `wiretap:wiretap-coder`. The design's e2e test saves a script on the live `test-titan` world, calls it,
disables it and sees the tool disappear; this task writes it, with the gate refusals at both ends. It uses the shared
live Foundry, the sidecar ports and `dist/`: before starting, check that nothing listens on ports 30000 and 31416-31419
(`Get-NetTCPConnection -LocalPort 30000,31416,31417,31418,31419 -State Listen` returns nothing) and that no other e2e
run, this project's or titan's, is active; if one is, wait for it, never stop it. Load `wiretap:wiretap-codebase-core`,
`wiretap:wiretap-build-test` (read `references/e2e-tool-specs.md`) and `wiretap:wiretap-plugin-api` (the
`pluginTools.spec.js` pattern). Read `tests/e2e/pluginTools.spec.js`, `tests/e2e/gates.js` and
`tests/e2e/gateSidecar.mjs` before writing.

**Files:**
- Modify: `tests/e2e/gateSidecar.mjs` (the `createWiretapServer` call, line 13)
- Create: `tests/e2e/agentScripts.spec.js`

**Interfaces:**
- Consumes: Task 4's `createWiretapServer(..., { agentScripts: { root } })`; `startGateSidecar`, `stopSidecar`
  (`tests/e2e/sidecar.js`); `login` (`fixtures.js`); `recordGateSettings`, `restoreGateSettings`,
  `readSidecarGateState` (`tests/e2e/gates.js`); `teardownRecorded`, `settleRegistry`, `assertSettled`
  (`registry.js`); `E2E_MCP_PORT` (`ports.js`).
- Produces: the spec and the gate sidecar's per-launch store root.

**Rules this task pins:**
- `gateSidecar.mjs` passes `{ agentScripts: { root: path.join(MODULE_ROOT, 'test', 'tmp', 'e2e-agent-scripts-' +
  Date.now() + '-' + process.pid) } }`, with `MODULE_ROOT` resolved from `import.meta.url` two folders up, so every
  e2e launch starts with an empty store and never touches the module's real `.wiretap/agent-scripts.json`. A comment
  says so.
- The spec saves `agent__e2e_echo` with `{ name: 'e2e_echo', description: 'Echo a text and count the actors.',
  inputSchema: { type: 'object', properties: { text: { type: 'string', maxLength: 64 } }, required: ['text'],
  additionalProperties: false }, code: 'return { echo: args.text, actors: game.actors.size };', requires: 'api',
  mutates: false }`: it reads only, so the world needs no running-list entry.
- Gates are set with `page.evaluate(() => game.settings.set('wiretap', 'allowAgentScripts', <value>))` after
  `recordGateSettings(page)`, and the sidecar's view is awaited with `expect.poll(async () => (await
  readSidecarGateState()).allowAgentScripts, { timeout: 1000 })`. Every wait inside the loaded page or on the sidecar
  is at most 1000 ms.
- `beforeEach`: `login`, `restoreGateSettings`, `teardownRecorded`, `recordGateSettings`, gate set off, the SDK
  client connected to `http://127.0.0.1:<E2E_MCP_PORT>/mcp`. `afterEach`: the client closed, `restoreGateSettings`,
  `settleRegistry` and `assertSettled`, as `pluginTools.spec.js` does.

- [ ] **Step 1: Write the spec** `tests/e2e/agentScripts.spec.js`, one test:

```js
test('saves, calls and disables a script, behind the gate at both ends', async ({ page }) => {
   const refused = await callText('save_script', SAVE);
   expect(refused.isError).toBe(true);
   expect(refused.text.startsWith('GATE_DENIED: ')).toBe(true);

   await setAgentGate(page, true);
   const listedSave = (await client.listTools()).tools.find((tool) => tool.name === 'save_script');
   expect(listedSave._meta).toEqual({ 'anthropic/requiresUserInteraction': true });
   const saved = await callText('save_script', SAVE);
   expect(JSON.parse(saved.text)).toEqual({ ok: true, name: 'agent__e2e_echo', version: 1 });
   await expect.poll(toolNames, { timeout: POLL_MS }).toContain('agent__e2e_echo');
   const actors = await page.evaluate(() => game.actors.size);
   const called = await callText('agent__e2e_echo', { text: 'hello' });
   expect(JSON.parse(called.text)).toEqual({ echo: 'hello', actors });

   await setAgentGate(page, false);
   const blocked = await callText('agent__e2e_echo', { text: 'hello' });
   expect(blocked.isError).toBe(true);
   expect(blocked.text.startsWith('GATE_DENIED: ')).toBe(true);

   const disabled = await callText('disable_script', { name: 'e2e_echo' });
   expect(JSON.parse(disabled.text)).toEqual({ ok: true, name: 'agent__e2e_echo', disabled: 1 });
   await expect.poll(toolNames, { timeout: POLL_MS }).not.toContain('agent__e2e_echo');
});
```

  `callText`, `toolNames` and `POLL_MS` as in `pluginTools.spec.js`; `setAgentGate(page, value)` sets the setting and
  polls the sidecar's snapshot as pinned. The file header comment lists the cases.
- [ ] **Step 2: Run it.** Run `npx playwright test tests/e2e/agentScripts.spec.js` (headless; it builds and starts its
  own Foundry and sidecar). Expected: 1 passed, and the global teardown reports a clean census. A failure is diagnosed
  from the trace and the sidecar output before any change; a wait that needs more than 1000 ms is a defect to find.
- [ ] **Step 3: Run the e2e specs that share the gate sidecar.** Run `npx playwright test tests/e2e/gates.spec.js
  tests/e2e/pluginTools.spec.js`. Expected: all passed (the store root option changes their sidecar launch).
- [ ] **Step 4: Run the unit suite.** Run `npm test && npm run eslint`. Expected: PASS, exit 0.
- [ ] **Step 5: Commit.**

```bash
git add tests/e2e/gateSidecar.mjs tests/e2e/agentScripts.spec.js
git commit -m "test(e2e): save, call and disable an agent script on the live world"
```

---

### Task 8: Documentation and tracking files

Agent: `wiretap:wiretap-coder`. The design asks for a README section on agent-saved scripts, the gate text change, the
`docs/PROGRESS.md` entry and the tracking files; the project rules keep `docs/PLAN.md` forward-looking, so it changes
only where the owner's decision changed it (the gate covers saving and running; `disable_script` is ungated). Load
`wiretap:wiretap-codebase-core` (the documentation rules). Read the design
`docs/specs/2026-11-29-wiretap-m16-agent-saved-scripts-design.md`, `server/agentScripts.ts`,
`server/agentScriptTools.ts` and `src/bridge/scripts/agentScript.js` (built by the earlier tasks) so every sentence
matches the code; read only the README and PLAN sections named here.

**Files:**
- Modify: `README.md`, `docs/PLAN.md`, `docs/PROGRESS.md`, `docs/specs/2026-11-29-wiretap-m16-agent-saved-scripts-design.md`
  (its `Status:` line only), `docs/README.md` (index rows for the design and this plan, if it indexes them),
  `docs/OPEN_BUGS.md`, `docs/POST_WORK_FINDINGS.md` and `docs/TODO.md` only for entries the earlier tasks reported

**Interfaces:**
- Consumes: the code of Tasks 1 to 7; the two listed definition sizes Task 4 measured with `npx tsx
  tests/measure/measureContext.mjs` (run it again if they are not in the task reports).
- Produces: documentation only.

**Rules this task pins:**
- `README.md`:
  - A new section `## Agent-saved scripts` after `## Document backups` (before `## Wiretap skill for Claude Code`):
    what `save_script` and `disable_script` do and their arguments; the tool name `agent__<name>` (at most 50
    characters) and versions (a new save disables the older version; nothing is ever removed); what
    `allowAgentScripts` allows (saving, and running in the GM client that runs the script; disabling needs no gate);
    the permission model (Claude Code shows the human the code of every `save_script` call in every mode through
    `_meta["anthropic/requiresUserInteraction"]`; calls of saved tools follow the rules that match their names);
    example `ask` rules in a `.claude/settings.json` block for `mcp__wiretap__save_script` and
    `mcp__wiretap__agent__*`; the residual risks of PLAN section 2.5 (only calls through that Claude Code instance are
    checked, so a local process or another MCP client can save code while the gate is on; a saved script runs with GM
    authority and can change gates or save more scripts, S7; the hash in the same file as the code catches a change
    that did not come through `save_script`, such as a hand edit or a torn write, not a local process that rewrites
    both); the store (`.wiretap/agent-scripts.json` in the module folder, 0o600, 8,000 bytes of UTF-8 code per script,
    1,000,000 bytes for the file); the store-full procedure (the GM moves `.wiretap/agent-scripts.json` to the recycle
    bin by hand while the sidecar is stopped; the next start has an empty store); the unusable-file case (one log line,
    no saved tool listed, saves and disables refused, the file never rewritten; same procedure); and that a module
    whose id is `agent` could register a plugin tool named like a saved one, which then wins.
  - The gate table row (line 922) becomes this line:

```markdown
| `allowAgentScripts` | Saving and running agent-saved scripts (arbitrary code); turning one off needs no gate (see [Agent-saved scripts](#agent-saved-scripts)) |
```

  - Every README sentence that lists the sidecar's built-in tools (for example in `## MCP sessions and registered
    tools`) names `save_script` and `disable_script` too; the known-limit paragraph (line 944) stays as it is.
- `docs/PLAN.md`, in place, nothing else (no as-built notes, measured sizes, counts or dates). Line 145 becomes the
  first line below; the gate cell of the catalogue row near line 305 becomes the second; the section 4.6 row near line
  469 becomes the third; the M16 bullet near line 780 becomes the fourth (wrapped at 120 columns as the file is):

```markdown
1. World gate `allowAgentScripts`, GM-only, default OFF (D8), for saving and running; `disable_script` needs no gate, because turning code off is the safe direction.
`allowAgentScripts` for `save_script` and running; none for `disable_script`
| `allowAgentScripts` | `save_script` and running agent-saved scripts; `disable_script` is ungated | Only with D21 option (b); arbitrary-code caveat |
- `save_script` (b: gated, `_meta["anthropic/requiresUserInteraction"]: true`) and `disable_script` (ungated); tool names `agent__<name>`.
```

- `docs/PROGRESS.md`: an M16 entry in the file's existing format: what was built (store, the two tools, the listing
  merge, the call route and op, the client runner, the shared concurrency counter), the decisions of this plan's
  "Decisions this plan makes" list in one line each, the measured listed sizes of the two definitions, the test files
  added, and the review outcome lines the controller gives.
- The design's `Status:` line becomes `Status: approved by the owner 2026-11-29; built in M16 (see docs/PROGRESS.md).`
- `docs/TODO.md`: the agent-route item is already gone (Task 1); add nothing unless an earlier task reported a
  deferral.

- [ ] **Step 1: Write the documentation** as pinned.
- [ ] **Step 2: Check it.** Run `npm test -- tests/unit/shippedSkill.test.js tests/unit/contextBudget.test.js` (both read
  docs-adjacent text) and `git diff --stat`. Expected: PASS; only the files listed above changed. Read each changed
  README paragraph against the code it describes.
- [ ] **Step 3: Update the graph.** Run `graphify update .` from the repository root. Expected: exit 0. `graphify-out/`
  is committed only if it is tracked (`git ls-files graphify-out | Select-Object -First 1` prints a path).
- [ ] **Step 4: Commit.**

```bash
git add README.md docs/PLAN.md docs/PROGRESS.md docs/specs/2026-11-29-wiretap-m16-agent-saved-scripts-design.md \
   docs/README.md docs/OPEN_BUGS.md docs/POST_WORK_FINDINGS.md docs/TODO.md
git commit -m "docs: agent-saved scripts in the README, PLAN gate decision and M16 progress"
```

  (add `graphify-out` when Step 3 found it tracked; leave out a listed file that did not change).

---

### Task 9: The codebase skills

Agent: `wiretap:wiretap-coder`. The project rules make a plan complete only when every `wiretap:wiretap-*` skill whose
files changed describes the current code, and a new subsystem gets its own skill; the design names the new skill
`wiretap:wiretap-agent-scripts`. This task writes it and updates four others. The skills live in the plugin folder
`C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/`, outside the repository: their edits are not in
Wiretap commits. Load `wiretap:wiretap-codebase-core` and read its skill-maintenance procedure first; read the four
skills named below in full and the code files of Tasks 1 to 7.

**Files:**
- Create: `C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/wiretap-agent-scripts/SKILL.md`
- Modify: the `SKILL.md` (and any reference file that names the changed facts) of `wiretap-codebase-core`,
  `wiretap-mcp-sessions`, `wiretap-mcp-bridge` and `wiretap-scripts` in the same folder;
  `C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap/.claude/CLAUDE.md` (the skill table)

**Interfaces:**
- Consumes: the code of Tasks 1 to 7.
- Produces: skill text only.

**Rules this task pins:**
- `wiretap-agent-scripts/SKILL.md`: frontmatter `name: wiretap-agent-scripts` and a `description` that names the
  files it owns (`server/agentScripts.ts`, `server/agentScriptTools.ts`, `src/bridge/scripts/agentScript.js`,
  `tests/unit/agentScripts.test.js`, `tests/unit/agentScriptTools.test.js`, `tests/unit/agentScript.test.js`,
  `tests/integration/agentScripts.test.js`, `tests/e2e/agentScripts.spec.js`) and says when to use it; no `paths:`.
  Body, current state only: the store (format, load checks, versions, caps, codes and messages, write pattern, no
  removal), the two tools (arguments, gate, acks, descriptions), the listing merge into `syncRegistryTools` and its
  first-name-wins rule, the call route (`TOOL_GONE`, hash, `runAgentScript` params, reply wait, result enforcer), the
  client runner order and the shared `slots`, the invariants S1 to S7 and the test that holds each, and the tests. Under
  20,000 characters (measure it).
- `wiretap-codebase-core`: the subsystem map gains the agent-scripts row; the sidecar built-ins and reserved names
  include `save_script` and `disable_script`.
- `wiretap-mcp-sessions`: `buildServer`'s new parameter and tool order, `syncRegistryTools(session, wanted, saved)`,
  the store subscription to the debouncer, `McpServerOptions.agentScripts`, the new `WIRETAP_INSTRUCTIONS` text,
  `ToolRegistration.requiresUserInteraction`, the reserved names.
- `wiretap-mcp-bridge`: the op `runAgentScript` in the op table and the protocol, its two codes, `InvokeOptions.dom`,
  the exported `noEndpoint` and `toolReplyWaitMs`, the built-in tool list.
- `wiretap-scripts`: the `'agent'` source of `register` and `validateScriptDefinition`, `createCallTool`'s `slots`,
  the user-facing skill's new line count and "Save a script" bullet, the built-in tool list in its opening.
- `.claude/CLAUDE.md` skill table: this row after the `wiretap-addon-skills` row:

```markdown
| `wiretap:wiretap-agent-scripts` | `server/agentScripts.ts`, `server/agentScriptTools.ts`, `src/bridge/scripts/agentScript.js`, their tests | The agent script store, `save_script`, `disable_script`, the saved-tool listing and call route, the client runner |
```

- Each changed `SKILL.md` stays under 20,000 characters (measure each after editing); detail that does not fit moves to
  a reference file of that skill.

- [ ] **Step 1: Write and update the skills** as pinned.
- [ ] **Step 2: Measure.** For each changed or new `SKILL.md` run `(Get-Item <path>).Length` in PowerShell and the
  character count `(Get-Content <path> -Raw).Length`. Expected: every character count under 20,000.
- [ ] **Step 3: Commit the repository part.**

```bash
git add .claude/CLAUDE.md
git commit -m "docs: list the wiretap-agent-scripts skill in the project skill table"
```

---

### Task 10: Final verification

Agent: `wiretap:wiretap-coder`. The owner's rules require the whole suite, the linters and the e2e run to pass before
the milestone closes, and a release build that holds only the shipped files. This task runs them in order and reports
each result. It uses the shared live Foundry, the sidecar ports and `dist/`: check first that nothing listens on ports
30000 and 31416-31419 and that no other e2e run, this project's or titan's, is active; if one is, wait for it, never stop
it. Load `wiretap:wiretap-build-test`. Change no file except to fix a failure this branch caused; a failure this branch
did not cause is logged to `docs/OPEN_BUGS.md` and reported.

**Files:**
- Modify: none (fixes only, each in its own commit, named in the report)

**Interfaces:**
- Consumes: the whole branch.
- Produces: the report: each command, its exit code and its summary line.

- [ ] **Step 1: Unit and integration.** Run `npm test`. Expected: exit 0, no failed test.
- [ ] **Step 2: Types and lint.** Run `npm run typecheck`, `npm run eslint` and `npm run stylelint`. Expected: exit 0
  each.
- [ ] **Step 3: E2E.** Run `npm run test:e2e` (headless). Expected: exit 0, every spec passed, the global teardown
  census clean. A failing spec is diagnosed before any change; a ConPTY terminal flake is rerun once with `npx
  playwright test <spec>` and named in the report.
- [ ] **Step 4: Release build.** Run `npm run build`. Then recycle the e2e-only chunks with `trash` and forward-slash
  paths, each only if it exists: `trash C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap/dist/registerProbe.js`,
  the same for `dist/registerProbe.js.map`, `dist/TerminalConnection.svelte.js` and
  `dist/TerminalConnection.svelte.js.map`; check each is gone with `Test-Path`. Then run `npm run check:release`.
  Expected: exit 0; `dist/` holds only `index.js`, `index.js.map` and `style.css`.
- [ ] **Step 5: Report.** List each command with its exit code and summary line, any fix commit, and any bug logged.
