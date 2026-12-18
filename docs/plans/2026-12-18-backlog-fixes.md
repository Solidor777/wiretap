# Backlog Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Execution method:** subagent-driven

**Goal:** Build the nine backlog items the owner kept on 2026-12-17 and 2026-12-18, each small and standing alone, each
ending with its tests, its docs and its `wiretap-*` skill updates.

**Architecture:** Nine independent changes, one task each, ordered smallest and most isolated first; the two that need a
live Foundry run (the terminal folder and the reattach repaint) come last, then one task for the milestone docs. No new
dependency, no new setting beyond `terminalCwd`, no change to an existing tool's arguments.

**Tech Stack:** JavaScript, Svelte 5 (runes), SCSS, TypeScript sidecar run with `tsx`, vitest (unit and integration),
Playwright (headless e2e), Foundry VTT v14.

**Spec:** `docs/specs/2026-12-18-backlog-fixes-design.md` (all paths in this plan are relative to the repository root
`C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap` unless absolute). The research behind each decision is in
`C:/Users/emper/.claude/work/backlog-fixes/item-research.md` and `item-research.part2.md` to `part5.md` (outside the
repository; line numbers in it were checked against the code on 2026-12-18 and may drift).

**Branch:** `backlog-fixes`. Commit each task as its own commit; do not push (the project pushes only when a whole
milestone is complete).

## Task map

| Task | Design item | Change | Implementer |
|---|---|---|---|
| 1 | 8 | Check the approval cause the sidecar sends | wiretap:wiretap-coder |
| 2 | 7 | Refuse Folder creates that cannot be deleted | wiretap:wiretap-coder |
| 3 | 2 | Screen reader label on the connection badge | wiretap:foundry-module-dev |
| 4 | 9 | Translate the power reasons in Review add-on skills | wiretap:foundry-module-dev |
| 5 | 5 | Name refused add-on tools and skills in the browser console | wiretap:wiretap-coder |
| 6 | 6 | Mark add-only tools as not destructive | wiretap:wiretap-coder |
| 7 | 1 | Foundry popups when claude starts without the Wiretap tools | wiretap:wiretap-coder |
| 8 | 3 | Terminal starting folder (`terminalCwd`) | wiretap:wiretap-coder |
| 9 | 4 | Terminal repaint after a reload (measure first) | wiretap:wiretap-coder |
| 10 | all | Milestone docs: PROGRESS, README, final checks | wiretap:wiretap-coder |

Review per task: `wiretap:wiretap-spec-reviewer`, then `wiretap:wiretap-code-reviewer`, three fix rounds at most. Tasks
5, 6 and 8 change a protocol, a shared contract or a spawn argument: review them with `buddy-checking` using the same
two reviewers. One whole-branch review by `sdd-final-reviewer` after Task 10; its dispatch must carry the Global
Constraints below, because that agent starts without the project `CLAUDE.md`.

## Global Constraints

Every task's requirements include this section. The dispatcher gives it to each implementer with the task text.

Scope
- The owner's request is the scope: each task builds the one backlog entry it names and nothing else. If the code shows
  the task needs more than it says, or a design point looks wrong against the code, stop and report it; do not widen the
  work and do not quietly pick a narrower reading.
- No new dependency, no new setting beyond `terminalCwd`, no change to an existing tool's arguments. No
  backwards-compatibility aliases, shims, deprecation paths or migrations (Wiretap is not published).
- A bug your change introduces is yours to fix. A bug or stale comment you find outside the change: log it (bugs in
  `docs/OPEN_BUGS.md`, other deferrals in `docs/TODO.md`) and report it; do not fix it unasked.

Code style (project rules, checked by the reviewers)
- 120-column wrap everywhere (code, comments, docs).
- Conditional scopes always use multi-line `{}`. Objects with more than one property and arrays with more than one entry
  are multi-line. Svelte components with more than one property are multi-line, with `>` or `/>` on its own line.
- Every variable is typed with a one-line descriptive comment (JSDoc `@type` in JS, a type annotation plus a comment in
  TS); locals inside test bodies are exempt. Every function has a JSDoc block with typed `@param` and `@returns` (async
  functions return `Promise<...>`).
- Comments state what the code does or why, in the present tense. No task ids, plan or spec references, review notes or
  history ("previously", "was a bug", "fixed in"). A `TODO:` comment is logged in `docs/TODO.md`.
- No `:global` CSS. No dynamic imports in shipping code. No `console.log` debug lines left behind. No test or e2e code
  in shipping builds.
- No permanent file deletion anywhere: never `rm`, `unlink`, `rmSync`, `rmdir`, `rimraf` or `Remove-Item`. Use the
  `trash` package only where it is already imported, or the `trash` command for scratch files (forward-slash paths, then
  check the file is gone).

Tests
- Tests get ports from `tests/portPool.js` `reservePort()`; scratch files go under `test/tmp/` (ignored by git); no test
  asserts a wall-clock duration; no wait inside an already-loaded page is over 1000 ms (waiting on a process start, a
  login, a reload or a build is exempt).
- A new test must fail without the change and pass with it; run it before the change and note the failure. A test that
  guards existing behaviour and passes before the change says so in its step.
- When a change makes an older test wrong, change that test in the same task and say so in the report.
- `server/` is excluded from `eslint.config.js`; its TypeScript is checked by `npm run typecheck` only.
- Lint only the touched folders or files (`npx eslint <paths>`); `eslint .` walks test scratch folders and hangs.
- e2e runs (`npx playwright test <spec>`) need Foundry port 30000 and sidecar ports 31416 to 31419 free
  (`Get-NetTCPConnection -LocalPort 30000,31416,31417,31418,31419 -State Listen` returns nothing), must run alone (no
  other e2e run, this project's or titan's), and run headless. Never use the Playwright MCP `browser_*` tools.
- After any e2e run (it builds the e2e bundle into `dist/`): run `npm run build`, move every file in `dist/` other than
  `index.js`, `index.js.map` and `style.css` to the recycle bin with the `trash` command, then `npm run check:release`
  passes. Scratch specs and scripts an e2e run needed are trashed before the commit, and never committed.
- Search with the Grep tool and read with Read; do not run `grep`, `sed` or heredocs in the shell (the subagent shell
  guard blocks them).

Docs and skills
- Each task's last step removes the `docs/TODO.md` entry it finishes (when the last entry under a heading goes, the
  heading goes too) and updates the `wiretap-*` skill files it names. The skills live outside the repository at
  `C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/<skill>/SKILL.md` with details in
  `<skill>/references/`; describe the current state, not a change log.
- Every `SKILL.md` stays under 20,000 characters, measured after the edit: `(Get-Content -Raw -Encoding UTF8
  '<path>').Length` in PowerShell. Several skills are within 700 characters of the limit (`wiretap-writes` 19,870;
  `wiretap-mcp-bridge` 19,643; `wiretap-client` 19,441; `wiretap-mcp-sessions` 19,435; `wiretap-codebase-core` 19,408;
  `wiretap-scripts` 19,198; `wiretap-sidecar` 18,957): when an edit would pass 20,000, move detail into a file under
  that skill's `references/` and leave a one-line pointer; never cut content to fit.
- `docs/PLAN.md` stays forward-looking: no as-built notes in it. Work history goes to `docs/PROGRESS.md` in Task 10
  only.
- Invoke `wiretap:wiretap-codebase-core` and the skills a task lists before reading or editing that area's files. Svelte
  tasks also invoke `web-ui:svelte-5` and `foundry-vtt:foundry-svelte`.
- After code changes run `graphify update .` (AST only, no cost).
- Commit each task as one commit once its checks pass. End the commit message with the attribution lines your own
  instructions give. Stage only the files the task changed: the untracked `claude_codemode_*.bat` files belong to the
  owner.

## Review Focus

Inputs and conditions the spec implies but the obvious tests would miss; each has a test in the task that owns the code.

1. A `terminalCwd` that is relative, empty, a file, or a missing folder (Task 8): the terminal still starts, in the
   sidecar's folder, with the `cwd-missing` warning popup and no path echoed; a non-string `cwd` is refused like a
   non-string command.
2. A Folder create whose `type` is missing or not a string (Task 2): it is left to Foundry validation, not turned into
   `ARGS_INVALID`; a Folder of type `Actor` or `Compendium` still creates.
3. A registry push with more than 10 refused entries and hostile names or reasons (Task 5): the ack lists the first 10
   in payload order, keeps the true counts, and every name and reason is control-character free and within its byte
   bound.
4. `destructive` declared wrongly (Task 6): `true`, a string, or `false` on a script with `mutates: false` is refused
   with a reason; an endpoint that changes the flag between listing and call gets `TOOL_GONE`.
5. A reattach with no PTY running, or a PTY that ends or is resized by a client during the nudge delay (Task 9): no
   resize is sent to a dead PTY, and the client's size wins over the nudge's.

---

### Task 1: Check the approval cause the sidecar sends (design item 8)

**Implementer:** wiretap:wiretap-coder. **Skills first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-agents`,
`wiretap:wiretap-write-approval`.

**Request this fulfils:** the owner kept the backlog entry "`APPROVAL_ASK_CAUSES` is exported but only its test reads
it. Use it or remove it" and delegated the choice; the design chose to use it.

**Why:** `askSidecar` in `src/bridge/approvals/sidecarApproval.js` passes the sidecar ack's `cause` to `onAnswer` after
checking only the answer. An unknown cause reaches `denyText` in `src/bridge/approvals/callApproval.js`, where
`DENY_TEXT[cause ?? 'denied']` is undefined and calling it throws a `TypeError` (read, not yet run: step 2 shows it).
`src/bridge/approvals/approvalQueue.js` already turns an undefined cause into `'denied'`.

**Files:**
- Modify: `src/bridge/approvals/sidecarApproval.js` (the import on line 1 and the ack callback inside `askSidecar`)
- Test: `tests/unit/sidecarApproval.test.js` (inside `describe('createSidecarApprovals')`; reuse its `setup`,
  `makeRequest`, `fakeSocket` and the `service` wiring of the test "covers the next queued call once a call answers for
  the turn")

**Interfaces:**
- Consumes: `APPROVAL_ASK_CAUSES` from `$shared/approvalAsk.js` (frozen array `'denied'`, `'cancelled'`, `'timeout'`,
  `'unsupported'`).
- Produces: nothing new. `askSidecar` calls `onAnswer(ack.answer, cause)` where `cause` is `ack.cause` only when
  `APPROVAL_ASK_CAUSES.includes(ack.cause)`, else `undefined`.

- [ ] **Step 1: Write the failing tests** in `tests/unit/sidecarApproval.test.js`:

```js
it.each(['bogus', 7, {}])('turns the unknown cause %j of a deny ack into an ordinary denial', async (cause) => {
   const { approvals, socket } = setup();
   const pending = approvals.request(makeRequest());
   socket.asks[0].ack({ answer: 'deny', cause });
   await expect(pending).resolves.toEqual({ answer: 'deny', cause: 'denied', route: 'client' });
});

it('denies the call with the ordinary denial text, not a TypeError, for an unknown cause', async () => {
   // Build the service and the needs as the test "covers the next queued call once a call answers for the turn" does.
   // Ask through createCallApproval({ connection: KEY, requestId: 'r-1', signal, service }).ask(needs), answer the ask
   // with { answer: 'deny', cause: 'bogus' } and expect the promise to reject with
   // { code: APPROVAL_DENIED, message: 'The person in the MCP client denied this write; nothing was written.' }
   // (APPROVAL_DENIED is the constant callApproval.js imports).
});

