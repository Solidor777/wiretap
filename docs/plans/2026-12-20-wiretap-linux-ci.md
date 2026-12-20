# Wiretap Linux CI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run the whole unit and integration suite, the type check, eslint, stylelint, the build and the release check
on Linux in GitHub Actions on every push to `main` and every pull request, on the Node version `package.json` states, so
the five POSIX file-mode assertions and the POSIX side of the sidecar run and stay checked.

**Architecture:** One workflow, `.github/workflows/ci.yml`, with one job on the fixed image `ubuntu-26.04` and Node at
the `engines` floor. CI and the owner run the same npm scripts; `npm run eslint` becomes a real gate
(`--max-warnings 0`) and eslint stops walking the two gitignored scratch folders (`test/`, `debug/`). The two mode
assertions hidden in an `if` move into their own `it.skipIf` tests, and the test port pool moves below both the Linux
and the Windows dynamic port ranges. The first run on GitHub is read before anything is built on it, and its failures
are fixed by a fixed triage rule until the job is green.

**Tech Stack:** GitHub Actions (`actions/checkout@v7`, `actions/setup-node@v7`), npm, vitest 4.1.8 (verbose reporter),
eslint 9 flat config, the `gh` CLI.

**Spec:** `docs/specs/2026-12-20-wiretap-linux-ci-design.md` (the owner delegated the design). The owner's own words for
this run: `C:/Users/emper/.claude/work/dispatcher-mode/user-words.md` (reviewers receive both).

**Test order (project testing rule).** New behaviour is run once end to end, with its output saved under `debug/dumps/`,
before its tests are written. Here the new behaviour is the CI job itself: Task 2 pushes it and saves the first run's
log and runner facts as a reading with no verdict and no fixes. Tasks 3 and 4 then change the tests, and Task 5 triages
the runs until green and proves from the verbose log that the five mode tests ran. The owner is away; the controller
shows the saved dumps at the owner's return.

## Controller rulings (2026-12-20)

- The CI work runs on its own branch `linux-ci` cut from `main` after earlier work is merged; Task 2's draft pull
  request is `linux-ci` to `main`, never another work branch.
- The port-pool test keeps the added `PORT_POOL_LAST < 32768` bound so it fails before the move.

## Global Constraints

Every task's requirements include these.

- Repository `C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap`, branch `dispatcher-mode` (already checked
  out; do not switch branches). Use absolute paths in commands. Another session commits to the same branch: stage only
  the files your task names.
- **Node floor (one value, used everywhere below):** `NODE_FLOOR` = `22.12.0`, `NODE_RANGE` = `^22.12.0 || >=24.0.0`.
  The release design (`docs/specs/2026-12-20-wiretap-release-design.md`) may raise them to `22.18.0` and
  `^22.18.0 || >=24.0.0` after its type-stripping measurement. Before dispatching Task 1 the controller reads the floor
  in `docs/specs/2026-12-20-wiretap-linux-ci-design.md` and, if it changed, edits these two values here and nowhere
  else. The `engines` floor and the workflow's `node-version` are always the same version and change in one commit.
- Load the named `wiretap:*` skills before reading the files a task touches (they describe the current code and nothing
  loads them by path).
- 120-column wrap (YAML too). Multi-line `{}` for every conditional scope. Objects with more than one property and
  arrays with more than one entry are multi-line.
- Every variable is typed (JSDoc `@type`) with a one-line comment; locals inside test bodies are exempt, test helpers
  and module constants are not. Every function has a JSDoc block with purpose, typed params and typed return.
- Comments state what the code does or why, in the present tense; no history, no task, plan or spec references.
- No backwards compatibility: nothing is published; no shims or aliases.
- No permanent file deletion in product code, tests, the workflow or commands: remove a file only through the recycle
  bin (`trash` with forward-slash paths, then check the path is gone).
- In a subagent, Bash commands with `grep`, `egrep`, `fgrep`, `sed` or a heredoc are blocked: use the Grep tool, Read
  with offset and limit, PowerShell `Select-String`, and Write then run a file.
- Lint: `npx eslint shared src tests` until Task 1 lands; from Task 1 on, `npm run eslint` (the CI gate: exit 0 and no
  output). `server/` and `scripts/` are ignored by eslint; `npm run typecheck` covers `server/`.
- Tests: `npx vitest run <files>` for the touched files plus the tests that read changed code (each task names them). No
  test asserts on a wall-clock duration (`tests/unit/noWallClockBounds.test.js`); test ports come from `reservePort()`
  of `tests/portPool.js` only; every wait inside a loaded e2e page is at most 1000 ms (exempt: boot, login, reload,
  build, scene canvas draws). No e2e runs in this plan.
