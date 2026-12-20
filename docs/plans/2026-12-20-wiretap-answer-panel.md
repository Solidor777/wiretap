# Wiretap answer panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the four answer panel limits: a terminal key never hides a question or a prompt Claude is not showing
yet, a terminal key that answers a permission request removes it from every browser at once (reconnected ones too), the
finish of an answered call never removes the panel of a different open call, and an oversize hook body gets a success
answer instead of a 413.

**Architecture:** The sidecar, not the browser, decides that the GM answered in the terminal. The terminal manager hands
every input to the request store (`onInput`); a lone Enter, Esc or digit moves the oldest open permission request to a
hidden `held` list and keeps its hook connection open, so Claude resolves it exactly: it posts the finish (allowed) or
hangs up (denied). Questions leave only on their finish, a hang-up or the sweep. A button allow leaves a tombstone for
the finish to consume. Finishes consume `held`, then tombstones, then `open`, one entry each, matched by call id when
Claude sends one on both sides. The hook route answers an oversize body `200 {}`. The client only emits keys. Which of
the conditional branches exist (id match, button Deny tombstone, plan entry, hang-up tombstone, sweep events) is decided
by the measurements of Task 1, never by the builder.

**Tech Stack:** TypeScript sidecar run by tsx, Socket.IO 4, node-pty, Svelte 5 client (`TerminalConnection.svelte.js`),
vitest 4, Playwright headless with the real `claude` (Claude Code 2.1.353, Haiku).

**Spec:** `docs/specs/2026-12-20-wiretap-answer-panel-design.md` (the design). The owner's words for this run:
`C:/Users/emper/.claude/work/dispatcher-mode/user-words.md` (the owner delegated design and plans, wants the best
long-term solution and the module release ready). Reviewers receive both.

**Test order (project testing rule).** Task 1 measures the unverified Claude Code facts first, as readings with no
verdict on the product. Tasks 2 and 3 build the change without new tests (they change only the two existing tests that
pin the old behaviour, named in each task). Task 4 runs the change once end to end with the real `claude` and saves the
output under `debug/dumps/`; the owner is away, so the controller keeps it to show at return. Tasks 5 to 7 then write
the tests. Each new unit and integration test must fail without the change: Tasks 5 and 6 prove it against the product
files of `BASE`, the commit before Task 2 (`git log --format=%H -1 --grep="^feat: decide terminal answers in the
sidecar"` followed by `~1`).

**The readings file.** Task 1 writes `debug/dumps/answer-panel-hooks/verdicts.json` with exactly the keys below; each
value is `true`, `false` or `null` (not observed after 3 tries) unless stated. Later tasks read it; `null` always takes
the branch the design calls safe.

| Key | Reading (design item) |
|---|---|
| `claudeVersion` | string, from `claude --version` |
| `idOnPermissionRequest` | a non-empty string `tool_use_id` on every `PermissionRequest` (U2) |
| `idOnFinishes` | the same on every `PostToolUse` and `PostToolUseFailure` (U2) |
| `hookDenyFinishes` | a call denied by a hook answer still posts a finish (U3) |
| `emptyAnswerBreaksDialog` | `{}` to a held request breaks the open terminal dialog (U4) |
| `status413Shown`, `resetShown` | the GM sees an error for a 413 finish / a reset `PermissionRequest` connection (U5) |
| `unknownEventName` | `'ignored'`, `'warned'`, `'refused'` or `null` (U5) |
| `equalCallsAtOnce` | two equal calls in one message raise both requests before either is answered (U6) |
| `terminalAllowClosesFirst` | after a terminal allow Claude closes the held connection before the finish (U7) |
| `terminalDenyPostsFinish` | a terminal deny still posts a finish (U7) |
| `cancelAfterAllow` | `'failure'` (a `PostToolUseFailure` arrives), `'close'`, `'neither'` or `null` (U7) |
| `strandingCase` | a question or held entry stays after its flow ended with neither finish nor hang-up; `true` when `cancelAfterAllow` is `'neither'` |
| `strandingNote` | string: which scenario stranded what, or `''` |
| `feedbackBoxWithWaitingRequest` | the digit 3 feedback box shows while another request waits (U8, scenario 9) |
| `planWithQueuedRequest` | the plan dialog shows while a permission request is queued (U8, scenario 10) |
| `dialogOrderMatchesPosts` | the dialogs show in the order of the posts (U8, scenario 11) |
| `sessionEndUsable`, `stopUsable`, `userPromptSubmitUsable` | the event fires as an HTTP hook with a string `session_id`, accepts `{}`, and (Stop, UserPromptSubmit) never fired while a live request was open in scenario 12 (U1) |
| `twoQuestionFinishKeys` | array of key strings that answered and submitted the two-question prompt of scenario 2, or `null` |
| `notes` | object, keys `U1` to `U8`, each a one-line verdict |

**The branches the readings pick** (Tasks 2, 5, 6 and 8 build and test exactly these and no other):

| Branch | Built when | Effect |
|---|---|---|
| ID-MATCH | `idOnPermissionRequest === true && idOnFinishes === true` | `sameCall` compares ids when both sides have one |
| DENY-TOMBSTONE | `hookDenyFinishes === true` | a button Deny adds a tombstone too |
| PLAN-ENTRY | `planWithQueuedRequest !== false` | `ExitPlanMode` is held as a plan entry (safe: keys touch nothing) |
| HANGUP-TOMBSTONE | `terminalAllowClosesFirst === true` | every hang-up of a held entry leaves a tombstone |
| SWEEP | `strandingCase === true` and at least one `*Usable` is `true` | `SWEEP_EVENTS` lists, in this order, `'SessionEnd'`, `'Stop'`, `'UserPromptSubmit'` for each whose `*Usable` is `true`; otherwise `SWEEP_EVENTS` is `[]` |

README-only consequences (Task 8): `emptyAnswerBreaksDialog === true`, `resetShown === true`, `equalCallsAtOnce ===
false`, `dialogOrderMatchesPosts === false`, and any `null` reading, each add the limit the design's "What the readings
decide" table names.

**Two spec points the controller rules before Task 2.** (1) The key gate (`terminalKey` acts only while `held` is empty)
means `held` never holds more than one entry, so the design's 16-entry bound on `held` cannot be reached and its test
cannot be written. This plan builds the gate unconditionally (the design's `terminalKey` text and test list do; its
"What the readings decide" row makes the gate depend on U8, with no other branch), builds the bound on `tombstones`
only, and leaves `held` unbounded. The alternative is to add the bound to `held` anyway, with no test. (2) If
`userPromptSubmitUsable` is `true`, the design adds `UserPromptSubmit` as a sweep event although its anti-goal says a
sweep hook must not block or slow the GM's prompt, and that hook is blocking. This plan follows the design table; the
alternative is to leave `UserPromptSubmit` out whatever the reading.

## Controller rulings (2026-12-20)

- Only the tombstone list is bounded (16); the held list is kept at one entry by the key gate, so it has no bound test.
- The key gate is built in every case, whatever U8 reads.
- UserPromptSubmit is never a sweep event: it blocks the prompt, which the design's anti-goal forbids. The sweep uses
  SessionEnd, then Stop, as the readings allow.
- A plan-approval entry is kept when its reading is null (keys then touch nothing).
- The live run checks what the sidecar sends to every client; the browser side is covered by unit tests and the e2e.
- Dumps stay until the owner has seen them; the controller recycles them afterwards.

## Global Constraints

Every task's requirements include these.

- Repository `C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap`, on the branch the controller names (already
  checked out; do not switch branches). Use absolute paths in commands.
- Load the named `wiretap:*` skills before reading the files a task touches (project rule: they describe the current
  code and nothing loads them by path).
- 120-column wrap. Multi-line `{}` for every conditional scope. Objects with more than one property and arrays with more
  than one entry are multi-line.
- Every variable is typed (TypeScript type, or JSDoc `@type` in JavaScript) with a one-line comment; locals inside test
  bodies are exempt, test helpers are not. Every function has a JSDoc block with purpose, typed params and typed return.
- Comments state what the code does or why, in the present tense; no history, no task, plan or spec references. Re-wrap
  a whole comment paragraph after editing it and check its width.
