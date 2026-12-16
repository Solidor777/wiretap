# Terminal Buttons and Answer Buttons Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan
> task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the Wiretap terminal tab buttons for Stop, `/compact`, `/clear` and saved prompts, and a panel that
answers Claude's questions and permission requests with a click.

**Architecture:** The sidecar writes a Claude settings file whose HTTP hooks post to a loopback route on the MCP HTTP
server. A store in the sidecar holds each open request, sends the list to the clients over the terminal socket and
returns the first answer to Claude. The client shows a second toolbar row and the panel while the running command is
`claude`; the other buttons only type into the terminal.

**Tech Stack:** Node sidecar in TypeScript run by `tsx`, Socket.IO, Svelte 5 runes mounted into Foundry v14
ApplicationV2, xterm 5.5, vitest, Playwright.

**Spec:** `docs/specs/2026-12-15-wiretap-terminal-buttons-design.md` (approved). The user's own words:
`C:/Users/emper/.claude/work/terminal-buttons/user-words.md`.

## Global Constraints

- Repository `C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap`, branch `terminal-buttons`, worked in place.
  All paths below are relative to it.
- `claude_codemode_new.bat` and `claude_codemode_resume.bat` are the user's untracked files: never edit, stage or commit
  them. Stage files by name, never with `git add -A` or `git add .`. Nothing is pushed; no commit is rewritten.
- The second row and the panel show only while the running command is `claude`.
- The terminal stays fully usable: every question can be answered there or with the buttons, whichever comes first.
- The other buttons only type. `PreToolUse` is not used. "Don't ask again", plan approval and free text answers stay in
  the terminal.
- A failure in anything new drops only the new part: the terminal, the MCP wiring and the skill folder keep working.
- Foundry v14 is the minimum version. No new dependency. No protocol version change: `PROTOCOL_VERSION` (7) covers the
  bridge identify, and the new events are terminal events.
- No backwards compatibility: no alias, shim or migration.
- No unrequested feature. Input from outside the process (the hook route, socket events) is bounded and checked; a guard
  against input the product cannot send is not written.
- Lint with `npx eslint server shared src tests`, not `npm run eslint`, which walks the test scratch folder and hangs.

## Review Focus

Each line has its test in the task named.

1. The GM presses Compact or New session while Claude is asking something: the Enter in `/compact` would accept Claude's
   highlighted choice, which for a permission is Yes. Expected: both buttons are disabled while a request is shown
   (Task 4).
2. The GM double-clicks Allow while a second request is queued. Expected: only the request that was shown is answered
   (Task 4).
3. The GM takes minutes to answer. Expected: the sidecar's idle and request timeouts do not drop the waiting hook
   (Task 2).
4. Two GM browsers answer the same request. Expected: the first answer counts, the second does nothing, the panel goes
   away in both (Task 2).
5. Claude makes the same tool call twice at once and one is answered in the terminal. Expected: one finished call
   removes one request, the oldest (Task 2).

## File Structure

| File | Responsibility |
|---|---|
| `server/mcpWiring.ts` (modify) | Pure: the `claude` executable rule, the settings text and file name, the `--settings` append |
| `server/mcpConfigFile.ts` (modify) | The owner-only writer, now for the MCP config and the Claude settings |
| `server/terminal.ts` (modify) | Wires `--settings`, reports `claude` in `terminal:state`, tells its owner when the PTY ends |
| `server/claudeRequests.ts` (create) | Open-request store: hook bodies in, socket events out, answers back |
| `server/mcp.ts` (modify) | The `/claude-hook` route |
| `server/server.ts` (modify) | Creates the store in full mode and connects it to the terminal, the route and the sockets |
| `shared/protocol.js` (modify) | `terminal:requests`, `terminal:answer`, their typedefs, `claude` in `TerminalState` |
| `src/bridge/TerminalConnection.svelte.js` (modify) | `claude`, `requests`, `answer()`, hiding on a key |
| `src/components/ClaudeToolbar.svelte` (create) | The second row |
| `src/components/savedPrompts.svelte.js` (create) | The reactive prompt list and the label of a prompt |
| `src/settings/savedPrompts.js` (create) | The hidden per-browser setting |
| `src/apps/SavedPromptsApp.js`, `src/components/SavedPrompts.svelte` (create) | The edit window |
| `src/components/ClaudePanel.svelte` (create) | The question and permission panel |
| `tests/e2e/launchedClaude.js` (create) | What the two specs that launch the real `claude` share |
| `tests/e2e/answerButtons.spec.js` (create) | The real `claude`: one question, one permission |

---

### Task 1: Launch wiring, the Claude settings file and the `claude` flag

The user asked for buttons on the Wiretap terminal, including buttons for the choices Claude offers. This task delivers
what those need at launch: Claude is started with hooks that report its questions, and the client is told whether the
running command is `claude`.

**Files:**
- Modify: `server/mcpWiring.ts`, `server/mcpConfigFile.ts`, `server/terminal.ts`, `shared/protocol.js` (the
  `TerminalState` typedef)
- Test: `tests/unit/mcpWiring.test.js`, `tests/unit/mcpConfigFile.test.js`, `tests/unit/sidecarPty.test.js`

**Interfaces:**
- Consumes: nothing from other tasks.
- Produces:
  - `server/mcpWiring.ts`: `CLAUDE_HOOK_PATH: string = '/claude-hook'`; `isClaudeCommand(command: string): boolean`;
    `passesSettings(command: string): boolean`; `buildClaudeSettings(mcpPort: number): string`;
    `claudeSettingsFileName(mcpPort: number): string`;
    `wireClaudeSettings(command: string, settingsPath: string): string`
  - `server/mcpConfigFile.ts`: `writeClaudeSettings(mcpPort: number, root?: string): string`
  - `TerminalManagerOptions.writeSettings?: (mcpPort: number, root?: string) => string` (default `writeClaudeSettings`)
  - every `terminal:state` payload carries `claude: boolean`

