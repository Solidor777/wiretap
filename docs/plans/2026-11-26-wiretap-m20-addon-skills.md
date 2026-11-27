# Wiretap M20 "Add-on skills" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `parallel-subagent-development` with `dispatching-sdd-agents` to
> implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking. Every task brief is the task's text plus the
> whole "Global Constraints" section, copied verbatim: the implementer does not read this file.

**Goal:** an add-on (a Foundry module that requires Wiretap) registers agent skills next to its tools through the plugin
API; the GM's `allowedPluginModules` gate decides whether they reach agents; a skill that can run things (a
shell-command line, frontmatter `allowed-tools` or `hooks`) is also held back until the GM allows that exact version
in a review window; the terminal `claude` sees the delivered skills as native Claude Code skills through a mirrored
folder passed with `--add-dir`, and every MCP agent can list and read them through one sidecar tool, `read_skill`.
Wiretap's own `skills/wiretap` skill reaches agents the same way.

**Architecture:** one shared rule set (`shared/skills.js`: safe paths, the frontmatter subset, the skill entry check,
power detection and the skill hash) is used by both sides. The client reads each listed file from Foundry's static
module route, keeps the raw text in a skill registry, and sends the skills in the existing `bridge:registry` push as
`skills` next to `scripts` (plugin skills are left out before plugin tools when the push would pass 900,000 bytes). The
GM's per-skill choices live in the hidden world setting `wiretap.skillDecisions`, which reaches the sidecar inside the
bridge settings of the identify and of every gate push. The sidecar sanitizes every skill again and detects its powers
again (the trust boundary), stores it per endpoint, and lists a plugin skill only when the endpoint's
`allowedPluginModules` snapshot names its module and, for a risky skill, when the endpoint's decisions allow its sha256.
It mirrors the default-order endpoint's listed skills to `<module root>/.wiretap/skills-<mcpPort>/.claude/skills/`
(writes changed files, recycles removed ones with `trash`), appends `--add-dir` with `--mcp-config` on a wired launch,
and serves `read_skill` from the endpoint each session routes to. On the GM client a review window (ApplicationV2 with a
Svelte 5 component) lists the risky skills with their reasons and writes Allow or Block; a startup notice and a settings
menu open it.

**Tech Stack:** JavaScript ES modules (Foundry v14 client under `src/`, Svelte 5 runes with SCSS, plain shared modules
under `shared/`), TypeScript sidecar under `server/` run by `tsx`, zod 4.4.3, MCP SDK 1.29.0, the `trash` package
(already a runtime dependency), vitest 4 + happy-dom + `@testing-library/svelte` (already dev dependencies), Playwright
(headless) on the live `test-titan` world, Claude Code 2.1.332.

**Spec:** `docs/specs/2026-11-26-wiretap-m20-addon-skills-design.md` (approved by the owner 2026-11-26; section 6.6
and the updated sections 7 and 9 record the owner's later rulings). The user's words for this run:
`C:/Users/emper/AppData/Local/Temp/claude/b157d3ecaae51262/1c3312da-e69d-4792-a7af-5ea17831386b/scratchpad/m20-users-words.md`.
Where this plan reads the spec in a way the spec does not state, the line says so and names the reason; the owner's
rulings on the first version's questions are in "Owner rulings".

## Model/Effort directives

Execution method: parallel

- The owner chose `parallel-subagent-development`, run mainline by the controller in this session.
- Implementers (project rule, `.claude/CLAUDE.md`): `wiretap:foundry-module-dev` for client `.js` and `.svelte` under
  `src/` and the example add-on (Tasks 7, 8, 9 and 14); `wiretap:wiretap-coder` for `server/`, `shared/`, `tests/` (the
  e2e fixture included), `skills/`, build config and docs. Task 4 goes to `wiretap:wiretap-coder`: its main work is the
  shared sanitizer and the tests around it, and its client edits are one setting registration and one read. Each task
  header names its agent. The `dispatching-sdd-agents` tiers choose only the model and effort these agents run at.
- Task 1 is run by the controller itself: it needs an interactive terminal running a real `claude`.
- Review: per review group (see `## Lanes`), `wiretap:wiretap-spec-reviewer` then `wiretap:wiretap-code-reviewer`,
  except the groups of flagged tasks (see `## Buddy-check directives`), whose review is one `buddy-checking` run with
  those two reviewers over the group's diff; at most three fix rounds per group; a third round that leaves findings
  open goes to the drift check of `dispatching-sdd-agents`.
- Escalation of a BLOCKED implementer: the `dispatching-sdd-agents` ladder (Sonnet high, then Opus high); Opus high
  blocked goes to the owner.
- Final review: one whole-branch review by `sdd-final-reviewer`; its dispatch carries the Global Constraints below and
  the user's-words file path.

## Buddy-check directives

- Plan buddy check: done 2026-11-26, findings folded in (agreed findings: C:/Users/emper/.claude/work/m20-plan-buddy/agreed.md)
- Flagged tasks: Tasks 2, 3, 4, 5, 6, 9, 10, 11 — buddy check replaces the task review
- Unflagged tasks showing risk signals: ask

The flagged tasks cover the skill rules and power detection (Tasks 2, 3), the decisions setting (Task 4), the sidecar
registry input (Task 5), the decisions judgment (Task 6), the review window, which writes the setting (Task 9), the
folder writer (Task 10) and the launch wiring (Task 11).

## Branch

- [ ] **Step 0: Create the work branch.** Run `git -C C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap
  switch -c m20-addon-skills main`. Expected: `Switched to a new branch 'm20-addon-skills'`. Every task commits on it.

## Owner rulings

The four questions of this plan's first version were answered by the owner on 2026-11-26 (user's-words file, part 1).
No task waits on them any more.

1. **Skills that can run things.** Spec section 6.6: a risky add-on skill is held back, not refused, until the GM
   allows that exact version (a sha256 over its files) in the review window; Block keeps it held (Tasks 3, 4, 6, 9).
2. **`@` file references.** A stated README limit; no rule is built (Task 16).
3. **`registerSkill` returns a Promise** that never rejects (Task 7). Accepted.
4. **The skill folder exists only in the sidecar's `full` mode with an MCP port above 0** (Task 11). Accepted.

## Global Constraints

Every task's requirements include each line below.

- **Scope.** The owner asked for M20 as `docs/specs/2026-11-26-wiretap-m20-addon-skills-design.md` states it. Build
  exactly that. Non-goals: no add-on Node code in the sidecar; no Claude Code "skills over MCP"; no unregister call for
  skills; no change to how tools register; no game-system knowledge. Nothing outside the task's own files changes; a
  defect found elsewhere is reported, not fixed.
- **Builders carry this line word for word:** "No unrequested features, shims or defensive code. A guard against input
  the product cannot send is not requested." The sidecar does validate the registry payload and the bridge settings,
  because any local process can claim a GM endpoint: that input is real. A plugin's `registerSkill` input and its skill
  text are untrusted too.
- **Formatting.** 120-column wrap; multi-line `{}` for every conditional scope; an object with more than 1 property and
  an array with more than 1 entry are written multi-line.
- **Typing and comments.** Every variable typed (JSDoc `@type` in `.js`, a type annotation in `.ts`) with a one-line
  comment; every function with a JSDoc block (purpose, typed params as `{Type} [optional] - text`, typed return,
  async included). Comments state what the code does or why, in the present tense: no task numbers, plan or spec
  references, or history. Every `TODO:` is logged in `docs/TODO.md`.
- **Builds.** No dynamic imports in shipping builds; no test code in shipping builds; no `:global` CSS; Svelte styles
  are SCSS (`<style lang="scss">`); every user-facing client string is a `lang/en.json` key.
- **Recycle bin only (D34).** No permanent file deletion anywhere: no `unlink`, `rm`, `rmdir` or their sync forms, no
  `rimraf`/`del`. A file is removed only by `trash([path], { glob: false })` of the `trash` package, imported only by
  `server/backups.ts` and the new `server/skillFolder.ts`. Unit and integration tests never run the real `trash`:
  they inject `fakeTrash(binDir)` of `tests/unit/backupTestHelpers.js`. Tests write only under unique roots in the
  gitignored `test/tmp/` (`scratchRoot(prefix)` of the same helper file) or mock `node:fs`.
- **e2e.** Headless only (`playwright.config.mjs`); every wait inside a loaded page is at most 1000 ms
  (`expect.poll`, `waitForFunction`, `toPass`, explicit `timeout:`).
- **No backwards compatibility.** The `bridge:registry` payload becomes `{ apiVersion, scripts, skills }` with `skills`
  required, and the bridge settings become `{ backupFolder, skillDecisions }`; no alias, no fallback for the old shapes.
  `SCRIPT_API_VERSION` stays 1 (Wiretap is unpublished).
- **No new dependency** without owner consent. The frontmatter parser is hand-written for the subset this plan pins.
  No task here needs a new dependency; a task that finds it does stops and reports.
- **Budgets (D17).** `read_skill`'s listed definition is at most 800 B (`DEFINITION_MAX_BYTES`), its description at
  most 160 characters, its list row `[name, description]`; the M13 tool count grows by one. The number of skills is not
  capped; a long result becomes a handle through the result enforcer.
- **Trust.** Loopback only. A skill is instructions to the agent: allowing a module gives its plain skills the same
  trust as its tools. A skill from a module the GM has not allowed never reaches disk or the tool. A risky plugin skill
  (a shell-command line, frontmatter `allowed-tools` or `hooks`, or frontmatter YAML syntax that could hide them)
  reaches disk or the tool only while the decisions of the endpoint it is listed from hold `allow` for its exact
  sha256; the sidecar detects the powers itself. A shipped-route entry (one with no `moduleId`) is not held. The hold
  does not defend against a local process that claims a GM endpoint: it can send its own gate and decisions, and
  replace the shipped `wiretap` skill's text. An active module's browser code runs with GM authority: it can write the
  decisions setting, and it can also connect to the sidecar itself and push entries, including a replacement for the
  shipped `wiretap` skill's text.
- **Names and values pinned by this plan** (used across tasks; do not rename):
  - Registered skill name: `<moduleId>__<name>` (plugin) or a shipped name; it is the folder name on disk and the
    frontmatter `name` Wiretap writes.
  - Wire entry `SkillEntry` = `{ moduleId?: string, name: string, files: SkillFile[] }`; `SkillFile` =
    `{ path: string, text: string }`; `files[0].path` is `'SKILL.md'`; paths are relative to the skill folder.
  - Folder: `<root>/.wiretap/skills-<mcpPort>` is the `--add-dir` path; skills live in its `.claude/skills/<name>/`.
  - Tool: `read_skill`.
  - Powers: `SkillPower` = `{ kind, line, reason, snippet }` (`kind` is `'shell' | 'allowed-tools' | 'hooks' |
    'yaml'`, `line` a number, the others strings); `inspectSkill(files)` returns `{ powers: SkillPower[], sha256:
    string }` (`shared/skills.js`).
  - Decisions: the world setting `wiretap.skillDecisions` (`restricted: true`, `config: false`, `type: Array`, default
    `[]`) holds `SkillDecision` = `{ name: string, sha256: string, decision: 'allow' | 'block' }`; `BridgeSettings` =
    `{ backupFolder: string, skillDecisions: SkillDecision[] }` (`shared/bridgeSettings.js`).
  - Review: the settings menu `wiretap.skillReview` opens `SkillReviewApp` (`src/apps/SkillReviewApp.js`).
  - Commands: `npm test` (vitest unit and integration), `npx vitest run <files>`, `npm run typecheck`, `npm run eslint`,
    `npm run stylelint`, `npx playwright test <spec>` (headless e2e; starts its own Foundry and sidecar).

## Review Focus

Each line's test is in the named task.

1. **A held skill reaching disk or the tool:** a risky plugin skill whose module is allowed (a `SKILL.md` line,
   frontmatter included, holding `` !`cmd` `` or opening a fence of three or more backticks or tildes with `!`;
   `allowed-tools` or `hooks` in a frontmatter line other than the `name` line, quoted, indented or behind a YAML
   merge key; or frontmatter YAML that can hide those keys: a backslash escape, an anchor, alias or other indicator
   opening the `name` or `description` value, a `?` key line, an alias used as a key, a flow-mapping frontmatter) is
   never on disk and never listed or readable through `read_skill` until the endpoint's decisions hold `allow` for its
   exact sha256; Block, an allow for another hash and a changed file hold it again, and a held skill already on disk is
   recycled at the next sync. Tests: Task 3 (`detects every shell-line form on any SKILL.md line with its line and
   command`, `detects allowed-tools and hooks however the key is written`), Task 6 (`holds a risky plugin skill until
   the endpoint allows its exact version`), Task 13 (`holds a risky skill until the endpoint's decisions allow its
   exact version`), Task 15 (`holds the risky fixture skill until the GM allows it in the review window, and holds it
   again once it changes`).
2. **A skill file path that tries to leave its folder** (`../x.md`, `a/../b.md`, `/x.md`, `C:/x.md`, `a\\b.md`,
   `.claude-plugin/plugin.json`, a Windows device name such as `nul.md`): refused by both sides, and over real sockets
   nothing is written outside `<root>/.wiretap/skills-<port>/.claude/skills/<name>/`. Tests: Task 2
   (`isSafeSkillPath` table), Task 13 (`does not write a skill the sidecar refuses`).
3. **A symbolic link or junction** at the skills directory, at a skill's folder, or at a file path: never followed,
   nothing written through it, one log line, the other skills still written. Test: Task 10 (`leaves a junction at a
   skill folder in place and writes nothing through it`).
4. **A module the GM has not allowed, or an endpoint that leaves:** its skill is never on disk and never listed or
   readable through `read_skill`; when the GM removes the module or the endpoint disconnects, its folder is recycled at
   the next sync. Tests: Task 10 (mirror), Task 13 (`keeps a plugin skill out while its module is not allowed, and
   recycles it when the gate closes`, `empties the folder when the GM endpoint leaves`).
5. **Registry pushes and decision changes arriving while a sync runs:** syncs never overlap, and the disk ends equal to
   the last listed set. Test: Task 10 (`runs one more sync with the latest set when changes arrive during a sync`).

Two names or two paths that differ only in case stay refused as before (Tasks 2, 5 and 7 keep their tests); they left
this list to make room for line 1.

## File structure

| File | Responsibility |
|---|---|
| `shared/skills.js` (new) | Skill constants, `isSafeSkillPath`, `parseSkillFrontmatter`, `rewriteSkillName`, `validateSkillEntry`, `inspectSkill`, `sha256Hex`; both sides |
| `shared/bridgeSettings.js` | `BridgeSettings` gains `skillDecisions`; `sanitizeSkillDecisions` |
| `shared/scripts.js` | `parseRegistryPayload` requires `skills`; `RESERVED_SCRIPT_NAMES` gains `read_skill` |
| `shared/protocol.js` | `BridgeRegistryAck` typedef gains the skill counts |
| `server/skillRegistry.ts` (new) | `RegistrySkill` (with `sha256` and `powers`), `sanitizeSkills` (sidecar check of each entry, name rewrite) |
| `server/toolRegistry.ts` | `sanitizeRegistry` carries the sanitized skills |
| `server/endpoints.ts` | `Endpoint.skills`, `EndpointRegistry.setSkills`, `setSettings` notifying on new decisions, `Router.skills(options)` (module gate and held-skill filter) |
| `server/foundryBridge.ts` | `applyRegistry` stores and clears skills, the ack counts, `bridge.skills` |
| `server/skillFolder.ts` (new) | The folder writer (second `trash` importer) and the mirror that follows the bridge |
| `server/mcpWiring.ts`, `server/terminal.ts` | `--add-dir` appended with `--mcp-config` on a wired launch |
| `server/server.ts` | Creates the folder and starts the mirror in `full` mode; `options.skills` |
| `server/skillTool.ts` (new) | The `read_skill` built-in tool |
| `server/mcp.ts` | Registers `read_skill` in every session; instructions text |
| `src/bridge/skillRegistry.js` (new) | Client skill registry (with `track` and `settled`) and its singleton |
| `src/bridge/skillFiles.js` (new) | Reads a skill's listed files from `modules/<id>/<path>` |
| `src/bridge/shippedSkills.js` (new) | Registers the shipped `wiretap` skill |
| `src/bridge/pluginApi.js` | `api.registerSkill` |
| `src/bridge/bridgeSettings.js`, `src/settings/bridgeSettings.js` | The `wiretap.skillDecisions` setting: registered, and read into the bridge settings |
| `src/bridge/skillReview.js` (new) | Review rows, the need-review count, `withDecision`, `writeSkillDecisions` |
| `src/apps/SkillReviewApp.js` (new), `src/components/SkillReview.svelte` (new) | The review window |
| `src/settings/skillReviewMenu.js` (new) | The `wiretap.skillReview` settings menu |
| `src/bridge/skillReviewNotice.js` (new) | The GM startup notice |
| `src/bridge/scripts/registryPayload.js`, `src/bridge/foundryBridge.js` | The push carries skills; the leave-out order |
| `src/hooks/OnceInit.js`, `src/hooks/OnceReady.js`, `lang/en.json` | The menu at init; on a GM the shipped skill and the notice; the gate hint and the window strings |
| `skills/wiretap/SKILL.md` | Names `mcp__wiretap__read_skill` |
| `examples/spell-text-plugin/index.js` | Registers its guide skill |
| `tests/e2e/plugin-fixture/**`, `tests/e2e/pluginFixtureInstall.js`, `tests/e2e/ports.js`, `tests/e2e/gates.js`, `tests/e2e/addonSkills.spec.js` | e2e fixture skills (one plain, one risky), the decisions in the gate record, the spec |

## Lanes

Shared resources (from `.claude/CLAUDE.md`): **R1** the live Foundry server on port 30000 and sidecar ports
31416-31419 (also used by another project's e2e and the `test-titan` world); **R2** `dist/` (`npm run build`, the e2e
build); **R3** the shared Foundry `Data/modules` folder and the `test-titan` world's module configuration. `npm test`,
`npm run typecheck`, `npm run eslint` and `npm run stylelint` use none of them. Every task waits on Task 1, and no code
task starts before the plan buddy check (see `## Buddy-check directives`) ends.

| Task | Writes | Shared resources | Waits on | Review group | Review timing | Risky |
|---|---|---|---|---|---|---|
| T1 measurement | `docs/experiments/2026-11-26-m20-add-dir-results.md`; a scratch folder under `test/tmp/` (recycled after) | none | Step 0 | none (controller) | n/a | no |
| T2 shared skill rules | `shared/skills.js`, `tests/unit/skills.test.js` | none | T1 | G1 shared rules (buddy check) | on landing | yes |
| T3 power detection and hash | `shared/skills.js`, `tests/unit/skills.test.js` | none | T2 | G1 shared rules (buddy check) | on landing | yes |
| T4 decisions setting | `shared/bridgeSettings.js`, `src/bridge/bridgeSettings.js`, `src/settings/bridgeSettings.js`, `tests/unit/bridgeSettings.test.js`, `tests/unit/bridgeSettings.client.test.js`, `tests/unit/writeGuard.test.js`, `tests/unit/foundryBridge.gatePush.test.js`, `tests/unit/backupTools.test.js`, `tests/unit/endpoints.test.js`, `tests/unit/foundryBridge.gateState.test.js`, `tests/unit/foundryBridge.identify.test.js` | none | T1 | G2 decisions setting (buddy check) | on landing | yes |
| T5 sidecar skill sanitizing | `server/skillRegistry.ts`, `server/toolRegistry.ts`, `shared/scripts.js` (payload parser), `tests/unit/skillSanitize.test.js`, `tests/unit/toolRegistry.test.js`, `tests/unit/scripts.test.js`, `tests/unit/scriptFixtures.js`, `tests/unit/schemaStrict.test.js` | none | T3 | G3 sidecar registry (buddy check) | on landing | yes |
| T6 endpoint skills, decisions judgment, ack | `server/endpoints.ts`, `server/foundryBridge.ts`, `shared/protocol.js`, `tests/unit/endpoints.test.js`, `tests/unit/foundryBridge.registry.test.js`, `tests/integration/mcpSessions.test.js`, `tests/integration/scriptRegistry.test.js` | none | T4, T5 | G3 sidecar registry (buddy check) | on landing | yes |
| T7 client skill registry and API | `src/bridge/skillRegistry.js`, `src/bridge/skillFiles.js`, `src/bridge/shippedSkills.js`, `src/bridge/pluginApi.js`, `src/hooks/OnceReady.js`, `lang/en.json`, `tests/unit/skillRegistry.client.test.js`, `tests/unit/skillFiles.test.js`, `tests/unit/shippedSkills.test.js`, `tests/unit/pluginApi.test.js`, `tests/unit/OnceReady.test.js`, `tests/unit/gateSettings.test.js` | none | T5 | G4 client registry and push | on landing | yes |
| T8 client registry push | `src/bridge/scripts/registryPayload.js`, `src/bridge/foundryBridge.js`, `tests/unit/registryPayload.test.js`, `tests/unit/foundryBridge.scripts.test.js` | none | T7 | G4 client registry and push | on landing | no |
| T9 review window, menu and notice | `src/bridge/skillReview.js`, `src/bridge/skillReviewNotice.js`, `src/apps/SkillReviewApp.js`, `src/components/SkillReview.svelte`, `src/settings/skillReviewMenu.js`, `src/hooks/OnceInit.js`, `src/hooks/OnceReady.js`, `lang/en.json`, `tests/unit/skillReview.test.js`, `tests/unit/SkillReview.test.js`, `tests/unit/skillReviewNotice.test.js`, `tests/unit/OnceInit.test.js`, `tests/unit/OnceReady.test.js` | none | T3, T4, T7 | G5 review window (buddy check) | on landing | yes |
| T10 skill folder writer and mirror | `server/skillFolder.ts`, `tests/unit/skillFolder.test.js`, `tests/unit/noPermanentDelete.test.js` | none | T5 | G6 skill files and launch (buddy check) | on landing | yes |
| T11 launch wiring and composition | `server/mcpWiring.ts`, `server/terminal.ts`, `server/server.ts`, `tests/unit/mcpWiring.test.js`, `tests/unit/sidecarPty.test.js`, `tests/integration/serverModes.test.js`, `tests/integration/serverDispose.test.js` | none | T6, T10 | G6 skill files and launch (buddy check) | on landing | yes |
| T12 read_skill tool | `server/skillTool.ts`, `server/mcp.ts`, `shared/scripts.js` (`RESERVED_SCRIPT_NAMES`), `skills/wiretap/SKILL.md`, `tests/unit/skillTool.test.js`, `tests/unit/scripts.test.js`, `tests/unit/contextBudget.test.js`, `tests/unit/contextBudgetHarness.js`, `tests/integration/mcpSessions.test.js`, `tests/integration/scriptRegistry.test.js`, `tests/integration/mcpHardening.test.js`, `tests/integration/readTools.test.js` | none | T6 | G7 skill tool | on landing | no |
| T13 integration over real sockets | `tests/integration/addonSkills.test.js`, `tests/integration/mcpHarness.js` | none | T11, T12 | G8 end to end | on landing | no |
| T14 example add-on | `examples/spell-text-plugin/index.js`, `tests/unit/examplePlugin.test.js` | none | T7 | G9 example | phase end | no |
| T15 e2e fixture and spec | `tests/e2e/plugin-fixture/index.js`, `tests/e2e/plugin-fixture/skills/**`, `tests/e2e/pluginFixtureInstall.js`, `tests/unit/pluginFixtureInstall.test.js`, `tests/e2e/ports.js`, `tests/e2e/gates.js`, `tests/e2e/addonSkills.spec.js`; outside the repo `Data/modules/wiretap-e2e-plugin/` (the install) | R1, R2, R3 | T8, T9, T11, T12 | G8 end to end | on landing | yes |
| T16 docs, skills, graph | `docs/PLAN.md`, `docs/PROGRESS.md`, `README.md`, `docs/README.md`, `.claude/CLAUDE.md` (skills table), `docs/TODO.md`, `docs/OPEN_BUGS.md`, `docs/POST_WORK_FINDINGS.md` (when an anomaly is found); outside the repo `C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/**`; `graphify-out/` | none | T2-T15 | G10 docs | phase end | no |

