# Wiretap e2e registry follow-ups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan
> task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An e2e run never removes or changes what it did not make in the shared `test-titan` world, and every leak
fails the spec that made it.

**Architecture:** The global setup returns its teardown, so a failed setup cleans up nothing. The run file
`test/state/run.json` gains the ids of the run's users; the chat, setting and hotbar nets act only on what those users
made, and report anything else once. A heartbeat file bounds crash recovery and stops a second run. A Playwright auto
fixture settles after every test.

**Tech Stack:** Playwright 1.60 (one worker, headless) against the live Foundry VTT v14 world `test-titan`, vitest 4,
Node `fs` for the state files.

**Spec:** `docs/specs/2026-12-23-wiretap-e2e-registry-followups-design.md`. The owner's words:
`.superpowers/sdd/2026-12-23-e2e-followups/users-words.md` (he approved parts a to e and declined a separate e2e
world). Reviewers receive both, named apart from the task text.

**Execution method:** superpowers:subagent-driven-development, one task at a time. Implementer `wiretap:wiretap-coder`;
after each task `wiretap:wiretap-spec-reviewer`, then `wiretap:wiretap-code-reviewer`; at most three fix rounds.
Agents start without any `CLAUDE.md` and do not read this file, so the controller copies Global Constraints and the
Live run procedure into every brief and review packet.

## Global Constraints

- Repository `C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap`, branch `e2e-followups`; do not switch
  branches. Use absolute paths. Paths below are from the repository root.
- Load the skills `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test` and `wiretap:wiretap-scripts` before
  reading the files: nothing loads them by path. Tasks 3 and 4 also load `foundry-vtt:foundry-vtt`.
- No change under `src/`, `server/` or `shared/`. No separate e2e world. No new dependency. No unrequested feature.
- No permanent deletion in code or commands (`rm`, `Remove-Item`, `unlink`, `rmdir`): a file goes through `trash` with
  a forward-slash path, then check that the path is gone. `tests/unit/noPermanentDelete.test.js` scans `tests/`. State
  files under `test/state/` are overwritten, never deleted. Foundry documents go through Foundry calls.
- No backwards compatibility: no shims, aliases, re-exports of moved names, or fallbacks.
- 120-column wrap. Multi-line `{}` for every conditional. Objects with more than one property and arrays with more than
  one entry are multi-line.
- Every variable has a JSDoc `@type` with a one-line comment, and every function a JSDoc block with purpose, typed
  parameters and typed return. Locals in test bodies are exempt; test helpers and page functions are not.
- Comments say what the code does or why, in the present tense. No history, task, plan or spec references. Fix a comment
  the change makes false.
- Functions passed to `page.evaluate` reach the browser as source: they may use only their argument, the Foundry
  globals and functions nested inside them.
- Unit tests never touch the real files under `test/state/`: every call that takes `file`, `runFile` or
  `heartbeatFile` gets a scratch path under `test/tmp/e2e-registry-unit`. A default path reads the live run's file.
- No test asserts on a wall-clock duration. A wait inside a loaded page is at most 1000 ms; boot, login, reload, build
  and scene canvas draws are exempt. Headless only; never the Playwright MCP `browser_*` tools.
- Test data is synthetic: `E2E_PREFIX` (`'Wiretap E2E '`) in the world, `MOCK` names in unit tests.
- In a subagent, Bash commands with `grep`, `sed` or a heredoc are blocked: use the Grep tool, Read with an offset,
  PowerShell `Select-String`, and Write then run a file.
- Unit command: `npx vitest run tests/unit/e2eRegistry.test.js tests/unit/e2eGateRestore.test.js
  tests/unit/noPermanentDelete.test.js tests/unit/noWallClockBounds.test.js` plus the files the task adds. Lint:
  `npx eslint shared src tests` (never `eslint .`, which walks the huge `test/tmp`).
- Each new test fails without the change. Where a task builds first, prove it: `git stash push -m followups-proof --
  <changed helper files>`, run the new tests, see them fail, `git stash pop`.
- The full e2e suite and `tests/e2e/answerButtons.spec.js` run only in Task 6: that spec spends the owner's limited
  claude turns.
- Commit when the task's checks pass, files added by name, message `test: ...` or `docs: ...`, ending with
  `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>` and
  `Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum`. Do not push. Never add
  `claude_codemode_new.bat`, `claude_codemode_resume.bat` or a scratch spec.

## Live run procedure

Foundry on port 30000, ports 31416 to 31419, `dist/` and the `test-titan` world are shared with other work. Every step
marked **Live** does all of this.

1. Free: `Get-NetTCPConnection -LocalPort 30000,31416,31417,31418,31419 -State Listen` (PowerShell) returns nothing,
   and no `node.exe` in `Get-CimInstance Win32_Process` has `playwright` in its command line. Not free: report it and
   wait; never stop a process this task did not start.
2. Clean: `run.json`, `registry.json`, `gate-settings.json` and `plugin-fixture.json` in `test/state/` each read
   `"pending": false`. A pending file belongs to an earlier crash: report it before running.
3. Run `npx playwright test <files> --reporter=list` with a 1,800,000 ms limit, output saved under `debug/dumps/`.
4. Afterwards the ports are free and the four files read `"pending": false` again.
5. Restore `dist/`: `npm run build`; `trash` each of `dist/registerProbe.js`, `dist/registerProbe.js.map`,
   `dist/TerminalConnection.svelte.js` and `dist/TerminalConnection.svelte.js.map` that exists; `npm run check:release`
   exits 0.

## Review Focus

Five situations the design implies that are easy to miss; each has a test in the named task.

