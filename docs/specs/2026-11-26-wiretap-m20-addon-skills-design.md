# M20 — Add-on skills: design

Date: 2026-11-26. Status: draft for owner approval.

## 1. Intent

An add-on for Wiretap is an ordinary Foundry module that lists Wiretap as a required module
(`relationships.requires`). It ships its own agent tools and agent skills inside its module folder. When Foundry
starts, the add-on registers both with Wiretap, and every agent connected to Wiretap can find and read them. The user
installs nothing by hand.

Tools already work this way (M7: `registerTool` through the `wiretap.registerTools` hook, gated per module by
`allowedPluginModules`). Skills do not: today an add-on's guide skill, and Wiretap's own `skills/wiretap`, must be
copied into a Claude Code skills folder by the user (README, "Wiretap skill for Claude Code"). M20 closes that gap.

This replaces the earlier M20 ("Sidecar plugins": Node handlers in the sidecar behind `allowSidecarPlugins`). No
add-on code runs in the sidecar.

## 2. Goals

- G1. An add-on registers skills from Wiretap's existing hook, next to its tools.
- G2. The `claude` launched from Wiretap's terminal tab sees the allowed skills as native Claude Code skills, and
  sees skills added, changed or removed while it runs without a restart.
- G3. Any other agent connected to Wiretap's MCP server can list the allowed skills and read one, through one
  Wiretap tool.
- G4. Wiretap's own user-facing skill (`skills/wiretap`) reaches agents the same way, so the manual copy step goes.
- G5. The GM's existing per-module switch (`allowedPluginModules`) decides whether an add-on's skills reach agents,
  exactly as it does for its tools.

## 3. Non-goals

- No Node code from add-ons in the sidecar. D9 and D31 are rewritten (section 8); the `allowSidecarPlugins` gate is
  removed from the plan.
- No use of Claude Code's "skills over MCP" extension now (owner choice: option A). Reasons: public beta, needs
  certain plans and models, not available in `claude -p`, and the MCP TypeScript SDK in use (1.29.0) has no support
  (MEASURED: no `skills/list` in `node_modules/@modelcontextprotocol`). It can replace the file half later.
- No unregister call for skills (tools have none either).
- No change to how tools register.
- No game-system knowledge in Wiretap (owner ruling: Wiretap stays system agnostic).

## 4. Anti-goals

- Wiretap writing anything into the user's own project or `~/.claude` folders. Skill files live only under
  Wiretap's own `.wiretap` folder.
- A permanent file delete anywhere (D34).
- A skill from a module the GM has not allowed reaching any agent, by file or by tool.
- Skill text that can escape its folder (path traversal) or follow a symbolic link.

## 5. Approaches considered

| Approach | Trade-off | Outcome |
|---|---|---|
| 1. Files only, for the terminal `claude` | Native skills, live; other agents get nothing | Rejected alone |
| 2. One Wiretap tool only, for every agent | Works for any MCP client, live; one extra call, not native skills | Rejected alone |
| 3. Both | Covers every agent; most work | **Chosen by the owner** |

For the file half of 3:

| Option | Trade-off | Outcome |
|---|---|---|
| A. Files under `.wiretap`, `claude` launched with `--add-dir` | Works today on every plan; Claude Code watches `.claude/skills/` inside an `--add-dir` directory and picks up changes in the session (READ https://code.claude.com/docs/en/skills.md, "Live changes"); a removed module's files go to the recycle bin | **Chosen by the owner** |
| B. Claude Code "skills over MCP" | No files; beta, plan- and model-limited, not in `claude -p`, no SDK support, live update behaviour not stated in the docs | Rejected for now |

Also weighed: `--plugin-dir` with a generated plugin folder. Plugin changes need `/reload-plugins` (READ
https://code.claude.com/docs/en/plugins/create.md), so it fails G2.

## 6. Design (decided parts)

### 6.1 Registering a skill (client)

- The plugin API object passed to `wiretap.registerTools` gains `registerSkill(input)`. Like `registerTool`, it
  never throws and returns `{ ok: true, name }` or `{ ok: false, reason }`, logging each refusal.
- Input: `{ moduleId, name, files }`. `moduleId` is the add-on's id and must be an active module (the same checks
  and texts as `registerTool`). `name` is the short skill name; the registered name is `<moduleId>__<name>`,
  following the tool-name rule. `files` lists the skill folder's files relative to the module folder, `SKILL.md`
  first (for example `['skills/spells/SKILL.md', 'skills/spells/references/fields.md']`).
- The GM client reads each listed file from Foundry's static module route (`modules/<moduleId>/<path>`) and keeps
  the text. Only a GM client does this: it is the only client that connects to the sidecar.
- `SKILL.md` must have YAML frontmatter with a `name` and a `description` (Claude Code reads both). Wiretap
  rewrites the frontmatter `name` to the registered name, so the file on disk and the tool agree.
- Wiretap's own skill is registered by Wiretap itself as a shipped skill named `wiretap` (no module gate), from
  `modules/wiretap/skills/wiretap/SKILL.md`. The release package must therefore include `skills/`.

### 6.2 Carrying skills to the sidecar

- Skills travel with the tools in the `bridge:registry` payload, as a `skills` list next to `scripts`. One push
  carries both, so the same rate limit, the 900,000-byte push bound (`registryPayload.js`, extended to leave out
  plugin skills as it leaves out plugin tools) and the fail-closed rule apply.
- Each listed skill carries the `moduleId` it was registered with, and the sidecar judges it with
  `allowedPluginModules` on that endpoint's gate snapshot, exactly as for plugin tools. A shipped skill has no
  `moduleId` and is not gated.
- The sidecar validates every skill: the name rule, relative file paths of safe characters with no `..`, no
  absolute path and no backslash, `SKILL.md` present, text size limits.

### 6.3 The terminal `claude` (files, option A)

- The sidecar keeps the allowed skills on disk at
  `<module root>/.wiretap/skills-<mcpPort>/.claude/skills/<registered name>/<files>`, the port in the name for the
  same reason the MCP config file has it.
- On a wired `claude` launch (the same allowlist decision that appends `--mcp-config`), the sidecar creates the
  folder and appends `--add-dir "<module root>/.wiretap/skills-<mcpPort>"`.
- Whenever the skills the sidecar lists change (a registry push, an `allowedPluginModules` change, an endpoint
  leaving), it brings the folder in line: it writes new and changed files (overwrite) and moves removed skills and
  removed files to the recycle bin with `trash`.
- Every directory and file is `lstat`-checked and refused when it is a symbolic link, like `mcpConfigFile.ts`;
  directories 0o700 and files 0o600 on creation.
- Writing into the folder also happens with no terminal running, so a `claude` started later sees the current set.

### 6.4 Other agents (one tool)

- One sidecar built-in tool, added to `RESERVED_SCRIPT_NAMES` next to `read_handle`. With no argument it lists
  `[name, description]` for every allowed skill; with a `name` it returns that skill's `SKILL.md`; with
  `name` and `file` it returns one supporting file. Results pass through the result enforcer (over the cap → a
  handle). It is read-only and needs no gate.
- Each MCP session lists the skills of the endpoint kind it routes to, like its tools.

### 6.6 Skills that can run things: warn and let the GM choose (owner ruling)

A skill on disk is a local Claude Code skill. Per https://code.claude.com/docs/en/skills.md (READ, 2026-11-26): a
line holding `!` and a backticked command, or a fence opened with ````!`, runs a shell command when the skill loads,
checked against the user's permission rules but never prompting; `allowed-tools` pre-approves tools for that turn;
`hooks` registers hooks that run for the rest of the session. An add-on's tools run in the browser and can do none of
this, so a skill with any of these powers needs the GM's explicit choice.

- **Risky skill:** an add-on skill whose `SKILL.md` has a shell-command line (inline `!` form at line start or after
  whitespace, or a ````!` fence) or frontmatter `allowed-tools` or `hooks`. Every other frontmatter field
  passes. Shipped skills are not checked (Wiretap writes them). Path segments starting with `.` stay refused, so no
  `.claude-plugin/` folder can arrive.
