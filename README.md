# Wiretap

A Foundry VTT v14 module that adds a tab and a bridge for AI agents inside Foundry. Built with
Svelte 5 (runes), SCSS, and Vite.

## Install and quick start

In this file `<user data>` is Foundry's user data folder (the User Data Path in Foundry's configuration), the folder
that holds `Config`, `Data` and `Logs`.

### What you need

- **Foundry VTT 14**, build 14.370 or later, running on the computer you play on. Open it in a browser on that same
  computer at `http://localhost:<port>` or `http://127.0.0.1:<port>`, where `<port>` is the port Foundry is configured
  for (30000 unless you changed it; `https` when Foundry has a certificate). The sidecar reads the port from
  `<user data>/Config/options.json` at each start. For any other address (a `--port` launch, a reverse proxy, a LAN
  name) set `WIRETAP_FOUNDRY_ORIGIN` to the address in the browser bar without its path, for example
  `http://localhost:31000` (see [Environment variables](#environment-variables)). Chrome does not let a plain `http`
  page on a public address reach the sidecar, whatever this variable says.
- **Node.js** `^22.18.0 || >=24.0.0` (22.18 or a later 22, or 24 and up), with npm.
- **Claude Code**, installed and signed in, for the terminal. Other MCP clients can connect without it (see
  [MCP modes](#mcp-modes)).
- **Network access** on the first start and on the first start after an update, to download the sidecar's packages.
- **Linux only:** python3, make and a C++ compiler, because the terminal package node-pty is compiled during the
  install. On Debian or Ubuntu: `sudo apt install build-essential python3`. On Fedora:
  `sudo dnf install gcc-c++ make python3`. Windows and macOS, on x64 or ARM, need no build tools.

Tested platforms: Windows (every test, including end-to-end) and Linux (unit and integration tests in CI). macOS is
untested.

### Install

1. On Foundry's setup screen open **Add-on Modules**, choose **Install Module**, paste this into **Manifest URL** and
   install:

   ```
   https://github.com/Solidor777/wiretap/releases/latest/download/module.json
   ```

2. Open your world as a GM and enable Wiretap under **Manage Modules**.

A clone of the repository does not work as it is, because the built files in `dist/` are not tracked. To run from a
clone: `npm ci`, then `npm run build`.

### Start the sidecar

Wiretap's terminal needs a small local Node program, the sidecar: it runs the real terminal, which a browser cannot.
In the module folder, `<user data>/Data/modules/wiretap`:

- **Windows:** double-click `scripts/start-wiretap.cmd`.
- **macOS/Linux:** run `sh scripts/start-wiretap.sh`. Name `sh`: Foundry's installer does not mark the script as
  executable.

The first start checks the Node.js version and installs the sidecar's packages (`npm ci --omit=dev`, a minute or two).
The console window stays up while the sidecar runs, and its log shows `listening on http://127.0.0.1:31416`. Keep it
open.

**To stop the sidecar, press Ctrl-C in that window, or close the window.** Prefer Ctrl-C: the sidecar then ends the
command running in the terminal before it exits. On Windows it waits up to 30 s for that command to end; a second Ctrl-C
exits at once and can leave the command running. Closing the window ends the command too, but Windows gives the sidecar
only about 5 s for it.

### First connection

1. Reload Foundry as the GM and open the **Wiretap** tab in the sidebar. It connects on its own once the sidecar is up;
   until then it shows a "Sidecar not running" panel.
2. Click **Launch**. The terminal runs `claude`, already connected to Wiretap's tools, in the `workspace` folder of
   Wiretap's data folder (the **Terminal Starting Folder** setting names another one).
3. Claude Code asks whether you trust the folder when it starts in one you have not trusted yet
   ([Claude Code security](https://code.claude.com/docs/en/security)). Accept it to go on.

**GM only.** Only a GM user gets the Wiretap tab and its terminal, and a player's Configure Settings does not show the
five per-client terminal settings (sidecar URL, terminal command, terminal folder, theme, font size). Limit: the sidecar
trusts every process on the same machine (`docs/PLAN.md` D6), so a connection made by hand from that machine is not
stopped; the check in the browser closes the normal route.

### Where your data is

Wiretap's data folder is `<user data>/Wiretap/`, beside Foundry's `Data` folder. It holds the
[backups](#document-backups), the [saved agent scripts](#agent-saved-scripts), the [agent file](#headless-agent), the
[write log](#write-log) and `workspace/`, the folder the terminal starts in, plus files the sidecar writes again by
itself. `WIRETAP_DATA_DIR` names another folder, never one inside `Data`, which Foundry serves to every visitor. An
update or uninstall of the module leaves the data folder alone. When you no longer want it, move it to the recycle bin
by hand.

### Updating

Stop the sidecar first, then update Wiretap on Foundry's setup screen. The next start of the sidecar installs its
packages again. An update removes every file in the module folder, so keep your own files in `workspace/`.

### Environment variables

The sidecar reads these when it starts:

- `WIRETAP_DATA_DIR`: Wiretap's data folder; default `<user data>/Wiretap`. An absolute path outside
  `<user data>/Data`; any other value stops the start with an error. Needed when the module folder is a link to a clone
  outside `<user data>/Data/modules`. Such an install cannot find Foundry's configuration, so it also needs
  `WIRETAP_FOUNDRY_ORIGIN` when Foundry is not on `http` port 30000.
- `WIRETAP_FOUNDRY_ORIGIN`: the one address the Foundry page is opened at, in place of the two from Foundry's
  configuration (see [Origin validation](#origin-validation)). Scheme, host and port, with no path and no slash at the
  end; any other value stops the start with an error.
- `WIRETAP_PORT`: the port the Wiretap tab connects to; default 31416. After a change, set **Sidecar Server URL** in
  Wiretap's settings to match in each GM's browser. That address must use `127.0.0.1` or `localhost` and the
  sidecar's own port: the sidecar refuses any other name, a proxy that passes its own name on, and a tunnel on another
  port.
- `WIRETAP_MCP_PORT`: the port of the MCP endpoint; default 31417.
- `WIRETAP_MODE`: `full` (default) or `mcp-only` (see [MCP modes](#mcp-modes)).
- `WIRETAP_PTY_BACKEND`: Windows only, for debugging the terminal: `conpty` (default), `conpty-dll` or `winpty`.

### Safety

The sidecar listens on 127.0.0.1 only, so other computers cannot reach it, but it has no key and trusts every process on
your computer. It refuses browser pages other than Foundry's and Wiretap's own dev server's (see [Origin
validation](#origin-validation)). Only a GM gets the tab. The risk gates start closed (see [Settings and risk
gates](#settings-and-risk-gates)), and a change or delete of a document asks the GM first unless you set it otherwise;
creating a document never asks (see [Write permissions](#write-permissions)).

### Compatibility

Tools, settings, the plugin API and saved files stay compatible throughout version 1.x.

### Known limits

- An agent browser you name yourself with `browserPath` gives exact pictures from `inspect_element` when it is Google
  Chrome (measured with Chrome 160 on Windows); other browsers named by path are untested (see
  [Headless agent](#headless-agent)).
- The answer buttons do not cover every prompt Claude shows (see [Terminal buttons](#terminal-buttons)).
- `describe_schema` is checked on Foundry's core classes and on the game systems titan, pf2e and draw-steel. dnd5e is
  not checked in a world of its own; only its data models were read. What a system decides in code is not described: an
  entry whose fields depend on a type the code looks up (dnd5e activities and advancement) shows as free-form, and a
  rule for the keys of an object is not shown, so Foundry can drop an entry under a wrong key without an error (see
  [MCP sessions](#mcp-sessions-and-registered-tools)).
- Wiretap's texts are in English only (see [`lang/en.json`](lang/en.json)).

## Development

- `npm run dev` — Vite dev server (proxies to Foundry on :30000)
- `npm run build` — production build (emits `dist/index.js` + `dist/style.css`, the files `module.json` loads)
- `npm run check:build` — fails when a file named by `module.json` `esmodules` or `styles` does not exist; the e2e build
  (`vite build --mode e2e`, run by `npm run test:e2e`) writes to the same `dist/` with hash-free file names, so nothing
  accumulates and nothing is deleted
- `npm run check:release` — packaging check: fails while `dist/` holds any file other than `index.js`, `index.js.map`
  and `style.css`. Package with `npm run build` and then `npm run check:release`; the e2e leftovers (`registerProbe.js`,
  `TerminalConnection.svelte.js` and their `.map` files) must be recycled with `trash` before packaging
- `npm test` — unit and integration tests (Vitest), including the context-budget test that holds every MCP tool
  definition and representative result to the budgets in `shared/budgets.js`; run `npm run build` first, because one
  test reads the build's source map
- `npx tsx tests/measure/measureContext.mjs` — manual report of the real tool list and fixture result sizes against
  those budgets (not part of CI; needs no Foundry)
- `npm run test:e2e` — end-to-end tests (Playwright)
- Continuous integration — the GitHub Actions workflow `.github/workflows/ci.yml` runs the type check, eslint (any
  warning fails), stylelint, the unit and integration tests, the build and the release check on Linux, on the lowest
  supported Node version (`22.18.0`), for every push to `main` and every pull request. Two things run only on a machine
  with Foundry installed, because Foundry is licensed: the e2e tests, and the seven hex placement unit tests, which the
  workflow lists as skipped
- `npm run foundry:start` — starts Foundry on the configured world if nothing answers on the port, and stops it when the
  process that ran the command ends

### Releasing

1. Check that `docs/OPEN_BUGS.md` holds no open bug and that CI is green on `main`.
2. Set the version in `module.json`, `package.json` and `package-lock.json`
   (`npm version <version> --no-git-tag-version` updates the last two) and write its `CHANGELOG.md` section. Set
   `compatibility.verified` in `module.json` to the Foundry build of the last full e2e run. In each add-on's
   `module.json`, set the `compatibility.minimum` of its `requires` entry for `wiretap` to the new version. Merge to
   `main`.
3. Run the release workflow by hand on `main`: `gh workflow run release.yml --ref main`. This dry run publishes nothing
   and keeps the zip as the workflow artifact `wiretap-dry-run`. Before the first tag, install that zip once in a
   throwaway Foundry user data folder, never over a clone: Foundry removes the module folder before it unpacks.
4. Tag the merged commit `v<version>` on `main` and push the tag; the workflow publishes the release. Tag Wiretap
   before its add-ons, whose manifests point at Wiretap's latest release.

## Running e2e / starting Foundry

`npm run test:e2e` starts Foundry itself through `scripts/e2e-foundry-server.mjs` when nothing answers on `:30000`,
reuses a running server otherwise, and stops a server it started when the run ends. The launched world (default
`test-titan`) must have Wiretap enabled. Defaults derive from the module location (userdata three levels up, Foundry app
in `<userdata>/../foundry`); override with `FOUNDRY_DATA_PATH`, `FOUNDRY_APP_DIR`, `FOUNDRY_PORT`, `FOUNDRY_WORLD`,
`FOUNDRY_SERVER_LOG` (default `debug/dumps/e2e-server.log`). Run e2e on a machine that is not saturated: with every
processor busy, starting a helper process can take over 10 s, past the sidecar stop's time limits. Before it starts or
reuses a server, the launcher writes the e2e fixture plugin module to `<userdata>/Data/modules/wiretap-e2e-plugin`
(overwriting, never deleting); the plugin-tool spec enables it in the world for its run and restores the world's module
configuration after. Foundry reads module folders only when it starts, so a server started before the first install must
be restarted once.

A spec that creates a document records it in the running list `test/state/registry.json` (gitignored, overwritten, never
deleted) as soon as its id is known, and removes it with a Foundry document call (`document.delete()`,
`pack.deleteCompendium()` for a world pack) after the test. An entry names its document by uuid: a world document
`<Type>.<16-character id>`, a world pack `Compendium.world.<name>`, an embedded document under a world document, or a
document inside a world pack. Before it deletes anything the teardown checks every recorded entry: an allowed type, a
well-formed uuid of at most 300 characters, a resolved document of the recorded class named with the `Wiretap E2E `
prefix, a world document in no pack, an embedded document whose top document is in no pack, a pack document in a world
pack; if any entry fails, nothing is deleted and the run fails. Embedded and pack documents go first; a locked world
pack is unlocked for the delete and locked again. A scene's combats go with the scene. After the teardown a sweep
deletes (through the same checks) every world document named with the prefix that no running list recorded, then the
chat messages the run's own users posted since the run started, and empties those users' hotbar slots whose macro is
gone; the test fails when it finds any. A census then counts prefixed documents, and the combats, chat messages and
broken hotbar slots of the run's users, and tokens whose actor no longer resolves in a scene one of them last changed.
This settle runs after every test (once per file for the specs whose tests share documents) and in the global teardown,
and fails on a non-empty census.

**The run's user.** The specs log in as `Wiretap GM`. The first run adds this user to the test world: a permanent
Gamemaster with no password, which no run deletes. Anyone who can open that world's join page can log in as it, so use a
test world only. To create it the setup logs in as `E2E GM 1`, which the world must have. It stops when a user named
`Wiretap GM` exists without the Gamemaster role. Set `FOUNDRY_USER` to log in as another Gamemaster instead; nothing is
created then, but whatever other people do as that user counts as the run's own. `FOUNDRY_PASSWORD` is the password of
the user `FOUNDRY_USER` names and is typed for no one else.

**What a run leaves alone.** A run deletes a chat message, or puts back a changed or added setting, only when one of its
own users made it: the user it logs in as and the test users it creates. A message or setting change of anyone else, a
combat someone else last changed, and a token without its actor in a scene someone else last changed stay. Each fails
one test so you know about it, and is then accepted for the rest of the run. A setting that is removed during a run is
the exception: Foundry does not say who removed it, so the run puts it back and fails the test. The run ends with one
log line that names the other world documents changed since it started, split into those its own users changed last and
the rest.

The run file `test/state/run.json` (gitignored, overwritten, never deleted) holds the run's start time, its last settle
time, a snapshot of the world's stored settings taken when the run starts, the ids of the run's users and the ids of the
messages, combats and tokens it accepted. While a run lives it also writes `test/state/heartbeat.json` every 2 s. A
second run refuses to start while another one is alive, and so also for 30 s after a crash: wait and start again. Start
one run at a time all the same: the setup looks for a live run three times (before the build, before it restores
anything and before it ends a crashed run), and a run that begins between two looks can have its build overwritten or
lose documents and messages. The suite runs with one worker and refuses more. The next setup removes what a crashed run
left: its documents, and its users' chat messages and setting changes up to its last sign of life (the last settle or
heartbeat); anything later, anything of someone else and any removed setting is logged and left as it is.

The suite refuses to run these steps in any world but `FOUNDRY_WORLD` (default `test-titan`), and refuses any world
whose id does not start with `test-` unless `WIRETAP_E2E_ALLOW_WORLD=<exact world id>` is set. A recorded teardown tests
each document again immediately before it deletes it, and a sweep that finds a prefixed document it must not delete
deletes nothing. Risk: the sweep deletes every world document whose name starts with `Wiretap E2E ` (a chat message's
`flavor`, a setting's key prefix `wiretap-e2e.`), including one a person made by hand in the test world; keep the prefix
out of real documents. The sweep does not delete messages other people posted. A running list or run file that cannot be
read, belongs to another world or holds more than its limit (1,000 entries, 5,000 settings) is never replaced: the run
fails instead.

## Terminal buttons

While the command running in the terminal is `claude`, the tab shows a second row of buttons under the terminal's own
row, and a panel for Claude's questions. Both disappear when another command runs or the terminal ends. The terminal
stays fully usable: every question can be answered there or with a button, whichever comes first.

- **Stop** types Esc, which stops what Claude is doing.
- **Compact** types `/compact` and Enter.
- **New session** asks "Are you sure?" and, on yes, types `/clear` and Enter. Claude forgets the conversation.
- **Saved prompts** is a list of your own prompts. Picking one pastes it into Claude's input box as one bracketed
  paste, without sending it, so you can change it and press Enter. The paste markers are always sent, also in a
  terminal view that did not see Claude switch bracketed paste on (after a reload, a reconnect or a pop-out), so a
  prompt of several lines never sends its first line by itself. The pencil button opens a window to add, edit, reorder
  and remove prompts. Saved prompts are kept per browser (the hidden client setting `savedPrompts`), not in the world.
- **The panel** shows Claude's oldest open question or permission request. A question with one question and one answer
  is answered by clicking an option. A question with several questions, or one that allows several answers, has radio
  buttons or checkboxes and a Submit button, which stays off until every question has a pick. A request to use a tool
  shows the tool name and its input, with Allow and Deny. Deny tells Claude the GM denied it. Several open requests
  show one at a time, oldest first. Enter, Esc or a digit from 1 to 4 typed in the terminal while a permission request
  is first takes it off the panel in every browser, also in a browser that connects later; the sidecar decides this
  from the keys it passes to the terminal, and a key never sends Claude an answer. A question leaves the panel only
  when Claude reports it done. While the panel shows a request, Compact and New session are off. They can still type
  into a prompt the panel does not show: plan approval, a command with its own `--settings`, or a permission request
  answered in the terminal that Claude has not resolved yet (the call it allowed is still running, or a denial with
  feedback is still open).
- **Stays in the terminal:** free-text answers, "don't ask again" choices and plan approval. Answer these there; the
  panel shows nothing for them.

A permission request appears only when Claude asks for one. In its `auto` permission mode, and when a tool is already
allowed, Claude seldom asks, so the Allow and Deny panel seldom shows.

Known limits:

- A command that passes its own `--settings` gets no answer buttons (see [MCP modes](#mcp-modes)).
- An unquoted `claude -p ...` launch has no terminal prompt, so a permission request there waits for a button for up to
  600 s and is then denied.
- The keys follow the permission dialog of Claude Code 2.1.353: 1 yes, 2 yes and don't ask again, 3 yes and switch to
  auto mode, 4 no, Tab to add feedback. A dialog with fewer than four options still treats the unused digits up to 4 as
  answers.
- A key clears a permission request even when the terminal then asks for more; the GM finishes it there.
- A permission request denied with feedback in the terminal (Tab, text, Enter) stays open in Claude until the session
  ends. Until then terminal keys clear nothing, so requests answered in the terminal keep their panels until Claude
  reports them finished or ends them. If Claude's 600 s hook timeout closes that request's connection first, it counts
  as a timeout and leaves a marker for a call that never runs, which can leave a later equal call's panel stale until
  its own finish or hang-up.
- While a call answered in the terminal is still unresolved (for example a long command it allowed is still running),
  terminal keys clear nothing, so another request answered in the terminal in that time keeps its panel until its own
  finish or end.
- While a subagent's permission request is open (any request from a subagent, background or not), terminal keys clear
  nothing, and every panel stays until Claude reports its call finished or ends it.
- A terminal key clears the oldest panel. The order of Claude's dialogs when several requests are open at once was not
  observed.
- A terminal key that reaches the sidecar after a request arrives but before Claude draws its dialog (a window of
  milliseconds) takes that request off the panel.
- Between a terminal answer to a question and Claude's report that it is done, the panel stays up for the short time
  Claude takes to send it.
- A call allowed with a button and then cancelled with Esc leaves a marker that no finish report consumes. It can take
  the finish report of a later equal call (Claude asks for equal calls one after the other) and leave that call's panel
  up until 16 newer markers push it out, the session ends or the terminal ends. A panel left up takes a late button
  answer harmlessly: Claude ignores it.
- A permission request whose input is over 1,048,576 bytes gets no panel; answer it in the terminal.
- A finish report over 1,048,576 bytes is answered with no decision and not matched, so what it would end stays: a
  request answered in the terminal keeps terminal keys from clearing anything, and a marker can take a later equal
  call's report. Either stays until Claude ends the request, the session ends, 16 newer markers push the marker out or
  the terminal ends.
- A request Claude abandons with neither a finish report nor an end of its hook stays on the panel until the session
  ends (`/clear` or quitting `claude`), Claude's 600 s hook timeout or the terminal ends.

## MCP modes

The sidecar hosts a Streamable-HTTP MCP endpoint (default `http://127.0.0.1:31417/mcp`, loopback only; override the
port with `WIRETAP_MCP_PORT`) whose tools run against the live world through a GM-identified Foundry client.

- **In-session (default, `full` mode):** when the Wiretap terminal launches `claude` followed only by plain arguments
  (the default command is bare `claude`), the sidecar writes `<data folder>/mcp-<mcpPort>.json` in Wiretap's data
  folder (`<user data>/Wiretap`, see Install and quick start) and appends `--mcp-config "<path>"`, so that `claude`
  sees the Wiretap tools with no setup. The folder is created at mode 0o700, the file at 0o600. Wiring follows an
  allowlist: every argument must consist solely of `A-Z a-z 0-9 . _ : = / @ + , -`. Any other command line is launched
  unchanged and the skip is logged: a command that is not exactly `claude`, one that already passes `--mcp-config`, one
  with a standalone `--`, and one with any other character, which includes **every quoted argument** (for example
  `claude --append-system-prompt "..."` is not wired). The same applies if the config file cannot be written. The config
  file is rewritten on every wired launch (a symbolic link at the file path is refused) and is never deleted by the
  sidecar; a failed write is logged and the command is launched unchanged.
- **Answer buttons:** on the same wired launch the sidecar also writes `<data folder>/claude-settings-<mcpPort>.json`
  (same modes, same rules) and appends `--settings "<path>"`. The file holds four HTTP hooks that post to
  `http://127.0.0.1:<mcpPort>/claude-hook`: `PermissionRequest` (600 s), `PostToolUse`, `PostToolUseFailure` and
  `SessionEnd` (5 s each). They feed the [terminal buttons](#terminal-buttons); `SessionEnd` clears what the ended
  session left open. A command that passes its own `--settings` is not given the file (one warning line is logged) and
  gets no answer buttons; its MCP wiring is unchanged. A settings file that cannot be written drops only the buttons.
- **Agents outside Wiretap:** any MCP client on this machine can use the same tools, in both modes, while the sidecar
  runs and a GM has the world open (or the [headless agent](#headless-agent) runs). Point it at
  `http://127.0.0.1:31417/mcp` with the Streamable HTTP transport; there is no key. An MCP client other than Claude Code
  that loads every tool definition at the start connects to `http://127.0.0.1:31417/mcp?tools=dispatcher` instead (see
  [Dispatcher mode](#mcp-sessions-and-registered-tools)). For every Claude Code session of your account, register it
  once:

  ```
  claude mcp add --scope user --transport http wiretap http://127.0.0.1:31417/mcp
  ```

  Start the sidecar before the agent's session; in a Claude Code session that was open earlier, `/mcp` reconnects. The
  agent reads the Wiretap guide with `read_skill`. The write permissions, gates and approval window apply to it as to
  the agent in the terminal.
- **Standalone (`mcp-only` mode):** run the sidecar without the terminal relay: `npm run server:mcp`.

  `--mcp-only` on the command line or `WIRETAP_MODE=mcp-only` selects this mode (the argument wins; `full` is the
  default and any other `WIRETAP_MODE` value exits with an error). The Socket.IO server and the Foundry bridge stay
  up (the Socket.IO server, like the MCP endpoint, binds `127.0.0.1` only and is not reachable from other machines) so
  the Foundry client can still identify as a GM.

## Headless agent

With `--agent`, the sidecar runs one hidden (headless) browser that logs into Foundry as a dedicated agent user and
serves the agent's tool calls, so no Foundry tab has to stay open on your screen. A Claude Code session on the same
machine (for example one you drive through remote control) reaches it over loopback as usual.

1. In Foundry, create a user for the agent with the **Assistant GM** role, with or without a password. Wiretap never
   creates users or changes roles.
2. Create `<data folder>/agent.json` in Wiretap's data folder (`<user data>/Wiretap`, see Install and quick start). Only
   `user` is required:

   ```json
   { "user": "MOCK_AGENT" }
   ```

   The optional keys:

   - `password`: the agent user's password. Leave it out for a user with no password.
   - `foundryUrl`: the Foundry address; default: the first Foundry address the sidecar accepts. Its origin must be one
     of the allowed origins (see [Origin validation](#origin-validation)), or the agent does not start.
   - `browserPath`: the path of a browser executable to use instead of the installed Chrome or Edge.

   The sidecar only reads this file; it never writes it. Unknown keys, a wrong type, a missing `user` or a file that is
   not valid JSON stop the agent (not the sidecar) with one log line naming the problem. A symbolic link at the file or
   at the data folder is refused.
3. Start the sidecar with the option: `npm run server:start -- --agent`, or with `--mcp-only` too
   (`npm run server:start -- --mcp-only --agent`). Without `--agent` nothing about the agent runs. With `--agent`
   and no file, one line says where the file goes and the sidecar runs without an agent.

**No password.** A missing password is allowed. The sidecar then logs a warning at every start: anyone who can reach
Foundry's login page can log in as this Assistant GM. The password never appears in a log line, an MCP result, a socket
payload or an error text.

**The browser.** The agent uses an installed browser: `browserPath` when set, else Chrome, else Edge. Nothing is
downloaded. With no browser found, one line says to install Chrome or Edge or set `browserPath`, and the sidecar runs
on without an agent. The browser is headless, with one 1920x1080 page and Foundry's canvas off (`core.noCanvas`).
The login waits up to 60 s for Foundry's join page to list its users and for the game page to finish loading.

**Log lines.** Each line starts with `Wiretap agent | `:

- `starting as <user>`: the agent starts; `logged in as <user>`: the login went through.
- `ready`: the agent's Foundry client identified with the sidecar; calls now run in the agent browser.
- `lost (<cause>)`: the agent is gone, for example `left the game page` (Foundry restarted or the session ended),
  `page closed`, `page crashed`, `browser closed` or `the Wiretap client did not identify` (no identify within 30 s).
- `login failed: <word>`: `unreachable`, `no-world`, `unknown-user`, `wrong-password`,
  `timeout (Foundry's client did not finish loading)` or `unexpected`.
- `Foundry refused the agent's identify: <code>`: for example `PROTOCOL_MISMATCH` when the page runs an older Wiretap
  client.
- `<user> is not an Assistant GM or Gamemaster; Wiretap connects only GM clients`: the agent user's role is too low;
  the runner logs out and tries again after 60 s, as after a wrong password.
- `retrying in <n> s`, `stopped` (the sidecar is closing), and warnings for a missing password or a Gamemaster agent
  user (an Assistant GM is enough).

**Recovery.** The agent logs in again on its own after a Foundry restart, while no world is running, and after a
browser crash. Retries wait 1 s, doubling up to 60 s; the wait starts again at 1 s once the agent has stayed ready for
5 minutes. A wrong password, an unknown user, a user below Assistant GM or a refused identify retries every 60 s.
While the agent is down, calls go to an open GM tab if there is one, or fail with `NO_ENDPOINT`. A problem with the
agent never stops the sidecar.

**Approval questions.** While the agent is ready, every call runs in the agent browser, so your own GM tab sees no
approval windows. A write that meets an Ask (see [Write permissions](#write-permissions)) is asked in your MCP client
as a form question with the same three choices: Approve this request, Approve for this turn and Deny. This needs an MCP
client that supports form elicitation. A client that does not is refused at once: the write fails with
`APPROVAL_DENIED`, and the text names the permission settings to set to Always allow, or says to open a GM tab.

**Cost.** The agent browser costs about 440 to 550 MB of memory (M0 E3, Chromium builds). One run of the agent with
Chrome 158 on this project's development machine measured 594.9 MB (median working set) and 12.3 % of one core (median
idle CPU): see "M9 agent runner idle cost" in
[`docs/experiments/2026-10-m0-results.md`](docs/experiments/2026-10-m0-results.md).

## MCP sessions and registered tools

The MCP endpoint is stateful Streamable HTTP. A client's `initialize` POST opens a session and returns an
`Mcp-Session-Id`; later requests carry it. `GET /mcp` opens the session's event stream, `POST /mcp` carries requests
and `DELETE /mcp` ends the session (in memory only; nothing is deleted on disk). A request without a session id other
than `initialize` gets `400`, an unknown, expired or ended id gets `404` (a client re-initializes after that; measured
with `claude` 2.1.296 in `docs/experiments/2026-10-m3-results.md`), a path other than `/mcp` gets `404` and any other
method `405`.

- **Endpoint choice.** `?endpoint=human` or `?endpoint=agent` on the initialize URL fixes which kind of Foundry GM
  client the session routes to (any other value gets `400`). Without it a call goes to the first healthy `agent`
  endpoint, then the first healthy `human` one.
- **Dispatcher mode.** `?tools=dispatcher` on the initialize URL opens a dispatcher session, for MCP clients that load
  every tool definition at the start (Claude Code defers them and needs none of this). It combines with `?endpoint=`
  (`/mcp?endpoint=human&tools=dispatcher`); any other `tools` value gets `400`. The session lists `read_handle`,
  `read_skill`, the four dispatcher tools and every tool that asks the human on each call (`requiresUserInteraction`:
  today `save_script`, and `delete_pack` when the endpoint lists it), so a client that honours that prompt keeps it.
  Every other tool (the backup tools, `disable_script`, the registered scripts and the agent-saved tools) sits behind
  the dispatcher: `list_scripts` returns one `[name, description, mutates]` row per such tool, sorted by name (a large
  list comes back as a handle); `describe_script` returns a tool's description, its argument JSON Schema (the schema a
  normal session lists for it), `mutates`, `destructive` and `version` where it has one; `run_script` runs a tool that
  does not change the world and `run_change_script` one that does, each with `name` and an `args` object. A dispatched
  call is checked and run exactly like a direct call: the same argument validation and refusal text, gates, approval,
  write log, result budget and handles. `run_script` is listed read-only and `run_change_script` as changing, so a
  client's per-tool permission rules can allow reads and ask for changes; each refuses a tool of the other kind with an
  error that names the right one, and an unknown name gets an error that names `list_scripts`. The run tools and
  `describe_script` also accept the `mcp__wiretap__<tool>` form of a name. The guides name tools as
  `mcp__wiretap__<tool>`, so in a dispatcher session `read_skill` puts one line before every guide file it returns,
  telling how to run such a tool through the dispatcher (or call it directly when it is listed). A registry or
  saved-tool change shows at the next `list_scripts` and sends no `tools/list_changed`; a change to the directly listed
  tools still sends it. The sidecar built-ins carry these hints in every session:

  | Tool | Changes | Destructive |
  |---|---|---|
  | `read_handle`, `read_skill`, `list_backups` | no (`readOnlyHint: true`) | - |
  | `backup_documents` | yes | no (`destructiveHint: false`: adds a file, overwrites nothing) |
  | `restore_backup`, `delete_backup`, `save_script`, `disable_script` | yes | yes (the protocol default) |
- **Instructions.** A normal session receives a short server `instructions` text that names the tools and explains
  handles and tool-list changes; it does not point to the Wiretap skill (see below). An earlier, longer text (531
  characters) cost about 221 tokens of context (measured, same results file); the current text is shorter and was not
  re-measured. A dispatcher session receives its own text that points to the dispatcher tools.
- **Registered scripts.** Every tool except the sidecar's built-ins (`read_handle`, `read_skill` (see [Wiretap skill for
  Claude Code](#wiretap-skill-for-claude-code)), the four backup tools (see [Document backups](#document-backups)), and
  `save_script` and `disable_script` (see [Agent-saved scripts](#agent-saved-scripts))) and the agent-saved tools
  `agent__<name>` is a script a GM client registers. A registered GM client pushes its complete script and skill lists
  with the Socket.IO event `bridge:registry`, whose payload is `{ apiVersion: 1, scripts: [...], skills: [...] }` (a
  plain array, or a payload without a `skills` array, is refused whole); each event replaces the endpoint's previous
  lists. A script definition is `{ name, version, description, inputSchema, result: { budgetBytes }, requires, mutates,
  destructive?, gate?, handleArgs?, strictNested?, requiresUserInteraction?, moduleId? }`, documented field by field in
  `shared/scripts.js`: `version` is a non-empty string (semver-like and at most 32 characters are best practices),
  `requires` is `'api'` (any client endpoint) or `'dom'` (a DOM-capable endpoint, see [Bridge
  routing](#bridge-routing-and-identify-protocol-v7)), `mutates` is required and never defaulted, and
  `requiresUserInteraction` may only be `true`. A tool with `requiresUserInteraction`, and `delete_pack` whatever its
  definition says, is listed with `_meta: { "anthropic/requiresUserInteraction": true }`, which the sidecar builds
  itself; a client cannot attach any other `_meta` to a tool. `destructive` may only be `false`, only on a script with
  `mutates: true`, and the sidecar then lists the tool with `destructiveHint: false` beside `readOnlyHint: false` (a
  hint for MCP clients; no gate or approval reads it). The sidecar judges every entry with the validator the client
  uses. An entry without `moduleId` is one of Wiretap's own tools and an entry with `moduleId` a plugin tool; past a
  per-tool guideline (a name over 32 characters, a description over 160 characters, a listed definition over 800 bytes,
  the schema guidelines) either is accepted with a logged warning (see [Plugin
  tools](#plugin-tools-for-module-authors)). An entry that breaks a rule it needs to work (a name of 1 to 50 characters,
  without `__` for Wiretap's own tools; a documented JSON Schema subset among them) is refused for both. Each refusal is
  logged with its reason, and a changed list tells each session routed to that endpoint with one debounced
  `notifications/tools/list_changed` (200 ms quiet, 1,000 ms at most). A call to such a tool runs the `callTool`
  operation on the session's endpoint; each tool is listed with `readOnlyHint` set to the inverse of `mutates`. Every
  shipped tool is one of these scripts: the Foundry client registers it from `src/bridge/scripts/` and the sidecar has
  no handler of its own for it. The client sends its registry after every acknowledged identify and whenever a script
  registers, so a reconnect restores the tool list. The client runs a call only after it has found the script by name,
  judged the script's declared risk gate from its own world settings, and validated the arguments against the script's
  own schema (`shared/schemaValidate.js`, the same JSON Schema subset the sidecar converts; every array of Wiretap's own
  tools declares a `maxItems` of at most 1,000, except the list arguments of the read and write tools, the scene
  building tools and `update_matching`, which have no item cap); a script that runs longer than 8 s fails with
  `SCRIPT_TIMEOUT`, which says the operation may still have applied. A script may declare the shared optional argument
  `timeoutMs` in its schema (`execute_macro`, `update_matching` and `search_documents` do, each 1 to 2,147,481,647 ms: a
  timer holds at most 2,147,483,647 ms and the sidecar waits 2 s longer): a call that sets it runs under that limit
  instead, and the sidecar waits `timeoutMs` + 2 s for that call's reply instead of its usual 10 s. A client runs at
  most 8 scripts at once (agent-saved scripts included); a call beyond that fails at once with `SCRIPT_BUSY`. The client
  sends one registry push per task however many scripts register in it, and one push for everything registered during
  the `wiretap.registerTools` hook at startup; the sidecar applies at most 2 `bridge:registry` pushes per second from
  one socket: later pushes in the same second are coalesced, and the latest is applied when the second ends (an earlier
  coalesced push is acked `{ ok: true, coalesced: true }`). There is no cap on the number of tools or on their total
  size. The write tools, `roll`, `draw_table`, `execute_macro`, `create_pack`, `delete_pack`, `reset_fog`,
  `place_tokens`, `edit_tokens`, `edit_conditions`, `place_tiles` and `update_matching` are listed with `readOnlyHint`
  false; `open_sheet`, `close_sheet`, `browse_files`, `find_files`, `view_scene` and `inspect_element` with true.
  `create_documents`, `roll`, `create_pack` and `place_tiles` declare `destructive: false` and are listed with
  `destructiveHint` false. A tool added during a `claude` session was deferred (found through `ToolSearch`) and callable
  in the same session.
- **Reading documents.** `list_document_types` returns the world's document classes (`world`, `embedded`, `packOnly`)
  and the subtypes of each (at most 3,000 bytes; the longest subtype lists are left out and named in `omitted` when they
  do not fit). `get_document` reads a world, embedded (`parentUuid`) or compendium (`pack`) document by `uuid`, or by
  `documentName` and `id`. The default result is a compact view of at most 2,000 bytes: `uuid`, `name`, `type`,
  `version`, up to 24 `system` leaves and `[id, name, type]` rows of the embedded documents (40 rows at most, with each
  collection's total). `cut: true` marks a view that lost data: a uuid, version, id or leaf value cut short, leaves or
  entries left out, or an object the walk did not enter; a name or type only shortened with `…` is not flagged. The
  leaves are those whose key name matches a default key-name pattern (`value`, `max`, `level`, `quantity` and the
  like), for every game system. `fields` returns a nested projection, `paths` returns slices such as
  `system.resource` or `items.*.name` keyed by `_id` with the unresolved paths in `missing`, `derived: true` reads the
  prepared data for those two, and both results carry `version` too. `mode: "full"` returns the whole export
  (`toCompendium` with ids, sort and ownership kept, plus `uuid`) without a `version`. The `version` is a short content
  hash (14 hex digits) of everything the agent can read of the document, embedded documents included, so any readable
  change changes it; an edit of a secret-named value, which is never returned, does not. `ifChanged` set to the current
  version returns `{"unchanged":true}` in every mode. A `derived: true` read hashes the prepared values, so its version
  is compared by another `derived: true` read. `maxBytes` (128 to 16,000) raises the inline limit; a result over the
  limit is a handle. `partial: true` on any read (and on search pages, write read-backs, and as `examplePartial` on
  `describe_schema`) marks an export whose secret redaction stopped at its depth or node bound: part of the document is
  missing, and no other read returns it. A client acks a result up to 900,000 bytes. What is never returned: the
  password fields of a `User` (removed from every export; a path to one is listed in `missing`), a `Setting` in the
  `wiretap.` namespace, the core settings that hold credentials (`core.rtcWorldSettings`, the WebRTC TURN user and
  password) and a `Setting` whose key names a secret (each refused with `DOC_EXCLUDED`), and every key named like a
  secret (`password`, `passphrase`, `secret`, `token`, `apiKey`, `credential`, `privateKey`, in any case) inside a
  `Setting` value or any `flags` object (dropped, so a path into one is listed in `missing`). The match is by name only:
  a secret under another name stays readable and an ordinary name that contains one of those words is dropped. Core
  schema fields and system data are not scanned. Settings of other modules are otherwise readable. Other error codes:
  `DOC_NOT_FOUND`, `DOC_UNREADABLE` (the export failed), `PATH_NOT_FOUND`, `PATH_EXCLUDED`, `PATH_EMBEDDED`,
  `PATH_FREE_FORM`, `PATH_UNSAFE_SEGMENT`, `PATH_INVALID`, `PATH_LIMIT`.
- **Searching and schemas.** `search_documents` needs `documentName` and searches the world, the embedded documents of a
  `parentUuid`, the embedded documents of every readable world document of a parent class (`parentType`, for example
  `Item` in every `Actor`; not with `parentUuid` or `pack`, and `ARGS_INVALID` for a class that does not embed it or has
  no world collection), or a compendium `pack` (through its index: only the filter and field paths are read and no
  document is loaded). `type` and `query` (a name substring) narrow it, `filters` narrow it further (each
  `path<operator>value` on the scalar at a dotted path, and every filter must match: `=` and `!=` compare as text; `<`,
  `<=`, `>` and `>=` compare a number value with a number; `~/pattern/` and `!~/pattern/` test a JavaScript regular
  expression of at most 100 characters, `i` the only flag, and a bad pattern is `ARGS_INVALID`; a filter with no
  operator is `ARGS_INVALID`; a missing or non-scalar value matches no comparison, `!=` included; pattern tests run in a
  background worker and the tests of one call share 5,000 ms, past which the call fails with `PATTERN_TIMEOUT`, so no
  pattern can freeze the GM's tab), and `fields` adds scalar values to each row. A page is at most 4,000 bytes of
  `[uuid, name, type]` rows (20 by default, any larger `limit`; a lone row whose fields overflow the page is shortened
  to its first three entries) with `total` (and `fieldsDropped: true` when it did) and, when more follow, `nextCursor`
  (at most 512 characters); rows are ordered by name then uuid, or by `sort` (`{ path, direction }`, `direction` `asc`
  by default: numbers by value before text, missing values last in both directions, ties by uuid), and the cursor names
  a position, so documents added or removed between pages do not shift it (a cursor that is not one the search issued is
  `CURSOR_INVALID`). The work of one call is bounded: name, subtype and folder are read from the live document and cost
  no export, a call examines at most 2,000 candidates after its cursor and exports at most 300 documents (for a filter
  on another path), yields to the event loop every 25 candidates and stops with `SEARCH_ABORTED` when the call times
  out. A call that stops at a cap reports `cut: true` and `scanned` and returns a `nextCursor` that resumes. A sorted
  call scans from the first candidate every time and can order only what it reads, so a sorted call that a cap would cut
  is refused with `SORT_INCOMPLETE` and returns nothing; the refusal says which cap stopped it and how to go on. The
  scan cap counts every candidate in scope, filtered or not, so for it the refusal says to narrow the scope
  (`parentUuid`, `parentType` or `pack`); the export cap counts only the candidates `type` and `query` let through, so
  for it the refusal says to narrow `type` or `query`. Either way, calling again with `fullSort: true` lifts both caps
  so the order covers every candidate. A `fullSort` call can be slow on a large collection; its result starts with
  `warnings` naming how many documents it read, and `timeoutMs` (1 to 2,147,481,647 ms, default 8 s, as for
  `update_matching`) gives it more time. Pattern filters (`~` and `!~`) keep their own shared 5,000 ms limit under
  `fullSort`, whatever `timeoutMs` is, so a pattern that never ends still stops (`PATTERN_TIMEOUT`). `fullSort` does
  nothing without `sort`. `total` counts the matches among the candidates examined from the cursor on. A compendium
  search asks the pack index for at most 5 distinct paths of at most 3 segments, never a whole `system`, `items`,
  `effects` or `flags` subtree; the index is shared state, so the fields a search asks for stay in the pack's index for
  the session (Foundry's `getIndex`), and a path with a segment named like a secret is refused with `PATH_EXCLUDED`
  because an index entry is raw source data. The work of a search is not free: ordering keys for the whole class are
  built and sorted on every call (O(N log N)), and a compendium `getIndex` cannot be aborted, so one batch can finish
  after the call timed out. `Setting` documents in the `wiretap.` namespace never appear, and a filter or field on a
  `User` password path is refused with `PATH_EXCLUDED`. `describe_schema` takes `documentName`, an optional `subtype`
  and an optional `path`. Without a path it returns a blank example (the canonical export of a document built in memory)
  and a one-level outline of the schema; with one it returns the example subtree and the field's constraints (choices,
  min, max, integer, required, nullable, blank). Free-form fields are marked and embedded collections are named by
  document class instead of expanded. A result is at most 8,000 bytes; a list it shortens is counted (`exampleKeysMore`,
  `categoriesMore`, `typesMore`) and an outline stopped at its bound says `outlineCut: true`. No read or write tool
  refuses a call for its size: past a best-practice size (50 documents, 200 update entries, 200,000 bytes of data,
  100,000 characters in one text or value, 20 paths or fields, 100 search results, 5 filters, a 64-byte field path, and
  the lengths of a query, filter, cursor, `ifChanged` or uuid) the call runs and the GM's browser writes one line
  `Wiretap | <tool>: <n> <measure>, over the <size> best-practice size`. The protections still refuse: the
  1,048,576-byte MCP request body, a path over 512 bytes, data nested past 32 levels.
- **Writing documents.** `create_documents`, `update_documents` and `delete_documents` write the live world through
  Foundry's document calls (`createDocuments`, `createEmbeddedDocuments`, `update`, `updateEmbeddedDocuments`,
  `deleteDocuments`, `deleteEmbeddedDocuments`), so system and module pre-write logic and hooks run as for a write made
  in the UI. The argument-schema subset has no free-form object, so structured input travels as JSON text.
  `create_documents` takes `documentName` and exactly one of `data` (one or more JSON object texts) and `fromUuids` (one
  or more uuids of world, embedded or compendium documents of that class to copy; both or neither is `ARGS_INVALID`),
  and optionally `parentUuid` (embedded documents), `pack` (a compendium), `keepId`, `dryRun` and `paths`; it returns
  one `{uuid, name, type}` per document, in the order of `data` or `fromUuids` (4,000 bytes at most, 256 per document).
  A copy is built in the Foundry client from the source document, so the source body never reaches the agent, and it
  meets every gate, write guard, validation, `actAs` and `dryRun` check that a `data` create of the same content would.
  A copy carries no ownership of its source at any depth, and Foundry makes the creating user its OWNER, as for any
  create. It has a new `_id` unless `keepId`, and no `folder`, `sort` or `flags.wiretap`; a copy of a compendium
  document sets `_stats.compendiumSource` to the source uuid. Secret-named values of the source are copied as Foundry's
  own import copies them, and every read of the copy stays redacted. A `User` cannot be copied (`ARGS_INVALID`), a
  missing source is `DOC_NOT_FOUND`, and a source a read refuses gets the read's code (for example `DOC_EXCLUDED`). A
  `Setting` whose key a stored Setting already has (for the same user, when the data names one) is refused with
  `ARGS_INVALID`, on a dry run too: change its value with `update_documents`.
  `update_documents` takes `updates`, one patch per entry (`uuid`, `path`, `value` as JSON text, `op` of `set`,
  `replace` or `delete`), `dryRun` and `paths`; entries with one uuid form that document's update, paths such as
  `items.<_id>.system.x` are grouped into one `updateEmbeddedDocuments` call per collection, `replace` and `delete`
  become Foundry's `_replace` and `_del` operators, wildcards and conflicting paths are refused with their `PATH_*`
  code, and it returns `{uuid, changed}` per document. `changed` lists the paths whose stored value changed: a path is
  left out when the value was the same already, Foundry has no such field, or a hook stopped it. A path into a plain
  list names an entry by position (`system.attack.1.damage`, from 0); Foundry can only replace a list whole, so Wiretap
  writes the whole list with that entry changed. A position the list does not have, and the deletion of an entry, are
  `PATH_INVALID`, and so is a path into an Adventure's lists of documents: write the whole list instead. `batch`,
  `update_matching` and the `values` of the token tools follow the same rules.
  `delete_documents` takes `uuids` (one or more) and `dryRun`; a dry run returns `{dryRun, rows: [uuid, name, type][],
  total, cut?}` including embedded cascades within 8,000 bytes, and a compendium pack itself cannot be deleted with it
  (`delete_pack` does that). Deletion is irreversible and is judged by the [write permissions](#write-permissions) (Ask
  by default); put `"ask": ["mcp__wiretap__delete_documents"]` in the Claude Code permissions to confirm each call as
  well. Every call is guarded as a whole before the first write: a User write needs `allowUserWrites` (password fields
  are refused whatever the gate, and the signed-in user and the last game master cannot be deleted), a Setting write
  needs `allowSettingWrites` and never a `wiretap.*` key (a by-id write is judged by the key of the existing document),
  the module configuration setting also needs `allowModuleConfigWrites`, any data URI needs `allowFileUpload`, an
  `ownership` field or path needs `allowOwnershipWrites`, macro code needs `allowMacroExecution` (a Macro `command`, a
  Macro `type` changed to `script`, an Adventure's stored `macros`, or a region behavior of type `executeScript` in a
  region, a scene or an Adventure; re-stating the `script` type of a Macro that is already a script, or the
  `executeScript` type of a behavior already of that type, needs no gate, but any write that carries a Macro's `command`
  or an `executeScript` behavior's `system.source` needs it even when the value is unchanged, and a `dryRun` needs it
  too), and changing, replacing or deleting documents (an update or replace that removes embedded documents counts as
  both, such as a `replace_document` whose data leaves them out or an update with `op` `replace` or `delete` on an
  embedded field) is judged by the [write permissions](#write-permissions) (a `dryRun` preview is never asked or
  refused, and a replace preview reports `dropped`). `update_documents`, `delete_documents`, `replace_document` and
  `batch` take an optional `reason` of at most 500 characters, shown to whoever approves (the GM's approval window, or
  the question in the MCP client for the headless agent). `keepId` is refused when the `_id` exists. `_stats` is
  Foundry's bookkeeping and an agent cannot write it: `update_documents` and `batch` updates refuse a path or value
  holding `_stats` at any depth with `STATS_READ_ONLY` (a `dryRun` too); `create_documents` (`data`, a handle included)
  and `batch` creates drop it at any depth with the warning `_stats is read-only: it was dropped from the created data
  and not written` (one trailing `{ warnings }` row after the rows of `create_documents`, a top-level `warnings` key on
  `batch`), and `replace_document` drops it the same way, with `_stats is read-only: it was dropped from the replacement
  and not written` in its row's `warnings`. A `fromUuids` copy and a backup restore build their data themselves and keep
  it. Foundry validates the input without writing (`DataModelValidationError.getAllFailures()`); a failure returns
  `VALIDATION_FAILED` with at most 10 failures and their true count in 512 bytes, and nothing is written. `dryRun`
  validates and returns the would-be result and calls no create, update or delete API. A write is not atomic across
  documents once Foundry starts it; a hook that cancels part of a call reports `WRITE_NOT_APPLIED`.
- **Replacing, batching, `actAs`, idempotency and handle inputs.** An argument a tool does not declare (for example a
  misspelled `dryrun`) is refused with `ARGS_INVALID` instead of being ignored. `replace_document` takes `uuid` and
  `data` (one JSON object text, the shape of a full read) plus `dryRun`, `actAs` and `paths`. It follows Foundry's JSON
  import (`Document.fromImport`, then `update(data, { diff: false, recursive: false })`) but fires the `preUpdate*` and
  `update*` hooks. Every top-level field the data omits is reset to its default (omitted `items` or `effects` are
  emptied, omitted `flags` wipes other modules' flags), so send a full read with your change in it, and use
  `update_documents` for a sparse change. `_id`, `sort`, `ownership` and `folder` are preserved, the module's own
  `flags.wiretap` records are carried over, Users are refused, and only primary document classes are handled. `batch`
  takes `creates` (`{documentName, data, parentUuid?}`), `updates` (flat patches as in `update_documents`), `deletes`,
  `dryRun` and `actAs`, and sends them to `foundry.documents.modifyBatch` in that order. Foundry validates every
  operation first and writes nothing when one fails; it then applies them one by one and stops at the first failure, so
  a batch is NOT atomic and the earlier operations stay applied. Operations Foundry drops (an update that changes
  nothing, or one a hook cancels) report `changed: []`; a shortfall is `WRITE_NOT_APPLIED` with how many operations were
  applied, unchanged, cancelled, unverified, failed or not written. After a failure Wiretap asks the server which
  outcome happened and puts the GM client back to the server's state for every operation that was only echoed (world and
  compendium documents, embedded documents, the search index, open windows and the viewed scene); an operation whose
  outcome cannot be told is counted as unverified, never as applied. A write into a locked pack is refused `PACK_LOCKED`
  before anything is sent. The rows follow the entries: created row i is create entry i, an updated row per uuid comes
  in the order of its first patch, and deleted rows come in the order given. Every operation passes the same write guard
  as the single tools, `_id` is never a writable path, and the ack of a 50-document batch is at most 4,000 bytes.
  `create_documents` accepts `idempotencyKey` (1 to 64 of `A-Z a-z 0-9 . _ : -`): the key is stored as the module flag
  `flags.wiretap.idem` on each created document, a repeat of the same request within one day returns the first call's
  rows and creates nothing, and the same key with other data (or after one of its documents was deleted) is
  `IDEMPOTENCY_CONFLICT`. For a copy the request hash covers `fromUuids` as given, not the source content, so a retry
  after a source was edited returns the first call's rows; a keyed retry replays only while every source still resolves
  and passes the checks that run before the replay lookup (resolution, the read refusals and the write guard), else it
  returns that refusal and writes nothing. With `keepId`, the taken-id check runs after the lookup, so a keyed retry
  whose ids its first call took replays. In a collection of more than 20,000 documents the lookup still runs and the
  call writes one warning line. The whole `flags.wiretap` scope, and any write that would erase `flags`, is refused
  (`GATE_DENIED`). `actAs` (a user id) on every write tool is best-effort and advisory: after the gates have been
  judged, Foundry is asked whether that user could make the same change (`Document#canUserModify` with the action
  `create`, `update` or `delete`); if not, the call is refused with `ACT_AS_DENIED` and nothing is written. The write
  still runs as the game master's client, so `actAs` can only add a refusal. A `data` text of `create_documents` or
  `replace_document` may be `handle:<id>` of a stored result (the JSON text of one document, for example a
  `get_document` full read from the same session): the sidecar replaces it with the stored text before the call reaches
  the Foundry client, so the client's gates and write guard judge the resolved content. Each handle is read whole, and
  the texts of one call, inline ones included, hold at most 64,000,000 bytes in all (`HANDLE_TOO_LARGE` past that); an
  unknown, expired or foreign handle is `HANDLE_NOT_FOUND`, and a stored text that is not one document
  `HANDLE_NOT_DOCUMENT`.
- **Sheets, dice and macros.** `open_sheet` takes `uuid` and an optional `userId`. With `userId` it opens the document's
  sheet on that connected user's client, through the Foundry user query `wiretap.openSheet`; the receiving client
  refuses a sender who is not a game master (`QUERY_DENIED`, the check of every Wiretap query) and opens the sheet only
  when its user has OBSERVER on the document (`SHEET_DENIED` otherwise; Foundry itself would show a sheet at LIMITED).
  Without `userId` the sheet opens on the GM client running the call. Nothing is broadcast to other users. `close_sheet`
  takes the same arguments and closes the sheet the same way (query `wiretap.closeSheet`, same game-master check),
  reporting `closed: false` when none was open. An offline user is `USER_OFFLINE`; a user's client that does not answer
  within 5 s is `SHEET_QUERY_FAILED`. With no human connected (only an agent runner), no one sees a sheet: an agent
  reads the data or measurements instead. Both results are at most 128 bytes. `roll` takes a dice `formula` (at most 256
  characters, no `@` references) and returns the total and each die within 512 bytes (`cut: true` when results are left
  out). `draw_table` takes a RollTable `uuid`, draws with Foundry's own draw (drawn results are marked when the table
  has no replacement) and returns the rows within 1,000 bytes; nothing left to draw is `TABLE_EMPTY`. Both take
  `toChat`, default false: only `toChat: true` posts the roll or the draw to chat. `execute_macro` runs a Macro by
  `uuid` on the GM client and returns `{ type, value }` (a Document as its uuid; an unserializable value as
  `unserializable: true`; a value too large for the wire as `tooLarge: true` with its size in bytes, which shows the
  macro ran but not that it worked). `actorUuid` and `tokenUuid` name the actor and token the macro acts on (a token
  must be on the scene that client views; a chat macro speaks as them), and `timeoutMs` (1 to 2,147,481,647 ms, default
  8 s; past 5 minutes the GM's browser writes one warning line) sets how long it may run. A macro that does not compile
  ran nothing; one that throws may have partly run; both are `MACRO_FAILED`. It needs the `allowMacroExecution` gate.
- **Compendium packs.** `create_pack` takes `label` (1 to 128 characters, not blank), `type` (one of Foundry's pack
  document types: `ActiveEffect`, `Actor`, `Adventure`, `Cards`, `Item`, `JournalEntry`, `Macro`, `Playlist`,
  `RollTable`, `Scene`), an optional `name` (letters, digits, `-` and `_` of any length, not a reserved device name such
  as `con` or `nul`, as Foundry requires; past 64 characters the GM's browser writes one warning line; by default the
  slug of `label`, as Foundry derives it) and `dryRun`. It creates the world pack `world.<name>` and returns `{ id,
  label, type }`; a dry run returns `{ dryRun: true, id, label, type }` and creates nothing. A name a world pack already
  has, compared without regard to case (pack folders are named after the pack, and Windows folder names ignore case),
  and a label with no letters or digits and no `name` are refused with `ARGS_INVALID`. `delete_pack` takes `id`
  (`world.<name>`) and `dryRun` and deletes the pack with every document in it, returning `{ id, deleted: true }`; a dry
  run returns `{ dryRun: true, id, label, type, documents }` (the count from the pack index) and deletes nothing.
  **Deletion is irreversible**: Foundry's `deleteCompendium` asks the Foundry server, which removes the pack's files
  itself; Wiretap removes no file. Only world packs can be created or deleted (`delete_pack` refuses a system or module
  pack with `ARGS_INVALID`); an unknown id is `PACK_NOT_FOUND`; a locked pack is refused with `PACK_LOCKED`, and the GM
  unlocks it in Foundry (Wiretap never changes a lock). A real `delete_pack` needs `allowPackDeletion`, which it checks
  first, so a closed gate reveals nothing about the world's packs, and a dry run needs no gate; `create_pack` needs no
  gate (creating never asks). Wiretap makes each of these refusals before Foundry is called, so it shows no error on the
  GM screen. Both results are at most 256 bytes (a long label is cut). **Asking the human before `delete_pack`.**
  Measured here (integration and e2e tests): the sidecar lists `delete_pack` with
  `_meta["anthropic/requiresUserInteraction"]: true` whatever the GM client's definition says. Documented by Claude
  Code, not tested in this project: Claude Code shows the permission prompt of such a tool on every call, even in the
  `acceptEdits`, `auto` and `bypassPermissions` modes, and an allow rule that matches the tool does not skip it ([Claude
  Code MCP docs](https://code.claude.com/docs/en/mcp), "Require approval for a specific tool"). Unverified: the first
  Claude Code version that honours the entry (the official page names none). That prompt is shown by Claude Code, so
  another MCP client or a local process is not prompted; the `allowPackDeletion` gate stays Wiretap's own control (the
  residual risk).
- **Files and scenes.** `browse_files` lists one folder of Foundry user data: `path` (the root when left out, at most
  1,000 characters), `kind` (`image`, `audio`, `video` or `any`, the default; it filters files by Foundry's extension
  lists and folders are always listed), `limit` and `cursor`. It returns `{ path, dirs, files, total, nextCursor? }`,
  subfolders first, names relative to the folder, a page within 4,000 bytes; a cursor of another folder or one it did
  not issue is `ARGS_INVALID`. `find_files` finds files by `name` under `path` and its subfolders: a case-insensitive
  text the file name contains, or `/pattern/`, a case-insensitive regular expression of at most 100 characters, tested
  in a background worker that is stopped when the walk's time runs out, so no pattern can freeze the GM's tab. It walks
  breadth first and stops at 200 folders, at `limit` matches or after 5,000 ms (checked between folders, between files
  and inside a pattern test), and returns `{ path, files, visited, cut? }`: full paths, usable directly as an image path
  in a document, and `cut: true` when a cap stopped it, so the agent can narrow `path`. Both need the user permission
  `FILES_BROWSE` (`FILES_DENIED` without it), a folder Foundry refuses is `PATH_NOT_FOUND`, and they read nothing but
  the listings: no file content, no upload. `view_scene` draws one scene level as one PNG (longest side at most 1,280
  px): `scene` and `level` (ids; by default the viewed scene and its initial level), `area` (`whole`, the default, or a
  quarter `nw`, `ne`, `sw`, `se`) or `region` (`[x, y, w, h]` in scene coordinates, clipped to the canvas; an empty clip
  is `REGION_INVALID`, and both together `ARGS_CONFLICT`), `overlays` (any of `walls`, `tokens`, `tiles`, `lights`;
  walls and tokens by default) and `tiles` (`all`, the default, `ground` or `none`: which tile images are drawn). The
  picture holds the level background, the tiles in Foundry's stacking order, the overlays (walls `w1`.. coloured by
  kind, tokens `t1`.. with their names and hidden ones marked, tile outlines `i1`.., lights `l1`.. with their bright and
  dim radius, a hidden light, which is off, greyed) and a coordinate lattice; only documents on that level, or on every
  level, are drawn. The text part `{ scene, level, region, scale, overlays, legend }` is at most 4,000 bytes; `legend`
  maps each shown number to its document id, and a legend cut to fit says how many it left out in `legendCut`. A number
  counts the level's documents of one kind in the scene collection's order, which is creation order, so creating
  documents never renumbers the existing ones and a delete renumbers the ones after it. A scene without a background is
  `NO_BACKGROUND`, a moved or scaled background `BACKGROUND_TRANSFORMED` and an image that does not load
  `BACKGROUND_UNREADABLE`; a tile image from another site that does not allow it is drawn as its outline. `view_scene`
  requires the DOM, so it runs on an agent endpoint, else on a GM's tab (see [Bridge
  routing](#bridge-routing-and-identify-protocol-v7)); it draws on a canvas off screen and does not change what the GM
  sees. `reset_fog` takes `scene` (a world scene id) and an optional `reason` and resets that scene's fog of war for
  every user: explored areas cannot be restored, so it is judged as a map delete by the [write
  permissions](#write-permissions) (`mapDeletes`, Ask by default). It sends Foundry's own `resetFog` message, which has
  no reply, and returns `{ uuid, reset: true }`; an unknown scene is `SCENE_NOT_FOUND`.
- **Inspecting the page.** `inspect_element` shows an agent how any rendered element of the Foundry page (a sheet, a
  dialog, a sidebar) is drawn, beside `view_scene`, which draws scenes. It takes exactly one of `selector` (a CSS
  selector, at most 500 characters) or `window` (an open window's title, at most 200), `match` (which of several
  matches; without it, several matches return a short list and inspect nothing), `depth` (0 to 3, default 1: how many
  levels of children get rows), `picture` (default false) and `method` (`auto`, `exact` or `redrawn`). The text part is
  at most 4,000 bytes: the element row and child rows with the box, why an element is hidden or cut off, the font and
  colours, and for the inspected element the stylesheet rule that set each reported property. A picture is one PNG
  under `view_scene`'s image limits, labelled with its method: exact by tab sharing (in a GM tab after the GM clicks
  Allow capture in the Wiretap tab; in the agent browser, which launches with the auto-accept switch) or redrawn with
  `html-to-image`, which can miss images from other sites and some effects. The game board is left to `view_scene`. The
  tool only reads, requires the DOM and routes as `view_scene` does.
- **Building scenes.** `place_tokens` takes `scene` (a world scene id), `level` (a level id; the scene's initial level
  by default) and `groups`. Each group places `count` tokens (default 1) of one `actor`, a world or compendium uuid; a
  compendium actor is imported into the world once, at the root, and reused by later calls; before any import, every
  compendium actor of the call is judged as a `create_documents` `fromUuids` copy of it would be, and a refusal of any
  of them (for example an image held as a data URI while `allowFileUpload` is closed) imports nothing and places no
  token. `at` (a point in scene pixels) spreads the tokens to the nearest free grid spaces around it, ring by ring (at
  most 12 rings after the point's own space), on square, hex and gridless scenes. A space is free when no token covers
  it (on a square grid a token covers the block of spaces of its width and height; on a hex grid it covers exactly the
  spaces Foundry gives a token of its width, height and shape), and reachable when the straight line from `at` to its
  centre crosses no wall on that level that blocks movement: closed, locked and secret doors block, open doors do not,
  and a one-way wall blocks only from its blocking side. So a token behind a corner can be skipped even when a path
  exists; tokens that find no space are reported as `skipped` with a `reason`. `positions` sets exact top-left points
  instead, one per token. A group can also set `hidden` (hidden until revealed), `conditions` (status ids of
  `CONFIG.statusEffects`), `values` (actor data paths with JSON text values, written into each unlinked token; for
  linked tokens it is `ARGS_INVALID`: change the actor with `update_documents`), `name` (`Goblin {n}` numbers the
  group's tokens from 1) and `combat: true`, which adds the tokens to the scene's active combat, else the first combat
  linked to the scene, else a new one, and never rolls initiative, starts or activates it. The result lists, per group,
  `placed` and each token's `id` and view number `label`; when another module stopped a condition or a combat entry of a
  placed token, it adds `failed` and the first 10 `failures` (`token`, `code`, `message`). A condition that may replace
  another one of a linked token (see Write permissions) is left off and reported the same way, unless the actor's change
  permission is Always allow; so is, in the token and condition tools, a condition that a later one of the same call
  replaced. `edit_tokens` takes `scene`, `level`, and `tokens` (ids or view numbers such as `t3`) or `filter` (`name` as
  exact text or `/pattern/i`, `actor` uuid, `hidden`), then any of `move` (`at` to spread with the same rules,
  `positions`, or `level` to change the level), `hidden`, `conditions` (`on` and `off` lists), `values`, `name`,
  `combat` (`add` or `remove`) and `reason`. It asks once for the whole call and returns `changed`, with the same
  `failed` and `failures` when any token failed, a condition or combat entry another module stopped included.
  `edit_conditions` takes `actors` (uuids of actors, or of tokens on any scene, whose actor it changes: a linked token's
  world actor, an unlinked token's own actor), `conditions` (`on` and `off` lists) and `reason`, and needs no scene. It
  turns conditions on and off through the same toggle, write permissions and single approval as `edit_tokens`, refuses
  an actor or token in a compendium, and returns `changed` with the same `failed` and `failures`, each failure keyed
  `actor` (the actor or token uuid). `place_tiles` takes `scene`,
  `level` and `tiles`: `src` (an image path in the Foundry data, or an address of a bucket on the world's S3 storage;
  any other address is `ARGS_INVALID`, refused before anything loads it); `at` with `anchor` (`center`, the default, or
  `topLeft`), or `next` (`tile`, an id or view number such as `i2`, and `side`) to place it edge to edge against an
  unrotated tile; at most one size form (`spaces`: the width in spaces, aspect kept; `pixelsPerSpace`: the image pixels
  that make one space; or `width` and `height` in pixels; with none the image keeps its natural size); `rotation`;
  `hidden`; and `layer` (`ground`, the default, at the level's base, or `overhead` at the level's top with `occlusion`
  `fade`, the default, `radial`, `vision` or `none`). The image's size is read by loading it: a missing file is
  `FILE_NOT_FOUND`, one that does not load `IMAGE_UNREADABLE`. It returns each tile's `id` and `label`. Placing only
  creates, so neither placing tool asks.
- **Changing every match.** `update_matching` takes the search arguments of `search_documents` (`documentName`, `type`,
  `query`, `filters`, `pack`, `parentUuid`, `parentType`, `sort`; no cursor or fields), `changes` (each a `path` with
  the `update_documents` path rules, an `op` `=` (the default), `+=` or `*=`, and a JSON text `value`; `+=` and `*=`
  need a finite number), `dryRun`, `reason` and `timeoutMs`. More than 1,000 matches is `MATCH_LIMIT` with the count, in
  a dry run too: narrow the filters. A dry run returns `count` and the first 10 `names` and asks nothing. A real run
  asks once with the count, the changes and the filters, searches again after the answer and refuses a different set of
  matches with `APPROVAL_STALE`, then writes every match through the `update_documents` checks, one parent at a time and
  not atomically. It returns `changed`, `rows` (each match's uuid and the paths that changed) and, when any failed,
  `failed` and the first 10 `failures`. When that result is over its 4,000-byte budget, `changed`, `failed` and
  `failures` stay in the result and only `rows` is put behind a handle (`{ handle, bytes, summary }`), read with
  `read_handle`; in the rare case that the failures alone are over the budget, the whole result, counts included, goes
  behind one handle. The write log still names every changed document. `+=` or `*=` on a missing or non-number value
  fails that document only. A match in a locked pack is `PACK_LOCKED`. Back the matches up with `backup_documents`
  before a real run, and pass `timeoutMs` for a large edit (8 s by default). The approval detail (the count, the changes
  and the filters) is shown whole, however long. When it is longer than 500 characters and the GM was asked, the result
  starts with `warnings`: the GM was shown a long change, so ask the GM whether to make such changes in smaller batches.
  A dry run of the same call gives that warning in advance.
- **Expiry.** A session expires after 30 minutes without a request that carries its id (an open event stream alone does
  not count); the idle sweep runs once per minute. There is no cap on sessions: past 32 open sessions each new one
  writes the sidecar log line `MCP session <id> opened: <n> sessions are open, more than the 32 recommended`. Ending a
  session releases the result handles it owns. One client may open several sessions over its life (measured).
- **Request limits.** A request body over 1,048,576 bytes, the most the sidecar reads into memory for one request, gets
  `413`; a request whose headers or body take longer than 10 s and 15 s gets `408`; a connection that sends no request
  for 30 s is closed (one with a request in flight, such as an open event stream, is not); at most 128 connections are
  served at once (a connection closed for that limit writes a throttled log line). An unknown session id is answered
  `404` before any body is read. A refused request is answered with `Connection: close` once the rest of its body (up to
  8 MiB) has been read and discarded, so the client sees the status instead of a reset connection.

## Document backups

Four tools run in the sidecar and save Foundry documents to files and put them back. The documents travel between the
GM's browser and the sidecar in pieces of at most 512,000 bytes and never pass through the agent's context. The
user-facing skill tells the agent to make or offer a backup before a bulk update, a replace, a delete or a macro that
changes documents.

- **`backup_documents`** takes exactly one of `uuids` (one or more; an embedded document's uuid backs up its parent
  document), `folderUuid` (a Folder, its subfolders and everything in them), `documentName` (every world document of
  that type and its Folders) or `pack` (a compendium pack and its Folders), plus optional `folder`, `note` (no control
  characters, at most 837 bytes as JSON text, the room the fixed 2,048-byte header line leaves), `dryRun` (measure only;
  nothing is written) and `timeoutMs` (1 to 2,147,481,647 ms, default 120,000). It returns `{ file, folder, documents,
  bytes }` (`folder` is `default`, `setting` or `named`), plus `unreadable` (selected documents that could not be read)
  and `parents` when above 0; a dry run returns `{ dryRun: true, folder, documents, bytes }` with no `file`. A backup
  has no document or byte cap: past 10,000 documents, 64,000,000 bytes, 200 uuids, a 300,000 ms `timeoutMs` or a
  200-byte note the sidecar writes one warning line per measure (`restore_backup` warns the same way); `User` and
  `Setting` documents are refused, because the export drops passwords and redacts setting values. A document that cannot
  be exported whole is counted as unreadable, never written cut.
- **`list_backups`** takes `folder` and `limit` (1 or more, default 10; past 50 a warning line) and returns the newest
  backups as `[file, created, documents, note]` rows with the `total` count (and `invalid` for files that fail the
  checks, `unread` for files the listing's 1,000 header reads did not reach).
- **`restore_backup`** takes `file`, `folder`, `uuids` (restore only these), `dryRun` (plan only) and `timeoutMs`.
- **`delete_backup`** takes `file` and `folder` and moves the file to the recycle bin.

**Where backups go.** With no `folder`, a backup goes to the GM's **Backup folder** setting when it is set (an absolute
path to a folder that exists) and otherwise to the default folder `<data folder>/backups/` in Wiretap's data folder
(`<user data>/Wiretap`, see Install and quick start), created on first use. A `folder` argument must be an absolute path
to a folder that exists; naming any folder other than those two needs the `allowBackupAnyFolder` gate. A folder inside
`<user data>/Data` is refused, because Foundry serves that folder to every visitor. Symbolic links (and Windows
junctions) are refused for the folder and the file. The sidecar names every file
(`<UTC time>-<8 random characters>.wtbackup.jsonl`), creates it exclusively so no file is ever overwritten, and opens,
restores or deletes only a file of that name whose header checks out. `list_backups` and `delete_backup` work with no GM
connected, on the default folder only; a backup and a restore need a GM's browser. One backup or restore runs at a time
(`BACKUP_BUSY`).

**What a backup holds.** A JSON Lines file: a header (world, Foundry and system versions, note, counts), then one line
per document with its stored data, Folders first, parent before child. It is redacted like every read (no `User`
password, no secret-named keys in flags); a restore copies the live value of each left-out secret back, and counts in
`secretLost` the documents where none exists any more.

**Restoring.** A restore is refused for a backup of another world. It is **not atomic**: documents are applied one by
one in file order, and each runs Foundry's hooks and the game system's side effects, which are not reverted; a restore
stopped by its time limit or a disconnect is partly applied. Each document goes through the write guard exactly as the
write tools would: a document that still exists is replaced (a change of its area, and also a delete when embedded
documents were added since, because they are removed; `allowOwnershipWrites` when its ownership differs), and a deleted
one is created again with its id (`allowOwnershipWrites`, as for `create_documents` with that ownership).
`restore_backup` takes an optional `reason`, shown to whoever approves. A replaced document gets back its own ownership
and that of its first-level embedded documents; deeper embedded documents (for example the Items in a token's
ActorDelta) come back with default ownership. A compendium target needs an unlocked pack. A document that fails (a
closed gate, a permission set to Always deny, a denied approval, a pack or type that no longer exists, invalid data) is
reported in its row and does not stop the others. `dryRun` runs every check with the gates and the Always deny
permissions of a real run, never asks the GM, and writes nothing. The result counts `replaced`, `created`, `skipped`,
`failed` and `secretLost`, shows up to 20 rows (failures first) and lists `differences` when the Foundry or system
version differs from the backup's.

**Recycle bin only.** Wiretap never deletes a file permanently: `delete_backup`, and a partial file left by a failed
backup, go through the recycle bin (the `trash` package). If the recycle bin refuses, the file stays. `delete_backup`
then fails with `TRASH_FAILED` naming the file. A failed backup keeps its own error code (for example
`BACKUP_INCOMPLETE` or `ENDPOINT_GONE`); when the recycle bin refuses its partial file, the message ends by naming
that file, as the sidecar log does.
Limit, per the `trash` README: a sidecar running as the Windows
SYSTEM account (or another service account) sends files to that account's recycle bin, not the signed-in user's.

**Whole-world backups** are not made by these tools: make one on Foundry's setup screen with the world shut down.

## Agent-saved scripts

An agent that sends the same Foundry code more than once can save it as a Wiretap tool of its own and call that tool by
name later: one short call instead of the code each time. Two tools run in the sidecar, like the backup tools, and are
listed in every session:

- **`save_script`** takes `name` (the short name, 1 to 43 characters of lowercase `a-z`, `0-9`, `_` and
  `-`), `description` (at most 240 characters), `inputSchema` (a JSON Schema object for the
  arguments, under the rules of Wiretap's own tools), `code` (the body of an async function of `ctx` and `args`, as
  for a shipped script), `requires` (`api` or `dom`), `mutates`, and optionally `gate` (a gate each call must
  also pass) and `budgetBytes` (the result budget, 1 to 16,000; default 8,000). It saves the code as the tool
  `agent__<name>` (at most 50 characters in all) and acks `{"ok":true,"name":"agent__<name>","version":<n>}`.
  Versions count from 1 per name: saving a name again, even with the same code, adds the next version and disables the
  older ones, so one version of a name is enabled at a time.
- **`disable_script`** takes `name` (the short name) and turns off the enabled version of `agent__<name>`, which
  leaves every session; it acks `{"ok":true,"name":"agent__<name>","disabled":<n>}`. There is no re-enable, edit or
  delete tool: saving the code again makes a new, enabled version, and nothing is ever removed from the store.

Both need a connected GM client (`NO_ENDPOINT` otherwise), and each change sends `tools/list_changed` to every
session whose tool list it changes.
Every ack and every error text of the two tools is at most 256 bytes, and none holds the code or its hash.

**Calling a saved tool.** A saved tool is listed in every session whose endpoint can run its `requires` (a `dom` script
on a DOM-capable `agent` endpoint, else on a human GM tab), whatever the gates say, with `readOnlyHint` the inverse of
`mutates`. On a call the sidecar validates the arguments against the saved schema, reads the enabled version from its
store, checks the code against its hash and sends the code, hash and definition to the routed GM client with the
`runAgentScript` operation; no client keeps a copy. That client checks `allowAgentScripts` in its own settings, checks
the hash again and compiles the code, then runs it in the same runtime as every script: the script's own `gate`,
argument validation again, the 8 s limit (or `timeoutMs` when the saved schema declares it), the limit of 8 scripts at
once (shared with every other script) and the result's wire limit; the result passes the sidecar's result enforcer with
the script's `budgetBytes`. A disabled or replaced version is never sent (`TOOL_GONE`: list the tools again); a call
already sent finishes. Saving does not compile the code: code that does not compile is answered at its first call with
the fixed text `AGENT_SCRIPT_INVALID: The saved code does not compile; save a corrected version.`. An error the code
throws while it runs reaches the agent as the engine's own message, cut to the error-text limit as for any script, and
that message may name an identifier of the code; the stored code itself is never returned in a result, an error or a log
line.

**The gate.** `allowAgentScripts` (world scope, GM only, off by default) allows saving, judged on the gate state the
routed GM client reported to the sidecar, and running, judged by the GM client that runs the script from its own
settings. Turning a script off with `disable_script` needs no gate, because turning code off is the safe direction.

**Permission model.** Measured here (integration test): the sidecar lists `save_script` with
`_meta["anthropic/requiresUserInteraction"]: true`. Documented by Claude Code, not tested in this project: Claude Code
shows the permission prompt of such a tool on every call, in every mode, and an allow rule does not skip it (see
[Asking the human before `delete_pack`](#mcp-sessions-and-registered-tools)), so the human sees and approves the code of
every save. Calls of saved tools follow the permission rules that match their names, like any MCP tool. Example `ask`
rules in `.claude/settings.json`:

```json
{
   "permissions": {
      "ask": [
         "mcp__wiretap__save_script",
         "mcp__wiretap__agent__*"
      ]
   }
}
```

Claude Code's [permissions page](https://code.claude.com/docs/en/permissions) (section "Tool name wildcards") says:
"Allow rules accept tool-name globs only after a literal `mcp__<server>__` prefix ... `mcp__github__get_*` matches its
`get_` tools." `mcp__wiretap__agent__*` is that form, and it works: in Claude Code 2.1.332 (`claude -p` with a test
MCP server named `wiretap` and `mcp__wiretap` allowed), the ask rule `mcp__wiretap__agent__*` stopped a call of
`agent__echo` for permission while `plain_echo` ran, the full name `mcp__wiretap__agent__echo` did the same, and with
no ask rule both ran. `mcp__wiretap__*` asks before every Wiretap tool.

**Residual risks.**

- Only calls that pass through that Claude Code instance are checked: a local process or another MCP client can save
  code, unprompted, while the gate is on.
- A saved script runs with GM authority: its code can do anything the GM's browser can, including changing a gate or
  saving more scripts (see the known limit in [Settings and risk gates](#settings-and-risk-gates)).
- The hash lives in the same file as the code, so it catches a change that did not come through `save_script`, such
  as a hand edit or a torn write, not a local process that rewrites both.

**The store.** The scripts live only in the sidecar file `<data folder>/agent-scripts.json` in Wiretap's data folder
(`<user data>/Wiretap`, see Install and quick start), at mode 0o600 when it is created. Symbolic links and Windows
junctions are refused for the data folder and the file, and the file is rewritten whole on every save and disable. Code
over 8,000 bytes of UTF-8 (a character outside ASCII counts 2 to 4 bytes), and a save that makes the file pass 1,000,000
bytes, are saved with a warning in the save's answer and a sidecar log line; nothing is refused for size. Disabled
versions stay in the file. The store also refuses to write when its file changed on disk since it loaded (a file moved
away, a hand edit, or another sidecar on the same data folder): every save and disable is then refused with
`AGENT_SCRIPTS_WRITE_FAILED` until a restart reloads the file.

**When the store is full.** The GM stops the sidecar, moves `<data folder>/agent-scripts.json` to the recycle bin by
hand and starts the sidecar again; the next start has an empty store, and every saved tool is gone. Wiretap never
removes the file or an entry itself.

**An unusable file.** When the file is a symbolic link, cannot be read, is not JSON, has another shape, or holds a
malformed entry, an entry whose code does not match its hash, a repeated version or two enabled versions of one name,
the sidecar writes one log line, lists no saved tool, refuses every save and disable (`AGENT_SCRIPTS_UNUSABLE`) and
never rewrites the file; the same procedure starts an empty store. A write that fails partway leaves a cut-short file,
which the next start finds unusable. An enabled version that the current definition rules refuse is only left unlisted,
with one log line; the rest of the store stays usable.

**The `agent__` prefix.** The prefix belongs to agent-saved scripts: a plugin tool whose full name starts with
`agent__` (a module whose id is `agent`) is refused, in the browser and again by the sidecar, so no plugin tool can
take a saved tool's name.

## Wiretap skill for Claude Code

`skills/wiretap/SKILL.md` is a short user-facing skill that tells an agent which Wiretap tools exist (all 34 built-in
tools: `mcp__wiretap__list_document_types`, `mcp__wiretap__get_document`, `mcp__wiretap__search_documents`,
`mcp__wiretap__describe_schema`, `mcp__wiretap__create_documents`, `mcp__wiretap__update_documents`,
`mcp__wiretap__delete_documents`, `mcp__wiretap__replace_document`, `mcp__wiretap__batch`, `mcp__wiretap__open_sheet`,
`mcp__wiretap__close_sheet`, `mcp__wiretap__roll`, `mcp__wiretap__draw_table`, `mcp__wiretap__execute_macro`,
`mcp__wiretap__create_pack`, `mcp__wiretap__delete_pack`, `mcp__wiretap__browse_files`, `mcp__wiretap__find_files`,
`mcp__wiretap__view_scene`, `mcp__wiretap__inspect_element`, `mcp__wiretap__reset_fog`, `mcp__wiretap__place_tokens`,
`mcp__wiretap__edit_tokens`, `mcp__wiretap__edit_conditions`, `mcp__wiretap__place_tiles`,
`mcp__wiretap__update_matching`, `mcp__wiretap__backup_documents`, `mcp__wiretap__list_backups`,
`mcp__wiretap__restore_backup`, `mcp__wiretap__delete_backup`, `mcp__wiretap__save_script`,
`mcp__wiretap__disable_script`, `mcp__wiretap__read_handle`, `mcp__wiretap__read_skill`) and how to use them, including
when to make or offer a backup. Its `skills/wiretap/reference.md` holds the details that do not fit the main file (what
deleting a pack and a restore's dry run do, and the ownership a restore gives nested embedded documents); the main file
points to it. Wiretap delivers both files to agents itself, the same way as the guide skills of add-on modules (see
[Guide skills](#guide-skills)):

- **A `claude` that Wiretap's terminal launches** gets the skill as a file. When Wiretap wires its MCP config into the
  launch, it also adds `--add-dir "<data folder>/skills-<mcpPort>"`, a folder in Wiretap's data folder
  (`<user data>/Wiretap`, see Install and quick start), and Claude Code loads every skill under that folder's
  `.claude/skills/`. The folder exists only while the sidecar runs in `full` mode with an MCP port.
- **Every MCP agent** can read it with `mcp__wiretap__read_skill`: with no arguments the tool lists the skills by name
  and description; `name` reads one skill's `SKILL.md`, and `name` with `file` reads another of its files.

A `claude` that Wiretap does not launch and that cannot use the tool can still get the skill by hand: copy the
`skills/wiretap` directory into the `.claude/skills/` directory of the project that runs `claude` (a skill for one
project), or into `~/.claude/skills/` (a skill for every project), so that the file is
`.claude/skills/wiretap/SKILL.md`, then start a new `claude` session. A symbolic link to the directory works the same
way where your system allows one (`ln -s <module>/skills/wiretap <target>/wiretap`; on Windows `mklink /D` needs a
console with symbolic-link rights). The skill names only tools that exist; a test (`tests/unit/shippedSkill.test.js`
and the context-budget test) fails when it names one that does not.

## Plugin tools (for module authors)

Another Foundry module can give the agent its own tools. A **plugin tool** is a routine your module registers through
Wiretap's client API; Wiretap lists it to the agent beside its own tools, as `<moduleId>__<name>`, and runs it in the
GM's browser like any Wiretap tool. The GM decides which modules' tools the agent sees: a plugin tool is listed and
callable only while your module id is in the world setting `allowedPluginModules` (comma-separated module ids, empty by
default). A tool of a module that is not listed is left out of the agent's tool list; a call that still reaches it (for
example one sent just after the GM removed the module) is refused with `GATE_DENIED` by the sidecar and again by the
browser that would run it. A change of the setting updates the tool list without a reload.

**A complete minimal example.** Your module needs no import from Wiretap; the API arrives with the hook:

```js
Hooks.once('wiretap.registerTools', (api) => {
   if (api.apiVersion !== 1) {
      console.warn('my-module | unsupported Wiretap plugin API version', api.apiVersion);
      return;
   }
   const outcome = api.registerTool({
      moduleId: 'my-module',
      name: 'count_actors',
      version: '1.0.0',
      description: 'Count the world actors of one type. Pass type (an Actor type); returns { type, count }.',
      inputSchema: {
         type: 'object',
         properties: { type: { type: 'string', maxLength: 64 } },
         required: ['type'],
         additionalProperties: false,
      },
      mutates: false,
      requires: 'api',
      handler: async (args, ctx) => {
         return {
            type: args.type,
            count: game.actors.filter((actor) => actor.type === args.type).length,
         };
      },
   });
   if (!outcome.ok) {
      console.warn('my-module | Wiretap refused count_actors:', outcome.reason);
   }
});
```

`registerTool` returns `{ ok: true, name }` with the registered name (here `my-module__count_actors`) or
`{ ok: false, reason }` with a reason that says what to change. It never throws. In Claude Code the agent sees it as
`mcp__wiretap__<moduleId>__<name>`.

**When to register.** Wiretap fires `wiretap.registerTools` once, from its own `ready` hook, on every client, and that
call is the only way the API reaches your module (`game.modules.get('wiretap').api` does not hold it). Add the listener
while your module's code runs: at the top level of your entry script, as the example does, or in your `init` or `setup`
hook. Foundry runs every module's code and calls `init` and `setup` before `ready`, so such a listener is in place
whether your module loads before or after Wiretap. A listener added inside your own `ready` hook misses the call
whenever Wiretap's `ready` hook runs first: your module then gets no API and no error. On a GM client the hook fires
after Wiretap's own tools are registered. To register later in the session, keep the `api` object the hook passed you
and call `api.registerTool` on it: each accepted tool is sent to the sidecar and every agent session gets a tool-list
change. Registration works on every client, so your module needs no role check, but only GM clients connect to the
sidecar, so only the tools of a GM's browser reach the agent. There is no unregister call: a disabled module's tools
disappear after the next reload.

**Naming.** You pass the short `name`; Wiretap registers `<moduleId>__<name>`. `moduleId` is your module's id from
`module.json`, exactly as Foundry accepts it: one or more of `A-Z`, `a-z`, `0-9`, `_` and `-` (no dots or spaces),
matched exactly, so `MyMod` and `mymod` are different modules. It must name a module that is active in this world.
The short name uses the same characters, without the `<moduleId>__` prefix. The whole name may be at most 50
characters: Claude Code lists each tool as `mcp__wiretap__<name>`, and the Anthropic API accepts tool names of at most
64 characters. A name another tool already has is refused, so the first registration of a name wins. A full name that
starts with `agent__` (a module whose id is `agent`) is refused: that prefix is reserved for agent-saved scripts.

**The fields.**

- `moduleId`
  - Required: yes
  - Meaning: Your module's id; the module must be active
- `name`
  - Required: yes
  - Meaning: The short tool name
- `version`
  - Required: yes
  - Meaning: A non-empty string; one that is not semver-like (`1.0.0`) or is over 32 characters draws a warning
- `description`
  - Required: yes
  - Meaning: One line of text, no control characters; over 160 characters draws a warning, over 240 another
- `inputSchema`
  - Required: yes
  - Meaning: A JSON Schema object of the supported subset (below)
- `handler`
  - Required: yes
  - Meaning: `(args, ctx) => result`, sync or async; `args` are the validated arguments
- `mutates`
  - Required: yes
  - Meaning: `true` or `false`: whether a call can change the world; listed as `readOnlyHint`, never defaulted
- `requires`
  - Required: yes
  - Meaning: `'api'` (any GM client) or `'dom'` (a DOM-capable agent endpoint first, else a GM's tab, see [Bridge
    routing](#bridge-routing-and-identify-protocol-v7))
- `result`
  - Required: no
  - Meaning: `{ budgetBytes }`: the most bytes returned inline; default `{ budgetBytes: 2000 }`, at most 16,000 applied
- `gate`
  - Required: no
  - Meaning: A risk gate every call also needs, for example `allowUserWrites`; any gate of [Settings and risk
    gates](#settings-and-risk-gates) except `allowedPluginModules`
- `handleArgs`
  - Required: no
  - Meaning: Names of text arguments (or lists of texts) that may be given as `handle:<id>` of a stored result; more
    than 4 draws a warning
- `strictNested`
  - Required: no
  - Meaning: Only `true`: nested objects also refuse undeclared keys
- `requiresUserInteraction`
  - Required: no
  - Meaning: Only `true`: Claude Code asks the human before every call
- `destructive`
  - Required: no
  - Meaning: Only `false`, and only with `mutates: true`: the tool never deletes or overwrites existing content; listed
    as `destructiveHint: false` beside `readOnlyHint: false` (a hint for MCP clients; no gate or approval reads it)

The supported `inputSchema` subset is a root `object` whose properties are `string` (`enum`, `minLength`,
`maxLength`), `number` and `integer` (`minimum`, `maximum`), `boolean`, `array` (`items`, `minItems`,
`maxItems`) or nested `object` (`properties`, `required`, `additionalProperties: false`), each with an optional
one-line `description`. Property names match `[A-Za-z_][A-Za-z0-9_]{0,63}`. The sidecar checks every call's arguments
against it before the call is sent, and the browser checks them again before your handler runs.

**What the handler gets.** `ctx` is frozen and holds `core` (Wiretap's document operations: `createDocuments`,
`updateDocuments`, `deleteDocuments`, `replaceDocument`, `batchDocuments`, `documentTypes`, `readDocument`,
`searchDocuments`, `describeSchema`, `resetFog`, the scene building and bulk edit operations `placeTokens`,
`editTokens`, `placeTiles` and `updateMatching` (each takes the arguments of the tool of the same name), and the scene
view `viewScene` and `viewNumbers`, below), `shape` (`compact`, `project`, `paths`, `ack`: result shaping), `signal`
(aborts when the call times out; stop long work on it), `log` (writes one line to Wiretap's log; never throws) and, for
`requires: 'dom'` only, `dom` (`{ document }`). `ctx.core` runs the same code as Wiretap's own tools, so every risk gate
and the write guard apply inside it: a plugin tool cannot write a User, a setting or macro code through `ctx.core`
unless the GM opened that gate. A handler that runs longer than 8 s fails with `SCRIPT_TIMEOUT`; a thrown error reaches
the agent as `OP_FAILED` with its message (at most 256 bytes). A result must serialize to JSON within 900,000 bytes.

**Two gates.** Every call of a plugin tool needs `allowedPluginModules` to list its module. A tool that declares
`gate` needs that gate open too. The sidecar judges both on the endpoint it picked before it sends the call, and the
browser judges both again from its own world settings.

**The three groups of checks.** A tool past a size guideline below, a plugin tool or one of Wiretap's own, is accepted,
and Wiretap writes one warning line to the browser console (`Wiretap | script registry warning for "<name>": <text>`)
and to the sidecar log (`Wiretap sidecar | registry warning for tool "<name>": <text>`). A rule the tool needs to work
refuses every tool.

1. **Best practice (a warning for every tool).** `<n>` is the measured value:
   - `description is <n> characters, over the 240-character guideline`, or below that
     `description is <n> characters, over the 160-character target`: the description is paid for in the agent's
     context; shorten it.
   - `result.budgetBytes is <n>, over the 16000-byte result cap; the cap applies`: a larger result becomes a handle
     (below); declare at most 16,000.
   - `listed definition is <n> bytes, over the 800-byte guideline`: name, description and schema as listed; shorten
     the description, drop schema descriptions or split the tool.
   - `version is <n> characters, over the 32-character best practice` and
     `version is not semver-like (MAJOR.MINOR.PATCH, for example 1.0.0)`.
   - `handleArgs lists <n> names, over the 4-name best practice`.
   - Schema guidelines, at most one line each, carrying the largest value measured:
     `schema nests objects and arrays <n> levels deep, over the 4-level guideline` (the root is level 1);
     `schema has <n> nodes, over the 64-node guideline`;
     `an object schema has <n> properties, over the 32-property guideline`;
     `an enum has <n> values, over the 32-value guideline`;
     `an enum value is <n> characters, over the 64-character guideline`;
     `a length or item bound is <n>, over the 100000 guideline`;
     `an array schema declares no maxItems; the guideline is a maxItems of at most 1000`;
     `an array schema allows <n> items, over the 1000-item guideline`;
     `a schema description is <n> characters, over the 240-character guideline`;
     `schema nests <n> levels deep, over the 32-level server guideline`;
     `schema expands to <n> nodes, over the 60000-node server guideline` (a reused object counts every time it appears).
     Flatten, split or bound the schema.
2. **Needed to work (refused, `ok: false`).** The reasons an author can get, and what to change:
   - `moduleId must be your module's id from module.json: one or more of A-Z, a-z, 0-9, _ and - (no dots or spaces)`:
     pass the `id` of your `module.json`.
   - `moduleId "<id>" is not an active module in this world: pass your own module's id and enable the module`.
   - `name already starts with "<moduleId>__"; pass only the short name, Wiretap adds the prefix`, and
     `name is your tool's short name: one or more of A-Z, a-z, 0-9, _ and -; Wiretap adds "<moduleId>__" itself`.
   - `name is <n> characters; Claude Code lists it as mcp__wiretap__<name> and the API accepts at most 64, so
     <moduleId>__<tool> may be at most 50 characters`: shorten the short name.
   - `name "<name>" is already registered: choose another tool name`.
   - `name starts with "agent__", which is reserved for agent-saved scripts`: a module whose id is `agent` cannot
     register tools.
   - `registerTool takes one object: { moduleId, name, version, description, inputSchema, handler, mutates, requires }`.
   - Field rules: `version must be a non-empty string`, `description must be one line of text, not empty`,
     `inputSchema must be an object`, `result must be an object with budgetBytes`,
     `result.budgetBytes must be a positive integer`, `requires must be one of none, api, dom` (and
     `requires none scripts run on the sidecar; a client cannot register them`),
     `mutates must be declared as true or false`, `handler must be a function`,
     `gate must be a registered risk gate other than allowedPluginModules`, `strictNested may only be true`,
     `requiresUserInteraction may only be true`, `destructive may only be false`,
     `destructive: false needs mutates: true`, and the `handleArgs` rules (each name once, a declared text or list of
     texts).
   - `inputSchema: <reason>`: a keyword the converter does not support (`$ref`, `anyOf` and the other combinators,
     `pattern`, `format`, `default`, `const` or an unknown keyword), a bound that is not a non-negative integer, an
     enum that is not a non-empty list of strings, or a property name outside the pattern above. Rewrite that part of
     the schema.
3. **Server protection (the same for every tool).** A schema whose walk expands past 1,000,000 nodes, one that contains
   itself, or one that nests objects and arrays past 256 values (127 object levels) is refused for that tool only, so it
   cannot stop the browser or the sidecar. The browser sends its whole tool list in one Socket.IO message the sidecar
   accepts up to 1,000,000 bytes; when the list would pass 900,000 bytes, plugin tools are left out, largest first, each
   with the console line `Wiretap | registry push left out plugin tool "<name>": ...`; Wiretap's own tools are never
   left out. The sidecar applies at most 2 tool-list pushes per second from one browser, the handle store and the MCP
   request limits apply as for every tool.

**Drawing on a scene view.** `ctx.core.viewScene(args, { draw })` draws the same picture as `view_scene` (its `args` are
that tool's arguments) and calls your `draw(context2d, transform)` above the overlays and below the lattice: `context2d`
is the view's 2D canvas context, `transform.toImage(x, y)` maps a scene point to image pixels, `transform.region` is the
region shown and `transform.scale` the image pixels per scene pixel. `draw` may be async and may run more than once
(each time smaller, to keep the image within its size bound), so draw from your arguments and the transform only. The
call resolves to the view's text and PNG; return it as your tool's result. A tool that calls it must declare `requires:
'dom'`. `ctx.core.viewNumbers(scene, level, kind)` returns the `{ label, id }` list a view numbers that kind (`walls`,
`tokens`, `tiles` or `lights`) with, so your tool can accept the same numbers. The example plugin's `spell_area` draws a
spell's area this way.

**Asking the GM about a change that is not a document.** `await ctx.core.approveChange({ area, action, items, reason,
detail, dryRun })` (Wiretap 1.0.0 or later) asks for approval of a change to your module's own data, such as a stored
preset, under the write permission settings, the way a document write is asked. `area` is `world`, `maps` or
`compendiums` and `action` `change` or `delete`: together they name the setting that judges the change (`world` and
`change` is **World changes**). `items` is a list of at least one `{ label, type }` whose text is not blank (text that
is blank once hidden characters and control characters are cleaned out for the question is refused with `ARGS_INVALID`,
and nothing is asked): `label` is what changes as the GM reads it, `type` the kind of thing (shown where a write shows
the document class); items of your module that share a label count once. `reason` (at most 500 characters) and `detail`
(one line describing the change, shown whole however long) are shown with the question. Under **Always allow** the call
resolves at once; under **Always deny** it throws `GATE_DENIED` naming the setting; under **Ask** the GM gets the
approval window (on an agent browser, the person in the MCP client gets the same question), listing the items. **Approve
this request** resolves the call; **Approve for this turn** also grants that area and action to the agent's connection
for the turn, for your module only: your module's later questions of the same area and action in the turn are not asked
again, but document writes and other modules' questions still are, and a turn grant given to a document write does not
cover your question; **Deny** throws `APPROVAL_DENIED`. `dryRun: true` asks nothing, but Always deny still refuses. The
call writes nothing: make your own write after it resolves, and call `ctx.core.stopIfCancelled()` right before that
write, which throws `APPROVAL_DENIED` when the agent's call was cancelled meanwhile, so nothing is written after the
agent was told the call failed. The codes are `ARGS_INVALID` (bad params), `GATE_DENIED`, `APPROVAL_DENIED` and
`APPROVAL_STALE` (the permission setting changed while the GM was asked; call again); let them pass through your handler
unchanged. The add-on wiretap-lumen saves its light presets this way.

**Browser-to-browser queries.** `api.registerQuery({ moduleId, name, handler })` registers a Foundry user query
`wiretap.<moduleId>__<name>` in `CONFIG.queries` behind the GM check that every Wiretap query has: a sender who is not a
GM, or a query with no sender, is answered `{ ok: false, code: 'QUERY_DENIED', message }` and your handler never runs.
It returns `{ ok: true, name }` or `{ ok: false, reason }` and never throws: `moduleId` follows the tool rules (an
active module), `name` uses the same characters without the prefix, a name already in `CONFIG.queries` is refused, and
`handler(data, context)` must be a function. Register it on every client, because the receiving client judges a query.

**Large results become handles.** A result over the tool's `result.budgetBytes` (at most 16,000 bytes) is not sent
inline: the sidecar stores it and the agent gets `{handle, bytes, summary}`, which it reads in pieces with
`mcp__wiretap__read_handle` (see [Large results and handles](#large-results-and-handles)). Return a small result by
default and let an argument ask for more.

**Descriptions that stand alone.** The agent must be able to find and use your tool from its name and description
alone: say what the tool does, what to pass and what it returns, in one line within 160 characters, and give the
arguments names that say what they hold. The example's `create_spell` reads "Create a spell Item from parsed spell
text. Required: name, itemType (the spell Item type), text."

**Context cost.** Every listed tool costs context in every session. Claude Code defers MCP tools and lists only their
names at first, about 13 tokens per name (`docs/PLAN.md` §2.6); a client that does not defer tools sends every full
definition (up to about 800 bytes each) with every request. Wiretap sets no cap on the number of tools or their total
size: register the tools your users need, and keep each one small.

**Module identity is not proven.** Every module's code runs in the same browser page with full access, so any module
can register tools under any active module's id. `allowedPluginModules` controls what the agent sees; it is not a wall
between modules. A module listed there runs arbitrary code with GM authority, like a macro.

**Images from plugin tools.** A handler can send pictures beside its result: return `ctx.shape.images(result, [{ data,
mimeType: 'image/png' }])`. Only PNG is accepted, as plain base64 (no `data:` prefix) (an image over 1,000,000
characters draws a warning); the result and its images together must fit 900,000 bytes, or the call fails with
`RESULT_TOO_LARGE`, and an image that is not PNG in plain base64 fails with `IMAGE_LIMIT`. The sidecar passes each image
to the agent as an image item beside the result text, and it logs a warning for more than one image in a result (best
practice is one) or a side over 1,280 pixels. The result text still goes through the usual result budget.

**Example.** `examples/spell-text-plugin/` (not shipped with Wiretap) is a complete module: it registers
`wiretap-example-spells__create_spell` (listed as `mcp__wiretap__wiretap-example-spells__create_spell`), which maps
parsed spell text to Item data through one field table, previews the create with `dryRun` and then creates the Item; it
registers `wiretap-example-spells__spell_card`, which returns a spell Item as a card image (an image result); it
registers `wiretap-example-spells__spell_area`, which draws a spell's area on the scene view; and it registers its guide
skill `skills/wiretap-example-spells/SKILL.md` as `wiretap-example-spells__spells` with `registerSkill`. To try it, copy
the folder into Foundry's `Data/modules/` as `wiretap-example-spells`, enable it in the world and add
`wiretap-example-spells` to `allowedPluginModules`.

### Guide skills

For workflows that need more than a description, your module can ship Claude Code skill folders and register them
from the same hook with `api.registerSkill`. Wiretap delivers each skill the GM allows to every agent the same two ways
as its own skill (see [Wiretap skill for Claude Code](#wiretap-skill-for-claude-code)): as a file for a `claude` its
terminal launches, and through `mcp__wiretap__read_skill` for any MCP agent. A skill names your tools as
`mcp__wiretap__<moduleId>__<tool>` and gives the steps. Write the descriptions first: a tool must still work from its
name and description alone.

```js
Hooks.once('wiretap.registerTools', async (api) => {
   const outcome = await api.registerSkill({
      moduleId: 'my-module',
      name: 'actors',
      files: [
         'skills/actors/SKILL.md',
         'skills/actors/references/fields.md',
      ],
   });
   if (!outcome.ok) {
      console.warn('my-module | Wiretap refused the actors skill:', outcome.reason);
   }
});
```

- **The outcome.** `registerSkill` returns a Promise that never rejects. It resolves `{ ok: true, name }` with the
  registered name `<moduleId>__<name>` (here `my-module__actors`), or `{ ok: false, reason }` with a reason that says
  what to change; each refusal is also written to the browser console. On a GM client Wiretap first reads the files from
  the Foundry server, so the Promise settles after that read. On a client that is not a GM's the module and name are
  checked and the Promise resolves `{ ok: true, name }` with nothing read, because only GM clients connect to the
  sidecar.
- **Names.** `moduleId` and the short `name` follow the same rules and texts as `registerTool` (an active module, no
  `<moduleId>__` prefix, `A-Z`, `a-z`, `0-9`, `_` and `-`). The whole name may be at most 64 characters. A name
  already registered, compared without case, is refused, so the first registration wins.
- **Files.** `files` lists 1 to 32 paths relative to your module folder, `SKILL.md` first. The skill folder is the
  folder of that `SKILL.md`, and every other path must be under it; agents see the paths relative to the skill folder.
  A path is 1 to 8 segments of `A-Z`, `a-z`, `0-9`, `.`, `_` and `-` joined by `/`, at most 160 characters in all
  and 64 a segment, with no segment starting or ending with `.` and no Windows device name. No two paths may be the
  same without case, and no path may be the folder of another. Each file holds at most 262,144 UTF-8 bytes.
- **Frontmatter.** `SKILL.md` starts with a `---` line and ends its frontmatter with a later `---` line. Between them
  it needs exactly one top-level `name:` line and exactly one `description:` line. The description is one non-empty
  line without control characters, at most 1,536 characters (the most Claude Code shows). Neither may open a `>` or
  `|` block or go on to an indented line. Wiretap rewrites the `name:` line to the registered name. Other keys
  are kept as they are.
- **The gate.** `allowedPluginModules` covers skills as it covers tools: a skill of a module the GM has not listed
  reaches no agent, by file or by tool. A change of the setting updates the skill folder and `read_skill` at once.
- **Server checks.** The sidecar checks every skill again with the same rules and logs each refusal
  (`Wiretap sidecar | registry refused skill "<name>": <reason>`). Skills travel in the same Socket.IO message as
  tools; past 900,000 bytes, plugin skills are left out first, largest first, each with the console line
  `Wiretap | registry push left out plugin skill "<name>": ...`. The registrations made during the
  `wiretap.registerTools` hook reach the sidecar in one push.

### Skills that can run commands

A delivered skill is a local Claude Code skill, so it can act on the computer that runs `claude`. Wiretap reads each
add-on skill's `SKILL.md` and holds back every skill that can:

- **Run a shell command when it loads:** a line, frontmatter included, holding `` !`command` `` (at the line start or
  after a space), or opening a fence of three or more backticks or tildes with `!`. Lines are split at every line
  break, a lone carriage return, U+2028 and U+2029 included.
- **Pre-approve tools:** `allowed-tools` in the frontmatter.
- **Add hooks that run commands:** `hooks` in the frontmatter (a description that only mentions hooks counts too, with
  a gentler reason).
- **Hide those keys:** frontmatter YAML syntax Wiretap does not read (a backslash escape, an anchor, alias or tag, a
  flow collection, an explicit `?` key, and the like).

Such a skill is held, not refused: it reaches no agent until the GM allows that exact version (a SHA-256 over its files)
in **Review add-on skills**. When a skill waits for a choice, a notice at startup opens the window on a click, and so
does the button in Wiretap's module settings. Each row shows the skill, its module, every reason with the line that
caused it, and Allow and Block. A changed skill has a new version and is asked again; Block keeps it held. If two GMs on
different computers choose at the same moment, one choice may be lost and need to be made again; a lost Allow leaves the
skill held. The decisions live in the hidden GM-only world setting `wiretap.skillDecisions`. Wiretap's write tools
refuse every write to a `wiretap.` setting, this one included. But any code that runs in a GM's browser can still set
it: an active module's code, or a macro an agent runs through `execute_macro` while `allowMacroExecution` is open.
Wiretap's own `wiretap` skill is never held.

Known limits:

- `@` file references in a skill are not checked. How Claude Code attaches them for a local skill is not described on
  its skills page (Unverified).
- A shipped-route entry (one with no `moduleId`) is not held. The hold does not defend against a local process that
  claims a GM endpoint: it can send its own gate state and decisions, and replace the shipped `wiretap` skill's text.
- An active module's browser code runs with GM authority: it can write the decisions setting, and it can also connect
  to the sidecar itself and push entries, a replacement for the shipped `wiretap` skill's text included. The review
  guards against skill text, not against a module's own code.
- While `allowMacroExecution` is open, an agent can allow its own risky skill. A macro it runs through
  `execute_macro` runs in the GM's browser and can write the decisions setting. Keep that gate closed while a skill
  waits for review.
- The terminal agent can write to the skill folder within its normal edit permissions, and edits there load live.
  In the measured session such an edit was made with no permission prompt
  ([`docs/experiments/2026-11-26-m20-add-dir-results.md`](docs/experiments/2026-11-26-m20-add-dir-results.md), check
  (e)), so a misled agent can plant a skill, hooks included, that skips the review. Wiretap rewrites the folder only
  when the set of skills it delivers changes (a skill is added, changed, removed, allowed or blocked, or a module gate
  changes), when the sidecar restarts, or on the next change after a sync that failed. A GM page reload, a reconnect,
  or a push of the same skills does not rewrite it. Until then, a planted skill folder and an edit to a delivered
  skill's files stay in place.
- Two modules can produce one registered name through `__` (`a` with skill `b__c`, and `a__b` with skill `c`): the
  second is refused and nothing is overwritten.
- Reported, not refused: a lone carriage return, U+2028 or U+2029 inside a header line followed by `name: other` is
  not read as a second name (risky keys after such a break are still caught); an escaped, explicit (`? name`) or alias
  key holds the skill as unread YAML instead of refusing it.
- A skill folder that is itself a symbolic link or junction is left in place and logged, so a held or removed skill
  reached that way stays loadable. Only something outside Wiretap can put one there.
- A removed or held skill goes to the recycle bin inside a folder named `<name>-<random>`; restoring it from there puts
  it back in Wiretap's holding folder, `<data folder>/skills-<mcpPort>-holding/` in Wiretap's data folder
  (`<user data>/Wiretap`, see Install and quick start), not in the skill folder.

## Large results and handles

Every MCP tool result passes through a result enforcer (`server/resultBudget.ts`). A text result of at most 8,000
bytes is returned as is. A larger one is kept in the sidecar's memory and the caller gets `{handle, bytes, summary}`
(at most 256 bytes). Budgets count the raw UTF-8 bytes of the text, not the JSON-escaped bytes of the MCP wire message
(1 KB is 1000 bytes), so a result at the cap can be larger on the wire. `bytes` is the size of the stored text. Only a
result that is a single text item holding JSON is described by its top-level keys, entry counts and `name`/`type`
(keys that collide once shortened to 32 bytes are skipped and counted in `omitted`; keys are listed in JavaScript
property order, integer-like keys first). A result with several items or structured content is stored as the items
joined by newlines and described as `text`.

**Raising the limit.** A tool call may pass `maxBytes` (a positive integer) to change the limit for that call; the limit
applied is at most 16,000 and at most the tool's own budget, and a handle response for a call whose `maxBytes` was
lowered carries `maxBytesLowered` (the limit applied). The MCP SDK strips arguments a tool's input schema does not
declare. `read_handle` declares `maxBytes` (128 to 16,000); any other tool opts in by declaring an optional integer
`maxBytes` in its schema, which adds to that tool's definition size. Without the declaration the 8,000-byte limit
applies.

**Reading a handle.** `read_handle` takes `handle` and optionally `paths` (document paths over the stored JSON, the
grammar of `shared/docPath.js`; any number, with one sidecar warning line past 20), `offset`, `length` and `maxBytes`
(128 to 16,000; the 64 bytes above the window are the footer reserve). Offsets and lengths count UTF-16 units. The first
item is the window text, the second a footer `{offset, length, total}`; the window plus footer stay within `maxBytes`. A
window never ends inside a surrogate pair, an `offset` inside a pair moves back to the pair's first unit (the footer
reports the real offset), and `length: 1` at a pair returns the whole pair. When `maxBytes` is too small for the next
character the call fails with `HANDLE_WINDOW_TOO_SMALL`. A `paths` result is built only as far as one window can reach:
a result longer than the window is cut to it and the footer adds `"truncated": true`. The cut depends on the call's
`maxBytes`, and the cut-off tail is reachable only by narrowing `paths`, not by paging. Each `paths` read parses the
stored text again (nothing is cached); measured on this machine, parse plus 20 wildcard paths took about 17 ms for an 8
MB document of long strings and about 185 ms (parse 26 to 55 ms, resolve 153 to 170 ms) for 7.7 MB of 106,000 small
objects. A read that fails (bad range, bad path, not JSON) does not keep the handle alive.

**Limits.** Handles live only in memory, and nothing is written to disk; a sidecar restart loses them. One stored result
is at most 8,000,000 bytes (a larger one is refused with `HANDLE_TOO_LARGE`) and at most 1,024 handles are held (the
least recently used is evicted beyond that; each store that evicts writes one throttled sidecar log line naming the
bound). Handles are owned by the MCP session that stored them and are released when it ends; eviction is still global,
so one session's large results can evict another's. Inside the 64 MB total each entry is accounted as the larger of its
UTF-8 size and twice its character count, plus 256 bytes of overhead; least recently used entries are evicted first, and
a handle not read for 30 minutes (measured on a monotonic clock) expires. A read of an expired, evicted or unknown
handle gets `HANDLE_NOT_FOUND: Handle not found: it may have expired (1800 s unread) or been evicted (1024 handles and
64000000 bytes are kept).`

**Errors and images.** Error text is capped at 512 bytes. A thrown `BridgeError` passes as `<code>: <message>`; any
other failure, and any result the enforcer cannot read (no `content`, non-string text, unserializable content), becomes
a fixed short error (`Tool failed.` or `Tool returned an invalid result.`) and the real cause is written to the sidecar
log only, with control characters and line breaks replaced by spaces and the text cut to 512 bytes. A result is refused
with `IMAGE_LIMIT` when it carries an image whose `mimeType` is not `image/png`, base64 data that has any character
outside the standard base64 alphabet (whitespace included), or a PNG whose size cannot be read. Any number of images of
any size is accepted: past one image in a result, past 1,000,000 base64 characters and past a 1280 px longest side, the
sidecar log gets one warning line each (`Wiretap sidecar | <tool> result carries <n> images, past the 1-image
best-practice count`, `Wiretap sidecar | <tool> result image is <w>x<h>, its longest side past the 1280 px best-practice
size`, naming the first such image). The enforcer returns only what it measured: image items as exactly `type`, `data`
and `mimeType`, text items as exactly `type` and `text`, and the result as `content` plus `structuredContent` when
present. `_meta`, `annotations` and any unknown field, on an item or on the result, are dropped, and the sidecar log
names them (`Wiretap sidecar | <tool> result fields dropped: <names>`). The 480,000 px default image area is applied
when a capture tool takes the picture, not by the enforcer.

## Context budget

Every tool definition an agent loads, every tool result and the server instructions are text in the context window of
the agent that uses Wiretap, and they stay there for the rest of the session. Wiretap therefore keeps what it builds
small and hands back a handle for anything large, so a long session does not fill up on one big read. Budgets count
the raw UTF-8 bytes of the text, not tokens: a token is about 2 bytes, so 8,000 bytes is about 4,000 tokens. The limits
live in `shared/budgets.js` (design reasons: `docs/PLAN.md` section 2.6).

**What it costs in tokens.** Measured with Claude Code 2.1.346 and Claude Haiku 5.5 on the test world
([details](docs/experiments/2026-12-m12-token-calibration.md)):

| Item | Bytes | Tokens |
|---|---|---|
| Wiretap connected, no tool used yet | — | 649 |
| Loading all 32 tool definitions | 20,243 | 10,015 |
| A search page of 2 rows | 124 | 185 |
| The compact view of an actor | 707 | 506 |
| The full export of the same actor | 12,491 | 6,436 |

**What each kind of result is limited to.** 1 KB is 1,000 bytes.

- **Any text result:** 8,000 bytes. A larger one is stored and the caller gets a handle (see [Large results and
  handles](#large-results-and-handles)).
- **A document read:** a compact view of at most 2,000 bytes (at most 40 embedded entries, then a count). What a caller
  asks for (`paths`, `fields`, a full read) is bounded only by the 8,000-byte limit.
- **Search and files:** a page of at most 4,000 bytes (`search_documents`, 20 rows by default; `browse_files`,
  `find_files`). **`view_scene`:** 4,000 bytes of text plus one image.
- **`list_document_types`:** at most 3,000 bytes. **`describe_schema`:** at most 8,000 bytes.
- **A write:** an acknowledgement of at most 256 bytes per document and 4,000 bytes for the whole call; past that the
  rows keep only their uuids and a count. `reset_fog`, `create_pack` and `delete_pack`: 256 bytes.
- **Gameplay and backups:** `open_sheet` and `close_sheet` 128 bytes, `roll` 512, `draw_table` 1,000;
  `backup_documents` 256, `list_backups` 2,000, `restore_backup` 4,000, `delete_backup` 128.
- **An error:** at most 512 bytes, listing the first 10 failures and a count of the rest.
- **Tool names and definitions:** a name of at most 32 characters, a description of at most 160 characters and a
  definition (name, description and schema) of at most 800 bytes. Claude Code keeps only the names in context until it
  loads a tool, then the whole definition, so keep plugin and saved tools small too (see
  [Plugin tools](#plugin-tools-for-module-authors)).

**What is handed back, what is refused and what only warns.**

- **Handed back as a handle:** a text result over the limit of the call. One stored result over 8,000,000 bytes is
  refused with `HANDLE_TOO_LARGE`, and a script result over 900,000 bytes (with its images) fails with
  `RESULT_TOO_LARGE`.
- **Refused:** a tool name over 50 characters, an image that is not a plain base64 PNG (`IMAGE_LIMIT`), and an MCP
  request body over 1,048,576 bytes.
- **Only a warning** (the call runs and one line goes to the sidecar or browser log): a tool name over 32 characters, a
  definition over 800 bytes, a description over 160 characters (and another warning past 240), more than 50 documents
  or 200,000 bytes of data in one write call, more than 20 paths in one call, a search `limit` over 100, more than one
  image per result, an image over 1,280 px on its longest side or over 1,000,000 base64 characters, and more than 32
  open MCP sessions. There is no cap on the number of tools.

**Getting more.**

- Read a handle in pieces with `read_handle` (`paths` to pick fields, or `offset` and `length`; see [Large results and
  handles](#large-results-and-handles)).
- Pass `maxBytes` on a call (up to 16,000) to raise the limit for that call: `read_handle` and `get_document` declare
  it.
- Ask for exactly what you need: `paths` on `get_document`, `fields` and `limit` on `search_documents`, then page with
  `nextCursor`.
- Split a large write into several calls of at most 50 documents.
- Measure the real tool list and result sizes with `npx tsx tests/measure/measureContext.mjs`.

## Origin validation

Both listeners refuse a request from a browser page of another origin. The sidecar works out the allowed origins once,
at its start (`server/foundryOrigins.ts`), so a change of Foundry's port needs a restart of the sidecar. The Foundry
page's origins are the first of these that applies:

1. The one origin in `WIRETAP_FOUNDRY_ORIGIN`, when it is set.
2. `localhost` and `127.0.0.1` with the `port` of `<user data>/Config/options.json` (30000 when it names none), on
   `https` when that file names both `sslCert` and `sslKey`, else on `http`.
3. `http://localhost:30000` and `http://127.0.0.1:30000`, when that file is missing or cannot be used.

`http://localhost:30001` and `http://127.0.0.1:30001`, the Vite dev-server page origins of `npm run dev`, are always
added. The start log names the list and its source in the line `Wiretap sidecar | Foundry page: ...`. The checks:

- **Socket.IO:** the handshake (`allowRequest`) is refused when it carries an `Origin` header that is not listed
  (cross-site WebSocket hijack), when its `Host` is not `127.0.0.1:<port>` or `localhost:<port>` (DNS-rebinding
  defence), or when it asks for a JSONP answer, which a script tag of any page can do. A handshake with no `Origin`
  header, which is what a local non-browser process sends, is accepted: the trust model is that same-machine processes
  are trusted, and there is still no authentication on socket events. Each refused handshake is logged as
  `Wiretap sidecar | refused Origin "<value>"` (or `Host`, `JSONP`; the value cut to 64 bytes), at most 10 lines per
  minute, followed by one `N further handshake refusals suppressed` line when the window ends (written by the next
  refusal after the window).
- **MCP (`/mcp`):** a request with a listed-or-absent `Origin` and a `Host` of `127.0.0.1:<mcpPort>` or
  `localhost:<mcpPort>` is served; anything else gets `403` (DNS-rebinding defence). MCP clients send no `Origin`. The
  `Host` is compared with the port the server actually bound, so a server started on an ephemeral port (0) accepts its
  own Host.

## Bridge routing and identify (protocol v7)

Foundry GM clients register with the sidecar as **endpoints** over Socket.IO. Each endpoint has a `kind`: `human` (a
person's tab) or `agent` (an agent-runner browser).

**Routing.** The default order is the single constant `ROUTE_ORDER` in `server/endpoints.ts` (`['agent', 'human']`): an
invocation goes to the earliest-registered endpoint of the first kind that has one, so a connected agent endpoint is
preferred and a human tab is the fallback. A call may pass `endpoint: 'agent' | 'human'` to the router's
`invoke(op, params, { endpoint })` to restrict the choice to that kind with no fallback. With no eligible endpoint the
call fails with `NO_ENDPOINT`.

**Scripts that need the DOM.** A script registered with `requires: 'dom'` (`view_scene`, a plugin tool that draws) runs
only on an endpoint that identified with `dom: true`: a DOM-capable `agent` endpoint first, because a person's tab is
where they work, else a DOM-capable human GM tab. A session opened with `?endpoint=agent` or `?endpoint=human` is routed
to that kind alone. With no such endpoint the call fails with `NO_ENDPOINT` (at most 256 bytes) naming what is missing,
for example `No DOM-capable GM endpoint is connected: enable an agent, or open a GM tab in Foundry with Wiretap
enabled.` A script with `requires: 'api'` follows the default order above. The endpoint that runs a call must declare
the same `requires` and `mutates` for the script as the listing did, or the call fails with `TOOL_GONE` without being
sent.

**Endpoint health.** Every endpoint is `healthy` or `unresponsive`; routing (the default order and the `endpoint`
override alike) skips unresponsive endpoints, keeping the order above among the rest. When an invocation gets no ack
within its reply wait (10 s, or `timeoutMs` + 2 s, see below) the sidecar emits `bridge:ping` to that endpoint (the
client acks `{ ok: true }` at once). A ping acked within 1 s leaves the endpoint healthy (the operation was slow). A
ping that is not acked in 1 s, or cannot be written, marks it unresponsive and the sidecar pings it every 5 s, one ping
in flight per endpoint, until one is acked; only a ping ack restores it (a new identify from an already-registered
socket keeps its health and probe), and a disconnect or a refused identify removes it and stops its probe. The sidecar
waits for that ping (at most 1 s) before answering, so a timed-out call reports `ENDPOINT_TIMEOUT` after up to 11 s.
Health log lines are throttled to 10 per minute. Concurrent timeouts on one endpoint start one probe. When endpoints of
the eligible kind are connected but all are unresponsive the call fails at once with `ENDPOINT_UNAVAILABLE` (an
`endpoint` override never switches kind: it returns `ENDPOINT_UNAVAILABLE` when that kind has only unresponsive
endpoints and `NO_ENDPOINT` when none of that kind is connected). The sidecar never retries a call: it is sent once, and
`ENDPOINT_TIMEOUT` reports that the operation may still have applied so the caller checks before retrying.

**Identify contract (for runner authors).** Emit `bridge:identify` on every (re)connect, with an ack callback:

```js
socket.emit('bridge:identify', {
   protocolVersion: 7,
   userId,
   userName,
   isGM: true,
   kind: 'human', // or 'agent'
   dom: true,
   gateState, // optional risk-gate snapshot, see below
   settings, // optional bridge settings: { backupFolder }, see below
}, (ack) => { /* { ok: true } or { ok: false, error: { code, message } } */ });
```

The sidecar registers the endpoint and then acks `{ ok: true }`; calls routed after that ack succeed. A refused
identify acks `{ ok: false, error: { code, message } }` and registers nothing: `PROTOCOL_MISMATCH` (any other
`protocolVersion`, including a v1 payload without one, or a malformed field; reload Foundry) or `NOT_GM`. A refused
identify also removes any earlier registration of the same socket. A repeated identify on the same socket updates its
entry; a disconnect removes it. Limits: `userId` is at most 64 bytes and `userName` at most 128 bytes (longer is
`PROTOCOL_MISMATCH`). There is no cap on endpoints: past 64, each new socket that identifies writes one sidecar log
line. Refused-identify log lines are throttled to 10 per minute in total; the ack is never throttled.

**Risk gates.** A gate is a world-scope GM setting that unlocks a class of dangerous operation. The registry is
`shared/gates.js` (`GATES`): the boolean gates `allowMacroExecution`, `allowUserWrites`, `allowSettingWrites`,
`allowFileUpload`, `allowOwnershipWrites`, `allowModuleConfigWrites`, `allowPackDeletion`, `allowBackupAnyFolder` and
`allowAgentScripts` (all default `false`) and `allowedPluginModules` (an array of module ids, default empty). There is
no undo gate. The client reports its gate values as a snapshot object with exactly those keys: in the identify's
optional `gateState`, and again by emitting `bridge:gateState` `{ gateState, settings }` (ack callback optional)
whenever a gate or a bridge setting changes; a payload without `gateState` closes every gate. `settings` carries the
world settings the sidecar acts on, today only `backupFolder` (a string of at most 1,024 bytes with no control
characters; anything else is treated as unset, and the GM's browser logs once that the default folder is used instead),
kept per endpoint. The sidecar sanitizes every snapshot: only the registry names are read, each only as an own property
and only with its registry type (booleans; `allowedPluginModules` is a list of any length of Foundry module ids, one or
more of `A-Z`, `a-z`, `0-9`, `_` and `-`, matched exactly, duplicates removed; the GM's browser logs once each stored
entry it ignores); every other key and every wrong-typed value is dropped and the gate stays closed. An absent or
non-object snapshot closes every gate. The snapshot belongs to the sending endpoint: a repeated identify replaces it, a
`bridge:gateState` from a registered GM endpoint replaces only that endpoint's snapshot and acks `{ ok: true }`, and one
from a socket that is not a registered endpoint (never identified, refused, disconnected) changes nothing and acks
`{ ok: false, error: { code: 'NOT_GM', message } }`; those refusals are logged at most 10 per minute. If handling a
snapshot throws, that endpoint's gates are all closed and the sender gets
`{ ok: false, error: { code: 'OP_FAILED', message } }`. Snapshots never appear in a tool result or a log line.

The sidecar snapshot is a **pre-check only**. The executing browser re-enforces every gate from its own world settings
and never from a parameter, because the identify payload is self-declared and same-machine processes are trusted until
tokens exist: a forged GM endpoint can claim open gates, which is why the client re-checks. The sidecar enforces a gate
by passing `requireGate: { gate, moduleId? }` to `invoke`: the router picks one endpoint, judges that endpoint's own
snapshot, throws `GATE_DENIED` before sending when it is closed, and otherwise sends to that same endpoint, so no
endpoint change can split the check from the send. `bridge.gateState()` is a display accessor only. A gate denial is a
`GATE_DENIED` error of at most 256 bytes that names the gate and says only a GM can enable it in the Wiretap module
settings; `GATE_DENIED` is not a reserved code (the executing client may send it), so a received one is never proof that
a sidecar check ran. No write path may write a `Setting` whose key is in the `wiretap` namespace:
`denyWiretapSettingWrite` refuses it, and callers write the string `resolveSettingKey` returns (resolve a by-id update
to its key first; pass a namespaced setting as `{ namespace, key }`). The module's own client sends no snapshot, so
every gate reads closed.

**Wiretap client.** The module's Foundry client sends this identify (protocol 7, `dom: true`) on every (re)connect, with
`kind` taken from the client-scope setting `wiretap.endpointKind` (`human` by default; an agent runner sets `agent`).
The client counts as identified only after an `{ ok: true }` ack: `game.modules.get('wiretap').api.bridge.identified` is
`true` from that ack until a disconnect or a refusal, so a runner waits on it before invoking tools. A refused ack is
logged to the browser console with the sidecar's message; for `PROTOCOL_MISMATCH` reload Foundry. The client has no
fallback to an older protocol. It connects over WebSocket only (Socket.IO `transports: ['websocket']`), so when a GM
tab closes its TCP close reaches the sidecar and its endpoint drops at once.

**Invocation and errors.** The sidecar emits `bridge:invoke` `{ op, params, requestId, connection? }` (`requestId` is a
UUID per call and appears in sidecar log lines; `connection` is the random 22-character key of the MCP session that made
the call, present on registry tool, saved-script and `restore_backup` calls, so the client can tell which agent
connection a request belongs to). The client acks `{ ok: true, result, images? }` (`images`: PNG items
`{ data, mimeType }` that the sidecar passes on as MCP image items beside the result text; see Errors and images) or
`{ ok: false, error: { code?, message, failures? } }`. Failures reach the caller as
`{ code, message, failures?, failureCount? }` with codes `NO_ENDPOINT`, `ENDPOINT_UNAVAILABLE` (endpoints connected, all
unresponsive; refused without sending), `ENDPOINT_TIMEOUT` (no ack within the call's reply wait: 10 s, or `timeoutMs` +
2 s for a tool that declares `timeoutMs` when the call sets it; the message names that wait and says the operation may
still have applied; it is reported after up to the wait plus the sidecar's health ping of at most 1 s; the sidecar's own
timer holds the wait, so a client can extend it with `bridge:replyWait`, below), `ENDPOINT_GONE` (the endpoint
disconnected, or could not be written to, before it acked; reported at once, not after the wait), `OP_FAILED` (the
default when the client gives no code), `PROTOCOL_MISMATCH`, `NOT_GM`. All of them except `OP_FAILED` are reserved, as
are `TOOL_GONE` and the backup codes only the sidecar produces (`BACKUP_NOT_FOUND`, `BACKUP_INVALID`, `BACKUP_BUSY`,
`BACKUP_FOLDER_INVALID`, `BACKUP_WRITE_FAILED`, `TRASH_FAILED`): a code of that name in a client's failure ack is
reported as `OP_FAILED`. Messages are at most 512 bytes (256 for `NO_ENDPOINT`), truncated with `…`; `failures` is
capped at 10 entries with `failureCount` holding the true total. MCP error results are at most 512 bytes in total:
`<code>: <message>`, then as many `path: message` failure lines as fit, then ` (+N more)` for the failures not shown.

**Holding a reply and cancelling.** A client that must wait for a person (an approval window) keeps the call alive with
`bridge:replyWait` `{ requestId, waitMs }` (ack callback; `waitMs` a positive integer): the sidecar moves the
reply timer of every call of that endpoint under that `requestId` to now plus `min(waitMs, max(the call's wait, 30 s))`
and acks `{ ok: true }`. The client renews it about every 10 s while it waits. A socket that is not a registered GM
endpoint gets `NOT_GM`; a malformed payload or a `requestId` that nothing waits under gets `OP_FAILED`. When the
agent cancels its MCP request, or the sidecar's reply wait for the call runs out (`ENDPOINT_TIMEOUT`), the sidecar
emits `bridge:cancel` `{ requestId }` once (no ack): the client closes an open window as a Deny and the call writes
nothing more. A call whose MCP request is already cancelled is not sent at all, and a restore sends no further piece
once its request is cancelled.

**Approval questions from an agent client.** A client whose `wiretap.endpointKind` is `agent` does not open an
approval window. It emits `bridge:approvalAsk` `{ requestId, connection, rows, reason }` with an ack callback, and the
sidecar acks `{ answer: 'once' | 'turn' | 'deny', cause? }`. The sidecar accepts the question only from a registered
agent endpoint, for a call it sent to that socket and has not answered, whose connection key matches the call's;
anything else is acked `{ answer: 'deny', cause: 'cancelled' }`. It asks the MCP session that made the call with a form
elicitation (a message of at most 2,000 bytes and the choices Approve this request, Approve for this turn and Deny);
a session whose client did not declare form elicitation gets `deny` with cause `unsupported` at once. The question
ends when the call is cancelled or settles; the client waits at most 120 s for the answer and asks one question at a
time per MCP session (connection key), re-checking its turn grants before each.

A registered script's ack result is shown as text (a string as is, anything else as JSON) behind the result enforcer
with the script's own `result.budgetBytes`; an ack with no result is shown as `null`.
## Write permissions

Changing and deleting documents is not a gate. Six world-scope, GM-only settings decide each case; each holds **Always
allow**, **Ask** or **Always deny**, and the default is **Ask**. A stored value that is none of the three reads as Ask.

- World changes, World deletes: Documents outside scenes and compendiums: actors, items, journals, folders, and the like
- Map changes, Map deletes: A Scene and every document inside one: tokens, walls, lights, tiles, regions
- Compendium changes, Compendium deletes: Documents inside a compendium pack

`update_documents`, `replace_document` and `update_matching` are changes, `delete_documents` is a delete, and a `batch`
is judged by what its steps do; `reset_fog` is a map delete. `edit_tokens` changes tokens (a map change). In
`edit_tokens` and `edit_conditions`, turning a condition off is a change of the actor in the actor's area: World changes
for a world actor or a linked token's actor, Map changes for an unlinked token's actor (Foundry deletes the condition's
effect, but the actor is what changes). Turning a condition on is the same change when the game system uses its own
condition toggle and the actor already has another condition, because such a toggle can take the other one away (cover
in D&D 5e); otherwise it asks nothing. Removing a token from combat deletes its combatant, so it is a world delete. An
update or replace that removes embedded documents is both a change and a delete. **Creating never asks**, and a `dryRun`
never asks and is never refused by a permission (the restore of a backup prepares as a real run even for its dry run, so
a restore preview meets Always deny but never asks).

**The window.** When a write meets an Ask, a window opens on the GM client that runs the write. It lists each area and
action with a count and sample names, shows the tool's detail line when it sends one (`edit_tokens` and
`update_matching` name the count and the changes; `update_matching` adds the filters; `edit_conditions` names the count
of actors and up to 3 condition ids per list, then how many more), and shows the agent's `reason` as plain text. Hidden
characters in either (format characters such as zero-width and direction marks, and the line and paragraph separators)
are shown as `\uXXXX` escapes. The detail is never cut: a long one scrolls inside its own box of fixed height, and the
three buttons stay in view. When it is longer than 500 characters, `update_matching`'s result starts with a warning
telling the agent the GM was shown a long change. The GM answers with one of three buttons:

- **Approve this request** lets the rest of that one call write.
- **Approve for this turn** lets every area and action the window lists through for 5 minutes, for that agent
  connection only (one MCP session); the grant lives in the GM client's memory and is gone when the page reloads.
- **Deny** writes nothing. The agent gets `APPROVAL_DENIED`, whose text names who was asked (the GM, or the person in
  the MCP client), and is told not to retry without asking the user.

The window waits 120 seconds, then counts as a Deny; closing it, cancelling the call in the agent and a dropped
connection are a Deny too. A call asks once per area and action, however many writes it makes, and several windows
queue and open one at a time; put related deletes in one call so the GM is asked once. After the answer, Wiretap plans
the write again, and if the documents to write changed in the meantime it refuses with `APPROVAL_STALE` and the agent
reads again and calls again. An Always deny is `GATE_DENIED` naming the setting.

An agent client's own request time limit can end the wait before the 120 seconds (the MCP SDK client's default is 60
seconds); the client then cancels the request, the window closes as a Deny and nothing is written.

**Who is asked.** It depends on the GM client that runs the write. A human GM tab opens the window. The agent browser
(see [Headless agent](#headless-agent)) asks the MCP session that made the call, as a form question in the MCP client
(the summary rows, then the whole detail line, then the reason); a client that cannot show form questions is refused at
once, with the settings to set to Always allow named.

## Write log

The sidecar writes one JSON line per call of a tool that changes the world, to `<data folder>/write-log.jsonl` in
Wiretap's data folder (`<user data>/Wiretap`, see Install and quick start): every shipped, plugin and agent-saved tool
whose definition says `mutates: true`, and the sidecar's own `restore_backup`, `delete_backup` and `save_script`.
Refused, denied, timed-out and failed calls are logged too. A line holds `time`, `tool`, `endpoint` (`agent` or `human`,
the kind of the client that ran the call; null for a sidecar tool or a call that ended in an error), `session` (the MCP
session's connection key), `uuids` and `paths` (at most 20 of each, read from the tool's answer) with `uuidCount` and
`pathCount`, `code` (`OK` or the error code) and `dryRun: true` for a dry run. It never holds a document value. A line
that would take the file past 5,000,000 bytes first moves the full file to the recycle bin (never a permanent delete),
and a new file starts. A failed log write is one sidecar log line and never fails the call.

**What a line names.** The uuids and paths come from each tool's answer:

- `create_documents`: the uuids (a dry run names none).
- `update_documents`, `replace_document` and `batch`: the uuids and changed paths (a `batch` dry run names only its
  updates and deletes). An answer cut to its size bound can lose `changed` and then names the uuids only.
- `delete_documents`: the uuids (a dry run names them through its preview rows).
- `reset_fog`: the scene's uuid. `restore_backup`: the uuids of its rows.
- `draw_table`: a uuid only when a drawn result names a document. The answer does not hold the table's own uuid or its
  results', so a call that succeeds does not name them, even when it marked results drawn or Foundry saved a formula
  into the table.
- `roll`, `execute_macro`, `create_pack`, `delete_pack`, `delete_backup` and `save_script`: the tool and code only.
- `place_tokens`, `edit_tokens` and `place_tiles`: every document they wrote (the tokens or tiles, a compendium actor
  imported, the condition effects created or deleted, a combat created for the scene, the combatants added or removed).
  An effect or combatant a module kept from being deleted is not named. Their answers name tokens and tiles by id and
  view number, so they send these uuids in a separate `writtenUuids` list that the sidecar removes before the agent sees
  the answer.
- `edit_conditions`: each condition effect or item it created or deleted, sent the same way in `writtenUuids`. A failed
  actor is not named.

**A call that fails.** A line carries the error code and, when the call had already written something before it failed
or ran out of time, the uuids of those documents in `uuids` (the first 20) with `uuidCount` counting them all. A
document is named as the line of a successful call names it: an `update_documents` or `batch` change inside an item of
an actor names the uuid the agent gave. For `draw_table` the line names the results it marked drawn, and the table
itself when its formula was blank and Foundry saved one into it. A call refused before it wrote names none. The list
goes to the log only: the agent's error text does not hold it.

The line cannot name everything:

- When the GM client never answers (the reply times out or the connection is lost), it holds the code and no uuids,
  whatever the call wrote.
- A write Foundry had not finished when the call failed is left out.
- When the server refuses one operation of a `batch`, the line names only the other writes Wiretap could confirm. It
  cannot confirm a write in a compendium, so one that did happen is not named.
- When `draw_table` rolls a nested table whose formula was blank, the nested table is not named, though Foundry saved a
  formula into it.
- What code wrote through Foundry itself is left out (a macro, or a plugin or agent-saved script that bypasses
  `ctx.core`).

A plugin or agent-saved tool is named by its own answer the same way: every string under a `uuid` key, the first item of
each row of a `rows` list, the strings of a `writtenUuids` list and the strings of a `changed` list. The sidecar removes
a top-level `writtenUuids` list from a plugin tool's answer before the agent sees it; an agent-saved tool's answer is
shown as its script returns it. A plugin tool that writes but declares `mutates: false` is not logged.

**The window.** A GM opens the window "Wiretap write log" with the **Open the write log** button (Write log) in
Wiretap's module settings, which only a GM sees. It shows the newest entries first, 50 at a time with a button for more:
time, tool, endpoint, code, documents (each uuid a link that opens the document) and paths. The tool and document
filters apply when Enter is pressed. The window reads the file through the sidecar (`bridge:writeLog`); with no sidecar
connection it says so.

## Settings and risk gates

Wiretap registers its settings in Foundry's module settings. The client-scope settings (sidecar URL, terminal command,
terminal folder, theme, font size, endpoint kind, and the hidden saved prompts `savedPrompts`) belong to each browser; a
player's Configure Settings does not show the first five. The terminal folder (`terminalCwd`, client scope) is the
absolute path of the folder the terminal command starts in; empty means the `workspace` folder in Wiretap's data folder.
Any other value that is not an absolute path to an existing folder (a relative path, a missing folder, a path to a file)
starts the terminal in that workspace folder and shows a warning popup. The risk gates are world-scope, GM-only
(`restricted`) settings, all off by default; each unlocks a class of dangerous operation for agents:

- `allowMacroExecution`: Running macros with `execute_macro` (arbitrary code), and writing code that runs later: a Macro
  `command`, a Macro `type` changed to `script`, an Adventure's stored macros, or a region behavior that runs a script
  (in a region, a scene or an Adventure); a `dryRun` of such a write needs it too
- `allowUserWrites`: Creating, updating and deleting User documents
- `allowSettingWrites`: Writing Setting documents and world or user settings
- `allowFileUpload`: Data URIs (inline file data) in any written value
- `allowOwnershipWrites`: Changing the ownership of documents
- `allowModuleConfigWrites`: Writing the module configuration (enables and disables modules)
- `allowPackDeletion`: Deleting an unlocked world compendium pack and every document in it with `delete_pack`,
  irreversibly (previews need no gate); arbitrary-code paths (`execute_macro`, plugin tools, agent scripts) can delete a
  pack without it
- `allowBackupAnyFolder`: Writing, listing, restoring and deleting backup files in a folder other than the default
  or the Backup folder setting; the default is `<data folder>/backups` in Wiretap's data folder
  (`<user data>/Wiretap`, see Install and quick start)
- `allowAgentScripts`: Saving and running agent-saved scripts (arbitrary code); turning one off needs no gate (see
  [Agent-saved scripts](#agent-saved-scripts))
- `allowedPluginModules`: Plugin tools of the module ids listed (comma-separated; empty by default; see [Plugin
  tools](#plugin-tools-for-module-authors))

Three more world-scope, GM-only settings are not gates:

- `backupFolder`: The absolute path of the folder backups are written to; empty (the default) uses
  `<data folder>/backups`. A GM client sends it to the sidecar with its gate snapshot.
- `skillDecisions`: Hidden (not in the settings window). The GM's Allow and Block choices for add-on skills that can run
  commands, one per skill name with the exact version; written by Review add-on skills (see [Skills that can run
  commands](#skills-that-can-run-commands)). A GM client sends it to the sidecar with its gate snapshot.
- `terminalScrollback`: The terminal's scrollback size in characters, default 65,536. The browser's buffer follows a
  change at once; the sidecar's replay buffer takes the value at the next terminal launch, and logs one warning line for
  a value past 1,048,576.

The gate definitions live in `shared/gates.js`; the settings are registered from that table. A GM client sends its
gate snapshot to the sidecar when it identifies and again whenever a gate setting changes. The sidecar uses the snapshot
as a pre-check, and the executing browser re-reads its own settings before it acts, so a gate is always judged by the
world setting of the client that would run the operation. No bridge operation can write a `wiretap.*` setting:
the write tools refuse one on create, update (by id or by a changed `key`) and delete, whatever the gates say.

The push ignores a change whose author is not a GM. Trust assumption: `restricted` only hides the setting in the
settings window; Foundry lets any user holding the `SETTINGS_MODIFY` permission write a world setting, and that
permission can be granted to a non-GM role. The executing browser reads the stored value whoever wrote it, so a user
holding `SETTINGS_MODIFY` is trusted at GM level for the gates.

Known limit: any arbitrary-code capability (`allowMacroExecution`, `allowAgentScripts`, the tools of a listed plugin
module) can call `game.settings.set` directly. While one is enabled, the guarantee is only that no tool of Wiretap's
own can change a gate. The same holds for the [write permissions](#write-permissions): such code can set a permission
to Always allow, or change and delete documents through Foundry directly, and no window opens. Only writes made
through `ctx.core` (the core write functions a script is given) are judged by the permissions and asked about.

## Documentation

See [`docs/README.md`](docs/README.md) for the index. Key files: [`docs/PLAN.md`](docs/PLAN.md) (plan and design),
[`docs/PROGRESS.md`](docs/PROGRESS.md) (milestone history), [`docs/TODO.md`](docs/TODO.md) (deferred work),
[`docs/OPEN_BUGS.md`](docs/OPEN_BUGS.md) and [`docs/CLOSED_BUGS.md`](docs/CLOSED_BUGS.md) (bugs).

