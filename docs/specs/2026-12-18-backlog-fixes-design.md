# Backlog fixes: design

Date: 2026-12-18. Branch: `backlog-fixes`. Execution method: subagent-driven (one task at a time), with the project's
own agents (`wiretap:wiretap-coder`, `wiretap:foundry-module-dev`, `wiretap:wiretap-spec-reviewer`,
`wiretap:wiretap-code-reviewer`).

## Intent

The owner reviewed `docs/TODO.md` on 2026-12-17 and 2026-12-18, kept these entries, and delegated their design and plan
("I delegate to you for design and plans", "Get started on them"). Each is small and stands alone. The research behind
every decision below is in `~/.claude/work/backlog-fixes/item-research*.md` (outside the repository).

Goals: build the nine items; each ends with its tests, its docs and its `wiretap-*` skill updates. Non-goals: the larger
kept entries (element capture tool, script dispatcher mode, condition toggle script, `describe_schema` on other systems,
e2e registry gaps, Linux CI); they get their own designs. Anti-goals: no new dependency, no new setting beyond
`terminalCwd`, no change to an existing tool's arguments, no aliases or shims (the project has not been published).

## Items and decisions

Each item lists the approaches considered and the one chosen, with the reason.

### 1. Warn the GM when `claude` starts without the Wiretap tools

Today `withMcpWiring` (`server/terminal.ts`) only logs when it launches `claude` with no MCP config: wiring skipped for
the command (`planMcpWiring` gives `kind: 'skip'`), an unsafe config path, or a config write that throws.

- Measured (node-pty, 120x40, 2026-12-18): every launch on Windows starts with `ESC[2J ESC[H` from the terminal layer
  (the e2e marker shows it too), and Claude Code then switches to the alternate screen (`ESC[?1049h`). A notice written
  into the terminal stream is erased before the GM can read it.
- Chosen by the owner: a Foundry warning popup. `TERMINAL_STATE` gains an optional `warnings` field, a list of fixed
  codes from `TERMINAL_WARNINGS` in `shared/protocol.js`, present only when not empty. The sidecar sets the list at
  launch, sends it with every state of that PTY run (launch and reattach) and drops it when the PTY exits. Codes:
  `unwired-command` (the command line is not one Wiretap wires), `unwired-path` (the MCP config path cannot be quoted
  safely), `unwired-write` (the MCP config file could not be written), `cwd-missing` (item 3). The client shows one
  `ui.notifications.warn` per code, with text from `lang/en.json` (`WIRETAP.Terminal.Warning.<Code>`), when a state
  carrying the code arrives and the previous state this client saw did not carry it; a page reload during the run shows
  it once more. Unknown codes are ignored. No command text, path or error text crosses the socket.
- Rejected: writing into the terminal stream (erased, measured); a notice when the PTY exits (too late); a line beside
  the terminal in the sidebar (more UI for a rare case).

### 2. Screen reader label on the connection badge

`src/components/Wiretap.svelte`: add `role="status"` and `aria-live="polite"` to the `wiretap__status` span. One unit
test finds it by role. The visible text stays as it is.

### 3. Terminal starting folder (`terminalCwd`)

- Chosen: a client-scope String setting `terminalCwd` (default `''`), registered beside `terminalCommand`, `config:
  true`, added to the GM-only list in `OnceSetup.js`, with Name and Hint keys in `lang/en.json`. Client scope because
  the path belongs to one machine, as `terminalCommand` does. `TerminalConnection.launch` sends `cwd` in the launch
  payload only when the setting is not empty, so an empty setting sends today's payload.
- Sidecar: `LaunchPayload.cwd` is optional; a non-string is refused like a non-string command (warn, launch ignored). A
  string that is not an absolute path to an existing directory does not stop the launch: the PTY starts in
  `process.cwd()` and the launch's state carries the warning code `cwd-missing` (item 1) (no path echoed). The MCP
  config root does not change with the cwd.
- Rejected: world scope (one GM's path would apply on another GM's machine); refusing the launch on a bad folder (the GM
  would see an empty terminal).
- Security: the launch payload already chooses the command, so a chosen folder adds no new power; the sidecar stays
  loopback only.

### 4. Terminal repaint after a reload

A reattach replays the last `scrollbackLimit` characters as one chunk; the cut can start inside a full-screen program's
drawing.

- First, measure: reload the page while Claude (or the e2e marker in a full-screen mode) runs and record whether the
  screen comes back garbled. If it does not, the item stops there and the TODO entry is removed with the measurement.
- Chosen fix if it does: on a reattach to a running PTY, after the replay, the sidecar nudges the PTY size (columns + 1,
  then back after a short delay the implementer measures), so the program repaints. Other attached clients reflow once.
- Rejected: a client-side nudge (each client would nudge on every reconnect); a headless terminal emulator to replay a
  clean screen (a new dependency).
