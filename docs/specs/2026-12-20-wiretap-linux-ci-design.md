# Linux CI design

Date: 2026-12-20. Status: design. The owner delegated the design to the controller and asked for the best long-term
solution.

## Intent

Every Wiretap test has only ever run on Windows. Five assertions that the sidecar writes owner-only files (folders
0o700, files 0o600: the MCP config, the backup folder and files, the skill folder, the agent script store) have never
run, and the POSIX side of the sidecar (`/bin/sh` spawns, case-sensitive paths, `ps` for process ancestry, the
Linux port range) has never run either. A Linux CI job runs the whole unit and integration suite, the lint, the type
check, the build and the release check on every push to `main` and every pull request, so these paths are checked
and stay checked.

## Goals

- One GitHub Actions workflow, `.github/workflows/ci.yml`, with one Linux job that runs everything that needs no
  Foundry: `npm ci`, type check, eslint, stylelint, `npm test` (unit and integration), `npm run build` and
  `npm run check:release`. Limit: the seven hex placement tests check against Foundry's own licensed source, so they run
  only on a machine with Foundry installed; the job lists them by name as skipped (triage class 7).
- eslint is a real gate: any warning fails it, on CI and on the owner's machine alike.
- The five POSIX mode assertions execute on Linux, and on Windows they report as skipped, never as passed. The CI
  log names each of the five with its pass mark, so the proof that they ran is in the log.
- `package.json` states the Node version Wiretap needs, and CI runs on exactly that version.
- The first run's failures are triaged by a fixed rule (below) until the job is green.

## Non-goals

- No Windows job and no Node version matrix. The owner runs the full suite on Windows (Node 26) before every change.
- No e2e in CI: Playwright e2e needs a licensed Foundry install, a world and a GM user.
- No release workflow here. A release workflow is decided by the separate release-readiness design.
- No branch protection or required-check setting (a GitHub setting, not a repository file).
- No dependency-update bot, no coverage report, no badge.

## Anti-goals (a failure even if it works)

- A green job that hides a test: a Linux failure "fixed" by skipping the test on Linux, a test made to pass by raising
  its time limit without finding why it is slow, or a retry setting that reruns failures until they pass.
- A CI-only code path in product code (product code never reads `CI` or `GITHUB_ACTIONS`).
- A workflow that can reach secrets or write to the repository from a fork's pull request.
- CI and the owner's machine running different commands for "lint" or "test", so one is green and the other red for
  the same tree.

## Constraints

- Project rules: no permanent deletion (the workflow deletes nothing; the runner is thrown away), no test code in the
  shipping build, the release check (`dist/` holds only `index.js`, `index.js.map`, `style.css`), no wall-clock
  asserts in tests (`tests/unit/noWallClockBounds.test.js`), test ports from `tests/portPool.js` only.
- Read in `.git/config`: the remote is `https://github.com/Solidor777/wiretap.git`. `module.json` points its manifest
  and download at that repository's releases. There is no `.github/` folder yet; `eslint.config.js` already ignores
  `.github/`.
- Read in `package-lock.json` and `node_modules`: the lock lists the Linux x64 native packages the build needs
  (`@esbuild/linux-x64`, `@rolldown/binding-linux-x64-gnu`, `lightningcss-linux-x64-gnu`,
  `sass-embedded-linux-x64`). node-pty 1.1.0 ships prebuilt binaries for `darwin-arm64`, `darwin-x64`,
  `win32-arm64` and `win32-x64` only (its `prebuilds/` folder), so on Linux its install script falls back to
  `node-gyp rebuild`, which needs python3, make and a C++ compiler. Read in GitHub's runner image list
  (github.com/actions/runner-images, `README.md` and `images/ubuntu/Ubuntu2604-Readme.md`): `ubuntu-latest` is
  currently Ubuntu 26.04, and that image lists Python 3.14, make 4.4, gcc and g++ 15.2.