- No time limit is raised and no `retry` is added to make a test pass; no test is skipped on Linux to make the job
  green; product code never reads `CI` or `GITHUB_ACTIONS`; no `eslint-disable` comment to pass the gate.
- No test code in the shipping build, no dynamic imports.
- The live Foundry server on port 30000 and the sidecar ports 31416-31419 are one-at-a-time; this plan starts neither.
- Commit each task once its checks pass, messages `build: ...`, `ci: ...`, `test: ...`, `fix: ...`, `docs: ...`, each
  ending with the two lines `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and
  `Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum`. Push only where a task says so (the owner
  allowed pushes for this run).
- Clock times in dump file names come from `date -u +%Y%m%dT%H%M%SZ` run in the same command, written below as `<UTC>`.

## Review Focus

The five conditions the design implies but no test of its own pins, most likely to bite first. Each has a check in the
task named.

- A pull request from a fork: the workflow must give it read access to the code and nothing else (Task 2, Step 2: no
  `secrets.`, no `pull_request_target`, `permissions` exactly `contents: read`).
- A scratch file in `debug/` or `test/tmp/` on the owner's machine: the owner's `npm run eslint` stays as green as CI's,
  and real source is still linted (Task 1, Step 5: `isPathIgnored` gives `true true false`).
- A `skipIf` condition that also skips on Linux: the green job would hide a mode test (Task 5, Step 4: each of the five
  names appears in the verbose log with `✓` and none with `↓`).
- On Windows the two split mode tests must report skipped, never passed (Task 4, Step 4: passed count unchanged, skipped
  count up by exactly 2).
- A Windows machine whose Hyper-V or WSL excluded port ranges cover a whole 300-port slice of 20000-29999:
  `reservePort` would throw "pool exhausted" (Task 3, Step 1 reads the owner's excluded ranges before the move).

## File Structure

- Modify `package.json`: `engines`, the `eslint` script. `package-lock.json`: its root entry's `engines` only, if npm
  writes it.
- Modify `eslint.config.js`: `'test/'` and `'debug/'` in `ignores`.
- Modify `src/components/terminalController.js`: the `paste` method's JSDoc description only.
- Create `.github/workflows/ci.yml`.
- Modify `tests/portPool.js`, `tests/unit/portPool.test.js`: the pool bounds and their test.
- Modify `tests/unit/backups.test.js`, `tests/unit/agentScripts.test.js`: the two split mode tests.
- Whatever product or test file a first-run failure points at (Task 5, by the triage rule).
- Docs: `docs/TODO.md`, `README.md`, `docs/POST_WORK_FINDINGS.md`, `docs/PROGRESS.md`, `docs/OPEN_BUGS.md` and
  `docs/CLOSED_BUGS.md` as needed; skills under `C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/`
  (outside the repository).
- Dumps (gitignored, kept for the owner): `debug/dumps/ci-first-run-<UTC>.log` and `.json`,
  `debug/dumps/excluded-ports-<UTC>.txt`, `debug/dumps/mode-tests-windows-{before,after}-<UTC>.txt`,
  `debug/dumps/ci-green-run-<UTC>.log` and `.json`, `debug/dumps/ci-green-attempt<N>-<UTC>.json`.

---

### Task 1: The Node floor and the eslint gate

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test`,
`wiretap:wiretap-client` (for the one JSDoc edit in `src/components/terminalController.js`).