- e2e: one test that reloads the page with a running PTY and sees the replay, and one that resizes and sees the PTY get
  the new size.

### 5. Name refused add-on tools and skills in the browser console

- Chosen: `sanitizeRegistry` and `sanitizeSkills` keep `{ name, reason }` for each refusal (the label and the 200-byte
  cleaned reason they already log), at most 10 of each; the ok ack of `bridge:registry` carries `refusals` and
  `skillRefusals` only when not empty, beside the true counts. The client's warning lists each as `<name>: <reason>` and
  keeps the counts. The `BridgeRegistryAck` typedef in `shared/protocol.js` gains both fields.
- Rejected: one merged list (a `#<index>` label would be ambiguous); no cap (the payload can hold any number).

### 6. Mark add-only tools as not destructive

- Chosen: a new optional definition field `destructive`, which may only be `false` and only on a script with `mutates:
  true` (otherwise refused by `validateScriptDefinition`, like `strictNested` and `requiresUserInteraction`). It is
  threaded where `requiresUserInteraction` is: the shared validator and its normalized copy, `RegistryTool` and its
  `signature`, the plugin `OPTIONAL_FIELDS`, and the router's declared-versus-listed comparison that already guards
  `mutates` (a difference is `TOOL_GONE`). `syncRegistryTools` lists `destructiveHint: false` beside `readOnlyHint:
  false` for such a tool. Agent-saved scripts never carry it: their entries are built by the sidecar.
- A script declares `destructive: false` only when it never deletes or overwrites existing content; a side effect
  Foundry applies on its own, such as another scene becoming inactive when an active scene is created, does not count.
- Shipped scripts that get `destructive: false`: `create_documents`, `place_tiles`, `create_pack` and `roll`.
  `place_tokens` stays destructive: turning a condition on for a linked token's world actor can delete a condition the
  actor already had, on a system that overrides the toggle. `draw_table` stays destructive (it marks results drawn and
  can reset a table).
- Rejected: widening `mutates` to an enum (breaks every plugin); a name list in the sidecar (no plugin support).
- Not covered: the sidecar's built-in tools (backup tools, `save_script`) list no annotations today; unchanged.

### 7. Refuse folders that cannot be deleted

- Chosen: `prepareCreate` (`src/bridge/scripts/writes.js`) refuses, with `ARGS_INVALID` naming the entry, a Folder whose
  `type` is neither `Compendium` nor a world collection (`game.collections.get(type)` is undefined): today
  `ActiveEffect` and `Adventure`. The check sits with the other argument checks, before `guardWrite`, so a refused
  create never reaches a gate or an approval. It covers `create_documents` (with `fromUuids` copies), `batch` creates
  and the backup restore (a restore line holding such a folder fails with this reason).
- Rejected: a fixed name list (a future folder type would slip through); agent data only (a `fromUuids` copy is not
  agent data and would slip through).
- Not covered: changing an existing folder's `type` to one of these through an update or replace (the owner's decision
  names creates).
- Docs: the finding in `docs/POST_WORK_FINDINGS.md` gets its status updated.

### 8. Check the approval cause the sidecar sends

`src/bridge/approvals/sidecarApproval.js` passes `ack.cause` to `onAnswer` unchecked; an unknown cause would reach
`DENY_TEXT[cause]` in `callApproval.js` and throw (inferred from reading). Chosen: pass the cause only when
`APPROVAL_ASK_CAUSES` holds it, else `undefined` (which `callApproval` treats as `denied`). This gives the exported
constant its reader. A unit test sends an unknown cause and gets an ordinary denial.

### 9. Translate the power reasons in Review add-on skills

- Chosen: five keys under `WIRETAP.SkillReview.Power` in `lang/en.json` with today's English texts; `SkillReview.svelte`
  maps `power.kind` to a key, and the description-hooks reason (same kind `hooks`) by comparing `power.reason` with
  `SKILL_DESCRIPTION_HOOKS_REASON`; an unknown kind shows `power.reason`. `shared/skills.js` does not change, so the
  sidecar and the skill hashes do not either. Snippets stay as written (they are the skill's own text).
- Rejected: a reason id on `SkillPower` (changes the shared shape the sidecar stores, for no gain here).

## Verification

Each task: its new tests fail without the change and pass with it; the related unit and integration files, `npm run
typecheck` and `npm run eslint` on the touched files pass. Items 3 and 4 also run once end to end in the shared
`test-titan` world (one e2e run at a time; Foundry port 30000 and the sidecar ports must be free). The full `npm test`
and full e2e are not run unless a task's changes reach shared code that many tests read (items 5 and 6).

## Docs and skills

Each task updates `docs/TODO.md` (its entry removed), and the last task records the work in `docs/PROGRESS.md`, the
README (the `terminalCwd` setting, the `destructive` field for plugin authors) and every `wiretap-*` skill whose files
changed.