// Guard: passes before and after the change; it pins the filter to exactly the four causes.
it.each(['denied', 'cancelled', 'timeout', 'unsupported'])('passes the known cause %s through', async (cause) => {
   const { approvals, socket } = setup();
   const pending = approvals.request(makeRequest());
   socket.asks[0].ack({ answer: 'deny', cause });
   await expect(pending).resolves.toEqual({ answer: 'deny', cause, route: 'client' });
});
```

- [ ] **Step 2: Run them and see the failures.** Run `npx vitest run tests/unit/sidecarApproval.test.js`. Expected: the
      three "unknown cause" rows fail (they resolve with the unknown cause) and the "ordinary denial text" test fails
      with a `TypeError` (note the observed error in your report); the known-cause rows pass.
- [ ] **Step 3: Implement.** In `askSidecar` replace the ack branch so an ack with a valid answer calls
      `onAnswer(ack.answer, APPROVAL_ASK_CAUSES.includes(ack.cause) ? ack.cause : undefined)`; add `APPROVAL_ASK_CAUSES`
      to the existing import of `$shared/approvalAsk.js`. Update the JSDoc of `askSidecar` to say an unknown cause is
      read as a plain denial.
- [ ] **Step 4: Verify.** Run, all with no failures:
  - `npx vitest run tests/unit/sidecarApproval.test.js tests/unit/approvalAsk.test.js tests/unit/callApproval.test.js
    tests/unit/approvalQueue.test.js tests/unit/callApprovalWiring.test.js tests/integration/approvalAsk.test.js`
  - `npm run typecheck` (exit 0)
  - `npx eslint src/bridge/approvals tests/unit/sidecarApproval.test.js` (no output)
- [ ] **Step 5: Docs and skills.** In `docs/TODO.md` remove the entry that begins "- [ ] `APPROVAL_ASK_CAUSES`
      (`shared/approvalAsk.js`) is exported". In the skill `wiretap-agents` update `SKILL.md` (the `sidecarApproval.js`
      bullet, near line 49) and `references/approval-ask.md` (the sentence naming `APPROVAL_ASK_CAUSES`, near line 12)
      to say `sidecarApproval.js` reads the constant: an ack cause outside it is passed on as `undefined`, which the
      queue turns into `denied`. Measure each edited `SKILL.md`.
- [ ] **Step 6: Commit** (`git add src/bridge/approvals/sidecarApproval.js tests/unit/sidecarApproval.test.js
      docs/TODO.md`): "fix: read the approval cause the sidecar sends only when it is a known one".

---

### Task 2: Refuse Folder creates that cannot be deleted (design item 7)

**Implementer:** wiretap:wiretap-coder. **Skills first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-writes`,
`wiretap:wiretap-write-guard`, `wiretap:wiretap-backups`.

**Request this fulfils:** the owner's decision (backlog entry) to refuse Folders of type `ActiveEffect` and `Adventure`
in `create_documents`: Foundry creates them but cannot delete them afterwards (measured 2026-10-13,
`docs/POST_WORK_FINDINGS.md`). The design widens the test from the two names to "no world collection" so a future type
is covered, and puts it in `prepareCreate` so `batch`, `fromUuids` copies and the backup restore are covered too.

**Files:**
- Modify: `src/bridge/scripts/writes.js` (`prepareCreate`, right after the `resolveCreateTarget` call; new helper
  `refuseUndeletableFolders` above it)
- Test: `tests/unit/writeCreate.test.js` (`describe('createDocuments: arguments')`), `tests/unit/writeBatch.test.js`,
  `tests/unit/writeCopyCreate.test.js`, `tests/unit/restoreBackup.test.js`
- Docs: `docs/POST_WORK_FINDINGS.md` (first entry, lines 6 to 10)

**Interfaces:**
- Produces: `function refuseUndeletableFolders(documentName: string, data: Record<string, unknown>[]): void` in
  `writes.js` (not exported). It returns at once unless `documentName === 'Folder'`. For each entry whose `type` is a
  string other than `'Compendium'` for which `game.collections.get(type) === undefined` it throws
  `ScriptError('ARGS_INVALID', message)` where the message is `documents <index>: a Folder of type '<type>' could not be
  deleted later; use Compendium or a world document type.` with `<type>` passed through `cleanForLog(type,
  ECHO_MAX_BYTES)` (both already used in this file). An entry whose `type` is missing or not a string is left to Foundry
  validation.
- Consumes: nothing from other tasks. The refusal sits before `guardWrite`, so a refused create reaches no gate and no
  approval.

- [ ] **Step 1: Read the mock first.** In `tests/unit/mockWriteWorld.js` (`installWriteWorld`)
      `game.collections.get(name)` is defined only for names in `CONST.WORLD_DOCUMENT_TYPES`. Confirm `'ActiveEffect'`
      and `'Adventure'` are not in the mock's list; if either is, the new tests cannot fail and the mock needs the real
      list.
- [ ] **Step 2: Write the failing tests.**

```js
// tests/unit/writeCreate.test.js, describe('createDocuments: arguments')
it.each(['ActiveEffect', 'Adventure'])('refuses a Folder of type %s before any gate or write', async (type) => {
   const error = await failure({ documentName: 'Folder', data: [{ name: 'MOCK_folder', type }] });
   expect(error.code).toBe('ARGS_INVALID');
   expect(error.message).toContain('documents 0');
   expect(error.message).toContain(type);
   expect(world.calls).toEqual([]);
});

it('names the index of the refused Folder in a list', async () => {
   const error = await failure({
      documentName: 'Folder',
      data: [{ name: 'MOCK_a', type: 'Actor' }, { name: 'MOCK_b', type: 'Adventure' }],
   });
   expect(error.code).toBe('ARGS_INVALID');
   expect(error.message).toContain('documents 1');
});

it.each(['Actor', 'Compendium'])('still creates a Folder of type %s', async (type) => {
   await createDocuments({ documentName: 'Folder', data: [{ name: 'MOCK_folder', type }] });
   expect(world.calls).toContain('Folder.createDocuments');
});

it('leaves a Folder with no string type to Foundry validation', async () => {
   const outcome = await createDocuments({ documentName: 'Folder', data: [{ name: 'MOCK_folder' }] }).catch((e) => e);
   expect(outcome?.code).not.toBe('ARGS_INVALID');
});
```

  Add three more tests, each next to the existing tests of the same area: in `writeBatch.test.js` "refuses a batch
  create of a Folder of type Adventure with ARGS_INVALID and writes nothing" (one `creates` entry); in
  `writeCopyCreate.test.js` "refuses a fromUuids copy of a Folder of type ActiveEffect with ARGS_INVALID" (build the
  source Folder in the mock world with that type); in `restoreBackup.test.js` "fails the restore line of a Folder of
  type ActiveEffect with the ARGS_INVALID reason" (the line's row is `[uuid, 'failed', <reason containing
  'ARGS_INVALID'>]`). The existing restore tests that re-create a Folder of type `'Actor'` (lines near 484 and 657) must
  keep passing unchanged.
- [ ] **Step 3: Run and see the failures.** `npx vitest run tests/unit/writeCreate.test.js tests/unit/writeBatch.test.js
      tests/unit/writeCopyCreate.test.js tests/unit/restoreBackup.test.js`. Expected: the new refusal tests fail (the
      create goes through the mock or fails later); the "still creates" and "no string type" tests pass before and after
      (guards).
- [ ] **Step 4: Implement** `refuseUndeletableFolders` and call it in `prepareCreate` immediately after `const target =
      await resolveCreateTarget(...)` and before the `agentData` block. Add a one-line comment on the helper saying
      Foundry's server cannot delete a Folder whose type has no world collection.
- [ ] **Step 5: Verify.**
  - `npx vitest run tests/unit/writeCreate.test.js tests/unit/writeBatch.test.js tests/unit/writeBatchStrict.test.js
    tests/unit/writeCopy.test.js tests/unit/writeCopyCreate.test.js tests/unit/restoreBackup.test.js
    tests/unit/writeIdempotency.test.js tests/unit/writeKeepId.test.js tests/integration/writeToolsB.test.js
    tests/integration/backupTools.test.js` passes.
  - `npm run typecheck` (exit 0); `npx eslint src/bridge/scripts/writes.js tests/unit/writeCreate.test.js
    tests/unit/writeBatch.test.js tests/unit/writeCopyCreate.test.js tests/unit/restoreBackup.test.js` (no output).
- [ ] **Step 6: Docs and skills.** In `docs/TODO.md` remove the entry beginning "- [ ] Refuse folders of type
      `ActiveEffect` and `Adventure`". In `docs/POST_WORK_FINDINGS.md` replace the Status of the first entry (Needs
      review when `create_documents` is built) with: "Fixed: `prepareCreate` refuses a Folder whose type is neither
      Compendium nor a world collection with `ARGS_INVALID`, before any gate (covers `create_documents`, `batch`,
      `fromUuids` copies and backup restore). Not covered: changing an existing folder's type with an update or
      replace." (re-wrap to 120 columns). Update the skills: `wiretap-writes` (a short paragraph in a new
      `references/folder-types.md` plus a one-line pointer in `SKILL.md`; `SKILL.md` is within 130 characters of the
      limit, so measure and move text if needed) and `wiretap-backups` (`SKILL.md` or its `references/tests.md`: a
      restore line holding such a Folder fails with that reason).
- [ ] **Step 7: Commit** (the changed source, test, `docs/TODO.md` and `docs/POST_WORK_FINDINGS.md` files): "fix: refuse
      Folder creates whose type has no world collection".

---

### Task 3: Screen reader label on the connection badge (design item 2)

**Implementer:** wiretap:foundry-module-dev. **Skills first:** `wiretap:wiretap-codebase-core`,
`wiretap:wiretap-client`, `web-ui:svelte-5`, `foundry-vtt:foundry-svelte`.

**Request this fulfils:** the owner kept the backlog entry "Status badge accessibility: add `role="status"` /
`aria-live="polite"`".

**Files:**
- Modify: `src/components/Wiretap.svelte` (the `<span class="wiretap__status">` in the header, lines 45 to 50)
- Test: `tests/unit/Wiretap.test.js`

**Interfaces:** none. The visible text (`connection.status`: `disconnected`, `connecting` or `connected`) and the
`data-status` attribute stay as they are.

- [ ] **Step 1: Write the failing test** in `tests/unit/Wiretap.test.js`:

```js
it('announces the connection status to a screen reader', () => {
   connection.status = 'connected';
   render(Wiretap, { props: { foundryApp: {} } });
   const badge = screen.getByRole('status');
   expect(badge.getAttribute('aria-live')).toBe('polite');
   expect(badge.classList.contains('wiretap__status')).toBe(true);
   expect(badge.textContent.trim()).toBe('connected');
});
```

- [ ] **Step 2: Run it and see it fail.** `npx vitest run tests/unit/Wiretap.test.js`. Expected: the new test fails
      ("Unable to find an accessible element with the role status"); the other nine pass. (Research found no other
      `role="status"` element under `src/`, so `getByRole('status')` is unambiguous.)
- [ ] **Step 3: Implement.** Add `role="status"` and `aria-live="polite"` to the status `<span>`, one attribute per line
      as the element already is.
- [ ] **Step 4: Verify.** `npx vitest run tests/unit/Wiretap.test.js` passes; `npm run typecheck` (exit 0); `npx eslint
      src/components/Wiretap.svelte tests/unit/Wiretap.test.js` and `npx stylelint src/components/Wiretap.svelte` (no
      output).
- [ ] **Step 5: Docs and skills.** In `docs/TODO.md` remove the entry beginning "- [ ] Status badge accessibility". In
      the skill `wiretap-client` (`SKILL.md` is within 560 characters of the limit; measure, and move text to a
      `references/` file if needed) add that the connection badge in `Wiretap.svelte` is a polite live region
      (`role="status"`).
- [ ] **Step 6: Commit** (`src/components/Wiretap.svelte`, `tests/unit/Wiretap.test.js`, `docs/TODO.md`): "feat:
      announce the connection badge to screen readers".

---

### Task 4: Translate the power reasons in Review add-on skills (design item 9)

**Implementer:** wiretap:foundry-module-dev. **Skills first:** `wiretap:wiretap-codebase-core`,
`wiretap:wiretap-addon-skills`, `wiretap:wiretap-client`, `web-ui:svelte-5`, `foundry-vtt:foundry-svelte`.

**Request this fulfils:** the owner kept the backlog entry "Translate the power reasons and snippets shown in Review
add-on skills". The design translates the five reason texts and leaves snippets as written: a snippet is the skill's own
text, not Wiretap's.

**Why not change `shared/skills.js`:** the sidecar shares it and the skill hashes come from skill files, not from
powers, so adding a reason id there would change a shape the sidecar stores for no gain here. The window maps the power
it already receives to a key instead.

**Files:**
- Modify: `lang/en.json` (under `WIRETAP.SkillReview`, after `"State"`), `src/bridge/skillReview.js` (new export),
  `src/components/SkillReview.svelte` (line 99, `<span>{power.reason}</span>`)
- Test: `tests/unit/skillReviewRows.test.js`, `tests/unit/SkillReview.test.js`

**Interfaces:**
- Produces: `export function powerReasonText(power: SkillPower, localize: (key: string) => string): string` in
  `src/bridge/skillReview.js`. It returns `localize(key)` for these keys: kind `shell` gives
  `WIRETAP.SkillReview.Power.Shell`; `allowed-tools` gives `...Power.AllowedTools`; `hooks` gives `...Power.Hooks`
  unless `power.reason === SKILL_DESCRIPTION_HOOKS_REASON` (from `$shared/skills.js`), which gives
  `...Power.DescriptionHooks`; `yaml` gives `...Power.Yaml`. For any other kind it returns `power.reason`.
- Lang keys, texts equal to today's English (`SKILL_POWER_REASONS` and `SKILL_DESCRIPTION_HOOKS_REASON` in
  `shared/skills.js` lines 559 to 572):
  - `Power.Shell`: "Runs a shell command on this computer when the skill loads"
  - `Power.AllowedTools`: "Pre-approves tools, so the agent can use them without asking"
  - `Power.Hooks`: "Adds hooks that run commands for the rest of the session"
  - `Power.DescriptionHooks`: "The description mentions hooks; the skill may add hooks that run commands"
  - `Power.Yaml`: "Uses YAML syntax Wiretap does not read, which can hide allowed-tools or hooks"

- [ ] **Step 1: Write the failing tests.**

```js
// tests/unit/skillReviewRows.test.js
it('keeps the five power texts of lang/en.json equal to the English texts of shared/skills.js', () => {
   const texts = lang.WIRETAP.SkillReview.Power;
   expect(texts.Shell).toBe(SKILL_POWER_REASONS.shell);
   expect(texts.AllowedTools).toBe(SKILL_POWER_REASONS['allowed-tools']);
   expect(texts.Hooks).toBe(SKILL_POWER_REASONS.hooks);
   expect(texts.Yaml).toBe(SKILL_POWER_REASONS.yaml);
   expect(texts.DescriptionHooks).toBe(SKILL_DESCRIPTION_HOOKS_REASON);
});