- Read in the installed packages' `engines`: vite 8.0.16 `^20.19.0 || >=22.12.0`, vitest 4.1.8
  `^20.0.0 || ^22.0.0 || >=24.0.0`, `@sveltejs/vite-plugin-svelte` `^20.19 || ^22.12 || >=24`, rolldown
  `^20.19.0 || >=22.12.0`, happy-dom 20.9.0 `>=20.0.0`, trash 10.1.1 `>=20`, tsx 4.22.4 `>=18.0.0`, the MCP
  SDK 1.29.0 `>=18`. `package.json` has no `engines` field and there is no `.nvmrc`. `@types/node` is `^22`, and
  `server/tsconfig.json` targets ES2022. The sidecar runs through `tsx` (`npm run server:start`), so the build and
  test packages are installed on every user's machine too.
- Read in the Node release schedule (github.com/nodejs/Release, `schedule.json`): Node 20 ended 2026-04-30; Node 22
  is in maintenance until 2027-04-30; Node 23 has ended; Node 24 is supported until 2028-04-30; Node 26 became LTS on
  2026-10-28.
- Read in `vitest.config.mjs` and `scripts/lib/testWorkers.mjs`: `testTimeout` 20,000 ms; workers =
  max(2, floor(min(free / 2, total / 3))). Unverified: a public-repository `ubuntu-26.04` runner has 4 vCPUs, which
  gives 2 workers.
- Read in `tests/portPool.js`: the test port pool is 32000 to 48999 in slices of 300 ports per vitest worker, chosen to
  sit below the Windows dynamic port range (49152 to 65535). Read in the Linux kernel documentation (docs.kernel.org,
  networking/ip-sysctl, `ip_local_port_range`): the Linux default dynamic range is 32768 to 60999. So most of the pool
  lies inside the range outbound sockets draw from on Linux, which is the exact race the pool exists to avoid.
  `tests/unit/portPool.test.js` checks the pool against `EPHEMERAL_FIRST = 49152`, whose comment calls 49152 the first
  port of both the Windows and the Linux range; for Linux that is wrong.
- Read in the tests: every test that recycles a file injects `fakeTrash` or a `vi.fn` stand-in, except one.
  `tests/unit/skillFolder.test.js` recycles a skill folder that holds a link through the real `trash` package, so CI
  exercises the package on Linux in that one case.
- Read in `eslint.config.js`: every `jsdoc/*` rule is level 1 (a warning), and `eslint .` exits 0 on warnings, so
  today only the Svelte recommended errors can fail a lint run. Measured (`npx eslint . --ignore-pattern test/ -f
  json`): three warnings, all `jsdoc/*`: one in `src/components/terminalController.js` (the `paste` method's block,
  `jsdoc/require-description-complete-sentence`, already listed in `docs/TODO.md`) and two
  `jsdoc/informative-docs` in `debug/dispatcher-live.mjs`, a gitignored local scratch file.
- Read in vitest 4.1.8 (`node_modules/vitest/dist/chunks/index.UpGiHP7g.js`): the default reporter prints a passed
  test's name only when one test file runs; with the whole suite it prints one line per file and the totals. The
  `verbose` reporter (`VerboseReporter`) prints every test's name and result.
- Read with `git ls-files --eol`: no tracked file is stored with CRLF or mixed line endings.
- Read with `gh api`: the latest releases are `actions/checkout` v7.0.1 and `actions/setup-node` v7.2.0, and the
  repository is public.

## Approaches considered

1. **One full Linux job on the Node floor (chosen).** Lint, type check, unit and integration tests, build and release
   check on a pinned Ubuntu runner with Node at the `engines` floor. The owner's Windows runs on Node 26 cover the other
   end, so the two together check the oldest and newest supported Node on the two operating systems that matter. It
   adds a clean-checkout release gate for free: on a fresh runner `dist/` starts empty, so `check:release` is
   meaningful.
2. **A Linux and Windows matrix.** Rejected for now: the owner already runs everything on Windows before each change, a
   hosted Windows runner is slower and has its own timing flakes, and the gain is only for outside contributors, of
   whom there are none yet. Adding a leg later is a one-line matrix change.
3. **Only the five mode-test files on Linux.** Rejected: it meets the letter of the backlog item, but leaves the rest of
   the POSIX code unrun, adds no lint, build or release gate, and still pays the full install (the node-pty compile).

## Design

### Node version