- No backwards compatibility: nothing is published; no shims, aliases or migrations.
- No permanent file deletion anywhere, in product code, tests or commands: a file is removed only through the recycle
  bin (`trash` with forward-slash paths, then check the path is gone).
- In a subagent, Bash commands with `grep`, `egrep`, `fgrep`, `sed` or a heredoc are blocked: use the Grep tool, Read
  with offset and limit, PowerShell `Select-String`, and Write then run a file.
- Tests: `npx vitest run <files>` for the touched files plus the tests that read changed code (each task names them);
  not the full suite. Lint: `npx eslint shared src tests` (`server/` is ignored by eslint; never `eslint .`: `test/tmp`
  is huge). Typecheck: `npm run typecheck` (covers `server/`).
- No test asserts on a wall-clock duration. Every wait inside an already-loaded page or a test is at most 1000 ms
  (exempt: world boot, login, page reload, the build, a process starting, a model turn of the real `claude`, and scene
  canvas draws). Test data is synthetic (`MOCK_` names, `example.com`).
- The live Foundry server on port 30000 and the sidecar ports 31416-31419 are a one-at-a-time resource: free only when
  `Get-NetTCPConnection -LocalPort 30000,31416,31417,31418,31419 -State Listen` returns nothing and no other e2e run
  (this project's or titan's) is active. `dist/` is one-at-a-time too (the e2e build writes it).
- No test code in shipping builds, no dynamic imports. Debug artifacts only under `debug/dumps/` (gitignored).
- Design values: `HIDDEN_MAX` 16; the 600 s `PermissionRequest` timeout (`PERMISSION_HOOK_TIMEOUT_SECONDS`) and the 5 s
  finish and sweep hook timeout (`POST_TOOL_HOOK_TIMEOUT_SECONDS`) unchanged; the 1,048,576-byte body bound
  (`MCP_BODY_MAX_BYTES`) and the 8 MiB drain bound (`MCP_DRAIN_MAX_BYTES`) unchanged; `PROTOCOL_VERSION` stays 7 and
  `terminal:input`, `terminal:requests` and `terminal:answer` keep their shapes; every answer the sidecar sends on its
  own is `{}` (it never sends Claude a decision on a key or a sweep); no new dependency; `dispose` leaves no timer.
- Commit each task once its checks pass, messages `feat: ...`, `test: ...`, `docs: ...`, each ending with the two lines
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and `Claude-Session:
  https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum`. Do not push.

## Review Focus

Five inputs the design implies but its own test list does not pin, most likely to bite first. Each has a test in Task 5.

