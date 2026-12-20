# Release design

Date: 2026-12-20. Status: design. The owner delegated the design to the controller and asked for the best long-term
solution. Covers Wiretap and the add-ons wiretap-markup and wiretap-lumen. Builds on the Linux CI design
(`docs/specs/2026-12-20-wiretap-linux-ci-design.md`), which must land first.

## Intent

Nothing published yet can be installed. No workflow builds a release, so the manifest and download URLs in all three
`module.json` files lead nowhere. The README never tells a user how to install Wiretap or start its sidecar. The sidecar
runs only after a full developer install, because its runner (`tsx`) is a development dependency. The sidecar accepts
only a Foundry page on port 30000, so a user whose Foundry runs on any other port cannot connect. And a Foundry update
of the module wipes the module folder, which today holds the user's backups, saved agent scripts, agent login file and
write log, and is where the terminal starts. This design makes each repository release itself from a version tag, makes
the sidecar run from a plain user install on Node alone, makes the sidecar follow Foundry's configured port, moves the
sidecar's lasting data and the terminal's default folder out of the module folder, and gives users an install and quick
start section.

## Goals

- Pushing a version tag `v<version>` to any of the three repositories builds, checks and publishes a GitHub release
  with two assets: `<id>.zip` and `module.json`. Foundry installs and updates the module from
  `https://github.com/Solidor777/<id>/releases/latest/download/module.json`.
- The zip holds exactly the files the module and sidecar need, chosen by an allow-list. It never holds `src/`,
  `tests/`, `docs/`, `.claude/`, `node_modules/` or local launchers.
- In an unpacked Wiretap zip, `npm ci --omit=dev` installs everything the sidecar needs, and the sidecar starts.
- A Foundry update or reinstall of Wiretap loses no user data, including files the agent writes in the terminal's
  default folder.
- The sidecar accepts the Foundry page at the address Foundry is configured for (its port, and `https` when Foundry uses
  TLS) with no setting on a default install, and still accepts no other page.
- A new user can go from nothing to a connected Wiretap tab by following the README alone.
- No tracked file in the three repositories holds a personal home path.

## Non-goals

- No version number is chosen here, and the "No backwards compatibility" rule is not changed here: both are the
  owner's calls (see "Decisions for the owner"). The design works with any version number.
- No bundling or compiling of the sidecar into JavaScript. It runs its TypeScript sources as they are, on Node's
  built-in type stripping (or through `tsx` if the first measurement fails).
- No move of the long README reference into `docs/`. The README gains a user section at the top; the rest stays.
- No migration of data from the current `.wiretap` folder (nothing is published). The owner's own local files are moved
  once by hand (see "Left to the builder").
- No rewrite of git history (the project forbids it). Commit author addresses already in history stay.
- No Windows CI job, no e2e in CI, no publishing to the Foundry package listing website.
- No change to development paths such as `C:/FoundryVTT/...` in docs: they name the project's layout, not a person.

## Anti-goals (a failure even if it works)

- A release zip assembled from a deny-list, so a new file ships unless someone remembers to exclude it.
- A release built on a developer's machine. Releases are built only by the workflow, on Linux, from the tagged commit.
- A workflow with write access that runs untrusted code: a third-party action holding the release token, or a release
  job triggered by a pull request.
- User data stored where Foundry's web server serves it, where a player with upload permission can write it, or where
  a module update or reinstall removes it.
- A start script that installs the build and test toolchain on a user's machine.
- A green release whose sidecar was never started from the zip's own files.

## Constraints

- Project rules: no permanent deletion (nothing in the workflow or scripts deletes; the runner is thrown away), no
  test code in the shipping build, `check:release` (`dist/` holds only `index.js`, `index.js.map`, `style.css`),
  loopback only, no dynamic imports, no third-party code in Wiretap's sources.
- The Linux CI design fixes the Node range (`"engines": { "node": "^22.12.0 || >=24.0.0" }`), the CI Node version (the
  floor, `22.12.0`), the runner image (`ubuntu-26.04`), the action majors (`actions/checkout@v7`,
  `actions/setup-node@v7`, pinned to major tags by its own decision, which leaves the release workflow's pinning to this
  design) and the check list (`npm ci`, type check, eslint with `--max-warnings 0`, stylelint, `npm test`, build,
  `check:release`). This design reuses all of them, except the Node floor: the two designs share one value, and when the
  type-stripping measurement (below) confirms, it becomes `^22.18.0 || >=24.0.0` in both, with CI on `22.18.0`.
- Read in `.git/config` of each repository: the remotes are `https://github.com/Solidor777/wiretap.git`,
  `.../wiretap-markup.git` and `.../wiretap-lumen.git`. The CI design read with `gh api` that the Wiretap repository
  is public.
- Read in Foundry 14.370 (`resources/app/dist/packages/installer.mjs`): installing or updating a module first removes
  the whole package folder (`fs.promises.rm`, recursive), then unpacks the zip. The one exception is a manifest with
  `persistentStorage: true`: then every top-level entry except a folder named `storage` is removed. So today an
  update deletes `node_modules/` and `.wiretap/` with the user's data in it.
- Read in the same installer: the manifest is looked up at the zip root as `module.json`; when it is not there, the
  first file ending in `module.json` names the root folder. The zip therefore puts `module.json` at its root.
- Read in Foundry 14.370 (`dist/paths.mjs`): the user data folder holds `Data`, `Config`, `Logs` and `Backups`;
  modules live in `<user data>/Data/modules/<id>`. Read in `dist/server/express.mjs`: the web server serves the whole
  `Data` folder as static files. Read in Foundry's bundled `send` 1.2.1: a path with a part that starts with a dot is
  refused (404), so today's `.wiretap` is not served; a `storage` folder would be.
- Read in Foundry 14.370 `client/applications/apps/file-picker.mjs`: a package's `storage` folder is the intended
  upload target (`FilePicker.uploadPersistent`) for users who may upload files.
- Read in `server/` and `shared/`: every lasting file goes through `defaultConfigRoot()` of
  `server/mcpConfigFile.ts` (the module root) plus `.wiretap`: the MCP config and Claude settings files
  (`mcpConfigFile.ts`), the agent file (`agentFile.ts`), the agent script store (`agentScripts.ts`), the default backup
  folder (`backups.ts`), the skill folder (`skillFolder.ts`) and the write log (`writeLog.ts`).
