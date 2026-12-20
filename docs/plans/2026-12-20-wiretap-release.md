# Wiretap release Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Wiretap, wiretap-markup and wiretap-lumen installable from a GitHub release built by a tag workflow, make
the sidecar run from a plain user install on Node alone, follow Foundry's configured port, keep its lasting data and the
terminal's default folder outside the module folder, and give users an install and quick start section.

**Architecture:** The sidecar resolves one data folder at start (`<user data>/Wiretap` beside Foundry's `Data`, or
`WIRETAP_DATA_DIR`) and passes it to every store as a required `dataFolder`; it resolves the allowed Foundry page
origins from Foundry's `Config/options.json` (or `WIRETAP_FOUNDRY_ORIGIN`) and passes them as a required
`allowedOrigins`. The sidecar runs its TypeScript sources with `node` (type stripping); `dependencies` holds exactly
what `server/` and `shared/` import. Each repository stages an allow-listed release with an identical
`scripts/lib/releaseStage.mjs` and publishes it from a version tag with a `release.yml` workflow that uses only GitHub's
own actions and the `gh` CLI.

**Tech Stack:** TypeScript sidecar on Node's built-in type stripping (Node `^22.18.0 || >=24.0.0`), plain JavaScript
`.mjs` scripts, vitest 4, Playwright (headless), GitHub Actions on `ubuntu-26.04` (`actions/checkout@v7`,
`actions/setup-node@v7`, `actions/upload-artifact@v7`), the `gh` CLI.

**Spec:** `docs/specs/2026-12-20-wiretap-release-design.md` (the owner delegated the design). The owner's own words for
this run: `<home>/.claude/work/dispatcher-mode/user-words.md` (reviewers receive both). `<home>` in this plan is the
user's home folder (`~`); the plan writes it that way because a tracked file may not hold a personal home path (Task
10).

**Repositories and branches.** Part A runs in Wiretap
(`C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap`), Part B in wiretap-markup (`../wiretap-markup`), Part C
in wiretap-lumen (`../wiretap-lumen`), Part D edits skills outside the repositories. Each repository's tasks run on a
branch `release` cut from that repository's `main`; Wiretap's is cut after the Linux CI branch (plan
`docs/plans/2026-12-20-wiretap-linux-ci.md`, which adds `.github/workflows/ci.yml`) has merged. The controller creates
each branch before the repository's first task (`git switch -c release main`); tasks never switch branches.

**Test order (project testing rule).** New behaviour is run once end to end, with its output saved under
`debug/dumps/`, before its tests are written; the owner is away, so the controller shows the dumps at the owner's
return. Tasks 2 and 3 build the data folder and the origins without new tests (existing tests change only to the new
signatures, so they keep testing what they tested), Task 3 ends with one live run, and Task 5 writes the new tests.
Tasks 6/7 and 8/9 follow the same order. A new test of a new file fails without the change by construction (the module
does not exist at the commit before it); a new case in an existing test file shows it fails without the change by
restoring the one product file from the commit before its build task (`git restore --source=<commit> -- <file>`),
running the case (expect FAIL), then restoring it (`git restore --source=HEAD -- <file>` and
`git diff --exit-code <file>`).