Ordering notes: `shared/skills.js` and `tests/unit/skills.test.js` are written by T2 then T3; `shared/scripts.js` and
`tests/unit/scripts.test.js` by T5 then T12; `tests/unit/endpoints.test.js` by T4 then T6;
`tests/integration/mcpSessions.test.js` and `tests/integration/scriptRegistry.test.js` by T6 then T12;
`src/hooks/OnceReady.js`, `tests/unit/OnceReady.test.js` and `lang/en.json` by T7 then T9. Each pair is ordered by its
Waits on column. No other file is written by two tasks. Between T5 landing and T8 landing the sidecar refuses the
client's old payload shape; nothing runs the two together until T15.

Waves: T2 and T4; then T3; then T5; then T6, T7 and T10; then T8, T9, T11, T12 and T14; then T13; then T15 (alone, it
holds R1-R3); then T16. T7 waits on T5 because its tests use the `skillEntry` and `skillText` helpers T5 adds to
`tests/unit/scriptFixtures.js`.

| Stop | Where | Kind |
|---|---|---|
| A Task 1 check fails (a skill named like `<moduleId>__<name>` does not load at launch, or a skill added, changed or removed while `claude` runs is not seen without a restart) | T1 steps 3-6 | stops everything; goes to the owner |
| The plan buddy check ends with a disagreement the two reviewers do not resolve | before any code task | stops everything; goes to the owner |
| An unflagged task shows a risk signal (it changes a trust-boundary check, a file write or recycle, a spawned command or a setting write beyond its text) | that task's review | stops this lane; ask the owner whether it gets a buddy check |
| A task finds it needs a new dependency | any task | stops this lane; owner consent |
| R1 not free (a listener on 30000 or 31416-31419, or another e2e run active, this project's or titan's) | T15 step 4 | stops this lane until free |
| The `test-titan` world's module configuration or recorded settings (gates, `backupFolder`, `skillDecisions`) are not restored after the e2e run | T15 step 7 | stops everything; goes to the owner |
| A review group's third fix round leaves findings open | any group | stops this lane; drift check (`dispatching-sdd-agents`) |

---

### Task 1: Measure Claude Code's `--add-dir` skill loading

Agent: the controller, in this session (an interactive terminal is needed). Delivers the measurement spec section 10
requires before anything is built on it: a skill folder named like `<moduleId>__<name>` under `<dir>/.claude/skills/`
loads at launch, and a skill added, changed or removed while `claude` runs is seen without a restart.

**Files:**
- Create: `docs/experiments/2026-11-26-m20-add-dir-results.md`
- Scratch (recycled at the end): `test/tmp/m20-add-dir-<yyyyMMddHHmmss>/`

The scratch layout mirrors the real one (a dot folder named like the product's), so a rule about hidden folders would
show here: the `--add-dir` path is `<scratch>/.wiretap/skills-31499` and skills go in its `.claude/skills/`.

- [ ] **Step 1: Record the version.** Run `claude --version`. Expected: `2.1.332 (Claude Code)` or the version
  installed; record it.
- [ ] **Step 2: Create the first skill.** Write
  `<scratch>/.wiretap/skills-31499/.claude/skills/M20-Probe_mod__first/SKILL.md`:

  ```markdown
  ---
  name: M20-Probe_mod__first
  description: M20 probe skill one. Use when asked for the first M20 probe word.
  ---
  The first M20 probe word is lantern-41.
  ```

  The name holds capitals, a hyphen, single underscores and the `__` separator, the characters a registered name can
  hold.
- [ ] **Step 3: Check (a), load at launch.** In an interactive terminal whose working directory is the repository
  root (not the scratch folder), run `claude --add-dir "<scratch>/.wiretap/skills-31499"`. Run `/skills`. Expected:
  `M20-Probe_mod__first` is listed. Ask "Use the M20-Probe_mod__first skill: what is the first M20 probe word?".
  Expected: the answer is `lantern-41`.
- [ ] **Step 4: Check (b), added while running.** With the same session open, write
  `.../.claude/skills/M20-Probe_mod__second/SKILL.md` (same form, description "M20 probe skill two. Use when asked for
  the second M20 probe word.", body "The second M20 probe word is harbor-77."). Without restarting and without
  `/reload-skills`, run `/skills` and ask for the second word. Expected: listed; `harbor-77`.
- [ ] **Step 5: Check (c), changed while running.** Change the first skill's word to `lantern-42`. Ask for the first
  word again in the same session. Expected: `lantern-42`.
- [ ] **Step 6: Check (d), removed while running.** Recycle the second skill's folder with
  `trash "<scratch>/.wiretap/skills-31499/.claude/skills/M20-Probe_mod__second"` (forward slashes; then confirm with
  `Test-Path` that it is gone). Run `/skills`. Expected: `M20-Probe_mod__second` is no longer listed.
- [ ] **Step 7: Check (e), optional and informational: an agent edit inside the folder.** In the same session, in the
  default permission mode, ask "Append the line `Probe edit.` to the end of the M20-Probe_mod__first skill's
  SKILL.md". Record whether Claude Code asks for permission before the edit and whether the edit is made. The result
  stops nothing; it informs the README's known limit on agent edits in the skill folder.
- [ ] **Step 8: Record and decide.** Write the results file: date, Claude Code version, the exact commands, for each of
  checks (a) to (d), and (e) when it was run, what was seen (quote the `/skills` line and the answer), and the verdict.
  The verdict rests on (a) to (d). Every one passed: go on. Any failed: stop the whole run and take the results file
  to the owner; no code task starts.
- [ ] **Step 9: Clean up and commit.** Exit `claude`, recycle the scratch folder with `trash` and confirm it is gone.

```bash
git add docs/experiments/2026-11-26-m20-add-dir-results.md
git commit -m "docs(experiments): M20 --add-dir skill loading measured"
```

---

### Task 2: Shared skill rules (`shared/skills.js`)

Agent: `wiretap:wiretap-coder`. The user asked for add-on skills that agents read; this task delivers the one rule set
both the client and the sidecar use to judge a skill: safe file paths, the frontmatter subset, the name rewrite and the
check of one skill entry. Load `wiretap:wiretap-codebase-core` and `wiretap:wiretap-sidecar` (its
`references/script-definition.md` describes the sibling `shared/scripts.js`, whose style this file follows: plain JS,
no dependencies, own properties only, never throws).

**Files:**
- Create: `shared/skills.js`
- Test: `tests/unit/skills.test.js` (new, `// @vitest-environment node`)

**Interfaces:**
- Consumes: `isModuleId` (`shared/gates.js`); `PLUGIN_NAME_PATTERN` (`shared/scripts.js`, `/^[A-Za-z0-9_-]+$/`);
  `isWellFormedDescription` (`shared/schemaValidate.js`: a non-empty string with no control characters); `utf8Bytes`
  (`shared/utf8.js`); `cleanForLog` (`shared/logText.js`).
- Produces (all exported from `shared/skills.js`):
  - Constants: `SKILL_FILE_NAME = 'SKILL.md'`; `SKILL_NAME_MAX_CHARS = 64`; `SHIPPED_SKILL_NAMES =
    Object.freeze(['wiretap'])` (the skills Wiretap ships);
    `SKILL_FILES_MAX = 32`; `SKILL_FILE_MAX_BYTES = 262_144`; `SKILL_PATH_MAX_CHARS = 160`;
    `SKILL_PATH_SEGMENTS_MAX = 8`; `SKILL_DESCRIPTION_MAX_CHARS = 1536` (Claude Code truncates a skill's listed
    description at 1,536 characters; READ, https://code.claude.com/docs/en/skills.md, frontmatter reference).
  - Typedefs: `SkillFile { path: string, text: string }`; `SkillEntry { moduleId?: string, name: string, files:
    SkillFile[] }`; `ValidSkill { moduleId?: string, name: string, description: string, files: SkillFile[] }` (fresh
    copies; `moduleId` present only for a plugin skill); `SkillOutcome = { ok: true, skill: ValidSkill } | { ok: false,
    reason: string }`; `FrontmatterOutcome = { ok: true, name: string, description: string } | { ok: false, reason:
    string }`.
  - `isSafeSkillPath(path: unknown): boolean`
  - `parseSkillFrontmatter(text: string): FrontmatterOutcome`
  - `rewriteSkillName(text: string, name: string): string`
  - `validateSkillEntry(entry: unknown): SkillOutcome`

**Rules this task pins:**
- A safe path: a string of 1 to 160 characters; split on `/` into 1 to 8 segments; each segment matches
  `/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}$/` (so no empty segment, no `.` or `..`, no segment starting with `.` such as
  `.claude-plugin` or `.mcp.json`, no backslash, colon, space or non-ASCII), does not end with `.` (Windows drops a
  trailing dot), and is not a Windows device name (`/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i`), because a write to
  a device name can block the sidecar.
- The frontmatter subset: the text starts with a `---` line (`\n` or `\r\n` endings) and a later line is exactly `---`;
  among the lines between, the first line starting `name:` and the first starting `description:` give the values: the
  rest of the line after the colon, trimmed, with one pair of matching outer `'` or `"` quotes removed. Other lines are
  left as they are. A `description` value that starts with `>` or `|` (a YAML block), or whose next frontmatter line
  starts with a space or tab (a continuation), is not one line.
- Plugin entry (an own `moduleId` that is not `undefined`): `moduleId` passes `isModuleId`; `name` is
  `${moduleId}__<short>` with `<short>` a non-empty `PLUGIN_NAME_PATTERN` string; `name` at most 64 characters.
  Shipped entry (no own `moduleId`): `name` is exactly one of `SHIPPED_SKILL_NAMES` (none holds `_`, so an entry
  without a `moduleId` cannot take a `__` plugin name and escape the module gate).
- `files`: an array of 1 to 32 plain objects with own string `path` and `text`; every path safe; `files[0].path` is
  exactly `SKILL.md`; no path repeats an earlier one compared in lower case; no path is a folder of another (lower
  case `a` and `a/b.md`); every `text` at most 262,144 UTF-8 bytes; `files[0].text` passes `parseSkillFrontmatter`.
- Reasons (exact texts; `${...}` is the measured value):
  - `a skill entry must be an object { moduleId?, name, files }`; any throw while reading: `the skill entry is
    unreadable`.
  - `moduleId must be your module's id from module.json: one or more of A-Z, a-z, 0-9, _ and - (no dots or spaces)`
    (the same text the tool route uses).
  - `name must be <moduleId>__<skill>, where <skill> uses only A-Z, a-z, 0-9, _ and -`;
    `name is ${n} characters; a skill name may be at most 64`;
    `a shipped skill name must be one of: ${SHIPPED_SKILL_NAMES.join(', ')}` (today `a shipped skill name must be one
    of: wiretap`).
  - `files must list 1 to 32 files, SKILL.md first`; `files[${i}] must be { path, text }`;
    `files[${i}].path "${path}" is not a safe relative path: 1 to 8 segments of A-Z, a-z, 0-9, ., _ and - joined by /,
    none starting or ending with ., at most 160 characters` (path cut to 64 bytes with `cleanForLog`);
    `files[0].path must be SKILL.md`; `files[${i}].path repeats an earlier path (paths are compared without case)`;
    `files[${i}].path is a folder of another file's path`;
    `files[${i}].text is ${n} UTF-8 bytes; a skill file may be at most 262144`.
  - Frontmatter: `SKILL.md must start with YAML frontmatter: a --- line, a name: line and a description: line, then a
    --- line`; `SKILL.md frontmatter has no name: line` (also for an empty value);
    `SKILL.md frontmatter has no description: line`; `description must be one non-empty line without control
    characters`; `description is ${n} characters; Claude Code shows at most 1536`.

- [ ] **Step 1: Write the failing tests** in `tests/unit/skills.test.js` (`text(name, description)` is a local helper
  returning ``---\nname: ${name}\ndescription: ${description}\n---\nBody.\n``; `entry(overrides)` returns
  `{ moduleId: 'my-mod', name: 'my-mod__guide', files: [{ path: 'SKILL.md', text: text('guide', 'A test guide.') }],
  ...overrides }`):

```js
it('accepts safe relative paths', () => {
   for (const ok of ['SKILL.md', 'references/fields.md', 'a/b/c-d_e.1.md', 'x'.repeat(64)]) {
      expect(isSafeSkillPath(ok), ok).toBe(true);
   }
});

it('refuses traversal, absolute, backslash, dot-led, trailing-dot, device and oversized paths', () => {
   for (const bad of ['', '../x.md', 'a/../b.md', './a.md', '/abs.md', 'C:/x.md', 'a\\b.md', 'a//b.md', 'a/',
      '.claude-plugin/plugin.json', '.mcp.json', 'a/.hidden', 'name.', 'CON', 'nul.md', 'Lpt1.txt', 'a b.md',
      'é.md', 'a/'.repeat(8) + 'b.md', ['x'.repeat(64), 'x'.repeat(64), 'x'.repeat(40)].join('/'), 1, null]) {
      expect(isSafeSkillPath(bad), String(bad)).toBe(false);
   }
});

it('reads name and a one-line description from the frontmatter', () => {
   expect(parseSkillFrontmatter(text('guide', 'A guide.'))).toEqual({
      ok: true, name: 'guide', description: 'A guide.' });
   expect(parseSkillFrontmatter('---\r\nname: g\r\ndescription: "A: guide."\r\n---\r\nB')).toEqual({
      ok: true, name: 'g', description: 'A: guide.' });
});

it('reads the shipped wiretap skill', () => {
   const shipped = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'skills', 'wiretap', 'SKILL.md'), 'utf8');
   expect(parseSkillFrontmatter(shipped)).toMatchObject({ ok: true, name: 'wiretap' });
});

it('refuses a SKILL.md without usable frontmatter', () => {
   const start = 'SKILL.md must start with YAML frontmatter: a --- line, a name: line and a description: line, then a '
      + '--- line';
   expect(parseSkillFrontmatter('# Guide\n')).toEqual({ ok: false, reason: start });
   expect(parseSkillFrontmatter('---\nname: g\ndescription: d\n')).toEqual({ ok: false, reason: start });
   expect(parseSkillFrontmatter('---\ndescription: d\n---\n').reason).toBe('SKILL.md frontmatter has no name: line');
   expect(parseSkillFrontmatter('---\nname: g\n---\n').reason).toBe('SKILL.md frontmatter has no description: line');
   expect(parseSkillFrontmatter('---\nname: g\ndescription: >\n  folded\n---\n').reason)
      .toBe('description must be one non-empty line without control characters');
   expect(parseSkillFrontmatter(text('g', 'd'.repeat(1537))).reason)
      .toBe('description is 1537 characters; Claude Code shows at most 1536');
});

it('rewrites only the frontmatter name line', () => {
   expect(rewriteSkillName('---\nname: guide\ndescription: d\n---\nname: body\n', 'my-mod__guide'))
      .toBe('---\nname: my-mod__guide\ndescription: d\n---\nname: body\n');
   expect(rewriteSkillName('---\r\nname: g\r\ndescription: d\r\n---\r\n', 'm__g'))
      .toBe('---\r\nname: m__g\r\ndescription: d\r\n---\r\n');
});

it('accepts a plugin entry and a shipped entry as fresh copies with the description', () => {
   const input = entry();
   const outcome = validateSkillEntry(input);
   expect(outcome).toEqual({ ok: true, skill: { moduleId: 'my-mod', name: 'my-mod__guide', description: 'A test guide.',
      files: input.files } });
   expect(outcome.skill.files).not.toBe(input.files);
   const shipped = validateSkillEntry({ name: 'wiretap', files: input.files });
   expect(shipped.ok).toBe(true);
   expect(Object.hasOwn(shipped.skill, 'moduleId')).toBe(false);
});

it('refuses bad names and module ids with the pinned reasons', () => {
   expect(validateSkillEntry(entry({ name: 'my-mod__' })).reason)
      .toBe('name must be <moduleId>__<skill>, where <skill> uses only A-Z, a-z, 0-9, _ and -');
   expect(validateSkillEntry(entry({ name: 'other__guide' })).ok).toBe(false);
   expect(validateSkillEntry(entry({ name: `my-mod__${'g'.repeat(57)}` })).reason)
      .toBe('name is 65 characters; a skill name may be at most 64');
   expect(validateSkillEntry(entry({ moduleId: 'my.mod', name: 'my.mod__guide' })).reason).toBe('moduleId must be your '
      + "module's id from module.json: one or more of A-Z, a-z, 0-9, _ and - (no dots or spaces)");
   for (const name of ['helper', 'con', 'Wiretap', 'wire__tap']) {
      expect(validateSkillEntry({ name, files: entry().files }).reason, name)
         .toBe('a shipped skill name must be one of: wiretap');
   }
});

it('refuses bad file lists with the pinned reasons', () => {
   const skill = entry().files[0];
   const file = (path) => ({ path, text: 'x' });
   expect(validateSkillEntry(entry({ files: [] })).reason).toBe('files must list 1 to 32 files, SKILL.md first');
   expect(validateSkillEntry(entry({ files: [skill, ...Array.from({ length: 32 }, (v, i) => file(`f${i}.md`))] }))
      .reason).toBe('files must list 1 to 32 files, SKILL.md first');
   expect(validateSkillEntry(entry({ files: [file('README.md')] })).reason).toBe('files[0].path must be SKILL.md');
   expect(validateSkillEntry(entry({ files: [skill, file('A.md'), file('a.md')] })).reason)
      .toBe('files[2].path repeats an earlier path (paths are compared without case)');
   expect(validateSkillEntry(entry({ files: [skill, file('refs'), file('Refs/a.md')] })).reason)
      .toBe("files[1].path is a folder of another file's path");
   expect(validateSkillEntry(entry({ files: [skill, file('../x.md')] })).reason)
      .toMatch(/^files\[1\]\.path "\.\.\/x\.md" is not a safe relative path/);
   expect(validateSkillEntry(entry({ files: [skill, { path: 'a.md', text: 'é'.repeat(131_073) }] })).reason)
      .toBe('files[1].text is 262146 UTF-8 bytes; a skill file may be at most 262144');
   expect(validateSkillEntry(entry({ files: [skill, 'a.md'] })).reason).toBe('files[1] must be { path, text }');
});

it('never throws and reads own properties only', () => {
   expect(validateSkillEntry(null)).toEqual({ ok: false,
      reason: 'a skill entry must be an object { moduleId?, name, files }' });
   expect(validateSkillEntry([]).ok).toBe(false);
   expect(validateSkillEntry({ get name() { throw new Error('boom'); } })).toEqual({ ok: false,
      reason: 'the skill entry is unreadable' });
   expect(validateSkillEntry(Object.create(entry())).ok).toBe(false);
});
```

- [ ] **Step 2: Run the tests to verify they fail.** Run `npx vitest run tests/unit/skills.test.js`. Expected: FAIL
  (`shared/skills.js` does not exist).
- [ ] **Step 3: Implement `shared/skills.js`** with the signatures and rules above. Plain JS with relative imports only
  (`./gates.js`, `./scripts.js`, `./schemaValidate.js`, `./utf8.js`, `./logText.js`), so both `src/` (as
  `$shared/skills.js`) and `server/` (as `../shared/skills.js`) import it. The module comment states that the sidecar
  runs the same checks again because any local process can claim a GM endpoint.
- [ ] **Step 4: Run the tests to verify they pass.** Run `npx vitest run tests/unit/skills.test.js && npm run eslint`.
  Expected: PASS; eslint exits 0.
- [ ] **Step 5: Commit.**

```bash
git add shared/skills.js tests/unit/skills.test.js
git commit -m "feat(shared): skill entry, path and frontmatter rules"
```

---

### Task 3: Detect the powers of a skill and hash its files

Agent: `wiretap:wiretap-coder`. The owner ruled (spec section 6.6) that an add-on skill that can run things on the
GM's machine is held back until the GM allows that exact version. A skill on disk is a local Claude Code skill, and per
https://code.claude.com/docs/en/skills.md (READ, 2026-11-26) a line holding `!` and a backticked command, or a fence
opened with ```` ```! ````, runs a shell command when the skill loads, `allowed-tools` pre-approves tools, and `hooks`
registers hooks for the rest of the session. This task adds the one pure function both sides use to find those powers,
name each in plain words with the text that holds it, and pin the version with a sha256 over the skill's files. It
refuses nothing: holding is judged from its result by the sidecar (Task 6) and shown by the review window (Task 9).
Path segments starting with `.` stay refused by Task 2's path rule, so no `.claude-plugin/` folder can arrive. Load
`wiretap:wiretap-codebase-core` and `wiretap:wiretap-sidecar` (`references/script-definition.md`: the style of the
sibling `shared/scripts.js`).

**Files:**
- Modify: `shared/skills.js` (new exports only; Task 2 created the file)
- Test: `tests/unit/skills.test.js`

**Interfaces:**
- Consumes: Task 2's `SkillFile`, `parseSkillFrontmatter`, and the `entry()` and `text()` test helpers; `utf8Bytes`
  (`shared/utf8.js`); `cleanForLog` (`shared/logText.js`).
- Produces (exported from `shared/skills.js`):
  - Typedefs: `SkillPowerKind = 'shell' | 'allowed-tools' | 'hooks' | 'yaml'`; `SkillPower { kind: SkillPowerKind,
    line: number, reason: string, snippet: string }` (`line` is 1-based in `SKILL.md`); `SkillInspection { powers:
    SkillPower[], sha256: string }`.
  - Constants: `SKILL_POWER_REASONS` (frozen record from kind to the exact reason below); `SKILL_SNIPPET_MAX_BYTES =
    120`.
  - `sha256Hex(text: string): string`: the SHA-256 of the UTF-8 bytes of `text` as 64 lowercase hex digits.
  - `inspectSkill(files: SkillFile[]): SkillInspection`.

**Rules this task pins:**
- `files` is a list `validateSkillEntry` already accepted: `files[0]` is `SKILL.md` and passes `parseSkillFrontmatter`.
  Only `SKILL.md` is judged for powers: supporting files are read by the agent on demand, not run when the skill loads
  (READ, same page). Every file is hashed.
- Lines split on `\n` with one trailing `\r` removed. The frontmatter is the lines after the first line (`---`) up to
  the next line that is exactly `---`; the body is every line after that one.
- `shell`, judged on every line of `SKILL.md`, the frontmatter and its `---` lines included: a line matching
  `/(^|\s)!`/` (the inline form at line start or after whitespace; per the skills page, `` KEY=!`cmd` ``, with `!`
  after another character, stays literal text) or `/^\s*(`{3,}|~{3,})!/` (a fence of three or more backticks or
  tildes opened with `!`). The tilde fence counts because CommonMark treats it as the same fence and the skills page
  does not say Claude Code ignores it (Inferred); a false hit only holds a skill for the GM's choice. Snippet: for the
  inline form, the text after the first `` !` `` up to the next backtick on that line (the rest of the line when
  there is none); for a fence, the first non-empty line after the opener, trimmed (empty when there is none).
- `allowed-tools` and `hooks`, judged on every frontmatter line except the `name:` line `parseSkillFrontmatter` read
  (its `description:` line is judged): a line holding the word with a line start or end, or a character outside
  `[A-Za-z0-9_-]`, on each side (`/(^|[^A-Za-z0-9_-])(allowed-tools|hooks)(?=[^A-Za-z0-9_-]|$)/`). A word match, not a
  key parse, so a quoted key, an indented key, a flow mapping, a YAML merge key (`<<: *anchor` pointing at a line
  that holds the word) and an anchor on the `description:` line cannot hide the field from the subset parser; a false
  hit only holds a skill. Snippet: the line trimmed, then each following frontmatter line that starts with a space, a
  tab or `-`, trimmed, joined with one space. A line holding both words gives two powers, `allowed-tools` first.
- `yaml`, judged on frontmatter lines: YAML the subset parser does not read, which can spell a key or point at one
  the word match cannot see. A line gives one `yaml` power when any of these holds: (a) it is not the `name:` line
  and holds a backslash (a double-quoted escape such as `"\x68ooks"` spells a key); (b) it is the `name:` or
  `description:` line and its value, after the colon and trimmed, starts with `&`, `*`, `!`, `{`, `[`, `|`, `>`, `%`,
  `@` or a backtick (an anchor, alias, tag, flow collection, block scalar or reserved indicator); (c) it matches
  `/^\s*\?/` (an explicit key, which can span lines); (d) it holds an alias used as a key,
  `/(^|[\s{,?])\*[^\s,[\]{}]+\s*:/`; (e) it is the first non-blank frontmatter line and, trimmed, starts with `{` (a
  flow-mapping frontmatter). Snippet: the line trimmed. A false hit only holds a skill.
- Every snippet is `cleanForLog(snippet, SKILL_SNIPPET_MAX_BYTES)` (control characters become spaces, cut to 120
  UTF-8 bytes). `powers` is ordered by line, then `shell`, `allowed-tools`, `hooks`, `yaml` within a line.
- Reasons, exact (`SKILL_POWER_REASONS`):
  - `shell`: `Runs a shell command on this computer when the skill loads`
  - `allowed-tools`: `Pre-approves tools, so the agent can use them without asking`
  - `hooks`: `Adds hooks that run commands for the rest of the session`
  - `yaml`: `Uses YAML syntax Wiretap does not read, which can hide allowed-tools or hooks`
- The hash is `sha256Hex` of the concatenation, for each file in order of `path` compared by code unit, of
  `${path}\u0000${utf8Bytes(text)}\u0000${text}`: the path, a NUL, the text's UTF-8 byte count in decimal, a NUL, the
  text. A safe path holds no NUL and the byte count frames the text, so two different file sets cannot give the same
  input; the sort makes the hash independent of the order the add-on listed its supporting files. The text hashed is
  the raw text the add-on ships, before the sidecar rewrites the `name:` line, so the client and the sidecar compute
  the same hash.
- `sha256Hex` implements SHA-256 as FIPS 180-4 defines it (NIST, 2015, sections 5.1.1, 6.2), by hand: the Foundry page
  may be served over plain HTTP from a LAN address, which is not a secure context, so `crypto.subtle` is missing there,
  and both sides call it synchronously. The UTF-8 bytes come from `TextEncoder`. The function comment cites the
  standard.

- [ ] **Step 1: Write the failing tests** in `tests/unit/skills.test.js` (`createHash` from `node:crypto`;
  `body(...lines)` returns `` [{ path: 'SKILL.md', text: `${text('g', 'd')}${lines.join('\n')}\n` }] ``, and since
  `text('g', 'd')` is 5 lines ending with `Body.`, the first added line is line 6; `front(...lines)` returns `` [{ path:
  'SKILL.md', text: `---\nname: g\ndescription: d\n${lines.join('\n')}\n---\nB\n` }] ``, whose first added line is line
  4):

```js
it('hashes the FIPS 180-4 test vectors', () => {
   expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
   expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
   expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))
      .toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
   expect(sha256Hex('a'.repeat(1_000_000))).toBe('cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
});

it('matches node:crypto on multi-byte text and on every length around the block boundaries', () => {
   for (const value of ['é漢🙂', ...Array.from({ length: 130 }, (v, n) => 'x'.repeat(n))]) {
      expect(sha256Hex(value), String(value.length)).toBe(createHash('sha256').update(value, 'utf8').digest('hex'));
   }
});

it('hashes the files in path order with framed texts', () => {
   const skill = { path: 'SKILL.md', text: text('g', 'd') };
   const a = { path: 'refs/a.md', text: 'A' };
   const b = { path: 'refs/b.md', text: 'é' };
   expect(inspectSkill([skill, a]).sha256)
      .toBe(sha256Hex(`SKILL.md\u0000${utf8Bytes(skill.text)}\u0000${skill.text}refs/a.md\u00001\u0000A`));
   expect(inspectSkill([skill, b, a]).sha256).toBe(inspectSkill([skill, a, b]).sha256);
   expect(inspectSkill([skill, { ...a, text: 'B' }]).sha256).not.toBe(inspectSkill([skill, a]).sha256);
   expect(inspectSkill([skill]).sha256).not.toBe(inspectSkill([skill, a]).sha256);
});

it('finds no power in a plain skill', () => {
   expect(inspectSkill(entry().files).powers).toEqual([]);
});

it('detects every shell-line form on any SKILL.md line with its line and command', () => {
   const reason = 'Runs a shell command on this computer when the skill loads';
   expect(inspectSkill(body('!`git status`')).powers)
      .toEqual([{ kind: 'shell', line: 6, reason, snippet: 'git status' }]);
   expect(inspectSkill(body('Now: !`date`')).powers[0].snippet).toBe('date');
   expect(inspectSkill(body('```!', '  npm test  ', '```')).powers).toEqual([{ kind: 'shell', line: 6, reason,
      snippet: 'npm test' }]);
   expect(inspectSkill(body('````!', 'ls', '````')).powers).toEqual([{ kind: 'shell', line: 6, reason,
      snippet: 'ls' }]);
   expect(inspectSkill(body('~~~!', 'ls')).powers.map((p) => p.kind)).toEqual(['shell']);
   expect(inspectSkill(body('KEY=!`cmd`', 'Wow! `code`', '```js')).powers).toEqual([]);
   expect(inspectSkill([...body('ok'), { path: 'notes.md', text: '!`ls`\n' }]).powers).toEqual([]);
   expect(inspectSkill([{ path: 'SKILL.md', text: '---\nname: g\ndescription: d\nx: !`ls`\n---\nB\n' }]).powers)
      .toEqual([{ kind: 'shell', line: 4, reason, snippet: 'ls' }]);
});