- `package.json` gains `"engines": { "node": "^22.18.0 || >=24.0.0" }`. 22.18.0 is the lowest Node 22 version that runs
  the sidecar's TypeScript files with plain `node`, without a flag or a warning (the release design runs it that way).
  Every installed package accepts it (vite, vite-plugin-svelte and rolldown need 22.12), and Node 22 is still supported
  until 2027-04-30. Node 23 is left out because vitest and vite-plugin-svelte refuse it (and it has ended). Wiretap
  claims no version it cannot run on.
- CI runs on exactly `22.18.0`, the floor, so a use of a newer Node API in the sidecar or tests fails in CI instead of
  on a user's machine. The owner's machine runs Node 26 (read: `node --version` gives v26.11.1).
- Rule: the `engines` floor and the CI `node-version` are the same version and change together, in one commit, never
  one without the other. When Node 22 reaches its end of life, both move to the next supported LTS. A search of
  `server/`, `shared/` and `scripts/` for language features and APIs that 22.18.0 lacks (`RegExp.escape`,
  `Error.isError`, `Float16Array`, `using`, `Promise.try`) found none.

### The workflow file

`.github/workflows/ci.yml`:

```yaml
name: ci

on:
  push:
    branches: [main]
  pull_request:
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: ${{ github.event_name == 'pull_request' }}

jobs:
  verify:
    runs-on: ubuntu-26.04
    timeout-minutes: 9
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 22.18.0
          cache: npm
      - name: Runner facts
        run: |
          node --version
          npm --version
          nproc
          umask
          cat /proc/sys/net/ipv4/ip_local_port_range
      - run: npm ci
      - run: npm run typecheck
      - run: npm run eslint
      - run: npm run stylelint
      - run: npm test -- --reporter=verbose
      - run: npm run build
      - run: npm run check:release
```

Rules for the file:

- Triggers: push to `main`, every pull request, and a manual run (`workflow_dispatch`). Pushes to other branches do
  not run it; their pull request does.
- `permissions: contents: read` and no secrets, so a fork's pull request can read the code and nothing else.
- `concurrency` cancels an older run of the same pull request when a newer push arrives. Runs on `main` are never
  cancelled, so every commit on `main` gets a verdict (a later release workflow can rely on it).
- Actions are pinned to their current major tag (`@v7` for both). Decision: major tags, not commit SHAs. The workflow
  holds no secrets and only read permission, and the two actions are GitHub's own, so a SHA pin buys little and costs
  a manual bump per release. A release workflow that builds and uploads the release zip makes its own pinning choice.
- `runs-on` names a fixed image (`ubuntu-26.04`, the current `ubuntu-latest`), not `ubuntu-latest`, so a new Ubuntu
  release cannot change the compiler that builds node-pty or the `ps` output the sidecar reads without a commit. The
  image moves deliberately, like the Node floor.
- The test step adds `--reporter=verbose` to `npm test`. Same tests, same config and same exit code as the owner's
  `npm test`; only the output lists every test by name, which the proof below needs.
- `npm ci` runs install scripts (node-pty needs its build); never add `--ignore-scripts`.
- The "Runner facts" step prints the values the triage rule below needs (Node, npm, processors, umask, the dynamic port
  range). It changes nothing and stays, so every later failure can be read against the runner it ran on.
- `timeout-minutes: 9` is three times the slowest of three green runs (178 s), rounded up to a whole minute. A new value
  is measured the same way.
- Steps run in order and the job stops at the first failure. Lint runs before the tests so the cheap checks fail first.

### eslint as a gate

`npm run eslint` becomes `eslint . --max-warnings 0`, so any warning fails the run. CI and the owner run the same
script, so both fail on the same tree. `eslint-fix` stays `eslint . --fix`. The current warnings are fixed in the same
work, so the first run starts clean:

- `src/components/terminalController.js`, the `paste` method's JSDoc block: its description is rewritten as complete
  sentences (`jsdoc/require-description-complete-sentence`). The eslint half of the "Two style misses" entry in
  `docs/TODO.md` is then done; that entry's README half (a 134-column line) is not lint and stays.
- The two warnings in `debug/dispatcher-live.mjs` go away with the `debug/` ignore below, not by editing a scratch file.

