# M9 Headless Agent Runner With Agent Users Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The sidecar runs one hidden browser logged into Foundry as a dedicated Assistant GM agent user, recovers it on
its own, and asks the person in the Claude session (MCP elicitation) whenever a write set to Ask runs in that browser.

**Architecture:** Three new sidecar modules read the agent file (`server/agentFile.ts`), drive an installed Chrome or
Edge through `playwright-core` (`server/agentBrowser.ts`) and supervise it with back-off (`server/agentRunner.ts`); the
runner counts as ready only when the endpoint registry holds an `agent` endpoint for its user id. On a client whose
`endpointKind` is `agent`, the approval service sends the new `bridge:approvalAsk` event (protocol 7) instead of opening
a window; the sidecar checks it against the pending invocation of that `requestId` and asks through that call's MCP
session with `elicitInput` related to the pending `tools/call`. A human tab keeps its window.

**Tech Stack:** TypeScript sidecar run by `tsx`, plain JS client and shared modules, Svelte 5 on Foundry VTT v14
ApplicationV2, Socket.IO, MCP SDK 1.29 (Streamable HTTP, elicitation), `playwright-core` 1.60 (new runtime dependency,
approved by the owner), vitest + happy-dom, Playwright e2e (headless).

**Spec:** `docs/specs/2026-12-04-wiretap-m9-agent-runner-design.md` (approved). Owner's words:
`C:/Users/emper/.claude/work/m9-agent-runner/users-words.md`.

**Execution method:** one at a time (superpowers:subagent-driven-development with dispatching-sdd-agents)

## Approval rulings (2026-12-04, by the session under the owner's delegation)

- The restart test ends only a Foundry that the e2e launcher of this run started. When the run reused a Foundry that
  was already answering on :30000 (`reuseExistingServer: true`), `agentRestart.spec.js` is skipped with the reason
  "Foundry on :30000 was not started by this run; stop it to run the restart test", so a person's own Foundry is never
  ended. The milestone acceptance run (Task 15) starts with :30000 free, so the restart test runs there.
- Approved as test machinery the design requires (its section 7 restart e2e and section 4.8 cleanup): the
  `FOUNDRY_WATCH_PID` launcher option, and the cleanup rule that may delete an Assistant user only when this run
  recorded it in the e2e registry (never a Gamemaster, never the signed-in user, never an unrecorded user).
- Approved: the one-time memory and CPU measurement script in the session scratchpad, recycled with `trash` after use.
- Chrome or Edge must be installed for the agent e2e; Edge ships with Windows 11, so no step installs a browser.
- Gaps settled as the plan proposes: `wiretap.serverUrl` is stored in the agent page; `"password": ""` means no
  password (with the warning); an agent that logs in but does not identify within 30 s counts as lost.

## Model/Effort directives

Plan written by `sdd-plan-writer-opus` (dispatched). Execution method: one at a time
(`superpowers:subagent-driven-development` with the `dispatching-sdd-agents` skill). These agents are mandated by the
project's `.claude/CLAUDE.md`; the `dispatching-sdd-agents` ladder picks only their model and effort.

- Implementers: `wiretap:wiretap-coder` for `server/`, `shared/`, tests and build config; `wiretap:foundry-module-dev`
  for client `src/` `.js` and `.svelte`.
- Per-task review: `wiretap:wiretap-spec-reviewer`, then `wiretap:wiretap-code-reviewer`. At most three fix rounds per
  task; when round 3's re-review still leaves findings open, stop and follow the stuck-loop rule.
- Final review: one whole-branch review by `sdd-final-reviewer` after Task 15. It starts without any `CLAUDE.md`, so its
  dispatch carries the Global Constraints below and the project rules of `.claude/CLAUDE.md` that apply.

| Task | Implementer |
|---|---|
| 1 Prove elicitation over a Wiretap MCP session | `wiretap:wiretap-coder` |
| 2 Protocol 7 and the shared approval-ask contract | `wiretap:wiretap-coder` |
| 3 Sidecar: the approval question (elicitation) | `wiretap:wiretap-coder` |
| 4 Sidecar: pending approvals and the `bridge:approvalAsk` handler | `wiretap:wiretap-coder` |
| 5 Sidecar: every session call carries its question | `wiretap:wiretap-coder` |
| 6 Client: the approval service chosen by endpoint kind | `wiretap:foundry-module-dev` |
| 7 Integration: the real client approval stack against the sidecar | `wiretap:wiretap-coder` |
| 8 Agent file and the `--agent` start option | `wiretap:wiretap-coder` |
| 9 Agent browser driver (`playwright-core`) | `wiretap:wiretap-coder` |
| 10 Agent runner supervisor | `wiretap:wiretap-coder` |
| 11 Composition: the sidecar starts and disposes the runner | `wiretap:wiretap-coder` |
| 12 E2E: agent round trip and an Ask answered by elicitation | `wiretap:wiretap-coder` |
| 13 E2E: Foundry restart recovery; idle cost measured | `wiretap:wiretap-coder` |
| 14 Documentation: PLAN, README and tracking files | `wiretap:wiretap-coder` |
| 15 Skills, graph and full acceptance | `wiretap:wiretap-coder` |

## Buddy-check directives

High-risk tasks (the protocol, the approval path, the agent file and password handling, the browser process spawn) get a
buddy check with `wiretap:wiretap-spec-reviewer` and `wiretap:wiretap-code-reviewer` as the two reviewers, in place of
the single review: Task 2 (protocol 7, `bridge:approvalAsk`), Task 3 (the question asked of the person), Task 4 (the
sidecar's checks of an ask), Task 5 (the session behind each call), Task 6 (the client approval path), Task 8 (agent
file, password), Task 9 (browser spawn, password fill), Task 10 (supervisor: spawn, log lines), Task 11 (the sidecar
starts the browser). Every other task: the single spec-then-code review; it upgrades to a buddy check when its diff
unexpectedly touches the approval path, the protocol, the agent file or the browser launch.

## Global Constraints

Every task's requirements include this section. Paths are relative to the module root
`C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap`.

- Scope is the approved design and nothing else: no `list_endpoints` tool, no region capture API, no settings form, no
  `bridge:credentials` push, no env-var credential file, one agent browser only, no user or role creation by Wiretap, no
  browser download, no external access. No new MCP tool (`tests/unit/contextBudget.test.js` passes unchanged).
- No backwards compatibility: `PROTOCOL_VERSION` goes from 6 to 7 and nothing keeps 6; renamed or moved exports keep no
  alias.
- Loopback only stays true for both sidecar ports. The agent's `foundryUrl` origin must be in `ALLOWED_ORIGINS`
  (`server/origins.ts`), else the runner does not start and logs why.
- Agent file `<module root>/.wiretap/agent.json` (gitignored with `.wiretap/`), read only, never written by the sidecar:
  `{ "user": string (required), "password"?: string, "foundryUrl"?: string (default "http://localhost:30000"),
  "browserPath"?: string }`. Unknown keys, a wrong type, a missing `user` or a file that does not parse stop the runner
  (not the sidecar) with one log line naming the problem. A symbolic link at the path (or at `.wiretap`) is refused.
- The agent password never appears in any log line, MCP result, socket payload or error text, and no Playwright or JSON
  parser error text is ever logged from a path that saw it.
- Start option: `npm run server:start -- --agent` (also with `--mcp-only`). Without `--agent` nothing about the runner
  runs. With `--agent` and no file: one line saying where the file goes; the sidecar runs without an agent.
- Browser: `browserPath` when set (alone), else the Chrome channel, else the Edge channel; never a download. Headless,
  one browser, one context, viewport 1920x1080. Before any page script: localStorage `core.noCanvas` = `true` and
  `wiretap.endpointKind` = `"agent"` (Foundry stores a client setting under `<namespace>.<key>` as
  `JSON.stringify(value)`: READ `client/helpers/client-settings.mjs` `#setClient` and `#cleanJSON`, Foundry 14.365).
- Recovery back-off: first delay 1,000 ms, doubling, capped at 60,000 ms; the delay resets after 300,000 ms ready.
- Approval on an agent client: `bridge:approvalAsk` `{ requestId, connection, rows, reason }` → ack `{ answer: 'once' |
  'turn' | 'deny', cause? }`. Choices exactly "Approve this request", "Approve for this turn", "Deny". The elicitation
  message is at most 2,000 bytes; the no-capability refusal and every new error text at most 256 bytes.
  `APPROVAL_WAIT_MS` (120,000) applies to the question. One question at a time per MCP session (connection key), first
  come first served, turn grants re-checked before each. A human tab keeps its window queue.
- Code style (`.claude/CLAUDE.md`): 120-column wrap; every variable typed with a one-line comment; every function with a
  JSDoc block (purpose, typed params, typed return); multi-line `{}` for every conditional scope; objects with more than
  one property and arrays with more than one entry are multi-line. Comments state present behaviour only: no history,
  task numbers, plan or spec references.
- No permanent file deletion anywhere (`tests/unit/noPermanentDelete.test.js`). Remove files only with `trash`
  (forward-slash paths; check the file is gone afterwards). No dynamic imports in shipping code (the sidecar imports
  `playwright-core` statically). Tests that write files use `scratchRoot` of `tests/unit/backupTestHelpers.js` under the
  gitignored `test/tmp/`. Tests that start a server take ports from `reservePort()` of `tests/portPool.js` and pass
  `agentScripts: { root: scratchRoot(...) }`. No test asserts a wall-clock duration.
- Each task ends with `npm test`, `npm run typecheck` and `npm run eslint` passing (output reported) and one commit
  whose message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- E2E: headless only; one e2e run at a time on this machine: before a run, `Get-NetTCPConnection -LocalPort
  30000,31416,31417,31418,31419 -State Listen` returns nothing and no other e2e run (this project's or titan's) is
  active. Every wait inside a loaded page is at most 1,000 ms; browser launch, login, the agent becoming ready and a
  Foundry restart are process starts and exempt. Test documents and the test user are recorded and torn down by the
  `docs/PLAN.md` section 4.8 pattern (prefix `Wiretap E2E `). After any e2e run: `npm run build`, recycle
  `dist/registerProbe.js`, `dist/registerProbe.js.map`, `dist/TerminalConnection.svelte.js` and
  `dist/TerminalConnection.svelte.js.map` with `trash`, then `npm run check:release` passes.
- Before editing a subsystem's files, invoke its skill (they load by description only): `wiretap:wiretap-codebase-core`
  always, plus the ones each task names.

## Review Focus

The five conditions the spec implies but does not test, most likely first; each has its test in the owning task.

1. An agent file that does not parse: V8's `JSON.parse` message quotes the start of the source text, which can hold the
   password. The log line must carry a fixed problem text only (Task 8, "an unparsable file names no file text").
2. A login step that throws: a Playwright error from the password fill or the join click can carry the typed text. The
   runner logs only a classified failure word (Task 9, "a throwing Playwright call becomes a failure word"; Task 10,
   "never logs the password").