it('detects allowed-tools and hooks however the key is written', () => {
   expect(inspectSkill(front('allowed-tools: Bash(*)')).powers).toEqual([{ kind: 'allowed-tools', line: 4,
      reason: 'Pre-approves tools, so the agent can use them without asking', snippet: 'allowed-tools: Bash(*)' }]);
   expect(inspectSkill(front('hooks:', '  PreToolUse:', '    - x')).powers).toEqual([{ kind: 'hooks', line: 4,
      reason: 'Adds hooks that run commands for the rest of the session', snippet: 'hooks: PreToolUse: - x' }]);
   const hidden = ['"hooks": {}', "'allowed-tools': Read", '  hooks: x', 'meta: { hooks: x }', 'x: &a { hooks: y }'];
   for (const line of hidden) {
      expect(inspectSkill(front(line)).powers, line).toHaveLength(1);
   }
   expect(inspectSkill(front('allowed-tools: Read # hooks')).powers.map((p) => p.kind))
      .toEqual(['allowed-tools', 'hooks']);
   expect(inspectSkill(front('meta: hookshot', 'my-hooks: 1', 'allowed-tools-x: 1')).powers).toEqual([]);
   const kinds = (text) => inspectSkill([{ path: 'SKILL.md', text }]).powers.map((p) => [p.kind, p.line]);
   expect(kinds('---\nname: hooks\ndescription: d\n---\nB\n')).toEqual([]);
   expect(kinds('---\nname: g\ndescription: Uses hooks.\n---\nB\n')).toEqual([['hooks', 3]]);
   const yaml = 'Uses YAML syntax Wiretap does not read, which can hide allowed-tools or hooks';
   for (const line of ['"\\x68ooks": x', '"ho\\u006fks": x', '? h', '*h : x', 'meta: { *h : x }']) {
      expect(inspectSkill(front(line)).powers, line).toEqual([{ kind: 'yaml', line: 4, reason: yaml, snippet: line }]);
   }
   expect(kinds('---\nname: g\ndescription: &h hooks\n*h : x\n---\nB\n')).toEqual([['hooks', 3], ['yaml', 3],
      ['yaml', 4]]);
   for (const value of ['!g', '*g', '&g g', '{g}', '[g]', '%g', '@g', '`g`']) {
      expect(kinds(`---\nname: ${value}\ndescription: d\n---\nB\n`), value).toEqual([['yaml', 2]]);
   }
   expect(kinds('---\nname: g\ndescription: `d`\n---\nB\n')).toEqual([['yaml', 3]]);
   expect(kinds('---\n{\nname: g,\ndescription: d,\nx: y\n}\n---\nB\n')).toEqual([['yaml', 2]]);
});

it('cuts a snippet to 120 bytes and turns control characters into spaces', () => {
   const [long] = inspectSkill(body('!`' + 'c'.repeat(300) + '`')).powers;
   expect(utf8Bytes(long.snippet)).toBeLessThanOrEqual(120);
   expect(inspectSkill(body('!`a\x07b`')).powers[0].snippet).toBe('a b');
});
```

- [ ] **Step 2: Run to verify they fail.** Run `npx vitest run tests/unit/skills.test.js`. Expected: the new tests
  FAIL (`sha256Hex` and `inspectSkill` are not exported); the Task 2 tests pass.
- [ ] **Step 3: Implement** `sha256Hex` and `inspectSkill` in `shared/skills.js` as pinned. Plain JS, no new import
  beyond `./utf8.js` and `./logText.js`; the comment above `inspectSkill` states why each power matters on the host
  (the delivered skill is a local Claude Code skill) and that the function judges nothing itself.
- [ ] **Step 4: Run to verify they pass.** Run `npx vitest run tests/unit/skills.test.js && npm run eslint`.
  Expected: PASS; eslint exits 0.
- [ ] **Step 5: Commit.**

```bash
git add shared/skills.js tests/unit/skills.test.js
git commit -m "feat(shared): detect the powers of a skill and hash its files"
```

---

### Task 4: The skill decisions setting and its way to the sidecar

Agent: `wiretap:wiretap-coder`. The owner ruled (spec section 6.6) that the GM's Allow or Block for each risky skill is
kept in a GM-only world setting under `wiretap.` (`restricted: true`, `config: false`), that the existing write guard
refuses any tool write to it, and that the decisions travel to the sidecar with the gate snapshot. This task registers
that setting and adds it to the bridge settings: the world settings a GM client already reports beside its gate
snapshot, in the identify and in every `BRIDGE_GATE_STATE` push. It sanitizes the list on both sides and pins with a
test that the `wiretap.*` write refusal covers this key. Load `wiretap:wiretap-codebase-core`, `wiretap:wiretap-backups`
(it owns `shared/bridgeSettings.js`, `src/bridge/bridgeSettings.js` and `src/settings/bridgeSettings.js`),
`wiretap:wiretap-mcp-bridge` (the gate push) and `wiretap:wiretap-write-guard` (`denyWiretapSettingWrite` in
`guardWrite`).

**Files:**
- Modify: `shared/bridgeSettings.js`, `src/bridge/bridgeSettings.js` (`readBridgeSettings`),
  `src/settings/bridgeSettings.js` (`registerBridgeSettings`)
- Test: `tests/unit/bridgeSettings.test.js`, `tests/unit/bridgeSettings.client.test.js`,
  `tests/unit/writeGuard.test.js`, `tests/unit/foundryBridge.gatePush.test.js`; and, only where an assertion compares
  a whole bridge settings object, `tests/unit/backupTools.test.js`, `tests/unit/endpoints.test.js`,
  `tests/unit/foundryBridge.gateState.test.js` and `tests/unit/foundryBridge.identify.test.js` (such an object gains
  `skillDecisions: []`; nothing else in those four files changes)

**Interfaces:**
- Consumes: `PLUGIN_NAME_PATTERN` (`shared/scripts.js`, `/^[A-Za-z0-9_-]+$/`); `guardWrite`, the `refusal(intent)`
  helper and the `stored` gate values of `tests/unit/writeGuard.test.js`; the fake socket and `updateSetting` hook
  harness of `tests/unit/foundryBridge.gatePush.test.js`.
- Produces:
  - `shared/bridgeSettings.js`: `BRIDGE_SETTING_KEYS = Object.freeze(['backupFolder', 'skillDecisions'])`; typedefs
    `SkillDecision { name: string, sha256: string, decision: 'allow' | 'block' }` and `BridgeSettings { backupFolder:
    string, skillDecisions: SkillDecision[] }`; `defaultBridgeSettings()` returns `{ backupFolder: '', skillDecisions:
    [] }`; `sanitizeSkillDecisions(value: unknown): SkillDecision[]`; `sanitizeBridgeSettings` also reads an own
    `skillDecisions` through `sanitizeSkillDecisions`.
  - `src/settings/bridgeSettings.js`: `registerBridgeSettings()` also registers `skillDecisions`.
  - `src/bridge/bridgeSettings.js`: `readBridgeSettings()` also reads `game.settings.get('wiretap', 'skillDecisions')`.
    `isBridgeSettingKey('wiretap.skillDecisions')` is true through `BRIDGE_SETTING_KEYS`, so the existing setting-hook
    listener of `initFoundryBridge` pushes a GM's change to the sidecar with no change there, and the sidecar's
    `BRIDGE_GATE_STATE` handler stores it through `sanitizeBridgeSettings`, also unchanged.

**Rules this task pins:**
- The setting: `game.settings.register('wiretap', 'skillDecisions', { scope: 'world', restricted: true, config: false,
  type: Array, default: [] })`, with no name or hint (it is not in the settings list; Task 9's review window writes
  it). Its comment says Wiretap's write guard refuses every tool write to a `wiretap.` key, so only the GM's own UI
  changes it.
- `sanitizeSkillDecisions(value)`: a value that is not an array gives `[]`. An element is kept only when it is a plain
  object with own properties `name`, a string of 1 to 64 characters of `PLUGIN_NAME_PATTERN` that contains `__` (a
  plugin skill name: shipped skills are never judged); `sha256`, a string matching `/^[0-9a-f]{64}$/`; and `decision`,
  exactly `'allow'` or `'block'`. A kept element becomes a fresh `{ name, sha256, decision }`. An element whose `name`
  equals an earlier kept one (exact match) is dropped. No bound on the count: on the sidecar the Socket.IO message
  bound of 1,000,000 bytes holds it. Never throws: an element whose reads throw is dropped, and a value whose
  iteration throws gives `[]`.
- `readBridgeSettings()` keeps its one `try`: a throwing read of either setting gives `defaultBridgeSettings()`.

- [ ] **Step 1: Write the failing tests.**

  `tests/unit/bridgeSettings.test.js` (`sha = 'a'.repeat(64)`; the first test replaces the existing `defaults
  backupFolder to the empty string, a fresh object each call`):

```js
it('defaults to an empty Backup folder and no skill decisions, a fresh object each call', () => {
   expect(defaultBridgeSettings()).toEqual({ backupFolder: '', skillDecisions: [] });
   expect(defaultBridgeSettings().skillDecisions).not.toBe(defaultBridgeSettings().skillDecisions);
   expect(BRIDGE_SETTING_KEYS).toEqual(['backupFolder', 'skillDecisions']);
});

it('keeps well-formed skill decisions as fresh copies and drops every other entry', () => {
   const good = { name: 'my-mod__guide', sha256: sha, decision: 'allow' };
   const kept = sanitizeSkillDecisions([good, { ...good, name: 'b__s', decision: 'block' }]);
   expect(kept).toEqual([good, { name: 'b__s', sha256: sha, decision: 'block' }]);
   expect(kept[0]).not.toBe(good);
   for (const bad of [
      { ...good, name: 'wiretap' }, { ...good, name: 'a.b__c' }, { ...good, name: `a__${'b'.repeat(62)}` },
      { ...good, sha256: 'A'.repeat(64) }, { ...good, sha256: sha.slice(1) }, { ...good, decision: 'ask' },
      Object.create(good), 'my-mod__guide', null,
   ]) {
      expect(sanitizeSkillDecisions([bad]), JSON.stringify(bad)).toEqual([]);
   }
   expect(sanitizeSkillDecisions([good, { ...good, decision: 'block' }])).toEqual([good]);
   expect(sanitizeSkillDecisions({ 0: good, length: 1 })).toEqual([]);
   expect(sanitizeSkillDecisions([{ get name() { throw new Error('boom'); } }, good])).toEqual([good]);
});

it('sanitizes the skill decisions inside the bridge settings', () => {
   const decision = { name: 'x__y', sha256: sha, decision: 'allow' };
   expect(sanitizeBridgeSettings({ backupFolder: '', skillDecisions: [decision, 7] }))
      .toEqual({ backupFolder: '', skillDecisions: [decision] });
   expect(sanitizeBridgeSettings({ backupFolder: '/b' })).toEqual({ backupFolder: '/b', skillDecisions: [] });
});
```

  `tests/unit/bridgeSettings.client.test.js`:
  - `registers skillDecisions as a hidden GM-only world Array setting`: after `registerBridgeSettings()` the register
    mock was called with `('wiretap', 'skillDecisions', { scope: 'world', restricted: true, config: false, type: Array,
    default: [] })`.
  - `reads the sanitized skill decisions`: a `game.settings.get` stub answering `[{ name: 'x__y', sha256: sha, decision:
    'allow' }, 'junk']` for `skillDecisions` gives `readBridgeSettings().skillDecisions` equal to the one good entry.
  - The existing key test becomes `recognises wiretap.backupFolder and wiretap.skillDecisions as bridge setting keys`
    and still refuses its other keys; the existing whole-object expectations gain `skillDecisions: []`.

  `tests/unit/writeGuard.test.js`, beside `refuses every wiretap key spelling with the gate open`:

```js
it('refuses a tool write to the skill decisions setting with the gate open', () => {
   stored.allowSettingWrites = true;
   for (const target of [{ key: 'wiretap.skillDecisions' }, { namespace: 'wiretap', key: 'skillDecisions' }]) {
      const error = refusal({ documentName: 'Setting', values: [{ value: '[]' }], settingTargets: [target] });
      expect(error?.code, JSON.stringify(target)).toBe(GATE_DENIED);
      expect(error.message).toContain('Wiretap settings');
   }
});
```

  `tests/unit/foundryBridge.gatePush.test.js`: `pushes a GM's change to wiretap.skillDecisions with the sanitized
  decisions`, written like the existing `pushes every registry gate key, including the module list`: a GM-authored
  `updateSetting` for the key `wiretap.skillDecisions` while connected emits one `BRIDGE_GATE_STATE` whose
  `settings.skillDecisions` equals the sanitized stored list.
- [ ] **Step 2: Run to verify they fail.** Run `npx vitest run tests/unit/bridgeSettings.test.js
  tests/unit/bridgeSettings.client.test.js tests/unit/writeGuard.test.js tests/unit/foundryBridge.gatePush.test.js`.
  Expected: the new bridge-settings and push tests FAIL. The new write-guard test already passes: the namespace rule
  covers every `wiretap.` key, and the test pins it for this one (project rule: a test asserts each path refuses
  `wiretap.*`).
- [ ] **Step 3: Implement** the setting, the sanitizer and the read as pinned; update the JSDoc of
  `BRIDGE_SETTING_KEYS`, `BridgeSettings`, `sanitizeBridgeSettings`, `readBridgeSettings` and `registerBridgeSettings`
  to say what they now hold.
- [ ] **Step 4: Run to verify they pass.** Run `npm test && npm run typecheck && npm run eslint`. Expected: PASS;
  exit 0. A test that compares a whole bridge settings object to `{ backupFolder: ... }` fails here: give it
  `skillDecisions: []` (by search of `backupFolder: ''` they are in the four files listed under Files).
- [ ] **Step 5: Commit.**

```bash
git add shared/bridgeSettings.js src/bridge/bridgeSettings.js src/settings/bridgeSettings.js \
   tests/unit/bridgeSettings.test.js tests/unit/bridgeSettings.client.test.js tests/unit/writeGuard.test.js \
   tests/unit/foundryBridge.gatePush.test.js tests/unit/backupTools.test.js tests/unit/endpoints.test.js \
   tests/unit/foundryBridge.gateState.test.js tests/unit/foundryBridge.identify.test.js