- A held entry the store itself answers (a finish, `clear`) closes its response, and the route then calls its drop: at
  or after 600 s that drop must not add a tombstone, or it swallows a later equal finish ("a drop after the store
  answered a held entry adds no tombstone, even after 600 s").
- A button answer that arrives after a terminal key moved its request to `held` must change nothing: Claude already took
  the terminal's answer ("a late button answer to a held request sends nothing and adds no tombstone").
- A hang-up after `clear` must not throw or broadcast ("a drop after clear does nothing").
- A button answer to a question adds a tombstone that the finish consumes by its questions alone, since Claude adds
  `answers` to the finished input ("a question answered by button leaves a tombstone its finish consumes").
- The 17th tombstone drops the oldest, and the dropped one no longer swallows a finish ("keeps at most 16 tombstones").

## File Structure

- Modify `server/claudeRequests.ts`: the three lists, `terminalKey`, the event switch, matching, tombstones, the sweep.
- Modify `server/mcpWiring.ts`: export `PERMISSION_HOOK_TIMEOUT_SECONDS`, add `SWEEP_EVENTS`, list them in
  `buildClaudeSettings`.
- Modify `server/terminal.ts` (`onInput`), `server/server.ts` (wires `onInput`), `server/mcp.ts` (`serveClaudeHook`
  oversize answer).
- Modify `src/bridge/TerminalConnection.svelte.js`: no key rule, pruned `#hiddenIds`.
- Tests: modify `tests/unit/claudeRequests.test.js`, `tests/unit/mcpWiring.test.js`, `tests/unit/sidecarPty.test.js`,
  `tests/unit/TerminalConnection.test.js`, `tests/integration/claudeRequests.test.js`,
  `tests/e2e/answerButtons.spec.js`.
- Docs: `docs/PLAN.md` (D44), `README.md`, `docs/TODO.md`, `docs/PROGRESS.md`; skills under
  `C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/` (outside the repository).
- Scratch (gitignored, not committed): `debug/dumps/answer-panel-hooks/` (Task 1), `debug/answer-panel-live.mjs` and
  `debug/dumps/answer-panel-live-<UTC time>.json` (Task 4).

---

### Task 1: Measure the unverified hook facts

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-sidecar` (and its
`references/answer-buttons.md`), `wiretap:wiretap-build-test`.

The owner asked for the remaining Wiretap items to be closed; one is the answer panel limits (README "Terminal
buttons"). The design (`docs/specs/2026-12-20-wiretap-answer-panel-design.md`, section "Step 1: measure the unverified
hook facts") builds on Claude Code facts that nobody has measured on the installed version. This task measures them and
changes no product file. Read that section in full: it lists U1 to U8 and the twelve scenarios. Why it matters: the
later tasks build a code branch only when its reading says so, and a wrong reading could make a key hide a prompt Claude
is still showing, which the design forbids.

**Files:**
- Create (scratch, never committed): `debug/dumps/answer-panel-hooks/logger.mjs` (the throwaway logger and driver),
  `debug/dumps/answer-panel-hooks/scenario-<n>.json` (one per scenario, n = 1..12),
  `debug/dumps/answer-panel-hooks/verdicts.json` (the readings file; keys in the plan header table, repeated below)

**Interfaces:**
- Produces `verdicts.json` with exactly these keys: `claudeVersion`, `idOnPermissionRequest`, `idOnFinishes`,
  `hookDenyFinishes`, `emptyAnswerBreaksDialog`, `status413Shown`, `resetShown`, `unknownEventName`, `equalCallsAtOnce`,
  `terminalAllowClosesFirst`, `terminalDenyPostsFinish`, `cancelAfterAllow`, `strandingCase`, `strandingNote`,
  `feedbackBoxWithWaitingRequest`, `planWithQueuedRequest`, `dialogOrderMatchesPosts`, `sessionEndUsable`, `stopUsable`,
  `userPromptSubmitUsable`, `twoQuestionFinishKeys`, `notes`. Booleans are `true`, `false` or `null` (not observed after
  3 tries); `unknownEventName` is `'ignored' | 'warned' | 'refused' | null`; `cancelAfterAllow` is `'failure' | 'close'
  | 'neither' | null`; `strandingCase` is `true` whenever `cancelAfterAllow === 'neither'`; `twoQuestionFinishKeys` is
  an array of the exact key strings written to the PTY (for example `['2', '1', '\r']`) or `null`; `notes` has keys `U1`
  to `U8`, each a one-line verdict.

- [ ] **Step 1: Record the version**

Run: `claude --version` Expected: a version line (the design records 2.1.353). It goes into every scenario file and
`claudeVersion`.

- [ ] **Step 2: Write the logger and driver**

`logger.mjs`, run as `node debug/dumps/answer-panel-hooks/logger.mjs <scenario>` from the repository root (it resolves
`node-pty` from the repository's `node_modules`). It serves HTTP on a free loopback port (bind `127.0.0.1`, port 0) and
logs, per post: arrival time, `hook_event_name`, the sorted top-level keys, the body size in bytes, whether
`tool_use_id` is present (and its value), and when the connection closes and from which side (`'claude'` when the
request's socket closes before the logger answered, else `'logger'`). It holds each `PermissionRequest` open and answers
every other post `{}` at once, unless the scenario says otherwise. It writes a scratch settings file naming
`PermissionRequest` (600 s), `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `UserPromptSubmit`, `Stop` and
`SessionEnd` (5 s) as `type: 'http'` hooks to its port, and spawns through node-pty, with the repository root as the
folder: `claude --model haiku --permission-mode default --setting-sources project --settings "<scratch settings path>"`,
with `CLAUDE_CODE_DISABLE_FEATURE_FLAGS=1` and `CLAUDE_CODE_SKIP_PROMPT_HISTORY=1` added to the environment. It drives
Claude by writing keys to the PTY, waiting on the PTY output (for example the dialog text) before each key, logs every
key with its time, and saves `scenario-<n>.json` `{ claudeVersion, scenario, keys: [{ t, data }], posts: [...],
outputTail }` (the last 4,000 characters of PTY output). If Claude refuses the settings file (U5), drop the refused
event name, record it, and run again. Every command Claude is asked to run is harmless and writes nothing: `sleep <n>`
or `node -p <arithmetic>`. The image of scenario 4 is a synthetic noise image over 1,048,576 bytes that the script
writes into its own folder.

- [ ] **Step 3: Run the twelve scenarios of the design**

As listed in the design section; at most 3 tries each. A reading not produced after 3 tries is `null`. Stop every
`claude` the script started (kill the PTY, then check no `claude` process of yours is left by its process id).

- [ ] **Step 4: Write `verdicts.json` and report**

Report the path and one line per U item (the `notes` texts), then list which branches of the plan's branch table the
readings pick (ID-MATCH, DENY-TOMBSTONE, PLAN-ENTRY, HANGUP-TOMBSTONE, SWEEP with its events) and stop. No commit: the
files are under the gitignored `debug/`. The controller checks the verdicts against the scenario files before Task 2.

---

### Task 2: The request store, the settings file, the terminal input and the hook route

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-sidecar` (and its
`references/answer-buttons.md`), `wiretap:wiretap-mcp-bridge`, `wiretap:wiretap-build-test`.

The owner asked for the remaining Wiretap items to be closed, among them the answer panel limits. This task builds the
sidecar part of the design `docs/specs/2026-12-20-wiretap-answer-panel-design.md` (sections "The request store", "The
terminal manager and server", "The settings file", "The hook route"; read them in full). It writes no new tests: the
project rule runs new behaviour end to end before its tests are written, and that run is a later task. It changes one
existing assertion that pins the old 413.

Why the design is this way, so you can judge cases this text does not list: every browser must see the same list, so the
sidecar decides; a key never sends Claude anything; and every doubtful case must fail towards a stale panel (a late
button answer is harmless) and never towards hiding a prompt Claude still shows.

Read `debug/dumps/answer-panel-hooks/verdicts.json` first. Build exactly the branches it picks, by this table, and no
other:

| Branch | Built when | Effect |
|---|---|---|
| ID-MATCH | `idOnPermissionRequest === true && idOnFinishes === true` | `sameCall` compares ids when both sides have one |
| DENY-TOMBSTONE | `hookDenyFinishes === true` | a button Deny adds a tombstone too |
| PLAN-ENTRY | `planWithQueuedRequest !== false` | `ExitPlanMode` is held as a plan entry |
| HANGUP-TOMBSTONE | `terminalAllowClosesFirst === true` | every hang-up of a held entry leaves a tombstone |
| SWEEP | `strandingCase === true` and at least one `*Usable` is `true` | `SWEEP_EVENTS` as below, else `[]` |

**Files:**
- Modify: `server/claudeRequests.ts`, `server/mcpWiring.ts`, `server/terminal.ts` (`TerminalManagerOptions`, the
  `TERMINAL_INPUT` handler), `server/server.ts` (the `createTerminalManager` options), `server/mcp.ts`
  (`serveClaudeHook`)
- Modify (pinned test): `tests/integration/claudeRequests.test.js` ("refuses a hostile Origin, a foreign Host, a GET, a
  big body and a body that is not JSON")

**Interfaces:**
- Produces, in `server/mcpWiring.ts`:
  - `export const PERMISSION_HOOK_TIMEOUT_SECONDS: number = 600` (now exported; value unchanged).
  - `export const SWEEP_EVENTS: readonly string[]` - frozen; `'SessionEnd'`, `'Stop'`, `'UserPromptSubmit'`, in that
    order, each only when the SWEEP branch is built and its `sessionEndUsable` / `stopUsable` / `userPromptSubmitUsable`
    is `true`; `Object.freeze([])` otherwise. Its doc comment says why each listed event is there (for `[]`: that no
    stranding case was measured, so no hook is added).
  - `buildClaudeSettings(mcpPort)`: `hooks` keys in order `PermissionRequest` (600), `PostToolUse` (5),
    `PostToolUseFailure` (5), then each `SWEEP_EVENTS` entry (5), all the same URL.
- Produces, in `server/claudeRequests.ts`:
  - `export const HIDDEN_MAX: number = 16` - the most tombstones kept.
  - `interface Tombstone` with `sessionId: string`, `toolName: string`, `toolInput: Record<string, unknown>` and
    `toolUseId?: string` (the design's shape).
  - `OpenRequest` gains `toolUseId?: string` (the body's `tool_use_id` when it is a non-empty string, else absent) and
    `receivedAt: number` (`Date.now()` when the post arrived).
  - `ClaudeRequests.terminalKey: (data: string) => void` - new member, doc comment from the design.
  - Internal: `sameCall(entry: Tombstone, call: Tombstone): boolean` (an `OpenRequest` satisfies `Tombstone`
    structurally), `sweep(sessionId: string): void` (only with SWEEP), the lists `open`, `held`, `tombstones` and, with
    PLAN-ENTRY, `plans` (held `ExitPlanMode` entries, kept apart so they never count as `held`), each oldest first.
- Produces, in `server/terminal.ts`: `TerminalManagerOptions.onInput?: (data: string) => void` - called with
  `payload.data` right after a valid input is written to a running PTY; not for an invalid payload, not when no PTY
  runs.

- [ ] **Step 1: `server/mcpWiring.ts`**

Export `PERMISSION_HOOK_TIMEOUT_SECONDS`, add `SWEEP_EVENTS`, extend `buildClaudeSettings` and its doc comment, all as
in Interfaces.

- [ ] **Step 2: The store's lists, matching and `receive` in `server/claudeRequests.ts`**

`sameCall`: same `sessionId` and `toolName`; with ID-MATCH, when both have a `toolUseId` the ids decide; otherwise the
content rule of today (deep-equal `toolInput`, only `questions` for `AskUserQuestion`). It serves all lists.

`receive(body, respond)` checks `isRecord(body)`, then switches on `body.hook_event_name` before the tool checks:
1. With SWEEP, a name in `SWEEP_EVENTS`: with a string `session_id`, `sweep(sessionId)`; in every case answer `{}`.
   `sweep` removes that session's open requests, held entries, plan entries and tombstones, answers each removed request
   and held or plan entry `{}`, and broadcasts once when an open request was removed.
2. Every other event runs today's body checks (`session_id`, `tool_name`, `tool_input`, `schemaProcessProblem`); a
   failure answers `{}`.
3. `PostToolUse`, `PostToolUseFailure`: consume the oldest match of the first list that has one: `held` (with
   PLAN-ENTRY, `plans` too) - removed, answered `{}`; else `tombstones` - removed; else `open` - removed, broadcast,
   answered `{}`. One entry only. Answer the hook `{}`.
4. `PermissionRequest` for `ExitPlanMode`: with PLAN-ENTRY, store it in `plans` (no broadcast, no answer) and return its
   drop; without, answer `{}` at once as today.
5. `PermissionRequest` otherwise: today's checks and storage, plus `toolUseId` and `receivedAt`.
6. Anything else: answer `{}`.

The drop a stored request returns: in `open` - removed and broadcast, no tombstone; in `held` - removed, and a tombstone
is added when `Date.now() - entry.receivedAt >= PERMISSION_HOOK_TIMEOUT_SECONDS * 1000` (Claude's timeout, not a deny)
or, with HANGUP-TOMBSTONE, always; in `plans` - removed; in no list (the store already answered it) - nothing. Every
path that answers an entry removes it from its list first, so the drop its closing response triggers finds nothing.

Adding a tombstone when `tombstones` already holds `HIDDEN_MAX` drops the oldest first.

- [ ] **Step 3: `answer`, `terminalKey` and `clear`**

- `answer` (a button): unchanged checks; after a question answer or an allow, it adds a tombstone of the entry; with
  DENY-TOMBSTONE, a deny does too. A payload whose id is not in `open` (already answered, or moved to `held`) is ignored
  silently as today.
- `terminalKey(data)`: acts only when `data` is exactly `'\r'`, `'\x1b'` or matches `/^[0-9]$/`, `held` is empty, (with
  PLAN-ENTRY) `plans` is empty, and `open[0]` is `kind: 'permission'`. Then it moves `open[0]` to `held` and broadcasts;
  it calls no `respond`. Otherwise nothing.
- `clear()`: answers every open, held and plan entry `{}`, empties all lists (tombstones too), and broadcasts once when
  `open` was not empty.
- Update the module and `createClaudeRequests` doc comments to the new flow (no history wording).

- [ ] **Step 4: `server/terminal.ts` and `server/server.ts`**

Add `onInput` as in Interfaces. In the `TERMINAL_INPUT` handler, after the payload check: when a PTY runs, write the
data, then call `options.onInput?.(payload.data)`. `server.ts` passes `onInput: (data: string): void =>
claudeRequests?.terminalKey(data)` beside `onEnd`.

- [ ] **Step 5: `server/mcp.ts` `serveClaudeHook`**

When `read` failed with `tooLarge: true`, call `rejectRequest(req, res, 200, { 'Content-Type': 'application/json' },
'{}')` and return; the store never sees the body. Other failures keep `refuseBody` (400). `/mcp` keeps its 413. Update
the doc comment: an oversize hook body gets no decision, so a permission request over 1,048,576 bytes is answered in the
terminal.

- [ ] **Step 6: Change the pinned assertion**

In "refuses a hostile Origin, a foreign Host, a GET, a big body and a body that is not JSON", the expected statuses
become `[403, 403, 405, 200, 400]` and the title becomes "refuses a hostile Origin, a foreign Host, a GET and a body
that is not JSON, and answers a big body with no decision". The rest of the test stays.

- [ ] **Step 7: Verify**

Run: `npm run typecheck` then `npx eslint shared src tests` - Expected: both exit 0.

Run:

```bash
npx vitest run tests/unit/claudeRequests.test.js tests/unit/mcpWiring.test.js tests/unit/sidecarPty.test.js tests/unit/terminalPayloads.test.js tests/integration/claudeRequests.test.js tests/integration/terminal.test.js tests/integration/mcpHardening.test.js
```

Expected: every test passes. If `tests/unit/mcpWiring.test.js` pins the three-hook settings and `SWEEP_EVENTS` is not
empty, that one test fails: report it by name (Task 6 rewrites it) and do not change it here. Any other failure: fix the
code, not the test.

- [ ] **Step 8: Commit**

```bash
git add server/claudeRequests.ts server/mcpWiring.ts server/terminal.ts server/server.ts server/mcp.ts tests/integration/claudeRequests.test.js
git commit -m "feat: decide terminal answers in the sidecar and hold their hook connections" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 3: The client stops hiding requests on keys

**Agent:** `wiretap:foundry-module-dev`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-client`,
`wiretap:wiretap-build-test`, `web-ui:svelte-5`, `foundry-vtt:foundry-svelte`.

The owner asked for the remaining Wiretap items to be closed, among them the answer panel limits. The sidecar now
decides that the GM answered in the terminal and sends every browser the same list (design
`docs/specs/2026-12-20-wiretap-answer-panel-design.md`, section "The client"), so the browser's own key rule goes. Why:
a per-browser rule hides a question Claude still shows and leaves other browsers out of step. No new tests here; one
existing test pins the old rule and changes.

**Files:**
- Modify: `src/bridge/TerminalConnection.svelte.js`
- Modify (pinned test): `tests/unit/TerminalConnection.test.js`

**Interfaces:** no signature changes. `sendInput(data)` only emits `TERMINAL_INPUT` `{ data }`. `#hideOldest` is
removed.

- [ ] **Step 1: Change `TerminalConnection`**

- `sendInput`: emit only; its doc comment says the sidecar decides whether a key answered a request.
- `#hiddenIds`: holds only ids answered by a button in this browser (the optimistic hide that guards a double click);
  doc comment to match.
- The `TERMINAL_REQUESTS` handler removes from `#hiddenIds` every id not in the new list, then shows the requests.
- The `connect` handler still clears `#hiddenIds` (an answer sent just before a disconnect may be lost; the sidecar's
  list is the truth).
- `ClaudePanel.svelte` and `ClaudeToolbar.svelte` stay unchanged.

- [ ] **Step 2: Change the pinned test**

Replace the two `it.each` tests "hides the oldest request on %j" and "keeps the requests on %j" with one:

```js
it.each(['\r', '\x1b', '0', '1', '9', 'a', '\x1b[A', '/compact\r', '12'])('keys hide nothing: %j', (key) => {
   const { conn, sent } = connectedWithRequests();
   conn.sendInput(key);
   expect(sent.at(-1)).toEqual({ event: TERMINAL_INPUT, payload: { data: key } });
   expect(conn.requests).toEqual([REQUEST_A, REQUEST_B]);
});
```

- [ ] **Step 3: Verify**

Run: `npx vitest run tests/unit/TerminalConnection.test.js tests/unit/ClaudePanel.test.js
tests/unit/ClaudeToolbar.test.js tests/unit/Wiretap.test.js` Expected: every test passes. Run: `npx eslint shared src
tests` - Expected: exit 0.

- [ ] **Step 4: Commit**

```bash
git add src/bridge/TerminalConnection.svelte.js tests/unit/TerminalConnection.test.js
git commit -m "feat: leave the answer panel to the sidecar's list on terminal keys" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 4: One live run with the real claude

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-sidecar` (and its
`references/answer-buttons.md`), `wiretap:wiretap-build-test`.

The owner asked for the remaining Wiretap items to be closed, among them the answer panel limits. The change is built;
the project rule runs new behaviour once end to end and saves the output before its tests are written (the owner is away
and sees it at return). This run shows the two things the design names (section "Tests", last item): the panel's request
stays through a two-question terminal answer until the finish, and a terminal Enter on a long-running call clears the
request in a second client at once, also after Esc cancels the call and for a client that connects later. Socket.IO
clients stand in for browsers: every browser shows exactly the sidecar's list minus its own button answers, so the
sidecar's lists are what the browsers show. No Foundry server is needed.

**Files:**
- Create (scratch, gitignored, not committed): `debug/answer-panel-live.mjs`, `debug/dumps/answer-panel-live-<UTC
  time>.json`

**Interfaces:**
- Consumes: `createWiretapServer` from `server/server.ts`; `TERMINAL_LAUNCH`, `TERMINAL_INPUT`, `TERMINAL_REQUESTS`,
  `TERMINAL_DATA`, `TERMINAL_CLOSE` from `shared/protocol.js`; `twoQuestionFinishKeys` from
  `debug/dumps/answer-panel-hooks/verdicts.json`.

- [ ] **Step 1: Check the ports**

Run: `Get-NetTCPConnection -LocalPort 31430,31431 -State Listen -ErrorAction SilentlyContinue` Expected: no output
(these ports are outside the shared 31416-31419 range and the vitest pool 32000-48999). If either listens, stop and
report it.

- [ ] **Step 2: Write and run `debug/answer-panel-live.mjs`**

Run from the repository root with `npx tsx debug/answer-panel-live.mjs`. It sets `CLAUDE_CODE_DISABLE_FEATURE_FLAGS=1`
and `CLAUDE_CODE_SKIP_PROMPT_HISTORY=1` in `process.env` (the PTY inherits it), then starts `createWiretapServer(31430,
31431, 'full', { skills: { root }, agentScripts: { root }, writeLog: { root } })` with each root a folder under
`debug/dumps/answer-panel-live/`, awaits `ready`, connects Socket.IO clients A and B, and records every
`terminal:requests` list each receives with its time. A launches `claude --model haiku --permission-mode default
--setting-sources project` (the sidecar adds `--settings`). It waits for Claude's input prompt in the terminal output
(process waits, up to 60 s each), then:
1. Types the prompt "Use AskUserQuestion to ask me two questions in one call: \"Which wall style?\" with Stone, Wood and
   Cave, and \"Which light?\" with Torch and Lamp. Then reply only PICKED and my answers." and Enter; when both clients
   hold one question, A sends each key of `twoQuestionFinishKeys` one at a time through `terminal:input`, recording both
   lists 500 ms after each key; then it waits for `PICKED` in the output and records both lists. (If
   `twoQuestionFinishKeys` is `null`, record that and skip to part 2.)
2. Types "Run exactly this command with your Bash tool and do nothing else: sleep 30" and Enter; when both clients hold
   one permission request, A sends `'\r'`; it records both lists after 1,000 ms and whether the output already shows the
   command finished; then A sends `'\x1b'`, both lists are recorded after 2,000 ms, and client C connects and its first
   list is recorded.
3. A sends `terminal:close`, then the script calls `dispose()`.

It saves `{ claudeVersion, part1: {...}, part2: {...}, outputTail }` to `debug/dumps/answer-panel-live-<UTC time>.json`
(time from `new Date().toISOString()` with `:` replaced by `-`) and prints the path.

- [ ] **Step 3: Check nothing is left running**

Repeat the Step 1 command, and check no `claude` process the script started remains (by process id). Expected: none.

- [ ] **Step 4: Report**

The dump path and, in plain words: whether the question stayed on both clients through every key until the finish;
whether both clients' lists emptied after the terminal Enter while `sleep 30` still ran; whether they stayed empty after
Esc; and what client C received. Then stop: the controller keeps this for the owner before the test tasks start. A
result that contradicts the design (a question gone before its finish, a list not emptied) is reported as a failure of
Task 2, not explained away.

---

### Task 5: Unit tests of the request store

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-sidecar` (and its
`references/answer-buttons.md`), `wiretap:wiretap-build-test`.

The owner asked for the remaining Wiretap items to be closed, among them the answer panel limits. The store change is
built and was run live. This task writes the store's unit tests from the design
(`docs/specs/2026-12-20-wiretap-answer-panel-design.md`, section "Tests", first item) and five more the plan's reviewers
flagged. Read `server/claudeRequests.ts` first and `debug/dumps/answer-panel-hooks/verdicts.json` for the branches
built: write the tests of a branch only when it is built (table below), and the "without" form otherwise.

| Branch | Built when |
|---|---|
| ID-MATCH | `idOnPermissionRequest === true && idOnFinishes === true` |
| DENY-TOMBSTONE | `hookDenyFinishes === true` |
| PLAN-ENTRY | `planWithQueuedRequest !== false` |
| HANGUP-TOMBSTONE | `terminalAllowClosesFirst === true` |
| SWEEP | `SWEEP_EVENTS` in `server/mcpWiring.ts` is not empty |

**Files:**
- Modify: `tests/unit/claudeRequests.test.js` (new `describe` blocks; keep every existing test, including "removes one
  of two equal requests, the oldest")

**Interfaces:**
- Consumes: `createClaudeRequests` from `server/claudeRequests.ts`; the file's `ASK`, `BASH`, `WALLS`, `LIGHTS`,
  `decision` and `connect()`.

Test helpers to add (typed and commented, as test helpers must be): `finished(body, event = 'PostToolUse')` returns the
body with `hook_event_name` set to `event`; `lastList()` returns the requests of the last `TERMINAL_REQUESTS` emit;
`bash(command)` returns `{ ...BASH, tool_input: { command } }`. The file imports nothing new from the product: the
design values 16 (`HIDDEN_MAX`) and 600,000 ms (the 600 s hook timeout) and the sweep events read from `verdicts.json`
are written as literals, so the file still loads against the product files of `BASE` and each new test can be seen
failing there. For the 600 s tests use `vi.useFakeTimers({ toFake: ['Date'] })` with `vi.setSystemTime` and
`vi.useRealTimers()` in `afterEach`.

- [ ] **Step 1: Write the tests**

```js
describe('terminal keys', () => {
   it('keeps a two-question request and a multi-select request through Enter and digits; the finish removes it', ...);
      // store.receive(ASK, a); store.receive({ ...ASK, tool_input: { questions: [LIGHTS] } }, b)
      // for key of ['1', '\r', '2', '3', '\r']: store.terminalKey(key)
      expect(lastList()).toHaveLength(2);
      expect(a).not.toHaveBeenCalled();
      // finished({ ...ASK, tool_input: { questions: [WALLS, LIGHTS], answers: { 'Which walls?': 'Stone' } } })
      expect(a).toHaveBeenCalledWith({});
      expect(lastList()).toHaveLength(1);
   it.each(['\r', '\x1b', '0', '5', '9'])('moves only the oldest permission request to held on %j', (key) => {
      // store.receive(bash('node a.js'), a); store.receive(bash('node b.js'), b); io.emit.mockClear()
      store.terminalKey(key);
      expect(io.emit).toHaveBeenCalledTimes(1);
      expect(lastList().map((request) => request.input.command)).toEqual(['node b.js']);
      expect(a).not.toHaveBeenCalled();
      expect(b).not.toHaveBeenCalled();
   });
   it.each(['\x1b[A', 'ab', '\r\r', '12', ''])('does nothing on %j', ...);
      // two open Bash requests; io.emit.mockClear(); store.terminalKey(key)
      expect(io.emit).not.toHaveBeenCalled();
   it('does nothing with an empty list or a question first in the list', ...);
      // terminalKey('\r') on an empty store: no emit; then receive(ASK), receive(BASH), terminalKey('\r'):
      expect(lastList().map((request) => request.kind)).toEqual(['question', 'permission']);
   it('leaves the next request while one is held, and moves it after the held one finishes', ...);
      // a, b open (node a.js, node b.js); terminalKey('\r'); terminalKey('\r')
      expect(lastList().map((request) => request.input.command)).toEqual(['node b.js']);
      // finished(bash('node a.js')); terminalKey('\r')
      expect(lastList()).toEqual([]);
   it('leaves the next request while one is held, and moves it after the held one hangs up', ...);
      // as above, with dropA() in place of the finish
});

describe('held entries', () => {
   it('a finish answers a held entry with no decision and consumes it, leaving an equal open request', ...);
      // a = bash('node a.js'), terminalKey('\r'); b = equal body, open; finished(bash('node a.js'))
      expect(a).toHaveBeenCalledWith({});
      expect(b).not.toHaveBeenCalled();
      expect(lastList()).toHaveLength(1);
   it('a hang-up of a held entry leaves no tombstone, so a later equal finish removes the open request', ...);
      // a held, dropA(); b equal open; finished(...) -> lastList() is []
      // HANGUP-TOMBSTONE built: this test is instead 'a hang-up of a held entry leaves a tombstone', and the
      //    finish leaves b open (lastList() has length 1)
   it('a hang-up at or after 600 s leaves a tombstone, and one at 599,999 ms does not', ...);
      // setSystemTime(0); a held; setSystemTime(600_000); dropA(); b equal open;
      // finished(...) -> lastList() has length 1; second finished(...) -> lastList() is []
      // repeat with setSystemTime(599_999) before the drop: the first finish empties the list
      // (left out when HANGUP-TOMBSTONE is built: every hang-up then leaves one)
});

describe('finish consumption order', () => {
   it('consumes a matching held entry before a tombstone', ...);
      // a open -> button allow (tombstone); b equal -> terminalKey('\r') (held); c equal open
      // finished(...) -> b called with {}, lastList() length 1; finished(...) -> lastList() length 1 (tombstone used);
      // finished(...) -> lastList() is []
   it('consumes a tombstone before an open request', ...);
      // a open -> button allow; c equal open; finished(...) -> lastList() length 1; finished(...) -> []
   it('consumes an open request when it is the only match', ...);
      // c open; finished(...) -> c called with {}, lastList() is []
   it('keeps the second of two equal requests when the first was allowed by button and one finish arrives', ...);
      // a, b equal open; answer({ id: a.id, allow: true }); finished(...) -> lastList() length 1; finished(...) -> []
});

describe('tombstones and clear', () => {
   it('keeps at most 16 tombstones, dropping the oldest', ...);
      // for i in 0..16: receive(bash(`node ${i}.js`)), button allow (17 tombstones)
      // receive(bash('node 0.js')); finished(bash('node 0.js')) -> lastList() is [] (its tombstone was dropped)
      // receive(bash('node 1.js')); finished(bash('node 1.js')) -> lastList() length 1 (its tombstone is kept)
   it('adds no tombstone when an open request hangs up', ...);
      // a open, dropA(); b equal open; finished(...) -> []
   it('adds no tombstone for a button Deny', ...);
      // a open, answer({ id, allow: false }); b equal open; finished(...) -> []
      // DENY-TOMBSTONE built: instead 'adds a tombstone for a button Deny': the finish leaves b open
   it('clear answers the open and held entries with no decision and empties every list', ...);
      // a held (terminalKey), b open, c allowed by button (tombstone); clear()
      expect(a).toHaveBeenCalledWith({});
      expect(b).toHaveBeenCalledWith({});
      expect(lastList()).toEqual([]);
      // receive(c-equal) open; finished(c-equal) -> lastList() is [] (the tombstone is gone)
});

describe('review focus', () => {
   it('a drop after the store answered a held entry adds no tombstone, even after 600 s', ...);
      // setSystemTime(0); a held; setSystemTime(600_000); finished(a) -> a called with {}; dropA();
      // b equal open; finished(...) -> lastList() is []
   it('a late button answer to a held request sends nothing and adds no tombstone', ...);
      // a open; terminalKey('\r'); answer({ id: a.id, allow: true })
      expect(a).not.toHaveBeenCalled();
      // finished(...) consumes the held entry (a called with {}); b equal open; finished(...) -> lastList() is []
   it('a drop after clear does nothing', ...);
      // a open, a2 held; clear(); io.emit.mockClear(); dropA(); dropA2()
      expect(io.emit).not.toHaveBeenCalled();
   it('a question answered by button leaves a tombstone its finish consumes', ...);
      // q = ASK open; answer({ id, picks: [[0], [1]] }); q2 = ASK open (equal questions)
      // finished({ ...ASK, tool_input: { questions: [WALLS, LIGHTS], answers: { MOCK: 'x' } } }) -> lastList() length 1
   // 'keeps at most 16 tombstones' above is the fifth.
});
```

Branch blocks, each only when its branch is built:

```js
describe('plan entries', () => { // PLAN-ENTRY
   it('holds an ExitPlanMode request without offering it, keys move nothing while it is held, and its finish releases it', ...);
      // PLAN = { hook_event_name: 'PermissionRequest', session_id: 's1', tool_name: 'ExitPlanMode',
      //    tool_input: { plan: 'MOCK_PLAN' } }; receive(PLAN, p) -> p not called, io.emit not called
      // receive(BASH, b); terminalKey('\r') -> lastList() length 1
      // finished(PLAN) -> p called with {}; terminalKey('\r') -> lastList() is []
   it('a hang-up of the plan entry releases the keys', ...);
   it('clear answers the plan entry with no decision', ...);
});
// Without PLAN-ENTRY: 'answers an ExitPlanMode request with no decision at once and offers nothing'.

describe('call ids', () => { // ID-MATCH
   it('two finishes with equal input and different tool_use_id each remove only their own request', ...);
      // a = { ...BASH, tool_use_id: 'toolu_MOCK_A' }, b = { ...BASH, tool_use_id: 'toolu_MOCK_B' }
      // finished(b) -> b called with {}, a not called, lastList() length 1; finished(a) -> []
   it('matches by content when the finish has no tool_use_id', ...);
      // a, b as above; finished(BASH) -> a (the oldest) called with {}
});

describe('sweep', () => { // SWEEP
   it.each([/* SWEEP_EVENTS from verdicts, literally */])('%s removes only its session\'s open requests, held entries and tombstones', ...);
      // s1: a held, b open, c allowed (tombstone); s2: d open
      // receive({ hook_event_name: event, session_id: 's1' }, hook)
      expect(hook).toHaveBeenCalledWith({});
      expect(a).toHaveBeenCalledWith({});
      expect(b).toHaveBeenCalledWith({});
      expect(lastList()).toHaveLength(1); // d
      // receive(c-equal) open; finished(c-equal) -> d only left (the tombstone is gone)
   it.each([/* the same list */])('%s answers a body with no or a non-string session_id and removes nothing', ...);
      // bodies { hook_event_name: event } and { hook_event_name: event, session_id: 5 } -> hook called with {},
      // lastList() unchanged
});
```

- [ ] **Step 2: Run the new tests**

Run: `npx vitest run tests/unit/claudeRequests.test.js` - Expected: PASS.

- [ ] **Step 3: Show the new tests fail without the change**

In Git Bash:

```bash
BASE=$(git log --format=%H -1 --grep="^feat: decide terminal answers in the sidecar")~1
git restore --source="$BASE" --worktree -- server/claudeRequests.ts server/mcpWiring.ts server/terminal.ts server/server.ts server/mcp.ts
npx vitest run tests/unit/claudeRequests.test.js
git restore --source=HEAD --worktree -- server/claudeRequests.ts server/mcpWiring.ts server/terminal.ts server/server.ts server/mcp.ts
git status --short server
```

Expected: every new test fails except the "without" forms that pin behaviour `BASE` already had (for example "adds no
tombstone when an open request hangs up"); the report names each test that passes at `BASE` and why. `git status` prints
nothing for `server`.

- [ ] **Step 4: Lint and commit**

Run: `npx eslint shared src tests` - Expected: exit 0.

```bash
git add tests/unit/claudeRequests.test.js
git commit -m "test: cover terminal keys, held entries, tombstones and the finish order of the request store" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 6: Settings file, terminal input, client and hook route tests

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-sidecar` (and its
`references/answer-buttons.md`), `wiretap:wiretap-client`, `wiretap:wiretap-build-test`.

The owner asked for the remaining Wiretap items to be closed, among them the answer panel limits. The change is built,
run live and its store is unit-tested. This task writes the rest of the design's tests
(`docs/specs/2026-12-20-wiretap-answer-panel-design.md`, section "Tests": `mcpWiring`, `sidecarPty`,
`TerminalConnection`, integration). `SWEEP_EVENTS` is exported by `server/mcpWiring.ts`; tests that depend on it say so.

**Files:**
- Modify: `tests/unit/mcpWiring.test.js`, `tests/unit/sidecarPty.test.js`, `tests/unit/TerminalConnection.test.js`,
  `tests/integration/claudeRequests.test.js`

**Interfaces:**
- Consumes: `buildClaudeSettings`, `SWEEP_EVENTS` from `server/mcpWiring.ts`; `createTerminalManager` and
  `TerminalManagerOptions.onInput` from `server/terminal.ts`; the existing helpers of each file
  (`connectedWithRequests`, `REQUEST_A`, `REQUEST_B`; `start`, `connect`, `poll`, `raw`, `BASH`).

- [ ] **Step 1: `tests/unit/mcpWiring.test.js`**

Rewrite the existing `buildClaudeSettings` test to:

```js
it('lists the permission, finish and sweep hooks with the hook route and their timeouts', () => {
   const url = 'http://127.0.0.1:31417/claude-hook';
   const hook = (timeout) => [{ hooks: [{ type: 'http', url, timeout }] }];
   const settings = JSON.parse(buildClaudeSettings(31417));
   expect(Object.keys(settings.hooks)).toEqual(['PermissionRequest', 'PostToolUse', 'PostToolUseFailure', ...SWEEP_EVENTS]);
   expect(settings.hooks.PermissionRequest).toEqual(hook(600));
   expect(settings.hooks.PostToolUse).toEqual(hook(5));
   expect(settings.hooks.PostToolUseFailure).toEqual(hook(5));
   for (const event of SWEEP_EVENTS) {
      expect(settings.hooks[event]).toEqual(hook(5));
   }
});
it('names exactly the measured sweep events', () => {
   expect(SWEEP_EVENTS).toEqual(/* the list Task 2 built from verdicts.json, written out literally, e.g. [] */);
   expect(Object.isFrozen(SWEEP_EVENTS)).toBe(true);
});
```

- [ ] **Step 2: `tests/unit/sidecarPty.test.js`**

A `describe('terminal manager onInput')` built like the file's "terminal manager onEnd" test (fake `child`, fake `io`,
handlers):

```js
it('calls onInput once per valid input with its data, after writing it to the PTY', ...);
   // launch { command: 'x', cols: 80, rows: 24 }; handlers[TERMINAL_INPUT]({ data: '\r' }); ({ data: 'ab' })
   expect(onInput.mock.calls).toEqual([['\r'], ['ab']]);
   expect(child.write.mock.calls).toEqual([['\r'], ['ab']]);
it('does not call onInput for an invalid payload or when no PTY runs', ...);
   // no launch: handlers[TERMINAL_INPUT]({ data: '\r' }); after launch: (null), ({ data: 5 }), ('\r')
   expect(onInput).not.toHaveBeenCalled();
   // after the PTY exits (child.onExit callback): ({ data: '\r' }) -> still not called
```

- [ ] **Step 3: `tests/unit/TerminalConnection.test.js`**

```js
it('keeps an answered id hidden until the list drops it, then forgets it', () => {
   const { conn, fire } = connectedWithRequests();
   conn.answer({ id: 'a', allow: true });
   fire(TERMINAL_REQUESTS, { requests: [REQUEST_A, REQUEST_B] });
   expect(conn.requests).toEqual([REQUEST_B]);
   fire(TERMINAL_REQUESTS, { requests: [REQUEST_B] });
   fire(TERMINAL_REQUESTS, { requests: [REQUEST_A, REQUEST_B] });
   expect(conn.requests).toEqual([REQUEST_A, REQUEST_B]);
});
```

- [ ] **Step 4: `tests/integration/claudeRequests.test.js`**

The long-running PTY is `node tests/e2e/marker.js` (a committed script that ticks until killed; the sidecar's folder is
the repository root). Close it with `terminal:close` at the end of the test.

```js
it('a terminal Enter takes the permission request off every list and keeps its hook connection open', async () => {
   // start(); a = connect(); b = connect(); a launches 'node tests/e2e/marker.js'
   // let settled = false; const posted = raw(mcpPort, { path: '/claude-hook', body: BASH }).then((r) => { settled = true; return r; });
   // poll both lists length 1; a.socket.emit(TERMINAL_INPUT, { data: '\r' })
   // poll a.lists.at(-1).length === 0 and b.lists.at(-1).length === 0
   // c = connect(); poll c.lists.length === 1
   expect(c.lists[0]).toEqual([]);
   expect(settled).toBe(false);
   // finish: raw(mcpPort, { path: '/claude-hook', body: { ...BASH, hook_event_name: 'PostToolUse' } })
   // then: expect((await posted).status).toBe(200); expect(JSON.parse((await posted).text)).toEqual({})
});
it('answers an oversize finish with no decision', async () => {
   // body { ...BASH, hook_event_name: 'PostToolUse', tool_input: { command: 'x'.repeat(1_048_576) } }
   expect(response.status).toBe(200);
   expect(JSON.parse(response.text)).toEqual({});
});
it('answers an oversize permission request with no decision and stores nothing', async () => {
   // connect(); poll the connect-time list; body { ...BASH, tool_input: { command: 'x'.repeat(1_048_576) } }
   expect(response.status).toBe(200);
   expect(JSON.parse(response.text)).toEqual({});
   // round trip: await connect(); expect(lists).toHaveLength(1)
});
// Only when SWEEP_EVENTS is not empty, for its first event:
it('a sweep post empties its session', async () => {
   // posted = raw(BASH); poll length 1; raw({ hook_event_name: SWEEP_EVENTS[0], session_id: 's1' })
   // -> status 200, text {}; (await posted) text is {}; poll the empty list
});
```

- [ ] **Step 5: Run the new tests**

Run:
```bash
npx vitest run tests/unit/mcpWiring.test.js tests/unit/sidecarPty.test.js tests/unit/TerminalConnection.test.js tests/integration/claudeRequests.test.js tests/unit/terminalPayloads.test.js
```
Expected: PASS.

- [ ] **Step 6: Show the new tests fail without the change**

```bash
BASE=$(git log --format=%H -1 --grep="^feat: decide terminal answers in the sidecar")~1
git restore --source="$BASE" --worktree -- server/claudeRequests.ts server/mcpWiring.ts server/terminal.ts server/server.ts server/mcp.ts src/bridge/TerminalConnection.svelte.js
npx vitest run tests/unit/mcpWiring.test.js tests/unit/sidecarPty.test.js tests/unit/TerminalConnection.test.js tests/integration/claudeRequests.test.js
git restore --source=HEAD --worktree -- server/claudeRequests.ts server/mcpWiring.ts server/terminal.ts server/server.ts server/mcp.ts src/bridge/TerminalConnection.svelte.js
git status --short server src
```
Expected: every new test of those four files fails (older tests may pass; at `BASE` the `SWEEP_EVENTS` import is
undefined, so the two `mcpWiring` tests fail on it); `git status` prints nothing. Report the failing test names.

- [ ] **Step 7: Lint and commit**

Run: `npx eslint shared src tests` - Expected: exit 0.

```bash
git add tests/unit/mcpWiring.test.js tests/unit/sidecarPty.test.js tests/unit/TerminalConnection.test.js tests/integration/claudeRequests.test.js
git commit -m "test: cover the sweep hooks, terminal input, client hiding and oversize hook bodies" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 7: E2E with the real claude

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-client`,
`wiretap:wiretap-build-test`, `wiretap:wiretap-sidecar` (and its `references/answer-buttons.md`).

The owner asked for the remaining Wiretap items to be closed, among them the answer panel limits. This task adds the
design's two e2e tests to `tests/e2e/answerButtons.spec.js` (design section "Tests", E2E): limit 1 (a terminal digit
keeps the panel on the typing page) and limit 3 (a terminal Enter clears the panel in a second page, which stays clear
after Esc, and a newly connected page shows no request). They run the real `claude` with Haiku and are skipped without
it, as the file's existing tests are.

**Files:**
- Modify: `tests/e2e/answerButtons.spec.js`

**Interfaces:**
- Consumes: the file's `LAUNCH_COMMAND`, `CLAUDE_TURN_MS`, `PAGE_MS` (1000), `TEST_LIMIT_MS`, `launchClaude(page)`;
  `openTab` and `login` from `tests/e2e/fixtures.js`; `twoQuestionFinishKeys` from
  `debug/dumps/answer-panel-hooks/verdicts.json` (written into the spec as a literal constant; the spec does not read
  `debug/`).

- [ ] **Step 1: Check the shared resources**

Run: `Get-NetTCPConnection -LocalPort 30000,31416,31417,31418,31419 -State Listen -ErrorAction SilentlyContinue`
Expected: no output and no other e2e run (this project's or titan's). Otherwise stop and report the listener. If
`twoQuestionFinishKeys` in `verdicts.json` is `null`, stop and report it: the limit 1 test cannot be written without the
measured keys.

- [ ] **Step 2: Read whether a second page of the same GM connects**

The test world has one GM (`E2E GM 1`). Before writing the tests, take a reading with no verdict: add the limit 3 test
first with only its setup (page B: new context, `openTab(pageB, LAUNCH_COMMAND)`; page A: `launchClaude(pageA)`) and the
check that both pages show the Claude row (`.wiretap__claude-toolbar` visible within `PAGE_MS`), run it with `npx
playwright test tests/e2e/answerButtons.spec.js -g "limit 3"`, and record the result. If Foundry refuses or ends the
second session of the same user, stop and report it (the controller decides; do not switch to another user or a
non-browser client on your own).

- [ ] **Step 3: Write the two tests**

```js
/** @type {string[]} The keys that answer and submit the two-question prompt in the terminal, as measured. */
const TWO_QUESTION_FINISH_KEYS = [/* verdicts.json twoQuestionFinishKeys, literally */];

test('limit 1: a digit typed in the terminal keeps a two-question panel until the prompt is finished', ...);
   // launchClaude(page); type TWO_QUESTION_PROMPT (the two-question prompt of the live run: "Which wall style?" with
   //    Stone, Wood and Cave, and "Which light?" with Torch and Lamp, then "reply only PICKED and my answers") + Enter
   // await expect(panel).toContainText('Which wall style?', { timeout: CLAUDE_TURN_MS })
   // focus .xterm-helper-textarea; page.keyboard.type(TWO_QUESTION_FINISH_KEYS[0])
   // await page.waitForTimeout(PAGE_MS)   // observation window: the old client hid the panel at once on the key
   await expect(panel).toBeVisible({ timeout: PAGE_MS });
   // the remaining keys, one at a time ('\r' as page.keyboard.press('Enter'))
   await expect(panel).toHaveCount(0, { timeout: CLAUDE_TURN_MS });   // waits on claude posting the finish
   await expect(tab.locator('.xterm-rows')).toContainText('PICKED', { timeout: CLAUDE_TURN_MS });

test('limit 3: a terminal Enter on a long call clears the panel in a second page, also after Esc and for a new page', ...);
   // pageB = await (await browser.newContext()).newPage(); await openTab(pageB, LAUNCH_COMMAND)
   //    (page B opens first: openTab closes a running terminal)
   // launchClaude(page); type 'Run exactly this command with your Bash tool and do nothing else: sleep 30' + Enter
   // await expect(panelB).toContainText('sleep 30', { timeout: CLAUDE_TURN_MS })
   // page.keyboard.press('Enter') in page A's terminal
   await expect(panelB).toHaveCount(0, { timeout: PAGE_MS });
   await expect(panelA).toHaveCount(0, { timeout: PAGE_MS });
   // page.keyboard.press('Escape'); await pageB.waitForTimeout(PAGE_MS)
   await expect(panelB).toHaveCount(0, { timeout: PAGE_MS });
   // pageC = new context; await login(pageC); click '#sidebar nav.tabs [data-tab="wiretap"]'
   //    (not openTab: it would close the running claude and empty the list for the wrong reason)
   await expect(pageC.locator('#sidebar section.wiretap .wiretap__claude-toolbar')).toBeVisible({ timeout: PAGE_MS });
   await expect(pageC.locator('#sidebar section.wiretap .wiretap__panel')).toHaveCount(0, { timeout: PAGE_MS });
   // close the contexts of pages B and C in a finally
```

The `.wiretap__claude-toolbar` check on page C waits on a page that has just loaded its tab; if it needs more than 1000
ms that is a defect to report, not a timeout to raise.

- [ ] **Step 4: Run the spec**

Run: `npx playwright test tests/e2e/answerButtons.spec.js` (it builds `dist/` with the e2e build first). Expected: 4
passed. Then restore the release build: recycle `dist/registerProbe.js`, `dist/registerProbe.js.map`,
`dist/TerminalConnection.svelte.js` and `dist/TerminalConnection.svelte.js.map` with `trash` (forward-slash paths), run
`npm run build` and `npm run check:release` - Expected: exit 0. Check the Step 1 ports are free again.

- [ ] **Step 5: Show the limit 1 test fails without the change**

Restore only `src/bridge/TerminalConnection.svelte.js` from `BASE` (as in Task 6, Step 6), run `npx playwright test
tests/e2e/answerButtons.spec.js -g "limit 1"`, then restore it from `HEAD` and repeat Step 4's `dist/` restore.
Expected: the test fails at `toBeVisible` after the first key. (The limit 3 test needs the sidecar change and the old
sidecar fails it by design: say so, do not run it.)

- [ ] **Step 6: Lint and commit**

Run: `npx eslint shared src tests` - Expected: exit 0.

```bash
git add tests/e2e/answerButtons.spec.js
git commit -m "test: answer panel limits with the real claude in two and three pages" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 8: Docs, skills and the graph

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-sidecar`,
`wiretap:wiretap-client`, `wiretap:wiretap-build-test`.

The owner asked for the remaining Wiretap items to be closed and the module release ready. The answer panel change is
built and tested. This task brings the documents and the `wiretap-*` skills to the current state (project rule: a plan
is not complete until they are). Inputs: the design `docs/specs/2026-12-20-wiretap-answer-panel-design.md` (sections
"Residual limits", "What the readings decide", "Documentation"), `debug/dumps/answer-panel-hooks/verdicts.json`, and the
code of Tasks 2 and 3.

**Files:**
- Modify: `docs/PLAN.md` (D44), `README.md` ("Terminal buttons"), `docs/TODO.md`, `docs/PROGRESS.md`,
  `docs/OPEN_BUGS.md` / `docs/CLOSED_BUGS.md` only if a bug was found during this plan
- Modify (outside the repository):
  `C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/wiretap-sidecar/references/answer-buttons.md`,
  `.../wiretap-sidecar/SKILL.md` (the `onInput` option beside `onEnd` in "Terminal relay"; the `buildClaudeSettings` and
  `SWEEP_EVENTS` line in the `mcpWiring.ts` entry), `.../wiretap-client/SKILL.md` (the terminal buttons entry: no hiding
  rule on keys; `#hiddenIds` holds this browser's button answers, pruned by each list)

- [ ] **Step 1: `docs/PLAN.md` D44**

Edit in place, forward-looking only (no as-built notes, counts or dates): the hook list names `SWEEP_EVENTS` if any, and
one clause states that the sidecar, not the browser, decides that the terminal answered and holds the hook connection
until Claude resolves it.

- [ ] **Step 2: `README.md` "Terminal buttons"**

Replace "a request hidden by a key pressed in the terminal" in the panel bullet with wording for a request answered in
the terminal that Claude has not resolved yet; the hook list if a sweep event was added; and the Known limits list
rewritten to the design's "Residual limits" (the limit 2 lines only in the form the ID-MATCH branch leaves; the sweep
line in the form SWEEP leaves) plus each README-only consequence the readings pick (`emptyAnswerBreaksDialog === true`,
`resetShown === true`, `equalCallsAtOnce === false`, `dialogOrderMatchesPosts === false`, and any `null` reading the
design's table names). Keep the existing `--settings` and `claude -p` limits. Drop the four old limit lines this work
closed.

- [ ] **Step 3: `docs/TODO.md` and `docs/PROGRESS.md`**

Delete the "Answer panel limits" entry (and the "Terminal buttons (known limits to improve)" heading if it is then
empty). In `docs/PROGRESS.md` add the work: what changed, the tests, the `claude` version and one verdict line per U
item from `verdicts.json`, the branches built, and the dump paths kept for the owner.

- [ ] **Step 4: Skills**

`answer-buttons.md`: the store (three lists, plan entries if built, matching, finish order, tombstones and `HIDDEN_MAX`,
the 600 s hang-up rule, `terminalKey` and its gate, the sweep if built), the settings file, the route's 200 answer to an
oversize body, Known limits (the README's list), Tests (the new tests by file). Then measure every edited `SKILL.md`:

Run (PowerShell): `Get-ChildItem
C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/wiretap-sidecar/SKILL.md,
C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/wiretap-client/SKILL.md | Select-Object Name,
Length` Expected: each `Length` below 20,000. If one is over, move detail into its `references/` and measure again.

- [ ] **Step 5: Graph, checks and commit**

Run: `graphify update .` - Expected: exit 0. Run: `npx eslint shared src tests` - Expected: exit 0.

```bash
git add docs/PLAN.md README.md docs/TODO.md docs/PROGRESS.md
git commit -m "docs: the sidecar decides terminal answers of the answer panel" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

Add `docs/OPEN_BUGS.md` / `docs/CLOSED_BUGS.md` to the commit only if changed. Leave `debug/dumps/answer-panel-hooks/`,
`debug/answer-panel-live.mjs` and the live dump in place: the controller shows them to the owner at return and then
recycles them with `trash`.

- [ ] **Step 6: Report**

The skills edited with their measured sizes, the graph result, and any skill claim found wrong and fixed.

---

## Model/Effort directives

Execution method: one at a time (superpowers:subagent-driven-development with dispatching-sdd-agents); loop owner mainline.

Implementers as named per task (`wiretap:wiretap-coder`; `wiretap:foundry-module-dev` for Task 3), reviewers
`wiretap:wiretap-spec-reviewer` then `wiretap:wiretap-code-reviewer` per task, final review `sdd-final-reviewer`. Tasks
1 and 4 produce scratch readings only: their review is the controller's check of the files against the design, not the
review pair.

## Buddy-check directives

Task 2 is a buddy-check task (owner pre-authorized buddy checks for such tasks): it changes when and what the sidecar
answers to Claude's `PermissionRequest` hook (Claude's tool permission path) and the body handling of the loopback hook
route. Reviewers `wiretap:wiretap-spec-reviewer` and `wiretap:wiretap-code-reviewer`, in place of Task 2's ordinary
review pair. Focus: no path sends Claude a decision except a button answer; every doubtful case leaves a stale panel
rather than hiding a prompt Claude still shows; a drop after the store answered an entry changes nothing; the branches
built are exactly those `verdicts.json` picks.