3. The person's question left open in Claude after the call ended (the agent cancelled, or the reply wait ran out): the
   sidecar aborts the elicitation when the invocation settles or is cancelled (Task 4, "aborts the pending question when
   the reply settles" and "when the MCP request is cancelled"; Task 5, "ends the question when the agent cancels the
   call").
4. The sidecar started with `--agent` before Foundry or its world is up: the runner backs off without stopping, then
   becomes ready on a later attempt (Task 10, "keeps retrying while Foundry has no world, then becomes ready").
5. An agent that fires two writes at once in one session: one question at a time, and an "Approve for this turn" on the
   first answers the second with no question (Task 7, "asks one question at a time per session and a turn grant answers
   the waiting call").

## Decisions this plan makes

The design leaves these to the builder (section 8) or is silent; each is decided once here.

- Files: `server/agentFile.ts` (read and check the file), `server/agentBrowser.ts` (the `playwright-core` driver),
  `server/agentRunner.ts` (supervisor and `startAgent`), `server/approvalElicit.ts` (the question),
  `shared/approvalAsk.js` (the ask payload's limits and sanitizer), `src/bridge/approvals/sidecarApproval.js` and
  `src/bridge/approvals/approvalService.js` (client). Log prefix `Wiretap agent | `.
- The supervisor observes the registry through the existing `bridge.subscribe` plus a new `bridge.hasEndpoint(kind,
  userId)`; identify refusals reach it through a new `bridge.onIdentifyRefused(listener)`.
- The sidecar finds the session of an ask through the pending invocation: the router records `{ connection, ask, signal
  }` per (socket, requestId) from the send until the reply settles; the connection key is only compared.
- The summary-row limits move from `src/bridge/approvals/needs.js` to `shared/approvalAsk.js` so the sidecar can apply
  them; the sidecar refuses (deny, cause `cancelled`) an ask that breaks a limit rather than repairing it, because the
  Wiretap client never sends one.
- Per-session queue on the client: one `createApprovalQueue` per connection key, dropped when idle, so two sessions
  never wait on each other. `approvalQueue.js` keeps its window behaviour; its module-level `approvalService` export
  moves to the new `approvalService.js`, which chooses window or sidecar by `endpointKind` at each request.
- New deny cause `unsupported` (the session's client declared no form elicitation): the client turns it into an
  `APPROVAL_DENIED` text naming the permission settings (exact text in Task 6).
- The agent's page also gets `wiretap.serverUrl` = `"http://127.0.0.1:<this sidecar's port>"` in localStorage, so the
  agent reaches the sidecar that launched it even on a non-default `WIRETAP_PORT` (needed for G1; the design is silent).
- An empty `password` (`""`) counts as no password (warning logged, nothing typed).
- `dispose()` of the sidecar stays synchronous: its first step stops the runner, which ends supervision at once and
  starts the browser close; `playwright-core` also kills a launched browser on process exit (READ
  `node_modules/playwright-core/lib/coreBundle.js`, `addProcessHandlerIfNeeded("exit")`). The browser is launched with
  `handleSIGINT`, `handleSIGTERM` and `handleSIGHUP` false so the sidecar's own shutdown orders the teardown.
- E2E test user `Wiretap E2E Agent` (Assistant, no password). The running-list guard in `tests/e2e/registryCore.js`
  refuses any GM user today (`document.isGM`), so an Assistant could never be removed; it changes to refuse only the
  signed-in user and Gamemasters (role 4).
- E2E restart: the harness kills the process listening on :30000 and relaunches `scripts/e2e-foundry-server.mjs` with a
  new `FOUNDRY_WATCH_PID` override naming the Playwright runner, so the new server ends with the run (Task 13).
- The idle cost is measured once with a throwaway script in the session scratchpad (recycled afterwards) and recorded in
  `docs/experiments/2026-10-m0-results.md` next to E3 (Task 13).

## File Structure

| File | Responsibility | Task |
|---|---|---|
| `tests/integration/mcpHarness.js` | `connectClient` can declare elicitation and answer it | 1 |
| `tests/integration/elicitationProof.test.js`, `tests/unit/elicitationCapability.test.js` (new) | The SDK assumptions | 1 |
| `shared/protocol.js` | Protocol 7, `BRIDGE_APPROVAL_ASK`, its typedefs | 2 |
| `shared/approvalAsk.js` (new) | Summary-row limits, answers, causes, `sanitizeApprovalAsk` | 2 |
| `server/approvalElicit.ts` (new) | The message, the form, the capability check, the answer mapping | 3 |
| `server/endpoints.ts`, `server/foundryBridge.ts` | Pending approvals; the `bridge:approvalAsk` handler | 4 |
| `server/mcp.ts`, `server/agentScriptTools.ts`, `server/backupTools.ts` | Each call carries its session's ask | 5 |
| `src/bridge/approvals/{approvalQueue,approvalService,sidecarApproval,callApproval,needs}.js`, `src/bridge/scripts/callTool.js`, `src/bridge/backup/restoreBackup.js`, `src/bridge/foundryBridge.js` | Client approval service by endpoint kind | 6 |
| `tests/integration/agentApproval.test.js` (new) | Real client approval modules against the real sidecar | 7 |
| `server/agentFile.ts` (new), `server/serverMode.ts` | The agent file; `--agent` | 8 |
| `server/agentBrowser.ts` (new), `package.json`, `package-lock.json` | Browser pick, launch, context, login, watch | 9 |
| `server/agentRunner.ts` (new), `server/foundryBridge.ts` | Supervisor; `hasEndpoint`, `onIdentifyRefused` | 10 |
| `server/agentRunner.ts`, `server/server.ts`, `server/index.ts` | `startAgent`; start and dispose | 11 |
| `tests/e2e/{agentSidecar.mjs,agentUser.js,agentRunner.spec.js}` (new), `tests/e2e/{sidecar.js,users.js,registryCore.js}`, `tests/unit/{e2eRegistry,e2eSidecarStore}.test.js` | Agent e2e | 12 |
| `scripts/lib/superviseServer.mjs`, `scripts/e2e-foundry-server.mjs`, `tests/e2e/{foundryRestart.js,agentRestart.spec.js}` (new), `docs/experiments/2026-10-m0-results.md` | Restart e2e; idle cost | 13 |
| `docs/PLAN.md`, `README.md`, `docs/PROGRESS.md`, `docs/TODO.md` | Documentation | 14 |
| `.claude/CLAUDE.md`, plugin skills | Skills | 15 |

---

### Task 1: Prove elicitation over a Wiretap MCP session

The owner asked that a change set to Ask be put to them as a question in the Claude session. The design's mechanism (an
MCP elicitation sent as a request related to the pending `tools/call`, so it travels on that call's open response
stream) is INFERRED from the SDK. This task proves it with tests before anything is built on it, and gives the
integration harness an SDK client that can answer elicitations.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-mcp-sessions`, `wiretap:wiretap-build-test`.

**Files:**
- Modify: `tests/integration/mcpHarness.js` (`connectClient`, line 203)
- Create: `tests/integration/elicitationProof.test.js`
- Create: `tests/unit/elicitationCapability.test.js`

**Interfaces:**
- Consumes: `createHarness()` of `tests/integration/mcpHarness.js` (`start({ tools, limits })` registers test-local
  `ToolRegistration`s on every session); SDK exports `ElicitRequestSchema`, `ElicitResultSchema`
  (`@modelcontextprotocol/sdk/types.js`), `InMemoryTransport` (`@modelcontextprotocol/sdk/inMemory.js`), `Server`
  (`@modelcontextprotocol/sdk/server/index.js`), `Client`.
- Produces: `harness.connectClient(query?: string, options?: { onElicit?: (request: ElicitRequest, extra:
  RequestHandlerExtra) => ElicitResult | Promise<ElicitResult> }): Promise<{ client, transport }>`. With `onElicit` the
  client declares `{ elicitation: { form: {} } }` and answers `elicitation/create` with it; without it the client
  declares no elicitation capability (today's behaviour). Tasks 5, 7 and 12 use it.

- [ ] **Step 1: Write the failing tests**

In `tests/integration/elicitationProof.test.js` (`// @vitest-environment node`), a test-local tool whose handler asks
through the request it serves (READ: the SDK's `extra.sendRequest` sends with `relatedRequestId: request.id`,
`dist/esm/shared/protocol.js`, the same path `Server.elicitInput` takes with that option):

```js
/** @type {object} The form of the probe question. */
const SCHEMA = {
   type: 'object',
   properties: { choice: { type: 'string', enum: ['Approve this request', 'Deny'] } },
   required: ['choice'],
};

/**
 * A tool that asks its caller one form question and returns the answer as JSON.
 * @returns {object} The tool registration.
 */
function askProbeTool() {
   return {
      name: 'ask_probe',
      description: 'Test-local elicitation probe.',
      inputSchema: {},
      handler: async (_args, extra) => {
         const answer = await extra.sendRequest(
            {
               method: 'elicitation/create',
               params: { mode: 'form', message: 'MOCK_QUESTION', requestedSchema: SCHEMA },
            },
            ElicitResultSchema,
         );
         return { content: [{ type: 'text', text: JSON.stringify(answer) }] };
      },
   };
}

it('delivers an elicitation related to a pending tools/call and returns its answer to the tool', async () => {
   harness = createHarness();
   await harness.start({ tools: [askProbeTool()] });
   const seen = [];
   const { client } = await harness.connectClient('', {
      onElicit: (request) => {
         seen.push(request.params);
         return { action: 'accept', content: { choice: 'Approve this request' } };
      },
   });
   const result = await client.callTool({ name: 'ask_probe', arguments: {} });
   expect(seen).toHaveLength(1);
   expect(seen[0].mode).toBe('form');
   expect(seen[0].message).toBe('MOCK_QUESTION');
   expect(JSON.parse(result.content[0].text)).toEqual({
      action: 'accept',
      content: { choice: 'Approve this request' },
   });
});
```

Two more tests in the same file:
- `'keeps the call open while the person takes longer than the HTTP request limits'`: `harness.start({ tools:
  [askProbeTool()], limits: { requestTimeoutMs: 200, headersTimeoutMs: 200, timeoutCheckMs: 50 } })`; `onElicit` waits
  600 ms (a node-side timer, not a page wait) and then accepts; the call's parsed result has `action: 'accept'`.
- `'asks only the session that made the call'`: two clients with `onElicit` spies; the first calls `ask_probe`; the
  first spy is called once, the second never.

In `tests/unit/elicitationCapability.test.js` (`// @vitest-environment node`), a helper connects a bare SDK `Server` and
`Client` over `InMemoryTransport.createLinkedPair()` and returns `server.getClientCapabilities()`:
- `'reads an empty elicitation capability as form elicitation'`: client capabilities `{ elicitation: {} }` →
  `expect(caps.elicitation?.form).toEqual({})`.
- `'reads elicitation with form as form elicitation'`: `{ elicitation: { form: {} } }` → `form` defined.
- `'reads a client without elicitation as unable to answer'`: `{}` → `expect(caps.elicitation).toBeUndefined()`.

- [ ] **Step 2: Run them to see the harness test fail**

Run: `npx vitest run tests/integration/elicitationProof.test.js tests/unit/elicitationCapability.test.js`
Expected: the integration tests FAIL (the harness client declares no elicitation and has no handler); the unit tests may
already pass (they test the SDK alone).

- [ ] **Step 3: Implement the `connectClient` options in `tests/integration/mcpHarness.js`**

`connectClient(query = '', { onElicit } = {})`: when `onElicit` is a function, construct the `Client` with `{
capabilities: { elicitation: { form: {} } } }` and `client.setRequestHandler(ElicitRequestSchema, onElicit)` before
`connect`. Update its JSDoc.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run tests/integration/elicitationProof.test.js tests/unit/elicitationCapability.test.js`
Expected: PASS, 6 tests. If any test still fails after a correct harness change, stop and report BLOCKED with the
output: the design's approval mechanism depends on these facts, and a failure is a design question, not a test fix.

- [ ] **Step 5: Full checks and commit**

Run: `npm test`, `npm run typecheck`, `npm run eslint` — all pass.

```bash
git add tests/integration/mcpHarness.js tests/integration/elicitationProof.test.js \
   tests/unit/elicitationCapability.test.js
git commit -m "test: prove an elicitation reaches the client of a pending Wiretap tool call"
```

### Task 2: Protocol 7 and the shared approval-ask contract

The owner asked that, when the agent browser runs a write set to Ask, the question goes to the Claude session. The agent
client needs a new event to ask the sidecar. This task adds the event and its payload rules, shared by both sides, and
moves the protocol to version 7 (no compatibility with 6, by the project's no-backwards-compatibility rule).

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-sidecar`, `wiretap:wiretap-mcp-bridge`,
`wiretap:wiretap-write-approval`.

**Files:**
- Modify: `shared/protocol.js` (`PROTOCOL_VERSION` at line 96; new event beside `BRIDGE_REPLY_WAIT`; typedefs at the
  end)
- Create: `shared/approvalAsk.js`
- Test: `tests/unit/approvalAsk.test.js` (new); `tests/unit/endpoints.test.js` (the test at line 458)

**Interfaces:**
- Consumes: `CONNECTION_KEY_PATTERN` (`shared/protocol.js`); `WRITE_AREAS`, `WRITE_ACTIONS`, `WRITE_PERMISSIONS`,
  `REASON_MAX_CHARS` (`shared/writePermissions.js`); `cleanForLog(text, maxBytes)` (`shared/logText.js`).
- Produces, `shared/protocol.js`:
  - `PROTOCOL_VERSION = 7`.
  - `BRIDGE_APPROVAL_ASK = 'bridge:approvalAsk'` — client → server, with an ack callback: an agent-kind GM endpoint asks
    the person behind the MCP session of one of its pending calls to approve writes.
  - typedef `BridgeApprovalAsk` `{ requestId: string, connection: string, rows: SummaryRow[], reason?: string }`;
    typedef `BridgeApprovalAskAck` `{ answer: 'once' | 'turn' | 'deny', cause?: 'denied' | 'cancelled' | 'timeout' |
    'unsupported' }`.
- Produces, `shared/approvalAsk.js` (plain JS, no dependencies beyond the three shared modules above):
  - `SUMMARY_NAMES_MAX = 5`, `SUMMARY_CONTAINERS_MAX = 3`, `SUMMARY_TEXT_MAX_BYTES = 64` (a name, type or container),
    `SUMMARY_TYPES_MAX = 64`, `APPROVAL_ROWS_MAX` = `Object.keys(WRITE_PERMISSIONS).length` (6), `REQUEST_ID_MAX_CHARS =
    64`, `APPROVAL_REASON_MAX_BYTES = 1500` (the cleaned reason).
  - `APPROVAL_ANSWERS` frozen `['once', 'turn', 'deny']`; `APPROVAL_ASK_CAUSES` frozen `['denied', 'cancelled',
    'timeout', 'unsupported']`.
  - typedef `SummaryRow` (moved here from `src/bridge/approvals/needs.js`, same fields: `area, action, count, types,
    names, more, containers`).
  - `sanitizeApprovalAsk(payload: unknown): { ok: true, ask: BridgeApprovalAsk } | { ok: false, reason: string }`.
    Refuses (fixed `reason` texts that never quote the payload) unless: `payload` is a plain object; `requestId` a
    string of 1 to 64 characters; `connection` matches `CONNECTION_KEY_PATTERN`; `rows` an array of 1 to 6 plain
    objects, each with `area` in `WRITE_AREAS`, `action` in `WRITE_ACTIONS`, `count` a safe integer ≥ 1, `more` a safe
    integer ≥ 0, `types` an array of at most 64 strings, `names` at most 5 strings, `containers` at most 3 strings;
    `reason` absent or a string of at most `REASON_MAX_CHARS` (500) characters. On success every string of a row is
    `cleanForLog(value, SUMMARY_TEXT_MAX_BYTES)` and the reason `cleanForLog(reason, APPROVAL_REASON_MAX_BYTES)`; the
    returned ask holds only the listed fields.

- [ ] **Step 1: Write the failing tests**

`tests/unit/approvalAsk.test.js`:

```js
/** @type {string} A valid connection key. */
const KEY = 'A'.repeat(22);

/**
 * Build a valid summary row.
 * @param {object} [overrides] - Fields replacing the defaults.
 * @returns {object} The row.
 */
function row(overrides = {}) {
   return { area: 'world', action: 'change', count: 2, types: ['Actor'], names: ['MOCK_A', 'MOCK_B'], more: 0,
      containers: [], ...overrides };
}

it('accepts a well-formed ask and cleans its text', () => {
   const outcome = sanitizeApprovalAsk({ requestId: 'r-1', connection: KEY, rows: [row({ names: ['MOCK\nA'] })],
      reason: 'MOCK_REASON\nline two', extra: 'dropped' });
   expect(outcome.ok).toBe(true);
   expect(outcome.ask.reason).toBe('MOCK_REASON line two');
   expect(outcome.ask.rows[0].names).toEqual(['MOCK A']);
   expect(Object.keys(outcome.ask).sort()).toEqual(['connection', 'reason', 'requestId', 'rows']);
});
```

(Format these per the project's multi-line object rule when writing the file.) Further tests, each a refusal `{ ok:
false }` whose `JSON.stringify(outcome)` does not contain the planted text `MOCK_SECRET`: a non-object; `requestId` `''`
and 65 characters; `connection` `'MOCK_SECRET'`; `rows` `[]` and 7 rows; `area: 'MOCK_SECRET'`; `action: 'create'`;
`count` 0 and 1.5; `more` −1; 6 names; 4 containers; 65 types; a name that is a number; `reason` of 501 characters;
`reason` 5. And: `'cuts a name to 64 bytes'` (a 200-byte name → `utf8Bytes(name) <= 64`); `'accepts an ask without a
reason'` (`ask.reason` undefined).

In `tests/unit/endpoints.test.js` replace the test at line 458 with `'speaks protocol 7 and refuses the previous version
6'`: `expect(PROTOCOL_VERSION).toBe(7)` and an identify with `protocolVersion: 6` is refused `PROTOCOL_MISMATCH` (keep
the existing test's refusal assertion, version numbers moved). Add
`expect(BRIDGE_APPROVAL_ASK).toBe('bridge:approvalAsk')` to the same file's protocol block.

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run tests/unit/approvalAsk.test.js tests/unit/endpoints.test.js`
Expected: FAIL (module missing; version still 6).

- [ ] **Step 3: Implement `shared/approvalAsk.js` and the `shared/protocol.js` changes**

The protocol comment for the event states: the sidecar accepts it only from a registered agent endpoint, for a call it
sent to that socket and has not answered, whose connection key matches; anything else is acked `{ answer: 'deny', cause:
'cancelled' }`.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run tests/unit/approvalAsk.test.js tests/unit/endpoints.test.js` — PASS. Then `npm test`: any other
test that hard-codes protocol 6 fails and is updated to use `PROTOCOL_VERSION` (search `tests/` for `protocolVersion`).

- [ ] **Step 5: Full checks and commit**

`npm test`, `npm run typecheck`, `npm run eslint` pass. `git commit -m "feat: protocol 7 with the bridge:approvalAsk
contract"` (files above).

### Task 3: Sidecar: the approval question (elicitation)

The owner asked that, with the headless runner, an Ask comes "as a chat question" instead of a pop-up. This task builds
the sidecar function that puts one approval question to the person behind one MCP request, as a form elicitation related
to that request, and maps every outcome to a `bridge:approvalAsk` ack. It is not wired to anything yet.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-mcp-bridge`, `wiretap:wiretap-mcp-sessions`,
`wiretap:wiretap-write-approval`.

**Files:**
- Create: `server/approvalElicit.ts`
- Test: `tests/unit/approvalElicit.test.js` (new)

**Interfaces:**
- Consumes: `BridgeApprovalAsk`, `BridgeApprovalAskAck` (`shared/protocol.js`, Task 2); `SummaryRow`
  (`shared/approvalAsk.js`); `APPROVAL_WAIT_MS` (`shared/writePermissions.js`); `truncateUtf8(text, maxBytes)`,
  `utf8Bytes(text)` (`shared/utf8.js`); SDK `Server` (`@modelcontextprotocol/sdk/server/index.js`; `elicitInput(params,
  options)`, `getClientCapabilities()`), `RequestId`, `ErrorCode`, `McpError` (`@modelcontextprotocol/sdk/types.js`).
- Produces (all exported):
  - `export type ApprovalQuestion = { rows: SummaryRow[]; reason?: string }`.
  - `export type ApprovalAsk = (question: ApprovalQuestion, signal: AbortSignal) => Promise<BridgeApprovalAskAck>` —
    answers once; never throws.
  - `ELICITATION_MAX_BYTES = 2000`; `APPROVAL_CHOICE_ONCE = 'Approve this request'`, `APPROVAL_CHOICE_TURN = 'Approve
    for this turn'`, `APPROVAL_CHOICE_DENY = 'Deny'`.
  - `supportsFormElicitation(server: Server): boolean` — `server.getClientCapabilities()?.elicitation?.form !==
    undefined` (Task 1 proved an empty `elicitation: {}` reads as form).
  - `elicitationMessage(question: ApprovalQuestion): string` — plain text, at most `ELICITATION_MAX_BYTES` UTF-8 bytes:
    first line `Wiretap: the agent's Foundry browser asks to make these changes.`; one line per row, built as `- <Area
    label> <action label>: <count> (<types joined ", ">)` followed, when there are names, by `: <names joined ", ">` and
    ` and <more> more` when `more > 0`, then ` in <containers joined ", ">` when any (area labels `World`, `Maps`,
    `Compendiums`; action labels `changes`, `deletes`); then, when a reason was given, a blank line and `Reason:
    <reason>`; when the whole exceeds the bound, only the reason is cut (`truncateUtf8`) so the total fits, and if the
    rows alone exceed it, the row lines are cut at the bound.
  - `approvalRequestedSchema`: `{ type: 'object', properties: { choice: { type: 'string', title: 'Your answer', enum:
    [APPROVAL_CHOICE_ONCE, APPROVAL_CHOICE_TURN, APPROVAL_CHOICE_DENY] } }, required: ['choice'] }`.
  - `createApprovalAsk(server: Server, relatedRequestId: RequestId): ApprovalAsk`. Behaviour, in order:
    1. `signal.aborted` → `{ answer: 'deny', cause: 'cancelled' }`, nothing sent.
    2. `!supportsFormElicitation(server)` → `{ answer: 'deny', cause: 'unsupported' }`, nothing sent (anti-goal: a
       change never waits silently).
    3. `await server.elicitInput({ mode: 'form', message: elicitationMessage(question), requestedSchema:
       approvalRequestedSchema }, { relatedRequestId, signal, timeout: APPROVAL_WAIT_MS })`.
    4. Result `action: 'accept'` with `content.choice` `APPROVAL_CHOICE_ONCE` → `{ answer: 'once' }`;
       `APPROVAL_CHOICE_TURN` → `{ answer: 'turn' }`; `APPROVAL_CHOICE_DENY` or any other value → `{ answer: 'deny',
       cause: 'denied' }`; `action: 'decline'` or `'cancel'` → `{ answer: 'deny', cause: 'denied' }`.
    5. A throw: `McpError` with `code === ErrorCode.RequestTimeout` → `{ answer: 'deny', cause: 'timeout' }`; any other
       throw (the abort, a closed stream) → `{ answer: 'deny', cause: 'cancelled' }`.

The question shows no password and no Wiretap internals; the reason is the agent's own text, shown as plain text.

- [ ] **Step 1: Write the failing tests**

`tests/unit/approvalElicit.test.js` (`// @vitest-environment node`) uses a fake server object `{ getClientCapabilities:
() => caps, elicitInput: vi.fn(async () => result) }` cast where the function needs `Server`.

```js
it('asks with a form related to the pending request and maps Approve for this turn', async () => {
   const server = fakeServer(
      { elicitation: { form: {} } },
      { action: 'accept', content: { choice: 'Approve for this turn' } },
   );
   const ask = createApprovalAsk(server, 7);
   const signal = new AbortController().signal;
   const ack = await ask({ rows: [ROW], reason: 'MOCK_REASON' }, signal);
   expect(ack).toEqual({ answer: 'turn' });
   const [params, options] = server.elicitInput.mock.calls[0];
   expect(params.mode).toBe('form');
   expect(params.requestedSchema.properties.choice.enum).toEqual([
      'Approve this request',
      'Approve for this turn',
      'Deny',
   ]);
   expect(params.requestedSchema.required).toEqual(['choice']);
   expect(options).toEqual({ relatedRequestId: 7, signal, timeout: 120_000 });
});
```

More tests (one `it` each, names as given):
- `'maps Approve this request to once'`; `'maps Deny, decline and cancel to a denied deny'` (three results); `'maps an
  unknown choice to a denied deny'`.
- `'refuses at once when the client cannot answer a form'`: caps `{}` and caps `undefined` → `{ answer: 'deny', cause:
  'unsupported' }`, `elicitInput` not called.
- `'sends nothing for an already aborted call'` → `cause: 'cancelled'`, not called.
- `'maps a request timeout to timeout'`: `elicitInput` rejects `new McpError(ErrorCode.RequestTimeout, 'x')`.
- `'maps an abort or a closed stream to cancelled'`: rejects `new Error('AbortError')`.
- `'lists each row and the reason as plain text'`: two rows (world change of 2 Actors named MOCK_A, MOCK_B with 3 more;
  maps delete in MOCK_SCENE) → message contains `'- World changes: 2 (Actor): MOCK_A, MOCK_B and 3 more'`, `'- Maps
  deletes: 1 (Wall) in MOCK_SCENE'` and `'Reason: MOCK_REASON'`.
- `'keeps the message within 2,000 bytes by cutting the reason'`: six rows of five 64-byte names and three containers
  and a 500-character reason of 3-byte characters → `utf8Bytes(message) <= 2000` and the row lines all present.
- `'omits the reason line when no reason is given'`.

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run tests/unit/approvalElicit.test.js` — FAIL (module missing).

- [ ] **Step 3: Implement `server/approvalElicit.ts`**

- [ ] **Step 4: Run the tests** — `npx vitest run tests/unit/approvalElicit.test.js` PASS.

- [ ] **Step 5: Full checks and commit**

`npm test`, `npm run typecheck`, `npm run eslint` pass. `git commit -m "feat: the sidecar puts a write approval to the
MCP client as a form question"`

### Task 4: Sidecar: pending approvals and the `bridge:approvalAsk` handler

The owner asked that an Ask in the agent browser goes to the Claude session that made the call. This task lets the
router remember, for each call it sent, which session may be asked and how, and makes the bridge answer
`bridge:approvalAsk` only when that record allows it. The session wiring comes in Task 5; here the ask function is
passed in by the caller of `invoke`/`invokeTool`.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-mcp-bridge` (read its
`references/bridge-pieces.md`), `wiretap:wiretap-write-approval`.

**Files:**
- Modify: `server/endpoints.ts` (`InvokeOptions`, `ToolInvokeOptions`, `Router`, `RouterDeps` unchanged, `dispatch()`
  around the `deps.send` call)
- Modify: `server/foundryBridge.ts` (`handleConnection`: a new `socket.on(BRIDGE_APPROVAL_ASK, ...)` beside
  `BRIDGE_REPLY_WAIT`; the `FoundryBridge` type)
- Test: `tests/unit/endpoints.test.js` (new `describe('pending approvals')`),
  `tests/unit/foundryBridge.approvalAsk.test.js` (new, fake sockets in the style of
  `tests/unit/foundryBridge.replyWait.test.js`)

**Interfaces:**
- Consumes: `ApprovalAsk` (`server/approvalElicit.ts`, Task 3); `BRIDGE_APPROVAL_ASK`, `sanitizeApprovalAsk` (Task 2);
  `createLogThrottle` (`server/logThrottle.ts`).
- Produces, `server/endpoints.ts`:
  - `InvokeOptions.ask?: ApprovalAsk` and `ToolInvokeOptions.ask?: ApprovalAsk` — how to ask the person behind the
    call's MCP request; `invokeTool` passes it on to `dispatch`.
  - `export interface PendingApproval { connection?: string; ask: ApprovalAsk; signal: AbortSignal }`.
  - `Router.pendingApproval(socketId: string, requestId: string): PendingApproval | undefined`.
  - Rule in `dispatch()`: when `options.ask` is set, right after `newRequestId()` create an `AbortController`, store `{
    connection: options.connection, ask: options.ask, signal: controller.signal }` under (endpoint.socketId, requestId),
    and in the existing `finally` delete the record and `controller.abort()`; also abort it from the existing
    `cancelOnce`. So any question still open ends when the reply settles (ok, error, timeout, gone) or the call is
    cancelled. `Router.dispose()` aborts and clears all records.
- Produces, `server/foundryBridge.ts`: `FoundryBridge` unchanged in shape; `handleConnection` handles
  `BRIDGE_APPROVAL_ASK` `(payload, ack)`:
  1. `ack` not a function → ignore.
  2. The socket is not a registered endpoint, or its kind is not `'agent'` → ack `{ answer: 'deny', cause: 'cancelled'
     }` and one throttled line `Wiretap sidecar | refused approval question from <socketId>: <reason>` (reasons `not a
     registered agent endpoint`, `malformed question`, `no pending call with that requestId`, `connection key does not
     match the call`). Registered endpoints are GM by construction (identify refuses non-GM).
  3. `sanitizeApprovalAsk(payload)` fails → same deny, reason `malformed question`.
  4. `router.pendingApproval(socket.id, ask.requestId)` missing → deny, `no pending call with that requestId`.
  5. `pending.connection === undefined` or `!== ask.connection` → deny, `connection key does not match the call`.
  6. `pending.signal.aborted` → deny `cancelled` (no log). Else `ack(await pending.ask({ rows, reason },
     pending.signal))`. The ack is called exactly once; a throwing ack is caught and logged. One throttle
     (`createLogThrottle`, 10 per 60,000 ms, noun `approval question refusals`) for all refusal lines; the lines never
     contain payload text other than the socket id.

- [ ] **Step 1: Write the failing tests**

`tests/unit/endpoints.test.js`, `describe('pending approvals')` (uses the file's existing fake `deps.send` helpers):
- `'records the ask of a sent call until its reply settles'`: invoke with `{ ask, connection: KEY }`; while the fake
  send is unresolved, `router.pendingApproval(socketId, requestId)` returns `{ connection: KEY, ask, signal }` with
  `signal.aborted === false`; after the ack resolves, `pendingApproval` is undefined and the captured `signal.aborted`
  is true.
- `'aborts the pending question when the reply settles'` (the `signal` captured from the record is aborted after an ok
  ack and after an `OP_FAILED` ack).
- `'aborts the pending question when the MCP request is cancelled'`: abort the call's `options.signal` → record signal
  aborted and `deps.cancel` called once.
- `'aborts the pending question on timeout and on a gone endpoint'`.
- `'keeps no record for a call without ask'`.
- `'invokeTool passes ask on'`.

`tests/unit/foundryBridge.approvalAsk.test.js` (fake socket factory as in `foundryBridge.replyWait.test.js`; a stub
`ask` `vi.fn(async () => ({ answer: 'once' }))` given to `bridge.invokeTool(..., { ask, connection: KEY, ... })` whose
send is left pending):
- `'asks the session of the pending call and acks its answer'` → ack `{ answer: 'once' }`; `ask` called with `({ rows:
  sanitizedRows, reason: 'MOCK_REASON' }, signal)`.
- `'refuses a human endpoint'` → `{ answer: 'deny', cause: 'cancelled' }`; `ask` not called.
- `'refuses a socket that never identified'`.
- `'refuses an unknown requestId'` and `'refuses a requestId sent to another socket'` (two agent sockets).
- `'refuses a call that has already been answered'` (ack the invoke first, then ask).
- `'refuses a wrong connection key'` and `'refuses a call made with no connection key'`.
- `'refuses a malformed question without echoing it'`: payload `{ requestId: 'MOCK_SECRET' ...invalid rows }`; no logged
  line contains `MOCK_SECRET`.
- `'throttles refusal lines'`: 12 refusals → 10 lines, then one summary line after the window (fake `now`).

- [ ] **Step 2: Run them to see them fail** — `npx vitest run tests/unit/endpoints.test.js
tests/unit/foundryBridge.approvalAsk.test.js` FAIL.

- [ ] **Step 3: Implement** the router records and the bridge handler as specified.

- [ ] **Step 4: Run the tests** — PASS.

- [ ] **Step 5: Full checks and commit**

`npm test`, `npm run typecheck`, `npm run eslint` pass. `git commit -m "feat: the sidecar answers bridge:approvalAsk
only for a pending call of its own session"`

### Task 5: Sidecar: every session call carries its question

This task connects Task 3 and Task 4: every call an MCP session sends to a Foundry endpoint (registry tools, saved agent
scripts, `restore_backup`) carries an ask bound to that session's server and to the call's own MCP request id, so an
agent client's `bridge:approvalAsk` reaches the person who made that call, on that call's response stream.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-mcp-sessions`, `wiretap:wiretap-mcp-bridge`,
`wiretap:wiretap-agent-scripts`, `wiretap:wiretap-backups`.

**Files:**
- Modify: `server/mcp.ts` (`makeRegistryToolHandler`, `createSession`, `syncRegistryTools`, the `backupTools(...)` call)
- Modify: `server/agentScriptTools.ts` (`handler(tool, endpoint, connection)` and `callSaved`)
- Modify: `server/backupTools.ts` (the returned `(endpoint, connection) => ToolRegistration[]` and the restore invoke)
- Test: `tests/integration/approvalAsk.test.js` (new); update `tests/unit/agentScriptTools.test.js` and
  `tests/unit/backupTools.test.js` call sites for the new parameter

**Interfaces:**
- Consumes: `createApprovalAsk(server, relatedRequestId)`, `ApprovalAsk` (Task 3); `InvokeOptions.ask`,
  `ToolInvokeOptions.ask` (Task 4); the harness `connectClient(query, { onElicit })` (Task 1).
- Produces:
  - `export type AskFor = (extra: { requestId: RequestId }) => ApprovalAsk` in `server/approvalElicit.ts` (append it
    there).
  - `makeRegistryToolHandler(bridge, tool, endpoint, enforcer, connection, askFor: AskFor)` → passes `ask:
    askFor(extra)` in the `invokeTool` options.
  - `AgentScriptTools.handler(tool, endpoint, connection, askFor: AskFor)` → `callSaved` passes `ask: askFor(extra)` to
    `bridge.invoke`.
  - `createBackupTools(deps)` returns `(endpoint, connection, askFor: AskFor) => ToolRegistration[]`; `restore_backup`
    passes `ask: askFor(extra)` to its invoke.
  - In `createSession`: `const askFor: AskFor = (extra) => createApprovalAsk(session.server.server, extra.requestId)`
    (the session's underlying SDK `Server`; `extra.requestId` is the id of the `tools/call` being served), stored on
    `McpSession` as `askFor` and passed at every call site.

- [ ] **Step 1: Write the failing integration tests**

`tests/integration/approvalAsk.test.js` (`// @vitest-environment node`). Setup per test: `harness.start()`; a fake agent
GM whose `answer` asks before acking:

```js
let gm;
gm = await harness.connectGm({
   kind: 'agent',
   answer: async (request) => {
      const reply = await gm.socket.emitWithAck(BRIDGE_APPROVAL_ASK, {
         requestId: request.requestId,
         connection: request.connection,
         rows: [ROW],
         reason: 'MOCK_REASON',
      });
      return { ok: true, result: reply };
   },
});
await gm.register([entry('mock_write', { mutates: true })]);
const { client } = await harness.connectClient('', {
   onElicit: () => ({ action: 'accept', content: { choice: 'Approve this request' } }),
});
const result = await client.callTool({ name: 'mock_write', arguments: {} });
expect(JSON.parse(result.content[0].text)).toEqual({ answer: 'once' });
```

Tests (names as given):
- `'approves once through the session that made the call'` (above; the elicitation message contains `MOCK_REASON`).
- `'passes Approve for this turn back as turn'`.
- `'denies on Deny'` and `'denies on decline and cancel'` → `{ answer: 'deny', cause: 'denied' }`.
- `'refuses at once when the client cannot answer'`: `connectClient('')` without `onElicit` → `{ answer: 'deny', cause:
  'unsupported' }`.
- `'refuses a wrong connection key'`: the GM sends `'B'.repeat(22)` → `{ answer: 'deny', cause: 'cancelled' }`, the
  `onElicit` spy never called.
- `'refuses a human endpoint sending the event'`: same answer function on a `kind: 'human'` GM → `cause: 'cancelled'`,
  spy not called.
- `'ends the question when the agent cancels the call'`: `onElicit` never resolves on its own but records its
  `extra.signal`; the client calls with an `AbortController` signal (`client.callTool(params, undefined, { signal })`)
  and aborts once the spy was called; the GM's `emitWithAck` resolves `{ answer: 'deny', cause: 'cancelled' }` and the
  recorded elicitation `extra.signal.aborted` becomes true (the sidecar cancelled its elicitation request); use
  `vi.waitFor` with its default 1,000 ms limit.
- `'asks through a saved agent script call'` and `'asks through restore_backup'`: one each, asserting the GM's
  `emitWithAck` reply is `{ answer: 'once' }` (for the saved script, follow the setup of
  `tests/integration/agentScripts.test.js`; for the restore, `tests/integration/backups*.test.js` — read those first).

- [ ] **Step 2: Run them to see them fail** — `npx vitest run tests/integration/approvalAsk.test.js` FAIL (no ask
recorded, so every ask is refused `cancelled`).

- [ ] **Step 3: Implement** the `askFor` wiring at the three call sites.

- [ ] **Step 4: Run the tests** — PASS. Then `npx vitest run tests/unit/agentScriptTools.test.js
tests/unit/backupTools.test.js tests/unit/contextBudget.test.js` PASS (call sites updated; no tool list change).

- [ ] **Step 5: Full checks and commit**

`npm test`, `npm run typecheck`, `npm run eslint` pass. `git commit -m "feat: each session call carries an approval
question for its own MCP request"`

### Task 6: Client: the approval service chosen by endpoint kind

The owner asked that the agent browser's Ask questions come to the chat, while a human tab keeps its window. This task
gives the client a sidecar-backed approval service and picks it whenever `endpointKind` is `agent`. Turn grants, the
call approval rules and the window are unchanged.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-client`, `wiretap:wiretap-write-approval`,
`wiretap:wiretap-mcp-bridge`, `wiretap:wiretap-backups`, `foundry-vtt:foundry-vtt`.

**Files:**
- Modify: `src/bridge/approvals/approvalQueue.js` (remove the `approvalService` export; `createApprovalQueue` gains
  `idle()` and passes the opener's cause through)
- Create: `src/bridge/approvals/sidecarApproval.js`, `src/bridge/approvals/approvalService.js`
- Modify: `src/bridge/approvals/callApproval.js` (`requestId`; `unsupported` text), `src/bridge/approvals/needs.js`
  (import the summary limits and the `SummaryRow` typedef from `$shared/approvalAsk.js`; no local copies)
- Modify: `src/bridge/scripts/callTool.js` (import from `approvalService.js`; pass `requestId: invocation.requestId`),
  `src/bridge/backup/restoreBackup.js` (same), `src/bridge/foundryBridge.js` (call `setApprovalSocket(socket)` in its
  `connection.onSocket` callback)
- Test: `tests/unit/sidecarApproval.test.js`, `tests/unit/approvalService.test.js` (new);
  `tests/unit/approvalQueue.test.js`, `tests/unit/callApproval.test.js`, `tests/unit/callApprovalWiring.test.js`,
  `tests/unit/restoreBackup.test.js`, `tests/unit/writePermissionGuard.test.js` (imports moved)

**Interfaces:**
- Consumes: `BRIDGE_APPROVAL_ASK`, `BridgeApprovalAskAck` (Task 2); `approvalGrants` (`grants.js`); `openWriteApproval`
  (`src/apps/WriteApprovalApp.js`); `permissionSetting(area, action)` (`shared/writePermissions.js`); `utf8Bytes`.
- Produces:
  - `ApprovalRequest` (typedef in `callApproval.js`) gains `requestId?: string`; `ApprovalAnswer.cause` gains
    `'unsupported'`. `createCallApproval({ connection, requestId, signal, wait, service, now })` passes `requestId` in
    each `service.request(...)`.
  - `DENY_TEXT.unsupported` is built from the asked keys: `"The MCP client cannot answer approval questions. Set
    <settings> to Always allow, or open a GM tab."` where `<settings>` is the asked keys' `permissionSetting(area,
    action)` names joined `", "`; it is at most 256 UTF-8 bytes for all six settings at once (pinned by a test).
  - `createApprovalQueue({ open, grants, timers })` returns `{ request, idle }`; `idle(): boolean` is true when nothing
    waits and no entry is shown. The opener's `onAnswer(answer, cause?)` maps a deny to `cause ?? 'denied'` (window
    close still passes `'closed'`).
  - `src/bridge/approvals/approvalQueue.js` exports `windowApprovals`: `{ request }` of the one window queue (what
    `approvalService` was).
  - `src/bridge/approvals/sidecarApproval.js`: `createSidecarApprovals({ grants, timers, getSocket }): { request }`. One
    `createApprovalQueue` per connection key (a request without one uses its own one-off queue), deleted from the map
    when `idle()` after an answer. Its opener emits `BRIDGE_APPROVAL_ASK` `{ requestId, connection, rows, reason }` with
    an ack on `getSocket()` and calls `onAnswer(ack.answer, ack.cause)` (an ack that is not `{ answer: 'once' | 'turn' |
    'deny' }` → deny `cancelled`); no connected socket → deny `cancelled` at once; its `close()` does nothing (the
    sidecar ends its question when the call ends). Exports the client's instance `sidecarApprovals` over
    `approvalGrants` and the socket held by `setApprovalSocket`.
  - `src/bridge/approvals/approvalService.js`: `setApprovalSocket(socket): void`; `approvalService` `{ request(request),
    grants: approvalGrants }` whose `request` reads `game.settings.get('wiretap', 'endpointKind')` at call time:
    `'agent'` → `sidecarApprovals.request`, anything else → `windowApprovals.request`.

- [ ] **Step 1: Write the failing tests**

`tests/unit/sidecarApproval.test.js` with a fake socket `{ connected: true, emit: vi.fn((event, payload, ack) => ...)
}`:
- `'asks the sidecar with the call\'s requestId and connection'`: `request({ requestId: 'r-1', connection: KEY, keys:
  ['world.change'], rows: [ROW], reason: 'MOCK_REASON', signal })` → emit called with `BRIDGE_APPROVAL_ASK` and exactly
  `{ requestId: 'r-1', connection: KEY, rows: [ROW], reason: 'MOCK_REASON' }`; ack `{ answer: 'turn' }` → resolves `{
  answer: 'turn' }`.
- `'passes a deny cause through'` (`unsupported`, `timeout`, `denied`).
- `'asks one question at a time per connection key'`: two requests on KEY → one emit until the first acks; a request on
  another key emits at once.
- `'re-checks the turn grant before the next question'`: the first answers `turn` (the test grants the keys as
  `createCallApproval` would) → the second resolves `{ answer: 'covered' }` with no second emit.
- `'denies at once with no connected socket'` and `'denies a malformed ack as cancelled'`.
- `'drops the queue of a key once idle'` (an internal `size()` is not exported; assert through behaviour: after both
  answered, a third request on KEY emits at once).

`tests/unit/approvalService.test.js`: with `globalThis.game.settings.get` stubbed: `'routes to the sidecar on an agent
client'`, `'routes to the window on a human client'`, `'reads the kind at each request'` (switch between two requests).

`tests/unit/callApproval.test.js`: `'sends the call\'s requestId with the question'`; `'words an unsupported deny with
the settings to change'` (keys of all six settings → text names every `permissionSetting` name, says `Always allow` and
`open a GM tab`, `utf8Bytes(text) <= 256`, code `APPROVAL_DENIED`).

`tests/unit/approvalQueue.test.js`: `'reports idle only when nothing waits or shows'`; `'passes the opener\'s deny cause
through'`.

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run tests/unit/sidecarApproval.test.js tests/unit/approvalService.test.js
tests/unit/callApproval.test.js tests/unit/approvalQueue.test.js` — FAIL.

- [ ] **Step 3: Implement** the modules and the import moves listed under Files.

- [ ] **Step 4: Run the tests** — the four files PASS; then `npm test` (the wiring and restore tests pass with the moved
imports; `tests/unit/foundryBridge.*.test.js` still pass with `setApprovalSocket` called).

- [ ] **Step 5: Full checks and commit**

`npm test`, `npm run typecheck`, `npm run eslint` pass. `git commit -m "feat: an agent client asks write approvals
through the sidecar"`

### Task 7: Integration: the real client approval stack against the sidecar

The owner asked that Ask writes made by the agent come to the chat, with turn grants meaning what they mean today. This
task runs the real client approval modules (`createCallApproval`, `approveWrite`, `sidecarApprovals`, the grant store)
inside a fake agent GM against the real sidecar and an SDK client that answers elicitations, so the whole chain is
tested once before the browser exists.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-write-approval`, `wiretap:wiretap-build-test`.

**Files:**
- Create: `tests/integration/agentApproval.test.js`

**Interfaces:**
- Consumes: `createSidecarApprovals({ grants, timers, getSocket })` (Task 6), `createGrantStore({ now })`
  (`src/bridge/approvals/grants.js`), `createCallApproval`, `approveWrite` (`callApproval.js`), `needOf`,
  `createNeedList` (`needs.js`); harness `connectGm({ kind: 'agent', answer })`, `connectClient('', { onElicit })`.
- Produces: tests only.

The fake GM's `answer(request)` builds one `createCallApproval({ connection: request.connection, requestId:
request.requestId, signal, wait, service })` per call (`wait` a no-op `{ pause() {}, resume() {} }` object; `service` =
`{ request: approvals.request, grants }` with one `createSidecarApprovals` and one grant store shared by the GM), runs
`approveWrite(approval, { dryRun: false, reason: 'MOCK_REASON' }, prepare)` with a `prepare` adding one world-change
need, and acks `{ ok: true, result: 'written' }` or `{ ok: false, error: { code, message } }` from the thrown
`ScriptError`. Read `tests/unit/callApprovalWiring.test.js` for how those modules are driven without Foundry, and
`tests/integration/copyTools.test.js` for loading client modules in a `// @vitest-environment node` integration test
(use the same environment line).

- [ ] **Step 1: Write the tests**

- `'writes after Approve this request'` → result `written`, one elicitation.
- `'a turn grant answers the next call with no question'`: first call answered "Approve for this turn", second call in
  the same session → `written` and the `onElicit` spy was called once in total.
- `'a turn grant of one session does not cover another'`: second client asks again.
- `'asks one question at a time per session and a turn grant answers the waiting call'`: two calls started together in
  one session; while the first question is open, the spy has been called once; answering it "Approve for this turn"
  makes both calls return `written` with no second question (Review Focus 5).
- `'refuses with the settings named when the client cannot answer'`: client without `onElicit` → `isError` result whose
  text starts `APPROVAL_DENIED` and contains `worldChanges` and `Always allow`.
- `'Deny writes nothing'` → `APPROVAL_DENIED` text.

- [ ] **Step 2: Run them** — `npx vitest run tests/integration/agentApproval.test.js` PASS. A failure here is a defect
in the sidecar or client approval modules: fix it in the module at fault, not in the test.

- [ ] **Step 3: Full checks and commit**

`npm test`, `npm run typecheck`, `npm run eslint` pass. `git commit -m "test: an agent client's Ask reaches the MCP
session and turn grants hold"`

### Task 8: Agent file and the `--agent` start option

The owner asked for the smallest setup: "one small local file + one start option", password optional with a warning.
This task reads and checks the agent file and adds the `--agent` flag. Nothing starts a browser yet.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-sidecar`.

**Files:**
- Create: `server/agentFile.ts`
- Modify: `server/serverMode.ts` (add `resolveAgent` beside `resolveMode`)
- Test: `tests/unit/agentFile.test.js` (new), `tests/unit/serverMode.test.js`

**Interfaces:**
- Consumes: `defaultConfigRoot()`, `refuseSymbolicLink(target, purpose)` (`server/mcpConfigFile.ts`; do NOT call
  `ensureWiretapDir`, which creates the folder); `ALLOWED_ORIGINS` (`server/origins.ts`); `cleanForLog`.
- Produces, `server/agentFile.ts`:
  - `AGENT_FILE_NAME = 'agent.json'`; `DEFAULT_FOUNDRY_URL = 'http://localhost:30000'`.
  - `export interface AgentConfig { user: string; password?: string; foundryUrl: string; browserPath?: string }` —
    `password` is absent (never `""`) when the file has none or an empty one; `foundryUrl` is the URL's origin.
  - `agentFilePath(root: string = defaultConfigRoot()): string` → `<root>/.wiretap/agent.json`.
  - `parseAgentConfig(text: string): { ok: true; config: AgentConfig } | { ok: false; problem: string }` with these
    fixed problem texts (each at most 256 bytes; none ever contains a value from the file except a key name or the
    origin, both through `cleanForLog(value, 64)`):
    - `JSON.parse` throws → `'the file is not valid JSON'` (the parser's own message can quote the password; never use
      it).
    - Not a plain object → `'the file must hold one JSON object'`.
    - An own key other than the four → `'unknown key "<key>"'` (first one found).
    - `user` missing or not a non-empty string → `'"user" must be the name of a Foundry user'`.
    - `password` present and not a string → `'"password" must be a string'`.
    - `foundryUrl` present and not a string that `new URL` parses with protocol `http:` or `https:` → `'"foundryUrl"
      must be an http address'`.
    - The origin not in `ALLOWED_ORIGINS` → `'the Foundry address <origin> is not an allowed origin (<ALLOWED_ORIGINS
      joined ", ">)'`.
    - `browserPath` present and not a non-empty string → `'"browserPath" must be the path of a browser executable'`.
  - `readAgentFile(root?: string): { kind: 'missing'; path: string } | { kind: 'invalid'; path: string; problem: string
    } | { kind: 'ok'; path: string; config: AgentConfig }` — synchronous; `refuseSymbolicLink` on the `.wiretap` folder
    and on the file (purpose `'read the agent file'`); a refusal → `invalid`, problem `'a symbolic link is refused'`;
    `ENOENT` on the folder or the file → `missing`; another read error → `invalid`, problem `'the file cannot be read
    (<error code>)'`.
- Produces, `server/serverMode.ts`: `resolveAgent(argv: string[]): boolean` → `argv.includes('--agent')`.

- [ ] **Step 1: Write the failing tests**

`tests/unit/agentFile.test.js` (`// @vitest-environment node`; files under `scratchRoot('agent-file')`):
- `'reads a full file'` → config equals the input with `foundryUrl` `'http://localhost:30000'`.
- `'defaults foundryUrl and treats an empty password as none'`.
- `'reports a missing file and a missing folder as missing without creating anything'` (the `.wiretap` folder still does
  not exist afterwards).
- One test per problem above, each named after it (for example `'refuses an unknown key'`, `'refuses a non-http
  foundryUrl'`, `'refuses a Foundry address outside the allowed origins'`, `'refuses a symbolic link'` — create the link
  with `fs.symlinkSync` and skip that one test with `it.skipIf` when the platform refuses to create it).
- `'an unparsable file names no file text'`: text `'{"user":"MOCK","password":"MOCK_SECRET_PW"'` (truncated) → problem
  exactly `'the file is not valid JSON'` (Review Focus 1).
- `'no problem text holds the password'`: for each malformed variant carrying `"password": "MOCK_SECRET_PW"`, the
  problem does not contain `MOCK_SECRET_PW`.

`tests/unit/serverMode.test.js`: `'reads --agent alone and with --mcp-only'`, `'is off without --agent'`, and
`resolveMode(['--agent'], {})` still returns `'full'`.

- [ ] **Step 2: Run them to see them fail** — `npx vitest run tests/unit/agentFile.test.js
tests/unit/serverMode.test.js`.

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run the tests** — PASS.

- [ ] **Step 5: Full checks and commit**

`npm test`, `npm run typecheck`, `npm run eslint` pass. `git commit -m "feat: read the local agent file and the --agent
start option"`

### Task 9: Agent browser driver (`playwright-core`)

The owner chose "1": the sidecar runs the agent browser itself with `playwright-core`. This task wraps the browser:
which browser to launch, the one context and its storage values, the login through `/join` with each failure classified,
and the events that mean the session was lost. The supervisor (Task 10) uses it only through the `BrowserLauncher`
interface, so it can be tested with fakes.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-sidecar`, `foundry-vtt:foundry-vtt`.

**Files:**
- Create: `server/agentBrowser.ts`
- Modify: `package.json` (`"playwright-core": "^1.60.0"` under `dependencies`, same version line as `@playwright/test`),
  `package-lock.json` (by `npm install`)
- Test: `tests/unit/agentBrowser.test.js` (new)

**Interfaces:**
- Consumes: `AgentConfig` (Task 8); `playwright-core` `chromium` (static import) and its `Browser`, `BrowserContext`,
  `Page` types.
- Produces:
  - `AGENT_VIEWPORT = { width: 1920, height: 1080 }`; `JOIN_SUBMIT_WAIT_MS = 15_000` (from the join click to `/game`);
    `GAME_READY_WAIT_MS = 60_000` (from `/game` to `game.ready`; the e2e login fixture uses the same bound).
  - `export type LoginFailure = 'unreachable' | 'no-world' | 'unknown-user' | 'wrong-password' | 'timeout' |
    'unexpected'`.
  - `export type LostCause = 'left the game page' | 'page closed' | 'page crashed' | 'browser closed'`.
  - `export type LaunchCandidate = { executablePath: string } | { channel: 'chrome' | 'msedge' }`;
    `browserCandidates(browserPath?: string): LaunchCandidate[]` → `[{ executablePath }]` when given, else `[{ channel:
    'chrome' }, { channel: 'msedge' }]`.
  - `launchOptions(candidate: LaunchCandidate): LaunchOptions` → the candidate plus `{ headless: true, handleSIGINT:
    false, handleSIGTERM: false, handleSIGHUP: false }`.
  - `agentStorageEntries(sidecarUrl: string): [string, string][]` → `[['core.noCanvas', 'true'],
    ['wiretap.endpointKind', '"agent"'], ['wiretap.serverUrl', JSON.stringify(sidecarUrl)]]`. The context's init script
    writes them with `localStorage.setItem` inside `try/catch` (a page without storage access, such as `about:blank`,
    throws `SecurityError`).
  - `export interface AgentSession { userId: string; role: number; onLost(listener: (cause: LostCause) => void): void;
    close(): Promise<void> }` — `onLost` fires at most once: on a main-frame navigation to a path other than `/game`,
    page `close`, page `crash`. `close()` closes the context and never throws.
  - `export interface AgentBrowser { login(config: AgentConfig, sidecarUrl: string): Promise<{ ok: true; session:
    AgentSession } | { ok: false; failure: LoginFailure }>; onDisconnected(listener: () => void): void; close():
    Promise<void> }` — `login` makes one new context (viewport `AGENT_VIEWPORT`, init script above) and one page, and
    never throws; on a failure it closes that context.
  - `export interface BrowserLauncher { launch(browserPath?: string): Promise<AgentBrowser | undefined> }` — `undefined`
    when no candidate launched; never throws.
  - `createPlaywrightLauncher(launch?: (options: LaunchOptions) => Promise<Browser>): BrowserLauncher` (default
    `chromium.launch`): tries `browserCandidates(browserPath)` in order, first success wins; never downloads.
  - `loginPage(page: LoginPage, config: AgentConfig): Promise<{ ok: true; userId: string; role: number } | { ok: false;
    failure: LoginFailure }>` where `LoginPage` is the subset of `Page` it calls (`goto`, `url`, `evaluate`,
    `selectOption`, `fill`, `click`, `waitForURL`, `waitForFunction`). Steps and classification:
    1. `goto(<foundryUrl>/join)` throws → `unreachable`.
    2. The page path after it is not `/join` (Foundry sends a server with no running world to `/setup`, `/auth` or
       `/license`) → `no-world`.
    3. No option of `select[name="userId"]` whose text is exactly `config.user` (read with `evaluate`) → `unknown-user`;
       else `selectOption` by that option's value.
    4. When `config.password` is set, `fill('input[name="password"]', password)`.
    5. `click('button[name="join"]')`, then `waitForURL('**/game', { timeout: JOIN_SUBMIT_WAIT_MS })`; still on `/join`
       when it times out → `wrong-password` (INFERRED: Foundry keeps a refused join on `/join` and shows a notice; the
       e2e tests cover only the success path).
    6. `waitForFunction(() => game.ready === true, { timeout: GAME_READY_WAIT_MS })` times out → `timeout`.
    7. Read `{ userId: game.user.id, role: game.user.role }`. Any other throw at any step → `unexpected`. No step logs,
       and no thrown text leaves the function.

- [ ] **Step 1: Write the failing tests**

`tests/unit/agentBrowser.test.js` (`// @vitest-environment node`), with a fake `LoginPage` whose methods are `vi.fn`s:
- `'tries browserPath alone when given'`; `'tries Chrome then Edge'` (fake `launch` fails Chrome → Edge launched);
  `'returns undefined when no browser launches and never downloads'` (every candidate fails; the candidates seen are
  exactly the two channels); `'launches headless with the signal handlers off'`.
- `'stores noCanvas, the agent kind and the sidecar address as Foundry client settings'` → the exact three entries.
- `'logs in and reads the user id and role'` (fills the password only when set; selects by the option value).
- `'classifies an unreachable server'`, `'classifies a server with no world'` (url `/setup`), `'classifies an unknown
  user'`, `'classifies a refused password'`, `'classifies a world that never becomes ready'`.
- `'a throwing Playwright call becomes a failure word'`: `fill` rejects `new Error('typed MOCK_SECRET_PW')` → `{ ok:
  false, failure: 'unexpected' }` and `JSON.stringify(outcome)` has no `MOCK_SECRET_PW` (Review Focus 2).

- [ ] **Step 2: Run them to see them fail** — `npx vitest run tests/unit/agentBrowser.test.js`.

- [ ] **Step 3: Add the dependency and implement**

Run `npm install playwright-core@^1.60.0 --save`, then `npm ls playwright-core`: expected one `1.60.x` version (deduped
with `@playwright/test`'s). Implement `server/agentBrowser.ts`. Watch on the page: `framenavigated` for the main frame
(lost when the path is not `/game`), `close`, `crash`; on the browser: `disconnected`.

- [ ] **Step 4: Run the tests** — PASS.

- [ ] **Step 5: Full checks and commit**

`npm test`, `npm run typecheck`, `npm run eslint` pass. `git add server/agentBrowser.ts tests/unit/agentBrowser.test.js
package.json package-lock.json`; `git commit -m "feat: drive an installed Chrome or Edge as the agent browser"`

### Task 10: Agent runner supervisor

The owner wants the agent to work while they are away ("I can use it remotely"), so it must come back on its own. This
task builds the supervisor: one login at a time, ready only when the sidecar holds the agent endpoint, recovery from a
lost page, a crash, a restart or a world that is not running, with back-off, and the log lines the design lists. It is
not started by the sidecar yet (Task 11).

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-sidecar`, `wiretap:wiretap-mcp-bridge`.

**Files:**
- Create: `server/agentRunner.ts`
- Modify: `server/foundryBridge.ts` (two new members of the returned bridge; the identify refusal path in
  `handleConnection`)
- Test: `tests/unit/agentRunner.test.js` (new), `tests/unit/foundryBridge.agentWatch.test.js` (new)

**Interfaces:**
- Consumes: `AgentConfig`, `agentFilePath` (Task 8); `BrowserLauncher`, `AgentBrowser`, `AgentSession`, `LoginFailure`,
  `LostCause` (Task 9); `bridge.subscribe(listener): () => void` (existing).
- Produces, `server/foundryBridge.ts`:
  - `hasEndpoint(kind: EndpointKind, userId: string): boolean` — a registered endpoint of that kind and user id exists.
  - `onIdentifyRefused(listener: (refusal: { userId?: string; code: string }) => void): () => void` — called for every
    refused identify, after the existing refusal log; `userId` is the payload's `userId` when it is a string of at most
    64 characters. Returns the unsubscribe.
- Produces, `server/agentRunner.ts`:
  - `BACKOFF_FIRST_MS = 1_000`, `BACKOFF_MAX_MS = 60_000`, `BACKOFF_RESET_MS = 300_000`, `READY_WAIT_MS = 30_000` (from
    login to the agent endpoint in the registry), `AGENT_LOG_PREFIX = 'Wiretap agent | '`.
  - `nextDelay(previous: number | undefined): number` → `BACKOFF_FIRST_MS` when undefined, else `Math.min(previous * 2,
    BACKOFF_MAX_MS)`.
  - `export type AgentRunnerState = 'stopped' | 'starting' | 'ready' | 'retrying'`.
  - `export interface AgentRunnerDeps { config: AgentConfig; filePath: string; sidecarUrl: string; launcher:
    BrowserLauncher; bridge: Pick<FoundryBridge, 'subscribe' | 'hasEndpoint' | 'onIdentifyRefused'>; log: (line: string)
    => void; timers?: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout }; now?: () => number }`.
  - `createAgentRunner(deps: AgentRunnerDeps): { start(): void; stop(): void; state(): AgentRunnerState }`.
- Behaviour (each log line starts with `AGENT_LOG_PREFIX`; the text after it is given):
  1. `start()`: logs `starting as <user>`; when `config.password` is absent, also `warning: the agent user has no
     password; anyone who can reach Foundry can log in as this Assistant GM`. Then attempts.
  2. Attempt: with no browser, `launcher.launch(config.browserPath)`; `undefined` → `no browser found: install Chrome or
     Edge, or set "browserPath" in <filePath>`, state `stopped`, no retry. Keep the browser across attempts; its
     `onDisconnected` drops it (next attempt relaunches) and counts as a loss `browser closed`.
  3. `login` failure → `login failed: <failure>` then `retrying in <n> s`. `unknown-user` and `wrong-password` wait
     `BACKOFF_MAX_MS` at once; the others take `nextDelay`.
  4. Success → `logged in as <user>`; `role === 4` → `warning: <user> is a Gamemaster; an Assistant GM is enough` (once
     per runner). Then wait, through `bridge.subscribe`, for `bridge.hasEndpoint('agent', session.userId)` (also checked
     at once): true → state `ready`, log `ready`, remember `now()`. An identify refusal whose `userId` is the session's
     → `Foundry refused the agent's identify: <code>`, close the session, wait `BACKOFF_MAX_MS`. `READY_WAIT_MS` passing
     → treated as a loss `the Wiretap client did not identify`.
  5. Loss (`session.onLost`, browser disconnected, the ready wait) → `lost (<cause>)`, close the session, then `retrying
     in <n> s` where the delay restarts at `BACKOFF_FIRST_MS` when the session had been ready for at least
     `BACKOFF_RESET_MS`, else `nextDelay` of the last delay. `n` is the delay in whole seconds.
  6. Only one attempt runs at a time; a loss during an attempt is handled once.
  7. `stop()` is synchronous: marks stopped, clears every timer, unsubscribes both bridge listeners, starts
     `session.close()` and `browser.close()` (their rejections caught and ignored), logs `stopped`. A result that
     arrives after `stop()` is closed and ignored. A second `stop()` does nothing.
  8. The runner never logs a thrown value's text or the password; a throw from a dependency is logged as the fixed text
     `unexpected failure` and handled as a loss.

- [ ] **Step 1: Write the failing tests**

`tests/unit/agentRunner.test.js` with `vi.useFakeTimers()`, a fake `launcher` (scripted `login` outcomes, sessions whose
`onLost` the test can fire, a browser whose `onDisconnected` the test can fire), a fake bridge (`subscribe` list,
settable `hasEndpoint`, an `onIdentifyRefused` the test can fire) and `log = vi.fn()`. Config `{ user: 'MOCK_AGENT',
password: 'MOCK_SECRET_PW', foundryUrl: 'http://localhost:30000' }`.
- `'is ready only once the registry shows an agent endpoint for the user'`: after login, state `starting`; set
  `hasEndpoint('agent', 'u1')` true and notify → `ready`, a line `Wiretap agent | ready`.
- `'does not count a human endpoint of the same user'`.
- `'recovers by a fresh login when the page leaves the game'`: ready, fire `onLost('left the game page')` → lines `lost
  (left the game page)`, `retrying in 1 s`; advance 1,000 ms → a second `login` call; the first session closed.
- `'relaunches the browser after it crashes'`: fire `onDisconnected` → after the delay `launch` called twice.
- `'backs off 1, 2, 4 ... 60 s and caps there'`: login keeps failing `unreachable`; the `retrying in` values are `1, 2,
  4, 8, 16, 32, 60, 60`.
- `'resets the delay after 5 minutes ready'`: one loss after 299,999 ms ready continues the sequence; one after 300,000
  ms waits 1 s.
- `'keeps retrying while Foundry has no world, then becomes ready'`: `no-world` three times, then success → ready
  (Review Focus 4).
- `'backs off at the cap for a wrong password or unknown user and logs each attempt'`.
- `'backs off at the cap when identify is refused'` (code `NOT_GM`; the line names the code).
- `'treats a missing identify as a loss after 30 s'`.
- `'warns when the agent user is a Gamemaster'` and `'warns at start when there is no password'` (only without one).
- `'stops when no browser is found and names browserPath'` → state `stopped`, the line names `browserPath` and the file
  path, no timer pending.
- `'stop closes the browser, clears timers and logs stopped'`: `vi.getTimerCount()` is 0 after `stop()`; a login that
  resolves after `stop()` is closed and logs nothing.
- `'never logs the password'`: run every path above once more in one test with a login that also rejects `new
  Error('MOCK_SECRET_PW')` → no logged line contains `MOCK_SECRET_PW`, and the rejection is logged as `unexpected
  failure` (Review Focus 2).

`tests/unit/foundryBridge.agentWatch.test.js`: `'hasEndpoint matches kind and user id'`; `'tells listeners about a
refused identify with its user id and code'` (a non-GM identify → `{ userId: 'u-1', code: 'NOT_GM' }`); `'leaves out a
user id that is not a short string'`; `'stops telling an unsubscribed listener'`.

- [ ] **Step 2: Run them to see them fail** — `npx vitest run tests/unit/agentRunner.test.js
tests/unit/foundryBridge.agentWatch.test.js`.

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run the tests** — PASS.

- [ ] **Step 5: Full checks and commit**

`npm test`, `npm run typecheck`, `npm run eslint` pass. `git commit -m "feat: supervise the agent browser with recovery
and back-off"`

### Task 11: Composition: the sidecar starts and disposes the runner

This task finishes the owner's "one small local file + one start option": `npm run server:start -- --agent` reads the
file and starts the runner once both ports are bound; `dispose()` stops the runner first.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-sidecar`.

**Files:**
- Modify: `server/agentRunner.ts` (add `startAgent`), `server/server.ts` (`options.agent`, start after `ready`, first
  step of `dispose`), `server/index.ts` (pass `agent` when `resolveAgent` is true)
- Test: `tests/unit/startAgent.test.js` (new), `tests/integration/agentRunner.test.js` (new)

**Interfaces:**
- Consumes: `readAgentFile(root)` (Task 8), `createPlaywrightLauncher()` (Task 9), `createAgentRunner(deps)` (Task 10),
  `resolveAgent(argv)` (Task 8).
- Produces:
  - `export interface AgentOptions { root?: string; launcher?: BrowserLauncher; log?: (line: string) => void }` in
    `server/agentRunner.ts`.
  - `startAgent(options: AgentOptions & { sidecarPort: number; bridge: AgentRunnerDeps['bridge'] }): { stop(): void } |
    undefined`: `readAgentFile(options.root)`; `missing` → one line `Wiretap agent | no agent file: create <path> with {
    "user": "<Foundry user name>" } to run the agent` and `undefined`; `invalid` → one line `Wiretap agent | agent file
    <path>: <problem>; the agent does not start` and `undefined`; `ok` → `createAgentRunner({ config, filePath: path,
    sidecarUrl: 'http://127.0.0.1:' + sidecarPort, launcher: options.launcher ?? createPlaywrightLauncher(), bridge, log
    })`, `start()`, returned. `log` defaults to `console.log`.
  - `createWiretapServer(port, mcpPort, mode, options)`: `options.agent?: AgentOptions`. When given, once `ready`
    resolves and unless `dispose` already ran, call `startAgent({ ...options.agent, sidecarPort: <the bound Socket.IO
    port>, bridge })`. `dispose()` (still synchronous) calls the runner's `stop()` first, inside the existing nested
    try/finally chain, then the terminal, mirror, MCP, bridge and Socket.IO steps as today. Without `options.agent`
    nothing reads the file.
  - `server/index.ts`: `createWiretapServer(port, mcpPort, mode, resolveAgent(argv) ? { agent: {} } : {})`.

- [ ] **Step 1: Write the failing tests**

`tests/unit/startAgent.test.js` (scratch roots; a fake launcher):
- `'says where the file goes when there is none and starts nothing'` (one line containing the path and `"user"`;
  launcher not called).
- `'logs the problem and starts nothing for an invalid file'`.
- `'starts the runner for a valid file'` (launcher called with the file's `browserPath`).
- `'logs no password on any path'` (valid file with `MOCK_SECRET_PW`, an invalid file with it, a truncated file with it:
  no line contains it).

`tests/integration/agentRunner.test.js` (`// @vitest-environment node`; `reservePort()` ports; `agentScripts` scratch
root; a fake launcher whose `login` connects a Socket.IO client to the given `sidecarUrl` and identifies `{
protocolVersion: PROTOCOL_VERSION, userId: 'u-agent', userName: 'MOCK_AGENT', isGM: true, kind: 'agent', dom: true }`,
returning a session with that `userId`):
- `'starts the runner after both ports are bound and becomes ready'` (a `Wiretap agent | ready` line within
  `vi.waitFor`'s default limit).
- `'dispose stops the runner before the servers close'`: the fake browser's `close` spy is called during `dispose()`,
  before the fake client sees its socket disconnect; a `stopped` line is logged; both ports are free afterwards.
- `'runs without an agent when the file is missing'`: a no-file line, and the MCP port answers an initialize.
- `'reads nothing without the agent option'`: no `Wiretap agent` line at all.

- [ ] **Step 2: Run them to see them fail.**

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run the tests** — PASS; also `npx vitest run tests/integration/serverDispose.test.js
tests/integration/serverStartup.test.js` PASS unchanged.

- [ ] **Step 5: Manual smoke check (no Foundry needed)**

With no `.wiretap/agent.json` in the module root, run the sidecar off the shared e2e ports 31416-31419, in Git Bash:
`WIRETAP_PORT=32901 WIRETAP_MCP_PORT=32902 npm run server:start -- --agent --mcp-only`, awaited with a 15 s timeout so
it moves to the background; read its output, then stop the background task. Expected: the usual ready lines plus one
`Wiretap agent | no agent file: create <module root>/.wiretap/agent.json ...` line, and the sidecar keeps running. Do
not create an agent file in the module root.

- [ ] **Step 6: Full checks and commit**

`npm test`, `npm run typecheck`, `npm run eslint` pass. `git commit -m "feat: npm run server:start -- --agent runs the
agent browser"`

### Task 12: E2E: agent round trip and an Ask answered by elicitation

The owner asked for a headless agent that works with no human tab and asks its Ask questions in the chat. This task
proves both against the live Foundry: the runner logs in as an Assistant test user, identifies, serves a
`create_documents` call with no human tab open, and an update set to Ask is answered through the SDK client's
elicitation handler.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test` (read its
`references/e2e-tool-specs.md` and `references/e2e-foundry-server.md`), `wiretap:wiretap-write-approval`,
`foundry-vtt:foundry-vtt`.

**Files:**
- Create: `tests/e2e/agentSidecar.mjs`, `tests/e2e/agentUser.js`, `tests/e2e/agentRunner.spec.js`
- Modify: `tests/e2e/sidecar.js` (add `startAgentSidecar`), `tests/e2e/users.js` (add `AGENT_USER`),
  `tests/e2e/registryCore.js` (the User guard at lines 336, 407 and 519), `tests/unit/e2eRegistry.test.js`,
  `tests/unit/e2eSidecarStore.test.js`

**Interfaces:**
- Consumes: `createWiretapServer(..., { agent: { root } })` (Task 11); `scratchRoot`; `SIDECAR_PORT`, `E2E_MCP_PORT`,
  `GATE_OBSERVER_PORT` (`tests/e2e/ports.js`); `login(page, user)` (`tests/e2e/fixtures.js`); `recordDocument`,
  `teardownRecorded`, `settleRegistry`, `assertSettled`, `E2E_PREFIX` (`tests/e2e/registry.js`); `setPermissions`,
  `recordGateSettings`, `restoreGateSettings` (`tests/e2e/gates.js`); `createArguments`, `idOf`
  (`tests/e2e/writeHelpers.js`); `bridge.hasEndpoint` (Task 10).
- Produces:
  - `tests/e2e/users.js`: `AGENT_USER = 'Wiretap E2E Agent'` (carries the running-list prefix).
  - `tests/e2e/agentSidecar.mjs`: like `gateSidecar.mjs` (`mcp-only` on `SIDECAR_PORT` and `E2E_MCP_PORT`, agent-script
    scratch root, the loopback observer on `GATE_OBSERVER_PORT` refusing a foreign Host) plus `agent: { root }` where
    `root = scratchRoot('agent-runner-e2e')` and `<root>/.wiretap/agent.json` is written before the server starts with
    `{ "user": AGENT_USER, "foundryUrl": "http://localhost:30000" }` (no password: the test world's users have none).
    The observer answers `GET /?ids=<comma-separated user ids>` with `{ agent: string[], human: string[], socketIds:
    string[] }`: which of the given ids have an endpoint of each kind (`server.bridge.hasEndpoint(kind, id)`) and the
    connected socket ids.
  - `tests/e2e/sidecar.js`: `startAgentSidecar(): Promise<ChildProcess>` → `launch('npx tsx tests/e2e/agentSidecar.mjs',
    [SIDECAR_PORT, E2E_MCP_PORT, GATE_OBSERVER_PORT])`.
  - `tests/e2e/agentUser.js`: `createAgentUser(page): Promise<string>` (on a logged-in GM page: refuses when a user
    named `AGENT_USER` exists and is not on the running list, else `User.create({ name: AGENT_USER, role:
    CONST.USER_ROLES.ASSISTANT })`, then `recordDocument(page, { documentName: 'User', id, name: AGENT_USER })` (use the
    entry shape `entryProblem` in `registryCore.js` accepts), returns the id); `readObservation(ids: string[]):
    Promise<{ agent: string[]; human: string[]; socketIds: string[] }>`.
  - `tests/e2e/registryCore.js`: the three guards refuse a User when `document.id === game.user.id` or `document.role
    === CONST.USER_ROLES.GAMEMASTER` (in place of `document.isGM`), so a prefixed Assistant can be torn down and swept,
    and a Gamemaster never.

- [ ] **Step 1: Unit tests for the guard and the e2e starter**

`tests/unit/e2eRegistry.test.js`: give the fake User documents a `role` (the fakes at lines 653-655 and 777); add
`'tears down a prefixed Assistant user'` (role 3 → deleted) and `'refuses a prefixed Gamemaster user'` (role 4 → refused
at inspection, teardown and sweep). `tests/unit/e2eSidecarStore.test.js`: hold `agentSidecar.mjs` to the same
agent-script scratch-root rule as the other two starters. Run `npx vitest run tests/unit/e2eRegistry.test.js
tests/unit/e2eSidecarStore.test.js`: FAIL, then implement the guard and the starter, then PASS.

- [ ] **Step 2: Write the spec `tests/e2e/agentRunner.spec.js`**

`beforeAll`: a GM page (`login(page)`) → `settleRegistry` as the other write specs do, `recordGateSettings(page)`,
`gmUserId = await page.evaluate(() => game.user.id)`, `agentUserId = await createAgentUser(page)`; then `sidecar = await
startAgentSidecar()`; then poll `readObservation([agentUserId])` until `agent` includes it (a process start: browser
launch and login; limit 90,000 ms, step 1,000 ms). `afterAll` (in `finally` order): `stopSidecar(sidecar)` first (closes
the agent browser), then on a GM page `restoreGateSettings`, `teardownRecorded`, `assertSettled`.

Tests:
- `'serves create_documents with no human tab open'`: close every GM page; `readObservation([agentUserId, gmUserId])`
  shows `human` empty and `agent` = `[agentUserId]`; an SDK client on `E2E_MCP_PORT` calls `create_documents` for one
  Actor named `${E2E_PREFIX}Agent Actor` (`createArguments`) → not `isError`; then a new GM page logs in and records the
  created id at once (`idOf`) — the running list's sweep catches the prefixed Actor if the run dies in between; the
  Actor exists with that name.
- `'asks an update set to Ask through the MCP client and writes after Approve this request'`: on the GM page
  `setPermissions(page, ['worldChanges'], 'ask')`, then close the GM page; a client with `capabilities: { elicitation: {
  form: {} } }` and an `ElicitRequestSchema` handler answering `{ action: 'accept', content: { choice: 'Approve this
  request' } }` calls `update_documents` renaming the Actor with `reason: 'MOCK_REASON'` → not `isError`; the handler
  was called once and its message contains `MOCK_REASON` and `World changes`; a GM page reads the new name.
- `'refuses an Ask at once for a client without elicitation'`: a client with no capability calls the same update →
  result text starts with `APPROVAL_DENIED` and names `worldChanges`; the name is unchanged.

Waits: every in-page wait at most 1,000 ms; the agent becoming ready, `login` and Foundry boots are process starts.

- [ ] **Step 3: Run the e2e spec**

Before: `Get-NetTCPConnection -LocalPort 30000,31416,31417,31418,31419 -State Listen` returns nothing (PowerShell), and
no other e2e run (this project's or titan's) is active; else wait. Chrome or Edge must be installed (the runner never
downloads). Run `npx playwright test tests/e2e/agentRunner.spec.js`. Expected: 3 passed. A failure in the agent's login
or identify is debugged from the sidecar output (the runner's `Wiretap agent |` lines), never by raising a wait.

- [ ] **Step 4: Run the full e2e suite once** — `npx playwright test` passes (the registry guard change touches every
spec's teardown).

- [ ] **Step 5: Post-e2e build hygiene**

`npm run build`; recycle `dist/registerProbe.js`, `dist/registerProbe.js.map`, `dist/TerminalConnection.svelte.js`,
`dist/TerminalConnection.svelte.js.map` with `trash` (forward slashes; check each is gone); `npm run check:release`
passes.

- [ ] **Step 6: Full checks and commit**

`npm test`, `npm run typecheck`, `npm run eslint` pass. `git commit -m "test: e2e for the headless agent and Ask by
elicitation"`

### Task 13: E2E: Foundry restart recovery; idle cost measured

The owner wants to leave the agent running while away, so it must come back after Foundry restarts without anyone
logging in. This task restarts the live Foundry from the test harness and checks the agent is ready again with no human,
then measures the agent's idle memory and CPU once, as the design's acceptance asks.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test` (read
`references/e2e-foundry-server.md` first).

**Files:**
- Modify: `scripts/e2e-foundry-server.mjs` (a `FOUNDRY_WATCH_PID` override of `watchPid`)
- Create: `tests/e2e/foundryRestart.js`, `tests/e2e/agentRestart.spec.js`
- Modify: `docs/experiments/2026-10-m0-results.md` (the measurement, next to E3)
- Test: `tests/unit/e2eFoundryWatchPid.test.js` (new) for the override

**Interfaces:**
- Consumes: `startAgentSidecar`, `stopSidecar`, `createAgentUser`, `readObservation`, `AGENT_USER` (Task 12); `login`;
  `killTree`, `isPortInUse(host, port)` (`scripts/lib/superviseServer.mjs`).
- Produces:
  - `scripts/e2e-foundry-server.mjs`: when `FOUNDRY_WATCH_PID` is set it must be a positive integer, and it replaces the
    picked `watchPid`; any other value exits 1 with `[e2e-server] FOUNDRY_WATCH_PID must be a process id`. Extract the
    choice as `export function resolveWatchPid(env, picked): number | undefined` in `scripts/lib/superviseServer.mjs` so
    it is unit-tested (env value → that pid; unset → `picked`; `'abc'`, `'0'`, `'-1'` → throws).
  - `tests/e2e/foundryRestart.js`: `restartFoundry(): Promise<void>`:
    1. Find the pid listening on :30000 (PowerShell `(Get-NetTCPConnection -LocalPort 30000 -State
       Listen).OwningProcess`).
    2. End its process tree (`taskkill /PID <pid> /T /F`) and wait until :30000 is free (`isPortInUse`, 1,000 ms steps,
       limit 30,000 ms: a process ending).
    3. Spawn `node scripts/e2e-foundry-server.mjs` (module root as cwd, `windowsHide: true`, `stdio: 'ignore'`) with
       `FOUNDRY_WATCH_PID` = `String(process.ppid)` (the Playwright runner, the parent of the worker), so the new server
       ends with the run, not with a worker that a failed test restarts.
    4. Wait until `GET http://localhost:30000/join` answers 200 (a process start; limit 120,000 ms, 1,000 ms steps).

- [ ] **Step 1: Unit-test and implement the override**

Tests for `resolveWatchPid` as listed; FAIL, implement, PASS.

- [ ] **Step 2: Write `tests/e2e/agentRestart.spec.js`**

Its own file, so no other spec is in flight while Foundry restarts (`workers: 1`, `fullyParallel: false` in
`playwright.config.mjs`). `test.setTimeout(300_000)` (a per-test limit, exempt). `beforeAll`: a GM page (`login(page)`),
`settleRegistry`, `recordGateSettings(page)`, `agentUserId = await createAgentUser(page)`, `sidecar = await
startAgentSidecar()`, then poll `readObservation([agentUserId])` until `agent` includes it (limit 90,000 ms, 1,000 ms
steps; a process start). `afterAll`: `stopSidecar(sidecar)` first, then on a fresh GM page `restoreGateSettings`,
`teardownRecorded`, `assertSettled`.

- `'is ready again after Foundry restarts, with no human'`: note the agent's socket ids from `readObservation`; close
  every GM page; `await restartFoundry()`; poll `readObservation([agentUserId])` until `agent` includes it with a socket
  id not seen before (a process start and a fresh login; limit 180,000 ms, 1,000 ms steps); then an SDK client's
  `list_document_types` call returns without `isError` (served by the agent: no human page is open).

- [ ] **Step 3: Run it**

Before: `Get-NetTCPConnection -LocalPort 30000,31416,31417,31418,31419 -State Listen` returns nothing (PowerShell) and
no other e2e run (this project's or titan's) is active. Run `npx playwright test tests/e2e/agentRestart.spec.js`: 1
passed. Then `npx playwright test` (the full suite) passes. If Playwright fails the run because the `webServer` process
it started ended when Foundry was killed, stop and report BLOCKED with the output: how the harness may restart Foundry
is then an owner decision, not something to work around.

- [ ] **Step 4: Measure the idle cost once**

With the agent sidecar running and ready against the live Foundry (no other e2e run), after 60 s idle, sample for 30 s
(one sample per second) the summed working set and CPU of the agent browser's process tree (the Chrome or Edge processes
whose command line holds Playwright's temporary profile folder), using a throwaway PowerShell script in the session's
scratchpad folder; take medians as E3 did. Write a short "M9 agent runner idle cost" subsection under E3 in
`docs/experiments/2026-10-m0-results.md`: browser and version, `core.noCanvas` on, median working set (MB), median CPU
(% of one core), date, and the command used. Recycle the script with `trash` afterwards.

- [ ] **Step 5: Post-e2e build hygiene**

`npm run build`; recycle `dist/registerProbe.js`, `dist/registerProbe.js.map`, `dist/TerminalConnection.svelte.js`,
`dist/TerminalConnection.svelte.js.map` with `trash` (forward slashes; check each is gone); `npm run check:release`
passes.

- [ ] **Step 6: Full checks and commit**

`npm test`, `npm run typecheck`, `npm run eslint` pass. `git commit -m "test: the agent recovers from a Foundry restart;
record its idle cost"`


### Task 14: Documentation: PLAN, README and tracking files

The project rules make documentation part of every plan. This task brings `docs/PLAN.md` (forward-looking only), README
and the tracking files to the current state of M9. The skills are Task 15.

Skills to invoke first: `wiretap:wiretap-codebase-core`.

Read first: the design `docs/specs/2026-12-04-wiretap-m9-agent-runner-design.md` (sections 2 to 7) and the code this
milestone added, so the text matches the code: `server/agentFile.ts`, `server/agentBrowser.ts`, `server/agentRunner.ts`,
`server/approvalElicit.ts`, `shared/approvalAsk.js`, `shared/protocol.js` (`BRIDGE_APPROVAL_ASK`),
`src/bridge/approvals/sidecarApproval.js`, `src/bridge/approvals/approvalService.js` and `git log --oneline -20`.

**Files:**
- Modify: `docs/PLAN.md`, `README.md`, `docs/PROGRESS.md` (append only: read its last entry for the format),
  `docs/TODO.md`, `docs/OPEN_BUGS.md` (only if a bug is open)

**Steps:**

- [ ] **Step 1: `docs/PLAN.md` (forward-looking only; decisions edited in place; no measured results or dates)**

1. D2 row: "Runs on a machine with Chrome or Edge installed: `playwright-core` drives the installed browser
   (`browserPath` in the agent file, else the Chrome channel, else the Edge channel); nothing is downloaded. Agent
   profile: headless, one context, 1920x1080, `core.noCanvas` on." The headless shell is no longer the default.
2. D3 row: the agent logs in from the local agent file `.wiretap/agent.json` (`user`, optional `password` with a start
   warning when absent, `foundryUrl`, `browserPath`), read only by the sidecar; no settings form, no
   `bridge:credentials` push, no env-var credential file.
3. Section 4.5: remove the `bridge:credentials` bullet; add `bridge:approvalAsk` (client → sidecar with an ack; accepted
   only from a registered agent endpoint, for a call the sidecar sent to that socket and has not answered, whose
   connection key matches; otherwise acked deny `cancelled`); protocol version 7.
4. Section 4.7: replace the credential bullets with the agent-file rules of the Global Constraints.
5. Line 130 (`screenshot` captured by the agent runner) and the component table row at line 371: the capture API belongs
   to M15b; the runner row reads "Launches and supervises one headless browser logged in as the agent user". The flow
   line at 382: "agent runner: agent file → playwright-core → /join as the agent user → /game → identifies as
   kind=agent".
6. Merge M8 into M9: delete the M8 section; rewrite M9 to the approved design (goal G1-G4, scope, the start option, the
   agent file, the browser, recovery and back-off, approval by elicitation, tests, acceptance; non-goals as listed in
   the design). Move the region capture API into M15b's scope. `list_endpoints` and more than one agent browser go to
   `docs/TODO.md` (Step 3), not into PLAN.
7. Section 5 order line: drop M8 (`... → M22 → M9 → M15b → ...`); any "Depends on: M8" becomes M9.
8. M22 risks (line 837): an agent browser's Ask is asked through the MCP session by elicitation; a client without form
   elicitation is refused at once with the settings named.
9. Section 6: the `wiretap-agents` line names `server/agentFile.ts`, `server/agentBrowser.ts`, `server/agentRunner.ts`,
   `server/approvalElicit.ts`, `shared/approvalAsk.js`, `src/bridge/approvals/sidecarApproval.js`,
   `src/bridge/approvals/approvalService.js`.
10. Section 7 risks: "Elicitation ... untested. Not used." becomes: elicitation carries agent-browser approvals; whether
    Claude Code shows the form is Unverified until the owner check; refusal path as in item 8. The "agent users must
    have passwords" risk becomes: the password is optional, a missing one is warned at every start.
11. Section 9: remove the "Credential push in loopback mode" question (decided by D3).

- [ ] **Step 2: README**

Add a "Headless agent" section after "MCP modes": create an Assistant GM user in Foundry; create `<module
root>/.wiretap/agent.json` (example with `user` only, then each optional key); start with `npm run server:start --
--agent` (or with `--mcp-only`); a missing password is allowed and warned (anyone who can reach Foundry can log in as
that user); Chrome or Edge must be installed (`browserPath` otherwise); what the log lines mean; recovery and back-off;
Ask questions arrive in the MCP client as a form (needs a client with form elicitation; otherwise the write is refused
at once and the text names the settings to set to Always allow, or open a GM tab); memory about 440 to 550 MB per agent
(M0 E3) plus the M9 idle measurement recorded under E3 in `docs/experiments/2026-10-m0-results.md`. Rename "Bridge
routing and identify (protocol v6)" to "(protocol v7)" and fix the link to it; add `bridge:approvalAsk` there. Update
the "Who is asked" paragraph of "Write permissions" (an agent browser asks the MCP session; a human tab opens the
window).

- [ ] **Step 3: Tracking files**

`docs/PROGRESS.md`: an M9 entry (what was built, the tests, the measurement, the review rounds). `docs/TODO.md`: add
"`list_endpoints` tool" and "more than one agent browser" as deferrals; remove items M9 completed. `docs/OPEN_BUGS.md`:
any bug found and not fixed during M9 (none expected; the milestone rule is that none stay open).

- [ ] **Step 4: Commit**

`npm run eslint` passes (no code changed). `git add docs/PLAN.md README.md docs/PROGRESS.md docs/TODO.md` (plus
`docs/OPEN_BUGS.md` if changed); `git commit -m "docs: M9 headless agent runner in PLAN, README and progress"`.

### Task 15: Skills, graph and full acceptance

The project rules require every touched `wiretap-*` skill to describe the current code when a plan finishes, and a new
skill for a new subsystem. This task writes the `wiretap:wiretap-agents` skill, updates the touched skills and the
skills list, refreshes the graph and runs the full acceptance checks.

Skills to invoke first: `wiretap:wiretap-codebase-core` (its skill-maintenance procedure), then each skill below before
editing it.

**Files:**
- Create: `C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/wiretap-agents/SKILL.md`
- Modify (under `C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/`): `wiretap-codebase-core`
  (subsystem table), `wiretap-write-approval`, `wiretap-mcp-bridge` (and `references/bridge-pieces.md`),
  `wiretap-mcp-sessions`, `wiretap-sidecar`, `wiretap-client`, `wiretap-build-test` (and `references/test-layout.md`,
  `references/unit-tests.md`, `references/e2e-foundry-server.md`), `wiretap-agent-scripts`, `wiretap-backups`
- Modify: `.claude/CLAUDE.md` (the skills list)

**Steps:**

- [ ] **Step 1: Skills**

Create `wiretap-agents/SKILL.md` (frontmatter `name: wiretap-agents` and a `description: >-` naming the files it owns:
`server/agentFile.ts`, `server/agentBrowser.ts`, `server/agentRunner.ts`, `server/approvalElicit.ts`,
`shared/approvalAsk.js`, `src/bridge/approvals/sidecarApproval.js`, `src/bridge/approvals/approvalService.js`, their
unit tests, `tests/integration/{elicitationProof,approvalAsk,agentApproval,agentRunner}.test.js` and
`tests/e2e/{agentSidecar.mjs,agentUser.js,agentRunner.spec.js,agentRestart.spec.js,foundryRestart.js}`): the agent file,
the start option, the browser pick and storage values, login classification, the supervisor states, back-off and log
lines, the approval ask path end to end, the password rule, the tests. Measure it: under 20,000 characters (move detail
to `references/` if not). Add its row to the core skill's subsystem table and its entry to the skills list in
`.claude/CLAUDE.md` (Owns / Scope, the same format as the others). Update each listed skill to the current state (no
changelog): protocol 7 and `BRIDGE_APPROVAL_ASK`; `PendingApproval`, `InvokeOptions.ask`, `hasEndpoint`,
`onIdentifyRefused`; `askFor` in `createSession`, `makeRegistryToolHandler`, the saved-tool handler and the backup
tools; `approvalService.js` choosing by `endpointKind`, `windowApprovals`, the `unsupported` cause and text, `idle()`;
`setApprovalSocket`; `options.agent`, `--agent`, the dispose order; `playwright-core` as a runtime dependency; the new
e2e helpers, `FOUNDRY_WATCH_PID`, `resolveWatchPid` and the running-list User guard. The skill files are outside this
repository; their edits are not committed here.

- [ ] **Step 2: Graph and full acceptance**

Run `graphify update .`. Then `npm test`, `npm run typecheck`, `npm run eslint`, `npm run stylelint`; the
shared-resource check, then `npx playwright test` (full suite) and the post-e2e build hygiene with `npm run
check:release` passing. Report each command's result.

- [ ] **Step 3: Commit**

`git add .claude/CLAUDE.md` (and any repository file a fix in Step 2 changed, each fix in its own commit with its test);
`git commit -m "docs: list the wiretap-agents skill"`.

- [ ] **Step 4: The owner check (manual, once, non-blocking)**

Not run by an agent. Put in the final report to the owner: start the sidecar with `--agent`, connect the real Claude
Code CLI, set World changes to Ask, ask Claude to rename a test document, and see whether the question appears in Claude
Code. Whether Claude Code shows form elicitation is Unverified; the milestone does not wait for it.