git commit -m "feat(settings): the skill decisions setting rides with the bridge settings"
```

---

### Task 5: Sidecar skill sanitizing and the payload shape

Agent: `wiretap:wiretap-coder`. The user asked that an add-on's skills travel to agents with its tools; this task makes
the sidecar accept the `bridge:registry` payload `{ apiVersion, scripts, skills }` and reduce its untrusted `skills` to
sanitized `RegistrySkill`s, checking every skill again (the sidecar is the trust boundary: any local process can claim
a GM endpoint). Load `wiretap:wiretap-codebase-core`, `wiretap:wiretap-mcp-sessions` (it owns `server/toolRegistry.ts`
and `shared/scripts.js`; its `references/tests.md` lists the tests) and `wiretap:wiretap-plugin-api`.

**Files:**
- Create: `server/skillRegistry.ts`
- Modify: `shared/scripts.js` (`parseRegistryPayload` and the `ScriptRegistryPayload` typedef only),
  `server/toolRegistry.ts` (`sanitizeRegistry` and `RegistryOutcome`)
- Modify (tests): `tests/unit/scriptFixtures.js`, `tests/unit/scripts.test.js`, `tests/unit/toolRegistry.test.js`,
  `tests/unit/schemaStrict.test.js` (its literal payload near line 153 gains `skills: []`)
- Test: `tests/unit/skillSanitize.test.js` (new)

**Interfaces:**
- Consumes: Task 2's `validateSkillEntry(entry): SkillOutcome`, `rewriteSkillName(text, name)`, `SkillFile`; Task 3's
  `inspectSkill(files): SkillInspection` and `SkillPower`; `cleanForLog` (`server/logText.ts`).
- Produces:
  - `shared/scripts.js`: `parseRegistryPayload(payload): { ok: true, scripts: unknown[], skills: unknown[] } | { ok:
    false, reason: string }`. A payload without an own `skills` array is refused: `skills must be an array of skill
    entries`; the not-an-object reason becomes `the registry payload must be an object { apiVersion: 1, scripts: [...],
    skills: [...] }` (the number rendered from `SCRIPT_API_VERSION`). `ScriptRegistryPayload` gains `skills:
    SkillEntry[]`.
  - `server/skillRegistry.ts`: `export interface RegistrySkill { name: string; moduleId?: string; description: string;
    files: SkillFile[]; sha256: string; powers: SkillPower[] }` (`files[0]` is `SKILL.md` with its `name:` line
    rewritten to `name`; `sha256` and `powers` are `inspectSkill` of the files as the entry carried them, before the
    rewrite, so the hash is the one the GM client computes) and
    `export function sanitizeSkills(entries: unknown[], log: (line: string) => void): { skills: RegistrySkill[];
    refused: number }`.
  - `server/toolRegistry.ts`: `RegistryOutcome`'s ok branch becomes `{ ok: true; tools: RegistryTool[]; refused:
    number; skills: RegistrySkill[]; skillsRefused: number }`.
  - `tests/unit/scriptFixtures.js`: `registryPayload(scripts, overrides = {})` returns `{ apiVersion:
    SCRIPT_API_VERSION, scripts, skills: [], ...overrides }`; new `skillText(name, description = 'A test guide.')`
    returning ``---\nname: ${name}\ndescription: ${description}\n---\nBody.\n`` and `skillEntry(overrides = {})`
    returning `{ moduleId: 'my-mod', name: 'my-mod__guide', files: [{ path: 'SKILL.md', text: skillText('guide') }],
    ...overrides }`. Later tasks use these helpers.

**Rules this task pins:**
- `sanitizeSkills` judges each entry with `validateSkillEntry`, then refuses a name equal to an earlier accepted name
  compared in lower case (Windows folders compare without case, so two such skills would share one folder): `duplicate
  name in this registry (skill names are compared without case)`. An accepted skill's `files[0].text` is
  `rewriteSkillName(text, name)`. Every accepted skill, shipped or plugin, carries `inspectSkill` of its validated files
  taken before that rewrite; only a plugin skill is ever held on it (Task 6). Log lines (through the caller's throttled
  logger, label = the entry's `name` when it is a string, else `#<index>`, cut to 48 bytes; reason cut to 200 bytes,
  both with `cleanForLog`): `Wiretap sidecar | registry refused skill "<label>": <reason>`; an entry whose reading
  throws (its label included) is refused as `the skill entry is unreadable`. No bound on the number of skills (the
  Socket.IO message bound of 1,000,000 bytes holds the payload).
- `sanitizeRegistry` passes `opened.skills` to `sanitizeSkills` with the same `log`; a refused envelope still returns
  `{ ok: false, reason }`.

- [ ] **Step 1: Write the failing tests.**

  `tests/unit/skillSanitize.test.js` (`lines` collects log lines):

```js
it('accepts a plugin and a shipped skill and rewrites the frontmatter name', () => {
   const out = sanitizeSkills([skillEntry(), { name: 'wiretap', files: [{ path: 'SKILL.md', text: skillText('x') }] }],
      (l) => lines.push(l));
   expect(out.refused).toBe(0);
   expect(out.skills.map((s) => s.name)).toEqual(['my-mod__guide', 'wiretap']);
   expect(out.skills[0]).toEqual({ moduleId: 'my-mod', name: 'my-mod__guide', description: 'A test guide.',
      files: [{ path: 'SKILL.md', text: skillText('my-mod__guide') }], sha256: inspectSkill(skillEntry().files).sha256,
      powers: [] });
   expect(Object.hasOwn(out.skills[1], 'moduleId')).toBe(false);
});

it('refuses a skill whose name repeats an earlier one without case', () => {
   const out = sanitizeSkills([skillEntry({ moduleId: 'Mod', name: 'Mod__guide' }),
      skillEntry({ moduleId: 'mod', name: 'mod__guide' })], (l) => lines.push(l));
   expect(out.skills.map((s) => s.name)).toEqual(['Mod__guide']);
   expect(out.refused).toBe(1);
   expect(lines).toEqual(['Wiretap sidecar | registry refused skill "mod__guide": duplicate name in this registry '
      + '(skill names are compared without case)']);
});

it('carries the powers and the hash of the files as the client sent them', () => {
   const files = [{ path: 'SKILL.md', text: '---\nname: risky\ndescription: d\nallowed-tools: Read\n---\nB\n' }];
   const [risky] = sanitizeSkills([skillEntry({ name: 'my-mod__risky', files })], (l) => lines.push(l)).skills;
   expect(risky.powers).toEqual(inspectSkill(files).powers);
   expect(risky.powers.map((p) => p.kind)).toEqual(['allowed-tools']);
   expect(risky.sha256).toBe(inspectSkill(files).sha256);
   expect(risky.sha256).not.toBe(inspectSkill(risky.files).sha256);
});

it('refuses hostile entries one by one, logs each, and never throws', () => {
   const hostile = { get name() { throw new Error('boom'); } };
   const out = sanitizeSkills([null, 7, hostile, skillEntry({ files: [{ path: '../x.md', text: 'x' }] }), skillEntry()],
      (l) => lines.push(l));
   expect(out.skills.map((s) => s.name)).toEqual(['my-mod__guide']);
   expect(out.refused).toBe(4);
   expect(lines[0]).toBe('Wiretap sidecar | registry refused skill "#0": a skill entry must be an object '
      + '{ moduleId?, name, files }');
   expect(lines[2]).toBe('Wiretap sidecar | registry refused skill "#2": the skill entry is unreadable');
});
```

  `tests/unit/toolRegistry.test.js`: a payload without `skills` is refused with a reason containing `skills must be an
  array`; `sanitizeRegistry(registryPayload([entry()], { skills: [skillEntry()] }), log)` returns `skills` of length 1
  and `skillsRefused: 0`, and a refused skill counts in `skillsRefused` while the tools are unaffected.
  `tests/unit/scripts.test.js`: `parseRegistryPayload({ apiVersion: 1, scripts: [] })` is `{ ok: false, reason:
  'skills must be an array of skill entries' }`; `parseRegistryPayload({ apiVersion: 1, scripts: [], skills: [] })` is
  `{ ok: true, scripts: [], skills: [] }`; update the existing envelope-reason assertions to the new text.
- [ ] **Step 2: Run to verify they fail.** Run `npx vitest run tests/unit/skillSanitize.test.js
  tests/unit/toolRegistry.test.js tests/unit/scripts.test.js`. Expected: FAIL (module missing; old payload accepted).
- [ ] **Step 3: Implement** `server/skillRegistry.ts`, the parser change and `sanitizeRegistry` as pinned, and the
  fixture helpers.
- [ ] **Step 4: Run to verify they pass.** Run `npm test && npm run typecheck && npm run eslint`. Expected: every test
  passes (the integration tests send payloads through `registryPayload`, which now carries `skills: []`); typecheck and
  eslint exit 0. A test that still sends `{ apiVersion, scripts }` by hand fails here: give it `skills: []`.
- [ ] **Step 5: Commit.**

```bash
git add server/skillRegistry.ts server/toolRegistry.ts shared/scripts.js tests/unit/skillSanitize.test.js \
   tests/unit/toolRegistry.test.js tests/unit/scripts.test.js tests/unit/scriptFixtures.js \
   tests/unit/schemaStrict.test.js
git commit -m "feat(sidecar): sanitize the skills of a registry push"
```

---

### Task 6: Per-endpoint skills, the module gate, the skill decisions and the ack

Agent: `wiretap:wiretap-coder`. The user asked that the GM's per-module switch decide whether an add-on's skills reach
agents; this task stores each endpoint's sanitized skills, lists them through the router with the same
`allowedPluginModules` filter plugin tools get, holds a risky plugin skill until that endpoint's skill decisions allow
its exact version (owner ruling, spec section 6.6; the skill folder and `read_skill` both list through this one
filter), and reports the skill counts in the registry ack. Load
`wiretap:wiretap-codebase-core`, `wiretap:wiretap-mcp-bridge` (read its `references/bridge-pieces.md` before editing
`server/endpoints.ts` or `server/foundryBridge.ts`) and `wiretap:wiretap-plugin-api` (the module gate section).

**Files:**
- Modify: `server/endpoints.ts` (`Endpoint`, `EndpointRegistry` including `setSettings`, `Router`),
  `server/foundryBridge.ts` (`applyRegistry` and the returned bridge), `shared/protocol.js` (`BridgeRegistryAck` typedef
  only)
- Test: `tests/unit/endpoints.test.js`, `tests/unit/foundryBridge.registry.test.js`
- Modify (tests whose exact assertions change): `tests/integration/mcpSessions.test.js`,
  `tests/integration/scriptRegistry.test.js`

**Interfaces:**
- Consumes: Task 5's `RegistrySkill` (`server/skillRegistry.ts`, with `sha256` and `powers`), `RegistryOutcome` with
  `skills` and `skillsRefused`, `skillEntry()` and `registryPayload()` of `tests/unit/scriptFixtures.js`; Task 4's
  `SkillDecision` and `BridgeSettings.skillDecisions` (`shared/bridgeSettings.js`: an endpoint's `settings` already
  hold them sanitized, from the identify and every `BRIDGE_GATE_STATE` push); Task 3's `inspectSkill` (tests only).
- Produces:
  - `Endpoint.skills: RegistrySkill[]` (empty until the endpoint pushes any; kept on a re-identify of the same socket,
    exactly as `tools` is).
  - `EndpointRegistry.setSkills(socketId: string, skills: RegistrySkill[]): void`: replaces a registered socket's
    skills and notifies the subscribers; an unregistered socket is ignored.
  - `Router.skills(options?: InvokeOptions): RegistrySkill[]`: a copy of the skills of the endpoint a call with the
    same `endpoint` option would reach now (the same `pick` as `tools`), without (a) the plugin skills whose
    `moduleId` that endpoint's sanitized `allowedPluginModules` does not list and (b) the held skills: plugin skills
    whose `powers` is not empty and for which that endpoint's `settings.skillDecisions` holds no entry with the
    skill's `name`, its `sha256` and `decision: 'allow'` (Block, an allow for another hash and no entry all hold). A
    skill without `moduleId` is always kept, powers or not: a shipped-route entry is not held (Global Constraints, Trust). Empty when no endpoint
    is eligible. A listing aid, like `tools`; the folder mirror and `read_skill` read it at their own time, so a held
    skill already on disk leaves at the next sync.
  - `EndpointRegistry.setSettings(socketId, settings)` also notifies the subscribers when the `skillDecisions` list
    differs from the stored one (`JSON.stringify` of the two sanitized lists), so the folder re-syncs; a change of
    `backupFolder` alone notifies nothing, as today.
  - The bridge returned by `createFoundryBridge` gains `skills: Router['skills']` (the `FoundryBridge` type that
    `server/mcp.ts` uses follows).
  - Ack of an applied push: `{ ok: true, accepted, refused, skillsAccepted, skillsRefused }`. A refused payload or a
    throw clears the endpoint's tools and skills (fail closed) and logs `...; its tools and skills were cleared` in
    place of `...; its tools were cleared` (both lines). `BridgeRegistryAck` in `shared/protocol.js` documents
    `skillsAccepted` and `skillsRefused`.

- [ ] **Step 1: Write the failing tests.**

  `tests/unit/endpoints.test.js` (a local `skill(name, moduleId?)` builds a `RegistrySkill` with one `SKILL.md` file,
  `sha256: '0'.repeat(64)` and `powers: []`; a local `risky(name, moduleId, sha256)` builds one with a single
  `allowed-tools` power):
  - `setSkills` on a registered socket notifies once and `router.skills()` returns the skills; on `'ghost'` it changes
    nothing and does not notify.
  - With `allowedPluginModules: ['a']` on the endpoint's gate state, skills `[skill('wiretap'), skill('a__g', 'a'),
    skill('b__g', 'b')]` list as `['wiretap', 'a__g']`.
  - An agent endpoint and a human endpoint with different skills: `router.skills()` returns the agent's (the default
    order), `router.skills({ endpoint: 'human' })` the human's; no endpoint gives `[]`.
  - Pushing a new array into the returned list leaves `router.skills()` unchanged.
  - A `register` of the same socket with a new identity keeps its skills, as the existing test for `tools` asserts.
  - `holds a risky plugin skill until the endpoint allows its exact version`: with `allowedPluginModules: ['a']` and
    skills `[skill('wiretap'), risky('a__r', 'a', 'a'.repeat(64)), skill('a__g', 'a')]`, `settings.skillDecisions` of
    `[]` lists `['wiretap', 'a__g']`; `[{ name: 'a__r', sha256: 'b'.repeat(64), decision: 'allow' }]` the same;
    `[{ name: 'a__r', sha256: 'a'.repeat(64), decision: 'block' }]` the same; that entry with `decision: 'allow'`
    lists `['wiretap', 'a__r', 'a__g']`. A shipped skill with one power and no decision is listed.
  - `notifies when the skill decisions change and not for the Backup folder`: `setSettings` with a new
    `skillDecisions` list notifies once; the same list again, or only a new `backupFolder`, notifies nothing.

  `tests/unit/foundryBridge.registry.test.js`:
  - A push of `registryPayload([script('one')], { skills: [skillEntry(), skillEntry({ name: 'my-mod__bad', files:
    [] })] })` acks `{ ok: true, accepted: 1, refused: 0, skillsAccepted: 1, skillsRefused: 1 }` and
    `bridge.skills({})` lists `my-mod__guide` once `allowedPluginModules` lists `my-mod` (and `[]` before).
  - A refused payload (`{ apiVersion: 1, scripts: [] }`) clears earlier skills, and the log line ends `its tools and
    skills were cleared`; update the two existing regexes at lines ~192 and ~263 to the new ending.
  - After the socket disconnects, `bridge.skills({})` is `[]`.
  - A pushed risky skill (`skillEntry({ name: 'my-mod__risky', files: [{ path: 'SKILL.md', text:
    '---\nname: risky\ndescription: d\nallowed-tools: Read\n---\nB\n' }] })`) with `my-mod` allowed is not in
    `bridge.skills({})`; after a `BRIDGE_GATE_STATE` push whose `settings.skillDecisions` holds `{ name:
    'my-mod__risky', sha256: inspectSkill(<those files>).sha256, decision: 'allow' }` it is.

  `tests/integration/scriptRegistry.test.js` and `tests/integration/mcpSessions.test.js`: every registry ack they
  assert with `toEqual` gains `skillsAccepted: 0, skillsRefused: 0` (scriptRegistry near lines 44, 224, 244 and 255;
  mcpSessions near lines 447, 692 and 723). No other assertion in them changes here.
- [ ] **Step 2: Run to verify they fail.** Run `npx vitest run tests/unit/endpoints.test.js
  tests/unit/foundryBridge.registry.test.js`. Expected: FAIL (`setSkills` and `skills` missing).
- [ ] **Step 3: Implement** as pinned. `Router.skills` builds one `Set` of the allowed ids, as `tools` does, and one
  `Set` of `` `${name}\u0000${sha256}` `` for the `allow` decisions, so it is linear in skills plus list lengths.
- [ ] **Step 4: Run to verify they pass.** Run `npm test && npm run typecheck && npm run eslint`. Expected: PASS; exit
  0.
- [ ] **Step 5: Commit.**

```bash
git add server/endpoints.ts server/foundryBridge.ts shared/protocol.js tests/unit/endpoints.test.js \
   tests/unit/foundryBridge.registry.test.js tests/integration/mcpSessions.test.js \
   tests/integration/scriptRegistry.test.js
git commit -m "feat(sidecar): per-endpoint skills behind the module gate"
```

---

### Task 7: Client skill registry, file reading, `registerSkill` and the shipped skill

Agent: `wiretap:foundry-module-dev`. `registerSkill` returns a Promise that never rejects (owner ruling 3).
The user asked that an add-on register its skills at Foundry start next to its tools, and that Wiretap's own
skill reach agents the same way; this task adds the client skill registry, reads a skill's files from Foundry's static
module route, adds `api.registerSkill` and registers the shipped `wiretap` skill on a GM client. Load
`wiretap:wiretap-codebase-core`, `wiretap:wiretap-plugin-api`, `wiretap:wiretap-client`, `wiretap:wiretap-scripts`
(the script registry this one mirrors) and `foundry-vtt:foundry-vtt`.

**Files:**
- Create: `src/bridge/skillRegistry.js`, `src/bridge/skillFiles.js`, `src/bridge/shippedSkills.js`
- Modify: `src/bridge/pluginApi.js`, `src/hooks/OnceReady.js`, `lang/en.json` (the
  `WIRETAP.Settings.Gates.AllowedPluginModules.Hint` text only)
- Test: `tests/unit/skillRegistry.client.test.js`, `tests/unit/skillFiles.test.js`, `tests/unit/shippedSkills.test.js`
  (all new); `tests/unit/pluginApi.test.js`, `tests/unit/OnceReady.test.js`, `tests/unit/gateSettings.test.js`

**Interfaces:**
- Consumes: Task 5's `skillEntry()` and `skillText()` test helpers (`tests/unit/scriptFixtures.js`); Task 2's
  `validateSkillEntry`, `isSafeSkillPath`, `SKILL_FILE_NAME`, `SKILL_FILES_MAX`, `SkillEntry`,
  `SkillFile` (`$shared/skills.js`); `RegistrationOutcome` (`~/bridge/scripts/registry.js`: `{ ok: true, name } |
  { ok: false, reason }`); `isModuleId`; `PLUGIN_NAME_PATTERN`; `cleanForLog`; Foundry's
  `foundry.utils.getRoute(path)` (READ: `common/utils/helpers.mjs:702`, prefixes the route prefix and a leading `/`).
- Produces:
  - `src/bridge/skillRegistry.js`: `createSkillRegistry({ log?: (line: string) => void } = {}): SkillRegistry` with
    `register(entry: unknown, source: 'shipped' | 'plugin'): RegistrationOutcome`, `skills(): SkillEntry[]` (fresh
    copies, registration order), `subscribe(listener: () => void): () => void`, `track(pending: Promise<unknown>):
    void`, `settled(): Promise<void>` and `log` (default `console.warn`, the same default the script registry uses); and
    the singleton `skillRegistry = createSkillRegistry()`.
  - `src/bridge/skillFiles.js`: `readSkillFiles(moduleId: string, files: unknown, readText: (path: string) =>
    Promise<string>): Promise<{ ok: true, files: SkillFile[] } | { ok: false, reason: string }>` and
    `fetchModuleText(path: string): Promise<string>` (`fetch(foundry.utils.getRoute(path))`; a response that is not
    ok throws `Error(`HTTP ${status}`)`).
  - `src/bridge/pluginApi.js`: `createPluginApi({ registry, skills, isModuleActive, isGM, readText })` (new options
    `skills: SkillRegistry`, `isGM: () => boolean`, `readText: (path: string) => Promise<string>`); the frozen API gains
    `registerSkill(input: unknown): Promise<RegistrationOutcome>`; `PluginApi` and a new `PluginSkillInput { moduleId:
    string, name: string, files: string[] }` typedef; `pluginApi` is built with `skills: skillRegistry`, `isGM: () =>
    game.user?.isGM === true`, `readText: fetchModuleText`.
  - `src/bridge/shippedSkills.js`: `SHIPPED_SKILL_FILES = Object.freeze(['skills/wiretap/SKILL.md'])` and
    `registerShippedSkills({ skills = skillRegistry, readText = fetchModuleText } = {}): Promise<RegistrationOutcome>`.

**Rules this task pins:**
- `readSkillFiles`: `files` is an array of 1 to `SKILL_FILES_MAX` (32) strings, each `isSafeSkillPath`, the first
  ending in the segment `SKILL.md`; the skill folder is the first path without its last segment; every other path
  starts with that folder followed by `/` (or the folder is empty). It reads `modules/<moduleId>/<path>` for each file
  (all at once) and returns paths relative to the skill folder, `SKILL.md` first. Reasons:
  `files lists the skill's files relative to your module folder, SKILL.md first, for example
  ['skills/<name>/SKILL.md', 'skills/<name>/references/fields.md']` (shape, unsafe path or first file);
  `file "${path}" is outside the skill folder "${folder}": list only files under the folder of SKILL.md`;
  `file "${path}" could not be read from modules/${moduleId}/${path}: ${cause}` (cause through `describeCause` of
  `shared/logText.js`, 120 bytes). Paths are echoed cut to 64 bytes with `cleanForLog`.
- `SkillRegistry.register`: a `'plugin'` source needs an own `moduleId` (`a plugin skill needs its moduleId`), a
  `'shipped'` source has none (`a shipped skill has no moduleId`); then `validateSkillEntry`; then a name equal to a
  registered one compared in lower case is refused: `name "${name}" is already registered: choose another skill name`
  (name cut to 64 bytes). Each refusal logs `Wiretap | skill registry refused "${label}": ${reason}` (label cut to 48
  bytes). The stored entry is a deep copy of the raw entry (the client sends the raw `SKILL.md`; the sidecar rewrites
  the name). A listener runs after each accepted skill only; a throwing listener is logged and skipped. No bound on
  the number of skills.
- `track(pending)` keeps a promise until it settles; `settled()` resolves, never rejecting, once every promise tracked
  before the call has settled (`Promise.allSettled` over a copy of the tracked set). `registerSkill` passes its outcome
  promise to `skills.track` before it returns, on every client, so Wiretap's startup notice (Task 9) can wait for the
  add-ons' registrations.
- `registerSkill(input)` never rejects. Order: not one plain object → `registerSkill takes one object: { moduleId, name,
  files }`; own properties only; a well-formed inactive `moduleId` → `moduleId "${id}" is not an active module in this
  world: pass your own module's id and enable the module`; a short name already prefixed → `name already starts with
  "${prefix}"; pass only the short name, Wiretap adds the prefix`; a short name not of `PLUGIN_NAME_PATTERN` → `name is
  your skill's short name: one or more of A-Z, a-z, 0-9, _ and -; Wiretap adds "${prefix}" itself`; on a client that is
  not a GM it then resolves `{ ok: true, name: '<moduleId>__<name>' }` without reading or registering (only a GM client
  connects to the sidecar); on a GM it calls `readSkillFiles(moduleId, files, readText)` and
  `skills.register({ moduleId, name: full, files }, 'plugin')`. A malformed `moduleId` goes on to the registry, whose
  check gives the module-id reason. API-level refusals log `Wiretap | plugin skill refused "${label}": ${reason}`
  through `skills.log`; any throw resolves `{ ok: false, reason: 'the registration could not be processed' }`.
- `registerShippedSkills` reads `SHIPPED_SKILL_FILES` from module `wiretap` and registers `{ name: 'wiretap', files }`
  as `'shipped'`; a failure logs `Wiretap | shipped skill "wiretap" was not registered: ${reason}` through `skills.log`
  and resolves the refusal.
- `OnceReady.js` (GM branch, in this order): `connection.connect(...)`, `registerShippedScripts()`,
  `void registerShippedSkills()`, `initFoundryBridge(connection)`; then, on every client, the hook as today. The JSDoc
  says the shipped skill reaches the registry once its file is read, and the registry push follows.
- `lang/en.json` hint, exact text: `Comma-separated ids of the modules whose plugin tools and skills agents may use. A
  plugin tool is arbitrary code with GM authority and can call game.settings.set, so listing a module lets an agent
  change any gate; a plugin skill is instructions the agent follows with the same trust, and one that can run commands
  on this computer also waits for your choice in Review add-on skills. List only modules you trust. Empty by default.`