- Read in `server/` and `shared/`: the only packages imported are `@modelcontextprotocol/sdk`, `node-pty`,
  `playwright-core`, `socket.io`, `trash` and `zod`, all in `dependencies`. `tsx` (the runner of `npm run server:start`,
  `server` and `server:mcp`, and of the e2e starters) is in `devDependencies`. `@xterm/xterm`, `@xterm/addon-fit` and
  `html-to-image` are in `dependencies` but only the browser bundle uses them.
- Read in `server/`: imports carry `.ts` extensions, `server/tsconfig.json` sets `allowImportingTsExtensions` (and
  neither `erasableSyntaxOnly` nor `verbatimModuleSyntax`), and no `enum`, `namespace` or constructor parameter property
  is used in `server/` or `shared/`. The installed TypeScript is 5.9.3. Measured by the independent second opinion on
  Node 26.11.1: plain `node` loads the whole sidecar import graph (`server/server.ts`) with no `tsx`.
- Read in the Node.js 22 documentation (https://nodejs.org/docs/latest-v22.x/api/typescript.html): from v22.18.0 type
  stripping is on by default and no longer prints an experimental warning; it runs only files whose TypeScript syntax
  can be erased (no `enum`, no `namespace`, no parameter properties); a type-only import needs the `type` keyword or it
  fails at run time; import file extensions are mandatory; Node refuses to strip types in files under a `node_modules`
  path (a Foundry-installed module sits under `Data/modules`, not `node_modules`); the recommended `tsconfig` sets
  `erasableSyntaxOnly` and `verbatimModuleSyntax`. Node 22.12 does not strip types without a flag.
- Read in `node_modules/node-pty` (1.1.0): prebuilt binaries for `win32-x64`, `win32-arm64`, `darwin-x64` and
  `darwin-arm64` only; elsewhere its install script compiles with `node-gyp` (python3, make, a C++ compiler).
- Read in `server/origins.ts`: the sidecar accepts browser pages only from a fixed list, `ALLOWED_ORIGINS`:
  `http://localhost:30000`, `http://127.0.0.1:30000` and the Vite dev server's `http://localhost:30001`,
  `http://127.0.0.1:30001`. A request with no `Origin` header (a local non-browser process) is allowed, since every
  local process is trusted. The list is read by the Socket.IO CORS option and handshake check (`server/server.ts`), the
  MCP check (`server/mcp.ts`, with the separate `Host` check) and the agent file's Foundry address check
  (`server/agentFile.ts`). So the GM's browser, Foundry and the sidecar run on one computer, and today the GM must open
  Foundry on port 30000.
- Read in Foundry 14.370: `common/config.mjs` defines `port` as a nullable number with initial value 30000;
  `dist/core/config.mjs` applies a `--port` command-line value for that run only, in memory (it is not written to the
  file), and serves over TLS (`isSSL`) when both `sslCert` and `sslKey` are set; `dist/paths.mjs` names the options file
  `<user data>/Config/options.json`. Read in the dev user data folder's `Config/options.json`: `"port": 30000`,
  `"sslCert": null`, `"sslKey": null`.
- Read in `server/terminal.ts` (`startFolder`): a launch with no `cwd`, or with a `cwd` that is not an existing absolute
  folder, starts the PTY in `process.cwd()`, reported as not found in the second case. The start scripts `cd` to the
  module root, so a terminal starts in `<user data>/Data/modules/wiretap`, which an update removes.
- Read in `server/server.ts`: a failure to create the skill folder logs `Wiretap sidecar | could not create the skill
  folder: <cause>` and the sidecar still reaches its ready line.
- Read in `tests/e2e/fullSidecar.mjs`, `gateSidecar.mjs` and `agentSidecar.mjs`: each calls `createWiretapServer` with
  scratch roots under `test/tmp/` for `agentScripts` and `writeLog` only; backups, the MCP config and the skill folder
  fall back to the module's `.wiretap`, and `tests/e2e/addonSkills.spec.js` reads `<repo>/.wiretap/skills-<port>`.
  Sixteen files under `tests/integration/` call `createWiretapServer`.
- Read with `git grep`: texts that ship to users and agents name `.wiretap` in `lang/en.json` (the Backup folder setting
  hint and the backup gate hint), `src/bridge/bridgeSettings.js`, `skills/wiretap/SKILL.md` (the backup `folder` values)
  and the README.
- Read with `git ls-files` and `git grep -l -i -E "users[/\\]<name>"`: `.claude/settings.local.json` is not tracked; no
  tracked file holds a personal email address. A personal home path (both slash forms) is in 12 Wiretap files
  (`docs/CLOSED_BUGS.md` and 11 plan files) and 5 wiretap-markup files (`docs/PROGRESS.md`, three plans and one spec);
  none in wiretap-lumen. The synthetic fixtures `tests/unit/mcpWiring.test.js` and `tests/unit/sidecarPty.test.js` use
  `C:\Users\Some User\wiretap\.wiretap\...` to test paths with a space.
- Read in the add-ons: neither has a `.github/` folder; their `package.json` scripts are `build`, `check:build`,
  `check:release`, `test`, `eslint` (no type check, no stylelint); no add-on test imports Wiretap files; both are
  browser-only and ship no `package.json`.

## Approaches considered

### Where the sidecar keeps lasting data

1. **A `Wiretap` folder in Foundry's user data folder, beside `Data` (chosen).** `<user data>/Wiretap/`. Foundry
   never touches it on install, update or uninstall; it is outside `Data`, so the web server never serves it and no
   upload can reach it; it belongs to one Foundry install, as backups (which name their world) and the agent file
   (which names a Foundry address) do. The sidecar finds it from its own location, since a Foundry-installed module
   always sits at `<user data>/Data/modules/wiretap`. The Backup folder setting still overrides where backups go.
2. **The module's `storage` folder with `persistentStorage: true`.** Foundry's own mechanism keeps it across
   updates. Rejected: it sits inside `Data`, so Foundry serves its files to anyone who can reach the server (the agent
   file holds a password; backups hold whole documents) unless every file hides under a dot folder; it is the documented
   upload target for users who may upload; and uninstalling the module deletes it with the backups.
3. **The operating system's per-user app data folder** (`%APPDATA%`, `~/Library/Application Support`,
   `~/.local/share`). Rejected: one folder for every Foundry install of that OS user, so two installs (the owner runs
   more than one) mix backups and share one agent file; and a GM looking for backups has to know a hidden OS folder.

### How the zip is assembled

1. **An allow-list staged by a Node script, zipped and published by the workflow on Linux with the `gh` CLI
   (chosen).** A new file ships only when someone adds it to the list; the Linux checkout gives LF line endings; the
   `gh` CLI is GitHub's own and preinstalled on its runners, so no third-party action holds the token.