it.each([
   ['shell', 'WIRETAP.SkillReview.Power.Shell'],
   ['allowed-tools', 'WIRETAP.SkillReview.Power.AllowedTools'],
   ['hooks', 'WIRETAP.SkillReview.Power.Hooks'],
   ['yaml', 'WIRETAP.SkillReview.Power.Yaml'],
])('maps a %s power to its lang key', (kind, key) => {
   const power = { kind, line: 1, reason: SKILL_POWER_REASONS[kind], snippet: '' };
   expect(powerReasonText(power, (k) => 'L:' + k)).toBe('L:' + key);
});

it('maps a hooks power found on the description line to its own key', () => {
   const power = { kind: 'hooks', line: 2, reason: SKILL_DESCRIPTION_HOOKS_REASON, snippet: '' };
   expect(powerReasonText(power, (k) => 'L:' + k)).toBe('L:WIRETAP.SkillReview.Power.DescriptionHooks');
});

it('shows the power reason itself for a kind it does not know', () => {
   const power = { kind: 'mock-kind', line: 1, reason: 'MOCK_reason', snippet: '' };
   expect(powerReasonText(power, (k) => 'L:' + k)).toBe('MOCK_reason');
});
```

  In `tests/unit/SkillReview.test.js` change the test "shows each risky skill with its module, reasons and snippet": the
  item's text contains `'WIRETAP.SkillReview.Power.AllowedTools'` (unit tests' `game.i18n.localize` returns the key) and
  no longer contains `SKILL_POWER_REASONS['allowed-tools']`; drop the line asserting that constant's value (the new
  `skillReviewRows` test pins it); the `code` snippet assertion (`'allowed-tools: Read'`) stays.
- [ ] **Step 2: Run and see the failures.** `npx vitest run tests/unit/skillReviewRows.test.js
      tests/unit/SkillReview.test.js`. Expected: the `powerReasonText` tests fail (not exported), the lang test fails
      (`lang.WIRETAP.SkillReview.Power` undefined) and the changed component test fails (the item still shows the
      English text).
- [ ] **Step 3: Implement** the lang keys, `powerReasonText` (JSDoc with the typed `SkillPower` param, from the typedef
      already in the file) and the component line: `<span>{powerReasonText(power, (key) =>
      game.i18n.localize(key))}</span>`; import it beside `reviewRows`.
- [ ] **Step 4: Verify.** `npx vitest run tests/unit/skillReviewRows.test.js tests/unit/SkillReview.test.js
      tests/unit/skills.test.js tests/unit/skillReviewNotice.test.js` passes; `npm run typecheck` (exit 0); `npx eslint
      src/bridge/skillReview.js src/components/SkillReview.svelte tests/unit/skillReviewRows.test.js
      tests/unit/SkillReview.test.js` and `npx stylelint src/components/SkillReview.svelte` (no output).
- [ ] **Step 5: Docs and skills.** In `docs/TODO.md` remove the entry beginning "- [ ] Translate the power reasons and
      snippets" (the design keeps snippets as written, so the entry is finished). In the skill `wiretap-addon-skills`
      update `SKILL.md` lines near 115 to 124 (the reason texts: they are now the lang keys under
      `WIRETAP.SkillReview.Power` with the English text as the fallback of `power.reason` for an unknown kind) and
      `references/review-window.md` (the window shows `powerReasonText`, snippets are untranslated). `SKILL.md` is at
      17,857 characters; measure after.
- [ ] **Step 6: Commit** (`lang/en.json`, `src/bridge/skillReview.js`, `src/components/SkillReview.svelte`, the two
      tests, `docs/TODO.md`): "feat: translate the power reasons in Review add-on skills".

---

### Task 5: Name refused add-on tools and skills in the browser console (design item 5)

**Implementer:** wiretap:wiretap-coder. **Review:** `buddy-checking` (changes the `bridge:registry` ack). **Skills
first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-mcp-sessions`, `wiretap:wiretap-mcp-bridge`,
`wiretap:wiretap-addon-skills`, `wiretap:wiretap-plugin-api`, `wiretap:wiretap-sidecar` (the shared protocol).

**Request this fulfils:** the owner kept the backlog entry that `bridge:registry` acks carry counts only, so the browser
console shows how many scripts and skills the sidecar refused but not which or why; return `{ name, reason }` for each
refused entry, bounded.

**Today:** `sanitizeRegistry` (`server/toolRegistry.ts`) and `sanitizeSkills` (`server/skillRegistry.ts`) already build,
for each refusal, a label (the entry's name cut by `cleanForLog`, or `#<index>`) and a reason cut to 200 bytes
(`LOG_REASON_BYTES`), log them, and drop them. `applyRegistry` in `server/foundryBridge.ts` acks only the counts. The
client logs them in `sendRegistry` in `src/bridge/foundryBridge.js`.

**Files:**
- Modify: `shared/protocol.js`, `server/skillRegistry.ts`, `server/toolRegistry.ts`, `server/foundryBridge.ts`,
  `src/bridge/foundryBridge.js`
- Test: `tests/unit/toolRegistry.test.js`, `tests/unit/skillSanitize.test.js`,
  `tests/unit/foundryBridge.registry.test.js`, `tests/unit/foundryBridge.scripts.test.js`,
  `tests/integration/scriptRegistry.test.js`

**Interfaces (all names are fixed here; later code and tests use them as written):**
- `shared/protocol.js`: `export const REGISTRY_REFUSALS_MAX = 10;` (most refused entries listed per kind); typedef
  `RegistryRefusal` = `{ name: string, reason: string }`; `BridgeRegistryAck` gains `refusals?: RegistryRefusal[]`
  (refused scripts) and `skillRefusals?: RegistryRefusal[]` (refused skills), each "up to `REGISTRY_REFUSALS_MAX`,
  present only when not empty, beside the true counts `refused` and `skillsRefused`". Also fix the `refused` description
  ("Entries refused or never examined") to "Script entries refused".
- `server/skillRegistry.ts`: `export interface RegistryRefusal { name: string; reason: string }`; `SkillsOutcome` gains
  `refusals: RegistryRefusal[]` (so `sanitizeSkills(entries, log)` returns `{ skills, refused, refusals }`).
- `server/toolRegistry.ts`: the ok variant of `RegistryOutcome` gains `refusals: RegistryRefusal[]` and `skillRefusals:
  RegistryRefusal[]` (always present, possibly empty).
- Rule for all three producers: a refusal is recorded only while `refusals.length < REGISTRY_REFUSALS_MAX`; `refused`
  counts every refusal. `name` is the label the log line already uses; `reason` is the cleaned reason the log line
  already uses (the fixed texts `'the entry is unreadable'` and `'the skill entry is unreadable'` for a throw).
- Ack (`applyRegistry`): `{ ok: true, accepted, refused, skillsAccepted, skillsRefused }` plus `refusals` only when
  `outcome.refusals` is not empty and `skillRefusals` only when `outcome.skillRefusals` is not empty.
- Client warning (`sendRegistry`): when `ack.refused > 0 || ack.skillsRefused > 0` one `console.warn` whose text is the
  current first line unchanged, then for each non-empty list a line `Refused scripts:` or `Refused skills:` and one line
  per entry, indented two spaces, `<name>: <reason>`, all joined with `\n`.

- [ ] **Step 1: Write the failing tests.**

```js
// tests/unit/toolRegistry.test.js (use its run() and entry() helpers)
it('lists the name and reason of each refused script', () => {
   const { outcome } = run([entry({ name: 'mock_good' }), entry({ name: 'mock_bad', mutates: undefined })]);
   expect(outcome.refused).toBe(1);
   expect(outcome.refusals).toEqual([{ name: 'mock_bad', reason: 'mutates must be declared as true or false' }]);
});

it('labels a refused entry that has no string name by its position', () => {
   const { outcome } = run([entry({ name: 'mock_good' }), { version: 1 }]);
   expect(outcome.refusals.map((refusal) => refusal.name)).toEqual(['#1']);
});

it('lists at most 10 refusals, in payload order, and keeps the true count', () => {
   const bad = Array.from({ length: 12 }, (_, index) => entry({ name: 'mock_bad_' + index, mutates: undefined }));
   const { outcome } = run(bad);
   expect(outcome.refused).toBe(12);
   expect(outcome.refusals).toHaveLength(10);
   expect(outcome.refusals[0].name).toBe('mock_bad_0');
   expect(outcome.refusals[9].name).toBe('mock_bad_9');
});

it('bounds the name and reason of a hostile refused entry', () => {
   const hostile = 'x'.repeat(500) + String.fromCharCode(7, 10, 27) + 'y';
   const { outcome } = run([{ name: hostile, version: hostile }]);
   const [refusal] = outcome.refusals;
   expect(refusal.name).not.toMatch(/[\x00-\x1f]/);
   expect(Buffer.byteLength(refusal.name)).toBeLessThanOrEqual(50);
   expect(Buffer.byteLength(refusal.reason)).toBeLessThanOrEqual(200);
});
```

  Confirm in the test file that `entry()` with `mutates: undefined` is refused for exactly that reason and that `50` is
  `getBudget('PLUGIN_TOOL_NAME_MAX_CHARS').value` (use the budget, not the literal, in the assertion if they differ). In
  `tests/unit/skillSanitize.test.js` add: "lists the name and reason of each refused skill" (a duplicate-name skill is
  refused with the `DUPLICATE_REASON` text; the name is its label), "lists at most 10 refused skills and keeps the true
  count" (12 invalid entries: `refused` 12, `refusals` length 10) and "labels an entry with no string name by its
  position". In `tests/unit/foundryBridge.registry.test.js` add: "acks the refused scripts and skills by name and
  reason, only when there are any" (a push with one bad script and one bad skill gets `refusals` and `skillRefusals` of
  one entry each; a clean push's ack `toEqual` stays without either key), and change the existing refused-ack assertions
  (lines near 176 and 355) to include the new keys. In `tests/unit/foundryBridge.scripts.test.js` (client, near line 551
  to 590):

```js
it('names each refused script and skill in the warning', () => {
   // ack: { ok: true, accepted: 2, refused: 1, skillsAccepted: 0, skillsRefused: 1,
   //        refusals: [{ name: 'mock_a', reason: 'MOCK reason' }],
   //        skillRefusals: [{ name: 'mock-skill', reason: 'MOCK skill reason' }] }
   expect(warn).toHaveBeenCalledTimes(1);
   expect(warn.mock.calls[0][0]).toBe(
      'Wiretap | bridge registry: the sidecar accepted 2 and refused 1 scripts, accepted 0 and refused 1 skills; the '
      + 'sidecar log gives the reasons.\nRefused scripts:\n  mock_a: MOCK reason\n'
      + 'Refused skills:\n  mock-skill: MOCK skill reason',
   );
});

it('lists only the skills when no script was refused', () => {
   // ack with skillsRefused: 1 and skillRefusals set, no refusals key: the text has no "Refused scripts:" line.
});
```

  Update the existing client warning test at line 564 (it asserts the exact old text) and the refused-ack assertions in
  `tests/integration/scriptRegistry.test.js` (lines near 50, 238, 263, 276: every ack with `refused: 1` now carries
  `refusals`) and `tests/integration/pluginTools.test.js` if it fails.
- [ ] **Step 2: Run and see the failures.** `npx vitest run tests/unit/toolRegistry.test.js
      tests/unit/skillSanitize.test.js tests/unit/foundryBridge.registry.test.js
      tests/unit/foundryBridge.scripts.test.js tests/integration/scriptRegistry.test.js`. Expected: the new tests fail,
      and the changed existing ones fail until the code changes.
- [ ] **Step 3: Implement** the interfaces above in the five source files. `refusals` and `skillRefusals` are built
      where the refusal is counted today (`toolRegistry.ts` line 727 to 734, `skillRegistry.ts` line 111 to 117). Update
      the JSDoc of `sanitizeRegistry`, `sanitizeSkills`, `sendRegistry` (it says "the reasons are in the sidecar log")
      and the `BridgeRegistryAck` typedef.
- [ ] **Step 4: Verify.** Run these (a full run puts heavy load on the machine; the owner is warned in the final
      report):
  - `npx vitest run tests/unit/toolRegistry.test.js tests/unit/toolRegistry.logs.test.js
    tests/unit/skillSanitize.test.js tests/unit/skillRegistry.client.test.js tests/unit/foundryBridge.registry.test.js
    tests/unit/foundryBridge.scripts.test.js tests/unit/registryPayload.test.js tests/integration/scriptRegistry.test.js
    tests/integration/pluginTools.test.js tests/integration/mcpHardening.test.js`
  - `npm run typecheck` (exit 0); `npx eslint shared src/bridge/foundryBridge.js tests/unit/toolRegistry.test.js
    tests/unit/skillSanitize.test.js tests/unit/foundryBridge.registry.test.js tests/unit/foundryBridge.scripts.test.js
    tests/integration/scriptRegistry.test.js` (no output)
  - `npm test`: the whole suite passes (this task changes a shared protocol type that many tests read); report the file
    and test counts.
- [ ] **Step 5: Docs and skills.** In `docs/TODO.md` remove the entry beginning "- [ ] `bridge:registry` acks carry
      counts only". Skills: `wiretap-mcp-sessions` (`SKILL.md` lines near 148 to 150: the outcome shape and the ack
      fields; `SKILL.md` is within 570 characters of the limit, move text to `references/` if needed),
      `wiretap-mcp-bridge` (`references/bridge-pieces.md` lines near 183 and 253: the ack shape and the client warning),
      `wiretap-addon-skills` (`SKILL.md` line near 66, `skillsRefused`: the ack also names the refused skills). Check
      the README for statements the change made false (Grep `README.md` for `refused` and `bridge:registry`); fix only
      those.