- [ ] **Step 1: Write the failing tests.**

  `tests/unit/skillRegistry.client.test.js` (`lines` collects `log`; `skillEntry` and `skillText` from
  `tests/unit/scriptFixtures.js`):

```js
it('registers a plugin skill and returns copies in registration order', () => {
   expect(registry.register(skillEntry(), 'plugin')).toEqual({ ok: true, name: 'my-mod__guide' });
   const [stored] = registry.skills();
   expect(stored).toEqual(skillEntry());
   stored.files.length = 0;
   expect(registry.skills()[0].files).toHaveLength(1);
});

it('refuses a source mismatch, an invalid entry and a name repeated without case', () => {
   expect(registry.register(skillEntry(), 'shipped').reason).toBe('a shipped skill has no moduleId');
   expect(registry.register({ name: 'wiretap', files: skillEntry().files }, 'plugin').reason)
      .toBe('a plugin skill needs its moduleId');
   expect(registry.register(skillEntry({ files: [] }), 'plugin').ok).toBe(false);
   registry.register(skillEntry(), 'plugin');
   expect(registry.register(skillEntry({ moduleId: 'My-mod', name: 'My-mod__Guide' }), 'plugin').reason)
      .toBe('name "My-mod__Guide" is already registered: choose another skill name');
   expect(lines.at(-1)).toBe('Wiretap | skill registry refused "My-mod__Guide": name "My-mod__Guide" is already '
      + 'registered: choose another skill name');
});

it('tells listeners about accepted skills only and survives a throwing listener', () => {
   const heard = [];
   registry.subscribe(() => { throw new Error('bad'); });
   registry.subscribe(() => heard.push('x'));
   registry.register(skillEntry({ files: [] }), 'plugin');
   registry.register(skillEntry(), 'plugin');
   expect(heard).toEqual(['x']);
});

it('settles once every tracked registration has settled', async () => {
   let release;
   registry.track(new Promise((resolve) => { release = resolve; }));
   let done = false;
   const waiting = registry.settled().then(() => { done = true; });
   await Promise.resolve();
   expect(done).toBe(false);
   release();
   await waiting;
   expect(done).toBe(true);
   await expect(registry.settled()).resolves.toBeUndefined();
});
```

  `tests/unit/skillFiles.test.js` (`reads` records each path given to a fake `readText` that answers ``text of
  ${path}``, except `SKILL.md` paths, answered with `skillText('guide')`):
  - `readSkillFiles('my-mod', ['skills/guide/SKILL.md', 'skills/guide/references/a.md'], readText)` resolves `{ ok:
    true, files: [{ path: 'SKILL.md', text: skillText('guide') }, { path: 'references/a.md', text: 'text of
    modules/my-mod/skills/guide/references/a.md' }] }` and `reads` equals the two `modules/my-mod/...` paths.
  - `['skills/guide/README.md']`, `[]`, `'x'`, `['skills/../SKILL.md']` resolve the shape reason;
    `['skills/guide/SKILL.md', 'skills/other/a.md']` resolves `file "skills/other/a.md" is outside the skill folder
    "skills/guide": list only files under the folder of SKILL.md`; a `readText` that rejects with `new Error('HTTP
    404')` resolves `file "skills/guide/SKILL.md" could not be read from modules/my-mod/skills/guide/SKILL.md: HTTP
    404`.
  - `fetchModuleText('modules/my-mod/a.md')` with `globalThis.fetch` stubbed and `foundry.utils.getRoute` stubbed as
    `(p) => `/${p}`` calls `fetch('/modules/my-mod/a.md')` and returns the body; a 404 response rejects with
    `HTTP 404`.

  `tests/unit/pluginApi.test.js` (extend `beforeEach`: `skills = createSkillRegistry({ log: (l) => lines.push(l) })`,
  `gm = true`, a fake `readText` as above, `api = createPluginApi({ registry, skills, isModuleActive, isGM: () => gm,
  readText })`; `skillInput(overrides)` returns `{ moduleId: 'my-mod', name: 'guide', files:
  ['skills/guide/SKILL.md'], ...overrides }`):
  - `await api.registerSkill(skillInput())` is `{ ok: true, name: 'my-mod__guide' }` and `skills.skills()` holds it with
    `files[0].text` equal to `skillText('guide')` (raw, not rewritten).
  - With `gm = false` it resolves `{ ok: true, name: 'my-mod__guide' }`, `readText` is never called and
    `skills.skills()` is empty.
  - `registerSkill(null)` resolves `{ ok: false, reason: 'registerSkill takes one object: { moduleId, name, files }' }`;
    the inactive-module, prefixed-name and bad-short-name reasons resolve the pinned texts; a `readText` answering text
    without frontmatter resolves the reason `SKILL.md must start with YAML frontmatter: ...` (the full Task 2 text); a
    getter that throws resolves `the registration could not be processed`; none rejects.
  - `Object.isFrozen(api)` stays true and `typeof api.registerSkill` is `'function'`.
  - `registerSkill` tracks its registration: after `api.registerSkill(skillInput())` without awaiting it, `await
    skills.settled()` and `skills.skills()` holds `my-mod__guide`.

  `tests/unit/shippedSkills.test.js`: `registerShippedSkills({ skills, readText })` reads
  `modules/wiretap/skills/wiretap/SKILL.md` and resolves `{ ok: true, name: 'wiretap' }`; a rejecting `readText` logs
  `Wiretap | shipped skill "wiretap" was not registered: file "skills/wiretap/SKILL.md" could not be read from
  modules/wiretap/skills/wiretap/SKILL.md: HTTP 404` and resolves `ok: false`.

  `tests/unit/OnceReady.test.js`: mock `~/bridge/shippedSkills.js` as `{ registerShippedSkills: () =>
  calls.push('registerShippedSkills') }`; the GM test expects `['connect:http://127.0.0.1:31416',
  'registerShippedScripts', 'registerShippedSkills', 'initFoundryBridge', 'hook:wiretap.registerTools:true']`; the
  non-GM test still expects `['hook:wiretap.registerTools:true']`.

  `tests/unit/gateSettings.test.js`: the `allowedPluginModules` hint matches `/plugin tools and skills/` and still
  matches `/arbitrary code/i`.
- [ ] **Step 2: Run to verify they fail.** Run `npx vitest run tests/unit/skillRegistry.client.test.js
  tests/unit/skillFiles.test.js tests/unit/shippedSkills.test.js tests/unit/pluginApi.test.js
  tests/unit/OnceReady.test.js tests/unit/gateSettings.test.js`. Expected: FAIL (modules missing; no `registerSkill`).
- [ ] **Step 3: Implement** the three new files, `registerSkill`, the `OnceReady.js` order and the hint as pinned.
- [ ] **Step 4: Run to verify they pass.** Run the Step 2 command, then `npm test && npm run eslint`. Expected:
  PASS; eslint exits 0. (No build here: `dist/` is a one-at-a-time resource that Task 15 holds.)
- [ ] **Step 5: Commit.**

```bash
git add src/bridge/skillRegistry.js src/bridge/skillFiles.js src/bridge/shippedSkills.js src/bridge/pluginApi.js \
   src/hooks/OnceReady.js lang/en.json tests/unit/skillRegistry.client.test.js tests/unit/skillFiles.test.js \
   tests/unit/shippedSkills.test.js tests/unit/pluginApi.test.js tests/unit/OnceReady.test.js \
   tests/unit/gateSettings.test.js
git commit -m "feat(client): registerSkill, the client skill registry and the shipped skill"
```

---

### Task 8: The registry push carries skills

Agent: `wiretap:foundry-module-dev`. The user asked that skills travel to the sidecar with the tools; this task makes
the GM client's `bridge:registry` push `{ apiVersion, scripts, skills }`, leaves plugin skills out before plugin tools
when the push would pass the bound, and pushes again whenever a skill registers. Load `wiretap:wiretap-codebase-core`,
`wiretap:wiretap-plugin-api` (the push bound section) and `wiretap:wiretap-client`.

**Files:**
- Modify: `src/bridge/scripts/registryPayload.js`, `src/bridge/foundryBridge.js` (`initFoundryBridge`: the push and
  its subscription only)
- Test: `tests/unit/registryPayload.test.js`, `tests/unit/foundryBridge.scripts.test.js`

**Interfaces:**
- Consumes: Task 7's `SkillRegistry` (`skills()`, `subscribe(listener)`) and `skillRegistry`
  (`~/bridge/skillRegistry.js`); `SkillEntry`; `skillEntry()` of `tests/unit/scriptFixtures.js`.
- Produces:
  - `buildRegistryPayload(definitions: ScriptDefinition[], skills: SkillEntry[], log: (line: string) => void):
    ScriptRegistryPayload` returning `{ apiVersion, scripts, skills }`.
  - `initFoundryBridge(connection, { scripts?, skills? } = {})`: `skills` defaults to `skillRegistry`; both registries'
    `subscribe` feed the one queued push; the push is `buildRegistryPayload(scripts.definitions(), skills.skills(),
    scripts.log)`.

**Rules this task pins:**
- Leave-out order while the serialized payload is over `REGISTRY_WIRE_MAX_BYTES` (900,000): first plugin skills (an
  own `moduleId`), largest serialized entry first, among equal sizes the later registration first; then plugin tools
  in their existing order; a shipped skill and the shipped tools are never left out; the kept entries stay in
  registration order; each entry's JSON is measured once. Each left-out skill logs
  `Wiretap | registry push left out plugin skill "<name>": the registry message would exceed 900000 bytes (the
  sidecar's Socket.IO message bound is 1000000 bytes)`, before any left-out tool's line.
- The ack warning, when `ack.refused > 0` or `ack.skillsRefused > 0`: `Wiretap | bridge registry: the sidecar
  accepted ${accepted} and refused ${refused} scripts, accepted ${skillsAccepted} and refused ${skillsRefused}
  skills; the sidecar log gives the reasons.`

- [ ] **Step 1: Write the failing tests.**

  `tests/unit/registryPayload.test.js` (a local `big(name, bytes, moduleId?)` builds a skill entry whose `SKILL.md`
  text pads to about `bytes`):
  - Under the bound, `buildRegistryPayload([shipped], [skillEntry()], log)` equals `{ apiVersion: 1, scripts:
    [shipped], skills: [skillEntry()] }` and logs nothing.
  - Over the bound with two 400,000-byte plugin skills `a__s` and `b__s` (b registered later), a 300,000-byte plugin
    tool and a shipped skill: the payload keeps the tool and the shipped skill, leaves out `b__s` then `a__s` only as
    far as needed, and the log lines name skills before any tool; `utf8Bytes(JSON.stringify(payload)) <= 900_000`.
  - A shipped skill alone over the bound is kept (and the payload is returned over the bound).
  `tests/unit/foundryBridge.scripts.test.js`:
  - After an ok identify ack the emitted payload equals `{ apiVersion: SCRIPT_API_VERSION, scripts: [...], skills:
    [] }` (update the three existing payload assertions to carry `skills`).
  - A skill registered on the injected skill registry while identified emits one push holding it; a script and a skill
    registered in the same task share one push.
  - An ack `{ ok: true, accepted: 2, refused: 0, skillsAccepted: 1, skillsRefused: 1 }` warns the pinned text.
- [ ] **Step 2: Run to verify they fail.** Run `npx vitest run tests/unit/registryPayload.test.js
  tests/unit/foundryBridge.scripts.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** as pinned; keep `queueMicrotask` coalescing (one push per task).
- [ ] **Step 4: Run to verify they pass.** Run `npm test && npm run eslint`. Expected: PASS; exit 0.
- [ ] **Step 5: Commit.**

```bash
git add src/bridge/scripts/registryPayload.js src/bridge/foundryBridge.js tests/unit/registryPayload.test.js \
   tests/unit/foundryBridge.scripts.test.js
git commit -m "feat(client): the registry push carries skills"
```

---

### Task 9: The skill review window, its settings menu and the startup notice

Agent: `wiretap:foundry-module-dev`. The owner ruled (spec section 6.6) that the GM sees every held skill in a review
window (ApplicationV2 with Svelte) with its module, name, reasons and Allow / Block buttons, and the current decisions
so they can be changed; that a notice at GM startup says how many add-on skills need review and opens the window; and
that a button in Wiretap's settings (a settings menu) opens it too. This task builds those three pieces on the GM
client. They write Task 4's `wiretap.skillDecisions` setting, which the sidecar judges (Task 6). Load
`wiretap:wiretap-codebase-core`, `wiretap:wiretap-client` (the sidebar tab, `src/apps/WiretapSidebarTab.js`, is the
ApplicationV2 + Svelte mount this window follows), `foundry-vtt:foundry-svelte`, `web-ui:svelte-5`,
`foundry-vtt:foundry-applications` and `wiretap:wiretap-build-test` (component tests with `@testing-library/svelte`).

**Files:**
- Create: `src/bridge/skillReview.js`, `src/bridge/skillReviewNotice.js`, `src/apps/SkillReviewApp.js`,
  `src/components/SkillReview.svelte`, `src/settings/skillReviewMenu.js`
- Modify: `src/hooks/OnceInit.js` (one call), `src/hooks/OnceReady.js` (one call), `lang/en.json` (the new
  `WIRETAP.SkillReview` block only)
- Test: `tests/unit/skillReview.test.js`, `tests/unit/SkillReview.test.js`, `tests/unit/skillReviewNotice.test.js`
  (all new); `tests/unit/OnceInit.test.js`, `tests/unit/OnceReady.test.js`

**Interfaces:**
- Consumes: Task 3's `inspectSkill` and `SkillPower` (`$shared/skills.js`); Task 4's `SkillDecision` and
  `readBridgeSettings()` (`~/bridge/bridgeSettings.js`); Task 7's `SkillRegistry` (`skills()`, `subscribe`, `track`,
  `settled`), `createSkillRegistry` and `skillRegistry` (`~/bridge/skillRegistry.js`); `skillEntry()` of
  `tests/unit/scriptFixtures.js`. Foundry: `foundry.applications.api.ApplicationV2`; `game.settings.registerMenu` (READ
  `client/helpers/client-settings.mjs:185-194`: the type must be an ApplicationV2 subclass; the settings window opens
  it with `new menu.type()` then `render(true)`, READ `client/applications/settings/config.mjs:206-213`);
  `ui.notifications.info` (READ `client/applications/ui/notifications.mjs`: it returns the notification, whose `id` is
  set at once; a shown notice is an `<li class="notification" data-id="<id>">` inside `<ol id="notifications">`, and a
  click on it removes it).
- Produces:
  - `src/bridge/skillReview.js`: typedef `ReviewRow { moduleId: string, name: string, sha256: string, powers:
    SkillPower[], state: 'review' | 'changed' | 'allowed' | 'blocked' }`; `reviewRows(entries: SkillEntry[], decisions:
    SkillDecision[]): ReviewRow[]`; `countNeedingReview(rows: ReviewRow[]): number`; `withDecision(decisions:
    SkillDecision[], name: string, sha256: string, decision: 'allow' | 'block'): SkillDecision[]`;
    `writeSkillDecisions(decisions: SkillDecision[]): Promise<void>`.
  - `src/apps/SkillReviewApp.js`: `export default class SkillReviewApp extends
    foundry.applications.api.ApplicationV2`; `export function openSkillReview(): Promise<SkillReviewApp>`.
  - `src/components/SkillReview.svelte`: props `{ skills: SkillRegistry, read: () => SkillDecision[], write:
    (decisions: SkillDecision[]) => Promise<void> }`.
  - `src/settings/skillReviewMenu.js`: `SKILL_REVIEW_MENU = 'skillReview'`; `registerSkillReviewMenu(): void`.
  - `src/bridge/skillReviewNotice.js`: `noticeSkillReview({ skills, read, open } = {}): Promise<number>` (defaults
    `skillRegistry`, `() => readBridgeSettings().skillDecisions` and `openSkillReview`), resolving the count it
    announced (0 when it showed nothing).

**Rules this task pins:**
- `reviewRows`: one row per entry with an own `moduleId` whose `inspectSkill(entry.files).powers` is not empty, in
  registry order; shipped skills and plain plugin skills give no row, and the module gate plays no part, so the GM can
  decide before allowing a module. `state` comes from the decision whose `name` equals the row's: none → `review`; a
  different `sha256` → `changed`; else `allowed` or `blocked` from its `decision`. `countNeedingReview` counts the
  `review` and `changed` rows.
- `withDecision`: a fresh array; the decision for `name` is replaced in place by `{ name, sha256, decision }`, or
  appended when there is none; every other decision is kept in order, including those of skills not registered now
  (they are not shown).
- `writeSkillDecisions(decisions)` is `game.settings.set('wiretap', 'skillDecisions', decisions)`.
- `SkillReviewApp` follows `WiretapSidebarTab.js`: Svelte `mount` in `_replaceHTML` on the first render, `unmount` in
  `_onClose`. `DEFAULT_OPTIONS = { classes: ['wiretap-skill-review'], window: { title: 'WIRETAP.SkillReview.Title',
  icon: 'fa-solid fa-shield-halved', resizable: true }, position: { width: 640, height: 'auto' } }`, with no fixed
  `id`: the settings window builds a new instance on every click. It mounts `SkillReview` with `{ skills:
  skillRegistry, read: () => readBridgeSettings().skillDecisions, write: writeSkillDecisions }`. `openSkillReview()`
  is `new SkillReviewApp().render({ force: true })`.
- `SkillReview.svelte` (Svelte 5 runes; `<style lang="scss">` with no `:global`; every string through
  `game.i18n.localize` or `game.i18n.format`): `entries` is `$state(skills.skills())`, refreshed by a `skills.subscribe`
  listener set up in an `$effect` that returns the unsubscribe; `decisions` is `$state(read())`; `rows` is
  `$derived(reviewRows(entries, decisions))`. A paragraph `WIRETAP.SkillReview.Intro` heads the window. With no row it
  shows `WIRETAP.SkillReview.Empty`. Otherwise one `<li data-skill={row.name}>` per row: `WIRETAP.SkillReview.Module`
  formatted with `{ module: row.moduleId }`, the name, the state text `WIRETAP.SkillReview.State.<Review | Changed |
  Allowed | Blocked>`, each power as its `reason` followed by its `snippet` in a `<code>` (left out when the snippet is
  empty), then the buttons `WIRETAP.SkillReview.Allow` and `WIRETAP.SkillReview.Block`. The button of the current
  decision (`allowed` → Allow, `blocked` → Block) is disabled, and both are disabled while a write runs. A click calls
  `write(withDecision(decisions, row.name, row.sha256, choice))`, then sets `decisions = read()`. Snippets and names
  are rendered as text (`{snippet}`), never with `{@html}`: they are add-on text.
- `registerSkillReviewMenu()`: `game.settings.registerMenu('wiretap', SKILL_REVIEW_MENU, { name:
  'WIRETAP.SkillReview.Menu.Name', label: 'WIRETAP.SkillReview.Menu.Label', hint: 'WIRETAP.SkillReview.Menu.Hint',
  icon: 'fa-solid fa-shield-halved', type: SkillReviewApp, restricted: true })`. `OnceInit.js` calls it right after
  `registerBridgeSettings()`, with a one-line comment.
- `noticeSkillReview`: awaits `skills.settled()`, so every `registerSkill` started in the `wiretap.registerTools` hook
  has finished, then counts `countNeedingReview(reviewRows(skills.skills(), read()))`. At 0 it shows nothing.
  Otherwise it calls `ui.notifications.info(key, { format: { count: String(count) }, permanent: true })` with key
  `WIRETAP.SkillReview.NoticeOne` for 1 and `WIRETAP.SkillReview.Notice` above, and adds one `click` listener to
  `document.getElementById('notifications')` that calls `open()` when the click lands inside an `li.notification` whose
  `data-id` is the returned notification's `id`, then removes itself. The notice is permanent so it waits for the GM;
  Foundry's own listener removes it on the same click.
- `OnceReady.js`, GM branch, after `Hooks.callAll('wiretap.registerTools', pluginApi)`: `void noticeSkillReview()`;
  the JSDoc says it runs after the hook so every add-on's `registerSkill` has started.
- `lang/en.json`, exact texts under `WIRETAP.SkillReview`:
  - `Title`: `Review add-on skills`
  - `Intro`: `These add-on skills can run commands or tools on this computer when an agent loads them. Each one reaches
    agents only after you allow this exact version; a changed skill waits for your choice again.`
  - `Empty`: `No add-on skill can run commands. Nothing needs your choice.`
  - `Module`: `Module: {module}`
  - `State.Review`: `Waiting for your choice`; `State.Changed`: `Changed since your choice; waiting for your choice`;
    `State.Allowed`: `Allowed (this version)`; `State.Blocked`: `Blocked`
  - `Allow`: `Allow`; `Block`: `Block`
  - `Menu.Name`: `Add-on skills that can run commands`; `Menu.Label`: `Review add-on skills`; `Menu.Hint`: `Allow or
    block each add-on skill that can run commands or tools on this computer.`
  - `Notice`: `Wiretap: {count} add-on skills can run commands on this computer and wait for your choice. Click this
    notice to review them.`
  - `NoticeOne`: `Wiretap: 1 add-on skill can run commands on this computer and waits for your choice. Click this
    notice to review it.`

- [ ] **Step 1: Write the failing tests.**

  `tests/unit/skillReview.test.js` (`risky(name)` returns `skillEntry({ name: `my-mod__${name}`, files: [{ path:
  'SKILL.md', text: `---\nname: ${name}\ndescription: d\nallowed-tools: Read\n---\nB\n` }] })`; `sha(entry)` is
  `inspectSkill(entry.files).sha256`):

```js
it('lists only risky plugin skills, in registry order, with their powers', () => {
   const rows = reviewRows([skillEntry(), risky('a'), { name: 'wiretap', files: risky('x').files }, risky('b')], []);
   expect(rows.map((row) => row.name)).toEqual(['my-mod__a', 'my-mod__b']);
   expect(rows[0]).toEqual({ moduleId: 'my-mod', name: 'my-mod__a', sha256: sha(risky('a')),
      powers: inspectSkill(risky('a').files).powers, state: 'review' });
});

it('reads each row state from the decision for its name and hash', () => {
   const a = risky('a');
   const state = (decisions) => reviewRows([a], decisions)[0].state;
   expect(state([{ name: 'my-mod__a', sha256: sha(a), decision: 'allow' }])).toBe('allowed');
   expect(state([{ name: 'my-mod__a', sha256: sha(a), decision: 'block' }])).toBe('blocked');
   expect(state([{ name: 'my-mod__a', sha256: '0'.repeat(64), decision: 'allow' }])).toBe('changed');
   const decided = [{ name: 'my-mod__a', sha256: '0'.repeat(64), decision: 'block' }];
   expect(countNeedingReview(reviewRows([a, risky('b')], decided))).toBe(2);
});

it('replaces the decision for one name and keeps the others in order', () => {
   const others = [{ name: 'x__y', sha256: '1'.repeat(64), decision: 'block' }];
   const once = withDecision(others, 'my-mod__a', '2'.repeat(64), 'allow');
   expect(once).toEqual([...others, { name: 'my-mod__a', sha256: '2'.repeat(64), decision: 'allow' }]);
   expect(once).not.toBe(others);
   expect(withDecision(once, 'x__y', '3'.repeat(64), 'allow')[0])
      .toEqual({ name: 'x__y', sha256: '3'.repeat(64), decision: 'allow' });
});