2. **A deny-list (an ignore file).** Rejected: anything new ships by default (anti-goal).
3. **A marketplace release action.** Rejected: a third-party action would hold a token with write access to the
   repository for a job `gh release create` does in one line.

### How the sidecar runs from a user install

1. **Node's built-in type stripping: `server:start` is `node server/index.ts` (chosen, if the first measurement
   confirms).** The code already has the shape it needs (`.ts` import extensions, no syntax that needs transforming).
   The run-time `dependencies` become exactly what `server/` and `shared/` import: no `tsx`, and no `esbuild` native
   binary in every user install. The shipped sidecar is the tested source, with no build step and no second output. The
   cost is a Node floor of 22.18.0.
2. **`tsx` moves to `dependencies` (the fallback, used only if the measurement fails).** One line in `package.json` and
   the floor stays at 22.12.0, but every user install carries `tsx` and its `esbuild` binary as a moving part at run
   time.
3. **Bundle the sidecar with esbuild into one JavaScript file.** Rejected: it adds a build output the release check
   forbids in `dist/`, changes how the sidecar is debugged and needs its own design.
4. **Compile with `tsc` to JavaScript.** Rejected: a second build output and a source/output pair to keep in step, for
   no gain over approach 1.

### How the sidecar learns which Foundry page to accept

1. **Read Foundry's own options file, with an environment override (chosen).** `<user data>/Config/options.json` holds
   the port and TLS settings Foundry starts with, and the data folder rule already finds `<user data>`. A default
   install needs no setting; an install the file cannot describe (a `--port` launch, a reverse proxy, a LAN address)
   sets `WIRETAP_FOUNDRY_ORIGIN`. The check stays an exact match against a short list.
2. **Only an environment variable for the port.** Rejected: every user on a non-default port has to find and set it, and
   the README cannot get them to a connected tab without it.
3. **Accept any loopback origin on any port.** Rejected: it widens the check to every local web page the GM's browser
   opens, which the origin check exists to refuse.

## Design

### Measurements before building

The first build step reads these, in this order, and records each reading in `docs/PROGRESS.md`. A reading that differs
from the design comes back to the controller before work builds on it.