**Style for this task** (the implementer does not see the project's `CLAUDE.md`)

- 3-space indent, as in the files. Lines at most 120 columns. When a comment or document paragraph changes, re-wrap the
  whole paragraph to 120; no linter checks this, so the verify step does.
- Outside test bodies every variable and constant is typed and has a one-line comment saying what it holds; every
  function has a multi-line comment with its purpose, typed parameters and typed return.
- Braces on every conditional, always on several lines. An object with more than one property, an array with more than
  one entry and a tag with more than one attribute is written over several lines.
- A comment states what the code does or why, in the present tense. It names no task, plan, spec, date or history.
- No permanent deletion API anywhere, tests included (`rm`, `unlink`, `rmdir`, `rimraf`, `del`): a unit test scans for
  them. No `console.log` left behind, no dynamic import, no new dependency.
- In `server/*.ts` the type is in the declaration (`const a: string = …`) with a `//` comment line above it; in
  `shared/*.js` and test helpers the type is JSDoc (`/** @type {string} What it holds. */`).
- A test that starts a server on a port takes the port from `reservePort()` of `tests/portPool.js`. Every
  `createWiretapServer` in a test passes scratch roots, as `tests/integration/serverModes.test.js` does. No test asserts
  on a measured duration.

- [ ] **Step 1: Write the failing pure tests** in `tests/unit/mcpWiring.test.js`

```js
describe('isClaudeCommand', () => {
   it.each(['claude', '  claude --model opus ', 'claude --append-system-prompt "hi"'])('is true for %j', (command) => {
      expect(isClaudeCommand(command)).toBe(true);
   });
   it.each(['', 'node x.js', 'claude-code', 'claude.exe', 'echo claude'])('is false for %j', (command) => {
      expect(isClaudeCommand(command)).toBe(false);
   });
});

it('buildClaudeSettings posts the three hooks to the hook route of the port', () => {
   const url = 'http://127.0.0.1:31417/claude-hook';
   const hook = (timeout) => [{ hooks: [{ type: 'http', url, timeout }] }];
   expect(JSON.parse(buildClaudeSettings(31417))).toEqual({
      hooks: {
         PermissionRequest: hook(600),
         PostToolUse: hook(5),
         PostToolUseFailure: hook(5),
      },
   });
});

it('claudeSettingsFileName derives the name from the port', () => {
   expect(claudeSettingsFileName(31417)).toBe('claude-settings-31417.json');
});

it('passesSettings finds --settings in either form and nothing else', () => {
   expect(passesSettings('claude --settings a.json')).toBe(true);
   expect(passesSettings('claude --settings=a.json')).toBe(true);
   expect(passesSettings('claude --setting-sources project')).toBe(false);
});

it('wireClaudeSettings appends a double-quoted --settings', () => {
   expect(wireClaudeSettings('claude --mcp-config "a b"', '/tmp/some user/s.json'))
      .toBe('claude --mcp-config "a b" --settings "/tmp/some user/s.json"');
});
```

`PostToolUseFailure` is needed because a tool that was allowed in the terminal and then fails sends no `PostToolUse`, so
its request would stay open. 600 seconds is Claude Code's documented default for an HTTP hook; 5 seconds keeps a slow
sidecar from holding up every finished tool call.

- [ ] **Step 2: Write the failing writer tests** in `tests/unit/mcpConfigFile.test.js`, with the file's own `freshRoot`

```js
it('writeClaudeSettings writes <root>/.wiretap/claude-settings-<port>.json and returns the path', () => {
   const root = freshRoot('claude-settings');
   const file = writeClaudeSettings(31417, root);
   expect(file).toBe(path.join(root, '.wiretap', 'claude-settings-31417.json'));
   expect(fs.readFileSync(file, 'utf8')).toBe(buildClaudeSettings(31417));
});
```

Add `writeClaudeSettings refuses a file path that is a symbolic link`, set up as the existing `writeMcpConfig` symlink
test is, with `expect(() => writeClaudeSettings(31417, root)).toThrow(/claude-settings-31417\.json is a symbolic
link/)`.

- [ ] **Step 3: Write the failing terminal tests** in `tests/unit/sidecarPty.test.js`

First give the `launchWith` helper a `writeSettings` spy returning `'/tmp/claude-settings-31417.json'`, passed to
`createManager` beside `ensureSkillsDir` and returned with the others. Five existing tests pin the end of the command
line and change; each now ends with ` --settings "/tmp/claude-settings-31417.json"`, and its title says what it now
checks:

- `spawns the wired command with both flags as a verbatim string on win32`
- `spawns the wired command with both flags as an sh -c argument array on POSIX`
- `wires a command that passes its own --add-dir, appending both flags after it`
- `spawns only --mcp-config and logs when the skill folder path cannot be quoted safely`
- `spawns only --mcp-config and logs the error when the skill folder cannot be created`

New tests, through `launchWith` with `mcpPort: 31417`. Each log text starts with `Wiretap sidecar | `.

| Test name | Assertions |
|---|---|
| `appends --settings last on a wired launch` | `commandLine()` matches `/--add-dir "[^"]+" --settings "\/tmp\/claude-settings-31417\.json"$/`; `writeSettings` called with `(31417, root)` |
| `leaves a command that passes its own --settings without a second one` | command `claude --settings mine.json`: `writeSettings` not called; `commandLine()` contains `--mcp-config` and holds `--settings` once; `warnSpy` called with the text `answer buttons off: the command already passes --settings` |
| `keeps the MCP wiring when the settings file cannot be written` | `writeSettings` throws `failure`: `commandLine()` contains `--mcp-config` and `--add-dir`, not `--settings`; `errorSpy` called with the text `could not write the Claude settings file; launching claude without answer buttons:` and `failure` |
| `keeps the MCP wiring when the settings path cannot be quoted` | `writeSettings` returns `'/tmp/50%/s.json'`: `commandLine()` contains `--mcp-config`, not `--settings`; `warnSpy` called with the text `answer buttons off: the settings path cannot be safely quoted` |
| `writes no settings file for an unwired command` | commands `node --version` and `claude --append-system-prompt "hi"`: `writeSettings` not called |

And a new `describe('terminal state claude flag')` with a fake `io` and socket as in `terminal manager dispose`:

```js
// Launch 'claude' without an MCP port: the flag names the running program, not the wiring.
expect(io.emit).toHaveBeenCalledWith(TERMINAL_STATE, { running: true, claude: true, cols: 80, rows: 24 });
// A socket that connects while it runs:
expect(second.emit).toHaveBeenCalledWith(TERMINAL_STATE, { running: true, claude: true, cols: 80, rows: 24 });
// After the PTY's exit callback:
expect(io.emit).toHaveBeenCalledWith(TERMINAL_STATE, { running: false, claude: false });
// In a second manager that launched 'node x.js':
expect(io.emit).toHaveBeenCalledWith(TERMINAL_STATE, { running: true, claude: false, cols: 80, rows: 24 });
```

- [ ] **Step 4: Run them and see them fail**

Run: `npx vitest run tests/unit/mcpWiring.test.js tests/unit/mcpConfigFile.test.js tests/unit/sidecarPty.test.js`
Expected: FAIL, the new names are not exported and the command lines lack `--settings`.

- [ ] **Step 5: Implement**

  - `server/mcpWiring.ts`: the names in Interfaces. `isClaudeCommand` holds the existing `CLAUDE_EXECUTABLE` test on the
    trimmed command, and `planMcpWiring` calls it, so the executable rule stays in one place. The results of
    `planMcpWiring` do not change. Update the file's opening comment.
  - `server/mcpConfigFile.ts`: move the body of `writeMcpConfig` into a module-private
    `writeOwnerOnlyFile(root: string, name: string, text: string, purpose: string): string` and call it from both
    writers, with the purposes `write the MCP config` and `write the Claude settings`. The text on modes, links and the
    residual risk moves to it.
  - `server/terminal.ts`: after the skill folder step of a wired launch, append the settings flag by the rules of the
    table above. Keep the `claude` flag of the running command beside `term`; it is judged on the command the client
    asked for, before wiring, and is false whenever nothing runs. Send it in all three `TERMINAL_STATE` payloads.
  - `shared/protocol.js`: the property `claude` (boolean, "Whether the running command is claude; false when none
    runs.") in the `TerminalState` typedef.

- [ ] **Step 6: Verify**

  - Run: `npx vitest run tests/unit/mcpWiring.test.js tests/unit/mcpConfigFile.test.js tests/unit/sidecarPty.test.js
    tests/unit/terminalPayloads.test.js tests/integration/terminal.test.js tests/integration/serverModes.test.js`;
    expected: all pass.
  - Run: `npm run typecheck` and `npx eslint server shared tests`; expected: no errors.
  - Run: `awk 'length > 120 {print FILENAME": "FNR}' <the files this task changed>`; expected: no line this task wrote
    (long table rows and long strings that were there before are fine).

- [ ] **Step 7: Commit** the seven files: `feat: launch claude with the answer hooks and report it in the terminal
  state`

---

### Task 2: The hook route and the open-request store

The user asked for buttons for the choices Claude offers. This task delivers the sidecar half: it receives each question
and permission request from Claude's hooks, offers it to the GM's browsers and returns the first answer.

This task is a security boundary: it adds an HTTP route and a socket event that reach a tool approval. The trust rule is
the project's existing one: processes on the same machine are trusted, pages of other origins are not.

**Files:**
- Create: `server/claudeRequests.ts`, `tests/unit/claudeRequests.test.js`, `tests/integration/claudeRequests.test.js`
- Modify: `server/mcp.ts` (`McpServerOptions` and the `http.createServer` callback in `startMcpServer`),
  `server/server.ts`, `server/terminal.ts`, `shared/protocol.js`
- Test: `tests/unit/sidecarPty.test.js`

**Interfaces:**
- Consumes: `CLAUDE_HOOK_PATH` (`'/claude-hook'`) of `server/mcpWiring.ts`.
- Produces, in `shared/protocol.js` (write the typedefs in the file's own `@typedef {object}` / `@property` form, each
  property described):

```js
// Server → client: every open request of the running claude, oldest first; sent on connect and on every change.
export const TERMINAL_REQUESTS = 'terminal:requests';   // payload { requests: ClaudeRequest[] }
// Client → server: the GM's answer to one open request.
export const TERMINAL_ANSWER = 'terminal:answer';       // payload ClaudeAnswer

// ClaudeOption:   { label: string, description: string }   description is '' when Claude gave none
// ClaudeQuestion: { question: string, multiSelect: boolean, options: ClaudeOption[] }
// ClaudeRequest:  { id: string, kind: 'question', questions: ClaudeQuestion[] }
//               | { id: string, kind: 'permission', toolName: string, input: Record<string, unknown> }
// ClaudeAnswer:   { id: string, picks: number[][] }   per question, the indexes of the picked options
//               | { id: string, allow: boolean }
```

- Produces, in `server/claudeRequests.ts`:

```ts
export interface ClaudeRequests {
   /** Take one hook body; respond is called at most once. The returned function drops the request: Claude hung up. */
   receive: (body: unknown, respond: (answer: object) => void) => () => void;
   /** Send the open requests to a new socket and listen for its answers. */
   handleConnection: (socket: Socket) => void;
   /** Answer every open request with no decision; called when the terminal ends. */
   clear: () => void;
}
export function createClaudeRequests(io: Pick<Server, 'emit'>): ClaudeRequests;
```

- Produces: `McpServerOptions.claudeRequests?: ClaudeRequests`; `TerminalManagerOptions.onEnd?: () => void`.

**What the store does with a hook body.** "No decision" is the answer `{}`, which leaves the question to the terminal.

| Body | Result |
|---|---|
| Not an object, or `session_id` / `tool_name` not a string, or `tool_input` not an object, or another `hook_event_name` | `{}` at once, nothing stored |
| `PermissionRequest` for `ExitPlanMode` | `{}` at once: plan approval stays in the terminal |
| `PermissionRequest` for `AskUserQuestion` | Stored as `question`. When `questions` is not a non-empty array of `{ question: string, options: [{ label: string }, …] }` with at least one option each, `{}` at once |
| `PermissionRequest` for any other tool | Stored as `permission` |
| `PostToolUse`, `PostToolUseFailure` | `{}` at once, and the oldest open request of the same call is removed and answered `{}`. The same call has an equal `session_id` and `tool_name` and a deep-equal `tool_input` (`isDeepStrictEqual` of `node:util`); for `AskUserQuestion` only `tool_input.questions` is compared, because Claude adds `answers` |

Claude's `PermissionRequest` carries no call id, which is why the call is matched by content. Request ids are
`randomUUID()`. `multiSelect` is true only for `true`. The list is sent with `io.emit` after every change, and only
then.

**What it does with an answer.** An id that is not open is ignored without a log line: it is the normal late answer of a
second browser. A payload that is not an object, has a non-string `id`, or does not fit the open request is ignored with
the one fixed line `Wiretap sidecar | terminal answer ignored: the payload does not fit the open request`
(`console.warn`), and the request stays open. `picks` fits when it has one entry per question, each a non-empty array of
distinct in-range integers, of length 1 unless `multiSelect`. `allow` fits a `permission` when it is a boolean.

**Style for this task** (the implementer does not see the project's `CLAUDE.md`)

- 3-space indent, as in the files. Lines at most 120 columns. When a comment or document paragraph changes, re-wrap the
  whole paragraph to 120; no linter checks this, so the verify step does.
- Outside test bodies every variable and constant is typed and has a one-line comment saying what it holds; every
  function has a multi-line comment with its purpose, typed parameters and typed return.
- Braces on every conditional, always on several lines. An object with more than one property, an array with more than
  one entry and a tag with more than one attribute is written over several lines.
- A comment states what the code does or why, in the present tense. It names no task, plan, spec, date or history.
- No permanent deletion API anywhere, tests included (`rm`, `unlink`, `rmdir`, `rimraf`, `del`): a unit test scans for
  them. No `console.log` left behind, no dynamic import, no new dependency.
- In `server/*.ts` the type is in the declaration (`const a: string = …`) with a `//` comment line above it; in
  `shared/*.js` and test helpers the type is JSDoc (`/** @type {string} What it holds. */`).
- A test that starts a server on a port takes the port from `reservePort()` of `tests/portPool.js`. Every
  `createWiretapServer` in a test passes scratch roots, as `tests/integration/serverModes.test.js` does. No test asserts
  on a measured duration.

- [ ] **Step 1: Write the failing store tests** in `tests/unit/claudeRequests.test.js` (`// @vitest-environment node`),
  with `io = { emit: vi.fn() }`, a fake socket as in `tests/unit/terminalPayloads.test.js` and `respond = vi.fn()`

```js
const WALLS = {
   question: 'Which walls?',
   multiSelect: false,
   options: [{ label: 'Stone', description: 'Grey' }, { label: 'Wood' }],
};
const LIGHTS = {
   question: 'Which lights?',
   multiSelect: true,
   options: [{ label: 'Torch' }, { label: 'Lamp' }, { label: 'Cave' }],
};
const ASK = {
   hook_event_name: 'PermissionRequest',
   session_id: 's1',
   tool_name: 'AskUserQuestion',
   tool_input: { questions: [WALLS, LIGHTS] },
};
const BASH = {
   hook_event_name: 'PermissionRequest',
   session_id: 's1',
   tool_name: 'Bash',
   tool_input: { command: 'node a.js' },
};
const decision = (value) => ({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: value } });
```

| Test name | Assertions |
|---|---|
| `offers a question with its options and no answer yet` | the last `TERMINAL_REQUESTS` payload has one entry with a string `id`, `kind: 'question'` and both questions, `Wood` with `description: ''`; `respond` not called |
| `answers a question with the labels of the picks, keyed by the question` | answer `{ id, picks: [[1], [0, 2]] }`: `respond` called once with `decision({ behavior: 'allow', updatedInput: { ...ASK.tool_input, answers: { 'Which walls?': 'Wood', 'Which lights?': 'Torch, Cave' } } })`; the last list is `{ requests: [] }` |
| `offers a permission and answers allow` | list entry `{ id, kind: 'permission', toolName: 'Bash', input: { command: 'node a.js' } }`; `respond` with `decision({ behavior: 'allow' })` |
| `answers deny with a message for Claude` | `respond` with `decision({ behavior: 'deny', message: 'The GM denied this in the Wiretap tab.' })` |
| `uses only the stored input, whatever the client sends` | answer `{ id, allow: true, updatedInput: { command: 'other' } }`: `respond` with exactly `decision({ behavior: 'allow' })` |
| `queues requests oldest first and sends the list to a new socket` | after `BASH` then `ASK`, `handleConnection(socket)`: `socket.emit` called with `TERMINAL_REQUESTS` and the kinds `permission`, `question`; with none open, with `{ requests: [] }` |
| `a second answer to the same request does nothing` | `respond` called once, `console.warn` not called |
| `ignores a malformed answer and leaves the request open` (`it.each`) | `undefined`, `'x'`, `[]`, `{ id: 1 }`, `{ id }`; on the question `{ id, allow: true }` and the `picks` values `[[0]]`, `[[0, 1], [0]]`, `[[0], []]`, `[[2], [0]]`, `[[0], [1, 1]]`, `[[0.5], [0]]`; on the permission `{ id, allow: 'yes' }` and `{ id, picks: [[0]] }`: no throw, `respond` not called, the fixed line logged once, a new socket still gets the request |
| `gives no decision at once for a body it does not offer` (`it.each`) | `undefined`, `[]`, `{}`, `{ ...BASH, session_id: 1 }`, `{ ...BASH, tool_input: 'x' }`, `{ ...BASH, hook_event_name: 'Stop' }`, `{ ...BASH, tool_name: 'ExitPlanMode' }`, `{ ...ASK, tool_input: { questions: [] } }`, `{ ...ASK, tool_input: { questions: [{ question: 'Q', options: [] }] } }`: `respond` called once with `{}`, `io.emit` not called |
| `a finished call removes its request` (`it.each(['PostToolUse', 'PostToolUseFailure'])`) | `BASH` with that event name: both the open `respond` and the hook's own called with `{}`; list empty. `ASK` with `tool_input: { ...ASK.tool_input, answers: { 'Which walls?': 'Wood' } }` matches too |
| `a finished call of another session, tool or input removes nothing` | a new socket still gets the request |
| `one finished call removes one of two equal requests, the oldest` | two `BASH` bodies, one `PostToolUse`: the first `respond` called, the second not; the list keeps the second id |
| `drops the request when Claude hangs up, and does not answer it` | call the function `receive` returned: list empty, `respond` not called; called after an answer it sends no new list |
| `clear answers every open request with no decision` | both `respond` called with `{}`; one list `{ requests: [] }`; a second `clear()` emits nothing |

- [ ] **Step 2: Write the failing terminal test** in `tests/unit/sidecarPty.test.js`: `calls onEnd when the PTY exits,
  before the exit is broadcast`. Assert that `onEnd` ran once and that `TERMINAL_EXIT` was not among `io.emit`'s calls
  when it ran. The order matters because a restart relaunches on that event, and the new Claude must not lose its
  requests.

- [ ] **Step 3: Write the failing integration tests** in `tests/integration/claudeRequests.test.js`. Start
  `createWiretapServer(0, mcpPort, 'full', { skills, agentScripts, writeLog })` with `mcpPort = await reservePort()` and
  scratch roots as in `tests/integration/serverModes.test.js`; post with `raw(mcpPort, { path: '/claude-hook', body })`
  of `tests/integration/mcpHttp.js`; connect with `socket.io-client` and register the `TERMINAL_REQUESTS` listener
  before the connection opens.

| Test name | Assertions |
|---|---|
| `holds a permission request until a client answers` | the post resolves with status 200 and the `allow` decision after the client emits `TERMINAL_ANSWER`; the client's last list is empty |
| `the first of two clients answers and both lists empty` | client A emits `allow: true`, then B `allow: false` for the same id: the body is `allow`; both last lists are empty |
| `a client that connects later gets the open request` | its first list holds the request |
| `a closed hook connection removes the request` | `fetch` with an `AbortController`, aborted once the list holds it: the next list is empty |
| `the end of the terminal answers the request with no decision` | post, then launch `node --version`: the post resolves with `{}` and the list is empty |
| `refuses a hostile Origin, a foreign Host, a GET, a body over the limit and a body that is not JSON` | status 403, 403, 405 with `allow: POST`, 413 and 400; the client gets no new list. Send the oversized and the malformed body with `http.request` directly |
| `is absent in mcp-only mode` | status 404 |
| `a waiting request outlives the idle and request timeouts` | `startMcpServer(server.bridge, await reservePort(), { agentScripts, claudeRequests: createClaudeRequests({ emit }), limits: { requestTimeoutMs: 100, headersTimeoutMs: 100, timeoutCheckMs: 20, socketIdleMs: 50 } })`: post, wait 400 ms, answer through a fake socket given to `handleConnection`: status 200 with the decision |

- [ ] **Step 4: Run them and see them fail**

Run: `npx vitest run tests/unit/claudeRequests.test.js tests/unit/sidecarPty.test.js
tests/integration/claudeRequests.test.js`
Expected: FAIL, `server/claudeRequests.ts` does not exist and `onEnd` is never called.

- [ ] **Step 5: Implement**

  - `server/claudeRequests.ts` and the protocol additions as above.
  - `server/mcp.ts`: after the Origin, Host and URL checks and before the `/mcp` path check, serve `CLAUDE_HOOK_PATH`
    when `options.claudeRequests` is given; without it the path keeps its 404. Another method than POST gets 405 with
    `Allow: POST`. Read the body with `readJsonBody(req, bodyMaxBytes)` and refuse a failed read with `refuseBody`, as
    `/mcp` does. Answer status 200, `Content-Type: application/json`. Call the function `receive` returned on the
    response's `close` event, which fires both when Claude hangs up and after a normal answer.
  - `server/terminal.ts`: call `options.onEnd?.()` first in the PTY's exit callback.
  - `server/server.ts`: in `full` mode create one store, pass it to `startMcpServer`, pass `onEnd: () =>
    requests.clear()` to the terminal manager, and call its `handleConnection(socket)` after the terminal's. `mcp-only`
    mode has none. Update the function's comment.

- [ ] **Step 6: Verify**

  - Run: `npx vitest run tests/unit/claudeRequests.test.js tests/unit/sidecarPty.test.js tests/unit/mcp.test.js
    tests/integration/claudeRequests.test.js tests/integration/serverModes.test.js
    tests/integration/serverDispose.test.js tests/integration/originValidation.test.js
    tests/integration/mcpHardening.test.js tests/integration/terminal.test.js`; expected: all pass.
  - Run: `npm run typecheck` and `npx eslint server shared tests`; expected: no errors.
  - Run: `awk 'length > 120 {print FILENAME": "FNR}' <the files this task changed>`; expected: no line this task wrote
    (long table rows and long strings that were there before are fine).

- [ ] **Step 7: Commit** the eight files: `feat: offer claude's questions and permission requests to the GM clients`

---

### Task 3: The second toolbar row and the saved prompts

The user asked for "Stop, /compact, /clear new session" buttons and for saved prompts that "fill in Claude's input box
and wait for Enter". This task delivers them. They only type into the terminal.

**Files:**
- Create: `src/components/ClaudeToolbar.svelte`, `src/components/savedPrompts.svelte.js`,
  `src/settings/savedPrompts.js`, `src/apps/SavedPromptsApp.js`, `src/components/SavedPrompts.svelte`
- Modify: `src/bridge/TerminalConnection.svelte.js`, `src/components/terminalController.js`,
  `src/components/Wiretap.svelte`, `src/hooks/OnceInit.js`, `lang/en.json`
- Test: create `tests/unit/ClaudeToolbar.test.js`, `tests/unit/savedPrompts.test.js`,
  `tests/unit/SavedPromptsApp.test.js`; modify `tests/unit/TerminalConnection.test.js`,
  `tests/unit/terminalController.test.js`, `tests/unit/Wiretap.test.js`, `tests/unit/OnceInit.test.js`

**Interfaces:**
- Consumes: the sidecar's `terminal:state` payload `{ running: boolean, claude: boolean, cols?, rows? }`.
- Produces:
  - `connection.claude`: a `$state` boolean on `TerminalConnection`, true while the running command is `claude`
  - `terminalController.paste(text: string): void`
  - `savedPrompts = $state({ list: [] })` (`{ list: string[] }`) and `promptLabel(text: string): string` in
    `src/components/savedPrompts.svelte.js`
  - `registerSavedPromptsSetting(): void` in `src/settings/savedPrompts.js`
  - `SavedPromptsApp` (default export) and `openSavedPrompts(): Promise<SavedPromptsApp>` in
    `src/apps/SavedPromptsApp.js`
  - `ClaudeToolbar.svelte`, no props, root class `wiretap__claude-toolbar`, text buttons of class `wiretap__action`

**Decisions:**
- A saved prompt is its text, nothing else; the list shows its first line that is not blank.
- The list is a native `<select>` whose first option is the disabled label "Saved prompts". Picking one pastes it and
  sets the select back to the label, so the same prompt can be picked again. It is disabled when there are no prompts.
- The paste uses xterm's own `paste`, so a prompt of several lines does not send itself, and then focuses the terminal,
  so Enter sends it.
- The edit window holds a draft. Save writes the prompts, drops the blank ones and closes the window. Closing the window
  without Save changes nothing.

**Strings** (`lang/en.json`, under `WIRETAP`, after `Toolbar`):

```json
"Claude": {
   "Stop": "Stop",
   "Compact": "Compact",
   "NewSession": "New session",
   "NewSessionConfirm": "Are you sure? Claude forgets this conversation and starts a new one.",
   "SavedPrompts": "Saved prompts",
   "EditPrompts": "Edit saved prompts"
},
"SavedPrompts": {
   "Title": "Saved prompts",
   "Empty": "No saved prompts yet.",
   "Text": "Prompt text",
   "Add": "Add a prompt",
   "MoveUp": "Move up",
   "MoveDown": "Move down",
   "Remove": "Remove",
   "Save": "Save"
}
```

**Style for this task** (the implementer does not see the project's `CLAUDE.md`)

- 3-space indent, as in the files. Lines at most 120 columns. When a comment or document paragraph changes, re-wrap the
  whole paragraph to 120; no linter checks this, so the verify step does.
- Outside test bodies every variable and constant is typed and has a one-line comment saying what it holds; every
  function has a multi-line comment with its purpose, typed parameters and typed return.
- Braces on every conditional, always on several lines. An object with more than one property, an array with more than
  one entry and a tag with more than one attribute is written over several lines.
- A comment states what the code does or why, in the present tense. It names no task, plan, spec, date or history.
- No permanent deletion API anywhere, tests included (`rm`, `unlink`, `rmdir`, `rimraf`, `del`): a unit test scans for
  them. No `console.log` left behind, no dynamic import, no new dependency.
- Types are JSDoc (`/** @type {string} What it holds. */`). Svelte 5 runes only.
- No `:global` selector. Component styles are nested under the block class with `&__element`, as in
  `src/components/WriteLog.svelte`, and use `$wiretap-padding` and `$wiretap-accent`.
- Every text the GM sees comes from `lang/en.json` through `game.i18n.localize`.

- [ ] **Step 1: Write the failing state and setting tests**

```js
// TerminalConnection.test.js: 'tracks whether the running command is claude'
fire('terminal:state', { running: true, claude: true, cols: 80, rows: 24 });
expect(conn.claude).toBe(true);
fire('terminal:exit', { code: 0 });
expect(conn.claude).toBe(false);
fire('terminal:state', { running: true, claude: false, cols: 80, rows: 24 });
expect(conn.claude).toBe(false);

// terminalController.test.js: 'paste() pastes through xterm and focuses the terminal'
terminalController.term = { paste: vi.fn(), focus: vi.fn() };
terminalController.paste('a\nb');
expect(terminalController.term.paste).toHaveBeenCalledWith('a\nb');
expect(terminalController.term.focus).toHaveBeenCalledTimes(1);

// savedPrompts.test.js: 'labels a prompt with its first line that is not blank'
expect(promptLabel('\n  Build a cave  \nwith bats')).toBe('Build a cave');

// savedPrompts.test.js: 'seeds the list from the stored setting'
// game.settings.register is a spy and game.settings.get returns ['Two']
registerSavedPromptsSetting();
expect(savedPrompts.list).toEqual(['Two']);

// OnceInit.test.js: 'registers the saved prompts as a hidden client setting that feeds the list'
onceInit();
expect(registered.get('savedPrompts')).toMatchObject({ scope: 'client', config: false, type: Array, default: [] });
registered.get('savedPrompts').onChange(['One']);
expect(savedPrompts.list).toEqual(['One']);
```

- [ ] **Step 2: Write the failing toolbar tests** in `tests/unit/ClaudeToolbar.test.js`, with `connection.sendInput` and
  `terminalController.paste` spied and `foundry.applications.api.DialogV2 = { confirm: vi.fn() }`

| Test name | Assertions |
|---|---|
| `Stop sends Esc` | `sendInput` called once with `'\x1b'` |
| `Compact types the command and Enter in one write` | `sendInput` called once with `'/compact\r'` |
| `New session asks first and sends /clear on yes` | `confirm` resolves true: called with a `content` containing `WIRETAP.Claude.NewSessionConfirm`; `sendInput` called once with `'/clear\r'` |
| `New session sends nothing on no or a closed dialog` (`it.each([false, null])`) | `sendInput` not called |
| `picking a saved prompt pastes its whole text and resets the list` | `savedPrompts.list = ['One\ntwo', 'Three']`: the options read `One` and `Three`; picking the first calls `paste` once with `'One\ntwo'`; `sendInput` not called; the select's value is `''` |
| `the prompt list is disabled without prompts` | `disabled` is true |
| `Edit opens the window` | `vi.mock('~/apps/SavedPromptsApp.js')`: `openSavedPrompts` called once |

In `tests/unit/Wiretap.test.js` add `shows the claude buttons only while the running command is claude`: connected with
`connection.claude = true` the button `WIRETAP.Claude.Stop` is there, with `false` it is not; reset `connection.claude`
in `afterEach`.

- [ ] **Step 3: Write the failing window tests** in `tests/unit/SavedPromptsApp.test.js`, modelled on
  `tests/unit/WriteLogApp.test.js`, with `game.settings.get` returning `['One', 'Two']` and `game.settings.set` a spy

| Test name | Assertions |
|---|---|
| `shows one text box per saved prompt and unmounts on close` | two textboxes with the values `One` and `Two`; `unmount` called once after `close()` |
| `adds, changes, reorders, removes and saves` | add a third box and type `Three`, change the first to `One!`, move the third up, remove `Two`, click Save: `set` called once with `('wiretap', 'savedPrompts', ['One!', 'Three'])` and the window is closed |
| `drops blank prompts on Save` | with an added box of spaces `set` gets `['One', 'Two']` |
| `closing without Save stores nothing` | `set` not called |
| `the first prompt cannot move up and the last cannot move down` | those two buttons are disabled |

- [ ] **Step 4: Run them and see them fail**

Run: `npx vitest run tests/unit/ClaudeToolbar.test.js tests/unit/savedPrompts.test.js tests/unit/SavedPromptsApp.test.js
tests/unit/TerminalConnection.test.js tests/unit/terminalController.test.js tests/unit/Wiretap.test.js
tests/unit/OnceInit.test.js`
Expected: FAIL, the new modules do not exist.

- [ ] **Step 5: Implement**

  - `TerminalConnection`: set `claude` from the state event and to false on `TERMINAL_EXIT`.
  - `src/settings/savedPrompts.js`: register `wiretap.savedPrompts` as the test says and seed the store, the way
    `src/settings/terminalSettings.js` does; `onceInit` calls it after `registerTerminalSettings()`.
  - `Wiretap.svelte`: `<ClaudeToolbar />` after `<TerminalToolbar />`, inside `{#if connection.claude}`. The terminal
    refits itself: `TerminalView` watches its own size.
  - `ClaudeToolbar.svelte`: Stop, Compact and New session as text buttons, then the select, then an icon button
    (`fa-solid fa-pen-to-square`) with `EditPrompts` as `title` and `aria-label`. The row wraps when the tab is narrow.
    The dialog is `foundry.applications.api.DialogV2.confirm({ window: { title }, content })`, the title `NewSession`,
    the content `NewSessionConfirm` in a `<p>`.
  - `SavedPromptsApp.js`: the shape of `src/apps/SkillReviewApp.js`, its `open…` helper included; class
    `wiretap-saved-prompts`, icon `fa-solid fa-pen-to-square`, resizable, 560 by 480. Its component gets `prompts` (the
    stored list) and `save(list: string[]): Promise<void>`, which stores the list and closes the window.
  - `SavedPrompts.svelte`: per prompt a `<textarea>` and icon buttons Move up, Move down, Remove; below them Add and
    Save. The list scrolls and the two buttons stay in view. With no prompts it shows `Empty`.

- [ ] **Step 6: Verify**

  - Run the command of Step 4 plus `tests/unit/TerminalToolbar.test.js tests/unit/OnceSetup.test.js`; expected: all
    pass.
  - Run: `npx eslint src tests` and `npm run stylelint`; expected: no errors.
  - Run: `awk 'length > 120 {print FILENAME": "FNR}' <the files this task changed>`; expected: no line this task wrote
    (long table rows and long strings that were there before are fine).

- [ ] **Step 7: Commit** the files above: `feat: stop, compact, new session and saved prompt buttons`

---

### Task 4: The question and permission panel

The user asked for "choices if we can make those work": buttons for what Claude asks. This task delivers the panel in
the Wiretap tab that shows the open request and sends the GM's answer.

**Files:**
- Create: `src/components/ClaudePanel.svelte`, `tests/unit/ClaudePanel.test.js`
- Modify: `src/bridge/TerminalConnection.svelte.js`, `src/components/ClaudeToolbar.svelte`,
  `src/components/Wiretap.svelte`, `lang/en.json`
- Test: modify `tests/unit/TerminalConnection.test.js`, `tests/unit/ClaudeToolbar.test.js`, `tests/unit/Wiretap.test.js`

**Interfaces:**
- Consumes:
  - `$shared/protocol.js`: `TERMINAL_REQUESTS` (payload `{ requests: ClaudeRequest[] }`, the whole list, oldest first,
    sent on connect and on every change), `TERMINAL_ANSWER` (payload `ClaudeAnswer`) and the typedefs `ClaudeRequest`
    (`{ id, kind: 'question', questions: [{ question, multiSelect, options: [{ label, description }] }] }` or
    `{ id, kind: 'permission', toolName, input }`) and `ClaudeAnswer` (`{ id, picks: number[][] }` or `{ id, allow }`)
  - `connection.claude`, `connection.sendInput(data)`, `escapeHidden(text: string): string` of `$shared/logText.js`
- Produces:
  - `connection.requests`: `$state.raw` array of `ClaudeRequest`, the open requests this client has not hidden
  - `connection.answer(answer: ClaudeAnswer): void`
  - `ClaudePanel.svelte`, no props, root class `wiretap__panel`, shows `connection.requests[0]`

**Decisions:**
- Answering hides the request at once on this client; the sidecar's next list removes it everywhere.
- Pressing Enter, Esc or a digit in the terminal hides the oldest shown request, because Claude reports the finished
  call only after the tool has run. Stop sends Esc, so it does the same. A hidden request stays hidden while its id is
  in the list; a new connection starts with nothing hidden.
- While a request is shown, Compact and New session are disabled: their Enter would accept Claude's highlighted choice.
- A click with `event.detail > 1` on an answering button is ignored: the second click of a double-click would land on
  the next queued request, which the GM has not read.

**Strings** (`lang/en.json`, under `WIRETAP.Claude`):

```json
"Question": "Claude asks",
"Permission": "Claude asks to use",
"Allow": "Allow",
"Deny": "Deny",
"Submit": "Submit"
```

**Style for this task** (the implementer does not see the project's `CLAUDE.md`)

- 3-space indent, as in the files. Lines at most 120 columns. When a comment or document paragraph changes, re-wrap the
  whole paragraph to 120; no linter checks this, so the verify step does.
- Outside test bodies every variable and constant is typed and has a one-line comment saying what it holds; every
  function has a multi-line comment with its purpose, typed parameters and typed return.
- Braces on every conditional, always on several lines. An object with more than one property, an array with more than
  one entry and a tag with more than one attribute is written over several lines.
- A comment states what the code does or why, in the present tense. It names no task, plan, spec, date or history.
- No permanent deletion API anywhere, tests included (`rm`, `unlink`, `rmdir`, `rimraf`, `del`): a unit test scans for
  them. No `console.log` left behind, no dynamic import, no new dependency.
- Types are JSDoc (`/** @type {string} What it holds. */`). Svelte 5 runes only.
- No `:global` selector. Component styles are nested under the block class with `&__element`, as in
  `src/components/WriteLog.svelte`, and use `$wiretap-padding` and `$wiretap-accent`.
- Every text the GM sees comes from `lang/en.json` through `game.i18n.localize`.

- [ ] **Step 1: Write the failing connection tests** in `tests/unit/TerminalConnection.test.js`, with two requests `A`
  (`{ id: 'a', kind: 'permission', toolName: 'Bash', input: {} }`) and `B` (the same with `id: 'b'`)

| Test name | Assertions |
|---|---|
| `shows the open requests the sidecar sends` | after `terminal:requests` with `[A, B]`: `conn.requests` equals `[A, B]` |
| `answer sends the answer and hides the request` | `conn.answer({ id: 'a', allow: true })`: `sent` holds `{ event: 'terminal:answer', payload: { id: 'a', allow: true } }`; `requests` equals `[B]`, and still does when the list `[A, B]` arrives again |
| `hides the oldest request on %j` (`it.each(['\r', '\x1b', '0', '1', '9'])`) | `sendInput(key)` sends the key and leaves `[B]` |
| `keeps the requests on %j` (`it.each(['a', '\x1b[A', '/compact\r', '12'])`) | `requests` equals `[A, B]` |
| `a reconnect shows a hidden request again` | hide `A`, fire `connect`: `requests` is `[]`; then the list `[A]`: `requests` equals `[A]` |

- [ ] **Step 2: Write the failing panel tests** in `tests/unit/ClaudePanel.test.js`, with `connection.answer` spied and
  `connection.requests` set and reset by each test

| Test name | Assertions |
|---|---|
| `renders nothing without a request` | no `.wiretap__panel` |
| `one question with one answer is answered by one click` | options Stone, Wood: the question text is shown; clicking `Wood` calls `answer` once with `{ id: 'q', picks: [[1]] }`; there is no Submit button |
| `several questions take picks and Submit` | Submit is disabled until each question has a pick; the first question's radio `Wood`, then the second's (`multiSelect`) checkboxes `Cave` and `Torch` out of Torch, Lamp, Cave: `answer` called with `{ id: 'q', picks: [[1], [0, 2]] }` |
| `one question that allows several answers takes picks and Submit` | picking an option does not call `answer`; Submit sends `picks: [[0, 1]]` |
| `a permission shows the tool and its input, with Allow and Deny` | input `{ command: 'node a.js\nnode b.js', timeout: 5, env: { A: '1' } }`: the texts `Bash`, `command`, both command lines, `5` and `"A": "1"` are shown; Allow calls `answer` with `{ id: 'p', allow: true }`, Deny with `allow: false` |
| `shows hidden characters as escapes` | tool name, input key and input value of a permission, then question, label and description of a question, each holding `String.fromCharCode(0x202e)`: each panel's text holds `escapeHidden(String.fromCharCode(0x202e))` three times and the raw character never |
| `a double-click answers only the request that was shown` | `fireEvent.click(button, { detail: 2 })` on Allow, on an option button and on Submit: `answer` not called |
| `the next request starts without picks` | pick in request `q1`, then set `connection.requests` to a second request of the same shape: nothing is checked, Submit is disabled |

In `ClaudeToolbar.test.js` add `Compact and New session are disabled while a request is shown` (Stop is not). In
`Wiretap.test.js` add `shows the panel above the terminal while claude asks`: with `connection.claude = true` and one
request, `.wiretap__panel` comes before `.wiretap__terminal` (`compareDocumentPosition`); with `claude = false` there is
no panel.

- [ ] **Step 3: Run them and see them fail**

Run: `npx vitest run tests/unit/ClaudePanel.test.js tests/unit/TerminalConnection.test.js
tests/unit/ClaudeToolbar.test.js tests/unit/Wiretap.test.js`
Expected: FAIL, `ClaudePanel.svelte` does not exist.

- [ ] **Step 4: Implement**

  - `TerminalConnection`: `requests`, `answer`, a private set of hidden ids, and the key rule in `sendInput` for exactly
    `'\r'`, `'\x1b'` or one digit.
  - `ClaudePanel.svelte`: key the content on the request id, so picks never carry over. Options show the label and, when
    not empty, the description below it. An input value that is a string is shown as it is, any other as
    `JSON.stringify(value, null, 2)`, in a `<pre>` that wraps. Every text from Claude goes through `escapeHidden`. The
    panel is at most 40% of the tab's height; its text scrolls, and Allow, Deny and Submit stay in view below it.
  - `Wiretap.svelte`: `<ClaudePanel />` after `<ClaudeToolbar />` inside the same `{#if connection.claude}`.
  - `ClaudeToolbar.svelte`: the two disabled states.

- [ ] **Step 5: Verify**

  - Run the command of Step 3 plus `tests/unit/TerminalConnection.onSocket.test.js
    tests/integration/terminalConnectionDrop.test.js`; expected: all pass.
  - Run: `npx eslint src tests`, `npm run stylelint` and `npm run build`; expected: no errors.
  - Run: `awk 'length > 120 {print FILENAME": "FNR}' <the files this task changed>`; expected: no line this task wrote
    (long table rows and long strings that were there before are fine).

- [ ] **Step 6: Commit** the nine files: `feat: answer claude's questions and permission requests with buttons`

---

### Task 5: The real `claude` in a live Foundry

The user asked for buttons that work in the running terminal. This task runs the finished feature once end to end,
records it for the user, and pins it with two tests: one question and one permission request.

**Files:**
- Create: `tests/e2e/launchedClaude.js`, `tests/e2e/answerButtons.spec.js`
- Modify: `tests/e2e/autoWiring.spec.js`, `tests/e2e/wiringSidecar.mjs`

**Interfaces:**
- Consumes: `openTab(page, command)` of `tests/e2e/fixtures.js`; `startWiringSidecar()`, `stopSidecar(child)` of
  `tests/e2e/sidecar.js`; the classes `wiretap__claude-toolbar`, `wiretap__panel`, `wiretap-saved-prompts`; the labels
  of `WIRETAP.Claude` and `WIRETAP.SavedPrompts` in `lang/en.json`.
- Produces, in `tests/e2e/launchedClaude.js`, moved out of `autoWiring.spec.js` unchanged in behaviour:
  `CLAUDE_COMMAND`, `CONNECT_MS`, `claudeInstalled(): boolean`, `observedRequests()` and
  `awaitClaudeConnected(page, before: number): Promise<void>` (the poll and the error text with the terminal's content).

**What the tests rely on:**
- The launch command is `claude --model haiku --permission-mode default --setting-sources project`. Haiku is the
  cheapest model. The user's own settings set permission mode `auto`, in which Claude seldom asks, and may hold allow
  rules; `default` mode without the user's settings makes the permission question certain.
- `--settings` must not be in the command: it would turn off the feature under test. So Remote Control is turned off
  with the documented variable `CLAUDE_CODE_DISABLE_FEATURE_FLAGS=1`, and `CLAUDE_CODE_SKIP_PROMPT_HISTORY=1`, also
  documented, keeps the test chats out of `~/.claude/projects`. `autoWiring.spec.js` needs no such thing because it
  types nothing. `wiringSidecar.mjs` removes every `CLAUDE*` variable, so it sets both after that loop, and its opening
  comment says so.
- The e2e suite uses ports 30000 and 31416 to 31419, `dist/` and the shared `test-titan` world. Before every run,
  `Get-NetTCPConnection -LocalPort 30000,31416,31417,31418,31419 -State Listen` (PowerShell) returns nothing. If a port
  is taken by something this task did not start, stop and report; do not end that process.
- Runs are headless. The Playwright MCP browser tools open a window and are not used.

**Waits:** at most 1000 ms for anything the page or the sidecar does (the row, the window, the panel going away, text
pasted into the terminal). A wait for the launched `claude` to start uses `CONNECT_MS`; a wait for what `claude` itself
does uses `CLAUDE_TURN_MS = 60_000`, with a comment that it waits on another program, not on the page. A miss of a 1000
ms wait is reported, not raised.

**Style for this task** (the implementer does not see the project's `CLAUDE.md`)

- 3-space indent, as in the files. Lines at most 120 columns. When a comment or document paragraph changes, re-wrap the
  whole paragraph to 120; no linter checks this, so the verify step does.
- Outside test bodies every variable and constant is typed and has a one-line comment saying what it holds; every
  function has a multi-line comment with its purpose, typed parameters and typed return.
- Braces on every conditional, always on several lines. An object with more than one property, an array with more than
  one entry and a tag with more than one attribute is written over several lines.
- A comment states what the code does or why, in the present tense. It names no task, plan, spec, date or history.
- No permanent deletion API anywhere, tests included (`rm`, `unlink`, `rmdir`, `rimraf`, `del`): a unit test scans for
  them. No `console.log` left behind, no dynamic import, no new dependency.
- In `server/*.ts` the type is in the declaration (`const a: string = …`) with a `//` comment line above it; in
  `shared/*.js` and test helpers the type is JSDoc (`/** @type {string} What it holds. */`).
- A test that starts a server on a port takes the port from `reservePort()` of `tests/portPool.js`. Every
  `createWiretapServer` in a test passes scratch roots, as `tests/integration/serverModes.test.js` does. No test asserts
  on a measured duration.

- [ ] **Step 1: Share the launch helpers.** Create `launchedClaude.js`, use it in `autoWiring.spec.js`, set the two
  variables in `wiringSidecar.mjs`. Run `npx playwright test tests/e2e/autoWiring.spec.js`; expected: 1 passed.

- [ ] **Step 2: Run the feature once and record it.** With a throwaway Playwright script under
  `debug/dumps/terminal-buttons/` (check with `git status` that it is ignored) go through the two flows of Step 3 and
  save screenshots there: the second row, the edit window, the question panel, the permission panel, the "Are you sure?"
  dialog. Look at each one: no clipped text, buttons in view, the terminal still readable below. List the paths in the
  report, for the user. If the panel does not appear, stop and report what the terminal and the sidecar show; do not
  change product code in this task.

- [ ] **Step 3: Write `tests/e2e/answerButtons.spec.js`**, skipped like `autoWiring.spec.js` when `claude` is not
  installed, with a limit of 180,000 ms per test, and in a `finally` the running terminal closed through the probe as
  that spec does

  `a question from claude, asked through a saved prompt, is answered with one click`

  1. Launch, `awaitClaudeConnected`; the second row is visible.
  2. Edit saved prompts, Add, fill in the prompt below, Save: the window is gone. The prompt is one line:

     ```text
     Use AskUserQuestion to ask me "Which wall style?" with Stone, Wood and Cave. Then reply only PICKED and my answer.
     ```

  3. Pick it in the list: the terminal shows `PICKED`. Press Enter.
  4. Within `CLAUDE_TURN_MS` the panel shows the button `Wood`, and the terminal shows the same choice
     (`/\d\.\s*Wood/`; if the recorded run shows another form, match that form). Click `Wood`.
  5. The panel is gone within 1000 ms, and the terminal matches `/PICKED\W+Wood/` within `CLAUDE_TURN_MS`.

  `a permission request from claude is answered with Allow, and New session clears the chat`

  1. Launch, `awaitClaudeConnected`, focus the terminal, type this and press Enter:

     ```text
     Run exactly this command with your Bash tool and do nothing else: node -p 123456+654321
     ```

  2. Within `CLAUDE_TURN_MS` the panel shows `node -p 123456+654321` with Allow and Deny. Compact is disabled. Click
     Allow.
  3. The panel is gone within 1000 ms, and the terminal shows `777777` within `CLAUDE_TURN_MS`.
  4. New session, then Yes in the dialog (`button[data-action="yes"]`): the terminal no longer shows `777777` within
     `CLAUDE_TURN_MS`.

- [ ] **Step 4: Show that the tests can fail.** In `server/terminal.ts` leave `--settings` out for one run of the spec:
  expected, both tests fail at the wait for the panel. Undo the edit; `git diff server` is empty.

- [ ] **Step 5: Verify**

  - Run the new spec three times, then `npx playwright test tests/e2e/autoWiring.spec.js tests/e2e/toolbar.spec.js
    tests/e2e/terminal.spec.js`; expected: all pass. Report every result, misses included.
  - No test chat was saved: list
    `C:/Users/emper/.claude/projects/C--FoundryVTT-V14-dev-foundryuserdata-Data-modules-wiretap/*.jsonl` before and
    after one run; no new file belongs to the test. Running Claude sessions write in that folder too; do not touch their
    files. If a test chat is there, report it.
  - Run: `npx vitest run tests/unit/e2eSidecarStore.test.js` and `npx eslint tests`; expected: pass, no errors.
  - The e2e build wrote to `dist/`. Run `npm run build`, recycle the e2e leftovers with `trash` (forward-slash paths:
    `dist/registerProbe.js`, `dist/registerProbe.js.map`, `dist/TerminalConnection.svelte.js`,
    `dist/TerminalConnection.svelte.js.map`), check they are gone; then `npm run check:release` passes.
  - Recycle the throwaway script with `trash`; keep the screenshots for the user.
  - Run: `awk 'length > 120 {print FILENAME": "FNR}' <the files this task changed>`; expected: no line this task wrote
    (long table rows and long strings that were there before are fine).

- [ ] **Step 6: Commit** the four files: `test(e2e): answer a real claude's question and permission with the buttons`

---

### Task 6: Documents and skills

The user asked for the terminal buttons; the project counts a plan as done only when its documents and its codebase
skills describe the new state. This task writes them from the finished code.

**Files:**
- Modify: `README.md`, `CHANGELOG.md`, `docs/PLAN.md`, `docs/PROGRESS.md`, `docs/README.md`
- Create, outside the repository and in no commit, under
  `C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/`: `wiretap-sidecar/references/answer-buttons.md`
- Modify, same place: `wiretap-sidecar/SKILL.md`, `wiretap-client/SKILL.md`,
  `wiretap-build-test/references/unit-tests.md`, `wiretap-build-test/references/test-layout.md`

**Interfaces:**
- Consumes: the code and tests of the earlier tasks (`git log --stat e301916..HEAD`), the screenshots and test results
  of the real `claude` run (the dispatch carries them), the design document.
- Produces: nothing other tasks use.

**Style for this task:** lines at most 120 columns, whole paragraphs re-wrapped; plain, short sentences. Skills describe
the current state only, with no history. Each `SKILL.md` stays under 20,000 characters (`wiretap-client` starts at
18,527 and `wiretap-sidecar` at 17,364), so the detail goes in the reference file. State only what you read in the code
or what a report measured. No personal data.

- [ ] **Step 1: `README.md`.** After the "GM only" paragraph, a section "Terminal buttons": each button and what it
  types; saved prompts are kept per browser; the panel, its one-click and Submit forms, Allow and Deny; what stays in
  the terminal (free answers, "don't ask again", plan approval); that a permission request appears only when Claude asks
  for one, which its `auto` permission mode seldom does. In "MCP modes", the settings file
  `.wiretap/claude-settings-<mcpPort>.json`, its three hooks, and that a command with its own `--settings` gets no
  answer buttons. In "Settings and risk gates", the hidden per-browser `savedPrompts`.
- [ ] **Step 2: `CHANGELOG.md`.** One entry under `0.0.2` for the buttons and one for the panel.
- [ ] **Step 3: `docs/PLAN.md`.** It stays forward-looking: no result, count or date of work. Section 3: a row `D44`
  with the decision (buttons on the terminal instead of a separate chat; Claude's questions come through its
  `PermissionRequest` hook, not from the screen; the answer carries picks only and the sidecar builds the tool input).
  Section 4.5: the events `terminal:requests` and `terminal:answer` and the route `/claude-hook`. Section 8: the
  "Structured chat UI" line says the terminal tab with its buttons is the interface.
- [ ] **Step 4: `docs/PROGRESS.md` and `docs/README.md`.** PROGRESS: a row in the completion table and a short status
  section before "M12 status", with the commits, what was measured and the test results. Docs README: name the design
  and this plan in the `specs/` and `plans/` rows, as they do for M23 and M24. `docs/TODO.md` changes only if an earlier
  task deferred something.
- [ ] **Step 5: The skills.** `answer-buttons.md` holds the whole path: the settings file and when `--settings` is left
  out, the route and its checks, the store's rules for bodies, matching and answers, the two events, the client's hiding
  rules, the disabled buttons, the saved prompts, and the tests. `wiretap-sidecar/SKILL.md` gets
  `server/claudeRequests.ts`, the new names of `mcpWiring.ts` and `mcpConfigFile.ts`, `onEnd`, the `claude` flag and a
  pointer to the reference; `wiretap-client/SKILL.md` the new files in "Pieces" and the same pointer; the two test
  references the new test files and the two variables of `wiringSidecar.mjs`.
- [ ] **Step 6: Verify**

  - Characters of each changed `SKILL.md`, measured: under 20,000.
  - Every file, function, event and string named in the skills exists: check each with the Grep tool.
  - Run the whole unit and integration suite once, `npm test`, and `npm run typecheck`; expected: no failure. Put the
    counts in PROGRESS.
  - Run: `graphify update .`; expected: exit code 0.
  - Run: `awk 'length > 120 {print FILENAME": "FNR}' <the files this task changed>`; expected: no line this task wrote
    (long table rows and long strings that were there before are fine).

- [ ] **Step 7: Commit** the five repository files: `docs: terminal buttons and answer buttons`

---

## Model/Effort directives

Execution method: one task at a time (superpowers:subagent-driven-development), loop owned by the main session

| Task | Implementer |
|---|---|
| 1 Launch wiring and the flag | `wiretap:wiretap-coder` |
| 2 Hook route and store | `wiretap:wiretap-coder` |
| 3 Second row and saved prompts | `wiretap:foundry-module-dev` |
| 4 Panel | `wiretap:foundry-module-dev` |
| 5 Real `claude` e2e | `wiretap:wiretap-coder` |
| 6 Documents and skills | `wiretap:wiretap-coder` |

- The tasks run in order. Task 5 needs the live Foundry server, the sidecar ports and `dist/` to be free.
- Review per task: `wiretap:wiretap-spec-reviewer`, then `wiretap:wiretap-code-reviewer`, at most three fix rounds. At
  the end one whole-branch review by `sdd-final-reviewer`, whose dispatch carries the project rules, since it starts
  without them.

## Buddy-check directives

- Plan buddy check: not offered, the user is asleep
- Flagged tasks: 2 (a protocol change and a security boundary; the project's rule for high-risk work asks for it). The
  buddy check replaces the task review and uses `wiretap:wiretap-spec-reviewer` and `wiretap:wiretap-code-reviewer` as
  its two reviewers
- Unflagged tasks showing risk signals: single-review, because the user is asleep