it('writes the decisions to the wiretap.skillDecisions setting', async () => {
   const set = vi.spyOn(game.settings, 'set');
   await writeSkillDecisions([]);
   expect(set).toHaveBeenCalledWith('wiretap', 'skillDecisions', []);
});
```

  `tests/unit/SkillReview.test.js` (`render(SkillReview, { props: { skills, read, write } })` with `skills =
  createSkillRegistry()` holding `risky('a')`, `read = () => stored` over a local `stored` list and `write =
  vi.fn(async (next) => { stored = next; })`; `game.i18n` returns the key, so labels are keys and reasons are the
  shared English texts):
  - `shows each risky skill with its module, reasons and snippet`: the name `my-mod__a`, the reason `Pre-approves
    tools, so the agent can use them without asking` and a `code` element with the text `allowed-tools: Read` are
    shown inside `[data-skill="my-mod__a"]`.
  - `allows a skill by its exact hash and shows the new state`: a click on the row's
    `WIRETAP.SkillReview.Allow` button calls `write` with `[{ name: 'my-mod__a', sha256: sha(risky('a')), decision:
    'allow' }]`; then `WIRETAP.SkillReview.State.Allowed` shows and the Allow button is disabled.
  - `blocks a skill`: the same with Block, `decision: 'block'` and `WIRETAP.SkillReview.State.Blocked`.
  - `shows a skill registered while the window is open`: `skills.register(risky('b'), 'plugin')` after the render;
    after `await tick()` its row shows.
  - `shows the empty text when no skill can run commands`: a registry holding only `skillEntry()` shows
    `WIRETAP.SkillReview.Empty`.
  - `renders a snippet as text, not markup`: a risky skill whose frontmatter line is `allowed-tools: <img src=x
    onerror=alert(1)>` renders no `img` element, and its `code` text contains `<img`.

  `tests/unit/skillReviewNotice.test.js` (`document.body.innerHTML = '<ol id="notifications"></ol>'`;
  `ui.notifications.info` stubbed with `vi.fn()` that appends `<li class="notification" data-id="7">` to the list and
  returns `{ id: 7 }`; `open = vi.fn()`; `read = () => []`):
  - `announces how many skills need review once the registrations settle`: a registry holding `risky('a')` and
    `risky('b')` resolves `2`, and `info` was called once with `('WIRETAP.SkillReview.Notice', { format: { count: '2' },
    permanent: true })`.
  - `uses the one-skill text for one skill`: the key is `WIRETAP.SkillReview.NoticeOne`.
  - `shows nothing when every risky skill is decided for its version`: with `read` answering an allow decision for
    `risky('a')`'s hash and a registry holding only it, it resolves `0` and `info` is not called.
  - `waits for a registration still reading its files`: a tracked promise that registers `risky('a')` and resolves
    only after `noticeSkillReview` was called; the call resolves `1`.
  - `opens the review once when its notice is clicked`: a click on the `li` with `data-id="7"` calls `open` once; a
    second click does not call it again; a click on another `li.notification` (`data-id="8"`) does not call it.

  `tests/unit/OnceInit.test.js`: mock `~/apps/SkillReviewApp.js` as `{ default: class {}, openSkillReview: vi.fn() }`
  (as `WiretapSidebarTab.js` is mocked) and give the test's `game.settings` a `registerMenu: vi.fn()`; new test
  `registers the skill review menu for GMs`: `registerMenu` was called with `('wiretap', 'skillReview',
  expect.objectContaining({ label: 'WIRETAP.SkillReview.Menu.Label', restricted: true }))`.

  `tests/unit/OnceReady.test.js`: mock `~/bridge/skillReviewNotice.js` as `{ noticeSkillReview: () =>
  calls.push('noticeSkillReview') }`; the GM test expects the order to end `'initFoundryBridge',
  'hook:wiretap.registerTools:true', 'noticeSkillReview'`; the non-GM test still expects
  `['hook:wiretap.registerTools:true']`.
- [ ] **Step 2: Run to verify they fail.** Run `npx vitest run tests/unit/skillReview.test.js
  tests/unit/SkillReview.test.js tests/unit/skillReviewNotice.test.js tests/unit/OnceInit.test.js
  tests/unit/OnceReady.test.js`. Expected: FAIL (modules missing; no menu; no notice call).
- [ ] **Step 3: Implement** the five new files, the two hook calls and the strings as pinned.
- [ ] **Step 4: Run to verify they pass.** Run the Step 2 command, then `npm test && npm run eslint && npm run
  stylelint`. Expected: PASS; both linters exit 0. (No build here: `dist/` is a one-at-a-time resource that Task 15
  holds.)
- [ ] **Step 5: Commit.**

```bash
git add src/bridge/skillReview.js src/bridge/skillReviewNotice.js src/apps/SkillReviewApp.js \
   src/components/SkillReview.svelte src/settings/skillReviewMenu.js src/hooks/OnceInit.js src/hooks/OnceReady.js \
   lang/en.json tests/unit/skillReview.test.js tests/unit/SkillReview.test.js tests/unit/skillReviewNotice.test.js \
   tests/unit/OnceInit.test.js tests/unit/OnceReady.test.js
git commit -m "feat(client): the skill review window, its settings menu and the startup notice"
```

---

### Task 10: The skill folder writer and the mirror

Agent: `wiretap:wiretap-coder`. The user asked that the `claude` launched from Wiretap's terminal see the allowed
skills as native skills and see changes without a restart; this task writes the allowed skills to
`<root>/.wiretap/skills-<mcpPort>/.claude/skills/` and keeps that folder equal to the skills the router's default
order lists, recycling removed skills and files with `trash`. Load `wiretap:wiretap-codebase-core`,
`wiretap:wiretap-sidecar` (`server/mcpConfigFile.ts`: the symbolic-link refusal and modes this file follows) and
`wiretap:wiretap-backups` (`server/backups.ts`, today the only `trash` importer, and `tests/unit/backupTestHelpers.js`).

**Files:**
- Create: `server/skillFolder.ts`
- Modify: `tests/unit/noPermanentDelete.test.js` (the importer list becomes `['server/backups.ts',
  'server/skillFolder.ts']`; the test name says the two files)
- Test: `tests/unit/skillFolder.test.js` (new, `// @vitest-environment node`)

**Interfaces:**
- Consumes: Task 5's `RegistrySkill`; `TrashFunction` (type, `server/backups.ts`); `defaultConfigRoot` and
  `refuseSymbolicLink` (`server/mcpConfigFile.ts`); `createLogThrottle` (`server/logThrottle.ts`); `describeCause`;
  `scratchRoot(prefix)` and `fakeTrash(binDir)` (`tests/unit/backupTestHelpers.js`).
- Produces (`server/skillFolder.ts`):
  - `export function skillsAddDir(mcpPort: number, root: string = defaultConfigRoot()): string` →
    `<root>/.wiretap/skills-<mcpPort>`.
  - `export function ensureSkillsDir(mcpPort: number, root: string = defaultConfigRoot()): string`: creates
    `<addDir>/.claude/skills` (`mkdirSync` recursive, mode 0o700, on creation only), `lstat`-refuses each of `.wiretap`,
    `skills-<port>`, `.claude` and `skills` when it is a symbolic link (message `refusing to use the skill folder:
    <path> is a symbolic link`), returns the add-dir path.
  - `export interface SkillFolderOptions { root?: string; trash?: TrashFunction; log?: (line: string) => void }`
    (defaults: the module root, the `trash` package, `console.log`).
  - `export interface SkillFolder { addDir: string; ensure(): string; sync(skills: RegistrySkill[]): Promise<boolean>
    }` (`sync` resolves `true` when no step failed, `false` when any failure was logged) and `export function
    createSkillFolder(mcpPort: number, options?: SkillFolderOptions): SkillFolder`.
  - `export interface SkillMirror { idle(): Promise<void>; dispose(): void }` and
    `export function startSkillMirror(bridge: { skills: (options?: object) => RegistrySkill[]; subscribe: (listener:
    () => void) => () => void }, folder: SkillFolder): SkillMirror`.

**Rules this task pins:**
- `sync(skills)` never rejects; it resolves `false` when any failure below was logged and `true` otherwise. In order:
  (1) `ensure()`; (2) every entry of the skills directory whose name is not a
  wanted skill name (exact match) is recycled; (3) per wanted skill: its folder is created when missing; every existing
  file below it whose relative path is not wanted (exact match) is recycled, then every existing directory below it
  that holds no wanted path is recycled; (4) per wanted file: missing parent directories are created (0o700), and the
  file is written (0o600 on creation, overwrite) only when it is missing or its text differs. Recycling is
  `trash([path], { glob: false })`. Recycling before writing makes a name or path that changed only in case land
  correctly on Windows.
- Symbolic links: every directory and file the sync would enter, write or recycle is `lstat`-checked first; a symbolic
  link (a junction on Windows reports as one) is never followed, written through or recycled: it is left in place,
  one line is logged, and the skill it belongs to is left as it is (other skills go on). Residual risk, stated in the
  file comment as `mcpConfigFile.ts` states it: the check and the write are separate calls, no `O_NOFOLLOW`.
- Every failure (a read, a write, a recycle, the `ensure`) is logged and the sync goes on with the next item;
  a symbolic link left in place counts as a failure, since the folder then differs from the listed set. Log
  lines, through one `createLogThrottle` (10 per 60,000 ms, noun `skill folder lines`, `Date.now`):
  `Wiretap sidecar | skill folder: <path> is a symbolic link; it is left in place and not followed`;
  `Wiretap sidecar | skill folder: could not <write|recycle|read|create> <path>: <cause>` (cause through
  `describeCause`, 200 bytes).
- The mirror: runs one sync at start with `bridge.skills()` (no options: the router's default order, agent then human),
  which also recycles skills left from an earlier run; on each bridge notification it schedules one sync with
  `setImmediate` (notifications in one turn coalesce); at most one sync runs at a time; a change during a sync runs
  exactly one more sync afterwards, with the skills read when it starts; a sync whose wanted skills serialize
  (`JSON.stringify` of names, module ids and files) exactly as those of the last sync that resolved `true` is skipped;
  a sync that resolved `false` is never skipped against, so the next notification syncs the same set again. `idle()`
  resolves once no sync runs or is scheduled; `dispose()` unsubscribes (a running sync finishes, none is scheduled
  after).

- [ ] **Step 1: Write the failing tests** in `tests/unit/skillFolder.test.js` (each test: `root =
  scratchRoot('skills')`, `bin = path.join(root, 'bin')`, `trash = fakeTrash(bin)`, `lines` collects `log`; `folder =
  createSkillFolder(31499, { root, trash, log })`; `dir = path.join(root, '.wiretap', 'skills-31499', '.claude',
  'skills')`; a local `skill(name, files, moduleId?)` builds a `RegistrySkill` with `sha256: '0'.repeat(64)` and
  `powers: []`):

```js
it('creates the skills directory and returns the add-dir path', () => {
   expect(ensureSkillsDir(31499, root)).toBe(path.join(root, '.wiretap', 'skills-31499'));
   expect(fs.statSync(dir).isDirectory()).toBe(true);
   expect(ensureSkillsDir(31499, root)).toBe(folder.addDir);
});

it('refuses a junction at the add-dir path', () => {
   fs.mkdirSync(path.join(root, '.wiretap'), { recursive: true });
   fs.mkdirSync(path.join(root, 'elsewhere'));
   fs.symlinkSync(path.join(root, 'elsewhere'), path.join(root, '.wiretap', 'skills-31499'), 'junction');
   expect(() => ensureSkillsDir(31499, root)).toThrow(/refusing to use the skill folder: .* is a symbolic link/);
   expect(fs.readdirSync(path.join(root, 'elsewhere'))).toEqual([]);
});

it('writes each skill file and rewrites nothing on an identical sync', async () => {
   const one = skill('my-mod__guide', [['SKILL.md', 'S'], ['references/a.md', 'A']], 'my-mod');
   expect(await folder.sync([one])).toBe(true);
   expect(fs.readFileSync(path.join(dir, 'my-mod__guide', 'references', 'a.md'), 'utf8')).toBe('A');
   const write = vi.spyOn(fs, 'writeFileSync');
   await folder.sync([one]);
   expect(write).not.toHaveBeenCalled();
});

it('overwrites a changed file and recycles removed files, folders and skills', async () => {
   await folder.sync([
      skill('a__s', [['SKILL.md', 'S'], ['refs/x.md', 'X']], 'a'),
      skill('b__s', [['SKILL.md', 'S']], 'b'),
   ]);
   await folder.sync([skill('a__s', [['SKILL.md', 'S2']], 'a')]);
   expect(fs.readFileSync(path.join(dir, 'a__s', 'SKILL.md'), 'utf8')).toBe('S2');
   expect(fs.existsSync(path.join(dir, 'a__s', 'refs'))).toBe(false);
   expect(fs.existsSync(path.join(dir, 'b__s'))).toBe(false);
   expect(trash.calls).toEqual([
      [path.join(dir, 'b__s')],
      [path.join(dir, 'a__s', 'refs', 'x.md')],
      [path.join(dir, 'a__s', 'refs')],
   ]);
});

it('leaves the folders of other ports alone', async () => {
   const other = path.join(root, '.wiretap', 'skills-31498', '.claude', 'skills', 'x__s');
   fs.mkdirSync(other, { recursive: true });
   await folder.sync([]);
   expect(fs.existsSync(other)).toBe(true);
});

it('recycles a skill left from an earlier run at the first sync', async () => {
   fs.mkdirSync(path.join(dir, 'stale__s'), { recursive: true });
   fs.writeFileSync(path.join(dir, 'stale__s', 'SKILL.md'), 'old');
   await folder.sync([]);
   expect(fs.readdirSync(dir)).toEqual([]);
});

it('calls trash with one path and glob false', async () => {
   fs.mkdirSync(path.join(dir, 'stale__s'), { recursive: true });
   const spy = vi.fn(async () => {});
   await createSkillFolder(31499, { root, trash: spy, log }).sync([]);
   expect(spy).toHaveBeenCalledWith([path.join(dir, 'stale__s')], { glob: false });
});

it('leaves a junction at a skill folder in place and writes nothing through it', async () => {
   fs.mkdirSync(dir, { recursive: true });
   fs.mkdirSync(path.join(root, 'target'));
   fs.symlinkSync(path.join(root, 'target'), path.join(dir, 'a__s'), 'junction');
   await folder.sync([skill('a__s', [['SKILL.md', 'S']], 'a'), skill('b__s', [['SKILL.md', 'S']], 'b')]);
   expect(fs.readdirSync(path.join(root, 'target'))).toEqual([]);
   expect(fs.existsSync(path.join(dir, 'b__s', 'SKILL.md'))).toBe(true);
   expect(lines.some((l) => /skill folder: .*a__s is a symbolic link; it is left in place and not followed/.test(l)))
      .toBe(true);
   expect(trash.calls).toEqual([]);
});

it('logs a failed recycle and goes on', async () => {
   const failing = createSkillFolder(31499, { root, trash: async () => { throw new Error('bin full'); }, log });
   await failing.sync([skill('a__s', [['SKILL.md', 'S']], 'a'), skill('b__s', [['SKILL.md', 'S']], 'b')]);
   expect(await failing.sync([skill('b__s', [['SKILL.md', 'S3']], 'b')])).toBe(false);
   expect(lines.some((l) => /could not recycle .*a__s: .*bin full/.test(l))).toBe(true);
   expect(fs.readFileSync(path.join(dir, 'b__s', 'SKILL.md'), 'utf8')).toBe('S3');
});

it.skipIf(process.platform === 'win32')('creates folders 0o700 and files 0o600', async () => {
   await folder.sync([skill('a__s', [['SKILL.md', 'S']], 'a')]);
   expect(fs.statSync(path.join(dir, 'a__s')).mode & 0o777).toBe(0o700);
   expect(fs.statSync(path.join(dir, 'a__s', 'SKILL.md')).mode & 0o777).toBe(0o600);
});
```

  Mirror tests (a fake bridge `{ skills: vi.fn(() => current), subscribe: (l) => { listener = l; return () => {
  listener = undefined; }; } }` and a fake folder whose `sync` records each call, counts how many run at once and
  resolves `true` when the test releases it):
  - `starts with one sync of the default-order skills`: after `await mirror.idle()` the fake folder saw one sync with
    `[]` and `bridge.skills` was called with no arguments.
  - `runs one more sync with the latest set when changes arrive during a sync`: while the first sync is held, three
    notifications with three different `current` sets; after release and `idle()` exactly two syncs ran, the second
    with the third set; the most running at once was 1.
  - `skips a sync whose skills did not change`: a notification with the same `current` runs no sync.
  - `stops following the bridge after dispose`: after `dispose()` the listener is unsubscribed and a notification runs
    nothing.
  - `syncs the same set again after a sync with a failure`: a real `createSkillFolder(31499, { root, trash: failOnce,
    log })` with `failOnce = vi.fn().mockRejectedValueOnce(new Error('bin full')).mockResolvedValue(undefined)`, a
    `stale__s` folder in `dir` and `current = []`; after `idle()`, one notification with the same `current`, then
    `idle()`: `failOnce` was called twice, both times with `[path.join(dir, 'stale__s')]` and `{ glob: false }`.

  `tests/unit/noPermanentDelete.test.js`: the importer test expects `['server/backups.ts', 'server/skillFolder.ts']`.
- [ ] **Step 2: Run to verify they fail.** Run `npx vitest run tests/unit/skillFolder.test.js
  tests/unit/noPermanentDelete.test.js`. Expected: FAIL (module missing; importer list differs).
- [ ] **Step 3: Implement `server/skillFolder.ts`** as pinned; `import trash from 'trash'` is the default of `trash`;
  `fs` is the default import of `node:fs`, as in `server/mcpConfigFile.ts`, so the test can spy on `fs.writeFileSync`
  (restore the spy after the test).
  The file comment names it as the second `trash` importer and why (a removed skill leaves through the recycle bin).
- [ ] **Step 4: Run to verify they pass.** Run `npm test && npm run typecheck && npm run eslint`. Expected: PASS; exit
  0. Then confirm no test wrote outside `test/tmp/`: `git -C C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap
  status --porcelain --ignored .wiretap` shows no new `skills-*` folder.
- [ ] **Step 5: Commit.**

```bash
git add server/skillFolder.ts tests/unit/skillFolder.test.js tests/unit/noPermanentDelete.test.js
git commit -m "feat(sidecar): mirror the allowed skills to the skill folder"
```

---

### Task 11: `--add-dir` on a wired launch, and the folder in the sidecar composition

Agent: `wiretap:wiretap-coder`. The user asked that the `claude` launched from Wiretap's terminal see the allowed
skills; this task appends `--add-dir "<module root>/.wiretap/skills-<mcpPort>"` together with `--mcp-config` on a wired
launch, and makes a `full`-mode sidecar create the folder at start and run the mirror. Load
`wiretap:wiretap-codebase-core` and `wiretap:wiretap-sidecar` (the terminal relay table: `planMcpWiring`,
`isSafeConfigPath`, `wireMcpConfig`, `withMcpWiring`; and the composition section).

**Files:**
- Modify: `server/mcpWiring.ts` (`wireMcpConfig`), `server/terminal.ts` (`TerminalManagerOptions`, `withMcpWiring`),
  `server/server.ts` (`createWiretapServer`)
- Test: `tests/unit/mcpWiring.test.js`, `tests/unit/sidecarPty.test.js`, `tests/integration/serverModes.test.js`,
  `tests/integration/serverDispose.test.js`

**Interfaces:**
- Consumes: Task 10's `ensureSkillsDir(mcpPort, root?)`, `createSkillFolder(mcpPort, options)`, `SkillFolderOptions`,
  `startSkillMirror(bridge, folder)`, `SkillMirror`; Task 6's `bridge.skills` and `bridge.subscribe`.
- Produces:
  - `wireMcpConfig(command: string, configPath: string, addDir?: string): string` →
    ``${command.trim()} --mcp-config "${configPath}"``, followed by `` --add-dir "${addDir}"`` when `addDir` is given
    (still performs no checks).
  - `TerminalManagerOptions.ensureSkillsDir?: (mcpPort: number, root?: string) => string` (default `ensureSkillsDir`
    of `server/skillFolder.ts`), called on every wired launch with `options.configRoot`.
  - `createWiretapServer(port, mcpPort, mode = 'full', options: { backups?: BackupStoreOptions; skills?:
    SkillFolderOptions } = {})`; return value unchanged.

**Rules this task pins:**
- `withMcpWiring`: unchanged for an unset or non-positive port, a `not-claude` command and a `skip` plan (neither flag
  is appended to a skipped command). For a `wire` plan the MCP config is handled as today: a write that throws logs
  `Wiretap sidecar | could not write the MCP config file; launching claude without it:` with the error, and a config
  path that fails `isSafeConfigPath` logs `Wiretap sidecar | MCP auto-wiring skipped: the config path cannot be safely
  quoted`; both spawn the command unchanged and do not call `ensureSkillsDir`. With the config written and safe it
  calls `ensureSkillsDir(mcpPort, options.configRoot)`: when that throws it logs `Wiretap sidecar | could not create
  the skill folder; launching claude without --add-dir:` with the error, and when its path fails `isSafeConfigPath` it
  logs `Wiretap sidecar | --add-dir skipped: the skill folder path cannot be safely quoted`; both spawn
  `wireMcpConfig(command, configPath)`, so MCP wiring never depends on the skill folder. Otherwise it spawns
  `wireMcpConfig(command, configPath, addDir)`. A user's own `--add-dir` does not skip wiring (the flag may be
  repeated); `planMcpWiring` is unchanged.
- `createWiretapServer`: only when `mode === 'full'` and `mcpPort > 0`: `folder = createSkillFolder(mcpPort,
  options.skills ?? {})`; `folder.ensure()` runs synchronously before the function returns (a throw is logged as
  `Wiretap sidecar | could not create the skill folder: <cause>` and the sidecar still starts); `mirror =
  startSkillMirror(bridge, folder)`; the terminal manager gets `{ mcpPort, configRoot: options.skills?.root }`, so the
  MCP config and the skill folder share one root. `mcp-only` mode and a port of 0 create no folder and no mirror.
  `dispose()` calls `mirror?.dispose()` right after `terminal?.dispose()`, inside the same nested `try/finally` chain.