- The run file already on disk is not pending and lacks the new lists: it must stay valid, or no run can start (Task 3).
- A test player's messages, once its user is deleted, still count as the run's (Task 3).
- A heartbeat that is empty after a kill, or cannot be written for a moment, stops neither recovery nor the run (Task
  4).
- A new run right after a clean end is not refused, though the last beat is seconds old (Task 4).
- A test that closed its page, or never logged in, is still settled (Task 5).

## File Structure

- Create `tests/e2e/registryShared.js`: names and checks both registry modules use.
- Create `tests/e2e/runGm.js`: creates or checks the user `Wiretap GM`.
- Create `tests/e2e/heartbeat.js`: the heartbeat file, its age and the crash bound.
- Create `tests/e2e/settledTest.js`: the `test` every spec imports.
- Modify `registryCore.js`, `runRecord.js`, `registry.js`, `global-setup.js`, `global-teardown.js`, `fixtures.js`,
  `users.js`, `agentUser.js` and the 36 `*.spec.js` files, all in `tests/e2e/`; and `playwright.config.mjs`.
- Tests: `tests/unit/e2eRegistry.test.js`; create `tests/unit/e2eSuiteRules.test.js` (source scans) and
  `tests/unit/e2eSettledTest.test.js`.

---

### Task 1: One worker, and no teardown after a failed setup

The owner asked for this data-safety bug (`docs/OPEN_BUGS.md`) to be fixed. Playwright runs a configured
`globalTeardown` even when the global setup threw. That teardown treats a crashed run's pending run file as live, so it
deletes chat and restores settings with no end time, whoever made them. A teardown the setup returns runs only after the
setup finished (`node_modules/playwright/lib/runner/index.js`, `createGlobalSetupTask`), and before the web server
stops.

**Files:** Modify `tests/e2e/global-setup.js`, `tests/e2e/global-teardown.js` (JSDoc only: the setup returns it),
`playwright.config.mjs`. Test `tests/unit/e2eRegistry.test.js`.

**Interfaces:**
- Produces: `export default async function globalSetup(config)`, `config` a Playwright `FullConfig`, returning
  `Promise<() => Promise<void>>`. `globalTeardown` stays the default export of `global-teardown.js`.

- [ ] **Step 1: Write the failing tests** in the `describe` "settings skip and run order". Import
  `playwright.config.mjs` as `config` and the mocked `restorePendingRegistry`; change the existing setup-order test to
  call `globalSetup({ workers: 1 })`.

```js
it('global setup refuses more than one worker before it touches anything', async () => {
   await expect(globalSetup({ workers: 2 })).rejects.toThrow(/one worker, not 2/);
   expect(mocked.calls).toEqual([]);
});
it('global setup returns the teardown, and the config names none', async () => {
   const teardown = await globalSetup({ workers: 1 });
   expect(config.globalTeardown).toBeUndefined();
   expect(mocked.calls).not.toContain('finalizeRegistry');
   await teardown();
   expect(mocked.calls.slice(-2)).toEqual(['finalizeRegistry', 'finishRun']);
});
it('a setup step that throws runs no teardown step', async () => {
   vi.mocked(restorePendingRegistry).mockRejectedValueOnce(new Error('MOCK setup'));
   await expect(globalSetup({ workers: 1 })).rejects.toThrow('MOCK setup');
   expect(mocked.calls).not.toContain('finalizeRegistry');
   expect(mocked.calls).not.toContain('beginRun');
});
```

- [ ] **Step 2:** Run the unit command. Expected: the first two new tests fail; the third pins what already holds.
- [ ] **Step 3: Implement.** The worker check is the first statement of `globalSetup`, before the build. Error text:
  `The e2e suite runs with one worker, not <n>: every spec shares one Foundry world and one set of ports. Run it without
  --workers.` The last statement returns the teardown. Remove `globalTeardown` from `playwright.config.mjs`.
- [ ] **Step 4:** Run the unit command and the lint. Expected: all pass, no new warning.
- [ ] **Step 5: Live.** Note the SHA-256 of `test/state/run.json` and `dist/index.js`, then run
  `npx playwright test tests/e2e/smoke.spec.js --workers=2`. Expected: exit 1 with the error text, no build output, both
  hashes unchanged. Then run `tests/e2e/smoke.spec.js` without the flag. Expected: 2 passed and `run.json` not pending,
  which only the returned teardown does. Never write a pending `run.json` by hand: an empty snapshot makes every world
  setting look added by the run.
- [ ] **Step 6: Commit** `test: return the e2e teardown from the setup and refuse a second worker`

---

### Task 2: Shared registry module and single safety checks

The owner approved these cleanups. `registryCore.js` and `runRecord.js` import each other, which works only while nobody
reads a name at load time; and `inspectOrDeleteRecorded` writes its world-document check and its pack check twice, so
the check before a delete can drift from the inspection. This task changes no behaviour except two error texts.

**Files:** Create `tests/e2e/registryShared.js`, `tests/unit/e2eSuiteRules.test.js`. Modify `registryCore.js`,
`runRecord.js`, `registry.js`, `agentUser.js` in `tests/e2e/`. Test `tests/unit/e2eRegistry.test.js`.

**Interfaces:**
- Produces, moved unchanged into `registryShared.js`: `E2E_PREFIX`, `E2E_SETTING_KEY_PREFIX`, `TEST_WORLD`,
  `ID_PATTERN`, `assertTestWorld(page, world)`, `listed(lines)` with `REPORT_MAX`, and the `EvaluatePage` typedef. It
  imports nothing from `tests/e2e/`. `registryCore.js` imports `runRecord.js`; never the reverse.
- `registry.js` still exports `E2E_PREFIX` and `E2E_SETTING_KEY_PREFIX` to the specs, now from `registryShared.js`.