**Not in this plan.** No tag is pushed and no GitHub release is published: the plan ends with each repository's release
workflow tested by its manual dry run; the first real tag waits for the owner to choose the version numbers ("Decisions
for the owner" 1 and 2 of the spec). Measurements 6 and 7 and the owner-attended install-and-update test need a
throwaway Foundry user data folder and are left for the owner (listed in Task 13's report).

## Controller rulings (2026-12-20)

- The Node floor measurement of Task 1 runs before the Linux CI plan starts, and the CI plan's floor value is set from
  it, so no landed CI value is edited afterwards.
- A port in Foundry's options.json stored as a string of decimal digits is read as that number; any other value falls
  back to 30000.
- Task 2 is dispatched as two tasks if its brief exceeds one implementer's reach: the data folder wiring first, then
  the terminal workspace folder.
- Moving the owner's existing .wiretap files into the new data folder is an owner item, not a task.
- The add-on manifests' required Wiretap version stays at the current version until the owner picks the first release
  version (owner item).
- The dry runs follow the merges of their branches to main; the controller merges after each branch's final review.

## Global Constraints

Every task's requirements include these.

- **Node floor (one value; Task 1 confirms it):** `NODE_FLOOR` = `22.18.0`, `NODE_RANGE` = `^22.18.0 || >=24.0.0`,
  `SIDECAR_RUNNER` = `node`. If Task 1's measurement 1 fails, the controller changes these three lines to `22.12.0`,
  `^22.12.0 || >=24.0.0` and `tsx` before dispatching Task 2, and the fallback notes in Tasks 6, 7 and 12 apply. The
  `engines` value, `NODE_RANGE` in `scripts/check-node.mjs` and every workflow `node-version` change together.
- Work only in the repository the task names, on the branch `release` (already checked out; do not switch branches).
  Use absolute paths in commands. Stage only the files the task names.
- Load the named `wiretap:*` skills before reading the files a task touches (they describe the current code; nothing
  loads them by path). Skill folder: `<home>/.claude/plugins/local/personal-skills/wiretap/skills/`.
- 120-column wrap (YAML and Markdown too). Multi-line `{}` for every conditional scope. Objects with more than one
  property and arrays with more than one entry are multi-line.
- Every variable is typed (TypeScript type, or JSDoc `@type` in JavaScript) with a one-line comment; locals inside test
  bodies are exempt, test helpers and module constants are not. Every function has a JSDoc block with purpose, typed
  params and typed return.
- Comments state what the code does or why, in the present tense; no history, no task, plan or spec references.
- No backwards compatibility: nothing is published; rename and reshape freely, no shims, aliases or migrations (the
  owner's local `.wiretap` files are not migrated by code).
- No permanent file deletion in product code, scripts, tests, workflows or commands: a file leaves only through the
  recycle bin (`trash` with forward-slash paths, then check the path is gone). Scripts and workflows delete nothing; a
  staging run refuses an existing output folder instead of clearing it.
- In a subagent, Bash commands with `grep` (including `git grep`), `egrep`, `fgrep`, `sed` or a heredoc are blocked:
  use the Grep tool, Read with offset and limit, PowerShell `Select-String`, and Write then run a file.
- Lint: `npm run eslint` (Wiretap's CI gate after the Linux CI plan: exit 0, no output; `server/` and `scripts/` are
  ignored by eslint, `npm run typecheck` covers `server/`). Add-ons: `npm run eslint`.
- Tests: `npx vitest run <files>` for the files the task names; the full suite is not needed. No test asserts on a
  wall-clock duration; test ports come from `reservePort()` of `tests/portPool.js`; every wait inside a loaded e2e page
  is at most 1000 ms (exempt: world boot, login, reload, build, scene canvas draws). Test data is synthetic (`MOCK_`
  names, `example.com` hosts, non-home paths such as `D:\Games\FoundryData`).
- Every test or harness that starts `createWiretapServer` or `startMcpServer` passes `dataFolder` set to a new scratch
  folder under `test/tmp/` (`scratchRoot(...)` of `tests/unit/backupTestHelpers.js`) and `allowedOrigins`; no test
  resolves the layout rule, so no test writes into `<user data>/Wiretap`, which holds the owner's agent file once moved.
- A sidecar started by hand in this plan uses `WIRETAP_PORT=31516` and `WIRETAP_MCP_PORT=31517` (not the shared ports)
  and, unless the step says otherwise, `WIRETAP_DATA_DIR` set to a scratch folder under `test/tmp/`: no step creates
  `<user data>/Wiretap` in the owner's dev folder.
- Shared one-at-a-time resources: the live Foundry on port 30000 with sidecar ports 31416-31419 (free only when
  `Get-NetTCPConnection -LocalPort 30000,31416,31417,31418,31419 -State Listen` returns nothing and no other e2e run,
  this project's or titan's, is active), each repository's `dist/`, and the shared Foundry `Data/modules` folder.
- No test code in the shipping build, no dynamic imports. `npm run check:release` passes after every build (recycle the
  e2e chunks `registerProbe.js`, `TerminalConnection.svelte.js` and their maps with `trash` first when present).
- Dump file names carry `<UTC>` from `date -u +%Y%m%dT%H%M%SZ` run in the same command. Dumps and scratch scripts go
  under `debug/` (gitignored), scratch installs under `test/tmp/` (gitignored).
- Commit each task once its checks pass, messages `feat: ...`, `build: ...`, `ci: ...`, `test: ...`, `docs: ...`, each
  ending with the two lines `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and
  `Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum`. Push only where a task says so (the owner
  allowed pushes for this run). Never push a tag.

## Review Focus

The five inputs the spec implies but its own test list does not pin, most likely to bite first. Each has a test in the
task named.

- An environment variable set to the empty string (`WIRETAP_DATA_DIR=` or `WIRETAP_FOUNDRY_ORIGIN=` in a POSIX shell):
  treated as unset, so the layout and options rules run (Task 5, "treats an empty WIRETAP_DATA_DIR as unset" and
  "treats an empty WIRETAP_FOUNDRY_ORIGIN as unset").
- A `WIRETAP_DATA_DIR` that reaches `<user data>/Data` through `..` segments, or in other letter case on Windows:
  refused like a direct path into `Data` (Task 5, "refuses a path that reaches Data through .." and "refuses Data in
  other case on win32").
- A `WIRETAP_FOUNDRY_ORIGIN` a person types as the browser shows it but not in origin form (`http://LOCALHOST:31000`,
  `http://localhost:80`): refused with the one-origin message, never silently widened (Task 5, the refusal table).
- A `Config/options.json` that is valid JSON but not an object (`null`, `[]`): the default pair with a note, and the
  sidecar starts (Task 5, "falls back when the options file holds no object").
- A staged user data path reached through a link or other drive-letter case: the smoke test compares canonical paths
  (`fs.realpathSync.native`), so a good build is not failed (Task 8, Step 3, the smoke test's data folder check).

## File Structure

Wiretap (Part A):
- Create `server/dataFolder.ts` (the data folder rule, `moduleRoot()`), `server/foundryOrigins.ts` (the origin rule).
- Modify `server/mcpConfigFile.ts`, `backups.ts`, `agentScripts.ts`, `skillFolder.ts`, `writeLog.ts`, `terminal.ts`,
  `agentFile.ts`, `agentRunner.ts`, `server.ts`, `mcp.ts`, `index.ts`, `origins.ts`, `server/tsconfig.json`.
- Create `scripts/check-node.mjs`, `scripts/check-install.mjs`, `scripts/lib/releaseStage.mjs`,
  `scripts/stage-release.mjs`, `scripts/smoke-sidecar.mjs`, `.github/workflows/release.yml`,
  `tests/e2e/dataFolderGuard.js`.
- Modify `package.json`, `package-lock.json`, `scripts/start-wiretap.sh`, `scripts/start-wiretap.cmd`, `module.json`,
  `.gitattributes`, `.gitignore`, `.github/workflows/ci.yml`; rename `LICENSE-MIT` to `LICENSE`.
- Texts: `lang/en.json`, `src/bridge/bridgeSettings.js`, `skills/wiretap/SKILL.md`, `README.md`, `CHANGELOG.md`.
- New tests: `tests/unit/{dataFolder,foundryOrigins,dataFolderGuard,checkNode,checkInstall,runtimeDependencies,`
  `releaseStage,releaseFiles,noPersonalPaths}.test.js`; the existing store, terminal, origin, agent file, integration
  and e2e harness files change to the new signatures.
- Docs: `docs/PLAN.md`, `docs/PROGRESS.md`, `docs/TODO.md`, `docs/specs/2026-12-20-wiretap-linux-ci-design.md`, the
  plan and bug files that hold a personal path.

wiretap-markup and wiretap-lumen (Parts B, C): `module.json`, `.gitattributes` (new), `CHANGELOG.md` (new), `README.md`,
`scripts/lib/releaseStage.mjs` (copy), `scripts/stage-release.mjs`, `.github/workflows/release.yml`,
`tests/unit/{releaseStage,releaseFiles,noPersonalPaths}.test.js`, their docs.

Skills (Part D, outside the repositories) and scratch files (`debug/`, `test/tmp/`, recycled in Task D2).

---

## Part A: Wiretap (branch `release`)

### Task 1: Measurements on the Node floor, the strip-ready type check and the floor in both designs

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-sidecar`,
`wiretap:wiretap-build-test`.

The owner asked for the module to be release ready (spec, "Measurements before building" and "Sidecar dependencies and
Node version"). This task takes measurements 1, 2 and 4 (and 3 only if 1 fails) as readings, records them, makes the
sidecar's type check refuse syntax Node cannot strip, and, when measurement 1 confirms, raises the Node floor in the
places the Linux CI work already wrote. Why first: the floor, the run-time dependencies and the CI workflow all hang on
whether plain `node` 22.18.0 runs the sidecar sources. Measure on copies under `test/tmp/`, never by reinstalling the
repository's own `node_modules` (other work uses it).

**Files:**
- Modify: `server/tsconfig.json` (two compiler options); any `server/**/*.ts` import that the type check marks as
  type-only (add the `type` keyword; nothing else)
- Modify, only when measurement 1 confirms: `docs/specs/2026-12-20-wiretap-linux-ci-design.md` (its `engines` value,
  CI `node-version`, the floor in its rules, triage and README text, its search for APIs newer than the floor),
  `package.json` (`engines.node`), `package-lock.json` (root entry's `engines`, if npm writes it),
  `.github/workflows/ci.yml` (`node-version`), and every other tracked file outside `docs/plans/` that states the
  `22.12.0` floor (find them with the Grep tool, pattern `22\.12`)
- Modify: `docs/PROGRESS.md` (a "Release: measurements" entry)
- Scratch: `test/tmp/node-v22.18.0-win-x64/`, `test/tmp/release-m1-<UTC>/`, `test/tmp/release-m2-<UTC>/`,
  `test/tmp/release-m4-<UTC>/`; dumps `debug/dumps/release-m1-<UTC>.txt`, `release-m2-<UTC>.txt`, `release-m4-<UTC>.txt`

**Interfaces:**
- Produces: `server/tsconfig.json` with `"erasableSyntaxOnly": true` and `"verbatimModuleSyntax": true`; the readings
  in `docs/PROGRESS.md`; `NODE_RANGE` in `engines` and `NODE_FLOOR` in `ci.yml` (confirm branch).

- [ ] **Step 1: Get a portable Node 22.18.0**

Download `https://nodejs.org/dist/v22.18.0/node-v22.18.0-win-x64.zip` and `SHASUMS256.txt` from the same folder into
`test/tmp/`, check the zip's SHA-256 (`Get-FileHash -Algorithm SHA256`) equals its line in `SHASUMS256.txt`, and expand
it to `test/tmp/node-v22.18.0-win-x64/`. Expected: `test/tmp/node-v22.18.0-win-x64/node.exe --version` prints
`v22.18.0`. A hash mismatch stops the task (report it).

- [ ] **Step 2: Make the type check strip-ready**

Add `"erasableSyntaxOnly": true` and `"verbatimModuleSyntax": true` to `compilerOptions` in `server/tsconfig.json`. Run:
`npm run typecheck`. For each error that an import is used only as a type, add `type` (`import type { X }` or
`import { type X }`) and run again. Expected: exit 0. Any other error (an `enum`, a `namespace`, a parameter property)
is not fixed here: stop and report it, since it decides the fallback branch.

- [ ] **Step 3: Measurement 1, type stripping on the floor (a reading)**

Copy `server/`, `shared/`, `scripts/`, `package.json` and `package-lock.json` (PowerShell `Copy-Item -Recurse`) into
`test/tmp/release-m1-<UTC>/wiretap/`. In that folder, with `test/tmp/node-v22.18.0-win-x64` first on `PATH` (its
`npm` too): `npm ci`, `npm run typecheck`, then `node server/index.ts` with `WIRETAP_PORT=31516`,
`WIRETAP_MCP_PORT=31517` and `WIRETAP_DATA_DIR` unset, stopped after the `Wiretap MCP | ready on` line, then the same
with `--mcp-only`. Save every command's output to `debug/dumps/release-m1-<UTC>.txt`. The reading: each run reached its
ready line (yes/no); any line containing `Warning` (quote it); the type check exit code.

- [ ] **Step 4: Measurements 2 and 4, a user install and npm's hidden lockfile (readings)**

Copy the same files into `test/tmp/release-m2-<UTC>/wiretap/` and run `npm ci --omit=dev` there with the portable Node
first on `PATH`; save the log. Then start `node server/index.ts` as in Step 3. Readings for `release-m2-<UTC>.txt`:
whether the log mentions `node-gyp`; whether the sidecar reached its ready line; whether
`node_modules/.package-lock.json` exists; and, with a one-off `node -e` that reads both lockfiles, how many non-root
`package-lock.json` entries not marked `dev`, `optional` or `devOptional` are missing from the hidden lockfile or listed
there at another version (expect 0). Then copy the files into `test/tmp/release-m4-<UTC>/wiretap/`, start
`npm ci --omit=dev` there, end its process tree after 3 seconds (`taskkill /T /F /PID <pid>`), and read whether
`node_modules/.package-lock.json` exists (expected: absent). Save to `release-m4-<UTC>.txt`.

- [ ] **Step 5: Record the readings and choose the branch**

Add a "Release: measurements" entry to `docs/PROGRESS.md` in the style of the latest entry: each reading, labelled
MEASURED with its command and dump file. Then:
- **Measurement 1 confirmed** (both ready lines, no warning, type check exit 0): set `engines.node` in `package.json` to
  `^22.18.0 || >=24.0.0`; run `npm install --package-lock-only --ignore-scripts` and keep a lock change only if it is
  the root entry's `engines` (otherwise `git restore package-lock.json` and say so); set `node-version: 22.18.0` in
  `.github/workflows/ci.yml`; update the Linux CI design's floor values listed under Files; update every other tracked
  file outside `docs/plans/` that names the `22.12.0` floor.
- **Measurement 1 failed:** change no floor. Take measurement 3 in `test/tmp/release-m2-<UTC>/wiretap/`: move `tsx` to
  `dependencies` in that copy's `package.json` only, run `npm install --package-lock-only --ignore-scripts` and
  `npm ci --omit=dev` there, and read whether `node_modules/esbuild` exists and `npx tsx server/index.ts` reaches its
  ready line. Record it, commit the readings and Step 2's change, and stop: report so the controller switches the
  Global Constraints to the fallback values.

- [ ] **Step 6: Verify and commit**

Run: `npm run typecheck`, `npm run eslint`, and
`npx vitest run tests/integration/serverModes.test.js tests/integration/serverStartup.test.js
tests/unit/mcpConfigFile.test.js`. Expected: all exit 0 (type-only imports are erased, so behaviour is unchanged).

```bash
git add server/tsconfig.json server package.json package-lock.json .github/workflows/ci.yml docs/specs/2026-12-20-wiretap-linux-ci-design.md docs/PROGRESS.md
git commit -m "build: strip-ready sidecar types and the Node 22.18 floor" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

(Add the other files Step 5 changed; leave out files it did not change.)

---

### Task 2: The data folder through the sidecar's stores

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-sidecar`,
`wiretap:wiretap-backups`, `wiretap:wiretap-agent-scripts`, `wiretap:wiretap-addon-skills`, `wiretap:wiretap-write-log`,
`wiretap:wiretap-agents`, `wiretap:wiretap-mcp-sessions`, `wiretap:wiretap-build-test`.

The owner asked for the module to be release ready; a Foundry update removes the whole module folder, which today holds
the user's backups, saved agent scripts, agent login file and write log, and is where the terminal starts (spec, "The
data folder"). This task moves every lasting and regenerated file to one data folder that every store receives, and
makes the terminal start in `<data folder>/workspace`. Why one required `dataFolder` with no default: no module may
compute a path on its own, so a missing value is a type error, never a quiet write into the module. No new tests here
(project testing rule; Task 5 writes them). Existing unit tests change only to the new parameter. The integration tests
and e2e starters that call `createWiretapServer` or `startMcpServer` are updated in Task 3 together with the origins
parameter; until Task 3 lands they fail, which is expected (say so in your report; do not edit them here).

**Files:**
- Create: `server/dataFolder.ts`
- Modify: `server/mcpConfigFile.ts`, `server/backups.ts`, `server/agentScripts.ts`, `server/skillFolder.ts`,
  `server/writeLog.ts`, `server/terminal.ts`, `server/agentFile.ts`, `server/agentRunner.ts`, `server/server.ts`,
  `server/mcp.ts` (`McpServerOptions`, `startMcpServer` near line 979, the store creation near lines 1028-1039),
  `server/index.ts`
- Modify (unit tests of the changed stores, only where they pass `root` or build a `.wiretap` path):
  `tests/unit/{mcpConfigFile,backups,agentScripts,skillFolder,writeLog,agentFile,sidecarPty,startAgent,agentRunner,`
  `backupTools,mcpWiring,terminalPayloads}.test.js` (find each use with the Grep tool: `root|\.wiretap|configRoot|`
  `defaultConfigRoot|ensureWiretapDir`)

**Interfaces:**
- Produces, in `server/dataFolder.ts`:

  ```ts
  export const DATA_FOLDER_NAME: string; // 'Wiretap'
  export interface DataFolder { folder: string; source: 'env' | 'layout'; userData: string | null }
  export function resolveDataFolder(input: {
     moduleRoot: string;
     env: Readonly<Record<string, string | undefined>>;
     platform: NodeJS.Platform;
  }): DataFolder;
  export function moduleRoot(): string; // the parent of server/, from import.meta.url
  ```

- Produces, in `server/mcpConfigFile.ts`: `ensureDataFolder(dataFolder: string): string` (replaces
  `ensureWiretapDir`), `WORKSPACE_FOLDER_NAME = 'workspace'`, `ensureWorkspace(dataFolder: string): string`,
  `writeMcpConfig(mcpPort: number, dataFolder: string): string`, `writeClaudeSettings(mcpPort: number, dataFolder:
  string): string`; `refuseSymbolicLink` unchanged. Removed: `defaultConfigRoot`, `ensureWiretapDir`,
  `CONFIG_DIR_NAME`, and `WIRETAP_DIR_NAME` in `agentFile.ts` and `skillFolder.ts`.
- Produces: `BackupStoreOptions.dataFolder: string`, `AgentScriptStoreOptions.dataFolder: string`,
  `SkillFolderOptions.dataFolder: string`, `WriteLogOptions.dataFolder: string`, `AgentOptions.dataFolder: string` (each
  required, replacing `root?`); `skillsAddDir(mcpPort: number, dataFolder: string): string`,
  `ensureSkillsDir(mcpPort: number, dataFolder: string): string`, `agentFilePath(dataFolder: string): string`,
  `readAgentFile(dataFolder: string): AgentFileRead`; `TerminalManagerOptions.dataFolder: string` (required, replaces
  `configRoot`) and `createTerminalManager(io, spawn, options: TerminalManagerOptions)` with no default for `options`.
- Produces: `createWiretapServer(port, mcpPort, mode, options)` where `options` is
  `{ dataFolder: string; backups?: Omit<BackupStoreOptions, 'dataFolder'>; skills?: Omit<SkillFolderOptions,`
  `'dataFolder'>; agentScripts?: Omit<AgentScriptStoreOptions, 'dataFolder'>; agent?: Omit<AgentOptions, 'dataFolder'>;`
  `writeLog?: Omit<WriteLogOptions, 'dataFolder'> }` (required, no default); `McpServerOptions.dataFolder: string`
  (required) with `backups` and `agentScripts` typed `Omit<..., 'dataFolder'>`, and
  `startMcpServer(bridge, port, options: McpServerOptions)` with no default. Task 3 adds `allowedOrigins` to both.

- [ ] **Step 1: Write `server/dataFolder.ts`**

`resolveDataFolder` is pure (no file system access). Path rules come from `path.win32` when `platform` is `win32`, else
`path.posix` (call it `p`); `moduleRoot` is first normalised with `p.resolve`. Folder names compare without case on
`win32` and `darwin`, exactly elsewhere. `userData` is the folder three levels up when the parent folder's name is
`modules` and the grandparent's is `Data`, else `null`, whatever the folder's source. Then, in order (an empty string
counts as unset):
1. `env.WIRETAP_DATA_DIR` set: not `p.isAbsolute` throws `WIRETAP_DATA_DIR must be an absolute path`. When `userData`
   is known and `p.resolve(value)` is `<userData>/Data` or inside it (compared with the case rule above), throw
   `WIRETAP_DATA_DIR must not be inside Foundry's Data folder, which Foundry serves to every visitor; choose a folder
   outside <dataPath>`, where `<dataPath>` is `p.join(userData, 'Data')`. Else `{ folder: p.resolve(value), source:
   'env', userData }`.
2. `userData` known: `{ folder: p.join(userData, 'Wiretap'), source: 'layout', userData }`.
3. Else throw `the module is not inside a Foundry user data folder (<user data>/Data/modules/wiretap); set
   WIRETAP_DATA_DIR to an absolute folder for Wiretap's data` (the text `<user data>` literally).

`moduleRoot()` returns what `defaultConfigRoot()` returns today. The file comment states why the folder sits beside
`Data` (Foundry never touches it on install, update or uninstall; it is outside the folder Foundry's web server serves).

- [ ] **Step 2: Give every store and writer the data folder**

Each file keeps its name, format and modes; only the parent changes from `<root>/.wiretap` to `dataFolder`:
`backups/` (the default backup folder; the link check that covered `.wiretap` covers the data folder),
`agent-scripts.json`, `agent.json`, `write-log.jsonl`, `mcp-<port>.json`, `claude-settings-<port>.json`,
`skills-<port>/` and `skills-<port>-holding/`. `ensureDataFolder` creates the folder recursively at mode 0o700 and
refuses it when it is a symbolic link (a Windows junction counts), exactly as `ensureWiretapDir` did. Every text and
comment that names `.wiretap` names the data folder instead; the agent script store's message "the GM can move it from
the module's .wiretap folder to the recycle bin" becomes "the GM can move it from Wiretap's data folder to the recycle
bin". `createWiretapServer` passes `options.dataFolder` to every store, the skill folder and the terminal manager, and
`startMcpServer` passes `options.dataFolder` to the backup store and the agent script store.

- [ ] **Step 3: Start the terminal in the workspace**

`startFolder(cwd: unknown, defaultFolder: string): StartFolder` in `server/terminal.ts`: a launch with no `cwd` starts
in `defaultFolder` (found), and a `cwd` that is not an existing absolute folder starts there too and is still reported
`found: false` (the `cwd-missing` warning), in place of `process.cwd()`. The launch handler gets `defaultFolder` from
`ensureWorkspace(options.dataFolder)` (mode 0o700 on creation, link refused); when that throws, it logs
`Wiretap sidecar | could not create the terminal workspace: <cause>` and starts that launch in `process.cwd()`.

- [ ] **Step 4: Resolve the folder in `server/index.ts`**

Before `createWiretapServer`: `resolveDataFolder({ moduleRoot: fs.realpathSync.native(moduleRoot()), env: process.env,
platform: process.platform })`; a throw logs `Wiretap sidecar | cannot use a data folder: <message>` and exits 1. The
ready callback prints `Wiretap sidecar | data folder: <folder>` right after the mode line. Keep the result in a typed
constant: Task 3 reads its `userData`.

- [ ] **Step 5: Change the store unit tests to the new parameter**

In the unit test files under Files, a test that passed `root: x` (or `root` positionally) passes the data folder itself
and looks for each file directly in it (`path.join(dataFolder, 'agent-scripts.json')`, not
`path.join(root, '.wiretap', ...)`). A terminal test that expects a launch with no `cwd`, or with a missing `cwd`, to
start in `process.cwd()` now expects `path.join(dataFolder, 'workspace')`. The synthetic fixtures with a space in the
path (the `Some User` paths in `tests/unit/mcpWiring.test.js` and `tests/unit/sidecarPty.test.js`) move to
`D:\Games\Some User\Wiretap\mcp-31417.json` (and the matching settings and skill folder paths), a non-home path that
still holds a space. No other change to any test.

- [ ] **Step 6: Verify**

Run: `npm run typecheck` - Expected: exit 0 (every caller passes a data folder; a missing one is a type error).
Run: `npm run eslint` - Expected: exit 0.
Run:

```bash
npx vitest run tests/unit/mcpConfigFile.test.js tests/unit/backups.test.js tests/unit/agentScripts.test.js tests/unit/skillFolder.test.js tests/unit/writeLog.test.js tests/unit/agentFile.test.js tests/unit/sidecarPty.test.js tests/unit/startAgent.test.js tests/unit/agentRunner.test.js tests/unit/backupTools.test.js tests/unit/mcpWiring.test.js tests/unit/terminalPayloads.test.js
```

Expected: all pass. Then run the Grep tool for `\.wiretap` in `server/`: expected no match.

- [ ] **Step 7: Commit**

```bash
git add server tests/unit
git commit -m "feat: keep the sidecar's files in one data folder outside the module" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 3: Allowed Foundry origins, every sidecar caller in the tests, and one live run

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-sidecar`,
`wiretap:wiretap-mcp-bridge`, `wiretap:wiretap-mcp-sessions`, `wiretap:wiretap-agents`, `wiretap:wiretap-build-test`,
`wiretap:wiretap-addon-skills`.

The owner asked for the module to be release ready; the sidecar accepts only a Foundry page on port 30000, so a user on
any other port cannot connect (spec, "Allowed Foundry origins"). This task makes the sidecar read the allowed page
origins from Foundry's own options file (or `WIRETAP_FOUNDRY_ORIGIN`) at start and passes them, as a required
`allowedOrigins`, to every check that read the fixed list. It also brings every test caller of `createWiretapServer` and
`startMcpServer` to the new options (the previous task made `dataFolder` required; those callers fail until this task),
and ends with one live run whose output the controller shows the owner before Task 5 writes the new tests. Why the check
stays an exact match against a short list: accepting any loopback port would let every local web page the GM opens
reach a sidecar that spawns terminals.

**Files:**
- Create: `server/foundryOrigins.ts`
- Modify: `server/origins.ts` (remove `ALLOWED_ORIGINS`), `server/server.ts` (CORS option and handshake check),
  `server/mcp.ts` (the check near line 1588, `McpServerOptions`), `server/agentFile.ts`, `server/agentRunner.ts`,
  `server/index.ts`
- Modify (callers): every file the Grep tool finds for `createWiretapServer\(|startMcpServer\(` under `tests/` (today:
  `tests/integration/{mcpSessions,resultHandles,claudeRequests,terminal,terminalConnectionDrop,serverStartup}.test.js`,
  `tests/integration/{serverModes,serverDispose,originValidation,gateState,endpointRouting,endpointHealth}.test.js`,
  `tests/integration/{backupPieces,agentRunner}.test.js`,
  `tests/integration/mcpHarness.js`, `tests/unit/contextBudgetHarness.js`, `tests/unit/mcp.test.js`,
  `tests/unit/e2eSidecarStore.test.js`, `tests/e2e/{fullSidecar,gateSidecar,agentSidecar}.mjs` and any other starter
  the search finds), `tests/unit/origins.test.js`, `tests/unit/agentFile.test.js`, `tests/unit/backupTestHelpers.js`,
  `tests/e2e/ports.js`, `tests/e2e/sidecar.js`, `tests/e2e/global-setup.js`, `tests/e2e/addonSkills.spec.js` and any
  e2e spec that opens a file the sidecar writes (Grep `\.wiretap` under `tests/e2e/`)
- Scratch: `debug/release-live.mjs`, dump `debug/dumps/release-live-<UTC>.txt`

**Interfaces:**
- Consumes: Task 2's `resolveDataFolder` result (`userData`) and the `dataFolder` options.
- Produces, in `server/foundryOrigins.ts`:

  ```ts
  export const DEFAULT_FOUNDRY_PORT: number; // 30000
  export const DEV_SERVER_ORIGINS: readonly string[]; // ['http://localhost:30001', 'http://127.0.0.1:30001']
  export interface FoundryOrigins { origins: string[]; source: 'env' | 'options' | 'default'; note?: string }
  export function resolveFoundryOrigins(input: {
     userData: string | null;
     env: Readonly<Record<string, string | undefined>>;
     readOptions: (file: string) => string;
  }): FoundryOrigins;
  ```

- Produces: `isOriginAllowed(origin: string | undefined, allowed: readonly string[]): boolean` (absent, or an exact
  member); `isMcpHostAllowed` unchanged; `parseAgentConfig(text: string, foundryOrigins: readonly string[])` and
  `readAgentFile(dataFolder: string, foundryOrigins: readonly string[])`: the file's `foundryUrl` origin must be in the
  list, and an absent `foundryUrl` means `foundryOrigins[0]` (`DEFAULT_FOUNDRY_URL` is removed);
  `AgentOptions.allowedOrigins: readonly string[]`; `createWiretapServer` options gain required
  `allowedOrigins: readonly string[]` (`agent` becomes `Omit<AgentOptions, 'dataFolder' | 'allowedOrigins'>`);
  `McpServerOptions.allowedOrigins: readonly string[]` (required).
- Produces for tests: `TEST_ALLOWED_ORIGINS` in `tests/unit/backupTestHelpers.js` =
  `['http://localhost:30000', 'http://127.0.0.1:30000', 'http://localhost:30001', 'http://127.0.0.1:30001']`;
  `E2E_FOUNDRY_ORIGINS` in `tests/e2e/ports.js` = `['http://localhost:30000', 'http://127.0.0.1:30000']`;
  `e2eDataFolder(): string` in `tests/e2e/sidecar.js` (returns `process.env.WIRETAP_E2E_DATA_FOLDER`, throws when
  unset).

- [ ] **Step 1: Write `server/foundryOrigins.ts`**

`resolveFoundryOrigins` is pure apart from `readOptions`. An empty string counts as unset. Rules, in order:
1. `env.WIRETAP_FOUNDRY_ORIGIN` set: it must parse with `new URL`, have protocol `http:` or `https:`, and equal
   `new URL(value).origin` (so no path, query, user, trailing slash, upper case or default port), else throw
   `WIRETAP_FOUNDRY_ORIGIN must be one origin such as http://localhost:30000 (scheme, host and port, no path)`. Result:
   `{ origins: [value, ...DEV_SERVER_ORIGINS], source: 'env' }`.
2. `userData` known: read `path.join(userData, 'Config', 'options.json')`. When it reads and parses to a JSON object:
   the port is its `port` when that is an integer from 1 to 65535, else 30000; the scheme is `https` when `sslCert` and
   `sslKey` are both non-empty strings, else `http`. Result: `[<scheme>://localhost:<port>, <scheme>://127.0.0.1:<port>,
   ...DEV_SERVER_ORIGINS]`, `source: 'options'`.
3. Else `['http://localhost:30000', 'http://127.0.0.1:30000', ...DEV_SERVER_ORIGINS]`, `source: 'default'`, with `note`
   only when the file existed but could not be used: `<file> is not valid JSON`, `<file> does not hold a JSON object`,
   or `<file> could not be read (<code>)` for a read error other than `ENOENT` (a missing file has no note).

- [ ] **Step 2: Pass the origins to every check**

`server/origins.ts` keeps `isOriginAllowed` (now with `allowed`) and `isMcpHostAllowed`; its comment states the trust
model (no `Origin`: a local process, trusted). `createWiretapServer` passes `options.allowedOrigins` to the Socket.IO
`cors.origin` and `allowRequest`, to `startMcpServer` (the `/mcp` check), and to `startAgent`. In `server/index.ts`,
after the data folder: `resolveFoundryOrigins({ userData, env: process.env, readOptions: (file) =>
fs.readFileSync(file, 'utf8') })`; a throw logs `Wiretap sidecar | cannot use WIRETAP_FOUNDRY_ORIGIN: <message>` and
exits 1. The ready callback prints, after the data folder line,
`Wiretap sidecar | Foundry page: <origins joined with ', '> (from <source>)` and, when `note` is set,
`Wiretap sidecar | Foundry options: <note>; using the default address`.

- [ ] **Step 3: Bring every test caller to the new options**

Each `createWiretapServer` and `startMcpServer` call in the files under Files passes `dataFolder: scratchRoot('<name>')`
(one new folder per server; `<name>` names the test) and `allowedOrigins: TEST_ALLOWED_ORIGINS`, and drops the per-store
`root` options (`agentScripts: { root }`, `writeLog: { root }`, `backups: { root }`, `skills: { root }`), keeping their
other injections (`trash`, `log`, `now`). A test that reads a sidecar file finds it directly in its `dataFolder`.
`tests/unit/origins.test.js` and `tests/integration/originValidation.test.js` keep their cases with the list passed
in (the case that pinned the fixed list now pins `TEST_ALLOWED_ORIGINS` reaching the server);
`tests/unit/agentFile.test.js` passes `TEST_ALLOWED_ORIGINS` and keeps its cases.

- [ ] **Step 4: Give the e2e run its own data folder**

`tests/e2e/global-setup.js` creates `scratchRoot('e2e-data')` and sets `process.env.WIRETAP_E2E_DATA_FOLDER` to it
before anything else (Playwright passes the global setup's environment to the test workers, and the sidecars they
spawn inherit it). Each e2e starter passes `dataFolder: process.env.WIRETAP_E2E_DATA_FOLDER || scratchRoot('e2e-data')`
(the fallback serves the add-on repositories, whose e2e runs start `tests/e2e/gateSidecar.mjs` without this setup) and
`allowedOrigins: E2E_FOUNDRY_ORIGINS`. `tests/e2e/addonSkills.spec.js` and every spec that opens a sidecar file build
the path from `e2eDataFolder()` (the skill folder is
`path.join(e2eDataFolder(), 'skills-' + SIDECAR_MCP_PORT, '.claude', 'skills')`). `tests/unit/e2eSidecarStore.test.js`
asserts each starter passes `dataFolder` and `allowedOrigins` (replace its `root` assertions).

- [ ] **Step 5: Verify**

Run: `npm run typecheck` and `npm run eslint` - Expected: exit 0.
Run: `npm test` - Expected: every test passes (this task touched every sidecar caller, so the whole suite is the set of
tests that read changed code). Then the Grep tool for `ALLOWED_ORIGINS|DEFAULT_FOUNDRY_URL` in `server/` and `tests/`:
expected no match.

- [ ] **Step 6: One live run (a reading for the owner)**

Write `debug/release-live.mjs` (scratch, gitignored; JSDoc and typed comments still apply) that runs these against
the dev module and appends each output to `debug/dumps/release-live-<UTC>.txt`:
1. A full-mode sidecar (`npx tsx server/index.ts`, ports 31516/31517, `WIRETAP_DATA_DIR` =
   `<repo>/test/tmp/release-live-<UTC>/data`): its start lines; then one terminal launch with no `cwd` through a
   `socket.io-client` connection (`terminal:launch` with `command` `cmd /c cd` on Windows) and the printed folder,
   expected `<that data folder>\workspace`; then a `POST /mcp` with `Origin: http://localhost:31000` (expected 403) and
   with `Origin: http://localhost:30000` (expected not 403).
2. The same start with `WIRETAP_FOUNDRY_ORIGIN=http://localhost:31000`: its `Foundry page:` line and the same two
   requests (expected: 31000 accepted, 30000 refused with 403).
3. `WIRETAP_FOUNDRY_ORIGIN=http://localhost:31000/`: expected exit 1 with the `cannot use WIRETAP_FOUNDRY_ORIGIN` line.
4. `WIRETAP_DATA_DIR=<user data>/Data/x`: expected exit 1 with the `cannot use a data folder` line.
5. Calls of `resolveDataFolder` and `resolveFoundryOrigins` (the script runs under `npx tsx`) for the dev module root
   with no environment override (pure calls; nothing is created): expected `source: 'layout'` with
   `<user data>/Wiretap`, and the origins read from the dev `Config/options.json` (`source: 'options'`, port 30000).

Stop every sidecar it started. Report the dump path and one line per item: what it showed.

- [ ] **Step 7: Commit**

```bash
git add server tests
git commit -m "feat: accept the Foundry page at Foundry's configured address" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 4: Texts that name the data folder

**Agent:** `wiretap:foundry-module-dev`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-client`,
`wiretap:wiretap-backups`, `wiretap:wiretap-scripts`, `wiretap:wiretap-addon-skills`.

The owner asked for the module to be release ready; the sidecar now keeps its files in Wiretap's data folder
(`<user data>/Wiretap`, beside Foundry's `Data` folder), but texts that ship to users and agents still name the module's
`.wiretap` folder (spec, "The data folder", last two bullets). This task rewrites them. Why it matters: a GM or agent
who follows the old text looks in a folder that no longer holds anything.

**Files:**
- Modify: `lang/en.json` (the Backup folder setting hint near line 91, the backup gate hint near line 155),
  `src/bridge/bridgeSettings.js` (near line 59), `skills/wiretap/SKILL.md` (near line 62), `CHANGELOG.md` (line 10),
  `README.md` (every `.wiretap` path; find them with the Grep tool, pattern `\.wiretap/` and `'\.wiretap'`),
  `.gitignore`, the test files that pin these texts (find them with the Grep tool for `in the module folder` under
  `tests/`, for example `tests/unit/bridgeSettings.client.test.js`)
- Modify (local, untracked): `.git/info/exclude`

- [ ] **Step 1: Rewrite the texts with exactly these words**

- `lang/en.json`, Backup folder hint: "Absolute path of the folder the sidecar writes document backups to. Empty uses
  the backups folder in Wiretap's data folder (<user data>/Wiretap/backups)."
- `lang/en.json`, backup gate hint, and `src/bridge/bridgeSettings.js`: the words "(.wiretap/backups in the module
  folder)" become "(the backups folder in Wiretap's data folder)".
- `skills/wiretap/SKILL.md`: the words "the module's `.wiretap/backups`" after `default` become "the backups folder in
  Wiretap's data folder".
- `CHANGELOG.md` line 10: the parenthesis naming `.wiretap/claude-settings-<mcpPort>.json` names
  `claude-settings-<mcpPort>.json` in Wiretap's data folder instead.
- `README.md`: each `<module root>/.wiretap/<name>` or `.wiretap/<name>` becomes `<data folder>/<name>`, and the first
  mention in each section reads "Wiretap's data folder (`<user data>/Wiretap`, see Install and quick start)". Task 12
  writes that section; leave the link text as written here.
- `.gitignore`: remove the `.wiretap/` line; its comment becomes `# Unit-test scratch files.` (the `test/tmp/` line
  stays).
- `.git/info/exclude`: append `.wiretap/`, `claude_codemode_new.bat` and `claude_codemode_resume.bat` (the owner's
  local files; the owner's `.wiretap` folder still holds an agent password; this file is not tracked).

Tests that pin an old text change to the new text, and nothing else.

- [ ] **Step 2: Measure the guide skill**

Run: `npx vitest run tests/unit/shippedSkills.test.js tests/unit/skills.test.js
tests/unit/bridgeSettings.client.test.js` and any test file Step 1 changed. Expected: all pass (`shippedSkills.test.js`
checks the guide against the entry rules of `shared/skills.js`). Report
`(Get-Content -Raw skills/wiretap/SKILL.md).Length` before and after.

- [ ] **Step 3: Verify and commit**

Run: `npm run eslint` - Expected: exit 0. Check every edited line is at most 120 characters.

```bash
git add lang/en.json src/bridge/bridgeSettings.js skills/wiretap/SKILL.md CHANGELOG.md README.md .gitignore tests/unit
git commit -m "docs: name Wiretap's data folder in the shipped texts" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 5: Tests of the data folder, the origins and the e2e data folder guard; the phase e2e run

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-sidecar`,
`wiretap:wiretap-agents`, `wiretap:wiretap-build-test`.

The owner asked for the module to be release ready (spec, "Tests"). The previous tasks built the data folder and the
allowed origins and ran them once live (`debug/dumps/release-live-*.txt`); this task pins them with tests, adds the e2e
guard that fails a run which changed the owner's `<user data>/Wiretap`, and runs the phase's e2e specs. Why the guard:
the e2e suite runs against the owner's dev Foundry, whose user data folder will hold the owner's agent file; no test may
write there. Fail-first proof: see "Test order" in the plan header (`BASE` below is the commit before Task 2, found with
`git log --format=%H -1 --grep="^feat: keep the sidecar's files in one data folder"` followed by `~1`).

**Files:**
- Create: `tests/unit/dataFolder.test.js`, `tests/unit/foundryOrigins.test.js`, `tests/e2e/dataFolderGuard.js`,
  `tests/unit/dataFolderGuard.test.js`
- Modify: `tests/unit/sidecarPty.test.js` (the missing-`cwd` case, if Task 2 left none), `tests/unit/agentFile.test.js`,
  `tests/integration/originValidation.test.js`, `tests/e2e/global-setup.js`, `tests/e2e/global-teardown.js`, any test
  comment the path scan names

**Interfaces:**
- Consumes: `resolveDataFolder`, `resolveFoundryOrigins`, `DEV_SERVER_ORIGINS` (Tasks 2, 3).
- Produces, in `tests/e2e/dataFolderGuard.js`: `listFolder(folder: string): Array<{ path: string, size: number,`
  `mtimeMs: number }> | null` (every file below `folder`, `path` relative with `/`, sorted; `null` when the folder is
  missing), `recordDataFolderListing(userData: string, snapshotFile: string): void`,
  `checkDataFolderListing(userData: string, snapshotFile: string): void` (throws
  `the e2e run changed <folder>: <paths>` naming each added, removed or changed path). Snapshot file:
  `test/state/wiretap-data-listing.json`; `userData` is `path.resolve(repoRoot, '..', '..', '..')`.

- [ ] **Step 1: Write `tests/unit/dataFolder.test.js`**

`W = path.win32`, `X = path.posix`, `ud = 'D:\\Games\\FoundryData'`, `mod = W.join(ud, 'Data', 'modules', 'wiretap')`.
Each case calls `resolveDataFolder({ moduleRoot, env, platform })`. A bare path as a case's second input means
`{ WIRETAP_DATA_DIR: <path> }`; the platform is `win32` unless the case names one:

- resolves the layout on win32: `mod`, `{}`, `win32`; expected
  `{ folder: W.join(ud, 'Wiretap'), source: 'layout', userData: ud }`.
- matches a lower-case data folder on win32: `'D:/Games/FoundryData/data/modules/wiretap'`, `{}`, `win32`; expected
  `userData` `W.resolve('D:/Games/FoundryData')`.
- matches a lower-case data folder on darwin: `'/Games/FoundryData/data/modules/wiretap'`, `{}`, `darwin`; expected
  `userData` `'/Games/FoundryData'`.
- needs the exact case on linux: the darwin path, `{}`, `linux`; expected throws the rule-3 message (exact text from
  Task 2).
- accepts an absolute WIRETAP_DATA_DIR: `mod`, `{ WIRETAP_DATA_DIR: 'E:\\WiretapData' }`, `win32`; expected
  `{ folder: 'E:\\WiretapData', source: 'env', userData: ud }`.
- refuses a relative WIRETAP_DATA_DIR: `mod`, `{ WIRETAP_DATA_DIR: 'WiretapData' }`; expected throws
  `WIRETAP_DATA_DIR must be an absolute path`.
- refuses a folder inside Data: `mod`, `W.join(ud, 'Data', 'x')`; expected throws the inside-Data message naming
  `W.join(ud, 'Data')`.
- refuses the Data folder itself: `mod`, `W.join(ud, 'Data')`; expected same message.
- refuses a path that reaches Data through ..: `mod`, `W.join(ud, 'Wiretap') + '\\..\\Data\\x'`; expected same message.
- refuses Data in other case on win32: `mod`, `'d:\\games\\foundrydata\\data\\x'`; expected same message.
- accepts a folder inside Data when the layout does not match: `'D:\\Dev\\wiretap'`, `W.join(ud, 'Data', 'x')`; expected
  `source: 'env'`, `userData: null`.
- refuses a module outside the layout with no override: `'D:\\Dev\\wiretap'`, `{}`; expected throws the rule-3 message.
- treats an empty WIRETAP_DATA_DIR as unset: `mod`, `{ WIRETAP_DATA_DIR: '' }`; expected `source: 'layout'`.

One more case, "names .wiretap as a path in no tracked file outside docs/": list tracked files with
`git ls-files` (run with `execFileSync` in the repository root), skip `docs/` and files with a NUL byte in their first
8,000 bytes, and fail with every `<file>:<line>` whose line matches

```js
/(?<![\w\\-])\.wiretap(?=[/\\'"`])|\\\.wiretap\\|[/'"`]\.wiretap(?![\w-])/
```

built from joined strings so this file does not match itself (as `noPermanentDelete.test.js` does). The pattern finds
`.wiretap` followed by a slash, backslash or quote, or after a slash or quote, and leaves `flags.wiretap`,
`ui.wiretap`, CSS classes (`'.wiretap__panel'`, `.wiretap-approval`) and the regular expression `/flags\.wiretap/`
alone. One exemption, written in the test with its reason: the line of `tests/unit/gates.test.js` that contains
`'.wiretap']` (a setting key that starts with a dot, not a path). Run the test; fix every test comment it names (say
"the data folder" instead), and report any product file it names (none is expected after Tasks 2 to 4).

- [ ] **Step 2: Write `tests/unit/foundryOrigins.test.js`**

`D = DEV_SERVER_ORIGINS`, `ud = 'D:\\Games\\FoundryData'`, `file = path.join(ud, 'Config', 'options.json')`;
`readOptions` is a stub returning given text or throwing an `Error` with the given `code`. Every result's `origins` ends
with `...D`.

- uses WIRETAP_FOUNDRY_ORIGIN alone: env `http://localhost:31000`; expected
  `origins [ 'http://localhost:31000', ...D ]`, `source 'env'`, `readOptions` not called.
- accepts an https origin: env `https://vtt.example.com`; expected `source 'env'`.
- refuses an override that is not one origin (`it.each`): `http://localhost:31000/game`, `http://localhost:31000/`,
  `ftp://localhost:31000`, `http://localhost:31000 http://127.0.0.1:31000`, `http://LOCALHOST:31000`,
  `http://localhost:80`; expected throws the exact Task 3 message.
- reads the port from the options file: `'{"port": 31000}'`; expected
  `['http://localhost:31000', 'http://127.0.0.1:31000', ...D]`, `'options'`.
- uses 30000 when the port is null: `'{"port": null}'`; expected port 30000, `'options'`.
- uses https when both TLS files are set: `'{"port": 30000, "sslCert": "cert.pem", "sslKey": "key.pem"}'`; expected
  `https://localhost:30000` first, `'options'`.
- stays on http with one TLS file: `'{"sslCert": "cert.pem", "sslKey": ""}'`; expected `http://localhost:30000` first.
- falls back quietly when the file is missing: throws `ENOENT`; expected default pair, `'default'`, `note` undefined.
- falls back with a note on invalid JSON: `'{'`; expected `'default'`, `note` `file + ' is not valid JSON'`.
- falls back when the options file holds no object (`it.each`): `'null'`, `'[]'`; expected `note`
  `file + ' does not hold a JSON object'`.
- falls back with a note when the file cannot be read: throws `EACCES`; expected `note`
  `file + ' could not be read (EACCES)'`.
- uses the default with no user data folder: `userData: null`; expected default pair, `readOptions` not called, no
  `note`.
- treats an empty WIRETAP_FOUNDRY_ORIGIN as unset: env `''`, `'{"port": 31000}'`; expected `'options'`.

- [ ] **Step 3: Extend the existing tests**

- `tests/unit/agentFile.test.js`: "uses the first allowed origin when the file names no foundryUrl" -
  `parseAgentConfig('{"user":"MOCK_AGENT"}', ['http://localhost:31000', ...D])` gives `foundryUrl`
  `'http://localhost:31000'`; "refuses a foundryUrl outside the allowed origins" - `foundryUrl` `http://localhost:30000`
  with the list `['http://localhost:31000']` is refused with the existing problem text naming that list.
- `tests/integration/originValidation.test.js`: "accepts only the origins the server was given" - a server created with
  `allowedOrigins: ['http://localhost:31000']` accepts a Socket.IO handshake and a `POST /mcp` with that `Origin` and
  refuses `http://localhost:30000` (handshake refused, `/mcp` 403).
- `tests/unit/sidecarPty.test.js`: if Task 2 left no case for it, "starts a launch with a missing cwd in the workspace
  and reports it" - `cwd` `'D:\\Games\\missing'` (or a missing scratch path on POSIX) spawns in
  `path.join(dataFolder, 'workspace')` and the state carries the `cwd-missing` warning.
Prove each new case fails at `BASE` by restoring the one product file (`server/agentFile.ts`, `server/server.ts` and
`server/mcp.ts`, `server/terminal.ts`), then restore it.

- [ ] **Step 4: Write the e2e guard and its unit test**

`tests/e2e/dataFolderGuard.js` as in Interfaces; `global-setup.js` calls `recordDataFolderListing` first (before the
build) and `global-teardown.js` calls `checkDataFolderListing` last, so a throw fails the run.
`tests/unit/dataFolderGuard.test.js` (scratch folders from `scratchRoot`): "lists a missing folder as null"; "lists
files with relative paths, sizes and times, sorted" (two files in a subfolder); "passes when nothing changed"; "names an
added, a removed and a changed file" (the thrown message contains each relative path).

- [ ] **Step 5: Run the tests**

Run:

```bash
npx vitest run tests/unit/dataFolder.test.js tests/unit/foundryOrigins.test.js tests/unit/dataFolderGuard.test.js tests/unit/agentFile.test.js tests/unit/sidecarPty.test.js tests/integration/originValidation.test.js
```

Expected: all pass. Run `npm run eslint`: exit 0.

- [ ] **Step 6: The phase e2e run (shared resource)**

Check the shared resources are free (Global Constraints). Run:

```bash
npx playwright test tests/e2e/smoke.spec.js tests/e2e/addonSkills.spec.js tests/e2e/agentScripts.spec.js tests/e2e/writeLog.spec.js tests/e2e/spawn.spec.js tests/e2e/launchWarnings.spec.js tests/e2e/agentRunner.spec.js
```

Expected: every test passes and the teardown's guard does not throw. Report the time it took (the phase limit is 10
minutes; if over, drop `agentRunner.spec.js` and say so). Then, in `../wiretap-lumen`, run
`npx playwright test tests/e2e/presets.spec.js` (it starts Wiretap's gate sidecar without Wiretap's global setup, so it
proves the starter's fallback data folder). Expected: 4 passed. Afterwards `npm run build` in Wiretap, recycle the e2e
chunks with `trash`, and `npm run check:release` (exit 0).

- [ ] **Step 7: Commit**

```bash
git add tests
git commit -m "test: pin the data folder, the allowed origins and the e2e data folder guard" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 6: The sidecar runtime: `node` start, run-time dependencies, Node and install checks, start scripts, manifest

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-sidecar`,
`wiretap:wiretap-build-test`, `foundry-vtt:foundry-packaging`.

The owner asked for the module to be release ready; today the sidecar runs only after a full developer install,
because its runner `tsx` is a development dependency (spec, "Sidecar dependencies and Node version", "Manifests",
"Line endings"). This task makes a plain user install (`npm ci --omit=dev`) enough, makes the start scripts check the
Node version and reinstall when the install is not current, and sets the manifest's compatibility and licence. Why the
install check reads npm's hidden lockfile: npm writes it only at the end of a successful install (Task 1's measurement
4), so a failed or interrupted install, or a newer version's dependencies, are installed again instead of failing later
with a module error that names nothing useful. Fallback branch (Global Constraints say `SIDECAR_RUNNER` is `tsx`):
`server:start` and `server:mcp` keep `tsx server/index.ts`, `tsx` moves to `dependencies`, and `NODE_RANGE` is
`^22.12.0 || >=24.0.0` (major 22 with minor at least 12).

**Files:**
- Create: `scripts/check-node.mjs`, `scripts/check-install.mjs`
- Modify: `package.json`, `package-lock.json` (npm writes it), `scripts/start-wiretap.sh`, `scripts/start-wiretap.cmd`,
  `module.json`, `.gitattributes`; rename `LICENSE-MIT` to `LICENSE` (`git mv`) and update every tracked mention of
  `LICENSE-MIT` (Grep tool)
- Scratch: `test/tmp/release-run-<UTC>/`, dump `debug/dumps/release-runtime-<UTC>.txt`

**Interfaces:**
- Produces: `scripts/check-node.mjs` exports `NODE_RANGE = '^22.18.0 || >=24.0.0'` and
  `isSupportedNode(version: string): boolean` (a leading `v` is ignored; true for major 22 with minor at least 18, or
  major 24 and up). `scripts/check-install.mjs` exports `installIsCurrent(lock: object, hiddenLock: object | null):
  boolean`. Both run their check when started as a script (`import.meta.url === pathToFileURL(process.argv[1]).href`)
  and do nothing on import; both are plain JavaScript that Node 14 can parse (no top-level `await`). Task 7 tests them.

- [ ] **Step 1: `package.json`**

`server:start` = `node server/index.ts`, `server:mcp` = `node server/index.ts --mcp-only`; `server` stays
`tsx watch server/index.ts` and `tsx` stays in `devDependencies`. Move `@xterm/xterm`, `@xterm/addon-fit` and
`html-to-image` to `devDependencies` (Vite bundles them; nothing at run time imports them). `dependencies` then holds
exactly `@modelcontextprotocol/sdk`, `node-pty`, `playwright-core`, `socket.io`, `trash`, `zod`. `engines.node` stays
`NODE_RANGE`. Run `npm install --ignore-scripts` so the lock marks the moved packages `dev`; check with
`git diff --stat package-lock.json` that only `dev` flags and the root entry changed.

- [ ] **Step 2: The two checks**

`check-node.mjs` as a script: on an unsupported `process.version` print
`Wiretap needs Node.js ^22.18.0 || >=24.0.0; this is <version>. Install a supported Node.js and run this again.` and
exit 1; else exit 0 silently. `installIsCurrent`: false when `hiddenLock` is `null`; else true when every entry of
`lock.packages` other than the root `""` and those marked `dev`, `optional` or `devOptional` is listed in
`hiddenLock.packages` at the same `version`. As a script, in the module root (resolved from its own location), it reads
`package-lock.json` and `node_modules/.package-lock.json` (missing counts as `null`) and exits 0 when current, else 1.

- [ ] **Step 3: Start scripts**

`scripts/start-wiretap.sh`: after the `node` check, `node scripts/check-node.mjs || exit 1`; the install line becomes
`node scripts/check-install.mjs || { echo "Installing dependencies..."; npm ci --omit=dev || exit 1; }`.
`scripts/start-wiretap.cmd`: `node scripts\check-node.mjs || (pause & exit /b 1)`; then `node scripts\check-install.mjs`
and, on its failure, `echo Installing dependencies...` and `call npm ci --omit=dev`, stopping with `pause` and
`exit /b 1` when that fails. Everything else in both scripts stays.

- [ ] **Step 4: Manifest, licence and line endings**

`module.json`: `compatibility` `{ "minimum": "14.370", "verified": "14.370", "maximum": "14" }`;
`license` `"https://github.com/Solidor777/wiretap/blob/main/LICENSE"`; `manifest` and `download` unchanged.
`git mv LICENSE-MIT LICENSE`. `.gitattributes` gains `*.sh text eol=lf`, `*.cmd text eol=crlf` and
`skills/** text eol=lf`; then `git add --renormalize .` and check `git status --short` lists only files this task means
to change (report any other file).

- [ ] **Step 5: Run it once end to end (a reading)**

Copy `server/`, `shared/`, `scripts/`, `package.json`, `package-lock.json` into
`test/tmp/release-run-<UTC>/ud/Data/modules/wiretap/`. Record in `debug/dumps/release-runtime-<UTC>.txt`:
`node scripts/check-node.mjs; echo $?` on the dev Node (expected 0); `node scripts/check-install.mjs; echo $?` in the
dev repository (expected 0) and in the copy (expected 1); then `sh scripts/start-wiretap.sh` in the copy with
`WIRETAP_PORT=31516`, `WIRETAP_MCP_PORT=31517` and no `WIRETAP_DATA_DIR` (the copy sits in a user data layout under
`test/tmp/`, so its data folder is `test/tmp/release-run-<UTC>/ud/Wiretap`): the "Installing dependencies..." line,
the start lines through the MCP ready line, then stop it (end the process tree); start it again and record that it
does not install. Expected: the `data folder:` line names `.../ud/Wiretap`.

- [ ] **Step 6: Verify and commit**

Run: `npm run typecheck`, `npm run eslint`,
`npx vitest run tests/unit/buildOutput.test.js tests/integration/serverModes.test.js` - Expected: exit 0.

```bash
git add package.json package-lock.json scripts/check-node.mjs scripts/check-install.mjs scripts/start-wiretap.sh scripts/start-wiretap.cmd module.json .gitattributes LICENSE LICENSE-MIT
git commit -m "build: run the sidecar on Node alone from a user install" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

(Add the files that named `LICENSE-MIT`.)

---

### Task 7: Tests of the runtime checks and the run-time dependency rule

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test`.

The owner asked for the module to be release ready (spec, "Tests"). The previous task added the Node check, the install
check and the dependency rule and ran them once (`debug/dumps/release-runtime-*.txt`); this task pins them. Why the
dependency test: a package imported by the sidecar but left in `devDependencies` breaks every user install, and a
browser-only package left in `dependencies` is installed on every user's machine for nothing.

**Files:**
- Create: `tests/unit/checkNode.test.js`, `tests/unit/checkInstall.test.js`, `tests/unit/runtimeDependencies.test.js`

**Interfaces:**
- Consumes: `NODE_RANGE`, `isSupportedNode` (`scripts/check-node.mjs`), `installIsCurrent`
  (`scripts/check-install.mjs`).

- [ ] **Step 1: Write the three files**

- `checkNode.test.js`: "states the engines range" - `NODE_RANGE` equals `package.json` `engines.node`; "refuses
  versions below the floor" - `it.each(['22.17.1', '23.5.0', '20.19.0'])` false; "accepts supported versions" -
  `it.each(['22.18.0', '24.0.0', '26.11.1', 'v22.18.0'])` true. (Fallback branch: `22.11.0` refused and `22.12.0`
  accepted in place of `22.17.1` and `22.18.0`.)
- `checkInstall.test.js`, with a synthetic lock `{ packages: { '': { version: '0.0.0' }, 'node_modules/mock-a': {`
  `version: '1.0.0' }, 'node_modules/mock-dev': { version: '2.0.0', dev: true }, 'node_modules/mock-opt': { version:`
  `'3.0.0', optional: true }, 'node_modules/mock-devopt': { version: '4.0.0', devOptional: true } } }`: "needs an
  install without the hidden lockfile" (`null` → false); "needs an install when a package is missing"; "needs an install
  when a package is at another version" (`mock-a` `1.0.1`); "needs an install when the lock is newer" (lock `mock-a`
  `1.1.0`, hidden `1.0.0`); "accepts a complete install" (hidden lists only `mock-a` `1.0.0` → true); "ignores dev,
  optional and devOptional packages and the root entry" (same hidden, true).
- `runtimeDependencies.test.js`: "dependencies are exactly what the sidecar imports" - collect the package names of
  every static `import ... from '<x>'`, `import '<x>'` and `export ... from '<x>'` in `server/**/*.ts` and
  `shared/**/*.js`, skipping specifiers that start with `.` or `node:` and names in `builtinModules` (`node:module`);
  the name is the first path part, or the first two for a `@scope/` name; the sorted set equals the sorted
  `Object.keys(dependencies)` (plus `tsx` in the fallback branch). "the start scripts run the sidecar with node" -
  `scripts['server:start']` is `'node server/index.ts'` and `scripts['server:mcp']` is
  `'node server/index.ts --mcp-only'` (`tsx` in the fallback).

- [ ] **Step 2: Run them, and show the dependency test fails before Task 6**

Run: `npx vitest run tests/unit/checkNode.test.js tests/unit/checkInstall.test.js
tests/unit/runtimeDependencies.test.js` Expected: all pass. Then `git restore --source=<commit before Task 6> --
package.json`, run `npx vitest run
tests/unit/runtimeDependencies.test.js` (expected: FAIL naming the three browser packages and the `tsx` start script),
and `git restore --source=HEAD -- package.json` with `git diff --exit-code package.json`.

- [ ] **Step 3: Commit**

```bash
git add tests/unit/checkNode.test.js tests/unit/checkInstall.test.js tests/unit/runtimeDependencies.test.js
git commit -m "test: pin the Node check, the install check and the run-time dependencies" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 8: The staging script and the smoke test, run once

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test`,
`foundry-vtt:foundry-packaging`.

The owner asked for the module to be release ready (spec, "The staging script" and the smoke test under "The
workflows"). This task writes the allow-list stager every repository shares, Wiretap's own allow-list, and the smoke
test that starts the sidecar from the staged files, and runs both once locally. Why an allow-list: a new file ships
only when someone adds it, never by default. Why the smoke test runs from the staged copy: a release whose sidecar was
never started from the zip's own files could miss a run-time dependency or a file left out of the list.
`scripts/lib/releaseStage.mjs` is identical in the three repositories, like `scripts/lib/moduleBuildCheck.mjs`: write
nothing Wiretap-specific in it.

**Files:**
- Create: `scripts/lib/releaseStage.mjs`, `scripts/stage-release.mjs`, `scripts/smoke-sidecar.mjs`
- Scratch: `test/tmp/release-stage-<UTC>/`, dump `debug/dumps/release-stage-<UTC>.txt`

**Interfaces:**
- Produces, in `scripts/lib/releaseStage.mjs` (plain JavaScript, no dependency):
  - `releaseVersion({ tag, manifest, packageJson, lock }): string` - `tag` must be `'v' + manifest.version`;
    `packageJson.version`, `lock.version` and `lock.packages[''].version` must equal it when given; a mismatch throws
    `<what> is <value> but the release version is <version>` (`<what>`: `the tag`, `package.json`, `package-lock.json`).
  - `releaseManifest(manifest, { repoUrl, id, version }): object` - a copy with `manifest`
    `<repoUrl>/releases/latest/download/module.json` and `download` `<repoUrl>/releases/download/v<version>/<id>.zip`;
    throws `module.json "manifest" must be <expected>` when the tracked `manifest` is not that `latest` URL.
  - `changelogSection(text, version): string` - the trimmed body under `## <version>` up to the next `## `; missing or
    empty throws `CHANGELOG.md has no section for <version>`.
  - `expandAllowList(entries, listTracked, buildOutputs): string[]` - an entry ending in `/` expands to
    `listTracked(entry)` (sorted; none throws `<entry> holds no tracked file`); a file entry must be in
    `listTracked(entry)` unless it is in `buildOutputs`, else throws `<entry> is in the release list but not tracked by
    git`. Result sorted, without duplicates.
  - `stageRelease({ root, out, files, manifest }): void` - throws `<out> already exists` when `out` exists (nothing is
    overwritten or deleted); throws naming each manifest file (`esmodules`, `styles`, `languages[].path`) missing from
    `files`, and each `findMissingBuildFiles(root)` reports (`scripts/lib/moduleBuildCheck.mjs`); copies each file to
    the same relative path under `out`; writes `manifest` (already released) as `out/module.json` with 3-space indent
    and a final newline.
- Produces, in `scripts/stage-release.mjs`: `export const RELEASE_FILES: readonly string[]` = `module.json`,
  `package.json`, `package-lock.json`, `LICENSE`, `README.md`, `CHANGELOG.md`, `dist/index.js`, `dist/style.css`,
  `lang/`, `skills/`, `server/`, `shared/`, `scripts/start-wiretap.cmd`, `scripts/start-wiretap.sh`,
  `scripts/check-node.mjs`, `scripts/check-install.mjs` (no `dist/index.js.map`: it carries the source text). As a
  script: `--tag <tag> --out <folder>` (both required; a missing one exits 1 naming it), runs `releaseVersion`,
  `releaseManifest` (`repoUrl` from the tracked `module.json` `url`, `id` from its `id`), `changelogSection`,
  `expandAllowList` (with `git ls-files -- <entry>`), `stageRelease`, writes `<out>-notes.md`, and prints each staged
  path, one per line. The file staged as `module.json` is the released copy (not the tracked one).
- Produces: `scripts/smoke-sidecar.mjs <staged folder> <user data>` (not shipped).

- [ ] **Step 1: Write `releaseStage.mjs` and `stage-release.mjs`**

Each function's JSDoc states its rule. Reuse `findMissingBuildFiles`; do not copy it.

- [ ] **Step 2: Write `smoke-sidecar.mjs`**

In order, exiting 1 with the collected output on any failure:
1. `npm ci --omit=dev` in the staged folder (`shell: true` on Windows so `npm.cmd` runs).
2. A `node -e` in the staged folder that `require`s `node-pty` and spawns `sh -c 'echo ok'` (`cmd.exe /c echo ok` on
   `win32`); expect the output to contain `ok`.
3. Spawn `node server/index.ts` directly (no `npm run`, so `SIGTERM` reaches it) in the staged folder with
   `WIRETAP_DATA_DIR` and `WIRETAP_FOUNDRY_ORIGIN` removed from its environment (`WIRETAP_PORT` and `WIRETAP_MCP_PORT`
   pass through).
4. Wait up to 60,000 ms (a process start, not a wait inside a page) for `Wiretap MCP | ready on`; then check: the
   `Wiretap sidecar | data folder: ` line's path and `path.join(<user data>, 'Wiretap')`
   are equal after `fs.realpathSync.native` on both (the folder exists by then); the `Foundry page:` line is
   `http://localhost:30000, http://127.0.0.1:30000, http://localhost:30001, http://127.0.0.1:30001 (from default)`; no
   output line before the ready line contains `could not` or `cannot`.
5. Send `SIGTERM`, wait for the exit, print `smoke test passed`, exit 0. An early exit of the sidecar fails the test.

- [ ] **Step 3: Run it once end to end (a reading)**

Check `dist/` is free (no build or e2e run), run `npm run build`, recycle any e2e chunks with `trash`, run
`npm run check:release`. Then, with `<s>` = `test/tmp/release-stage-<UTC>`:
`node scripts/stage-release.mjs --tag v<version in module.json> --out <s>/ud/Data/modules/wiretap` and
`WIRETAP_PORT=31516 WIRETAP_MCP_PORT=31517 node scripts/smoke-sidecar.mjs <s>/ud/Data/modules/wiretap <s>/ud`. Save
both outputs, `<s>/ud/Data/modules/wiretap-notes.md` and the staged `module.json` to
`debug/dumps/release-stage-<UTC>.txt`. Expected: the staged list holds no path under `src/`, `tests/`, `docs/`,
`.claude/`, `node_modules/` (before the smoke test's install) and no `.bat`; the released `download` names
`releases/download/v<version>/wiretap.zip`; `smoke test passed`. A second run with the same `--out` exits 1 with
`already exists` (record it).

- [ ] **Step 4: Verify and commit**

Run: `npm run eslint` - Expected: exit 0 (`scripts/` is outside eslint; check the 120-column wrap by eye).

```bash
git add scripts/lib/releaseStage.mjs scripts/stage-release.mjs scripts/smoke-sidecar.mjs
git commit -m "build: stage an allow-listed release and smoke-test its sidecar" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 9: Tests of the stager and the allow-list

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test`.

The owner asked for the module to be release ready (spec, "Tests"). The previous task wrote the stager and ran it once
(`debug/dumps/release-stage-*.txt`); this task pins it. `tests/unit/releaseStage.test.js` is copied unchanged into
both add-ons later, so it uses no Wiretap file, only scratch folders under `test/tmp/` (created with
`fs.mkdirSync(..., { recursive: true })` and a unique `<timestamp>-<pid>-<counter>` name, so it runs in the add-ons,
which have no `scratchRoot` helper).

**Files:**
- Create: `tests/unit/releaseStage.test.js`, `tests/unit/releaseFiles.test.js`

**Interfaces:**
- Consumes: the five exports of `scripts/lib/releaseStage.mjs` and `RELEASE_FILES` of `scripts/stage-release.mjs`
  (Task 8).

- [ ] **Step 1: Write `releaseStage.test.js`**

With `manifest = { id: 'mock-module', version: '1.2.3', url: 'https://github.com/MOCK_OWNER/mock-module', manifest:`
`'https://github.com/MOCK_OWNER/mock-module/releases/latest/download/module.json', esmodules: ['dist/index.js'],`
`languages: [{ path: 'lang/en.json' }] }`:
- "accepts matching versions" - tag `v1.2.3`, package `1.2.3`, lock `{ version: '1.2.3', packages: { '': { version:`
  `'1.2.3' } } }` → `'1.2.3'`; "refuses a version mismatch" - `it.each` over the tag `v1.2.4`, the package `1.2.4`, the
  lock `version` `1.2.4` and the lock root `1.2.4`: throws naming the wrong value and `1.2.3`.
- "writes the released manifest URLs" - `download` `https://github.com/MOCK_OWNER/mock-module/releases/download/v1.2.3/`
  `mock-module.zip` and `manifest` unchanged; "refuses a wrong latest URL" - tracked `manifest` ending
  `/releases/download/v1.2.3/module.json` throws `module.json "manifest" must be ...`.
- "reads the changelog section" - `'# Changelog\n\n## 1.2.3\n\n- MOCK change\n\n## 1.2.2\n\n- old\n'` →
  `'- MOCK change'`; "refuses a missing section" - version `9.9.9` throws `CHANGELOG.md has no section for 9.9.9`.
- "takes only tracked files from a folder" - `listTracked` stub returns `['lang/en.json']` for `lang/` (an untracked
  `lang/notes.md` exists on disk) → `['lang/en.json', ...]` without `lang/notes.md`; "refuses an untracked file entry";
  "accepts an untracked build output named by the manifest" (`dist/index.js` in `buildOutputs`).
- "refuses an existing output folder" - `out` created first: throws `already exists` and the folder's one marker file
  is unchanged; "refuses a manifest file missing from the list" - `files` without `lang/en.json` throws naming it.
- "stages the listed files and the released manifest" - two files copied byte for byte; `out/module.json` parses to the
  released copy.

- [ ] **Step 2: Write `releaseFiles.test.js`**

"ships nothing from source, tests, docs or local files" - no `RELEASE_FILES` entry starts with `src/`, `tests/`,
`docs/`, `.claude/` or `node_modules/`, and none ends in `.bat`; "lists every file the manifest names" - each
`module.json` `esmodules`, `styles` and `languages[].path` entry is listed or lies under a listed folder.

- [ ] **Step 3: Run and commit**

Run: `npx vitest run tests/unit/releaseStage.test.js tests/unit/releaseFiles.test.js` - Expected: all pass.
Run: `npm run eslint` - Expected: exit 0.

```bash
git add tests/unit/releaseStage.test.js tests/unit/releaseFiles.test.js
git commit -m "test: pin the release stager and the allow-list" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 10: No personal home path in Wiretap's tracked files

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test`.

The owner asked for the module to be release ready, and the repository is public: tracked plan and bug files hold the
owner's personal home path (spec, "Personal paths"). This task replaces every one with `<home>` and adds a test that
fails on any new one, so a plan written later fails the suite instead of leaking a path.
`tests/unit/noPersonalPaths.test.js` is copied unchanged into both add-ons.

**Files:**
- Modify: every tracked file the test of Step 1 names (today `docs/CLOSED_BUGS.md`, 16 files under `docs/plans/` and
  `docs/specs/2026-12-20-wiretap-release-design.md`, which quotes a `Some User` fixture path;
  `tests/unit/mcpWiring.test.js` and `tests/unit/sidecarPty.test.js` were moved in Task 2)
- Create: `tests/unit/noPersonalPaths.test.js`

- [ ] **Step 1: Write the test and read what it names (a reading)**

"holds no personal home path in a tracked text file": list tracked files with `git ls-files` (`execFileSync` in the
repository root), skip files with a NUL byte in their first 8,000 bytes, and fail with every `<file>:<line>` that
matches `/[A-Za-z]:[\\/]users[\\/](?!<)[^\\/\s]/i` (a drive letter, a slash or backslash, `Users`, a slash or backslash
and a name that does not start with `<`; `<home>` and `<name>` placeholders pass). The pattern in the file is built from
joined strings, so the file does not match itself. Run it: expected FAIL naming the files above. Save the failure output
to `debug/dumps/release-personal-paths-<UTC>.txt`.

- [ ] **Step 2: Replace each path**

Each `C:/Users/<name>` and `C:\Users\<name>` (any case, either slash) becomes `<home>`, keeping the rest of the path
(`<home>/.claude/work/...`). The `Some User` fixture path quoted in the release design becomes
`D:\Games\Some User\Wiretap\mcp-31417.json`. Change nothing else in those files.

- [ ] **Step 3: Run and commit**

Run: `npx vitest run tests/unit/noPersonalPaths.test.js` - Expected: PASS. Run `npm run eslint`: exit 0.

```bash
git add tests/unit/noPersonalPaths.test.js docs
git commit -m "docs: keep personal home paths out of tracked files" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 11: The release workflow, pushed with the branch

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test`.

The owner asked for the module to be release ready (spec, "The workflows"). This task lets the CI workflow be called by
another workflow and writes `release.yml`, which on a version tag runs the CI job, builds, stages, smoke-tests, zips and
publishes, and on a manual run does all of that except publishing and keeps the zip as a workflow artifact. Why only
GitHub's own actions and the `gh` CLI: no third-party code may hold a token that can write to the repository. Why the
release job does not use `cache: npm`: no restored cache may reach a published zip. The manual dry run cannot run from
this branch: GitHub runs a `workflow_dispatch` workflow only when the file exists on the default branch (read:
docs.github.com, "Events that trigger workflows", `workflow_dispatch` note), so Task 13 runs it after the merge.

**Files:**
- Modify: `.github/workflows/ci.yml` (add `workflow_call:` to `on`; nothing else)
- Create: `.github/workflows/release.yml`

- [ ] **Step 1: Write `release.yml` with exactly these values**

```yaml
name: release

on:
  push:
    tags: ['v*']
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  group: release-${{ github.ref }}
  cancel-in-progress: false

jobs:
  verify:
    uses: ./.github/workflows/ci.yml

  release:
    needs: verify
    runs-on: ubuntu-26.04
    timeout-minutes: 20
    permissions:
      contents: write
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v7
        with:
          node-version: 22.18.0
      - name: Tagged commit is on main
        if: github.event_name == 'push'
        run: git merge-base --is-ancestor "$GITHUB_SHA" origin/main
      - name: Release tag
        run: |
          if [ "$GITHUB_EVENT_NAME" = "push" ]; then
            echo "TAG=$GITHUB_REF_NAME" >> "$GITHUB_ENV"
          else
            echo "TAG=v$(node -p "require('./module.json').version")" >> "$GITHUB_ENV"
          fi
      - run: npm ci
      - run: npm run build
      - run: npm run check:release
      - name: Stage
        run: node scripts/stage-release.mjs --tag "$TAG" --out "$RUNNER_TEMP/ud/Data/modules/wiretap"
      - name: Smoke test the staged sidecar
        run: node scripts/smoke-sidecar.mjs "$RUNNER_TEMP/ud/Data/modules/wiretap" "$RUNNER_TEMP/ud"
      - name: Zip
        run: |
          cd "$RUNNER_TEMP/ud/Data/modules/wiretap" && zip -r -X "$GITHUB_WORKSPACE/wiretap.zip" . -x 'node_modules/*'
          unzip -l "$GITHUB_WORKSPACE/wiretap.zip"
      - name: Publish
        if: github.event_name == 'push'
        env:
          GH_TOKEN: ${{ github.token }}
        run: |
          VERSION=$(node -p "require('./module.json').version")
          PRERELEASE=""
          case "$VERSION" in
            *-*) PRERELEASE="--prerelease" ;;
          esac
          gh release create "$TAG" wiretap.zip "$RUNNER_TEMP/ud/Data/modules/wiretap/module.json" --verify-tag \
            --title "Wiretap $VERSION" --notes-file "$RUNNER_TEMP/ud/Data/modules/wiretap-notes.md" $PRERELEASE
      - name: Keep the dry-run zip
        if: github.event_name == 'workflow_dispatch'
        uses: actions/upload-artifact@v7
        with:
          name: wiretap-dry-run
          path: wiretap.zip
```

`node-version` is `NODE_FLOOR`. `actions/upload-artifact@v7` is the current major (read with
`gh api repos/actions/upload-artifact/releases/latest --jq .tag_name`, `v7.0.2` on 2026-12-20; check it again and use
the major it prints). The zip holds `module.json` at its root (Foundry's installer looks for it there). The
`-x 'node_modules/*'` on the `zip` line keeps out the `node_modules/` the smoke test's `npm ci --omit=dev` leaves in the
staged folder; every user installs it at the first start.

- [ ] **Step 2: Check the token scope**

Run (PowerShell):
`Select-String -Path .github/workflows/release.yml -Pattern 'secrets\.|pull_request|uses: (?!actions/|\./\.github/)'`
Expected: no output. `Select-String -Path .github/workflows/release.yml -Pattern 'contents: write'` prints exactly one
line, inside the `release` job.

- [ ] **Step 3: Commit, push and open the pull request**

```bash
git add .github/workflows/ci.yml .github/workflows/release.yml
git commit -m "ci: release from a version tag, with a manual dry run" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
git push -u origin release
```

If `gh pr list --head release --state open` prints nothing, open a draft with
`gh pr create --draft --base main --head release --title "Make Wiretap release ready" --body-file <file>`, where the
body file says in a few lines what the branch does and ends with:

```text
🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum
```

- [ ] **Step 4: Watch the pull request's CI run to green**

Run `gh run list --workflow ci.yml --branch release --limit 1 --json databaseId,headSha,status` (the `headSha` equals
`git rev-parse HEAD`), then `gh run watch <id>`. Expected: success. A failure in a test new to this plan is fixed here
(commit `fix: ...`, push, watch again); any other failure is classed by the Linux CI design's triage rules
(`docs/specs/2026-12-20-wiretap-linux-ci-design.md`) and reported. Save `gh run view <id> --log` to
`debug/dumps/release-pr-ci-<UTC>.log`.

---

### Task 12: README: install and quick start, data folder, environment, releasing

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-sidecar`.

The owner asked for the module to be release ready; the README never tells a user how to install Wiretap or start its
sidecar (spec, "README" and "Releasing"). This task writes the user section the spec describes and the release
checklist. Why it is near the top: a new user must get from nothing to a connected tab by following the README alone.

**Files:**
- Modify: `README.md` (new section after the opening paragraph; "Running the sidecar" near line 52 moves into it; the
  environment variable list; "Development" near line 6; the 14.364 known limit; "Origin validation" near line 1314)

- [ ] **Step 1: Write "Install and quick start"**

Right after the opening paragraph and ahead of "Development", with these parts, each with the content the spec lists
under "README": **What you need** (Foundry 14, build 14.370 or later, opened at `http://localhost:<port>` or
`http://127.0.0.1:<port>` on the same computer; the port read from `Config/options.json` at each start;
`WIRETAP_FOUNDRY_ORIGIN` for any other address, example `http://localhost:31000`; Node.js `NODE_RANGE` with npm; Claude
Code for the terminal; network access on the first start; Linux build tools for node-pty with the Debian/Ubuntu and
Fedora commands; tested platforms: Windows every test, Linux unit and integration tests in CI, macOS untested),
**Install** (the manifest URL `https://github.com/Solidor777/wiretap/releases/latest/download/module.json`; a clone runs
`npm ci` then `npm run build`), **Start the sidecar** (the two start scripts; the first start checks Node and runs
`npm ci --omit=dev`; keep the window open), **First connection**, **Where your data is** (`<user data>/Wiretap/` and
its contents, `workspace/`, `WIRETAP_DATA_DIR` never inside `Data`; removed by hand to the recycle bin),
**Updating** (stop the sidecar first; the next start reinstalls; keep your own files in `workspace/`),
**Safety in one paragraph**, **Known limits** (one line each with a link: tab capture on a custom agent browser, the
terminal button limits, `describe_schema` checked only on the core classes and one system, English only). The current
"Running the sidecar" content moves in under "Start the sidecar" without loss.

- [ ] **Step 2: The rest of the README**

The environment variable list gains `WIRETAP_DATA_DIR` and `WIRETAP_FOUNDRY_ORIGIN` (each one line: what it sets, its
default, the rules from Tasks 2 and 3). "Origin validation" states the origins come from `Config/options.json` or
`WIRETAP_FOUNDRY_ORIGIN`, plus the dev-server pair. The 14.364 known limit is removed. "Development" gains "Releasing":
the four checklist steps of the spec's "Releasing" section, plus: set each add-on's `requires` `wiretap`
`compatibility.minimum` to Wiretap's new version; run the release workflow by hand on `main`
(`gh workflow run release.yml --ref main`) and install its zip once before the first tag. Fallback branch: the Node
range and runner text use the fallback values.

- [ ] **Step 3: Check and commit**

Every edited line is at most 120 characters (check with PowerShell
`Get-Content README.md | Where-Object { $_.Length -gt 120 }`: expected no output for lines you edited). Run
`npx vitest run tests/unit/dataFolder.test.js tests/unit/noPersonalPaths.test.js`: both pass.

```bash
git add README.md
git commit -m "docs: install and quick start, data folder and release checklist" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

Push the branch (`git push`) so the pull request carries the README.

---

### Task 13: The release workflow's manual dry run (after the branch merges)

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test`.

The owner asked for the module to be release ready; the spec makes a green dry run the check of the release workflow
itself and a condition of the first release. GitHub runs a manual workflow only from a file on the default branch, so
this task starts only once the `release` branch has merged into `main` (the controller merges it after the final review;
this task does not merge). It publishes nothing and pushes no tag.

**Files:**
- Modify: `docs/PROGRESS.md` (the dry-run reading)
- Dumps: `debug/dumps/release-dry-run-<UTC>.log`, `debug/dumps/release-dry-run-<UTC>/` (the downloaded artifact)

- [ ] **Step 1: Check the precondition**

Run `gh api repos/Solidor777/wiretap/contents/.github/workflows/release.yml?ref=main --jq .path`. Expected:
`.github/workflows/release.yml`. Anything else: stop and report "not merged yet".

- [ ] **Step 2: Run and watch**

`gh workflow run release.yml --ref main`; find the run with
`gh run list --workflow release.yml --limit 1 --json databaseId,event,status` (`event` `workflow_dispatch`), then
`gh run watch <id>`. Expected: success. Save `gh run view <id> --log` to the dump. A failure is fixed on a new branch
cut from `main` through a pull request, then this task runs again; report each fix.

- [ ] **Step 3: Read the run (readings, then the verdict)**

From the log: the staged file list (the `Stage` step), the smoke test's `smoke test passed` and its data folder and
`Foundry page` lines, the `unzip -l` listing, and whether the `zip` command was found (measurement 5; if it was missing,
add an `apt-get install -y zip` step before `Zip` and run again). Download the artifact:
`gh run download <id> -n wiretap-dry-run -D debug/dumps/release-dry-run-<UTC>`. Expected: `module.json` at the zip
root with `download` `.../releases/download/v<version>/wiretap.zip`; no entry under `src/`, `tests/`, `docs/`,
`.claude/`, `node_modules/` and no `.bat`; every staged path present.

- [ ] **Step 4: Record and commit**

Add the readings (run id and URL, staged file count, zip size, smoke lines, measurement 5) to `docs/PROGRESS.md`; commit
on a branch from `main` through a pull request (`docs: record the release dry run`). Report, for the owner: the dump
paths, and what waits for the owner - the first version numbers and the compatibility policy (spec, "Decisions for the
owner"), measurement 6 (Foundry boots with a `Wiretap` folder), measurement 7 and the owner-attended install-and-update
test on a throwaway user data folder, and moving the owner's own `.wiretap` files (agent file, saved scripts, backups,
write log) into `<user data>/Wiretap`.

---

### Task 14: Wiretap tracking documents

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`.

The owner asked for the module to be release ready; the project requires the tracking documents current before a plan is
complete (spec, "Documentation"). `docs/PLAN.md` stays forward-looking (no as-built notes, measured results, counts or
dates); history goes to `docs/PROGRESS.md`. Runs on the `release` branch before the merge (Task 13 adds only its
dry-run reading afterwards).

**Files:**
- Modify: `docs/PLAN.md`, `docs/PROGRESS.md`, `docs/TODO.md`, `docs/POST_WORK_FINDINGS.md` (only for anomalies the
  tasks reported), `docs/OPEN_BUGS.md` and `docs/CLOSED_BUGS.md` (only for bugs found during this plan)

- [ ] **Step 1: `docs/PLAN.md`**

Edit in place, where the plan names `.wiretap`, the fixed origins, the sidecar runner or packaging, the decisions for:
the data folder (`<user data>/Wiretap` beside `Data`, `WIRETAP_DATA_DIR`, never inside `Data`, the terminal's
`workspace/`); the sidecar runtime (Node type stripping, the floor `NODE_RANGE`, `dependencies` exactly what `server/`
and `shared/` import); the allowed Foundry origins (`Config/options.json`, `WIRETAP_FOUNDRY_ORIGIN`, the dev-server
pair); the release pipeline (allow-list, tag workflow, Linux build, major-tag pinning of GitHub's own actions, the dry
run). Find each place with the Grep tool (`\.wiretap|30000|tsx|release|packag` in `docs/PLAN.md`).

- [ ] **Step 2: `docs/PROGRESS.md`, `docs/TODO.md` and the bug files**

`docs/PROGRESS.md`: one entry in the style of the latest: what was built, the test files with their pass counts
(MEASURED with the command below), the live runs and their dumps. `docs/TODO.md`: the dispatcher entry is already gone
(check); the add-on skills entry's `.wiretap/skills-<mcpPort>/` becomes `skills-<mcpPort>/` in Wiretap's data folder;
nothing else changes.

```bash
npx vitest run tests/unit/dataFolder.test.js tests/unit/foundryOrigins.test.js tests/unit/dataFolderGuard.test.js tests/unit/checkNode.test.js tests/unit/checkInstall.test.js tests/unit/runtimeDependencies.test.js tests/unit/releaseStage.test.js tests/unit/releaseFiles.test.js tests/unit/noPersonalPaths.test.js
```

- [ ] **Step 3: Check and commit**

Run (PowerShell): `Select-String -Path docs/PLAN.md -Pattern '\.wiretap/|ALLOWED_ORIGINS|tsx server/index'` - Expected:
no match (fallback branch: `tsx server/index` may stay). Every edited line is at most 120 characters.

```bash
git add docs
git commit -m "docs: record the release work" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
git push
```

---

## Part B: wiretap-markup (`../wiretap-markup`, branch `release`)

### Task B1: wiretap-markup release files, tests and workflow

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-markup`, `wiretap:wiretap-build-test`,
`foundry-vtt:foundry-packaging`.

The owner asked for Wiretap and its add-ons to be release ready; wiretap-markup has no release workflow, so its manifest
and download URLs lead nowhere (spec, "Add-on manifests", "Line endings", "The staging script", "The workflows",
"Personal paths"). This task gives it the same release pipeline Wiretap has: an allow-listed stage built by the shared
`releaseStage.mjs` (copied unchanged from Wiretap, like `moduleBuildCheck.mjs` and `testWorkers.mjs`; change the three
copies together), a tag workflow with a manual dry run, and the tests. The module follows Wiretap's project rules
(120 columns, typed and commented declarations, JSDoc, present-tense comments, recycle bin only). Wiretap's Task 11
`release.yml` is the model; the add-on has no CI workflow and no sidecar, so its single job runs the checks itself and
has no smoke test.

**Files:**
- Modify: `module.json`, `README.md` (the "Or copy this folder" line near line 23), `eslint.config.js` (only if it does
  not ignore `test/`), the tracked files that hold a personal home path (today `docs/PROGRESS.md`, three plans under
  `docs/plans/` and `docs/specs/2026-12-02-wiretap-markup-m1-design.md`)
- Create: `.gitattributes`, `CHANGELOG.md`, `scripts/lib/releaseStage.mjs` (copy of Wiretap's),
  `scripts/stage-release.mjs`, `.github/workflows/release.yml`, `tests/unit/releaseStage.test.js` and
  `tests/unit/noPersonalPaths.test.js` (copies of Wiretap's), `tests/unit/releaseFiles.test.js`
- Dump: `debug/dumps/release-stage-<UTC>.txt` (in this repository)

**Interfaces:**
- Consumes: Wiretap's `scripts/lib/releaseStage.mjs`, `tests/unit/releaseStage.test.js`,
  `tests/unit/noPersonalPaths.test.js` (byte for byte, `Copy-Item` from `../wiretap` on its merged `release` work) and
  `scripts/stage-release.mjs` as the model for this repository's script.
- Produces: `RELEASE_FILES` = `module.json`, `LICENSE`, `NOTICE.md` (the MIT notice of the adapted wall-detection code
  travels with it), `README.md`, `CHANGELOG.md`, `dist/index.js`, `lang/`, `skills/`.

- [ ] **Step 1: Manifest, line endings, changelog, README**

`module.json`: `compatibility` `{ "minimum": "14.370", "verified": "14.370", "maximum": "14" }`, `license`
`"https://github.com/Solidor777/wiretap-markup/blob/main/LICENSE"`, and the `requires` entry for `wiretap` gains
`"manifest": "https://github.com/Solidor777/wiretap/releases/latest/download/module.json"` and
`"compatibility": { "minimum": "<version in ../wiretap/module.json>" }`. `.gitattributes`: `skills/** text eol=lf`; then
`git add --renormalize .` and check `git status --short`. `CHANGELOG.md`: `# Changelog` and one section
`## <version in module.json>` listing what the module offers (the five tools, auto walls, the guide skill), from the
README. `README.md`: "Or copy this folder into `Data/modules/wiretap-markup`." becomes "To run from a clone: `npm ci`
then `npm run build`."

- [ ] **Step 2: Staging script and a local run (a reading)**

Copy `releaseStage.mjs`; write `scripts/stage-release.mjs` with this repository's `RELEASE_FILES` (same flags, checks,
notes file and output as Wiretap's). Run `npm run build`, `npm run check:release`, then
`node scripts/stage-release.mjs --tag v<version in module.json> --out
test/tmp/release-stage-<UTC>/ud/Data/modules/wiretap-markup` and save the output, the notes file and the staged
`module.json` to the dump. Expected: the eight entries' files, a released `download` ending
`/releases/download/v<version>/wiretap-markup.zip`.

- [ ] **Step 3: Tests**

Copy the two shared test files; write `releaseFiles.test.js`: "ships nothing from source, tests, docs or local files"
(no entry under `src/`, `tests/`, `docs/`, `.claude/`, `node_modules/`, no `.bat`), "lists every file the manifest
names", "ships the notice of the adapted code" (`NOTICE.md` listed). Run
`npx vitest run tests/unit/noPersonalPaths.test.js` first: expected FAIL naming the files above; replace each personal
home path with `<home>` (keeping the rest of the path) and run again. If `eslint.config.js` does not ignore `test/`, add
`'test/'` to its ignores (the stager test writes scratch files there, which are not source). Run:
`npx vitest run tests/unit/releaseStage.test.js tests/unit/releaseFiles.test.js tests/unit/noPersonalPaths.test.js
tests/unit/guideSkill.test.js tests/unit/lineWidth.test.js` and `npm run eslint`. Expected: all pass, exit 0.

- [ ] **Step 4: `release.yml`**

The same file as Wiretap's `.github/workflows/release.yml` (Task 11) except: no `verify` job and no `needs`; the one job
`release` (`ubuntu-26.04`, `timeout-minutes: 20`, `permissions: contents: write`) runs, after checkout
(`fetch-depth: 0`) and `setup-node` (`node-version: 22.18.0`, Wiretap's floor, no `cache`): the main-branch check, the
release tag, `npm ci`, `npm run eslint`, `npm test`, `npm run build`, `npm run check:release`, stage into
`$RUNNER_TEMP/ud/Data/modules/wiretap-markup`, zip as `wiretap-markup.zip` with `unzip -l`, publish with
`--title "Wiretap Markup $VERSION"` and the notes file `$RUNNER_TEMP/ud/Data/modules/wiretap-markup-notes.md`, or keep
the artifact `wiretap-markup-dry-run`. No smoke step. Check the token scope as Wiretap's Task 11 Step 2 does.

- [ ] **Step 5: Commit, push, pull request**

```bash
git add module.json README.md .gitattributes CHANGELOG.md scripts tests/unit .github docs eslint.config.js
git commit -m "build: release wiretap-markup from a version tag" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
git push -u origin release
```

Open a draft pull request `release` to `main` (title "Make wiretap-markup release ready"; the body ends with the robot
line and session URL shown in Wiretap's Task 11). Record in `docs/PROGRESS.md` what this task built (in the same commit
before pushing).

---

### Task B2: wiretap-markup dry run (after the branch merges)

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-markup`, `wiretap:wiretap-build-test`.

The owner asked for the add-ons to be release ready; a green manual run of the release workflow is the check of the
workflow itself. GitHub runs a manual workflow only from a file on the default branch (read: docs.github.com, "Events
that trigger workflows"), so this task starts only once wiretap-markup's `release` branch has merged into `main` (the
controller merges it). It publishes nothing and pushes no tag. This is also the first run of the add-on's tests on
Linux.

- [ ] **Step 1:** `gh api repos/Solidor777/wiretap-markup/contents/.github/workflows/release.yml?ref=main --jq .path`
  prints `.github/workflows/release.yml`; else stop and report "not merged yet".
- [ ] **Step 2:** `gh workflow run release.yml --ref main -R Solidor777/wiretap-markup`; watch it
  (`gh run watch <id> -R Solidor777/wiretap-markup`); save `gh run view <id> --log` to
  `debug/dumps/release-dry-run-<UTC>.log`. A test that fails only on Linux is classed by the triage rules of
  `../wiretap/docs/specs/2026-12-20-wiretap-linux-ci-design.md`, fixed on a branch from `main` through a pull request,
  and the run repeated; report each fix.
- [ ] **Step 3:** download the artifact
(`gh run download <id> -n wiretap-markup-dry-run -D debug/dumps/release-dry-run-<UTC>`)
  and check `unzip -l`: `module.json` at the root, the eight allow-list entries' files, nothing under `src/`, `tests/`,
  `docs/`. Record the readings in `docs/PROGRESS.md` through a pull request (`docs: record the release dry run`).

---

## Part C: wiretap-lumen (`../wiretap-lumen`, branch `release`)

### Task C1: wiretap-lumen release files, tests and workflow

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-lumen`, `wiretap:wiretap-build-test`,
`foundry-vtt:foundry-packaging`.

The owner asked for Wiretap and its add-ons to be release ready; wiretap-lumen has no release workflow, so its manifest
and download URLs lead nowhere (spec, "Add-on manifests", "Line endings", "The staging script", "The workflows"). This
task gives it the pipeline wiretap-markup received: the shared `releaseStage.mjs` and two shared tests copied unchanged
from Wiretap (change the three copies together), its own allow-list, a tag workflow with a manual dry run. The module
follows Wiretap's project rules. No tracked lumen file holds a personal home path today; the copied
`noPersonalPaths.test.js` keeps it so.

**Files:**
- Modify: `module.json`, `README.md` (the "Or copy this folder" line near line 23),
  `tests/unit/moduleManifest.test.js` (its `requires` expectation), `eslint.config.js` (only if it does not ignore
  `test/`)
- Create: `.gitattributes`, `CHANGELOG.md`, `scripts/lib/releaseStage.mjs`, `scripts/stage-release.mjs`,
  `.github/workflows/release.yml`, `tests/unit/releaseStage.test.js`, `tests/unit/noPersonalPaths.test.js`,
  `tests/unit/releaseFiles.test.js`
- Dump: `debug/dumps/release-stage-<UTC>.txt`

**Interfaces:**
- Consumes: Wiretap's `scripts/lib/releaseStage.mjs`, `tests/unit/releaseStage.test.js`,
  `tests/unit/noPersonalPaths.test.js` (byte for byte); wiretap-markup's `scripts/stage-release.mjs`,
  `tests/unit/releaseFiles.test.js` and `.github/workflows/release.yml` (Task B1) as models.
- Produces: `RELEASE_FILES` = `module.json`, `LICENSE`, `README.md`, `CHANGELOG.md`, `dist/index.js`, `lang/`,
  `skills/`.

- [ ] **Step 1: Manifest, line endings, changelog, README**

`module.json`: `compatibility` `{ "minimum": "14.370", "verified": "14.370", "maximum": "14" }`, `license`
`"https://github.com/Solidor777/wiretap-lumen/blob/main/LICENSE"`; the `requires` entry for `wiretap` keeps
`"compatibility": { "minimum": "<version in ../wiretap/module.json>" }` (`0.0.2` today) and gains
`"manifest": "https://github.com/Solidor777/wiretap/releases/latest/download/module.json"`; `moduleManifest.test.js`
expects that entry exactly. `.gitattributes`: `skills/** text eol=lf`, then `git add --renormalize .` and check
`git status --short`. `CHANGELOG.md`: one section `## <version in module.json>` listing the five tools, the presets and
moods, the preset editor and the guide skill. README: "To run from a clone: `npm ci` then `npm run build`."

- [ ] **Step 2: Staging script and a local run (a reading)**

As wiretap-markup's Task B1 Step 2, with this repository's `RELEASE_FILES` and
`--out test/tmp/release-stage-<UTC>/ud/Data/modules/wiretap-lumen`. Expected: the seven entries' files and a released
`download` ending `/releases/download/v<version>/wiretap-lumen.zip`.

- [ ] **Step 3: Tests**

Copy the two shared test files; write `releaseFiles.test.js` with the first two cases of wiretap-markup's. If
`eslint.config.js` does not ignore `test/`, add `'test/'`. Run:
`npx vitest run tests/unit/releaseStage.test.js tests/unit/releaseFiles.test.js tests/unit/noPersonalPaths.test.js
tests/unit/moduleManifest.test.js tests/unit/guideSkill.test.js tests/unit/lineWidth.test.js` and `npm run
eslint`. Expected: all pass, exit 0.

- [ ] **Step 4: `release.yml`**

wiretap-markup's `.github/workflows/release.yml` with `wiretap-markup` replaced by `wiretap-lumen` and the title
`Wiretap Lumen $VERSION`. Check the token scope (no `secrets.`, no `pull_request`, only `actions/` actions, one
`contents: write` inside the job).

- [ ] **Step 5: Commit, push, pull request**

```bash
git add module.json README.md .gitattributes CHANGELOG.md scripts tests/unit .github docs eslint.config.js
git commit -m "build: release wiretap-lumen from a version tag" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
git push -u origin release
```

Open a draft pull request `release` to `main` (title "Make wiretap-lumen release ready", the same body ending). Record
in `docs/PROGRESS.md` what this task built, in the same commit.

---

### Task C2: wiretap-lumen dry run (after the branch merges)

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-lumen`, `wiretap:wiretap-build-test`.

The owner asked for the add-ons to be release ready; a green manual run of the release workflow checks the workflow.
GitHub runs a manual workflow only from a file on the default branch, so this task starts only once wiretap-lumen's
`release` branch has merged into `main` (the controller merges it). It publishes nothing and pushes no tag; it is also
the first run of the add-on's tests on Linux.

- [ ] **Step 1:** `gh api repos/Solidor777/wiretap-lumen/contents/.github/workflows/release.yml?ref=main --jq .path`
  prints `.github/workflows/release.yml`; else stop and report "not merged yet".
- [ ] **Step 2:** `gh workflow run release.yml --ref main -R Solidor777/wiretap-lumen`; watch; save the log to
  `debug/dumps/release-dry-run-<UTC>.log`. Linux-only test failures: classed by the triage rules of
  `../wiretap/docs/specs/2026-12-20-wiretap-linux-ci-design.md`, fixed through a pull request, run repeated.
- [ ] **Step 3:** download `wiretap-lumen-dry-run` and check `unzip -l` as in wiretap-markup's Task B2 Step 3 (seven
  entries); record the readings in `docs/PROGRESS.md` through a pull request.

---

## Part D: Skills and graph (outside the repositories)

### Task D1: Sidecar-side skills

**Agent:** `wiretap:wiretap-coder`. **Load first:** every skill this task edits.

The project requires every `wiretap-*` skill whose files the work touched to describe the built state (current state
only, no changelog) before the plan is complete. Skill files live in
`<home>/.claude/plugins/local/personal-skills/wiretap/skills/`, outside the repositories, so their edits are not
committed. Each `SKILL.md` stays under 20,000 characters (Claude Code re-attaches only that much after a compaction):
put detail in a `references/` file with a one-line pointer, and move existing detail out rather than cut it. Record only
what you read from the code or measured.

**Files (under the skills folder):**
- `wiretap-sidecar/SKILL.md` (and references as needed): the data folder (`server/dataFolder.ts`, `WIRETAP_DATA_DIR`,
  the layout rule, the refusals), `server/foundryOrigins.ts` and `WIRETAP_FOUNDRY_ORIGIN`, `isOriginAllowed` with the
  list, the start lines, the terminal's `workspace/`, `server:start` on `node`, `check-node`, `check-install`, the start
  scripts, `createWiretapServer`'s required `dataFolder` and `allowedOrigins`
- `wiretap-mcp-bridge/SKILL.md`, `wiretap-mcp-sessions/SKILL.md`: `startMcpServer`'s required `dataFolder` and
  `allowedOrigins`, the `/mcp` origin check
- `wiretap-backups/SKILL.md` (default folder `<data folder>/backups`, the `bridgeSettings.js` text),
  `wiretap-agents/SKILL.md` and `references/agent-file.md` (agent file path, the origin check, the default
  `foundryUrl`), `wiretap-agent-scripts/SKILL.md`, `wiretap-write-log/SKILL.md`, `wiretap-addon-skills/SKILL.md` (the
  skill folder paths)

- [ ] **Step 1:** Edit the skills as listed, reading the code for every claim (Grep each skill for `\.wiretap`,
  `ALLOWED_ORIGINS`, `defaultConfigRoot`, `root` and `tsx` to find what changed).
- [ ] **Step 2:** Measure each edited `SKILL.md` with `(Get-Content -Raw <path>).Length`. Expected: each below 20000.
  Report the numbers.

---

### Task D2: Remaining skills, the graph and scratch cleanup

**Agent:** `wiretap:wiretap-coder`. **Load first:** every skill this task edits.

Same rules as Task D1 (current state only, each `SKILL.md` under 20,000 characters, measured, claims read from code).

**Files (under the skills folder):**
- `wiretap-client/SKILL.md` (the `lang/en.json` hints), `wiretap-scripts/SKILL.md` (`skills/wiretap` backup text)
- `wiretap-build-test/SKILL.md` and its references: the release workflow, `stage-release.mjs`, `releaseStage.mjs`
  (identical in the three repositories), `smoke-sidecar.mjs`, the e2e scratch data folder (`WIRETAP_E2E_DATA_FOLDER`,
  `e2eDataFolder()`) and the unchanged-folder guard, the rule that every server test passes `dataFolder` and
  `allowedOrigins` (replacing the per-store `root` rule), the new unit tests, `npm run server:start` on `node`
- `wiretap-codebase-core/SKILL.md`: the process table (`server/` run by `node`), the recycle-bin paragraph's MCP config
  path (`<data folder>/mcp-<port>.json`), the origin rule, a release rule (an allow-list, built only by the tag
  workflow)
- `wiretap-markup/SKILL.md`, `wiretap-lumen/SKILL.md`: their release workflow, allow-list and new tests; lumen's
  `requires` entry

- [ ] **Step 1:** Edit the skills as listed, reading the code for every claim.
- [ ] **Step 2:** Measure each edited `SKILL.md` (`(Get-Content -Raw <path>).Length`). Expected: each below 20000.
- [ ] **Step 3:** In Wiretap, run `graphify update .` - Expected: exits 0.
- [ ] **Step 4:** Recycle this plan's scratch with `trash` (forward-slash paths), then check each is gone with
  `Test-Path`: `debug/release-live.mjs`, `test/tmp/node-v22.18.0-win-x64/` and its zip, and every `test/tmp/release-*`
  folder in the three repositories. Keep every `debug/dumps/release-*` file (the owner has not seen them yet).
- [ ] **Step 5:** Report the skills edited with their sizes, the graph result and any skill claim found wrong and fixed.

---

## Model/Effort directives

Execution method: one at a time (superpowers:subagent-driven-development with dispatching-sdd-agents); loop owner mainline.

Implementers: `wiretap:wiretap-coder` for every task except Task 4 (`wiretap:foundry-module-dev`: client texts).
Reviewers after each task: `wiretap:wiretap-spec-reviewer` then `wiretap:wiretap-code-reviewer`; final review
`sdd-final-reviewer` once per repository branch, with the project rules carried in its dispatch.

Order: Part A Tasks 1 to 12 and 14 on Wiretap's `release` branch, then its final review and merge, then Task 13. Tasks
B1 and C1 may start once Task 9 has committed the shared stager and tests (they copy them) and Task 11 has written the
workflow model; B2 and C2 follow their merges. D1 and D2 run last. The release order for the owner's first tags is
Wiretap first (the add-ons' `requires` points at Wiretap's `latest` manifest).

## Buddy-check directives

The owner pre-authorized buddy checks for tasks that touch a security boundary, the approval or permission path,
process spawn or a protocol change. These run with `wiretap:wiretap-spec-reviewer` and `wiretap:wiretap-code-reviewer`
as the two reviewers, in place of the task's ordinary review pair:

- Task 2 (where the agent password, backups and saved scripts live; the refusal of a data folder inside Foundry's
  served `Data` folder; link refusal). Focus: no path reaches `Data`, no store computes a path of its own.
- Task 3 (the origin check on the Socket.IO handshake, `/mcp` and the agent file). Focus: the check stays an exact
  match, no input widens it, every former reader of the fixed list now reads the passed list.
- Task 6 (the start scripts spawn `npm ci` on the user's machine). Focus: only `--omit=dev` installs, the install check
  cannot skip a needed install.
- Task 11 (a workflow holding a token with write access). Focus: no third-party action, no pull request trigger,
  `contents: write` only in the release job, no cache in the release job, the tag-on-main check.