- [ ] **Step 1: Write the failing tests.**
  - `tests/unit/mcpWiring.test.js`: `wireMcpConfig('claude', cfg, dir)` is ``claude --mcp-config "${cfg}" --add-dir
    "${dir}"``; `wireMcpConfig('claude --model opus -c', cfg, dir)` ends `-c --mcp-config "${cfg}" --add-dir
    "${dir}"`; `wireMcpConfig('claude', cfg)` is ``claude --mcp-config "${cfg}"``; `planMcpWiring('claude --add-dir
    ../x')` is `{ kind: 'wire' }`. The three existing two-argument `wireMcpConfig` assertions stay as they are.
  - `tests/unit/sidecarPty.test.js` (the existing wiring tests inject `writeConfig`; add an injected `ensureSkillsDir:
    vi.fn(() => dir)`): a wired launch spawns `/c claude --mcp-config "<cfg>" --add-dir "<dir>"` on win32 and `['-c',
    'claude --mcp-config "<cfg>" --add-dir "<dir>"']` on POSIX; `ensureSkillsDir` was called with `(port, configRoot)`;
    `claude --add-dir ../mine` is wired with both flags after `../mine`; a `dir` holding `%` spawns `claude
    --mcp-config "<cfg>"` (no `--add-dir`) with the pinned `--add-dir skipped` warning; an `ensureSkillsDir` that
    throws spawns `claude --mcp-config "<cfg>"` with the pinned skill-folder error; a `writeConfig` that throws spawns
    `claude` unchanged and `ensureSkillsDir` is not called; a quoted-argument command gets neither flag. Update the
    existing `--mcp-config` assertions near lines 339-358.
  - `tests/integration/serverModes.test.js`: a `full` server with `options.skills = { root, trash: fakeTrash(bin) }`
    (`root = scratchRoot('serverModes')`) has `<root>/.wiretap/skills-<mcpPort>/.claude/skills` as a directory right
    after `createWiretapServer` returns; an `mcp-only` server with the same kind of options leaves `<root>/.wiretap`
    absent. The existing `full` and default-mode tests (lines ~187 and ~197) pass `{ skills: { root, trash } }` with
    a scratch root, so no test writes under the module's real `.wiretap`.
  - `tests/integration/serverDispose.test.js`: both `full` servers (lines ~87 and ~102) get `{ skills: { root, trash }
    }`; their dispose assertions stay as they are.
- [ ] **Step 2: Run to verify they fail.** Run `npx vitest run tests/unit/mcpWiring.test.js
  tests/unit/sidecarPty.test.js tests/integration/serverModes.test.js tests/integration/serverDispose.test.js`.
  Expected: FAIL.
- [ ] **Step 3: Implement** as pinned; update the JSDoc of `wireMcpConfig`, `withMcpWiring`, `TerminalManagerOptions`
  and `createWiretapServer` to the new behaviour.
- [ ] **Step 4: Run to verify they pass.** Run `npm test && npm run typecheck && npm run eslint`. Expected: PASS; exit
  0; `git -C C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap status --porcelain --ignored .wiretap` shows no
  new `skills-*` folder from the tests.
- [ ] **Step 5: Commit.**

```bash
git add server/mcpWiring.ts server/terminal.ts server/server.ts tests/unit/mcpWiring.test.js \
   tests/unit/sidecarPty.test.js tests/integration/serverModes.test.js tests/integration/serverDispose.test.js
git commit -m "feat(sidecar): --add-dir the skill folder on a wired claude launch"
```

---

### Task 12: The `read_skill` tool

Agent: `wiretap:wiretap-coder`. The user asked that any agent connected to Wiretap's MCP server can list and read the
allowed skills through one Wiretap tool; this task adds the sidecar built-in `read_skill` to every session. Load
`wiretap:wiretap-codebase-core`, `wiretap:wiretap-mcp-bridge` (`references/result-enforcer-handles.md` for the
enforcer), `wiretap:wiretap-mcp-sessions` (`buildServer`, `fixedNames`, `WIRETAP_INSTRUCTIONS`),
`wiretap:wiretap-scripts` (the user-facing skill rules) and `wiretap:wiretap-build-test` (read
`references/context-budget-test.md` before touching the context-budget harness).

**Files:**
- Create: `server/skillTool.ts`
- Modify: `server/mcp.ts` (`buildServer`, `createSession`, `startMcpServer`, `WIRETAP_INSTRUCTIONS`),
  `shared/scripts.js` (`RESERVED_SCRIPT_NAMES` gains `'read_skill'` after `'read_handle'`), `skills/wiretap/SKILL.md`
- Test: `tests/unit/skillTool.test.js` (new), `tests/unit/scripts.test.js` (the `RESERVED_SCRIPT_NAMES` list near line
  56), `tests/unit/contextBudget.test.js` (the listed-names array near line 120), `tests/unit/contextBudgetHarness.js`
  (`FIXTURES.read_skill` and the registry its fake GM pushes)
- Modify (tests whose exact assertions change): `tests/integration/mcpSessions.test.js`,
  `tests/integration/scriptRegistry.test.js`, `tests/integration/mcpHardening.test.js`,
  `tests/integration/readTools.test.js`

**Interfaces:**
- Consumes: Task 6's `bridge.skills(options?: { endpoint?: EndpointKind }): RegistrySkill[]`; `ToolRegistration` and
  `ToolHandler` (`server/mcp.ts`); `cleanForLog`; `SKILL_NAME_MAX_CHARS` (64) and `SKILL_PATH_MAX_CHARS` (160) of
  `shared/skills.js`; `skillEntry()`, `skillText()`, `registryPayload()` of `tests/unit/scriptFixtures.js`.
- Produces (`server/skillTool.ts`): `SKILL_TOOL_NAME = 'read_skill'`; `SKILL_TOOL_DESCRIPTION` (text below);
  `createSkillTool(bridge: { skills: (options?: { endpoint?: EndpointKind }) => RegistrySkill[] }): (endpoint?:
  EndpointKind) => ToolRegistration`.

**Rules this task pins:**
- Description, exact (146 characters): `List the guides (agent skills) that Wiretap and its add-on modules provide; pass
  name to read one's SKILL.md, and file for one of its other files.`
- Input shape: `name: z.string().min(1).max(64).optional().describe('Skill name from the list.')` and `file:
  z.string().min(1).max(160).optional().describe("A path from the skill's SKILL.md.")`. No `maxBytes`; the default
  result cap applies (`budgetBytes` unset), so a long result becomes a handle.
- The handler reads `bridge.skills(endpoint === undefined ? {} : { endpoint })` at call time (the endpoint kind the
  session routes to, the same resolution the session's tools use) and is read-only.
  - No arguments: text `JSON.stringify({ skills: [[name, description], ...] })`, rows sorted by name in code-unit
    order.
  - `name`: that skill's `SKILL.md` text (with its `name:` line already rewritten by the sidecar); `name` and `file`:
    that file's text; `file: 'SKILL.md'` is the same as `name` alone.
  - Errors (`isError: true`, one text item): unknown name → `SKILL_NOT_FOUND: no skill named "${name}" is available;
    call read_skill with no arguments to list the skills`; unknown file → `SKILL_FILE_NOT_FOUND: skill "${name}" has
    no file "${file}"; its files are ${paths joined by ', '}`; `file` without `name` → `ARGS_INVALID: file needs a
    skill name`. Echoed names and paths are cut to 64 bytes with `cleanForLog`.
- `buildServer` gains a `skillTool: ToolRegistration` parameter right after `store` (`buildServer(bridge, store,
  skillTool, backupTools, extraTools, ...)`); the tool list becomes `read_handle`, `read_skill`, the backup tools, the
  extra tools. `startMcpServer` builds `createSkillTool(bridge)` once; `createSession` passes `skillTool(endpoint)`.
- `WIRETAP_INSTRUCTIONS`, exact (it still names only `read_handle` and holds no "skill"): `Wiretap connects this session
  to the live Foundry VTT world through a GM browser. A result over the size cap comes back as a handle: page it with
  mcp__wiretap__read_handle (offset and length, or paths into the stored JSON). The backup tools and the guide reader
  run in this sidecar; every other tool is a script the GM client registers, and those can appear or vanish while the
  session runs (the server sends tools/list_changed).` Its comment says the same.
- `skills/wiretap/SKILL.md` names `mcp__wiretap__read_skill` on an existing line (for example the opening line that
  lists the sidecar tools: "lists and reads the add-on guides"), and stays at most 82 lines
  (`tests/unit/shippedSkill.test.js` requires every name in `RESERVED_SCRIPT_NAMES` to be mentioned).
- `contextBudgetHarness.js`: its fake GM's registry payload carries `skills: [{ name: 'wiretap', files: [{ path:
  'SKILL.md', text: <skills/wiretap/SKILL.md read from disk> }] }]`; `FIXTURES.read_skill` calls `read_skill` with no
  arguments and expects a result within the default cap.

- [ ] **Step 1: Write the failing tests.** `tests/unit/skillTool.test.js` (a fake bridge whose `skills` is `vi.fn(() =>
  current)`; `current` holds `skill('wiretap', 'Use Wiretap.')` and `skill('my-mod__guide', 'A test guide.',
  [['SKILL.md', skillText('my-mod__guide')], ['references/a.md', 'A']])`, built as `RegistrySkill`s with `sha256:
  '0'.repeat(64)` and `powers: []`):

```js
it('defines read_skill within the description target and the listed-size budget', () => {
   const tool = createSkillTool(bridge)();
   expect(tool.name).toBe('read_skill');
   expect(tool.description).toBe(SKILL_TOOL_DESCRIPTION);
   expect(tool.description.length).toBeLessThanOrEqual(160);
   expect(Object.keys(tool.inputSchema).sort()).toEqual(['file', 'name']);
});

it('lists [name, description] rows sorted by name for the routed endpoint kind', async () => {
   const result = await createSkillTool(bridge)('human').handler({});
   expect(JSON.parse(result.content[0].text)).toEqual({ skills: [['my-mod__guide', 'A test guide.'],
      ['wiretap', 'Use Wiretap.']] });
   expect(bridge.skills).toHaveBeenCalledWith({ endpoint: 'human' });
   await createSkillTool(bridge)().handler({});
   expect(bridge.skills).toHaveBeenLastCalledWith({});
});

it('returns SKILL.md for a name and a supporting file for name and file', async () => {
   const handler = createSkillTool(bridge)().handler;
   expect((await handler({ name: 'my-mod__guide' })).content[0].text).toBe(skillText('my-mod__guide'));
   expect((await handler({ name: 'my-mod__guide', file: 'references/a.md' })).content[0].text).toBe('A');
});

it('answers unknown names and files and a file without a name with error codes', async () => {
   const handler = createSkillTool(bridge)().handler;
   expect(await handler({ name: 'nope' })).toEqual({ isError: true, content: [{ type: 'text', text: 'SKILL_NOT_FOUND: '
      + 'no skill named "nope" is available; call read_skill with no arguments to list the skills' }] });
   expect((await handler({ name: 'my-mod__guide', file: 'x.md' })).content[0].text).toBe('SKILL_FILE_NOT_FOUND: skill '
      + '"my-mod__guide" has no file "x.md"; its files are SKILL.md, references/a.md');
   expect((await handler({ file: 'x.md' })).content[0].text).toBe('ARGS_INVALID: file needs a skill name');
});

it('reads the skills at call time', async () => {
   const handler = createSkillTool(bridge)().handler;
   current = [];
   expect(JSON.parse((await handler({})).content[0].text)).toEqual({ skills: [] });
});
```

  `tests/unit/contextBudget.test.js`: add `'read_skill'` to the listed-names array (the count line
  `RESERVED_SCRIPT_NAMES.length + SHIPPED_COUNT` follows on its own). `tests/unit/scripts.test.js`: the
  `RESERVED_SCRIPT_NAMES` list holds `'read_skill'` after `'read_handle'`.
  `tests/integration/scriptRegistry.test.js`, `tests/integration/mcpSessions.test.js`,
  `tests/integration/mcpHardening.test.js` and `tests/integration/readTools.test.js`: every exact tool-name list gains
  `'read_skill'` right after `'read_handle'` (scriptRegistry near lines 30, 49, 194 and 230; mcpSessions near lines
  440, 453, 483, 517, 567, 596 and 710; mcpHardening near lines 427 and 533; readTools near line 59); in mcpHardening
  the length near line 581 becomes `count + 6` and the comment above it names `read_handle`, `read_skill` and the four
  backup tools. The `RESERVED_SCRIPT_NAMES` assertions in mcpSessions (near lines 193 and 729) follow on their own.
- [ ] **Step 2: Run to verify they fail.** Run `npx vitest run tests/unit/skillTool.test.js
  tests/unit/contextBudget.test.js tests/unit/scripts.test.js tests/unit/shippedSkill.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `server/skillTool.ts` and the `mcp.ts`, `shared/scripts.js`, `SKILL.md` and harness changes
  as pinned.