1. **Type stripping on the floor (read first: the Node floor, the run-time dependencies and the CI design hang on it).**
   On a portable Node 22.18.0 (not the owner's Node 26), in a clone after `npm ci`: `node server/index.ts` and `node
   server/index.ts --mcp-only` each reach their ready lines with no warning printed, and `npm run typecheck` passes with
   `erasableSyntaxOnly` and `verbatimModuleSyntax` set in `server/tsconfig.json`. A failure a small source change fixes
   within the project rules (a type-only import without the `type` keyword) is fixed and the reading taken again; it
   does not decide the branch.
   - **Confirms:** the design applies as written. The Node floor becomes `^22.18.0 || >=24.0.0`. In the same step the
     builder updates the Linux CI design (`docs/specs/2026-12-20-wiretap-linux-ci-design.md`): its `engines` value, its
     CI `node-version` (`22.18.0`), the floor it names in its rules, triage and README text, and its search for APIs
     newer than the floor. Both designs then carry the same value before either workflow is written.
   - **Fails** (Node 22.18.0 cannot run the sidecar sources and no small source change fixes it): the fallback under
     "Sidecar dependencies and Node version" applies (`tsx` in `dependencies`, floor `^22.12.0 || >=24.0.0`, the CI
     design unchanged), and measurement 3 is read. Every other part of this design is the same in both branches.
2. **node-pty without build tools.** Unverified: `npm ci --omit=dev` in an unpacked zip on Windows with the floor Node
   (portable 22.18.0, or 22.12.0 in the fallback) installs node-pty from its prebuilt binary with no build tools, and
   the sidecar starts. Read the install log for `node-gyp`.
3. **esbuild under `--omit=dev` (fallback branch only).** Unverified: `npm ci --omit=dev` keeps `esbuild` (needed by
   `tsx`) although `esbuild` is also a top-level development dependency.
4. **npm's hidden lockfile.** Unverified: a successful `npm ci --omit=dev` writes `node_modules/.package-lock.json`
   listing every installed package at the version `package-lock.json` names, and an install stopped partway (Ctrl-C
   during the download) leaves that file absent. The install check (below) depends on both.
5. **`zip` on the runner.** Unverified: the `ubuntu-26.04` runner image has the `zip` command. The release workflow's
   dry run (below) shows it; if missing, the workflow installs it with `apt-get`.
6. **Foundry with a `Wiretap` folder.** Unverified: Foundry 14.370 boots normally with an extra `Wiretap` folder in its
   user data folder. Read the Foundry log after a boot with the folder present.
7. **Update while the sidecar runs.** Unverified: on Windows, a Foundry update while the sidecar runs fails on files the
   sidecar holds open (node-pty's binary), leaving a half-removed module. Read in the owner-attended update test
   (Tests). The README says to stop the sidecar before updating either way.

### The data folder

New file `server/dataFolder.ts`:

- `resolveDataFolder({ moduleRoot, env, platform })`, pure (no file system access), returns `{ folder: string, source:
  'env' | 'layout', userData: string | null }`. `moduleRoot` is the canonical path: `server/index.ts` passes
  `fs.realpathSync.native(moduleRoot())`, which resolves links (and on Windows gives the case stored on disk). Folder
  names are compared without case on `win32` and `darwin` (their default file systems ignore case) and exactly
  elsewhere. It first computes `userData`: when the module root sits at `<user data>/Data/modules/<any name>` (the
  parent folder's name is `modules` and the grandparent's is `Data`), that `<user data>`, else `null`, whatever the
  source of the folder (the origin rule and rule 1 read it). Then, in order:
  1. `env.WIRETAP_DATA_DIR` set: it must be an absolute path, else throw `WIRETAP_DATA_DIR must be an absolute path`.
     When `userData` is known and the path is `<user data>/Data` or inside it, throw `WIRETAP_DATA_DIR must not be
     inside Foundry's Data folder, which Foundry serves to every visitor; choose a folder outside <user data>/Data`.
     Otherwise the folder is that path (`source: 'env'`).
  2. Else, when `userData` is known, the folder is `<user data>/Wiretap` (`source: 'layout'`).
  3. Else throw `the module is not inside a Foundry user data folder (<user data>/Data/modules/wiretap); set
     WIRETAP_DATA_DIR to an absolute folder for Wiretap's data`.
- `moduleRoot()`: what `defaultConfigRoot()` returns today (the parent of `server/`, from `import.meta.url`), kept for
  reading files the module ships. `defaultConfigRoot()` is removed.

`WIRETAP_DATA_DIR` is a user setting, documented in the README with `WIRETAP_PORT` and the other variables. It exists
for installs the layout rule cannot place: a module folder that is a link to a clone elsewhere (Node resolves the link,
so the module root is the clone), a worktree, or a user who wants the data on another drive.

Layout of the folder (each file keeps its current name, format and modes; only the parent changes from
`<module root>/.wiretap` to the data folder):

| Path in the data folder | What | Lasting |
|---|---|---|
| `backups/` | default backup folder (the Backup folder setting overrides it) | yes |
| `agent-scripts.json` | agent-saved tools | yes |
| `agent.json` | headless agent login (written by the user) | yes |
| `write-log.jsonl` | write log | yes |
| `mcp-<port>.json`, `claude-settings-<port>.json` | rewritten at every terminal launch | no |
| `skills-<port>/`, `skills-<port>-holding/` | skill folder and its mirror, rebuilt at every start | no |
| `workspace/` | the terminal's default start folder; the agent's own files | yes |

Decision: the regenerated files move too, so the sidecar has one data folder and writes nothing into the module
folder. Keeping them in the module folder would mean two roots in every store for no gain.

Code changes:

- `server/index.ts` resolves the folder once, before anything listens. A throw logs
  `Wiretap sidecar | cannot use a data folder: <message>` and exits 1. Success logs
  `Wiretap sidecar | data folder: <folder>` with the other start lines.
- `createWiretapServer(port, mcpPort, mode, options)` takes a required `options.dataFolder` and passes it to every
  store. Each store and writer (`writeMcpConfig`, `writeClaudeSettings`, `ensureWiretapDir` renamed
  `ensureDataFolder`, `agentFilePath`/`readAgentFile`, `createAgentScriptStore`, `createBackupStore`,
  `createSkillFolder`/`skillsAddDir`/`ensureSkillsDir`, `createWriteLog`, the terminal's `configRoot`) takes the
  data folder itself, named `dataFolder`, in place of a `root` that holds `.wiretap`. No store has a default: a
  caller that passes none is a type error, so no module computes a path on its own. The `.wiretap` name constants
  (`CONFIG_DIR_NAME`, `WIRETAP_DIR_NAME`) go away.
- The terminal's default start folder is `<data folder>/workspace`, created at mode 0o700 on first use like the data
  folder. `startFolder` in `server/terminal.ts` starts a launch with no `cwd` there, in place of `process.cwd()`; a
  `cwd` that is not an existing absolute folder starts there too and is still reported as not found. So what the agent
  writes in its default folder (notes, scratch files, a `CLAUDE.md` the GM adds) survives an update, and the agent does
  not start inside Wiretap's own code and skills.
- The data folder is created at mode 0o700 on first use and refused when it is a symbolic link (or a Windows
  junction), exactly as `.wiretap` is today. A user who wants it elsewhere sets `WIRETAP_DATA_DIR` instead of linking.
- Every text that names `.wiretap` names the data folder instead: the agent script store's "move it from the module's
  .wiretap folder" message and other sidecar texts, code comments, the README sections, and the texts that ship to users
  and agents: `lang/en.json` (the Backup folder setting hint and the backup gate hint), `src/bridge/bridgeSettings.js`
  (the backup folder text) and `skills/wiretap/SKILL.md` (the backup `folder` value `default`). After the edit the
  builder measures `skills/wiretap/SKILL.md` against the limits its tests check (`tests/unit/shippedSkills.test.js`, the
  entry rules in `shared/skills.js`). A unit test keeps it so (Tests).
- `.gitignore` loses its `.wiretap/` line, and its comment becomes "Unit-test scratch files." (the `test/tmp/` line
  stays). The owner's dev folder still holds a `.wiretap` folder with an agent password until it is moved by hand, so
  the builder adds `.wiretap/` to the clone's `.git/info/exclude` (local, untracked), beside the launchers (see
  "Personal paths").

### Allowed Foundry origins

New file `server/foundryOrigins.ts` replaces the fixed `ALLOWED_ORIGINS` list of `server/origins.ts`:

- `resolveFoundryOrigins({ userData, env, readOptions }): { origins: string[], source: 'env' | 'options' | 'default',
  note?: string }`, pure apart from the injected `readOptions(path)` (which returns the file text or throws). Rules, in
  order:
  1. `env.WIRETAP_FOUNDRY_ORIGIN` set: it must be exactly one origin, `http://` or `https://`, a host and an optional
     port, with no path, query, user or trailing slash (it equals `new URL(value).origin`); else throw
     `WIRETAP_FOUNDRY_ORIGIN must be one origin such as http://localhost:30000 (scheme, host and port, no path)`. The
     Foundry origins are that one value (`source: 'env'`). It replaces the derived pair; it does not add to it.
  2. Else, when `userData` is known and `<user data>/Config/options.json` reads and parses: the port is its `port` when
     that is an integer from 1 to 65535, else Foundry's initial value 30000; the scheme is `https` when both `sslCert`
     and `sslKey` are non-empty strings (Foundry's `isSSL` rule), else `http`. The Foundry origins are
     `<scheme>://localhost:<port>` and `<scheme>://127.0.0.1:<port>` (`source: 'options'`).
  3. Else (no `userData`, a missing file, unreadable or invalid JSON): `http://localhost:30000` and
     `http://127.0.0.1:30000`, today's values (`source: 'default'`, with `note` naming the reason when the file existed
     but could not be used).
- The Vite dev server origins `http://localhost:30001` and `http://127.0.0.1:30001` are added in every case. Decision:
  they stay because Wiretap's own `npm run dev` serves the page there, they are loopback only, and a page on a loopback
  port is served by a local process, which the trust model already trusts.
- `server/index.ts` resolves the origins once at start, after the data folder. A throw logs `Wiretap sidecar | cannot
  use WIRETAP_FOUNDRY_ORIGIN: <message>` and exits 1. Success logs `Wiretap sidecar | Foundry page: <origins> (from
  <source>)`, plus the `note` when there is one. A change to Foundry's port takes effect at the next sidecar start.
- `createWiretapServer` takes a required `options.allowedOrigins` and passes it to the Socket.IO CORS option and
  handshake check, the MCP check and the agent file's Foundry address check. `isOriginAllowed(origin, allowed)` keeps
  its rule (absent, or an exact member of the list); the `Host` check is unchanged. Nothing else computes origins.

### Sidecar dependencies and Node version

The design as written assumes the type-stripping measurement confirms. The Node floor is `22.18.0`.

`package.json`:

- `server:start` becomes `node server/index.ts` and `server:mcp` becomes `node server/index.ts --mcp-only`. `server`
  (the developer watch) stays `tsx watch server/index.ts`, and `tsx` stays in `devDependencies` for it, the tests and
  the e2e starters.
- `@xterm/xterm`, `@xterm/addon-fit` and `html-to-image` move to `devDependencies` (Vite bundles them into
  `dist/index.js`; nothing at run time imports them). Rule: `dependencies` holds exactly the packages `server/` and
  `shared/` import.
- `"engines": { "node": "^22.18.0 || >=24.0.0" }`, the value the Linux CI design carries after its update (whichever
  design lands first adds it).

`server/tsconfig.json` gains `"erasableSyntaxOnly": true` and `"verbatimModuleSyntax": true`, the settings the Node
documentation recommends, so the CI type check fails on syntax Node cannot strip and on a type-only import written
without `type`.

New file `scripts/check-node.mjs`, plain JavaScript any Node from 14 on can parse: exports `NODE_RANGE = '^22.18.0 ||
>=24.0.0'` and `isSupportedNode(version: string): boolean` (major 22 with minor at least 18, or major 24 and up). Run as
a script, it prints `Wiretap needs Node.js ^22.18.0 || >=24.0.0; this is <version>. Install a supported Node.js and run
this again.` and exits 1 on an unsupported version, else exits 0 silently. The `engines` value, `NODE_RANGE` and the CI
`node-version` floor change together.

New file `scripts/check-install.mjs`, plain JavaScript: exports `installIsCurrent(lock: object, hiddenLock: object |
null): boolean`, true when the hidden lockfile exists and lists, at the same version, every package entry of
`package-lock.json` other than the root entry and those marked `dev`, `optional` or `devOptional` (an optional package
for another platform is never installed, and must not force a reinstall at every start). Run as a script in the module
root, it reads `package-lock.json` and `node_modules/.package-lock.json` (missing counts as `null`) and exits 0 when the
install is current, else exits 1. npm writes the hidden lockfile at the end of a successful install (measurement 4), so
an install that failed or was stopped partway, or the dependencies of a newer version, are installed again at the next
start instead of failing later with a module error that names nothing useful.

Start scripts (both keep their current behaviour otherwise):

- `scripts/start-wiretap.sh`: after the `node` check, `node scripts/check-node.mjs || exit 1`; the install line becomes
  `node scripts/check-install.mjs || { echo "Installing dependencies..."; npm ci --omit=dev || exit 1; }`.
- `scripts/start-wiretap.cmd`: the same two steps (`node scripts\check-node.mjs || (pause & exit /b 1)`, then `node
  scripts\check-install.mjs` and on its failure `call npm ci --omit=dev`, stopping with `pause` on failure).

A Foundry update removes `node_modules/` with the rest of the module folder, so the first start after an update
reinstalls the dependencies of the new version. A developer clone runs `npm ci` itself (README "Development"); its full
install also satisfies `check-install.mjs`.

**If type stripping fails** (measurement 1), these parts change and nothing else: `tsx` moves to `dependencies` and
`server:start` and `server:mcp` keep `tsx server/index.ts`; the `dependencies` rule reads "exactly the packages
`server/` and `shared/` import, plus `tsx`"; the floor stays `^22.12.0 || >=24.0.0` in `engines`, `NODE_RANGE` (major 22
with minor at least 12), the check-node message, the workflows' `node-version` (`22.12.0`), the README and the tests;
the two `tsconfig` settings are still added if the type check passes with them; and the Linux CI design is not changed.