- [ ] **Step 6: Commit** (the changed files and `docs/TODO.md`): "feat: name the refused add-on tools and skills in the
      registry ack".

---

### Task 6: Mark add-only tools as not destructive (design item 6)

**Implementer:** wiretap:wiretap-coder. **Review:** `buddy-checking` (shared definition contract, both validators, MCP
annotations). **Skills first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-sidecar`,
`wiretap:wiretap-mcp-sessions`, `wiretap:wiretap-mcp-bridge`, `wiretap:wiretap-plugin-api`, `wiretap:wiretap-scripts`,
`wiretap:wiretap-agent-scripts`.

**Request this fulfils:** the owner kept the backlog entry to make `destructiveHint` accurate for additive scripts: a
definition has no field that declares a mutating script non-destructive, so every mutating script, including
`create_documents`, keeps the MCP default `destructiveHint: true`. This helps MCP clients other than Claude Code.

**Design in one paragraph:** a new optional definition field `destructive`, which may only be `false` and only on a
script with `mutates: true`. It is carried wherever `requiresUserInteraction` is carried (shared validator and its
normalized copy, `RegistryTool` and its change signature, the plugin optional-field list, the router's
declared-versus-listed comparison). The sidecar lists `destructiveHint: false` beside `readOnlyHint: false` for such a
tool. Agent-saved scripts never carry it.

**Files:**
- Modify: `shared/scripts.js` (doc comment near line 54, `ScriptDefinition` typedef near line 98,
  `validateScriptDefinition` near lines 397, 458 and 514), `server/toolRegistry.ts` (`RegistryTool`, `listTool` near
  lines 523 and 565 to 604), `server/mcp.ts` (`syncRegistryTools`, lines 1113 to 1115), `server/endpoints.ts` (line
  1100), `server/agentScripts.ts` (`UNLISTED_ENTRY_FIELDS`, line 108), `src/bridge/pluginApi.js` (typedef near line 38,
  `OPTIONAL_FIELDS` near line 78), the shipped definitions `src/bridge/scripts/definitions.js`
  (`createDocumentsDefinition`), `src/bridge/scripts/buildDefinitions.js` (`placeTokensDefinition`,
  `placeTilesDefinition`), `src/bridge/scripts/packDefinitions.js` (`createPackDefinition`),
  `src/bridge/scripts/diceDefinitions.js` (`rollDefinition`)
- Test: `tests/unit/scripts.test.js`, `tests/unit/toolRegistry.test.js`, `tests/unit/pluginApi.test.js`,
  `tests/unit/agentScripts.test.js`, `tests/unit/shippedScriptList.test.js`, `tests/unit/packDefinitions.test.js`,
  `tests/integration/scriptRegistry.test.js`, `tests/integration/mcpHardening.test.js`

**Interfaces (names fixed):**
- Definition field `destructive?: false` on `ScriptDefinition`. Refusals of `validateScriptDefinition` (exact texts):
  `destructive may only be false` for any value other than `false` when present; `destructive: false needs mutates:
  true` when `mutates` is not `true`. The normalized copy adds `destructive: false` only when present. Not part of the
  listed definition size.
- `RegistryTool.destructive: boolean` (`false` only when the validated definition declared `destructive: false`; always
  `true` for an agent-saved tool). It joins the non-agent `signature` array in `listTool` (not `schemaSignature`).
- `syncRegistryTools` lists `annotations: { readOnlyHint: !tool.mutates }` and, when `tool.destructive === false`,
  `destructiveHint: false` in the same object. Replace the comment that says `destructiveHint` is left to the protocol
  default.
- `server/endpoints.ts`: the declared-versus-listed comparison that already throws `TOOL_GONE` for `requires` and
  `mutates` also compares `destructive`.
- `src/bridge/pluginApi.js`: `'destructive'` joins `OPTIONAL_FIELDS`; the `PluginToolInput` typedef gains `@property
  {false} [destructive]`.
- `server/agentScripts.ts`: `'destructive'` joins `UNLISTED_ENTRY_FIELDS` (a saved entry that carries it is not listed,
  as for `requiresUserInteraction`).
- Shipped scripts that get `destructive: false`: `create_documents`, `place_tiles`, `create_pack`, `roll` (none deletes
  or overwrites existing content). `place_tokens` stays destructive (it can remove a condition a linked actor had), and
  so does `draw_table` (it marks results drawn and can reset a table); every other shipped mutating script stays
  destructive.

- [ ] **Step 1: Write the failing tests.**

```js
// tests/unit/scripts.test.js (validateScriptDefinition)
it('accepts destructive: false on a mutating script and keeps it in the normalized copy', () => {
   const result = validateScriptDefinition(definition({ mutates: true, destructive: false }), 'shipped');
   expect(result.ok).toBe(true);
   expect(result.definition.destructive).toBe(false);
});
it.each([true, 'false', 0, null])('refuses destructive %j', (value) => {
   const result = validateScriptDefinition(definition({ mutates: true, destructive: value }), 'shipped');
   expect(result).toMatchObject({ ok: false, reason: 'destructive may only be false' });
});
it('refuses destructive: false on a script that does not mutate', () => {
   const result = validateScriptDefinition(definition({ mutates: false, destructive: false }), 'shipped');
   expect(result).toMatchObject({ ok: false, reason: 'destructive: false needs mutates: true' });
});
it('leaves destructive out of the normalized copy when the definition has none', () => {
   expect(Object.hasOwn(validateScriptDefinition(definition({ mutates: true }), 'shipped').definition, 'destructive'))
      .toBe(false);
});
```

  (Use the file's own definition-building helper in place of `definition()`.) In `tests/unit/toolRegistry.test.js`,
  beside the `requiresUserInteraction` tests near line 91: "marks a tool whose definition declares destructive false"
  (`outcome.tools[0].destructive` is `false`), "lists every other tool as destructive" (`true`), "changes signature but
  not schemaSignature when destructive differs". Also, for the agent route (near line 700): the saved tool's
  `destructive` is `true`. In `tests/unit/pluginApi.test.js`: "copies destructive: false from the input"
  (`registry.get(name).definition` matches `{ destructive: false }` for a mutating tool) and "refuses destructive: true
  with the validator's reason". In `tests/unit/agentScripts.test.js` add `['destructive', false]` to the `it.each` at
  line 552 ("skips an entry that carries %s, logs it once and keeps the rest usable"). In
  `tests/unit/shippedScriptList.test.js`:

```js
it('declares destructive: false on exactly create_documents, create_pack, place_tiles, place_tokens and roll', () => {
   const flagged = SHIPPED_SCRIPTS.filter((entry) => entry.definition.destructive === false)
      .map((entry) => entry.definition.name).sort();
   expect(flagged).toEqual(['create_documents', 'create_pack', 'place_tiles', 'place_tokens', 'roll']);
});
```

  In `tests/integration/scriptRegistry.test.js` replace the test "lists readOnlyHint as the inverse of mutates and never
  claims the tool is non-destructive" (line 284) with "lists destructiveHint false only for a mutating tool whose
  definition declares destructive false": the reader's annotations `toEqual({ readOnlyHint: true })`, a plain mutating
  tool's `toEqual({ readOnlyHint: false })`, an additive tool's `toEqual({ readOnlyHint: false, destructiveHint: false
  })`. In `tests/integration/mcpHardening.test.js` next to "answers TOOL_GONE when the picked endpoint no longer
  registers the tool" (line 766): "answers TOOL_GONE when the picked endpoint now declares a different destructive flag"
  (list a tool with `destructive: false`, re-register the endpoint with the same tool without it, call with the stale
  listing; expect `TOOL_GONE` and no invoke). The test in `tests/integration/userInteractionMeta.test.js` (a
  client-supplied `annotations` object is ignored) must keep passing unchanged. `tests/unit/packDefinitions.test.js`
  pins the `create_pack` flags: add `destructive: false` there.
- [ ] **Step 2: Run and see the failures.** `npx vitest run tests/unit/scripts.test.js tests/unit/toolRegistry.test.js
      tests/unit/pluginApi.test.js tests/unit/agentScripts.test.js tests/unit/shippedScriptList.test.js
      tests/unit/packDefinitions.test.js tests/integration/scriptRegistry.test.js
      tests/integration/mcpHardening.test.js`. Expected: the new tests fail; note which.
- [ ] **Step 3: Implement** the interfaces above. In `shared/scripts.js` add a paragraph to the file's doc comment
      (after the `requiresUserInteraction` one) saying what `destructive` means, that it may only be `false` on a
      mutating script, and that it is a hint for MCP clients only (no gate or approval reads it).
- [ ] **Step 4: Verify.** (A full run puts heavy load on the machine; the owner is warned in the final report.)
  - `npx vitest run` on the Step 2 files plus `tests/unit/registryPayload.test.js tests/unit/scriptRegistry.test.js
    tests/unit/agentScriptTools.test.js tests/unit/buildDefinitions.test.js
    tests/integration/userInteractionMeta.test.js tests/integration/packTools.test.js
    tests/integration/diceTools.test.js tests/integration/readTools.test.js tests/integration/agentScripts.test.js
    tests/unit/contextBudget.test.js` passes.
  - `npm run typecheck` (exit 0); `npx eslint shared src/bridge/pluginApi.js src/bridge/scripts` and the changed test
    files (no output).
  - `npm test`: the whole suite passes (shared validator and registry change); report the counts.
- [ ] **Step 5: Docs and skills.** In `docs/TODO.md` remove the entry beginning "- [ ] Make `destructiveHint` accurate
      for additive scripts". Skills (Grep the skills folder for `requiresUserInteraction`, `readOnlyHint` and
      `destructiveHint` and update every hit that lists the definition fields or the annotations): `wiretap-sidecar`
      `references/script-definition.md` (field list and size note), `wiretap-mcp-sessions` (`SKILL.md` lines near 118
      and 171 to 183, `references/schema-conversion.md` line near 23, `references/agent-route.md`: the annotations and
      `RegistryTool.destructive`; `SKILL.md` is within 570 characters of the limit), `wiretap-mcp-bridge` (`SKILL.md`
      lines near 39 to 41, `references/bridge-pieces.md` line near 23; `SKILL.md` is within 360 characters of the
      limit), `wiretap-plugin-api` (`SKILL.md` line near 58, `references/check-groups.md` line near 45),
      `wiretap-scripts` (`references/registration.md` line near 15), `wiretap-agent-scripts` (`SKILL.md` lines near 48
      and 121: a saved entry carrying `destructive` is not listed; saved tools stay destructive), `wiretap-packs`
      (`create_pack` declares `destructive: false`), and the skills that describe `create_documents` (`wiretap-writes`),
      `place_tokens` and `place_tiles` (`wiretap-build`) and `roll` (`wiretap-gameplay`) with one clause each; measure
      every edited `SKILL.md` and move text to `references/` where one would pass 20,000. Do not edit the README here
      (Task 10 documents the field).
- [ ] **Step 6: Commit** (the changed files and `docs/TODO.md`): "feat: let a mutating script declare it is not
      destructive".

---

### Task 7: Foundry popups when claude starts without the Wiretap tools (design item 1)

**Implementer:** wiretap:wiretap-coder. **Skills first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-sidecar`
(including `references/answer-buttons.md`, which describes `withMcpWiring`), `wiretap:wiretap-client`,
`wiretap:wiretap-build-test`.