The rules stay at warning level; `--max-warnings 0` is what makes them block. Fixing a new warning means fixing the
code, never adding an `eslint-disable` comment to pass the gate.

### eslint skips local scratch folders

eslint does not read `.gitignore`, so `eslint .` also walks two gitignored folders that hold only local scratch:

- `test/`: `test/tmp/` (a new folder per test, never removed by design) and `test/state/`. On the owner's machine
  that walk has run for over ten minutes.
- `debug/`: debug dumps and local probe scripts (`debug/dispatcher-live.mjs` today). With `--max-warnings 0`, a
  scratch file there would fail the owner's lint while CI, which has no `debug/` folder, stays green.

`eslint.config.js` adds `'test/'` and `'debug/'` to its `ignores` list. Then `eslint .` lints only real source
(`src/`, `shared/`, `tests/`, `examples/` and the root config files; `server/` and `scripts/` are already
ignored), and CI and the owner lint the same files. Decision: the `test/` ignore goes beyond the backlog item, which
asks only for the POSIX mode tests to run. It is kept because it is one line, removes a known ten-minute hang on the
owner's machine and keeps "the same command on both" true; the `debug/` ignore is needed for the warning gate above.

### POSIX mode assertions report skipped on Windows

Three of the five already use `it.skipIf` (`tests/unit/mcpConfigFile.test.js` "creates the directory 0o700 and the file
0o600", `tests/unit/backups.test.js` "creates the default folder at 0o700", `tests/unit/skillFolder.test.js` "creates
folders 0o700 and files 0o600"). Two hide the assertion inside an `if`, so Windows reports a pass for a check it never
made:

- `tests/unit/backups.test.js`, the test "creates the file exclusively at 0o600 with a blank header, then writes the
  header in place": the `if (!isWindows) { ... mode & 0o777 ... 0o600 }` block leaves this test. The test is renamed
  "creates the file exclusively with a blank header, then writes the header in place". A new
  `it.skipIf(isWindows)('creates the backup file at 0o600', ...)` beside it opens a writer the same way and asserts
  `fs.statSync(writer.filePath).mode & 0o777` is `0o600`.
- `tests/unit/agentScripts.test.js`, the test "saves version 1 and writes the whole file with every entry field": the
  `if (process.platform !== 'win32') { ... }` block leaves this test. A new
  `it.skipIf(process.platform === 'win32')('writes the store file at 0o600', ...)` saves one entry and asserts
  `fs.statSync(store.file).mode & 0o777` is `0o600`.

A search of `tests/**/*.test.js` for `win32`, `isWindows` and `.mode` found no other hidden platform assertion. The
symbolic-link test in `tests/unit/agentFile.test.js` skips on a missing capability (`canSymlink()`), not on Windows,
and stays as it is.

### Test port pool below both dynamic ranges

The pool in `tests/portPool.js` moves to 20000 to 29999 (`PORT_POOL_FIRST` 20000, `PORT_POOL_LAST` 29999). That range
sits below the Linux dynamic range (32768 to 60999) and the Windows one (49152 to 65535), and clear of Foundry's port
30000 and the sidecar ports 31416 to 31419. Slices stay 300 ports, which gives 33 slices, more than the worker count.
The move is made whatever the first run shows, because the race is documented, not guessed. The comments on the two
constants are rewritten to name both ranges.

`tests/unit/portPool.test.js` follows: its first test checks that every handed-out port is below 32768 (the Linux
start), outside 49152 to 65535, and is not 30000 or 31416 to 31419; the `EPHEMERAL_FIRST` constant and its comment
are replaced by the two named ranges. `canBind` already skips a port the OS holds (on Windows, a Hyper-V or WSL
excluded range), so no extra handling is needed. Inferred: an excluded range below 30000 on the owner's machine costs
only a few probe retries. The "Runner facts" step still prints the runner's range as a check.

### Triage of the first run

The first run happens on GitHub after the branch is pushed. The suite has never run on Linux, so failures are expected.
Each failure is classed before anything is changed:

1. **A real Linux bug in product code** (a wrong mode, a path-case mistake, a POSIX branch that never worked): fixed in
   the product code, with the failing test as its proof. Logged in `docs/OPEN_BUGS.md` when found and moved to
   `docs/CLOSED_BUGS.md` when fixed.
2. **A test that assumes Windows** (CRLF line endings in a compared file, a `\\` path, a case-insensitive file name,
   a Windows-only command): the test is made correct on both systems. It is skipped on Linux only when the behaviour it
   checks exists only on Windows (for example ConPTY options), and then with `it.skipIf` and a comment that says why.
3. **Timing** (a test past its limit, a race): found at its cause. The run's "Runner facts" and the test's own
   measurements say whether the runner is slower, the test waits on the wrong thing, or two workers collide. A limit is
   raised only with a measured reason written next to it, as the existing limits are (for example the PowerShell
   limit in `tests/unit/SuperviseServer.test.js`). No CI-only timeout, no `retry`.
4. **Install or network** (`npm ci` cannot reach the registry, a node-gyp toolchain missing): rerun once for a network
   error; a missing toolchain is fixed in the workflow (an `apt-get install` step for the missing package).
5. **The floor is too low** (a Node API or behaviour missing in 22.18.0): the code is rewritten to the floor's API
   when that is reasonable. Otherwise `engines` and the CI `node-version` move up together to the lowest version that
   has it, with the reason in the commit. Never move only one of the two.
6. **A restrictive umask**: if "Runner facts" shows a umask that strips group or other bits (for example `077`), a
   file created with no mode at all already comes out 0o600, so the five mode tests prove nothing. The test step then
   sets `umask 022` before `npm test` in its `run` line. No product or test change.
7. **A test that needs the licensed Foundry source**: the runner has no Foundry and never will. The test is skipped,
   visibly and by name, when that source is absent, never by platform: `it.skipIf(!hasFoundrySource)` from
   `tests/unit/foundrySource.js`. Only the tests that need the source carry it; the rest of the file still runs. These
   are the seven hex placement tests (six in `tests/unit/placement.test.js`, one in `tests/unit/placeTokens.test.js`),
   so a hex placement fault shows only on a machine with Foundry installed.

Each fix is its own commit. The job is done when a run on the pushed branch is green with no test changed in a way
the rules above forbid.

## Tests

- The two split mode tests: on Linux each new test fails if the product code stops passing its mode, and on Windows it
  is reported skipped (the owner's run shows the two new skips in vitest's summary; before the change they counted as
  passes).
- The port pool test checks the new bounds (above).
- No other new test. The workflow is itself the check. The proof that the mode tests ran is the verbose test log of
  the first green run: each of the five test names appears with a pass mark, and none of them is among the skipped
  tests. A wrong `skipIf` that also skipped on Linux would show there.
- Per the project testing rule, the first CI run's log (the step list, the vitest summary with pass and skip counts, and
  the five mode tests passing) is shown to the owner.