The owner asked for the remaining backlog items to be closed and the module to be release ready; one item is running the
POSIX mode tests on Linux CI (spec `docs/specs/2026-12-20-wiretap-linux-ci-design.md`, sections "Node version", "eslint
as a gate" and "eslint skips local scratch folders"). This task makes the commands CI will run correct on the owner's
machine first: `package.json` states the Node versions Wiretap supports, any eslint warning fails `npm run eslint`, and
eslint stops walking two gitignored scratch folders. Why: CI and the owner must run the same command on the same files,
so neither can be green while the other is red; eslint does not read `.gitignore`, and `test/tmp/` (a new folder per
test, never removed) has made `eslint .` run for over ten minutes, while `debug/` holds local probe scripts that would
fail the owner's lint but do not exist on CI.

**Files:**
- Modify: `package.json` (new top-level `engines`; `scripts.eslint`), `package-lock.json` (root entry, only if npm
  writes `engines` there)
- Modify: `eslint.config.js` (the `ignores` array of the last config object)
- Modify: `src/components/terminalController.js` (the JSDoc block above `paste(text)`)

**Interfaces:**
- Produces: `npm run eslint` = `eslint . --max-warnings 0` (exit 1 on any warning); `engines.node` = `NODE_RANGE`.
  Task 2's workflow runs `npm run eslint` and uses `NODE_FLOOR`.

- [ ] **Step 1: Read the warnings the gate will meet (a reading, no fix yet)**

Run: `npx eslint . --ignore-pattern test/ --max-warnings 0` Expected: exit 1, listing the
`jsdoc/require-description-complete-sentence` warning on the `paste` block in `src/components/terminalController.js`
and, if `debug/dispatcher-live.mjs` still exists, two `jsdoc/informative-docs` warnings there. Any other warning: list
it in your report and fix it in Step 3 the same way (fix the code; never an `eslint-disable` comment, never a rule level
change).

- [ ] **Step 2: Add `engines` and the gate to `package.json`, and the two ignores to `eslint.config.js`**

`"engines": { "node": "<NODE_RANGE>" }` as a multi-line top-level object (the file's 3-space style). `scripts.eslint`
becomes `eslint . --max-warnings 0`; `eslint-fix` stays `eslint . --fix`. In `eslint.config.js` add `'test/'` and
`'debug/'` to the `ignores` list beside the existing entries. Rule levels stay as they are.

- [ ] **Step 3: Rewrite the `paste` description as complete sentences**

The sentence that starts "xterm brackets a paste only after ..." starts with a lowercase word, which the rule reads as a
sentence not starting with an uppercase character. Give it an uppercase first word ("The xterm terminal brackets a
paste only after ...") and re-wrap the whole paragraph to 120 columns. The meaning and the code do not change.

- [ ] **Step 4: Update the lock's root entry**

Run: `npm install --package-lock-only --ignore-scripts` then `git diff --stat package-lock.json`
Expected: either no change, or a change only inside the root `""` package entry adding the same `engines` object
(unverified whether npm writes it there). If the diff touches anything else, run `git restore package-lock.json`, leave
the lock unchanged and say so in your report.

- [ ] **Step 5: Verify the gate and the ignores**

Run: `npm run eslint`
Expected: exit 0, no warning lines, finishing in well under a minute (report the time you observed).

Run (one-off check, not a new file):

```bash
node --input-type=module -e "import { ESLint } from 'eslint'; const e = new ESLint(); console.log(await e.isPathIgnored('debug/x.mjs'), await e.isPathIgnored('test/tmp/x.js'), await e.isPathIgnored('tests/portPool.js'))"
```

Expected: `true true false`.

Run: `npm run stylelint` and `npm run typecheck`
Expected: both exit 0 (unchanged by this task; CI runs both).

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json eslint.config.js src/components/terminalController.js
git commit -m "build: state the Node floor and fail eslint on any warning" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

(Leave `package-lock.json` out of `git add` when Step 4 left it unchanged.)

---

### Task 2: The workflow, pushed, and the first run read

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test`.

The owner asked for the module to be release ready and for its remaining backlog items closed, including a Linux CI job
(spec `docs/specs/2026-12-20-wiretap-linux-ci-design.md`, section "The workflow file"). This task writes the workflow,
pushes the branch, opens the pull request that triggers it, and saves the first run's log as a reading. It changes
nothing in response to that run: the suite has never run on Linux, failures are expected, and they are classed and fixed
in a later task after the test changes land. The previous task made `npm run eslint` fail on any warning and set
`engines.node` to `NODE_RANGE`.

**Files:**
- Create: `.github/workflows/ci.yml`
- Scratch (gitignored): `debug/dumps/ci-first-run-<UTC>.log`, `debug/dumps/ci-first-run-<UTC>.json`

**Interfaces:**
- Consumes: `npm run eslint`, `npm run typecheck`, `npm run stylelint`, `npm test`, `npm run build`,
  `npm run check:release` (all in `package.json`), `NODE_FLOOR`.
- Produces: the workflow named `ci`, job `verify`; the open pull request from `dispatcher-mode` to `main` (every later
  push to the branch reruns the job); the first run's id and runner facts, in your report.

- [ ] **Step 1: Write `.github/workflows/ci.yml` exactly as the spec's block**

Copy the YAML block under "The workflow file" in the spec verbatim, with `node-version` set to `NODE_FLOOR`. Fixed
values: name `ci`; triggers `push` with `branches: [main]`, `pull_request`, `workflow_dispatch`;
`permissions: contents: read`; `concurrency` group `ci-${{ github.ref }}` with
`cancel-in-progress: ${{ github.event_name == 'pull_request' }}`; job `verify` on `runs-on: ubuntu-26.04`,
`timeout-minutes: 30`; steps in this order: `actions/checkout@v7`, `actions/setup-node@v7` with `node-version` and
`cache: npm`, "Runner facts" (`node --version`, `npm --version`, `nproc`, `umask`,
`cat /proc/sys/net/ipv4/ip_local_port_range`), `npm ci`, `npm run typecheck`, `npm run eslint`, `npm run stylelint`,
`npm test -- --reporter=verbose`, `npm run build`, `npm run check:release`. No `--ignore-scripts` (node-pty has no Linux
prebuilt binary and builds from source in `npm ci`), no `env` block, no other step. No comments in the file are needed;
if you add one, it follows the comment rules.

- [ ] **Step 2: Check the token scope**

Run (PowerShell): `Select-String -Path .github/workflows/ci.yml -Pattern 'secrets\.|pull_request_target|write'`
Expected: no output. And `Select-String -Path .github/workflows/ci.yml -Pattern '^permissions:' -Context 0,1` shows
exactly `permissions:` followed by `  contents: read`.

- [ ] **Step 3: Commit and push**

```bash
git add .github/workflows/ci.yml
git commit -m "ci: run the checks and the suite on Linux on the Node floor" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
git push -u origin dispatcher-mode
```

- [ ] **Step 4: Open the pull request that triggers the run**

A push to a branch other than `main` does not run the workflow; its pull request does. Run
`gh pr list --head dispatcher-mode --state open`. If it prints nothing, open a draft:

```bash
gh pr create --draft --base main --head dispatcher-mode --title "Close the remaining backlog items and make Wiretap release ready" --body "The work of the dispatcher-mode run: dispatcher mode, the remaining backlog items, Linux CI and release readiness.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

- [ ] **Step 5: Watch the first run to its end**

Run: `gh run list --workflow ci.yml --branch dispatcher-mode --limit 1 --json databaseId,headSha,status` (the
`headSha` must equal `git rev-parse HEAD`; wait a few seconds and repeat if the run is not listed yet), then
`gh run watch <id>`. If the watch outlives your tool's time limit, run the same command again; it resumes.
Expected: the run ends (success or failure; either is a valid reading). "Invalid workflow file" means Step 1 did not
copy the block exactly: fix the YAML, commit as `fix: ...`, push, and watch the new run.

- [ ] **Step 6: Save the reading**

```bash
gh run view <id> --log > debug/dumps/ci-first-run-<UTC>.log
gh run view <id> --json databaseId,headSha,conclusion,createdAt,updatedAt,jobs > debug/dumps/ci-first-run-<UTC>.json
```

If `--log` is empty for a failed run, use `--log-failed` instead and say so.

- [ ] **Step 7: Report the reading, with no verdict and no fix**

Report: the run id and URL; each step's outcome (from the JSON `jobs[0].steps`); the "Runner facts" values (Node, npm,
processor count, umask, dynamic port range); whether `npm ci` built node-pty (the `node-pty` install lines in the log);
the job's start-to-end duration (`jobs[0].startedAt` to `completedAt`); if the test step ran, vitest's summary lines
(files and tests passed, failed, skipped) and every failing test's file and name with the first line of its error; the
two dump paths. Do not change any file in response.

---

### Task 3: The test port pool below both dynamic ranges

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test`.

The owner asked for Linux CI as part of closing the backlog (spec `docs/specs/2026-12-20-wiretap-linux-ci-design.md`,
section "Test port pool below both dynamic ranges"). `tests/portPool.js` hands each vitest worker a slice of ports for
test servers. Its pool (32000-48999) was chosen below the Windows dynamic range (49152-65535), the range outbound
sockets draw from, so another worker's outgoing connection cannot take a port between the check and the real bind. The
Linux default dynamic range is 32768-60999 (Linux kernel documentation, networking/ip-sysctl,
`ip_local_port_range`), so on Linux most of the pool sits inside it: the exact race the pool exists to avoid. The pool
moves to 20000-29999, below both ranges and clear of Foundry's 30000 and the sidecar's 31416-31419. The move is made
whatever the CI runs show, because the race is documented, not guessed.

**Files:**
- Modify: `tests/portPool.js` (`PORT_POOL_FIRST`, `PORT_POOL_LAST` and their comments; `SLICE_SIZE` stays 300; the
  `reservePort` comment if it names a single range)
- Modify: `tests/unit/portPool.test.js` (the constants and the first test)
- Scratch (gitignored): `debug/dumps/excluded-ports-<UTC>.txt`

**Interfaces:**
- Produces: `PORT_POOL_FIRST = 20000`, `PORT_POOL_LAST = 29999` (exports of `tests/portPool.js`), 33 slices of 300
  ports. `reservePort(): Promise<number>` is unchanged.

- [ ] **Step 1: Read the owner machine's excluded port ranges (a reading)**

Run (PowerShell): `netsh interface ipv4 show excludedportrange protocol=tcp > debug/dumps/excluded-ports-<UTC>.txt` then
read the file. Expected: no excluded range covers a whole slice `[20000 + 300k, 20299 + 300k]` for any k from 0 to 32
(the spec infers that a partial overlap costs only a few probe retries, since `canBind` skips a port the OS holds). If a
range covers a whole slice, stop and report the range and the slice; do not pick another pool.

- [ ] **Step 2: Write the failing test**

In `tests/unit/portPool.test.js`, replace `EPHEMERAL_FIRST` with three typed, commented constants:

```js
/** @type {{ first: number, last: number }} The Linux default dynamic port range (`ip_local_port_range`). */
const LINUX_DYNAMIC = {
   first: 32768,
   last: 60999,
};
/** @type {{ first: number, last: number }} The Windows dynamic port range. */
const WINDOWS_DYNAMIC = {
   first: 49152,
   last: 65535,
};
/** @type {number[]} Fixed ports of the live Foundry server and the sidecar defaults. */
const FIXED_PORTS = [
   30000,
   31416,
   31417,
   31418,
   31419,
];
```

Rename the first test to `'hands out ports below both OS dynamic ranges and clear of the Foundry and sidecar ports'`.
Its assertions (20 reserved ports, as now):

```js
expect(PORT_POOL_LAST).toBeLessThan(LINUX_DYNAMIC.first);
expect(FIXED_PORTS.filter((port) => port >= PORT_POOL_FIRST && port <= PORT_POOL_LAST)).toEqual([]);
for (const port of ports) {
   expect(port).toBeGreaterThanOrEqual(PORT_POOL_FIRST);
   expect(port).toBeLessThanOrEqual(PORT_POOL_LAST);
   expect(port).toBeLessThan(LINUX_DYNAMIC.first);
   expect(port < WINDOWS_DYNAMIC.first || port > WINDOWS_DYNAMIC.last).toBe(true);
   expect(FIXED_PORTS).not.toContain(port);
}
```

The pool-bound assertion is what makes the test fail before the move: worker 1's slice of the old pool
(32300-32599) lies below 32768, so the per-port checks alone pass against the old pool. The other two tests stay.

- [ ] **Step 3: Run it to see it fail**

Run: `npx vitest run tests/unit/portPool.test.js`
Expected: FAIL in the renamed test: `expected 48999 to be less than 32768`.

- [ ] **Step 4: Move the pool in `tests/portPool.js`**

`PORT_POOL_FIRST` 20000, `PORT_POOL_LAST` 29999. Rewrite both constants' comments to name both ranges (Linux
32768-60999, Windows 49152-65535) and the fixed ports the pool stays clear of (Foundry 30000, sidecar 31416-31419). Fix
any other comment in the file that names only the Windows range.

- [ ] **Step 5: Run the pool test and the tests that read the pool**

Run:

```bash
npx vitest run tests/unit/portPool.test.js tests/unit/e2eSidecarStop.test.js tests/unit/contextBudget.test.js tests/integration
```

Expected: every test passes (`tests/integration/mcpHarness.js` and `tests/integration/mcpHttp.js` feed most integration
files, so the whole folder reads the pool). A `Test port pool exhausted` error means an excluded range Step 1 did not
show: stop and report. Then `npm run eslint`: exit 0, no output.

- [ ] **Step 6: Commit**

```bash
git add tests/portPool.js tests/unit/portPool.test.js
git commit -m "test: move the test port pool below the Linux and Windows dynamic ranges" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 4: The two hidden mode assertions as their own skipped-on-Windows tests

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test`,
`wiretap:wiretap-backups`, `wiretap:wiretap-agent-scripts`.

The owner asked for the POSIX mode assertions to run (spec `docs/specs/2026-12-20-wiretap-linux-ci-design.md`, section
"POSIX mode assertions report skipped on Windows"). Five tests assert that the sidecar writes owner-only files
(folders 0o700, files 0o600). Three already use `it.skipIf`. Two hide the assertion in an `if` inside a larger test,
so Windows reports a pass for a check it never made. Each moves into its own `it.skipIf` test, so Windows reports it
skipped and Linux CI reports it by name.

**Files:**
- Modify: `tests/unit/backups.test.js` (the `createFile` describe, the test near line 253 and its `if (!isWindows)`
  block near line 288)
- Modify: `tests/unit/agentScripts.test.js` (the `createAgentScriptStore` describe, the test near line 223 and its
  `if (process.platform !== 'win32')` block near line 236)
- Scratch (gitignored): `debug/dumps/mode-tests-windows-before-<UTC>.txt`,
  `debug/dumps/mode-tests-windows-after-<UTC>.txt`

**Interfaces:**
- Produces the five mode test names Task 5 looks for in the Linux log:
  1. `creates the directory 0o700 and the file 0o600` (`tests/unit/mcpConfigFile.test.js`, unchanged)
  2. `creates the default folder at 0o700` (`tests/unit/backups.test.js`, unchanged)
  3. `creates folders 0o700 and files 0o600` (`tests/unit/skillFolder.test.js`, unchanged)
  4. `creates the backup file at 0o600` (`tests/unit/backups.test.js`, new)
  5. `writes the store file at 0o600` (`tests/unit/agentScripts.test.js`, new)

- [ ] **Step 1: Record the Windows counts before the change (a reading)**

Run:
`npx vitest run tests/unit/backups.test.js tests/unit/agentScripts.test.js > debug/dumps/mode-tests-windows-before-<UTC>.txt`
Expected: all pass; note the `Tests` summary line (passed and skipped counts).

- [ ] **Step 2: Split the backup file test**

Remove the `if (!isWindows) { ... }` block from the test and rename it
`'creates the file exclusively with a blank header, then writes the header in place'`. Beside it, in the same
`describe('createFile')`, add `it.skipIf(isWindows)('creates the backup file at 0o600', async () => { ... })`: build the
fixture with the file's own `setup(...)` helper, `resolveFolder(undefined, '')`, `checkFolder(folder, true)`,
`await fixture.store.createFile(folder)` as the existing test does, close the writer, and assert

```js
expect(fs.statSync(writer.filePath).mode & 0o777).toBe(0o600);
```

- [ ] **Step 3: Split the agent script store test**

Remove the `if (process.platform !== 'win32') { ... }` block from
`'saves version 1 and writes the whole file with every entry field'` (its name stays). Beside it add
`it.skipIf(process.platform === 'win32')('writes the store file at 0o600', () => { ... })` that saves one entry with the
file's own `input()` helper on the shared `store`, then asserts

```js
expect(store.save(input()).ok).toBe(true);
expect(fs.statSync(store.file).mode & 0o777).toBe(0o600);
```

- [ ] **Step 4: Run them and compare the counts**

Run:
`npx vitest run tests/unit/backups.test.js tests/unit/agentScripts.test.js > debug/dumps/mode-tests-windows-after-<UTC>.txt`
Expected on Windows: no failure; the passed count equals Step 1's; the skipped count is Step 1's plus exactly 2; the
total is Step 1's plus 2. Then `npm run eslint`: exit 0, no output.

(Inferred, checked in the next task: on Linux each new test fails if the product stops passing its mode; this machine
cannot run that side.)

- [ ] **Step 5: Commit**

```bash
git add tests/unit/backups.test.js tests/unit/agentScripts.test.js
git commit -m "test: report the backup file and agent script store modes as their own tests" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 5: Triage the runs until green, prove the five mode tests ran, size the time limit

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test`, plus
the `wiretap:wiretap-*` skill that owns each file a failure points at (the core skill's subsystem map names it).

The owner asked for Linux CI and a release-ready module (spec `docs/specs/2026-12-20-wiretap-linux-ci-design.md`,
sections "Triage of the first run" and "Tests"). The workflow `.github/workflows/ci.yml` runs on every push to the open
pull request from `dispatcher-mode` to `main`. The first run's log and runner facts are in
`debug/dumps/ci-first-run-<UTC>.log` and `.json` (the controller gives the path and the facts). Since then the test
port pool moved to 20000-29999 and two mode assertions became their own tests. This task pushes, reads each run, fixes
each failure by the rule below until the job is green, proves from the verbose log that the five mode tests ran, and
sets the job's time limit from three green runs. Why the rule is strict: a green job that hides a test is worse than a
red one, so a failure is understood before anything changes, and nothing is skipped, retried or given more time to
turn green.

The controller splits this task when the first run shows several unrelated failures: one dispatch per failure class
below, each with this task's text and its own failures.

**Files:**
- Modify: whatever product or test file a failure points at; `.github/workflows/ci.yml` only for classes 4 and 6 and
  Step 6; `package.json` with the workflow only for class 5; `docs/OPEN_BUGS.md`, `docs/CLOSED_BUGS.md` for class 1
- Scratch (gitignored): `debug/dumps/ci-green-run-<UTC>.log`, `debug/dumps/ci-green-run-<UTC>.json`,
  `debug/dumps/ci-green-attempt<N>-<UTC>.json`

**Interfaces:**
- Consumes: the five mode test names (Task 4's Interfaces list), the workflow and its run commands (Task 2),
  `NODE_FLOOR` and `NODE_RANGE`.
- Produces: a green run on the branch head; the green run id and the three job durations, in your report.

The triage rule. Class each failure before changing anything; one commit per fix, message `fix: ...` or `test: ...`
naming the Linux cause.

1. **A real Linux bug in product code** (a wrong mode, a path-case mistake, a POSIX branch that never worked): fix the
   product code; the failing test is the proof. Log it in `docs/OPEN_BUGS.md` when found and move it to
   `docs/CLOSED_BUGS.md` when the fix is green.
2. **A test that assumes Windows** (CRLF in a compared file, a `\` path, a case-insensitive file name, a Windows-only
   command): make the test correct on both systems. Skip it on Linux only when the behaviour it checks exists only on
   Windows (for example ConPTY options), with `it.skipIf` and a comment that says why.
3. **Timing** (past its limit, a race): find the cause from "Runner facts" and the test's own measurements (slower
   runner, waiting on the wrong thing, two workers colliding). Raise a limit only with the measured reason written next
   to it, as the PowerShell limit in `tests/unit/SuperviseServer.test.js` is. No CI-only timeout, no `retry`.
4. **Install or network:** rerun once (`gh run rerun <id> --failed`) for a registry or network error; a missing node-gyp
   toolchain package gets an `apt-get install` step in the workflow before `npm ci`.
5. **The floor is too low** (a Node API or behaviour missing in `NODE_FLOOR`): rewrite the code to the floor's API when
   reasonable; otherwise move `engines.node` and the workflow's `node-version` together, in one commit, to the lowest
   version that has it, with the reason in the commit message, and report it (the release design shares this value).
6. **A restrictive umask:** if "Runner facts" shows a umask that strips group or other bits (for example `077`), a file
   created with no mode already comes out 0o600 and the mode tests prove nothing: the test step's `run` becomes
   `umask 022 && npm test -- --reporter=verbose`. No product or test change.

A failure that fits no class: stop and report it with the log lines.

- [ ] **Step 1: Push and watch**

Run: `git push`, then find the run for `git rev-parse HEAD` with
`gh run list --workflow ci.yml --branch dispatcher-mode --limit 1 --json databaseId,headSha,status` and
`gh run watch <id>` (rerun the watch if it outlives your tool's limit).
Expected: the run ends. Read failures with `gh run view <id> --log-failed`.

- [ ] **Step 2: Class and fix each failure**

For each failure: class it by the rule, fix it, run the affected test files locally on Windows
(`npx vitest run <files>`, all pass) and `npm run eslint` / `npm run typecheck` (exit 0), commit. A local
Windows run cannot show the Linux result; the next CI run does.

- [ ] **Step 3: Repeat Steps 1 and 2 until a run on the branch head is green**

If a fourth push still leaves a failure, or a fix makes a new failure in the same test, stop and report (the project's
stop-and-diagnose rule). Then save the green run:

```bash
gh run view <id> --log > debug/dumps/ci-green-run-<UTC>.log
gh run view <id> --json databaseId,headSha,conclusion,createdAt,updatedAt,jobs > debug/dumps/ci-green-run-<UTC>.json
```

- [ ] **Step 4: Prove the five mode tests ran on Linux**

Run (PowerShell), once per name from Task 4's list:
`Select-String -Path debug/dumps/ci-green-run-<UTC>.log -SimpleMatch -Pattern '<name>'` Expected: each name has a line
with vitest's pass mark `✓` (verbose reporter, `F_CHECK`), and no line for any of the five has the skip mark `↓`. Also
record vitest's `Test Files` and `Tests` summary lines. A mode test skipped or missing on Linux is a defect in its
`skipIf`: fix it and go back to Step 1.

- [ ] **Step 5: Two more green runs of the same commit**

Run `gh run rerun <id>` and watch it to its end; repeat once more. For attempts 2 and 3 save
`gh run view <id> --attempt <N> --json jobs > debug/dumps/ci-green-attempt<N>-<UTC>.json`. Expected: both green. A
failure here is a flaky test: class it (usually 3) and fix it by Step 2, then start this task's runs over from Step 1.

- [ ] **Step 6: Size the time limit**

From the three `jobs[0].startedAt` to `completedAt` durations, set `timeout-minutes` in `.github/workflows/ci.yml` to
three times the slowest, rounded up to a whole minute. Commit:

```bash
git add .github/workflows/ci.yml
git commit -m "ci: size the job time limit to three green runs" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
git push
```

Watch the run for the new head; expected green.

- [ ] **Step 7: Report**

Each failure with its class, cause, fix commit and the test that proves it; the three durations and the chosen limit;
the green run id and URL; the summary lines and the five `✓` lines from Step 4; the dump paths.

---

### Task 6: Documentation and skills

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test`,
`wiretap:wiretap-backups`, `wiretap:wiretap-agent-scripts`, plus the skill of any subsystem Task 5 changed.

The owner asked for the backlog closed and the module release ready; this task records the Linux CI work (spec
`docs/specs/2026-12-20-wiretap-linux-ci-design.md`, section "Documentation"). The project keeps `docs/PLAN.md`
forward-looking only (no as-built notes, results, counts or dates), puts history in `docs/PROGRESS.md`, keeps only
deferrals in `docs/TODO.md`, and keeps the `wiretap-*` skills describing the current code (no changelog). The controller
gives you the first-run and green-run dump paths, the Task 5 report (fixes, durations, limit) and the commits of Tasks
1-5.

**Files:**
- Modify: `docs/TODO.md`, `README.md`, `docs/POST_WORK_FINDINGS.md`, `docs/PROGRESS.md`; `docs/OPEN_BUGS.md` and
  `docs/CLOSED_BUGS.md` only to check Task 5 left no CI bug open
- Modify (outside the repository):
  `C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/wiretap-build-test/` (`SKILL.md`,
  `references/unit-tests.md` if it names the two changed tests or the pool), and any other `wiretap-*` skill whose files
  Tasks 1-5 changed and whose text names what changed (search the skills folder for `32000`, `48999`, `eslint .`,
  `0o600`, `exclusively at 0o600` and each file Task 5 touched)

- [ ] **Step 1: `docs/TODO.md`**

Delete the "POSIX mode assertions" entry. In the "Two style misses" entry remove the eslint half (the `paste` JSDoc
warning) and keep the README half (the 134-column line in "Calling a saved tool"), reworded as one miss.

- [ ] **Step 2: `README.md`**

In "## Development", one bullet: a GitHub Actions workflow (`.github/workflows/ci.yml`) runs the type check, eslint (any
warning fails), stylelint, the unit and integration tests, the build and the release check on Linux, on the Node floor
(`NODE_FLOOR`), for every push to `main` and every pull request; e2e runs only locally (it needs a licensed Foundry).
Change the line about `npx tsx tests/measure/measureContext.mjs` "(not part of CI; ...)" only if it now reads wrong (it
is still not part of CI). In "## Running the sidecar", next to the start paragraph: the sidecar needs Node.js
`NODE_RANGE`. Wrap to 120 columns.

- [ ] **Step 3: `docs/POST_WORK_FINDINGS.md`**

In the entry "A recycled link keeps its target, measured on Windows only", add one line: Linux CI does not close it,
because every test injects a fake recycle bin and the real `trash` never runs in the suite. Status stays as it is.

- [ ] **Step 4: `docs/PROGRESS.md`**

One entry in the file's existing style: the workflow, the Node floor, the eslint gate and ignores, the port pool move,
the two split mode tests, each Task 5 fix with its class, the first run's measured duration and outcome, the three
green durations and the chosen time limit, the green run id. `docs/PLAN.md`: no edit (the spec records no plan
decision); search it for `32000` and `eslint .` and fix a line that now contradicts the code, if any.

- [ ] **Step 5: Skills**

`wiretap-build-test` `SKILL.md`, current state only: the `eslint` script is `eslint . --max-warnings 0`; `test/` and
`debug/` are in eslint's ignores and why; the CI job (file, triggers, image `ubuntu-26.04`, steps, read-only token, the
verbose reporter and why); the rule that `engines.node` and the CI `node-version` are the same floor and move together;
the triage rule's no-skip, no-retry, no-unmeasured-limit core; the pool 20000-29999 and the two dynamic ranges it sits
below (replace the "32000 to 48999" text and the Windows-only reasoning); the "Run `npm run eslint`" line. Update any
other skill the Files search finds. Measure each edited `SKILL.md`: `(Get-Item <path>).Length` in PowerShell; expected
under 20,000 bytes each (move detail to `references/` if not).

- [ ] **Step 6: Verify and commit**

Run: `npm run eslint` (exit 0, no output). Check every edited Markdown line in the repository is at most 120
columns. Then:

```bash
git add docs/TODO.md README.md docs/POST_WORK_FINDINGS.md docs/PROGRESS.md
git commit -m "docs: record the Linux CI job, the Node floor and the eslint gate" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
git push
```

(Add `docs/OPEN_BUGS.md`, `docs/CLOSED_BUGS.md` or `docs/PLAN.md` only if you changed them.) Watch the run for the new
head (`gh run watch <id>`); expected green.

- [ ] **Step 7: Graph**

Run: `graphify update .` from the repository root. Expected: exit 0.

---

## Model/Effort directives

Execution method: one at a time (superpowers:subagent-driven-development with dispatching-sdd-agents); loop owner
mainline.

Implementers: `wiretap:wiretap-coder` for every task (Task 1's one client edit is a JSDoc description, not client
behaviour). Reviewers after each task: `wiretap:wiretap-spec-reviewer` then `wiretap:wiretap-code-reviewer`. Final
review: `sdd-final-reviewer`. Task 5 may be split by the controller into one dispatch per failure class.

## Buddy-check directives

Task 2 (the workflow file): it sets the repository token's scope and what a fork's pull request can reach, a security
boundary. Buddy check with `wiretap:wiretap-spec-reviewer` and `wiretap:wiretap-code-reviewer` as the two reviewers in
place of Task 2's ordinary review pair (owner pre-authorized buddy checks for such tasks). Focus: read-only token, no
secrets, no `pull_request_target`, the file equals the spec's block, `main` runs never cancelled.