**Request this fulfils:** the owner kept the backlog entry to tell the GM when `claude` launches without the Wiretap
tools: when the MCP config write fails (today only the sidecar log says so) and when wiring is skipped (unsafe command
or path). The owner chose a Foundry warning popup. Partial losses (skill folder, answer buttons) and a missing MCP port
are not in the entry and get no warning.

**Measured (node-pty, 120x40, 2026-12-18):** every launch through the sidecar's PTY on Windows begins with `ESC[2J
ESC[H`, and Claude Code then switches to the alternate screen, so nothing written into the terminal stream for these
warnings survives. The warnings therefore travel as data on the `TERMINAL_STATE` message and the client shows popups;
nothing is written into the terminal stream.

**Today:** `withMcpWiring` in `server/terminal.ts` returns the command unchanged and only logs in three cases:
`planMcpWiring` returns `kind: 'skip'`; `isSafeConfigPath(file)` is false; the config write throws. `TERMINAL_STATE` is
emitted at launch (to every client), on every connection (reattach) and on exit.

**Decision:** the design words the skip reason as "the command has characters Wiretap does not wire", but
`planMcpWiring` also skips a standalone `--` and a command that already passes `--mcp-config`. The code
`unwired-command` and its text use one neutral phrase, "the command line is not one Wiretap adds them to", that is true
for all three skip reasons.

**Files:**
- Modify: `shared/protocol.js` (`TERMINAL_WARNINGS`; the `TerminalState` typedef); `server/terminal.ts`;
  `src/bridge/TerminalConnection.svelte.js`; `lang/en.json`
- Test: `tests/unit/sidecarPty.test.js` (a new describe "terminal launch warnings" after "terminal state claude flag",
  line 636); `tests/unit/TerminalConnection.test.js` (a new describe); `tests/unit/terminalWarnings.test.js` (new)
- Scratch, not committed: `tests/e2e/zz-scratch-warning.spec.js`

**Interfaces (names fixed; Task 8 reuses them):**
- `shared/protocol.js`: `export const TERMINAL_WARNINGS` = `Object.freeze({ UNWIRED_COMMAND: 'unwired-command',
  UNWIRED_PATH: 'unwired-path', UNWIRED_WRITE: 'unwired-write', CWD_MISSING: 'cwd-missing' })` (multi-line, with the
  one-line comment the file's other constants carry: the codes of the launch warnings the sidecar sends in
  `TerminalState.warnings`). `@typedef TerminalState` gains `@property {string[]} [warnings]`: the codes of the warnings
  of the running PTY's launch, present only when not empty. No code carries command text, a path or error text.
- `lang/en.json`: a new object `WIRETAP.Terminal.Warning` (placed between "Sidecar" and "Settings") whose keys are the
  four code strings exactly, so the client builds a key by joining `WIRETAP.Terminal.Warning.` and the code:
  `unwired-command` "Claude started without the Wiretap tools: the command line is not one Wiretap adds them to. The
  sidecar log has the details."; `unwired-path` "Claude started without the Wiretap tools: the path of the MCP config
  file cannot be quoted safely. The sidecar log has the details."; `unwired-write` "Claude started without the Wiretap
  tools: the MCP config file could not be written. The sidecar log has the details."; `cwd-missing` "The terminal folder
  was not found; the terminal started in the sidecar's folder."
- Sidecar (`server/terminal.ts`): `interface WiredCommand { command: string; warning?: string }`;
  `withMcpWiring(command: string): WiredCommand` returns `warning` only in the three cases above (`unwired-command`,
  `unwired-path`, `unwired-write`), never for no MCP port, a command that is not claude, or the partial losses in
  `withSkillFolder` and `withClaudeSettings`; its logging stays. Inside `createTerminalManager`: a variable `warnings:
  string[]` (the codes of the running PTY; `[]` when none runs) and `function withWarnings<T extends object>(state: T):
  T & { warnings?: string[] }` that returns the state unchanged when `warnings` is empty and a copy with `warnings:
  [...warnings]` otherwise. `launch()` builds `const launchWarnings: string[]` (the wiring warning when present), sets
  `warnings = launchWarnings` right after `term = child`, and emits `withWarnings({ running: true, claude, cols, rows
  })`; `handleConnection` wraps its state the same way; the `onExit` handler sets `warnings = []` before it emits its
  unchanged `{ running: false, claude: false }`; `dispose()` sets `warnings = []`.
- Client (`src/bridge/TerminalConnection.svelte.js`): a private field `#shownWarnings: Set<string>` (the known codes the
  last state carried) and a private method `#showWarnings(codes: string[]): void` called from the `TERMINAL_STATE`
  handler with `state.warnings ?? []`. For each code in the list that is a value of `TERMINAL_WARNINGS` and not in
  `#shownWarnings` it calls `ui.notifications.warn(game.i18n.localize('WIRETAP.Terminal.Warning.' + code))`, in list
  order; it then replaces `#shownWarnings` with the known codes of this list. Unknown codes are skipped and never
  stored. A reconnect of the same page does not clear `#shownWarnings` (the next state decides); a reloaded page has a
  fresh connection object, so it shows the codes once more.
- Test helper (`tests/unit/sidecarPty.test.js`, module level, before the new describe; Task 8 reuses it):
  `createWiredManager(options)` returns `{ io, manager, handlers, child, socket, spawn }` for a manager over a fake
  spawner with `mcpPort: 31417`, `writeConfig: () => '/tmp/mcp-31417.json'`, `ensureSkillsDir: () =>
  '/tmp/.wiretap/skills-31417'`, `writeSettings: () => '/tmp/claude-settings-31417.json'`, overridden by `options`;
  `stateCalls(io)` returns the payloads of the `TERMINAL_STATE` calls of `io.emit` in order; `throwMockError(): never`
  throws `new Error('MOCK_ERR')` (a named function, so the cases stay one line each).

**Heavy run (Step 7): waits for the owner's go-ahead.** A Foundry login, a sidecar and a real `claude` together can drop
the owner's VPN. Do not start Step 7 until the dispatch brief says the owner has given the go-ahead. Without it, finish
Steps 1 to 6 and report DONE_PENDING_E2E, naming Step 7 as the part still waiting.

- [ ] **Step 1: Write the tests (they fail first).** In `tests/unit/terminalWarnings.test.js` (imports `lang` from
      `'../../lang/en.json'` and `TERMINAL_WARNINGS` from `'$shared/protocol.js'`):

```js
it('lists the four launch warning codes with their wire values', () => {
   expect(TERMINAL_WARNINGS).toEqual({
      UNWIRED_COMMAND: 'unwired-command',
      UNWIRED_PATH: 'unwired-path',
      UNWIRED_WRITE: 'unwired-write',
      CWD_MISSING: 'cwd-missing',
   });
   expect(Object.isFrozen(TERMINAL_WARNINGS)).toBe(true);
});
it.each(Object.values(TERMINAL_WARNINGS))('has a non-empty English text for %s', (code) => {
   expect(typeof lang.WIRETAP.Terminal.Warning[code]).toBe('string');
   expect(lang.WIRETAP.Terminal.Warning[code].length).toBeGreaterThan(0);
});
it('has a text for no code the protocol does not list', () => {
   expect(Object.keys(lang.WIRETAP.Terminal.Warning).sort()).toEqual(Object.values(TERMINAL_WARNINGS).sort());
});
```

      In `tests/unit/sidecarPty.test.js` add the helpers above and (the file's existing `warnSpy` pattern: spy on
      `console.warn` and `console.error` with `mockImplementation(() => {})` in `beforeEach`, `vi.restoreAllMocks()` in
      `afterEach`). The tests use the code strings as literals, not `TERMINAL_WARNINGS`, so they fail for the right
      reason before the constant exists:

```js
it.each([
   ['a command line Wiretap does not wire', 'claude --model "x"', {}, 'unwired-command'],
   ['an unquotable MCP config path', 'claude', { writeConfig: () => 'C:/mock"dir/mcp.json' }, 'unwired-path'],
   ['an MCP config write that throws', 'claude', { writeConfig: throwMockError }, 'unwired-write'],
])('sends the launch state with the warning for %s', (title, command, options, code) => {
   const { io, handlers } = createWiredManager(options);
   handlers[TERMINAL_LAUNCH]({ command, cols: 80, rows: 24 });
   expect(io.emit).toHaveBeenCalledWith(TERMINAL_STATE, {
      running: true,
      claude: true,
      cols: 80,
      rows: 24,
      warnings: [code],
   });
});

it('sends the same warnings in the state of a socket that attaches later', () => {
   // launch 'claude --model "x"'; a second socket { emit: vi.fn(), on: vi.fn() } passed to manager.handleConnection:
   // second.emit toHaveBeenCalledWith(TERMINAL_STATE, { running: true, claude: true, cols: 80, rows: 24,
   //   warnings: ['unwired-command'] }).
});

it('drops the warnings when the PTY exits', () => {
   // launch 'claude --model "x"'; child.onExit.mock.calls[0][0]({ exitCode: 0, signal: 0 });
   // io.emit toHaveBeenLastCalledWith(TERMINAL_STATE, { running: false, claude: false });
   // a socket that attaches afterwards gets a state that toEqual { running: false, claude: false, cols: 80, rows: 24 }
   // and does not have the property 'warnings' (expect(state).not.toHaveProperty('warnings')).
});

it('does not carry a warning into the next launch', () => {
   // launch 'claude --model "x"', exit it, io.emit.mockClear(), launch 'claude' (wired): the one state call
   // (stateCalls(io)[0]) toEqual { running: true, claude: true, cols: 80, rows: 24 } and has no 'warnings' property.
});

it.each([
   ['a wired claude', 'claude', {}],
   ['a command that is not claude', 'node tests/e2e/marker.js', {}],
   ['no MCP port', 'claude --model "x"', { mcpPort: undefined }],
   ['a skill folder that cannot be created', 'claude', { ensureSkillsDir: throwMockError }],
   ['a settings file that cannot be written', 'claude', { writeSettings: throwMockError }],
   ['a command that passes its own --settings', 'claude --settings x', {}],
])('sends a launch state with no warnings property for %s', (title, command, options) => {
   // launch; expect(stateCalls(io)[0]).not.toHaveProperty('warnings') (these guards pass before the change).
});

it('puts no command text, path or error text on the wire', () => {
   // a writeConfig that throws new Error('MOCK_ERR at C:/mock/path') (a named function); launch
   // 'claude --token MOCK_SECRET' (an allowlisted command, so it reaches the write); attach a second socket;
   // JSON.stringify of every io.emit and socket.emit call contains none of 'MOCK_SECRET', 'MOCK_ERR',
   // 'C:/mock/path'.
});
```

      In `tests/unit/TerminalConnection.test.js` import `vi, beforeEach, afterEach` from vitest, and add a describe
      "TerminalConnection launch warnings" with `beforeEach` `vi.spyOn(ui.notifications, 'warn').mockImplementation(()
      => {})` (`tests/setup.js` mocks `ui`; `game.i18n.localize` returns its key), `afterEach` `vi.restoreAllMocks()`,
      and a helper `warned()` returning `warn.mock.calls.map(([text]) => text)`. Each test builds a connection with
      `makeFakeSocket`, calls `connect` and `fire('connect')`, and fires `'terminal:state'` with `{ running: true,
      claude: true, cols: 80, rows: 24, warnings: [...] }`:

```js
it('shows one warning per code, in the order sent', () => {
   // warnings ['unwired-command', 'cwd-missing'] -> warned() toEqual
   // ['WIRETAP.Terminal.Warning.unwired-command', 'WIRETAP.Terminal.Warning.cwd-missing'].
});
it('shows nothing for a state without warnings', () => {});
it('does not show a code again while the next state still carries it', () => {
   // the same state twice -> warned() has length 1.
});
it('shows a code again once a state without it has arrived', () => {
   // state with 'unwired-path', then { running: false, claude: false }, then the first state again -> length 2.
});
it('shows only the codes the previous state did not carry', () => {
   // ['unwired-command'] then ['unwired-command', 'cwd-missing'] -> warned() toEqual [unwired-command key,
   // cwd-missing key].
});
it('ignores a code it does not know', () => {
   // ['mock-unknown'] -> no call; ['mock-unknown', 'cwd-missing'] on a fresh connection -> only the cwd-missing key.
});
it('does not show a code again after the same page reconnects', () => {
   // state with a code, fire('disconnect'), fire('connect'), the same state -> length 1.
});
it('shows the codes once more on a new page', () => {
   // a second TerminalConnection (a reloaded page) fed the same state -> warned() length 2 across both.
});
```

- [ ] **Step 2: Prove the tests fail without the change.** Run `npx vitest run tests/unit/terminalWarnings.test.js
      tests/unit/sidecarPty.test.js tests/unit/TerminalConnection.test.js`: every new test fails except the six "no
      warnings property" guards; note the failing and passing counts in the report. A new test that passes here is
      wrong; fix it.
- [ ] **Step 3: Implement** the interfaces above (protocol and lang first, then the sidecar, then the client). Update
      the JSDoc of `withMcpWiring` (it says it "logs why"; it now also returns a warning code), of `launch` and of the
      `TerminalState` typedef, and add the one-line variable comments the project rules require.
- [ ] **Step 4: Verify.**
  - `npx vitest run` on the three files of Step 2 plus `tests/unit/terminalPayloads.test.js
    tests/unit/terminalController.test.js tests/unit/mcpWiring.test.js tests/unit/TerminalConnection.onSocket.test.js
    tests/integration/terminal.test.js tests/integration/serverModes.test.js` passes (the existing exact-state tests at
    `sidecarPty.test.js` lines 655 to 673 still pass unchanged).
  - `npm run typecheck` (exit 0); `npx eslint shared src/bridge/TerminalConnection.svelte.js
    tests/unit/sidecarPty.test.js tests/unit/TerminalConnection.test.js tests/unit/terminalWarnings.test.js` (no output;
    `server/` is outside the eslint config, so `npm run typecheck` is its check).
- [ ] **Step 5: Docs and skills.** In `docs/TODO.md` remove the entry beginning "- [ ] Show a notice in the terminal
      stream when `claude` launches without the Wiretap tools". Skill `wiretap-sidecar`: create
      `references/terminal-launch.md` (title "Terminal launch: warnings, start folder, reattach") holding the four
      codes, the three cases that give a wiring warning, the rule that the list is set at launch, sent with every state
      of that PTY run and dropped on exit, and why the stream is not used (the measured clear and alternate screen); add
      a one-line pointer in `SKILL.md` (18,957 characters now: measure after) and fix any sentence in
      `references/answer-buttons.md` that says `withMcpWiring` returns a string. Skill `wiretap-client`: create
      `references/terminal-warnings.md` (the popup rule: per code, once per arrival, unknown codes ignored, lang key
      form, a reload shows them once more) and add a one-line pointer in `SKILL.md` (within 560 characters of the limit:
      measure after, and keep Task 8's additions in mind). Every `SKILL.md` stays under 20,000 characters.
- [ ] **Step 6: Commit** (`shared/protocol.js`, `server/terminal.ts`, `src/bridge/TerminalConnection.svelte.js`,
      `lang/en.json`, the three test files, `docs/TODO.md`): "feat: warn the GM in Foundry when claude starts without
      the Wiretap tools". Everything up to here needs no Foundry.
- [ ] **Step 7: HEAVY RUN, waits for the owner's go-ahead: show the warning popups end to end once.** Preconditions: the
      go-ahead is in the brief; the five ports are free; `where claude` finds Claude Code (if it does not, the reload
      part of A is skipped; say so). Write the scratch spec `tests/e2e/zz-scratch-warning.spec.js` on the model of
      `tests/e2e/autoWiring.spec.js` (`startWiringSidecar`, `openTab`, `stopSidecar`, `claudeInstalled`); the popup
      locator is `page.locator('#notifications li.notification', { hasText: 'the command line is not one Wiretap adds
      them to' })` (the form `tests/e2e/addonSkills.spec.js` uses). Test A: `openTab` with the command `claude
      --settings tests/e2e/claudeSettings.json --model "sonnet"` (the quote marks make the sidecar skip wiring), click
      the toggle, expect the locator to be visible within 1,000 ms and to have count 1; then, only when
      `claudeInstalled()` (the PTY must still run), `page.reload()`, wait for `game.ready`, click the Wiretap tab and
      expect the locator to have count 1 within 15,000 ms (a reload). Test C: `openTab` with `MARKER_CMD`, click the
      toggle, wait for `READY-MARK`, expect the locator to have count 0. Close the PTY in a `finally` with the probe
      call the neighbouring specs use. Run `npx playwright test tests/e2e/zz-scratch-warning.spec.js` once. Record in
      the report the pass or fail of A (and whether its reload part ran) and of C, and the popup text seen. If any
      fails, report BLOCKED with what was seen; a fix is a new commit with a unit test that pins it. Then trash the
      scratch spec, run `npm run build`, move every file in `dist/` other than `index.js`, `index.js.map` and
      `style.css` to the recycle bin with the `trash` command, and run `npm run check:release` (passes). No commit is
      needed when nothing else changed.

---

### Task 8: Terminal starting folder, the `terminalCwd` setting (design item 3)

**Implementer:** wiretap:wiretap-coder. **Review:** `buddy-checking` (the folder reaches a process spawn). **Skills
first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-sidecar`, `wiretap:wiretap-client`,
`wiretap:wiretap-build-test`.

**Request this fulfils:** the owner kept the backlog entry "Configurable terminal working directory (`terminalCwd`)".

**Design:** a client-scope String setting `terminalCwd`, default `''`, registered beside `terminalCommand` (client scope
because a path belongs to one machine, as the command does). The client sends `cwd` in the launch payload only when the
setting is not empty. The sidecar starts the PTY in it when it is an absolute path to an existing directory. Any other
string does not stop the launch: the PTY starts in `process.cwd()` and the launch's state carries the warning code
`cwd-missing` (Task 7), which the client shows as a Foundry popup; no path is echoed. A non-string `cwd` is refused like
a non-string command. The MCP config root does not change with the folder. The payload already chooses the command, so a
chosen folder adds no new power; the sidecar stays loopback only.

**Files:**
- Modify: `server/terminal.ts`; `shared/protocol.js` (the `TerminalLaunch` typedef gains `cwd`); `src/hooks/OnceInit.js`
  (beside `terminalCommand`, and the comment "The four client-scope terminal settings" becomes five);
  `src/hooks/OnceSetup.js` (`GM_SHOWN_CLIENT_SETTINGS` and its comment); `lang/en.json`;
  `src/bridge/TerminalConnection.svelte.js`; `src/components/Wiretap.svelte` (`toggle`, line 36);
  `src/components/TerminalToolbar.svelte` (line 26)
- Test: `tests/unit/sidecarPty.test.js`, `tests/unit/terminalPayloads.test.js`, `tests/unit/TerminalConnection.test.js`,
  `tests/unit/OnceInit.test.js`, `tests/unit/OnceSetup.test.js` (its `PER_CLIENT_KEYS`), `tests/unit/Wiretap.test.js`,
  `tests/unit/TerminalToolbar.test.js`, `tests/e2e/gmOnlyTab.spec.js` (its `PER_CLIENT_IDS` list and the title that says
  "four")
- Scratch, not committed: `tests/e2e/zz-scratch-cwd.spec.js`, `test/tmp/cwdMarker.js`

**Interfaces (names fixed):**
- Sidecar (`server/terminal.ts`): `LaunchPayload.cwd?: unknown`; `interface StartFolder { folder: string; found: boolean
  }`; `function startFolder(cwd: unknown): StartFolder` (module level) returns `{ folder: process.cwd(), found: true }`
  for `undefined`, `{ folder: cwd, found: true }` for a string that `path.isAbsolute` accepts and
  `fs.statSync(cwd).isDirectory()` confirms (a throw counts as not found), else `{ folder: process.cwd(), found: false
  }` (imports `statSync` from `node:fs` and `isAbsolute` from `node:path`). In `launch()`: right after the command
  check, and before `withMcpWiring` writes anything, a `cwd` that is neither `undefined` nor a string logs `Wiretap
  sidecar | terminal launch ignored: the payload cwd is not a string` with `console.warn` and launches nothing;
  otherwise the spawn option `cwd` is `folder`, and `TERMINAL_WARNINGS.CWD_MISSING` is appended to Task 7's
  `launchWarnings` (after the wiring warning, when both apply) when `found` is false. The MCP config root
  (`options.configRoot`) is unchanged. The `launch` JSDoc names the `cwd` rules.
- Protocol (`shared/protocol.js`): `TerminalLaunch` gains `@property {string} [cwd]`: the folder to start the PTY in;
  present only when the client's setting is not empty.
- Setting: `game.settings.register('wiretap', 'terminalCwd', { name: 'WIRETAP.Settings.TerminalCwd.Name', hint:
  'WIRETAP.Settings.TerminalCwd.Hint', scope: 'client', config: true, type: String, default: '' })` (multi-line). Lang:
  `WIRETAP.Settings.TerminalCwd.Name` "Terminal Starting Folder"; `...Hint` "Absolute path of the folder the terminal
  command starts in. Leave empty to start in the folder the sidecar was started in. If the folder is not found, the
  terminal starts there and shows a warning."
- `TerminalConnection`: `launch(command: string, cwd: string = ''): void` sends `{ command, cols, rows, scrollback }`
  plus `cwd` only when `cwd !== ''`; `restart(command: string, cwd: string = ''): void`; `#pendingRelaunch` holds `{
  command: string, cwd: string } | null` (update its JSDoc type) and the exit handler relaunches with both.
  `Wiretap.svelte` and `TerminalToolbar.svelte` pass `game.settings.get('wiretap', 'terminalCwd')` as the second
  argument.

**Heavy run (Step 6): waits for the owner's go-ahead.** A Foundry login and a sidecar together can drop the owner's VPN.
Do not start Step 6 until the dispatch brief says the owner has given the go-ahead. Without it, finish Steps 1 to 5 and
report DONE_PENDING_E2E, naming Step 6 as the part still waiting.

- [ ] **Step 1: Write the tests (they fail first).** The sidecar tests go in `tests/unit/sidecarPty.test.js` in a new
      describe "terminal start folder" that reuses Task 7's `createWiredManager` and `stateCalls` and the file's
      `SCRATCH_ROOT`. Module constants for it (typed, one-line comments): `TESTS_DIR` =
      `path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')` (an absolute existing folder), `THIS_FILE` =
      `fileURLToPath(import.meta.url)` (an existing file), `MISSING_DIR` = `path.join(SCRATCH_ROOT,
      'mock-missing-folder')` (never created). The spawn option is `spawn.mock.calls[0][2].cwd`. Spy on `console.warn`
      and `console.error` as the neighbouring describes do.