### Manifests

Wiretap `module.json`:

- `compatibility`: `minimum` `"14.370"`, `verified` `"14.370"` (read: the installed Foundry is build 14.370, and
  the e2e suite runs on it), `maximum` `"14"`. Decision: the minimum rises to the build Wiretap is tested on, which
  also is the first build without the wall, light and tile fault the README lists for 14.364 and earlier; that README
  limit is removed. `verified` moves to the build of the last full e2e run before each release.
- `license`: `"https://github.com/Solidor777/wiretap/blob/main/LICENSE"`, and `LICENSE-MIT` is renamed `LICENSE`
  (`git mv`), the name the add-ons use.
- `manifest` stays `https://github.com/Solidor777/wiretap/releases/latest/download/module.json`. `download` in the
  tracked file stays the `latest` URL; the released copy is rewritten (below).

Add-on manifests (`wiretap-markup`, `wiretap-lumen`):

- The same `compatibility` and `license` rule (each repository's `LICENSE` URL).
- The `requires` entry for `wiretap` gains
  `"manifest": "https://github.com/Solidor777/wiretap/releases/latest/download/module.json"` and
  `"compatibility": { "minimum": "<first public Wiretap version>" }` (lumen's `0.0.2` is replaced). Nothing older
  than the first public Wiretap version can be installed by a user, so that is the floor until an add-on needs newer.

### Line endings

`.gitattributes` in Wiretap gains `*.sh text eol=lf`, `*.cmd text eol=crlf` and `skills/** text eol=lf`; each add-on
gains `skills/** text eol=lf`. The release is built on Linux, so the zip carries what these rules say: LF for the shell
script and the guide skills (the markup guide has about 122 bytes of room under the 8,000-byte `read_skill` limit),
CRLF for the Windows batch file.

### The staging script

Two files per repository: `scripts/lib/releaseStage.mjs` (identical in the three repositories, like
`moduleBuildCheck.mjs` and `testWorkers.mjs`: change the three together) and `scripts/stage-release.mjs` (the
repository's own allow-list and call).

`releaseStage.mjs` exports pure or injectable functions:

- `releaseVersion({ tag, manifest, packageJson, lock }): string`: `tag` must be `v` plus `manifest.version`;
  `packageJson.version` and the lock's two version fields must equal it when given (Wiretap gives them; the add-ons
  ship no `package.json` but still pass theirs). Any mismatch throws naming both values.
- `releaseManifest(manifest, { repoUrl, id, version }): object`: a copy with `manifest` set to
  `<repoUrl>/releases/latest/download/module.json` and `download` set to
  `<repoUrl>/releases/download/v<version>/<id>.zip`. Throws when the tracked `manifest` field is not that `latest`
  URL, so a typo in the repository copy fails the release.
- `changelogSection(text, version): string`: the body under the heading `## <version>` up to the next `## `
  heading. Throws `CHANGELOG.md has no section for <version>` when missing or empty.
- `expandAllowList(entries, listTracked): string[]`: each entry is a file path or a folder path ending in `/`. A
  folder expands to the files `git ls-files` lists under it (`listTracked` is injected), so an untracked stray file in a
  folder never ships. A listed file must be tracked unless it is a build output named by the manifest.
- `stageRelease({ root, out, files, manifest }): void`: refuses an `out` that already exists (nothing is ever
  overwritten or deleted), copies each file to the same relative path under `out`, and writes the released
  `module.json` there. Before copying it checks that every file the manifest names under `esmodules`, `styles` and
  `languages[].path` is in the list and exists (`findMissingBuildFiles` of `moduleBuildCheck.mjs`).

`stage-release.mjs` reads `--tag <tag>` and `--out <folder>` (both required), runs the checks above, stages the
files and writes `<out>-notes.md` (the changelog section). Allow-lists:

- **Wiretap:** `module.json`, `package.json`, `package-lock.json`, `LICENSE`, `README.md`, `CHANGELOG.md`,
  `dist/index.js`, `dist/style.css`, `lang/`, `skills/`, `server/`, `shared/`, `scripts/start-wiretap.cmd`,
  `scripts/start-wiretap.sh`, `scripts/check-node.mjs`, `scripts/check-install.mjs`. `dist/index.js.map` is left out: it
  carries the source text, which the zip does not ship.
- **wiretap-markup:** `module.json`, `LICENSE`, `NOTICE.md` (the MIT notice of the adapted wall-detection code must
  travel with it), `README.md`, `CHANGELOG.md`, `dist/index.js`, `lang/`, `skills/`.
- **wiretap-lumen:** `module.json`, `LICENSE`, `README.md`, `CHANGELOG.md`, `dist/index.js`, `lang/`, `skills/`.

Each add-on gains a `CHANGELOG.md` with one section for its first public version, since the release notes come from
it.

### The workflows

**Wiretap.** `.github/workflows/ci.yml` (from the CI design) gains a `workflow_call:` trigger, so another workflow can
run the same job. New `.github/workflows/release.yml`:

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
      - run: npm ci
      - run: npm run build
      - run: npm run check:release
      - name: Stage
        run: node scripts/stage-release.mjs --tag "<tag>" --out "$RUNNER_TEMP/ud/Data/modules/wiretap"
      - name: Smoke test the staged sidecar
        run: node scripts/smoke-sidecar.mjs "$RUNNER_TEMP/ud/Data/modules/wiretap" "$RUNNER_TEMP/ud"
      - name: Zip
        run: |
          cd "$RUNNER_TEMP/ud/Data/modules/wiretap" && zip -r -X "$GITHUB_WORKSPACE/wiretap.zip" .
          unzip -l "$GITHUB_WORKSPACE/wiretap.zip"
      - name: Publish
        if: github.event_name == 'push'
        run: <gh release create, below>
      - name: Keep the dry-run zip
        if: github.event_name == 'workflow_dispatch'
        uses: actions/upload-artifact@v<current major>
        with:
          name: wiretap-dry-run
          path: wiretap.zip
```

Rules:

- `<tag>` is `github.ref_name` on a tag push. A manual run (`workflow_dispatch`) is a dry run: it stages from the
  checked-out branch with the tag `v<version in module.json>`, smoke-tests, zips and keeps the zip as a workflow
  artifact. It publishes nothing. The first release of each repository is preceded by a green dry run.
- Before staging, a tag push checks that the tagged commit is on `main`
  (`git merge-base --is-ancestor "$GITHUB_SHA" origin/main`), so code that never merged cannot be released.
- Publish: `gh release create "$TAG" wiretap.zip "$RUNNER_TEMP/ud/Data/modules/wiretap/module.json" --verify-tag --title
  "Wiretap <version>" --notes-file "$RUNNER_TEMP/ud/Data/modules/wiretap-notes.md"`, with `GH_TOKEN` set to
  `github.token`. A version with a hyphen (`0.2.0-rc.1`) adds `--prerelease`; GitHub's `releases/latest` skips
  prereleases, so a test release never reaches users through the manifest URL.
- Only the `release` job has `contents: write`; the workflow default stays `read`. No third-party action. The release
  job sets no `cache: npm`, so no restored dependency cache can reach the published zip; `npm ci` downloads from the
  registry against the lock.
- Decision: `actions/checkout`, `actions/setup-node` and `actions/upload-artifact` are pinned to their current major
  tags, as in the CI design, not to commit SHAs. They are GitHub's own actions, the job runs only on tags the owner
  pushes and on manual runs, and one pinning rule across both workflows keeps a version bump to one edit per action. A
  move to SHA pins changes both workflows together.
- The release job repeats `npm ci` and the build instead of passing `dist/` from `verify`: same Node, same lock,
  same image, and the job stays self-contained.

**Smoke test.** New `scripts/smoke-sidecar.mjs <staged folder> <user data>` (Wiretap only; not shipped). The release job
stages into `$RUNNER_TEMP/ud/Data/modules/wiretap`, so the staged module sits in the layout every Foundry install has,
and passes `$RUNNER_TEMP/ud` as `<user data>` (locally, a new folder under the OS temp folder). The script:

1. runs `npm ci --omit=dev` in the staged folder;
2. spawns one PTY from the staged `node_modules` (a `node -e` that loads node-pty and runs `sh -c 'echo ok'`) and
   expects `ok`, so the native binary forks a terminal, not only loads;
3. starts the sidecar's own `node server/index.ts` directly in the staged folder (no `npm run` wrapper, so `SIGTERM`
   reaches it), with `WIRETAP_DATA_DIR` and `WIRETAP_FOUNDRY_ORIGIN` removed from its environment, so the layout rule
   and the options rule run as they do for a real user;
4. waits for the MCP ready line, then checks that the `data folder:` line names `<user data>/Wiretap`, that the folder
   exists, that the `Foundry page:` line names the default origins (the runner has no `Config/options.json`), and that
   no start line contains `could not` or `cannot`;
5. sends `SIGTERM` and exits 0.

It exits 1 with the sidecar's output when any step fails, the process exits early or the ready line does not come within
60 s (a process start, not a wait inside a page). Full mode loads node-pty, the skill folder and every store, so a
missing run-time dependency, a file left out of the allow-list or a broken layout rule fails here.

**Add-ons.** Each gets one `.github/workflows/release.yml` of the same shape without `workflow_call` (they have no CI
workflow): one job on `ubuntu-26.04`, Node at Wiretap's floor (`22.18.0`), no `cache: npm`, `npm ci`, `npm run eslint`,
`npm test`, `npm run build`, `npm run check:release`, the main-branch check, stage, zip as `<id>.zip`, publish or keep
the dry-run artifact. No smoke step (no sidecar). Their tests have never run on Linux: first-run failures are classed by
the CI design's triage rules.

**Release order.** Wiretap is tagged first; each add-on's `requires` points at Wiretap's `latest` manifest, which
must exist before a user installs the add-on.

### Releasing (the checklist the README "Development" section states)

1. `docs/OPEN_BUGS.md` holds no open bug (project rule), and CI is green on `main`.
2. Set the version in `module.json`, `package.json` and `package-lock.json` (`npm version <v> --no-git-tag-version`
   updates the last two), and write the `CHANGELOG.md` section. Update `verified` to the build of the last full e2e
   run.
3. Run the workflow by hand (dry run) and install its zip once (Tests, the owner-attended check).
4. Tag the merged commit `v<version>` on `main` and push the tag.

### README

A new section "Install and quick start" right after the opening paragraph, ahead of "Development". The current
"Running the sidecar" section moves into it. Content:

- **What you need:** Foundry VTT 14 (build 14.370 or later) on the computer you play on, opened in that computer's
  browser at `http://localhost:<port>` or `http://127.0.0.1:<port>`, where `<port>` is the port Foundry is configured
  for (30000 unless changed; `https` when Foundry has a certificate). The sidecar reads it from Foundry's
  `Config/options.json` at each start. Any other address (a `--port` launch, a reverse proxy, a LAN name) needs
  `WIRETAP_FOUNDRY_ORIGIN` set to the exact address shown in the browser bar, such as `http://localhost:31000`. Node.js
  `^22.18.0 || >=24.0.0` with npm; Claude Code installed and signed in, for the terminal (other MCP clients can connect
  without it, see "MCP modes"); network access on the first start. Linux only: python3, make and a C++ compiler for
  node-pty (for example `sudo apt install build-essential python3` on Debian or Ubuntu, `sudo dnf install gcc-c++ make
  python3` on Fedora). Windows and macOS on x64 or ARM need no build tools. Tested: Windows (every test, including
  end-to-end); Linux (unit and integration tests in CI); macOS untested.
- **Install:** in Foundry's setup screen, Add-on Modules, Install Module, paste
  `https://github.com/Solidor777/wiretap/releases/latest/download/module.json`. Enable Wiretap in the world as a GM.
  A clone is not installable as it is (`dist/` is built, not tracked); to run from a clone: `npm ci` then
  `npm run build`.
- **Start the sidecar:** in `<user data>/Data/modules/wiretap`, double-click `scripts/start-wiretap.cmd` (Windows) or
  run `./scripts/start-wiretap.sh` (macOS, Linux). The first start checks the Node version and installs the
  dependencies (`npm ci --omit=dev`, a minute or two). Keep the window open; close it or press Ctrl-C to stop.
- **First connection:** reload Foundry as the GM, open the Wiretap tab; it connects on its own and offers to start the
  terminal, which runs `claude` already wired to Wiretap's tools.
- **Where your data is:** `<user data>/Wiretap/` (backups, saved agent scripts, the agent file, the write log, and
  `workspace/`, the folder the terminal starts in), beside Foundry's `Data` folder; `WIRETAP_DATA_DIR` overrides it
  (never inside `Data`, which Foundry serves to every visitor). Updating or uninstalling the module leaves it alone;
  remove it by hand (to the recycle bin) when you no longer want it.
- **Updating:** stop the sidecar first, then update in Foundry; the next start reinstalls the dependencies. Files in the
  module folder itself are removed by every update; keep your own files in `workspace/`.
- **Safety in one paragraph:** the sidecar listens on 127.0.0.1 only, has no key, and trusts every process on the
  computer; only a GM gets the tab; the risk gates and write permissions start closed. Links to the sections that say
  more.
- **Known limits** a user would meet, each one line with a link to its section: tab capture on a custom agent browser,
  the terminal button limits, `describe_schema` checked only on the core classes and one system (other systems' custom
  field classes show as leaves named by class), English only.

Also: `<module root>/.wiretap/...` in "Headless agent", "Write log", the backup section and elsewhere becomes the data
folder; the environment variable list gains `WIRETAP_DATA_DIR` and `WIRETAP_FOUNDRY_ORIGIN`; the 14.364 known limit is
removed; "Development" gains the release checklist and the dry-run step. The add-on READMEs' "Or copy this folder" line
becomes "To run from a clone: `npm ci` then `npm run build`", and their install steps name the manifest URL.

### Personal paths

Every tracked `C:/Users/<name>` and `C:\Users\<name>` (any case) in the three repositories becomes `<home>`, keeping the
rest of the path (`<home>/.claude/work/...`). New unit test `tests/unit/noPersonalPaths.test.js` in each repository
lists tracked files with `git ls-files` and fails naming every text file and line that matches a drive letter, a slash
or backslash, `Users`, a slash or backslash and a name that does not start with `<` (placeholders such as `<home>` and
`<name>` pass). Plans written later then fail the suite instead of leaking a path. The synthetic fixtures that test a
path with a space (`tests/unit/mcpWiring.test.js`, `tests/unit/sidecarPty.test.js`) move to a non-home path that still
holds a space, such as `D:\Games\Some User\Wiretap\mcp-31417.json`; they change for the data folder anyway.

The two untracked root launchers (`claude_codemode_*.bat`) are the owner's: the allow-list already excludes them, and
the builder adds them and `.wiretap/` to the clone's `.git/info/exclude` (local, untracked) instead of the shared
`.gitignore`.

## Decisions for the owner

1. **First public version numbers.** Recommendation: Wiretap `0.1.0`, wiretap-markup `0.1.0` (unchanged),
   wiretap-lumen `0.1.0`. A `0.x` version says the API is not yet stable, and every number stays above lumen's
   current `0.0.2` floor. The design takes any number: the add-ons' `requires` minimum is set to whatever Wiretap's is.
2. **The "No backwards compatibility" rule after the first release.** Recommendation: from the first public tag, data
   on users' disks and in their worlds stays readable: backups (`BACKUP_FORMAT_VERSION`), the agent script store
   (its `version` field), `agent.json`, setting keys and values, write log lines. A change to one bumps its version
   and the loader reads the previous version, with a test that loads a fixture of it. Tool names, arguments, results and
   the plugin API may still change in `0.x` minor releases, each listed under a "Breaking" heading in
   `CHANGELOG.md`, with no aliases; a plugin API change bumps `SCRIPT_API_VERSION`. The rule in `.claude/CLAUDE.md`,
   the core skill and `docs/PLAN.md` are rewritten to that policy when the owner announces the release.

## Tests

- Unit `tests/unit/dataFolder.test.js`: the layout rule and `userData` (a Windows path with `data` in lower case
  resolves on `win32` and `darwin` and not on `linux`), the environment override (absolute accepted, relative refused),
  an override inside `<user data>/Data` refused when the layout matches and accepted when it does not, the mismatch
  message, and `source`. One case lists tracked files with `git ls-files` and fails naming every file outside `docs/`
  that names `.wiretap` as a path (`.wiretap` followed by a slash, a backslash or a closing quote, or preceded by a
  slash or an opening quote; `flags.wiretap`, `ui.wiretap` and CSS classes do not match).
- Unit `tests/unit/foundryOrigins.test.js`: the override (accepted, and refused with a path, a trailing slash, another
  scheme or two values); options with a port, with `port: null`, with both TLS fields and with one; a missing file,
  invalid JSON and no `userData` falling back to the default pair with the right `source` and `note`; the dev-server
  pair present in every case.
- Unit `tests/unit/releaseStage.test.js` (identical in the three repositories, scratch folders under `test/tmp/`):
  version mismatches of tag, manifest, package and lock; the released manifest URLs and the refused wrong `latest` URL;
  the changelog section and its missing case; folder expansion takes tracked files only; an existing `out` is refused; a
  manifest-named file missing from the list is refused.
- Unit `tests/unit/releaseFiles.test.js` per repository: its allow-list holds no path under `src/`, `tests/`, `docs/`,
  `.claude/`, `node_modules/` and no `.bat` file, and holds every file the manifest names.
- Unit `tests/unit/runtimeDependencies.test.js` (Wiretap): the package names imported anywhere under `server/` and
  `shared/` (Node built-ins aside) equal the keys of `dependencies` (plus `tsx` in the fallback branch), and
  `server:start` and `server:mcp` run `node` (`tsx` in the fallback).
- Unit `tests/unit/checkNode.test.js`: `NODE_RANGE` equals `engines.node`; `22.17.1`, `23.5.0` and `20.19.0` are
  refused; `22.18.0`, `24.0.0` and `26.11.1` accepted. In the fallback branch: `22.11.0` refused and `22.12.0` accepted
  instead.
- Unit `tests/unit/checkInstall.test.js`: no hidden lockfile, a missing package, a package at another version, and a
  newer `package-lock.json` each need an install; a complete install does not; packages marked `dev`, `optional` or
  `devOptional` and the root entry are ignored.
- Unit `tests/unit/noPersonalPaths.test.js` per repository (above).
- The terminal tests: a launch with no `cwd`, and one with a missing `cwd` (still reported as not found), start in
  `<data folder>/workspace`.
- Existing tests that pass `root` to a store pass `dataFolder` instead and look for files directly in it. Every
  integration test and every e2e starter (`tests/e2e/fullSidecar.mjs`, `gateSidecar.mjs`, `agentSidecar.mjs`) passes
  `options.dataFolder` set to a new scratch folder under `test/tmp/`, one per run, and `options.allowedOrigins` for the
  e2e Foundry; none resolves the layout rule, so no test writes into the owner's `<user data>/Wiretap`, which holds the
  moved agent file and saved scripts. The specs that read sidecar files (`tests/e2e/addonSkills.spec.js` and any other
  that opens a file the sidecar writes) take the path from that same value, shared through `tests/e2e/sidecar.js`. The
  e2e run records the listing of `<user data>/Wiretap` (names, sizes, modification times) before it starts and fails at
  its end when the listing changed.
- The release workflow's dry run is the check of the workflow itself: its log shows the staged file list, the smoke
  test's ready line and `unzip -l` of the zip. Shown to the owner before the first tag (project testing rule).
- Owner-attended, once before the first tag (it needs a Foundry user data folder that is not the dev one, and that may
  need the owner's licence entry): on a throwaway user data folder, install the dry-run zip from a local manifest URL,
  start the sidecar, make a backup, then install a second dry-run build over it with the sidecar stopped. Expected: the
  backup is still in `<user data>/Wiretap/backups`, `node_modules/` is gone and the next start reinstalls it. Then
  repeat the update with the sidecar running and record what Foundry does. Never install over the dev module folder: it
  is the git repository, and Foundry removes it before unpacking.

## Documentation

- `README.md` as above; the add-on READMEs' install lines; the shipped texts that name `.wiretap` (`lang/en.json`,
  `src/bridge/bridgeSettings.js`, `skills/wiretap/SKILL.md`).
- `docs/specs/2026-12-20-wiretap-linux-ci-design.md`: when measurement 1 confirms, its Node floor moves to `^22.18.0 ||
  >=24.0.0` and its CI `node-version` to `22.18.0`, edited by the builder in the measurement step (see "Measurements
  before building").
- `CHANGELOG.md` in each repository: the first public section (the owner picks the number).
- `docs/TODO.md`: remove the dispatcher entry if still present (dispatcher mode is built); the remaining entries
  stay. `docs/OPEN_BUGS.md` must be empty before the first tag; the open `batch` pack bug has its own design.
- `docs/PLAN.md`: decisions for the data folder location (with the terminal's `workspace/`), the sidecar runtime (Node
  type stripping and the floor, or `tsx` in the fallback), the allowed Foundry origins (options file,
  `WIRETAP_FOUNDRY_ORIGIN`) and the release pipeline (allow-list, tag workflow, Linux build, major-tag pinning), edited
  in place where the plan names `.wiretap`, the fixed origins, the runner or packaging.
- Skills: `wiretap-sidecar` (data folder, `WIRETAP_DATA_DIR`, allowed origins and `WIRETAP_FOUNDRY_ORIGIN`, the
  terminal's `workspace/`, the Node runtime, start scripts, `check-node` and `check-install`), `wiretap-backups`
  (default folder, `src/bridge/bridgeSettings.js` text), `wiretap-agents` (agent file path, origin check),
  `wiretap-agent-scripts`, `wiretap-write-log`, `wiretap-addon-skills` (paths), `wiretap-client` (`lang/en.json` hints),
  `wiretap-scripts` (`skills/wiretap`), `wiretap-build-test` (release workflow, staging, smoke test, the e2e scratch
  data folder and its unchanged-folder check, the new unit tests), `wiretap-codebase-core` (the recycle-bin paragraph's
  `.wiretap` path, the release rule), `wiretap-markup` and `wiretap-lumen` (their release workflows). `docs/PROGRESS.md`
  records the work and the measurement readings.

## Left to the builder

- The measurements listed under "Measurements before building", first, with type stripping on Node 22.18.0 before
  anything else, and on its confirmation the Linux CI design's floor update in the same step.