- **Held back:** a risky skill is neither written to disk nor served by the skill tool until the GM allows it.
- **The reasons:** each power is named in plain words with the offending text, for example "Runs a shell command when
  it loads: `git status`", "Pre-approves tools: `Bash(*)`", "Adds hooks that run for the rest of the session".
- **The choice:** per skill, Allow or Block. Allow covers that exact version only, pinned by a sha256 over the skill's
  files; a changed skill is held and asked again. Block keeps it held. Decisions are stored in a GM-only world setting
  under `wiretap.` (`restricted: true`, `config: false`), so the existing write guard refuses any tool write to it.
- **Where the GM sees it:** a review window (ApplicationV2 with Svelte) listing every held skill with its module, name,
  reasons and Allow / Block buttons, and the current decisions so they can be changed. A notice at GM startup says how
  many add-on skills need review and opens it; a button in Wiretap's settings (a settings menu) opens it too.
- **Where it is judged:** the GM client sends the raw skill files only. The sidecar detects the powers and the hash
  itself (it is the trust boundary) and holds any risky skill whose hash the endpoint's decisions do not allow; the
  review window computes the same reasons and hash locally to show them. The decisions travel with the bridge
  settings that accompany the gate snapshot.
- **Which skills the window shows:** every risky add-on skill of an active module, whether or not the module is in
  `allowedPluginModules` yet, so the GM can decide early.
- **Known limit (stated in the README):** any active module's browser code runs with GM authority and can write the
  decisions setting itself. The review protects against skill text, not against module code the GM chose to enable.
- **`@` file references (owner ruling: a stated limit):** a skill can name files with `@`; how Claude Code attaches
  them for local skills is not described on the skills page (Unverified). The README states it as a known limit; no
  rule is built.

### 6.5 What else changes

- The plan (`docs/PLAN.md`): M20 rewritten to this design; D9 and D31 rewritten; the `allowSidecarPlugins` row
  removed from section 4.6 and from its known-limit sentence; section 2.7 (delivery of the user-facing skill and of
  plugin guide skills) and the section 2.9 catalogue updated; the order line unchanged (M20 then M16).
- `docs/PROGRESS.md`: the line that says "PLAN.md section 5 lists M16 next" corrected.
- README: the skill install section and the plugin author guide describe `registerSkill` and the automatic
  delivery; the manual copy remains documented only for a `claude` that Wiretap does not launch and that cannot use
  the skill tool.
- The example add-on (`examples/spell-text-plugin`) registers its guide skill.
- `tests/unit/noPermanentDelete.test.js` allows the skill-folder writer as the second file that imports `trash`.

## 7. Constraints

- `.claude/CLAUDE.md`: 120 columns, typed and commented declarations, no dynamic imports in shipping builds, no
  `:global`, e2e in-page waits at most 1000 ms, headless e2e only, recycle bin only, no backwards compatibility (the
  registry payload shape changes with no alias).
- Context budget (D17): the new tool's listed definition is at most 800 B and its description at most 160 characters;
  the list result row is `[name, description]`; the M13 tool-count snapshot grows by one. The number of skills is
  not capped (the same owner decision as the number of tools); a long list becomes a handle.
- Loopback only; untrusted payloads from any local process that claims a GM endpoint (section 4.7).
- Known limit, stated in the README and the gate hint: a skill is instructions to the agent. Allowing a module gives
  its plain skills the same trust as its tools; a skill that can run commands needs the GM's per-skill choice (6.6).

## 8. Plan decisions rewritten

- D9 becomes: plugin tool handlers run on the client; add-ons extend Wiretap only through the client plugin API
  (tools and skills).