```js
it('starts the PTY in an absolute existing folder the launch names, with no warning', () => {
   // launch { command: 'node x.js', cols: 80, rows: 24, cwd: TESTS_DIR } -> spawn option cwd toBe(TESTS_DIR);
   // expect(stateCalls(io)[0]).not.toHaveProperty('warnings').
});
it.each([
   ['a relative path', 'tests'],
   ['a file', THIS_FILE],
   ['a missing folder', MISSING_DIR],
   ['an empty string', ''],
])('starts in the sidecar folder and warns cwd-missing for %s', (title, cwd) => {
   // launch { command: 'node x.js', cols: 80, rows: 24, cwd }; spawn option cwd toBe(process.cwd());
   // io.emit toHaveBeenCalledWith(TERMINAL_STATE, { running: true, claude: false, cols: 80, rows: 24,
   //   warnings: ['cwd-missing'] }).
});
it('puts no folder path on the wire', () => {
   // launch with cwd MISSING_DIR, attach a second socket: JSON.stringify of every io.emit and socket.emit call
   // does not contain MISSING_DIR (nor its forward-slash form).
});
it('starts in the sidecar folder with no warning when the launch sends no cwd', () => {
   // spawn option cwd toBe(process.cwd()); stateCalls(io)[0] has no 'warnings' property.
});
it('lists the wiring warning first and cwd-missing second', () => {
   // launch 'claude --model "x"' with cwd MISSING_DIR -> warnings toEqual ['unwired-command', 'cwd-missing'].
});
it('keeps cwd-missing in the state of a socket that attaches later and drops it on exit', () => {
   // reattach state has warnings ['cwd-missing']; after child.onExit.mock.calls[0][0]({ exitCode: 0, signal: 0 })
   // a new socket's state has no 'warnings' property.
});
it('keeps the MCP config root when a folder is named', () => {
   // writeConfig = vi.fn(() => '/tmp/mcp-31417.json'), configRoot SCRATCH_ROOT; launch 'claude' once with cwd
   // TESTS_DIR and once (new manager) without: writeConfig toHaveBeenCalledWith(31417, SCRATCH_ROOT) both times.
});
it.each([[7], [true], [{}], [['a']], [null]])('launches nothing and writes no config for a cwd of %j', (cwd) => {
   // launch { command: 'claude', cols: 80, rows: 24, cwd }: spawn and writeConfig not called; console.warn
   // toHaveBeenCalledWith('Wiretap sidecar | terminal launch ignored: the payload cwd is not a string').
});
```

      In `tests/unit/terminalPayloads.test.js` add under "launch size" a describe "launch cwd": the same five non-string
      values as a table: `handlers[TERMINAL_LAUNCH]({ command: 'x', cwd })` does not throw, `spawn` is not called and
      `warnSpy` is called once with the message above. In `tests/unit/TerminalConnection.test.js`:

```js
it('sends cwd with the launch only when it is not empty', () => {
   // launch('claude', 'C:/mock/dir') -> the TERMINAL_LAUNCH payload toEqual { command: 'claude', cols: 80, rows: 24,
   //   scrollback: TERMINAL_SCROLLBACK_DEFAULT, cwd: 'C:/mock/dir' };
   // launch('claude') and launch('claude', '') -> the payload has no 'cwd' key (expect(payload).not.toHaveProperty).
});
it('keeps the folder for the relaunch of a restart', () => {
   // running state fired; restart('claude', 'C:/mock/dir'); fire('terminal:exit', { code: 0 }); the TERMINAL_LAUNCH
   // payload sent then has cwd 'C:/mock/dir'.
});
it('restarts a stopped terminal with the folder at once', () => {
   // not running: restart('claude', 'C:/mock/dir') sends a TERMINAL_LAUNCH payload with cwd 'C:/mock/dir'.
});
```

      `tests/unit/OnceInit.test.js`: "registers terminalCwd as a client String setting with an empty default shown in
      Configure Settings" (read the registration the way the test at line 65 reads `serverUrl`'s: `scope` `'client'`,
      `config` true, `type` `String`, `default` `''`, `name` `'WIRETAP.Settings.TerminalCwd.Name'`, `hint`
      `'WIRETAP.Settings.TerminalCwd.Hint'`; and `lang.WIRETAP.Settings.TerminalCwd.Name` and `.Hint` are non-empty
      strings). `tests/unit/OnceSetup.test.js` and `tests/e2e/gmOnlyTab.spec.js`: add `terminalCwd` to `PER_CLIENT_KEYS`
      and `'wiretap.terminalCwd'` to `PER_CLIENT_IDS` (the existing hide-from-player tests then cover it) and change the
      e2e title "the four per-client Wiretap settings" to "five". `tests/unit/Wiretap.test.js`: "clicking Launch passes
      the terminal command and the terminal folder settings" (set `connection.status` to `'connected'`;
      `vi.spyOn(game.settings, 'get')` answers `'mock-command'` for `terminalCommand`, `'C:/mock/dir'` for `terminalCwd`
      and the original value for any other key; `vi.spyOn(connection, 'launch')` with an empty implementation; click the
      `WIRETAP.Launch` button; `toHaveBeenCalledWith('mock-command', 'C:/mock/dir')`; restore the spies).
      `tests/unit/TerminalToolbar.test.js`: the same for Restart and `connection.restart`.
- [ ] **Step 2: Prove the new tests fail without the change.** Run `npx vitest run tests/unit/sidecarPty.test.js
      tests/unit/terminalPayloads.test.js tests/unit/TerminalConnection.test.js tests/unit/OnceInit.test.js
      tests/unit/OnceSetup.test.js tests/unit/Wiretap.test.js tests/unit/TerminalToolbar.test.js`: every new test fails
      except the one with no `cwd` and the existing launch payload test (TerminalConnection, line 143), which guard
      existing behaviour; note the failing and passing counts. The `OnceSetup` test fails because the source list lacks
      `terminalCwd`.
- [ ] **Step 3: Implement** the interfaces above (the setting and lang first, then the client, then the sidecar). Update
      the JSDoc of `launch` (sidecar and client), of `restart`, and the comments in `OnceInit.js` and `OnceSetup.js`
      that count the client settings.
- [ ] **Step 4: Verify.**
  - `npx vitest run` on the Step 2 files plus `tests/unit/terminalSettings.test.js tests/unit/terminalWarnings.test.js
    tests/integration/terminal.test.js tests/integration/terminalConnectionDrop.test.js
    tests/unit/TerminalConnection.onSocket.test.js` passes.
  - `npm run typecheck` (exit 0); `npx eslint src/hooks src/bridge/TerminalConnection.svelte.js
    src/components/Wiretap.svelte src/components/TerminalToolbar.svelte` and the changed test files (including
    `tests/e2e/gmOnlyTab.spec.js`), `npx stylelint "src/components/*.svelte"` (no output).
- [ ] **Step 5: Docs, skills and commit.** In `docs/TODO.md` remove the entry beginning "- [ ] Configurable terminal
      working directory" (when the last entry under "Carried-over cleanups" goes, the heading goes too; Task 9's entry
      is still there, so it stays). Skills: `wiretap-client` (`SKILL.md` lines near 22 and 25: the client settings list
      and the launch call; within 560 characters of the limit, so put detail in `references/terminal-warnings.md`, from
      Task 7, and measure), `wiretap-sidecar` (`references/terminal-launch.md` from Task 7: the start folder rule, the
      `cwd-missing` fallback, the non-string refusal; and the launch payload line in `SKILL.md` near 79 if it lists
      payload fields), `wiretap-build-test` (the per-client key list of `gmOnlyTab.spec.js` if a reference names it).
      The README is updated in Task 10. Commit (the changed source, test and doc files): "feat: add the terminalCwd
      setting for the terminal's starting folder". Everything up to here needs no Foundry.