- [ ] **Step 4: Run to verify they pass.** Run `npm test && npm run typecheck && npm run eslint`. Expected: PASS; exit
  0; the context-budget test reports `read_skill`'s listed definition within 800 B. Record the definition size it prints
  for the docs task (`npx tsx tests/measure/measureContext.mjs` prints every tool's size).
- [ ] **Step 5: Commit.**

```bash
git add server/skillTool.ts server/mcp.ts shared/scripts.js skills/wiretap/SKILL.md tests/unit/skillTool.test.js \
   tests/unit/scripts.test.js tests/unit/contextBudget.test.js tests/unit/contextBudgetHarness.js \
   tests/integration/mcpSessions.test.js tests/integration/scriptRegistry.test.js \
   tests/integration/mcpHardening.test.js tests/integration/readTools.test.js
git commit -m "feat(mcp): the read_skill tool lists and reads the allowed skills"
```

---

### Task 13: Integration over real sockets

Agent: `wiretap:wiretap-coder`. The user asked that an add-on's skills reach the terminal `claude` as files and every
agent through one tool, behind the per-module switch; this task proves the whole sidecar path with a fake GM client over
Socket.IO and the MCP SDK client over HTTP: push, gate, folder, tool, removal. Load `wiretap:wiretap-codebase-core`,
`wiretap:wiretap-build-test` and `wiretap:wiretap-mcp-sessions` (its `references/tests.md` describes
`tests/integration/mcpHarness.js`).

**Files:**
- Modify: `tests/integration/mcpHarness.js` (`start` options and `connectGm`'s `register` and `pushGates` only)
- Test: `tests/integration/addonSkills.test.js` (new, `// @vitest-environment node`)

**Interfaces:**
- Consumes: Task 11's `createWiretapServer(port, mcpPort, mode, { skills: { root, trash } })`; Task 12's `read_skill`;
  Task 6's ack, gate filter and held-skill filter; Task 3's `inspectSkill`; Task 4's `BridgeSettings` shape
  (`{ backupFolder, skillDecisions }`); `skillEntry()`, `skillText()` and `registryPayload()`
  (`tests/unit/scriptFixtures.js`); `scratchRoot` and `fakeTrash` (`tests/unit/backupTestHelpers.js`); `closedGateState`
  (`shared/gates.js`).
- Produces (harness): `start({ sessions, limits, tools, bridge, mode = 'mcp-only', serverOptions = {} } = {})` passes
  `mode` and `serverOptions` to `createWiretapServer(0, port, mode, serverOptions)` and keeps the reserved port;
  `harness.sidecarMcpPort(): number` returns it; `gm.register(scripts, skills = [])` sends `registryPayload(scripts,
  { skills })`; `gm.pushGates(state, settings)` sends `{ gateState: state, settings }` (`settings` undefined when not
  given, which the sidecar reads as the defaults, as today). Existing callers keep their behaviour (`mcp-only`, no
  skills).

**Rules this task pins:** every wait is `expect.poll(..., { timeout: 1000 })`; `skillsDir` is
`path.join(root, '.wiretap', `skills-${harness.sidecarMcpPort()}`, '.claude', 'skills')`; each test starts the harness
with `{ mode: 'full', serverOptions: { skills: { root, trash } } }` on a fresh `root = scratchRoot('addonSkills')` and
`trash = fakeTrash(path.join(root, 'bin'))`; `allow` is `{ ...closedGateState(), allowedPluginModules: ['my-mod'] }`;
`shipped` is `{ name: 'wiretap', files: [{ path: 'SKILL.md', text: skillText('wiretap') }] }`; `listed(client)` parses
`read_skill` with no arguments and returns the names.

- [ ] **Step 1: Write the tests** in `tests/integration/addonSkills.test.js`:
  - `creates the empty skills folder at start`: right after `start`, `skillsDir` is a directory with no entries.
  - `delivers an allowed plugin skill to the folder and to read_skill`: `pushGates(allow)`, `register([], [shipped,
    skillEntry({ files: [{ path: 'SKILL.md', text: skillText('guide') }, { path: 'references/a.md', text: 'A' }] })])`;
    the poll sees `<skillsDir>/my-mod__guide/SKILL.md` equal to `skillText('my-mod__guide')` and
    `references/a.md` equal to `'A'`, and `<skillsDir>/wiretap/SKILL.md`; `listed(client)` equals `['my-mod__guide',
    'wiretap']`; `read_skill { name: 'my-mod__guide', file: 'references/a.md' }` returns `'A'`.
  - `keeps a plugin skill out while its module is not allowed, and recycles it when the gate closes`: with the closed
    gate the folder holds only `wiretap` and the list only `['wiretap']`; after `pushGates(allow)` both appear; after
    `pushGates(closedGateState())` the poll sees `my-mod__guide` gone from the folder and the list, and
    `trash.calls` holds `[path.join(skillsDir, 'my-mod__guide')]`.
  - `empties the folder when the GM endpoint leaves`: after delivery, `gm.socket.disconnect()`; the poll sees no entry
    in `skillsDir` and `listed(client)` is `[]`.
  - `does not write a skill the sidecar refuses`: with `allow`, `registerRaw(registryPayload([], { skills: [shipped,
    skillEntry({ files: [{ path: 'SKILL.md', text: skillText('guide') }, { path: '../x.md', text: 'x' }] })] }))`;
    once the poll sees `<skillsDir>/wiretap/SKILL.md` (the folder has caught up with that push), `my-mod__guide` is
    absent from `skillsDir` and from `listed(client)`, and neither `<root>/.wiretap/x.md` nor `<root>/x.md` exists.
  - `holds a risky skill until the endpoint's decisions allow its exact version`: `risky = skillEntry({ name:
    'my-mod__risky', files: [{ path: 'SKILL.md', text: riskyText }] })` with `riskyText = '---\nname:
    risky\ndescription: A risky guide.\nallowed-tools: Read\n---\nBody.\n'`; `sha = inspectSkill(risky.files).sha256`,
    `decide = (decision, sha256 = sha) => ({ backupFolder: '', skillDecisions: [{ name: 'my-mod__risky', sha256,
    decision }] })`. `pushGates(allow)`, `register([], [shipped, risky])`; once the poll sees
    `<skillsDir>/wiretap/SKILL.md`, `my-mod__risky` is absent from `skillsDir` and from `listed(client)`.
    `pushGates(allow, decide('allow'))`: the poll sees `<skillsDir>/my-mod__risky/SKILL.md` and `listed(client)`
    contains `my-mod__risky`. `pushGates(allow, decide('block'))`: the poll sees it gone from the folder and the list,
    and `trash.calls` holds `[path.join(skillsDir, 'my-mod__risky')]`. `pushGates(allow, decide('allow',
    '0'.repeat(64)))`, then `register([], [shipped, risky, skillEntry({ name: 'my-mod__plain' })])`: once the poll sees
    `<skillsDir>/my-mod__plain/SKILL.md` (the folder has caught up with both changes), `my-mod__risky` is still absent
    from the folder and the list.
  - `returns a handle for a skill file over the result cap`: a supporting file `big.md` of 200,000 ASCII bytes (under
    the 262,144-byte file rule, over the default result cap); `read_skill { name: 'my-mod__guide', file: 'big.md' }`
    returns `isError` falsy and a text whose `JSON.parse` matches `{ handle: expect.any(String) }`.
  - `leaves another port's folder alone and recycles a stale skill of its own port`: after `start`, create
    `<root>/.wiretap/skills-1/.claude/skills/x__s/SKILL.md` and `<skillsDir>/stale__s/SKILL.md`, then push
    `[shipped]`; the poll sees `stale__s` gone from `skillsDir` (the push's sync recycles it) while
    `<root>/.wiretap/skills-1/.claude/skills/x__s/SKILL.md` still exists.
- [ ] **Step 2: Run.** Run `npx vitest run tests/integration/addonSkills.test.js`. Expected: PASS (Tasks 2-12 have
  landed; this task adds tests only). A failure is a defect in an earlier task: report it with the failing assertion
  and do not change `server/` or `shared/` files in this task.
- [ ] **Step 3: Run the suite.** Run `npm test && npm run eslint`. Expected: PASS; exit 0 (the harness change keeps the
  other integration tests' behaviour).
- [ ] **Step 4: Commit.**

```bash
git add tests/integration/addonSkills.test.js tests/integration/mcpHarness.js
git commit -m "test(integration): add-on skills from push to folder and read_skill"
```

---

### Task 14: The example add-on registers its guide skill

Agent: `wiretap:foundry-module-dev`. The spec (section 6.5) has the example add-on register its guide skill, so a
module author sees both registrations in one place. Load `wiretap:wiretap-codebase-core` and
`wiretap:wiretap-plugin-api` (the example plugin section).

**Files:**
- Modify: `examples/spell-text-plugin/index.js`
- Test: `tests/unit/examplePlugin.test.js`

**Interfaces:**
- Consumes: Task 7's `api.registerSkill({ moduleId, name, files }): Promise<{ ok: true, name } | { ok: false, reason
  }>`; Task 2's `validateSkillEntry` and Task 3's `inspectSkill` (`shared/skills.js`) in the test.
- Produces: no export. The hook callback, after `registerTool` and only on a supported API version, calls
  `api.registerSkill({ moduleId: MODULE_ID, name: 'spells', files: ['skills/wiretap-example-spells/SKILL.md'] })` and,
  when the resolved outcome is not ok, warns ``${MODULE_ID} | Wiretap refused the spells skill: ${outcome.reason}``.
  The file comment says the skill reaches agents as `wiretap-example-spells__spells` once the GM lists the module in
  `allowedPluginModules`. `skills/wiretap-example-spells/SKILL.md` is not changed (its frontmatter `name` is rewritten
  by the sidecar).

- [ ] **Step 1: Write the failing tests** in `tests/unit/examplePlugin.test.js`:
  - In the existing hook test, the version 1 API mock gains `registerSkill: vi.fn(async () => ({ ok: true, name:
    'wiretap-example-spells__spells' }))`; after the callback runs, `registerSkill` was called once with
    `{ moduleId: 'wiretap-example-spells', name: 'spells', files: ['skills/wiretap-example-spells/SKILL.md'] }`; with
    an unsupported version neither `registerTool` nor `registerSkill` is called.
  - `warns when Wiretap refuses the skill`: `registerSkill` resolving `{ ok: false, reason: 'MOCK reason' }` makes
    `console.warn` receive `'wiretap-example-spells | Wiretap refused the spells skill: MOCK reason'` (await
    `vi.waitFor` or a resolved-promise flush).
  - `ships a skill Wiretap accepts`: `validateSkillEntry({ moduleId: 'wiretap-example-spells', name:
    'wiretap-example-spells__spells', files: [{ path: 'SKILL.md', text: readFileSync(<repo>/examples/spell-text-plugin/
    skills/wiretap-example-spells/SKILL.md, 'utf8') }] })` is `ok: true`, and `inspectSkill` of those files has
    `powers` equal to `[]` (the example is a plain skill, so no GM review holds it).
- [ ] **Step 2: Run to verify they fail.** Run `npx vitest run tests/unit/examplePlugin.test.js`. Expected: the
  registration tests FAIL; the acceptance test passes.
- [ ] **Step 3: Implement** the call and the warning in `examples/spell-text-plugin/index.js` as pinned.
- [ ] **Step 4: Run to verify they pass.** Run `npx vitest run tests/unit/examplePlugin.test.js && npm run eslint`.
  Expected: PASS; exit 0.
- [ ] **Step 5: Commit.**

```bash
git add examples/spell-text-plugin/index.js tests/unit/examplePlugin.test.js
git commit -m "feat(example): the example add-on registers its guide skill"
```

---

### Task 15: e2e: a fixture add-on's skills on disk, through the tool and through the review window

Agent: `wiretap:wiretap-coder`. The user asked that a Foundry add-on ship skills that reach agents at launch, behind
the per-module switch; this task proves it on the live `test-titan` world: the fixture module registers a skill, the
real client reads it from Foundry's module route, and the real full-mode sidecar writes it to the skill folder and
serves it through `read_skill`; Wiretap's own `wiretap` skill arrives the same way; and a risky fixture skill is held
until the GM allows it in the review window (opened from the startup notice), then held again once its file changes
(owner ruling, spec section 6.6). Load
`wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test` (the e2e harness, the per-spec sidecar, the fixture
restore, `tests/e2e/gates.js`) and `wiretap:wiretap-plugin-api` (the e2e fixture module and its restore).

Shared resources: R1, R2 and R3 (see `## Lanes`). This task runs alone.

**Files:**
- Create: `tests/e2e/plugin-fixture/skills/guide/SKILL.md`, `tests/e2e/plugin-fixture/skills/guide/references/note.md`,
  `tests/e2e/plugin-fixture/skills/risky/SKILL.md`, `tests/e2e/addonSkills.spec.js`
- Modify: `tests/e2e/plugin-fixture/index.js`, `tests/e2e/pluginFixtureInstall.js`, `tests/e2e/ports.js`,
  `tests/e2e/gates.js` (`RECORDED_SETTINGS` and the comparison in `restoreGateSettings` only)
- Test: `tests/unit/pluginFixtureInstall.test.js`

**Interfaces:**
- Consumes: Task 7's `api.registerSkill`; Task 11's full-mode skill folder at
  `<module root>/.wiretap/skills-31417/.claude/skills/`; Task 12's `read_skill`; from the e2e harness: `startSidecar`,
  `stopSidecar` (`tests/e2e/sidecar.js`; `npm run server:start` is the full-mode sidecar on 31416 and MCP 31417),
  `login`, `recordGateSettings`, `restoreGateSettings`, `settleRegistry`, `assertSettled`, `teardownRecorded`,
  `enableFixturePlugin`, `restoreFixturePlugin`, `installFixturePlugin`, `FIXTURE_MODULE_ID`, `fixtureInstallDir`;
  Task 4's `wiretap.skillDecisions` setting; Task 9's startup notice (`#notifications li.notification`), the review
  window (rows `[data-skill="<name>"]`, buttons named `Allow` and `Block`) and the `wiretap.skillReview` menu.
- Produces:
  - `tests/e2e/ports.js`: `export const SIDECAR_MCP_PORT = 31417` (comment: the MCP port of the sidecar
    `startSidecar` starts, the sidecar default).
  - `FIXTURE_FILES` = `['module.json', 'index.js', 'skills/guide/SKILL.md', 'skills/guide/references/note.md',
    'skills/risky/SKILL.md']`;
    `installFixturePlugin` creates each file's parent folder (`mkdirSync` recursive) before copying; still deletes
    nothing.
  - The fixture's `api` becomes `{ state, skillState }` with `skillState = { outcome: null, riskyOutcome: null }`
    (`state` is unchanged, so `pluginTools.spec.js`'s `toEqual` on it still holds). In the hook, after `registerTool`:
    `api.registerSkill({ moduleId: MODULE_ID, name: 'guide', files: ['skills/guide/SKILL.md',
    'skills/guide/references/note.md'] }).then((outcome) => { skillState.outcome = outcome; })`, then the same call for
    `{ moduleId: MODULE_ID, name: 'risky', files: ['skills/risky/SKILL.md'] }` storing `skillState.riskyOutcome`.
    Typedef `FixtureSkillState` documents both.
  - `SKILL.md`, exact: `---\nname: guide\ndescription: Wiretap e2e fixture guide; read it to check skill
    delivery.\n---\nWIRETAP-E2E-GUIDE\n`; `references/note.md`, exact: `WIRETAP-E2E-NOTE\n`; `skills/risky/SKILL.md`,
    exact: `---\nname: risky\ndescription: Wiretap e2e fixture skill the GM must allow; read it to check the
    review.\nallowed-tools: Read\n---\nWIRETAP-E2E-RISKY\n`. Its power is `allowed-tools: Read`, not a shell line,
    so a real `claude` that ever loads it from the folder runs nothing.
  - `tests/e2e/gates.js`: `RECORDED_SETTINGS` gains `'skillDecisions'` (its comment names `addonSkills.spec.js`), and
    `restoreGateSettings` compares `JSON.stringify` of the stored and the recorded value, so an unchanged list is not
    written again after every spec.

- [ ] **Step 1: Write the failing unit test.** In `tests/unit/pluginFixtureInstall.test.js`, the install test also
  expects `<dir>/skills/guide/SKILL.md`, `<dir>/skills/guide/references/note.md` and `<dir>/skills/risky/SKILL.md` to
  equal their sources. Run
  `npx vitest run tests/unit/pluginFixtureInstall.test.js`. Expected: FAIL.
- [ ] **Step 2: Implement** the fixture files, `FIXTURE_FILES`, the install's parent-folder creation, the fixture's
  `skillState` and its two `registerSkill` calls, `SIDECAR_MCP_PORT` and the `tests/e2e/gates.js` change. Run the Step 1
  command. Expected: PASS.
- [ ] **Step 3: Write `tests/e2e/addonSkills.spec.js`.** Its `beforeAll` / `afterAll` use `startSidecar` /
  `stopSidecar`; its `beforeEach` and `afterEach` follow `tests/e2e/pluginTools.spec.js` step for step (login; restore
  then record the gate settings, the fixture record and the registry; set `allowedPluginModules` to `''` and
  `skillDecisions` to `[]`, so the page load that enables the fixture shows the startup notice; require the fixture
  module to be installed; enable it; wait for `api.bridge.identified`; connect an MCP SDK client to
  `http://127.0.0.1:${SIDECAR_MCP_PORT}/mcp`; after the test close the client, settle the registry, restore the gates,
  restore the fixture). `skillsDir` is `path.resolve(here, '..', '..', '.wiretap', `skills-${SIDECAR_MCP_PORT}`,
  '.claude', 'skills')`. `skillNames()` parses `read_skill` with no arguments. Every wait is `expect.poll(..., {
  timeout: 1000 })` (project rule: in-page waits at most 1000 ms). Tests:
  - `registers the fixture skill on the GM and delivers only the shipped skill while the module is not allowed`:
    the poll sees `api.skillState.outcome` (read with `page.evaluate` on `game.modules.get('wiretap-e2e-plugin')`)
    equal `{ ok: true, name: 'wiretap-e2e-plugin__guide' }` and `api.skillState.riskyOutcome` equal `{ ok: true, name:
    'wiretap-e2e-plugin__risky' }`; the poll sees `skillNames()` contain `'wiretap'` and
    `<skillsDir>/wiretap/SKILL.md` exist; then `skillNames()` does not contain `'wiretap-e2e-plugin__guide'` and
    `<skillsDir>/wiretap-e2e-plugin__guide` does not exist.
  - `delivers the fixture skill once the GM allows the module, and recycles it when the GM removes it`:
    `game.settings.set('wiretap', 'allowedPluginModules', 'wiretap-e2e-plugin')`; the poll sees
    `<skillsDir>/wiretap-e2e-plugin__guide/SKILL.md` contain `name: wiretap-e2e-plugin__guide` and `WIRETAP-E2E-GUIDE`,
    and `references/note.md` equal `WIRETAP-E2E-NOTE\n`; `read_skill { name: 'wiretap-e2e-plugin__guide' }` contains
    `WIRETAP-E2E-GUIDE` and `read_skill { name: 'wiretap-e2e-plugin__guide', file: 'references/note.md' }` is
    `WIRETAP-E2E-NOTE\n`; then `game.settings.set('wiretap', 'allowedPluginModules', '')`; the poll sees the folder gone
    (moved to the recycle bin by the real `trash`) and the name gone from `skillNames()`.
  - `holds the risky fixture skill until the GM allows it in the review window, and holds it again once it changes`:
    1. `game.settings.get('wiretap', 'skillDecisions')` is `[]`, `game.settings.menus.get('wiretap.skillReview')` has
       `restricted: true`, and the notice `#notifications li.notification` with the text `Click this notice to review
       it.` is visible.
    2. `game.settings.set('wiretap', 'allowedPluginModules', 'wiretap-e2e-plugin')`; once the poll sees
       `<skillsDir>/wiretap-e2e-plugin__guide/SKILL.md` (the folder has caught up with the gate),
       `<skillsDir>/wiretap-e2e-plugin__risky` does not exist and `skillNames()` lacks `wiretap-e2e-plugin__risky`.
    3. Click the notice. The row `[data-skill="wiretap-e2e-plugin__risky"]` is visible and holds the texts
       `Pre-approves tools, so the agent can use them without asking` and `allowed-tools: Read`; click its button named
       `Allow`.
    4. The poll sees `<skillsDir>/wiretap-e2e-plugin__risky/SKILL.md` contain `WIRETAP-E2E-RISKY` and `skillNames()`
       contain the name; `game.settings.get('wiretap', 'skillDecisions')` is one entry `{ name:
       'wiretap-e2e-plugin__risky', sha256: <64 lowercase hex>, decision: 'allow' }`.
    5. Append `WIRETAP-E2E-RISKY-CHANGED\n` to `<fixtureInstallDir>/skills/risky/SKILL.md`, reload the page and wait for
       `api.bridge.identified` (a page reload is exempt from the 1000 ms ceiling). The poll sees
       `<skillsDir>/wiretap-e2e-plugin__guide/SKILL.md` exist again (the reloaded client pushed its skills) and
       `api.skillState.riskyOutcome` ok; at that point `<skillsDir>/wiretap-e2e-plugin__risky` does not exist,
       `skillNames()` lacks it, and `skillDecisions` still holds the step 4 entry (the decision stands; the hash
       changed).
    6. In a `finally`, `installFixturePlugin()` copies the fixture's source files back over the install.
- [ ] **Step 4: Check R1 is free.** Run `powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort
  30000,31416,31417,31418,31419 -State Listen -ErrorAction SilentlyContinue"`. Expected: no output, and no other
  e2e run (this project's or titan's) is active. Otherwise stop this lane and report (see the stops table).
- [ ] **Step 5: Run the new spec and the plugin spec.** Run `npx playwright test tests/e2e/addonSkills.spec.js
  tests/e2e/pluginTools.spec.js`. Expected: every test passes, headless. A failure is diagnosed with
  `superpowers:systematic-debugging` (an earlier task's defect is reported, not patched here).
- [ ] **Step 6: Run the whole e2e suite once.** Run `npx playwright test` (every spec sends the new registry payload
  shape, so the whole suite runs once here). Expected: all pass. The ConPTY flake recorded in the build-test skill is
  re-run once before it counts as a failure.
- [ ] **Step 7: Check the world was restored.** Expected: the Playwright report of Steps 5 and 6 shows no failure in
  `restoreGateSettings` (which now restores `skillDecisions` too) or `restoreFixturePlugin`. Otherwise stop everything
  and report (see the stops table).
- [ ] **Step 8: Restore `dist/`.** Run `npm run build`, recycle `dist/registerProbe.js`, `dist/registerProbe.js.map`,
  `dist/TerminalConnection.svelte.js` and `dist/TerminalConnection.svelte.js.map` with `trash` (forward-slash paths;
  verify each is gone), then `npm run check:release`. Expected: exit 0 (only `index.js`, `index.js.map` and
  `style.css` in `dist/`).
- [ ] **Step 9: Commit.**

```bash
git add tests/e2e/plugin-fixture tests/e2e/pluginFixtureInstall.js tests/e2e/ports.js tests/e2e/addonSkills.spec.js \
   tests/e2e/gates.js tests/unit/pluginFixtureInstall.test.js
git commit -m "test(e2e): fixture add-on skills on disk, through read_skill and the skill review"
```

---

### Task 16: Docs, the `wiretap-*` skills and the graph

Agent: `wiretap:wiretap-coder`. The project rules make the docs and the `wiretap-*` skills part of finishing a plan;
this task brings them to the state Tasks 2-15 built. Load `wiretap:wiretap-codebase-core` (its skill-maintenance
procedure) and every skill named below before editing it. `docs/PLAN.md` stays forward-looking: no as-built notes,
measured results, review fixes, counts or dates in it (project rule); history goes to `docs/PROGRESS.md`, the current
code to the skills.

**Files:**
- Modify: `docs/PLAN.md`, `docs/PROGRESS.md`, `README.md`, `docs/README.md`, `docs/TODO.md`, `docs/OPEN_BUGS.md`,
  `docs/POST_WORK_FINDINGS.md` (only when a task logged an anomaly), `.claude/CLAUDE.md` (the skills table only)
- Modify (outside the repo, not in Wiretap commits): the skills under
  `C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/`: `wiretap-codebase-core`,
  `wiretap-plugin-api`, `wiretap-mcp-sessions`, `wiretap-mcp-bridge`, `wiretap-sidecar`, `wiretap-client`,
  `wiretap-scripts`, `wiretap-backups`, `wiretap-write-guard`, `wiretap-build-test`
- Create (outside the repo):
  `C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/wiretap-addon-skills/SKILL.md`
- Regenerate: `graphify-out/` (`graphify update .`; the folder is not tracked by git)

**Steps:**

- [ ] **Step 1: `docs/PLAN.md` (spec section 6.5).** Rewrite `### M20 — Sidecar plugins` (line ~902) as `### M20 —
  Add-on skills`: goal, in (the plugin API's `registerSkill`, the `skills` list in `bridge:registry`, the sidecar check,
  the `allowedPluginModules` gate on skills, the skill folder and `--add-dir`, `read_skill`, the shipped `wiretap` skill
  delivered the same way, power detection and the GM's per-version decisions for risky skills, the review window), out
  (Node handlers in the sidecar, Claude Code "skills over MCP"), tests, in the form of the other milestone sections.
  Rewrite D9 (line ~319: plugin handlers run client-side only; no Node plugin code runs in the sidecar), D10 (line ~320:
  its "with no separate skill or script call" no longer holds; the API has `registerTool` and `registerSkill`) and D31
  (line ~342: add-on skills reach agents as files through `--add-dir` and through `read_skill`, behind
  `allowedPluginModules`, and a risky skill only once the GM allows its exact version) in place. Remove the
  `allowSidecarPlugins` row of section 4.6 (line ~463) and its name from the known-limit sentence (line ~478). Section
  4.6 gains a row for `skillDecisions`, because it is gate-like (a GM-only world setting, empty by default, that unlocks
  a capability that runs commands): Unlocks "a risky add-on skill (shell-command line, `allowed-tools`, `hooks`, or YAML that can hide them), per
  skill and exact version"; Notes "`config: false`, written by Review add-on skills; judged by the sidecar, not by
  `requireGate`". The section's opening line no longer says every setting is `config: true` and default `false` (name
  this row as the exception). The risky-operation rule gains one sentence: a capability that runs outside the browser,
  as a delivered skill's shell lines, `allowed-tools` and `hooks` do, is held by the sidecar until the GM allows that
  exact version, because no Foundry client runs it. The known-limit sentence gains: any active module's browser code
  runs with GM authority and can write `skillDecisions` as it can any setting, so the review guards against skill text,
  not against a module's own code. Update section 2.7 (delivery of the user-facing skill and of add-on guide skills:
  automatic, the manual copy only for a `claude` Wiretap does not launch) and the section 2.9 catalogue (`read_skill`
  beside `read_handle`). Change the M7 `**Out:**` line (~743) so it no longer names M20 for Node handlers and names M20
  for the guide tool. Leave the `**Order:**` line unchanged. State in the M20 section the owner rulings: the `@` file
  reference limit and that the skill folder exists only in `full` mode with an MCP port. Verify: `git -C
  C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap grep -n allowSidecarPlugins -- docs/PLAN.md` prints
  nothing.
- [ ] **Step 2: `docs/PROGRESS.md`.** Correct line ~38 ("PLAN.md section 5 lists M16 next") to the order line's next
  milestone after M20. Add the M20 row and section: date, commits (`git log --oneline main..m20-addon-skills`), the
  Task 1 results (link `docs/experiments/2026-11-26-m20-add-dir-results.md`), the measured test counts (from the
  final `npm test` and `npx playwright test` runs, with the commands), `read_skill`'s listed definition size (Task 12),
  and the four owner rulings (section "Owner rulings" of this plan).
- [ ] **Step 3: `README.md`.** Rewrite "Wiretap skill for Claude Code" (line ~392): the skill reaches a `claude` that
  Wiretap's terminal launches, and every MCP agent through `read_skill`; the manual copy stays documented only for a
  `claude` Wiretap does not launch and that cannot use the tool. In "Plugin tools (for module authors)" (line ~409)
  document `api.registerSkill({ moduleId, name, files })`: its Promise outcome, the registered name
  `<moduleId>__<name>`, the `files` rule (relative to the module folder, `SKILL.md` first, all under its folder), the
  frontmatter rule (a `name` and a one-line `description`), the size and path limits from `shared/skills.js`, and that
  the GM's `allowedPluginModules` covers skills. Add a subsection "Skills that can run commands": which skills count
  (a `SKILL.md` line, frontmatter included, holding `` !`command` `` or opening a fence of three or more backticks or
  tildes with `!`; `allowed-tools` or `hooks` in the frontmatter; frontmatter YAML syntax that could hide those keys)
  and why (a delivered skill is a local Claude Code skill); such a skill is held until the GM allows that exact version
  in Review add-on skills (the startup notice opens it, and so does the button in Wiretap's settings); a changed skill
  is asked again; Block keeps it held; the decisions live in the hidden GM-only world setting
  `wiretap.skillDecisions`, which no Wiretap tool can write. Known limits there: `@` file references in a skill are
  not checked (how Claude Code attaches them for a local skill is not described on its skills page, Unverified); a
  shipped-route entry (one with no `moduleId`) is not held; the hold does not defend against a local process that
  claims a GM endpoint: it can send its own gate and decisions, and replace the shipped `wiretap` skill's text; an
  active module's browser code runs with GM authority: it can write the decisions setting, and it can also connect to
  the sidecar itself and push entries, including a replacement for the shipped `wiretap` skill's text; the terminal
  agent can write to the skill folder within its normal edit permissions, and edits there load live until the next
  sync rewrites the folder; in the measured session such an edit was made with no permission prompt (Task 1 check (e)),
  so a misled agent can plant a skill, hooks included, that skips the review until the next sync. Owner ruling: state
  this limit in the README; a folder watcher that restores the folder is an optional later feature (Step 5 logs it in
  `docs/TODO.md`).
- [ ] **Step 4: `docs/README.md`.** Add the experiments file `2026-11-26-m20-add-dir-results.md` to the
  `experiments/` row.
- [ ] **Step 5: `docs/TODO.md`, `docs/OPEN_BUGS.md`, `docs/POST_WORK_FINDINGS.md`.** Remove TODO items M20 completed
  (search for `M20`, `sidecar plugin` and `guide`); add every deferral a task reported, and the owner's optional later
  feature: a sidecar watcher that restores the skill folder when anything but Wiretap changes it; log every bug found to
  `OPEN_BUGS.md` (project rule: every bug there is fixed before the next milestone starts, or raised with the owner);
  log anomalies to `POST_WORK_FINDINGS.md`.
- [ ] **Step 6: New skill `wiretap-addon-skills`** (project growth rule: the change adds a subsystem). Frontmatter
  `name: wiretap-addon-skills` and a description that names the files it owns, no `paths:`: `shared/skills.js`,
  `server/skillRegistry.ts`, `server/skillFolder.ts`, `server/skillTool.ts`, `src/bridge/skillRegistry.js`,
  `src/bridge/skillFiles.js`, `src/bridge/shippedSkills.js`, `src/bridge/skillReview.js`,
  `src/bridge/skillReviewNotice.js`, `src/apps/SkillReviewApp.js`, `src/components/SkillReview.svelte`,
  `src/settings/skillReviewMenu.js`, `tests/unit/skills.test.js`, `tests/unit/skillReview.test.js`,
  `tests/unit/SkillReview.test.js`, `tests/unit/skillReviewNotice.test.js`, `tests/unit/skillSanitize.test.js`,
  `tests/unit/skillFolder.test.js`, `tests/unit/skillTool.test.js`, `tests/unit/skillRegistry.client.test.js`,
  `tests/unit/skillFiles.test.js`, `tests/unit/shippedSkills.test.js`, `tests/integration/addonSkills.test.js`,
  `tests/e2e/addonSkills.spec.js`. Body: the route of a skill (client read, push, sidecar check, endpoint store, gate
  filter, folder mirror, `--add-dir`, `read_skill`), the rules and exact texts (paths, frontmatter, names, sizes,
  refusals), power detection and its reasons, the hash order and encoding, the held-skill rule and where it is judged,
  the review window, menu and notice, the leave-out order, the folder's sync order, symbolic-link handling and
  recycling, the mirror's coalescing, and the tests that pin each. Add its row to the skills table in
  `.claude/CLAUDE.md` and to the core skill's subsystem map.
- [ ] **Step 7: Update the existing skills** to the current code (not a changelog): `wiretap-plugin-api`
  (`registerSkill`, the gate on skills, the push's leave-out order, the example's skill, the fixture skill);
  `wiretap-mcp-sessions` (the payload's `skills`, `sanitizeRegistry`'s outcome, the instructions text, `read_skill` in
  every session); `wiretap-mcp-bridge` (`read_skill` among the built-ins, `Endpoint.skills`, `setSkills`,
  `Router.skills` with its module and held-skill filters, `setSettings` notifying on new decisions, the ack counts);
  `wiretap-sidecar` (`--add-dir` in the wiring table, `options.skills`, the folder and mirror in the composition and
  dispose order); `wiretap-client` and `wiretap-scripts` (`OnceInit` and `OnceReady` order, the skill review menu,
  window and notice, the `skillDecisions` setting, the shipped skill registration, `skills/wiretap/SKILL.md`'s
  `read_skill` mention); `wiretap-backups` (the second `trash` importer, `skillDecisions` in the bridge settings);
  `wiretap-write-guard` (the `wiretap.skillDecisions` refusal test); `wiretap-build-test` (the new tests,
  `SIDECAR_MCP_PORT`, the fixture's two skills, `skillDecisions` in the gate record); `wiretap-codebase-core` (the
  subsystem map, the reserved names). Measure every edited `SKILL.md`: `powershell -NoProfile -Command "Get-ChildItem
  C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills -Recurse -Filter SKILL.md | ForEach-Object { '{0}
  {1}' -f (Get-Content $_.FullName -Raw).Length, $_.FullName }"`. Expected: every count below 20,000 (user rule); a
  skill over about 250 lines moves detail to `references/`.
- [ ] **Step 8: Graph.** Run `graphify update .` in the repo. Expected: exit 0.
- [ ] **Step 9: Verify and commit.** Run `npm test && npm run typecheck && npm run eslint`. Expected: PASS; exit 0.

```bash
git add docs/PLAN.md docs/PROGRESS.md README.md docs/README.md docs/TODO.md docs/OPEN_BUGS.md \
   docs/POST_WORK_FINDINGS.md .claude/CLAUDE.md
git commit -m "docs: M20 add-on skills in the plan, progress, README and skills table"
```

  The skill edits live outside the repository and are not part of this commit.
