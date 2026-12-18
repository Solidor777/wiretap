# Wiretap TODO

## AI bridge roadmap (terminal-relay design)

- [ ] Element capture tool (owner wants it built; replaces the sheet-only DOM scripts of docs/PLAN.md M15b, which D37
      dropped): one general tool that captures any rendered element of the Foundry page (a sheet, a dialog, a sidebar, a
      canvas region), so an agent can see and diagnose how something is drawn when it was not trained on it. Needs a
      design walkthrough first: what it returns (picture, size and layout numbers, or both), how an element is named,
      which endpoint draws it, what page access a `requires: 'dom'` script gets (`ctx.dom` is `{ document }` only
      today), and the 480,000 px default image area (`IMAGE_DEFAULT_MAX_PIXELS`), which the result enforcer does not
      check today. D37 is edited in place once the design is agreed

- [ ] Script dispatcher mode for MCP clients that do not defer tool schemas: `list_scripts` / `describe_script` /
      `run_script` (docs/PLAN.md D19; per-script deferred tools are the primary mode). Kept by the owner for people who
      use an MCP client other than Claude Code
- [ ] Show a notice in the terminal stream when `claude` launches without the Wiretap tools: when the MCP config write
      fails (today only the sidecar logs it) and when wiring is skipped (unsafe command or path). Kept by the owner
- [ ] POSIX mode assertions (`.wiretap` 0o700, config file 0o600 in `tests/unit/mcpConfigFile.test.js`) are skipped on
      Windows and have never run here; needs a Linux CI job to execute them (new tooling: walk it through with the owner
      first). Kept by the owner

- [ ] Make `destructiveHint` accurate for additive scripts: a definition has no field that declares a mutating script
      non-destructive, so the sidecar sets only `readOnlyHint` (`server/mcp.ts`) and every mutating script, including
      `create_documents`, keeps the MCP default `destructiveHint: true`. That is right for `delete_documents`,
      `replace_document` and `batch`; adding a definition field (shared contract, both validators, registry signature)
      would let `create_documents` say false. Kept by the owner (helps users of MCP clients other than Claude Code)
- [ ] `bridge:registry` acks carry counts only (`{ ok, accepted, refused, skillsAccepted, skillsRefused }`), so the
      client logs how many scripts and skills the sidecar refused but not which or why (the reasons are only in the
      sidecar log). Return `{ name, reason }` for each refused entry (sidecar change, bounded) so the client log can
      name them. Kept by the owner
- [ ] Refuse folders of type `ActiveEffect` and `Adventure` (no world collection) in `create_documents` (owner
      decision): Foundry creates them but cannot delete them (client error in `Folders#_onModifyContents`, server
      error in `Folder#_preDelete`; `docs/POST_WORK_FINDINGS.md`); only retyping one (`folder.update({ type: 'Item'
      })`) lets it be deleted. e2e does not create them
- [ ] `describe_schema` was exercised against the titan system and the core classes only; the walker on other systems'
      custom field classes is unverified (an unknown class is reported as a leaf with its class name). Kept by the
      owner: check it on the installed dnd5e, pf2e and draw-steel systems, each in a throwaway test world
- [ ] e2e registry (docs/PLAN.md section 4.8): the running list records world documents and whole world compendium
      packs (`Compendium`, id `world.<name>`) only; embedded documents are removed with their recorded parent and
      documents inside a pack with the pack. Add `parent`, `packId` and `sceneId` fields with the first flow that must
      create an embedded document under a document it did not create, or a document inside a pack it did not create;
      also the TITAN safety net's chat messages since the run start and the E2E users' broken hotbar entries, and the
      restore of world settings other than the risk gates. The sweep and census cover prefixed world documents of the
      types in `ALLOWED_DOCUMENT_NAMES` (ChatMessage by `flavor`, Setting by key prefix), world packs by title, combats
      and orphan tokens (`tests/e2e/registryCore.js`). Kept by the owner

## Carried-over cleanups

- [ ] Status badge accessibility: add `role="status"` / `aria-live="polite"` (fits #3 UX polish). Kept by the owner
- [ ] Configurable terminal working directory (`terminalCwd`). Kept by the owner
- [ ] Reattach fidelity for full-screen TUIs: a reattach replays a cut-off slice of the scrollback, which can leave a
      full-screen program (Claude Code) garbled until it redraws; force a repaint on reconnect (resize nudge) and cover
      reattach-after-reload and resize reflow in e2e

## After M7: ideas from the foundry-vtt-mcp survey

Accepted by the owner; each needs a design walkthrough when picked up. The survey is kept outside the repository.
Every item stays system agnostic; game-system support goes in separate add-on modules that depend on Wiretap, after
Wiretap is done.

- [ ] A condition toggle script for actors that have no token on a scene, through Foundry core
      `Actor#toggleStatusEffect` (`client/documents/actor.mjs:547`); tokens' conditions are toggled by `edit_tokens` and
      `place_tokens`. Item use is not in Foundry core, so it belongs in a system add-on, not Wiretap.
- [ ] Low priority: a player roll-request chat card, chat spoken as a token with whispers that fail on an ambiguous
      name, and installers.

## Deferred (later)

- [ ] `batch` cannot re-check compendium pack operations after a failure (the ghost and phantom repair reads the world
      database only).
- [ ] `APPROVAL_ASK_CAUSES` (`shared/approvalAsk.js`) is exported but only its test reads it. Use it or remove it.

- [ ] File tools beyond listing user data (not built in M23): uploading files, file previews (names are enough for
      now), and file sources other than Foundry user data (core `public` files, S3)

## Terminal buttons (known limits to improve)

- [ ] Answer panel limits (README "Terminal buttons", `wiretap-sidecar` references/answer-buttons.md): a key typed in
      the terminal hides the panel although Claude's prompt is still open (several answers in one question, or the first
      of several questions); two equal calls open at once, one answered by button, lose the other's panel; a tool
      approved in the terminal and cancelled with Esc leaves its request in other browsers for up to 600 s; a finished
      call whose hook body is over 1,048,576 bytes is refused and does not clear its request

## Add-on skills (optional later work)

- [ ] Optional (owner: not needed now): a sidecar watcher that restores the skill folder when anything but Wiretap
      changes it, so an agent edit inside `.wiretap/skills-<mcpPort>/` cannot load a skill that skipped the review
      until the next sync (the README states this limit today)
- [ ] Translate the power reasons and snippets shown in Review add-on skills: they show as the English text of
      `SKILL_POWER_REASONS` in `shared/skills.js`, which the sidecar shares, while the window's own labels come from
      `lang/en.json`