- [ ] **Step 6: HEAVY RUN, waits for the owner's go-ahead: show the start folder end to end once.** Preconditions: the
      go-ahead is in the brief; the five ports are free. Write `test/tmp/cwdMarker.js` (prints `CWD=` plus
      `process.cwd()` on one line, then a dot every 300 ms) and the scratch spec `tests/e2e/zz-scratch-cwd.spec.js` on
      the model of `tests/e2e/terminal.spec.js` (`startSidecar`, `openTab` with the command `node <absolute path of
      test/tmp/cwdMarker.js>`: absolute, because the command runs inside the chosen folder). For each of four values of
      `terminalCwd` set with `game.settings.set('wiretap', 'terminalCwd', value)` (the absolute path of this
      repository's `tests` folder; a missing absolute path under `test/tmp`; the relative `tests`; empty): clear the
      notifications (`ui.notifications.clear()`), click Launch, read `#sidebar section.wiretap .xterm-rows` with line
      breaks removed and backslashes turned into slashes, count `page.locator('#notifications li.notification', {
      hasText: 'The terminal folder was not found' })`, log both, close the terminal. Run `npx playwright test
      tests/e2e/zz-scratch-cwd.spec.js tests/e2e/gmOnlyTab.spec.js` once (one run: the second file checks the per-client
      setting list). Expected, recorded in the report: the first value shows `CWD=` the `tests` folder and 0 popups; the
      next two show `CWD=` the repository root and 1 popup; the empty one shows the repository root and 0 popups;
      `gmOnlyTab.spec.js` passes. If any differs, report BLOCKED with what was seen; a fix is a new commit with a unit
      test that pins it. Then trash both scratch files, run `npm run build`, move every file in `dist/` other than
      `index.js`, `index.js.map` and `style.css` to the recycle bin with the `trash` command, and run `npm run
      check:release` (passes). No commit is needed when nothing else changed.

---

### Task 9: Terminal repaint after a reload, measure first (design item 4)

**Implementer:** wiretap:wiretap-coder. **Skills first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-sidecar`,
`wiretap:wiretap-build-test`.

**Request this fulfils:** the owner kept the backlog entry on reattach fidelity for full-screen programs: a reattach
replays a cut-off slice of the scrollback, which can leave Claude Code garbled until it redraws; force a repaint on
reconnect (resize nudge) and cover reattach-after-reload and resize reflow in e2e. The design makes the fix conditional:
measure first, and build the fix only if the screen comes back garbled.

**Today:** `handleConnection` in `server/terminal.ts` sends `TERMINAL_STATE` and then, if a PTY runs and the scrollback
is not empty, one `TERMINAL_DATA` with the last `scrollbackLimit` characters, which can start inside a full-screen
program's drawing. The reloaded page's terminal view mounts at xterm's 80x24 and its fit step may then send a resize to
the PTY (Claude then redraws by itself); the measurement shows whether that already hides the problem.

**Files (only if the fix is built):**
- Modify: `server/terminal.ts`
- Create: `tests/e2e/sizeMarker.js`, `tests/e2e/terminalReattach.spec.js`
- Test: `tests/unit/sidecarPty.test.js`
- Scratch, not committed: `tests/e2e/zz-scratch-reattach.spec.js`

- [ ] **Step 1: Measure (no product code changes in this step).** Preconditions: the five ports are free; `where claude`
      finds Claude Code (if not, stop with BLOCKED). Write the scratch spec on the model of
      `tests/e2e/autoWiring.spec.js` (`startWiringSidecar`, `openTab` with its `LAUNCH_COMMAND` `claude --settings
      tests/e2e/claudeSettings.json`, `stopSidecar`). Normalize a screen as: the `#sidebar section.wiretap .xterm-rows`
      innerText split into lines, each trimmed at the end, empty lines dropped. Scenario A: launch, wait until the text
      contains `Claude Code` (30,000 ms: a process starting), take screen A0, `page.reload()`, wait for `game.ready`,
      click the Wiretap tab, wait until the text contains `Claude Code` (15,000 ms: a reload), then take screens every
      500 ms until two in a row are equal (at most 10 s) as A1. Scenario B: set the world setting `terminalScrollback`
      to 4096 (`game.settings.set('wiretap', 'terminalScrollback', 4096)`), launch, type 200 characters into the
      terminal (focus the xterm textarea, `page.keyboard.type`) so Claude redraws its input box more than 4,096
      characters of output, take B0, reload as above, take B1. Run each scenario three times. Save a screenshot of the
      terminal element before and after each reload under `test/tmp/`. Run `npx playwright test
      tests/e2e/zz-scratch-reattach.spec.js`. Look at one before and one after screenshot with the Read tool.
      **Verdict:** garbled if A0 differs from A1 or B0 differs from B1 in any of the three runs (record the first five
      differing lines); not garbled if all six pairs are equal and the screenshots look the same.
- [ ] **Step 2: Decide.** If not garbled: trash the scratch files, remove the entry in `docs/TODO.md` beginning "- [ ]
      Reattach fidelity for full-screen TUIs" (when the last entry under "Carried-over cleanups" goes, the heading goes
      too), update nothing else, and commit with a message whose body records the scenarios, the six pairs and the
      verdict (Task 10 copies it into `docs/PROGRESS.md`); also say in the report that the entry's e2e coverage
      (reattach after a reload, resize reflow) was dropped with it, as the design says. Then stop: Steps 3 to 8 are not
      done. If garbled: continue.
- [ ] **Step 3: Implement the nudge** in `server/terminal.ts`. Names fixed: `export const REPAINT_NUDGE_DELAY_MS:
      number` (a value from Step 4); inside `createTerminalManager`, `function scheduleRepaintNudge(child: pty.IPty):
      void` which calls `child.resize(size.cols + 1, size.rows)` at once and, after `REPAINT_NUDGE_DELAY_MS`,
      `child.resize(size.cols, size.rows)` with the `size` the clients last set, only if `term === child` still.
      `handleConnection` calls it after the replay emit whenever `term` is running (also when the scrollback is empty).
      The timer handle is cleared in `dispose()` and in the `onExit` handler. Comments: the program repaints on the size
      change; other attached clients reflow once.
- [ ] **Step 4: Measure the delay.** Run the Step 1 scenarios against the fix with `REPAINT_NUDGE_DELAY_MS` at 50, 100,
      200 and 400 in turn, three runs each. Keep the smallest value where all six pairs of all three runs are equal. If
      none is, stop with BLOCKED and report the recorded differences. Set the constant, trash the scratch spec.
- [ ] **Step 5: Write the unit tests** in `tests/unit/sidecarPty.test.js` (fake timers: `vi.useFakeTimers()`; the fake
      child has `resize: vi.fn()` and an `onExit` mock whose callback you capture):

```js
it('widens the PTY by one column after the replay of a reattach and restores it after the delay', () => {
   // launch cols 100 rows 30; a second socket attaches: its TERMINAL_DATA replay is emitted first, then
   // child.resize toHaveBeenCalledWith(101, 30) (compare mock.invocationCallOrder);
   // vi.advanceTimersByTime(REPAINT_NUDGE_DELAY_MS) -> last child.resize call is (100, 30).
});
it('sends no resize on a connection while no PTY runs', () => {});
it('restores the size a client set during the delay, not the size at the reattach', () => {
   // a TERMINAL_RESIZE handler call (120, 40) during the delay; after the delay the last resize is (120, 40).
});
it('does not resize a PTY that ended during the delay', () => {
   // call the captured onExit callback, advance the timers: no resize after the exit.
});
```

  Run them without the change (`git stash push server/terminal.ts`, the tests fail, `git stash pop`) and with it.
- [ ] **Step 6: Write the e2e fixture and spec.** `tests/e2e/sizeMarker.js` (committed, no nested quotes in its
      command): prints `READY-MARK` on its own line, then `SIZE <cols>x<rows>` on its own line from
      `process.stdout.columns` and `process.stdout.rows` at start and on every `'resize'` event of `process.stdout`, and
      keeps the process alive. `tests/e2e/terminalReattach.spec.js` (own sidecar through `startSidecar`, command `node
      tests/e2e/sizeMarker.js`): "a reload shows the running terminal's output again" (launch, see `READY-MARK`,
      `page.reload()`, wait for `game.ready`, open the tab, `#sidebar section.wiretap .xterm-rows` contains `READY-MARK`
      within 15,000 ms: a reload); "a reattach widens the PTY by one column and restores it" (read the first `SIZE
      <c>x<r>`, reload, the rows then contain `SIZE <c+1>x<r>` and, within 1,000 ms after that, the last `SIZE` line is
      `<c>x<r>` again); "a resize of the page resizes the PTY" (`page.setViewportSize` narrower; within 1,000 ms a
      `SIZE` line with fewer columns than the first appears). Run `npx playwright test
      tests/e2e/terminalReattach.spec.js` (Foundry port 30000 and sidecar ports free, run alone) until it passes twice
      in a row; a wait over 1,000 ms inside the loaded page is a defect to fix, not a limit to raise.
- [ ] **Step 7: Verify.** `npx vitest run tests/unit/sidecarPty.test.js tests/unit/terminalPayloads.test.js
      tests/integration/terminal.test.js` passes; `npm run typecheck` (exit 0); `npx eslint
      tests/unit/sidecarPty.test.js tests/e2e/sizeMarker.js tests/e2e/terminalReattach.spec.js` (no output); the
      after-e2e rebuild and `npm run check:release` (Global Constraints).
- [ ] **Step 8: Docs and skills, commit.** Remove the `docs/TODO.md` entry beginning "- [ ] Reattach fidelity for
      full-screen TUIs" (and its emptied heading). Skills: `wiretap-sidecar` `references/terminal-launch.md` (the nudge,
      the delay value and why, that other clients reflow once), `wiretap-build-test` (`references/test-layout.md`:
      `sizeMarker.js` and `terminalReattach.spec.js`). Commit the source, tests, fixture, spec and docs; the commit body
      records the measurement before the fix, the chosen delay and the runs behind it: "feat: repaint a full-screen
      terminal program after a reattach".

---

### Task 10: Milestone docs and final checks

**Implementer:** wiretap:wiretap-coder. **Skills first:** `wiretap:wiretap-codebase-core`.

**Request this fulfils:** the design's "Docs and skills" section: the last task records the work in `docs/PROGRESS.md`,
the README (the `terminalCwd` setting, the `destructive` field for plugin authors) and every `wiretap-*` skill whose
files changed.

**Files:**
- Modify: `docs/PROGRESS.md`, `README.md`, `docs/README.md`, `docs/TODO.md` (final check only)

- [ ] **Step 1: README.** (a) Line near 65 and lines near 1528 to 1529: the per-client terminal settings are now five
      (sidecar URL, terminal command, terminal folder, theme, font size) and a player's Configure Settings hides the
      first five; fix the counts and the lists. (b) Settings section (line near 1528): add a short entry for
      `terminalCwd`: client scope, an absolute folder path, empty means the sidecar's folder, a folder that is not found
      starts the terminal in the sidecar's folder and shows a warning popup. (c) Plugin tool documentation: the
      definition shape near line 240 gains `destructive?`; the sentence near line 244 gains: `destructive` may only be
      `false`, only on a script with `mutates: true`, and the sidecar then lists the tool with `destructiveHint: false`
      beside `readOnlyHint: false` (a hint for MCP clients; no gate or approval reads it); the field list near lines 876
      to 881 gains a `destructive` row in the same format; the refusal list near line 950 gains `destructive may only be
      false` and `destructive: false needs mutates: true`. Re-wrap to 120 columns.
- [ ] **Step 2: PROGRESS.** Read the commits of this branch (`git log --format="%h %s%n%b" d229564..HEAD`, which
      includes the bodies written by Tasks 1 to 9) and the section "Terminal buttons status" of `docs/PROGRESS.md` for
      the form. Add one row to the "Milestone completion" table and one section "Backlog fixes status" after "Terminal
      buttons status" holding: the nine items and what each did, in one line each; the measured reattach result and
      delay from Task 9's commit body (or that the screen did not garble); the full-suite counts reported by Tasks 5 and
      6; the decisions made (the Foundry popup instead of a terminal-stream line, because the launch clears the terminal
      and Claude Code switches to the alternate screen; the neutral skip phrase of the `unwired-command` warning; the
      string-only Folder type check; the `terminalCwd` fallback with the `cwd-missing` warning; the dropped e2e coverage
      if Task 9 found no garble). Work history goes only here; `docs/PLAN.md` is not touched.
- [ ] **Step 3: docs index and TODO.** Add this plan and the design to the `plans/` and `specs/` rows of
      `docs/README.md` the way the neighbouring entries are named. Grep `docs/TODO.md` for the nine finished entries
      (the `APPROVAL_ASK_CAUSES`, Folder types, status badge, power reasons, `bridge:registry` acks, `destructiveHint`,
      `claude` launching without the tools, `terminalCwd` and reattach entries): none may remain, and no heading may be
      left empty.
- [ ] **Step 4: Skill sizes.** For every `SKILL.md` under
      `C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/` measure the characters (`(Get-Content -Raw
      -Encoding UTF8 '<path>').Length`): all under 20,000. List the skills whose files changed on this branch (`git diff
      --stat d229564..HEAD`) and confirm each one's skill text describes the final state; fix any that Tasks 1 to 9 left
      stale.
- [ ] **Step 5: Final checks.** `npm run typecheck` (exit 0); `npx eslint shared src tests` and `npx stylelint
      "src/**/*.{css,svelte}"` (no output); `npm test` passes (report file and test counts); `graphify update .`; `npm
      run build` then `npm run check:release` passes. Do not run the full e2e suite.
- [ ] **Step 6: Commit** (`README.md`, `docs/PROGRESS.md`, `docs/README.md`, `docs/TODO.md`): "docs: backlog fixes in
      the README, progress and docs index".