- D31 becomes: add-on skills are registered on the client, carried in the registry push, gated by
  `allowedPluginModules`, delivered as files under `.wiretap` to the terminal `claude` (`--add-dir`) and through
  one sidecar tool to every agent.

## 9. Calls made by the designer (owner may change)

- The API name `registerSkill` and input `{ moduleId, name, files }`.
- Skills share the `bridge:registry` push rather than a new event.
- The skill folder path `.wiretap/skills-<mcpPort>`.
- The frontmatter `name` rewritten to the registered name.
- One tool with optional `name` and `file` rather than two tools.
- `registerSkill` returns a Promise that never rejects (owner accepted: files are fetched before the outcome is known).
- The skill folder exists only in the sidecar's `full` mode with an MCP port.
- A second `trash` importer (the skill-folder writer).

## 10. Settled after the builder check (designer's calls)

- **Skill name on disk.** The registered name `<moduleId>__<name>` is the folder name and the frontmatter `name`.
  Claude Code defaults `name` to the folder name, and its skills page lists only characters a name cannot hold
  (control, invisible and direction characters, odd blanks, `<` and `>`), none of which the name rule allows
  (READ https://code.claude.com/docs/en/skills.md, through a fetch summary, not verbatim). The skill's short name uses
  the tool short-name rule. The first plan task checks this by measurement (below).
- **Live loading is measured before anything is built on it.** The docs say Claude Code watches `.claude/skills/`
  inside an `--add-dir` directory given at launch (READ, verbatim, skills.md, "Load skills from a directory outside
  the project"). The first plan task runs a real `claude` against a scratch `--add-dir` folder, adds a skill while
  it runs and records whether it appears, and confirms a `<moduleId>__<name>` skill loads. If either fails, work
  stops and the owner is asked.
- **Over the push bound.** Plugin skills are left out before plugin tools, largest first (latest registered first
  among equal sizes), until the push fits; shipped skills and shipped tools are never left out. Each left-out skill
  logs one line naming it, as left-out tools do.
- **Frontmatter.** The client checks that `SKILL.md` starts with frontmatter holding a `name` and a one-line
  `description` and refuses the registration otherwise (with a reason the add-on can act on). The client sends the
  raw text. The sidecar checks again (it is the trust boundary), takes the description for the list, and writes the
  file with the `name` line rewritten.
- **Folder lifecycle.** The sidecar creates `.wiretap/skills-<mcpPort>/.claude/skills/` at start, so `--add-dir`
  never points at a missing folder. An empty allowed set leaves the empty folder. Folders of other ports are left
  alone: another sidecar may be using them.
- **Launch wiring.** `--add-dir` is appended only when the command is wired for `--mcp-config`; both flags are
  appended together after the user's own arguments, and a command skipped for MCP wiring gets neither. A user's own
  `--add-dir` does not skip wiring (the flag may be repeated). Inferred: appending after the user's arguments cannot
  swallow a trailing prompt, because nothing follows the appended flags.
- **Which skills a session sees.** The skill tool lists the skills of the endpoint the session's call is routed to,
  exactly as tools are resolved; the shipped `wiretap` skill comes from that endpoint's push like any other. The
  folder mirrors the skills of the endpoint the router's default order picks (agent, then human).
- **Packaging.** No step is needed: the module has no zip or copy step (MEASURED: `package.json` and `scripts/`
  hold only `check:release`, which checks `dist/`), and Foundry serves any file in the module folder, so
  `skills/wiretap/SKILL.md` is reachable at `modules/wiretap/skills/wiretap/SKILL.md`.

## 11. Left to the builder

- The tool's name (at most 32 characters, no `__`), its exact schema and texts.
- Size limits per file and per skill, and the frontmatter parser (no new dependency without consent).
- Which endpoint's skills the folder mirrors when several GM endpoints are connected (the terminal `claude` routes
  by the router's default order).
- Test split across unit, integration (fake GM client) and e2e (a fixture add-on with a skill, checked on disk and
  through the tool).