- [ ] **Step 1: Write the failing test** in `tests/unit/e2eSuiteRules.test.js` (`// @vitest-environment node`). Helper
  `importCycles(folder)` returns `string[]`: it reads the static `import` and `export ... from` lines with a relative
  path of each `.js` and `.mjs` file directly in the folder, and names every cycle as `a.js -> b.js -> a.js`.

```js
it('no two e2e modules import each other, directly or through others', () => {
   expect(importCycles('tests/e2e')).toEqual([]);
});
```

- [ ] **Step 2:** Run it. Expected: it fails and names `registryCore.js` and `runRecord.js`. If it names a cycle
  outside these two, report it; do not fix it here.
- [ ] **Step 3: Move the shared names** and update every importer, the unit test included. Remove the two comments that
  excuse the cycle.
- [ ] **Step 4: One copy of each check**, nested in `inspectOrDeleteRecorded` beside `judgeLeaf`, used by both modes:
  `async judgeWorldDocument(entry)` returning `{ problem: string | null, document: any }`, and `judgePack(entry)`
  returning `{ problem: string | null, pack: any }` (`problem` null when safe or gone). The texts are today's inspection
  texts; delete mode throws `<problem>.` as it does for a leaf. Leave the sweep's own user rule in `sweepPrefixed`: it
  also refuses Assistants, which the recorded teardown may delete.
- [ ] **Step 5:** In the two "re-tests the identity ... right before deleting" tests, change only the expected text to
  `/is not named with the e2e prefix\./` and `/is not a world pack titled with the e2e prefix\./`.
- [ ] **Step 6:** Run the unit command plus `tests/unit/e2eSuiteRules.test.js`, and the lint. Expected: all pass.
- [ ] **Step 7: Live:** `tests/e2e/registry.spec.js`. Expected: every test passes.
- [ ] **Step 8: Commit** `test: share the registry names in one module and judge each document once`

---

### Task 3: Act only on what a run user made

The owner approved this rule: a run deletes a chat message, restores a setting or empties a hotbar slot only when a user
of the run made it. Anything else inside the run is left, fails one settle, and is then accepted so later specs do not
fail for it. Users are matched by id, because names can be reused and test users are deleted before the chat sweep runs.

**Files:** Modify `registryCore.js`, `runRecord.js`, `registry.js`, `registry.spec.js` in `tests/e2e/`. Test
`tests/unit/e2eRegistry.test.js`.