## Documentation

- `docs/TODO.md`: the "POSIX mode assertions" entry is deleted, and the eslint half of the "Two style misses" entry
  is removed (its README half stays).
- `README.md`: a short "Continuous integration" line in the development section: what the workflow runs, that it runs
  on the Node floor, and that e2e runs only locally. The Node requirement (`^22.18.0 || >=24.0.0`) is stated next to
  the sidecar start paragraph, the closest place the README has to an install section.
- `docs/POST_WORK_FINDINGS.md`: the entry on a recycled link keeping its target stays open, narrowed to a move across
  devices: the one test that runs the real `trash` passes on Linux, but does not prove a cross-device move.
- The `wiretap-build-test` skill: the CI job, the Node floor rule, the eslint warning gate and its `test/` and
  `debug/` ignores, and the new port pool range. `docs/PROGRESS.md` records the work and the first run's measured
  duration.
- Bugs found by the first run go to `docs/OPEN_BUGS.md` and `docs/CLOSED_BUGS.md` as above.

## Left to the builder

- Read on the first run, before building on them: the runner's dynamic port range, processor count and umask (the
  "Runner facts" step), and whether the pinned image's node-gyp toolchain builds node-pty.
- The exact README wording and section.
- Where the new mode tests sit inside their `describe` blocks and how they build their fixture (reuse the file's own
  `setup` helpers).