**Interfaces, `runRecord.js`:**
- `RunRecord` gains `runUserIds: string[]` (the run's GM first) and `acceptedMessageIds: string[]`. Limits
  `RUN_USERS_MAX = 1000` and `ACCEPTED_MESSAGES_MAX = 5000`. `runRecordProblem` checks both only while `pending`:
  `runUserIds is not a list of 1 to 1000 user ids`, `acceptedMessageIds is not a list of at most 5000 message ids`.
  `startRun` writes `[game.user.id]` and `[]`; the cleared record writes `[]` for both.
- `SettingDifference` gains `modifiedById: string | null` (`_stats.lastModifiedBy`) and `liveValue: string | null`.
- `runGmId({ file, world } = {})` returns `string | null`: the first run user, null when no run is pending.
- `async addRunUsers(page, recordedIds, { file, world } = {})` returns `Promise<void>`: adds the ids of every live user
  named with `E2E_PREFIX` and the given ids. Writes only when an id is new; does nothing when no run is pending.
- `splitDifferences(differences, runUserIds)` returns `{ own, foreign }`: `own` holds every `removed` difference and
  those whose `modifiedById` is a run user.
- `acceptForeign({ messageIds, settings }, { file, world } = {})` returns `void`: adds the message ids, and writes each
  foreign difference's `liveValue` into the snapshot (a new entry when it was `added`).
- `endRun` returns `Promise<{ restored: string[], foreign: string[] }>` and restores only `own`.

**Interfaces, `registryCore.js`:**
- `settleRegistry` returns `{ swept, hotbar, census, settings, foreign }`, each `string[]`; `assertSettled` takes it.
- `async listChangedDocuments(page, { world, runFile } = {})` returns `Promise<{ byRun: string[], byOthers: string[]
  }>`.

**Rules:**

| Item | Live run | Crash recovery |
|---|---|---|
| Message in the window, author (`_source.author`) a run user | deleted, line in `swept` | the same |
| Message in the window, any other author | left; `ChatMessage <id> at <ISO time> by <author name or id>` in `foreign` once, then accepted | left, one `e2eLog` warning |
| Setting changed or added by a run user | restored, line in `settings` | restored when inside the time bound |
| Setting changed or added by anyone else | left; `differenceLine(difference, 'left as it is')` in `foreign` once, then accepted | left and logged |
| Removed setting | restored and reported | left and logged |
| Broken hotbar slot | emptied for run users only, line in `hotbar` | the same |

The census lists only run users' messages and slots; otherwise a person's message would stop the next setup. With no
pending run there are no run users, so nothing is deleted by time and no slot is emptied.

- [ ] **Step 1: Build the run file and the rules above.** `teardownRecorded` calls `addRunUsers` with the recorded
  `User` entry ids before anything else, even when no list is pending: specs call it directly from `beforeEach`, and a
  user it deletes unlisted would make that user's messages foreign. It therefore now reads `runFile`.
- [ ] **Step 2: Build the reports.** New `assertSettled` problems: `the settle emptied <n> hotbar slots whose macro is
  gone: ...` and `<n> items no run user made or changed were left as they are: ...`. The setup log lines of
  `restorePendingRegistry` name documents and messages apart from hotbar slots. `finishRun` throws when `restored` or
  `foreign` is not empty, naming each.
- [ ] **Step 3: Build `listChangedDocuments`.** It scans the `ALLOWED_DOCUMENT_NAMES` collections except `ChatMessage`
  and `Setting` (they have their own nets) and `Compendium`; it skips e2e-prefixed documents and the run GM's own User,
  which hotbar changes touch. It lists `<Type> "<name>" (<uuid>)` when `_stats.modifiedTime >= runStartedAt`, split by
  whether `_stats.lastModifiedBy` is a run user. `finishRun` prints it before `endRun` clears the file, as one `e2eLog`
  line, and prints nothing when both lists are empty: `world documents changed since the run started, left as they are:
  <n> last changed by a run user (probable leaks): ...; <m> last changed by someone else: ...`. It never fails the run.
- [ ] **Step 4: Live, before the tests:** update `registry.spec.js` to the new result shape (the chat test: `swept:
  [line]`; the hotbar test: `hotbar: [line]`, `swept: []`; every other list `[]`) and add:

```js
test('leaves a chat message of a user outside the run, and reports it once', async ({ page }) => {
   const id = await page.evaluate(async (prefix) => {
      const other = game.users.find((user) => user.id !== game.user.id && !user.name.startsWith(prefix));
      return (await ChatMessage.create({ content: 'MOCK foreign line', author: other.id })).id;
   }, E2E_PREFIX);
   try {
      const first = await settleRegistry(page);
      expect(first.foreign).toHaveLength(1);
      expect(first.foreign[0]).toContain(id);
      expect(first.swept).toEqual([]);
      expect((await settleRegistry(page)).foreign).toEqual([]);
      expect(await page.evaluate((messageId) => game.messages.has(messageId), id)).toBe(true);
   } finally {
      await page.evaluate((messageId) => game.messages.get(messageId)?.delete(), id);
   }
});
```

  Run `tests/e2e/registry.spec.js`. Expected: all pass. Keep the output in `debug/dumps/` for the owner.
- [ ] **Step 5: Update the unit helpers.** `pendingRun()` gains `runUserIds: [U]` and `acceptedMessageIds: []`.
  `addMessage(id, timestamp, authorId = U)` sets `_source.author`. `ownFiles()` also returns `runFile: absentRunFile()`,
  and every `teardownRecorded` call passes a scratch `runFile`. The hotbar tests need a pending run, with the signed-in
  user in `users` and in `runUserIds`. Message ids that are accepted must be 16 characters.
- [ ] **Step 6: Write the unit tests.** `FOREIGN` is a 16-character user id outside `runUserIds`; `MINE` and `THEIRS`
  are 16-character message ids; `readRun()` parses `runFile`; `own = { file, runFile }`.

```js
it('a run file that is not pending needs no run users, and a pending one does', () => {
   const idle = { pending: false, world: TEST_WORLD, runStartedAt: null, lastActiveAt: null, settings: [] };
   expect(runRecordProblem(idle, TEST_WORLD)).toBeNull();
   expect(runRecordProblem({ ...pendingRun(), runUserIds: [] }, TEST_WORLD)).toMatch(/runUserIds is not a list/);
});
it('a teardown lists prefixed and recorded users as run users before it deletes them', async () => {
   // Arrange: a pending run, a live prefixed Player P recorded on the running list, a recorded User G already gone.
   await teardownRecorded(page, own);
   expect(readRun().runUserIds).toEqual([U, P, G]);
   // A message P wrote is then swept although P no longer exists.
   expect((await settleRegistry(page, own)).swept).toEqual([`ChatMessage ${MINE} (since run start)`]);
});
it('a settle deletes a run user message and reports a foreign one once', async () => {
   // Arrange: MINE by U and THEIRS by FOREIGN, a user who does not exist, both in the window.
   const first = await settleRegistry(page, own);
   expect(ChatMessage.deleteDocuments).toHaveBeenCalledExactlyOnceWith([MINE]);
   expect(first.foreign).toEqual([expect.stringContaining(`ChatMessage ${THEIRS}`)]);
   expect(first.census).toEqual([]);
   expect(() => assertSettled(first)).toThrow(/1 items no run user made or changed were left/);
   expect(readRun().acceptedMessageIds).toEqual([THEIRS]);
   expect((await settleRegistry(page, own)).foreign).toEqual([]);
});
it('a crashed-run settle only warns about a foreign message', async () => {
   const result = await settleRegistry(page, { ...own, crashedRun: true });
   expect(result.foreign).toEqual([]);
   expect(result.census).toEqual([]);
   expect(e2eLog).toHaveBeenCalledWith(expect.stringContaining(THEIRS));
});
it('a settle restores a run user setting, accepts a foreign one and restores a removed one', async () => {
   // Arrange: snapshot core.mine '1', core.theirs '1', core.gone '3'; live mine '2' by U, theirs '2' by FOREIGN,
   // core.new '4' added by FOREIGN, core.gone missing.
   const first = await settleRegistry(page, own);
   expect(mine.update).toHaveBeenCalledWith({ value: '1' });
   expect(theirs.update).not.toHaveBeenCalled();
   expect(Setting.create).toHaveBeenCalledTimes(1);
   expect(first.foreign).toHaveLength(2);
   expect(readRun().settings).toContainEqual(snapOf('core.theirs', '2'));
   expect(readRun().settings).toContainEqual(snapOf('core.new', '4'));
   expect((await settleRegistry(page, own)).foreign).toEqual([]);
});
it('endRun leaves and names a foreign change', async () => {
   expect(await endRun(page, { file: runFile })).toEqual({
      restored: [],
      foreign: [expect.stringContaining('core.theirs left as it is (changed)')],
   });
   expect(theirs.update).not.toHaveBeenCalled();
});
it('restoreCrashedRun leaves a setting someone else changed inside the window', async () => {
   const { restored, left } = await restoreCrashedRun(page, { file: runFile });
   expect(restored).toEqual([]);
   expect(left).toEqual([expect.stringContaining('core.theirs left as it is (changed)')]);
});
it('listChangedDocuments splits by who changed a document and skips prefixed, older and run GM ones', async () => {
   expect(await listChangedDocuments(page, { runFile })).toEqual({
      byRun: [`Actor "MOCK ours" (${ours.uuid})`],
      byOthers: [`Item "MOCK theirs" (${other.uuid})`],
   });
});
```

  Extend the existing hotbar tests: `result.hotbar` holds the lines, `result.swept` none, and a user outside
  `runUserIds` keeps the slot. Update the other tests the new fields touch.
- [ ] **Step 7:** Prove the new tests fail without the change (stash `registryCore.js`, `runRecord.js`, `registry.js`),
  then run the unit command, `tests/unit/e2eSuiteRules.test.js` and the lint. Expected: all pass.
- [ ] **Step 8: Commit** `test: clean up only what a user of the e2e run made`

---

### Task 4: The Wiretap GM and the heartbeat

Two setup steps the owner approved. Wiretap's specs get a Gamemaster of their own, so "made by a run user" cannot mean a
person or TITAN's suite, which use `E2E GM 1`. And while a run lives, its runner writes a heartbeat, so crash recovery
knows when the run died and a second run does not mistake a live run for a crashed one.

**Files:** Create `tests/e2e/runGm.js`, `tests/e2e/heartbeat.js`. Modify `users.js`, `fixtures.js`, `registry.js`,
`registryCore.js`, `runRecord.js`, `global-setup.js`, `registry.spec.js` in `tests/e2e/`. Test
`tests/unit/e2eRegistry.test.js`. Scratch, never committed: `tests/e2e/scratchHeartbeat.spec.js`,
`tests/e2e/scratchRecovery.spec.js`.

**Interfaces:**
- Consumes from Task 3: `RunRecord.runUserIds`, `settleRegistry(...).foreign`, `endRun`.
- `users.js`: `RUN_GM = 'Wiretap GM'`; `DEFAULT_GM` stays `'E2E GM 1'`, used only to create `RUN_GM`. `login` defaults
  to `process.env.FOUNDRY_USER || RUN_GM`.
- `runGm.js`: `async claimRunGm(page, { world } = {})` returns `Promise<void>`: checks the test world first, then
  creates the user with role `GAMEMASTER` and no password when no user has that name. Throws `e2e refuses the user
  'Wiretap GM': it exists without the Gamemaster role.`
- `heartbeat.js`: `HEARTBEAT_FILE` (`test/state/heartbeat.json`, already gitignored), `HEARTBEAT_INTERVAL_MS = 2000`,
  `HEARTBEAT_FRESH_MS = 30_000`; `startHeartbeat(runStartedAt, file = HEARTBEAT_FILE)` returns `() => void`, which stops
  it; `readHeartbeat(file)` returns `{ runStartedAt: number, beatAt: number } | null`; `lastSignOfLife(record, file)`
  returns `number`; `isRunAlive(record, file)` returns `boolean`. It imports nothing from `runRecord.js`, which would be
  a cycle.
- `registry.js`: `async ensureRunGm()`, `refuseLiveRun()` returning `void`, and `beginRun()` now returning
  `Promise<() => void>`, the heartbeat's stop.
- `SettleOptions` and the options of `restoreCrashedRun` gain `heartbeatFile`.

Why these numbers: 2 s is the most a crash can hide from recovery, and one small write costs nothing. 30 s is 15 missed
beats: on a saturated machine new processes were measured to starve for 10 to 13 s, and calling a live run dead destroys
its documents, while a wait of 30 s after a crash costs little.

- [ ] **Step 1: Build the Wiretap GM.** `ensureRunGm`: with `FOUNDRY_USER` set, log that authorship is not exact because
  others may use that user, and return. Otherwise open `/join` in a browser of its own, wait until the user list has a
  named option (the page draws it late), log in as `RUN_GM` when listed, else as `DEFAULT_GM`, and call `claimRunGm`.
- [ ] **Step 2: Build the heartbeat.** The first beat is written at once, then on an `unref()`ed interval. A beat that
  cannot be written is skipped: an error thrown in a timer would kill the runner. `readHeartbeat` returns null for a
  missing, empty or invalid file. `lastSignOfLife` is `max(lastActiveAt, beatAt)` when both `runStartedAt` values match,
  else `lastActiveAt`; it replaces `lastActiveAt` as the end of the chat window and the settings bound in crash
  recovery, and the log line for later messages says `after the crashed run's last sign of life`.
  `isRunAlive` needs a pending record, a matching `runStartedAt` and a beat younger than `HEARTBEAT_FRESH_MS`.
- [ ] **Step 3: Wire the setup.** Order: worker check, `refuseLiveRun`, build, build check, fixture install,
  `ensureRunGm`, then the restores and `beginRun` as today. `refuseLiveRun` comes before the build, which would
  overwrite the live run's `dist/`; its text: `another Wiretap e2e run is alive (last heartbeat <ISO time>). Wait for it
  to end; after a crash, wait 30 s.` The returned teardown stops the heartbeat in a `finally` after `globalTeardown`.
- [ ] **Step 4: Live, before the tests:** prove it with a real crash. Parts 2 to 4 meet a busy port and a pending
  `run.json` on purpose, so only for them checks 1 and 2 of the Live run procedure do not apply.
  1. `scratchHeartbeat.spec.js` (limit 300,000 ms): log in, expect `game.user.name` to be `'Wiretap GM'` and
     `game.user.role` 4, create one chat message as itself and one with another user's id as `author`, write both ids to
     `debug/dumps/heartbeat-proof.json`, wait 240,000 ms. Start it in the background with the ports free, so the run
     starts its own Foundry.
  2. While it waits: two reads of `heartbeat.json` 5 s apart show `beatAt` advancing and `runStartedAt` equal to
     `run.json`'s. Run `npx playwright test tests/e2e/smoke.spec.js`: exit 1 with the `refuseLiveRun` text, no build,
     and `run.json` byte-identical.
  3. Read `runPid` from `test/tmp/e2e-foundry-server.json`, check that its command line names `scratchHeartbeat`, and
     end only that process with `Stop-Process -Id <runPid> -Force`. The launcher then stops the Foundry it started. Two
     reads 5 s apart show the same `beatAt`.
  4. When the ports are free and 30 s have passed, run `scratchRecovery.spec.js`: it expects the first message gone and
     the second still there, then deletes the second. Expected: 1 passed; the setup log names one removed message and
     one message left.
  5. `trash` both scratch specs, check they are gone, and finish the Live run procedure.
- [ ] **Step 5: Write the unit tests** with `beatFile`, a scratch path. The mocked `registry.js` gains `ensureRunGm`,
  `refuseLiveRun` and a `beginRun` that returns `stopHeartbeat = vi.fn()`. Every `crashedRun` and `restoreCrashedRun`
  call passes `heartbeatFile`.

```js
it('claimRunGm creates the user once, as a Gamemaster, only in the test world', async () => {
   await claimRunGm(page);
   expect(User.create).toHaveBeenCalledExactlyOnceWith({ name: 'Wiretap GM', role: 4 });
   game.world.id = 'live-campaign';
   await expect(claimRunGm(page)).rejects.toThrow(/refuses/);
   expect(User.create).toHaveBeenCalledTimes(1);
});
it('claimRunGm keeps an existing Gamemaster and refuses a lower role', async () => {
   // Arrange: 'Wiretap GM' exists with role 4, then with role 3.
   await expect(claimRunGm(page)).resolves.toBeUndefined();
   existing.role = 3;
   await expect(claimRunGm(page)).rejects.toThrow(/exists without the Gamemaster role/);
   expect(User.create).not.toHaveBeenCalled();
});
it('the heartbeat beats at once and on the interval, survives a failed write and stops', () => {
   // Arrange: fake timers at 1000.
   const stop = startHeartbeat(10, beatFile);
   expect(readHeartbeat(beatFile)).toEqual({ runStartedAt: 10, beatAt: 1000 });
   vi.spyOn(fs, 'writeFileSync').mockImplementationOnce(() => {
      throw new Error('MOCK EBUSY');
   });
   vi.advanceTimersByTime(2 * HEARTBEAT_INTERVAL_MS);
   expect(readHeartbeat(beatFile).beatAt).toBe(5000);
   stop();
   vi.advanceTimersByTime(10 * HEARTBEAT_INTERVAL_MS);
   expect(readHeartbeat(beatFile).beatAt).toBe(5000);
});
it('lastSignOfLife uses only a readable heartbeat of the same run', () => {
   // The record starts at 10 and was last active at 20.
   writeBeat({ runStartedAt: 10, beatAt: 50 });
   expect(lastSignOfLife(pendingRun(), beatFile)).toBe(50);
   writeBeat({ runStartedAt: 11, beatAt: 50 });
   expect(lastSignOfLife(pendingRun(), beatFile)).toBe(20);
   writeBeat('');
   expect(lastSignOfLife(pendingRun(), beatFile)).toBe(20);
});
it('a run is alive only while it is pending and its beat is fresh', () => {
   // Arrange: the clock at 100_000, a beat of run 10 at 99_000.
   expect(isRunAlive(pendingRun(), beatFile)).toBe(true);
   expect(isRunAlive({ ...pendingRun(), pending: false }, beatFile)).toBe(false);
   writeBeat({ runStartedAt: 10, beatAt: 100_000 - HEARTBEAT_FRESH_MS });
   expect(isRunAlive(pendingRun(), beatFile)).toBe(false);
});
it('crash recovery reaches to the last heartbeat and no further', async () => {
   // Arrange: run user messages at 40 and 51, settings core.a changed at 40 and core.late at 51, a beat at 50.
   const result = await settleRegistry(page, { file, runFile, heartbeatFile: beatFile, crashedRun: true });
   expect(result.swept).toEqual([`ChatMessage ${EARLY} (since run start)`]);
   const { restored, left } = await restoreCrashedRun(page, { file: runFile, heartbeatFile: beatFile });
   expect(restored).toEqual([expect.stringContaining('core.a restored')]);
   expect(left).toEqual([expect.stringContaining('core.late left as it is')]);
});
it('the returned teardown stops the heartbeat even when it fails', async () => {
   const teardown = await globalSetup({ workers: 1 });
   vi.mocked(finalizeRegistry).mockRejectedValueOnce(new Error('MOCK registry'));
   await expect(teardown()).rejects.toThrow('MOCK registry');
   expect(stopHeartbeat).toHaveBeenCalledTimes(1);
});
```

  The setup-order test now expects `refuseLiveRun` first and `ensureRunGm` right after `installFixturePlugin`.
- [ ] **Step 6: Add the live test for a foreign setting** to `registry.spec.js`: `leaves a setting another GM changed,
  and reports it once`. With a run file of its own under `test/tmp/` (`startRun(page, { file: ownRun })`), log in as
  `DEFAULT_GM` in a second context, set `wiretap.terminalScrollback` to its value plus 1 there, wait at most 1000 ms for
  the first page to read it, then assert:

```js
const first = await settleRegistry(page, { runFile: ownRun });
expect(first.foreign).toEqual([expect.stringContaining('wiretap.terminalScrollback left as it is')]);
expect(first.settings).toEqual([]);
expect((await settleRegistry(page, { runFile: ownRun })).foreign).toEqual([]);
expect(await page.evaluate(() => game.settings.get('wiretap', 'terminalScrollback'))).toBe(old + 1);
```

  A `finally` restores the setting as the existing setting test does (delete a Setting it created, else write `old`),
  from the first page so its author is a run user, and closes the second context.
- [ ] **Step 7:** Prove the new unit tests fail without the change, run the unit command,
  `tests/unit/e2eSuiteRules.test.js` and the lint. **Live:** `tests/e2e/registry.spec.js tests/e2e/gates.spec.js
  tests/e2e/toolbar.spec.js`. Expected: all pass, and no window that only a new user sees covers the sidebar. If one
  does, report what writes it before working around it.
- [ ] **Step 8: Commit** `test: run the e2e suite as its own GM, with a heartbeat`

---

### Task 5: Settle after every test

The owner asked that a leak fail the spec that made it. Nine spec files never settle, so their leaks fail the end of the
run instead. A Playwright auto fixture now settles after each test, after the spec's own `afterEach`, so restored gate
settings are compared too. It reuses the test's page: Foundry disables a signed-in user on the join form, so a second
login as the same GM would hang.

**Files:** Create `tests/e2e/settledTest.js`, `tests/unit/e2eSettledTest.test.js`. Modify all 36
`tests/e2e/*.spec.js`, `tests/unit/e2eSuiteRules.test.js`. Read each spec's imports and hooks only (Grep for
`settleRegistry|assertSettled|afterEach|afterAll|@playwright/test`), not the whole files, which are over 500,000
characters.

**Interfaces:**
- Consumes: `runGmId()` from `runRecord.js`; `login` from `fixtures.js`; `settleRegistry`, `assertSettled` from
  `registry.js`.
- Produces, in `settledTest.js`: `test` (the Playwright `test` extended with the option `settleScope: 'test' | 'file'`,
  default `'test'`, and an auto fixture that depends on `page` and `browser`), `expect` re-exported from
  `@playwright/test`, and `async settleAfterTest({ page, browser })` returning `Promise<void>`.
- It is a module of its own because `registry.js` and `gates.js` import `fixtures.js`.

- [ ] **Step 1: Write the failing unit tests.** In `e2eSettledTest.test.js`, mock `fixtures.js`, `registry.js` and
  `runRecord.js` (`runGmId` returns `GM`); `pageOf({ closed, ready, userId })` is a stand-in page.

```js
it('settles on the page the test left when the run GM is in the world', async () => {
   await settleAfterTest({ page: readyPage, browser });
   expect(login).not.toHaveBeenCalled();
   expect(settleRegistry).toHaveBeenCalledExactlyOnceWith(readyPage);
   expect(assertSettled).toHaveBeenCalledTimes(1);
});
it('logs in on the same page when it never loaded the world or holds another user', async () => {
   for (const page of [pageOf({ ready: false }), pageOf({ ready: true, userId: OTHER })]) {
      await settleAfterTest({ page, browser });
      expect(login).toHaveBeenLastCalledWith(page);
      expect(settleRegistry).toHaveBeenLastCalledWith(page);
   }
   expect(browser.newContext).not.toHaveBeenCalled();
});
it('uses a new context when the test closed its page, and closes it even when the settle fails', async () => {
   vi.mocked(settleRegistry).mockRejectedValueOnce(new Error('MOCK settle'));
   await expect(settleAfterTest({ page: pageOf({ closed: true }), browser })).rejects.toThrow('MOCK settle');
   expect(login).toHaveBeenCalledWith(newPage);
   expect(context.close).toHaveBeenCalledTimes(1);
});
```

  In `e2eSuiteRules.test.js`, scan the text of every `tests/e2e/*.spec.js`. Each list holds the names of the files that
  break the rule:

```js
it('every spec takes its test from settledTest.js', () => {
   expect(specs.filter((spec) => !/from '\.\/settledTest\.js'/.test(spec.text)
      || /from '@playwright\/test'/.test(spec.text)).map((spec) => spec.name)).toEqual([]);
});
it('a spec settles by hand only per file, in its afterAll', () => {
   const perFile = specs.filter((spec) => /settleScope: 'file'/.test(spec.text));
   expect(perFile.filter((spec) => !/assertSettled\(/.test(afterAllText(spec))).map((spec) => spec.name)).toEqual([]);
   // registry.spec.js tests the settle itself.
   const byHand = specs.filter((spec) => !perFile.includes(spec) && spec.name !== 'registry.spec.js'
      && /settleRegistry\(/.test(spec.text));
   expect(byHand.map((spec) => spec.name)).toEqual([]);
});
```

- [ ] **Step 2:** Run both files. Expected: they fail (no `settledTest.js`; 36 specs named).
- [ ] **Step 3: Implement `settledTest.js`.** The fixture calls `settleAfterTest` after `use()` unless `settleScope` is
  `'file'`. It sets no timeout of its own, so it shares the test's after-hook time with `afterEach`.
- [ ] **Step 4: Change the specs.** All 36 import `test` and `expect` from `./settledTest.js`; remove imports that
  become unused.

| Specs | Change |
|---|---|
| `autoWiring`, `gates`, `inspectElement`, `keyFields.measure`, `launchWarnings`, `smoke`, `spawn`, `terminal`, `toolbar` | the import only |
| `addonSkills`, `backupTools`, `copyTools`, `diceTools`, `everyType`, `macroTools`, `packTools`, `pluginTools`, `readTools`, `resetFog`, `scripts`, `searchSchema`, `sheetTools`, `writeApproval`, `writeLog`, `writeTools` | `afterEach` drops its settle and `assertSettled`; it still closes clients, windows and other pages, then restores the gates (and the fixture module) in the `finally` it has |
| `agentScripts`, `fileTools`, `gmOnlyTab`, `viewScene` | `afterEach` drops the settle and keeps the rest |
| `registry` | the `afterEach` goes; the settles inside its tests stay |
| `answerButtons` | the limit 3 test drops its settle but still closes both watcher pages and waits for their logout, because the fixture deletes those users; `createWatchers` calls `teardownRecorded(page)` instead of settling |
| `agentRunner`, `agentRestart`, `agentTools` | `test.use({ settleScope: 'file' })` at file level; their hooks already restore before they settle |
| `buildScenes`, `searchMatching` | the same line; `afterAll` restores the gates before it settles, and still closes the context, stops the sidecar and then asserts when an earlier step throws |

  The five per-file specs share documents made in `beforeAll`, which a settle after each test would delete.
- [ ] **Step 5: Live, the nine that never settled,** as readings first: `autoWiring`, `gates`, `inspectElement`,
  `keyFields.measure`, `launchWarnings`, `smoke`, `spawn`, `terminal`, `toolbar`, plus `registry` (each
  `tests/e2e/<name>.spec.js`). Expected: all pass, `keyFields.measure` skipped. A settle failure here is a leak that was
  hidden: fix it in that spec when the spec made it; when product code made it, report it and stop, because product code
  is out of scope.
- [ ] **Step 6: Live, the changed cleanup orders:** `addonSkills`, `pluginTools`, `backupTools`, `sheetTools`,
  `gmOnlyTab`, `everyType`, `buildScenes`, `searchMatching`, `agentTools`. Expected: all pass. Do not run
  `answerButtons`.
- [ ] **Step 7:** Run the unit command with `tests/unit/e2eSuiteRules.test.js` and `tests/unit/e2eSettledTest.test.js`,
  and the lint. Expected: all pass.
- [ ] **Step 8: Commit** `test: settle the e2e registry after every test`

---

### Task 6: One full run, documents and skills

The owner asked for the remaining items to be closed and the module release ready. This task proves the whole suite once
and brings every document to the current state.

**Files:** Modify `docs/PLAN.md` (section 4.8), `docs/PROGRESS.md`, `README.md` ("Running e2e / starting Foundry"),
`docs/OPEN_BUGS.md`, `docs/CLOSED_BUGS.md`, and, for anomalies, `docs/POST_WORK_FINDINGS.md`. Outside the repository, in
`C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/`: `wiretap-build-test/SKILL.md` and its
`references/e2e-registry.md`, `references/test-layout.md`, `references/unit-tests.md`; `wiretap-scripts/SKILL.md` and
its `references/tests.md`; `wiretap-codebase-core/SKILL.md` and `wiretap-packs/SKILL.md` where they describe the settle.

- [ ] **Step 1: Local checks.** `npm test`, `npm run typecheck`, `npx eslint shared src tests`. Expected: no failure and
  no new warning.
- [ ] **Step 2: Live, the full suite, once:** `npm run test:e2e` on a machine with no other heavy work, in the
  background with a 7,200,000 ms limit, output saved to `debug/dumps/e2e-followups-full.txt`. Expected: no failure, the
  teardown clean. When a spec fails, find the cause, fix it and rerun only that spec file; rerun `answerButtons.spec.js`
  only when it failed itself. Do not repeat the full suite.
- [ ] **Step 3: Read the run's report lines.** List every line about foreign items and the changed-documents line. A
  document last changed by a run user is a probable leak: name the spec and log it in `docs/OPEN_BUGS.md`. A foreign
  `core.time` line comes from the server, which names no user for it (a stated limit): report which spec advances time;
  do not add it to `SETTINGS_IGNORED` without the controller's answer.
- [ ] **Step 4: `docs/PLAN.md` section 4.8,** as rules in the present tense, with no results, dates or history: run
  users by id and what a run may delete or restore; foreign items reported once, then accepted; removed settings; the
  user `Wiretap GM` and `FOUNDRY_USER`; one worker and the returned teardown; the heartbeat, its bound and the refusal;
  the settle fixture, its order and the per-file mode; the changed-documents line; the two stated limits (`core.time`;
  the gate and fixture restores put their own settings back whoever changed them). Correct the lines this makes false:
  the chat window, the hotbar scan, the settings compare, crash recovery, the run order and the last paragraph's `E2E GM
  1`.
- [ ] **Step 5: `README.md`:** the same behaviour for a person who runs the suite. Say plainly that setup adds a
  permanent Gamemaster named `Wiretap GM` with no password to the test world; that a run refuses to start for 30 s after
  a crash; and that the sweep no longer deletes messages other people posted. Correct the sentence that says it does.
- [ ] **Step 6: Bugs and history.** Move the `[E2E cleanup]` entry from `docs/OPEN_BUGS.md` to `docs/CLOSED_BUGS.md`
  with its cause and fix. Add the work to `docs/PROGRESS.md` with the commits and the measured results of Step 2.
- [ ] **Step 7: Skills,** to the current state, not a changelog. Measure each edited `SKILL.md`: it stays under 20,000
  characters, detail going to its reference files.
- [ ] **Step 8:** Run `graphify update .`. Check that `git status --short` shows only the two `claude_codemode_*.bat`
  files and the documents, and that a search of `docs/PLAN.md`, `README.md` and the skills for `globalTeardown`,
  `global-teardown` and `lastActiveAt` finds no sentence the code contradicts.
- [ ] **Step 9: Commit** `docs: describe the e2e run users, heartbeat and settle fixture`. In the report, tell the owner
  about the permanent passwordless Gamemaster.
