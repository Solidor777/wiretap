# M22 Write Permissions With GM Approval, and Images From Add-on Tools Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Wiretap's on/off delete, replace and compendium gates with six three-way write permissions (Always
allow / Ask / Always deny, default Ask) answered by the GM in a Foundry approval window, and let shipped, plugin and
agent-saved client tools return PNG images.

**Architecture:** The write guard (`src/bridge/scripts/writeGuard.js`) stays synchronous: it judges each change or
delete against the permission of the document's area (world, maps, compendiums), throws on Always deny and records an
"approval need" for Ask in a per-call need list. The top-level write operations then call `approveWrite`, which asks
once per tool call through a queued ApplicationV2 + Svelte window, re-plans after the answer and refuses when the
targets changed. Each tool call carries an opaque per-MCP-session connection key (for "Approve for this turn" grants),
a cancel path and a reply-hold path so neither side times out while the window is open. Images travel beside the
result in the bridge ack and become MCP image items before the sidecar's existing result enforcer.

**Tech Stack:** JavaScript (client, shared), TypeScript (sidecar, run by tsx), Svelte 5 runes on Foundry VTT v14
ApplicationV2, Socket.IO, MCP SDK, vitest + happy-dom + @testing-library/svelte, Playwright (headless).

**Spec:** `docs/specs/2026-12-02-wiretap-m22-write-permissions-design.md` (read its "Builder-check
answers" section; it settles the open questions). Owner's words: `C:/Users/emper/.claude/work/map-markup/user-words.md`,
section "Walkthrough, 2026-12-02".

**Execution method:** one at a time (superpowers:subagent-driven-development with dispatching-sdd-agents)

## Global Constraints

Every task's requirements include this section. Paths are relative to the module root
`C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap`.

- Platform: Foundry VTT v14 (the codebase measures 14.364). Svelte 5 runes mounted directly on ApplicationV2, no
  middleware. No `:global` CSS selectors. No dynamic imports in shipping code.
- No backwards compatibility: the gates `allowDelete`, `allowReplace` and `allowCompendiumWrites` are removed from
  the registry, settings, lang keys, code, tests and docs. No alias, shim or migration. A world that had them open now
  asks, which is intended.
- Six world-scope, GM-only (`restricted: true`, `config: true`) String settings with choices `allow` / `ask` / `deny`,
  default `ask`: `worldChanges`, `worldDeletes`, `mapChanges`, `mapDeletes`, `compendiumChanges`,
  `compendiumDeletes`. Any stored value other than the three choices reads as `ask`.
- Area of a written document: inside a compendium pack → `compendiums` (a scene in a pack is a compendium write); a
  `Scene` or any document whose parent chain reaches a world `Scene` → `maps`; anything else → `world`.
- Action: an update or replace is a **change**; a delete is a **delete**; an update or replace that removes embedded
  documents (the guard's existing `analyzeChanges` risky operations, or a replace that drops embedded documents) is a
  change **and** a delete. Creating is never judged and never asks.
- A dry run never asks and is never refused by a permission (as the old delete/replace gates never applied to dry
  runs). The backup restore's dry run prepares with `dryRun: false` on purpose, so it meets Always deny but never asks.
- Ask: the window waits `APPROVAL_WAIT_MS` = 120,000 ms from when it is shown, then counts as Deny and closes.
  Closing the window, a cancelled call and a dropped socket count as Deny. Nothing is written before the answer; the
  write re-plans after the answer and refuses with `APPROVAL_STALE` when its targets changed.
- "Approve for this turn" lasts `TURN_GRANT_MS` = 300,000 ms, covers every area and action listed in that window, and
  only the connection key of the MCP session that asked. "Approve this request" covers those areas and actions for the
  rest of that one tool call. Grants live in the GM client's memory only.
- Reason: optional, at most `REASON_MAX_CHARS` = 500 characters, shown as plain text (Svelte text interpolation, never
  `{@html}`), never stored or logged.
- One window per tool call per not-yet-approved area/action set; windows queue one at a time; grants are re-checked
  before each queued window is shown.
- Images: PNG only (`image/png`), plain base64 data of at most `IMAGE_DATA_MAX_BYTES` (1,000,000) characters each; on
  the client the result with its images must serialize within `RESULT_WIRE_MAX_BYTES` (900,000 bytes), else
  `IMAGE_LIMIT` before sending. The sidecar's existing checks (`checkImages` in `server/resultBudget.ts`: warnings past
  `IMAGE_MAX_PER_RESULT` 1 and `IMAGE_MAX_SIDE_PIXELS` 1,280) apply unchanged.
- Bridge protocol version goes from 5 to 6 (`PROTOCOL_VERSION` in `shared/protocol.js`).
- Every shipped tool definition stays within `DEFINITION_MAX_BYTES` (800 bytes listed), measured with
  `npx tsx tests/measure/measureContext.mjs`.
- Code style (project `.claude/CLAUDE.md`): 120-column wrap; every variable typed with a one-line comment; every
  function with a JSDoc block (purpose, typed params, typed return); multi-line `{}` for every conditional scope;
  objects with more than one property and arrays with more than one entry are multi-line; Svelte components with more
  than one property are multi-line with `>` or `/>` on its own line. Comments state present behaviour only: no history,
  task numbers, plan or spec references.
- No permanent file deletion anywhere (`tests/unit/noPermanentDelete.test.js` enforces it). Remove files only with
  `trash` (forward-slash paths; verify the file is gone afterwards).
- Each task ends with `npm test`, `npm run typecheck` and `npm run eslint` passing (plus `npm run stylelint` when it
  touches styles or `.svelte` files) and one commit whose message ends with the attribution line
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- E2E: headless Playwright only; one e2e run at a time on this machine (check that ports 30000 and 31416-31419 have
  no listener: `Get-NetTCPConnection -LocalPort 30000,31416,31417,31418,31419 -State Listen` returns nothing); every
  wait inside a loaded page is at most 1,000 ms; a test answers the approval window itself and never waits on a human.
  After any e2e run: `npm run build`, recycle `dist/registerProbe.js`, `dist/registerProbe.js.map`,
  `dist/TerminalConnection.svelte.js` and `dist/TerminalConnection.svelte.js.map` with `trash`, then
  `npm run check:release` must pass.
- Before editing a subsystem's files, invoke its skill (they load by description only): `wiretap:wiretap-codebase-core`
  always, plus the ones each task names.

## Review Focus

The five uncovered conditions most likely to bite a GM or an add-on author; each has its test in the owning task.

1. A plugin tool that writes in several `ctx.core` calls inside one tool call: one window for the first change in an
   area, no second window for the next write of the same area and action, a new window for an area or action not yet
   approved (Task 8, "one approval covers later writes of the same area and action in one call").
2. Two agents at once: one session's "Approve for this turn" must not let a second MCP session write, and a grant must
   lapse after 5 minutes (Task 2 grant tests; Task 13 e2e "a turn grant covers the same MCP session but not another MCP session").
3. A window left open longer than 10 s: neither the client's 8 s handler limit nor the sidecar's 10 s reply wait may
   fire while the GM is deciding (Task 7 "holds the reply past its wait while the client renews the hold"; Task 8
   "pauses the handler limit while the GM is asked").
4. Targets that change while the window is open (another user deletes one of the documents, or a replace starts
   removing an embedded document someone added meanwhile): refuse and write nothing (Task 2 "refuses when the re-plan
   differs", Task 5 "refuses a replace that starts dropping embedded documents while the GM was asked" and "refuses a
   delete whose target was deleted while the GM was asked").
5. The agent's MCP request is cancelled, or the GM client's socket drops, while the window is open: the window closes,
   the answer is Deny, nothing is written (Task 3 "closes the window as a cancelled deny when the call is cancelled",
   Task 7 "emits bridge:cancel once when the MCP request is cancelled before the ack", Task 8 "a bridge:cancel aborts the invocation signal").

## Model/Effort directives

Project agent-identity rule (`.claude/CLAUDE.md`): implementers are `wiretap:wiretap-coder` (`server/`, `shared/`,
tests, build config) and `wiretap:foundry-module-dev` (client `.js` / `.svelte`). Per-task review: 
`wiretap:wiretap-spec-reviewer`, then `wiretap:wiretap-code-reviewer` (three fix rounds at most per task). Final
whole-branch review: `sdd-final-reviewer`, whose dispatch carries the Global Constraints above and the project rules.
The `dispatching-sdd-agents` ladder picks only model and effort for these agents.

Execution method: one at a time (superpowers:subagent-driven-development with dispatching-sdd-agents)

| Task | Implementer |
|---|---|
| 1 Shared write-permission registry | `wiretap:wiretap-coder` |
| 2 Client approval core | `wiretap:foundry-module-dev` |
| 3 Approval window and queue | `wiretap:foundry-module-dev` |
| 4 Unit-test permission fixture | `wiretap:wiretap-coder` |
| 5 Write guard judges permissions | `wiretap:foundry-module-dev` |
| 6 Remove the three old gates | `wiretap:wiretap-coder` |
| 7 Sidecar: connection key, reply hold, cancel, protocol 6 | `wiretap:wiretap-coder` |
| 8 Client: per-call approval wiring | `wiretap:foundry-module-dev` |
| 9 Reason argument on the write tools | `wiretap:foundry-module-dev` |
| 10 Sidecar: images from client tools | `wiretap:wiretap-coder` |
| 11 Client: image results | `wiretap:foundry-module-dev` |
| 12 E2E: existing specs on permissions | `wiretap:wiretap-coder` |
| 13 E2E: approval window and plugin image | `wiretap:wiretap-coder` |
| 14 Example plugin image tool | `wiretap:foundry-module-dev` |
| 15 Documentation, skills, graph | `wiretap:wiretap-coder` |

## Buddy-check directives

- Plan buddy check: declined 2026-12-02 by the dispatcher under the owner's delegated authority. The plan follows an
  approved design whose open questions a fresh builder check settled.
- Pre-authorized buddy checks (project rule: security boundary and protocol work), using
  `wiretap:wiretap-spec-reviewer` and `wiretap:wiretap-code-reviewer` as the two reviewers: Task 2 (approval core),
  Task 5 (write guard judges permissions), Task 7 (sidecar connection key, reply hold, cancel, protocol), Task 8
  (one approval per call, hold and cancel wiring).
- Standing rule for other tasks: auto-upgrade to a buddy check when a diff unexpectedly touches the write guard, the
  permission judgement, the bridge protocol or the image checks; otherwise the single spec-then-code review.

## Decisions this plan makes

Builder's calls the spec leaves open, decided here so every task reads one way.

- Setting names `worldChanges` … `compendiumDeletes` (above); lang group `WIRETAP.Settings.WritePermissions`.
- A GM's Deny (or close, timeout, cancel) is `APPROVAL_DENIED`; changed targets after the answer is `APPROVAL_STALE`;
  an Always deny setting is `GATE_DENIED` naming the setting (spec). Both new codes are client codes, not reserved.
- `create_documents` gets no `reason` argument: creates never ask, so it has no reader, and the definition budget is
  tight. `restore_backup` gets one (it replaces documents and can ask).
- `create_pack` becomes ungated: it was gated by the removed `allowCompendiumWrites`, and creating is not a change by
  the owner's ruling. **Raised for owner confirmation** in the plan report.
- Images also flow from agent-saved scripts: they run through the same `callTool` runtime, so leaving them out would
  drop their images silently.
- Wait extension: the client sends `bridge:replyWait` `{ requestId, waitMs }` while a call waits for the GM (at once
  and every `REPLY_HOLD_RENEW_MS` = 10,000 ms, asking `REPLY_HOLD_MS` = 30,000 ms), and once more with the call's
  remaining time when the wait ends; the sidecar moves that call's reply and piece-ack timers.
- Cancel: the sidecar sends `bridge:cancel` `{ requestId }` when the MCP request's abort signal fires; the client
  aborts that invocation's signal, which closes its window as Deny. A socket disconnect aborts every in-flight
  invocation of that socket.
- Connection key: 16 random bytes in base64url (22 characters) made per MCP session in `server/mcp.ts`, sent as
  `connection` on every `bridge:invoke` of that session; the client accepts only `/^[A-Za-z0-9_-]{22}$/`. With no valid
  key, "Approve for this turn" acts as "Approve this request".
- The plugin `apiVersion` stays 1: images (`ctx.shape.images`) and `reason` are additions a plugin can feature-detect.

## File Structure

| File | Responsibility | Task |
|---|---|---|
| `shared/writePermissions.js` (new) | Areas, actions, setting names, choices, sanitizer, limits, codes, the deny text | 1 |
| `src/settings/writePermissions.js` (new) | Registers the six settings | 2 |
| `src/bridge/approvals/writeAreas.js` (new) | `areaOf`, `containerOf` | 2 |
| `src/bridge/approvals/needs.js` (new) | Need records, the per-call need list, the window summary | 2 |
| `src/bridge/approvals/grants.js` (new) | "For this turn" grants per connection key, in memory | 2 |
| `src/bridge/approvals/callApproval.js` (new) | `readPermission`, `checkReason`, `createCallApproval`, `approveWrite` | 2 |
| `src/bridge/approvals/approvalQueue.js` (new) | One-at-a-time window queue, 120 s timeout, cancel, `approvalService` | 3 |
| `src/apps/WriteApprovalApp.js`, `src/components/WriteApproval.svelte` (new) | The approval window | 3 |
| `tests/unit/writePermissionsFixture.js` (new) | `ALLOW_WRITES`, `settingsGetter` for unit tests | 4 |
| `src/bridge/scripts/writeGuard.js`, `writes.js`, `writeReplace.js`, `writeBatch.js`, `src/bridge/backup/restoreBackup.js` | The guard's permission judgement and the planners' need lists | 5 |
| `shared/gates.js`, `lang/en.json`, `src/bridge/scripts/createPack.js`, `packDefinitions.js` | Gate removal | 6 |
| `shared/protocol.js`, `server/mcp.ts`, `server/endpoints.ts`, `server/foundryBridge.ts`, `server/agentScriptTools.ts`, `server/backupTools.ts` | Connection key, reply hold, cancel | 7 |
| `src/bridge/replyHold.js`, `src/bridge/scripts/callDeadline.js` (new); `src/bridge/foundryBridge.js`, `callTool.js`, `ctx.js`, `core.js`, `agentScript.js`, `restoreBackup.js` | Per-call approval, pausable limit, invocation signal | 8 |
| `src/bridge/scripts/definitions.js` and the four write handlers | `reason` argument | 9 |
| `server/resultContent.ts` (new), `server/endpoints.ts`, `server/mcp.ts`, `server/agentScriptTools.ts` | Ack images to MCP image items | 10 |
| `src/bridge/scripts/imageResult.js` (new), `shape.js`, `callTool.js`, `src/bridge/foundryBridge.js` | Image results on the client | 11 |
| `tests/e2e/**` | E2E | 12, 13 |
| `examples/spell-text-plugin/**` | Example image tool | 14 |
| docs, README, `skills/wiretap/SKILL.md`, codebase skills | Documentation | 15 |

---

### Task 1: Shared write-permission registry

The owner asked for six Always allow / Ask / Always deny permissions (world, maps, compendiums × changes, deletes),
default Ask. This task delivers the one shared definition of them, which the client guard, the settings registration,
the e2e setting recorder and the docs all read, so no second list can drift.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-write-guard`.

**Files:**
- Create: `shared/writePermissions.js`
- Test: `tests/unit/writePermissions.test.js`

**Interfaces:**
- Consumes: `GATE_DENIED` from `shared/protocol.js`; `utf8Bytes` from `shared/utf8.js` (tests).
- Produces (all exported from `shared/writePermissions.js`, plain JS, no dependencies besides `./protocol.js`):
  - `WRITE_AREAS`: frozen `['world', 'maps', 'compendiums']`; `WRITE_ACTIONS`: frozen `['change', 'delete']`.
  - `PERMISSION_CHOICES`: frozen `['allow', 'ask', 'deny']`; `PERMISSION_DEFAULT` = `'ask'`.
  - `WRITE_PERMISSIONS`: frozen record, in this key order, `worldChanges: { area: 'world', action: 'change' }`,
    `worldDeletes`, `mapChanges`, `mapDeletes`, `compendiumChanges`, `compendiumDeletes` (each entry frozen).
  - `permissionSetting(area: WriteArea, action: WriteAction): string` – the setting name of that pair.
  - `sanitizePermission(value: unknown): 'allow' | 'ask' | 'deny'` – exactly one of the three strings, else `'ask'`.
  - `permissionDenial(area, action): string` – the GATE_DENIED text, exactly
    `Write permission <name> is set to deny: only a GM can change it in the Wiretap module settings.`
  - `APPROVAL_WAIT_MS` = 120000, `TURN_GRANT_MS` = 300000, `REASON_MAX_CHARS` = 500.
  - `APPROVAL_DENIED` = `'APPROVAL_DENIED'`, `APPROVAL_STALE` = `'APPROVAL_STALE'`.
  - JSDoc typedefs `WriteArea` (`'world' | 'maps' | 'compendiums'`), `WriteAction` (`'change' | 'delete'`),
    `WritePermission` (`'allow' | 'ask' | 'deny'`).

- [x] **Step 1: Write the failing tests** in `tests/unit/writePermissions.test.js`

```js
describe('write permissions', () => {
   it('names one setting per area and action, in a fixed order', () => {
      expect(Object.keys(WRITE_PERMISSIONS)).toEqual([
         'worldChanges', 'worldDeletes', 'mapChanges', 'mapDeletes', 'compendiumChanges', 'compendiumDeletes',
      ]);
      expect(permissionSetting('maps', 'delete')).toBe('mapDeletes');
      expect(permissionSetting('compendiums', 'change')).toBe('compendiumChanges');
      expect(Object.isFrozen(WRITE_PERMISSIONS.worldChanges)).toBe(true);
   });
   it('reads only allow, ask and deny; any other value reads as ask', () => {
      expect(sanitizePermission('allow')).toBe('allow');
      expect(sanitizePermission('deny')).toBe('deny');
      for (const value of [undefined, null, false, true, 'ALLOW', ' allow', 'Allow', 1, {}, []]) {
         expect(sanitizePermission(value)).toBe('ask');
      }
   });
   it('pins the default, the wait, the grant, the reason limit and the codes', () => {
      expect(PERMISSION_DEFAULT).toBe('ask');
      expect(APPROVAL_WAIT_MS).toBe(120000);
      expect(TURN_GRANT_MS).toBe(300000);
      expect(REASON_MAX_CHARS).toBe(500);
      expect([APPROVAL_DENIED, APPROVAL_STALE]).toEqual(['APPROVAL_DENIED', 'APPROVAL_STALE']);
   });
   it('words a denial that names the setting within 256 bytes', () => {
      expect(permissionDenial('world', 'change')).toBe(
         'Write permission worldChanges is set to deny: only a GM can change it in the Wiretap module settings.');
      for (const name of Object.keys(WRITE_PERMISSIONS)) {
         const { area, action } = WRITE_PERMISSIONS[name];
         expect(utf8Bytes(permissionDenial(area, action))).toBeLessThanOrEqual(256);
      }
   });
});
```

- [x] **Step 2: Run the tests and see them fail**

Run: `npx vitest run tests/unit/writePermissions.test.js`
Expected: FAIL (cannot resolve `$shared/writePermissions.js`).

- [x] **Step 3: Implement `shared/writePermissions.js`** with the exports above. A file header comment says the module
  is shared by the client and the sidecar and has no dependencies besides `./protocol.js`.

- [x] **Step 4: Run the tests and see them pass**

Run: `npx vitest run tests/unit/writePermissions.test.js` → PASS; then `npm test`, `npm run typecheck`,
`npm run eslint` → all pass.

- [x] **Step 5: Commit** – `git add shared/writePermissions.js tests/unit/writePermissions.test.js`;
  message `feat: shared write permission registry`.

---

### Task 2: Client approval core

The owner asked that changes and deletes in each area ask the GM, with "Approve this request" and "Approve for this
turn" (5 minutes, only the asking agent connection). This task delivers the client logic that decides whether a write
needs the GM, collects what one tool call needs, remembers grants, and runs ask-then-re-check around a write. The
window itself is Task 3; the guard that fills the need list is Task 5.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-client`, `wiretap:wiretap-write-guard`,
`foundry-vtt:foundry-vtt`.

**Files:**
- Create: `src/settings/writePermissions.js`, `src/bridge/approvals/writeAreas.js`, `src/bridge/approvals/needs.js`,
  `src/bridge/approvals/grants.js`, `src/bridge/approvals/callApproval.js`
- Modify: `src/hooks/OnceInit.js` (call `registerWritePermissionSettings()` right after `registerGateSettings()`),
  `lang/en.json` (group `WIRETAP.Settings.WritePermissions`)
- Test: `tests/unit/writePermissionSettings.test.js`, `tests/unit/writeAreas.test.js`, `tests/unit/writeNeeds.test.js`,
  `tests/unit/approvalGrants.test.js`, `tests/unit/callApproval.test.js`; modify `tests/unit/OnceInit.test.js`

**Interfaces:**
- Consumes (Task 1): `WRITE_PERMISSIONS`, `WRITE_AREAS`, `WRITE_ACTIONS`, `PERMISSION_CHOICES`, `PERMISSION_DEFAULT`,
  `permissionSetting`, `sanitizePermission`, `TURN_GRANT_MS`, `REASON_MAX_CHARS`, `APPROVAL_DENIED`, `APPROVAL_STALE`.
  `ScriptError` from `src/bridge/scripts/registry.js`; `cleanForLog` from `shared/logText.js`; `GATE_DENIED`.
- Produces:
  - `src/settings/writePermissions.js`: `permissionLangKey(name: string, part: 'Name' | 'Hint'): string` →
    `WIRETAP.Settings.WritePermissions.<Name with first letter upper-cased>.<part>`;
    `registerWritePermissionSettings(): void` – one `game.settings.register('wiretap', name, …)` per
    `WRITE_PERMISSIONS` entry: `scope: 'world'`, `restricted: true`, `config: true`, `type: String`,
    `default: PERMISSION_DEFAULT`, `choices: { allow: 'WIRETAP.Settings.WritePermissions.Choices.Allow', ask: …Ask,
    deny: …Deny }`.
  - `src/bridge/approvals/writeAreas.js`: `areaOf(document: object): WriteArea` (`document.pack` truthy →
    `'compendiums'`; else the document or any ancestor through `.parent` with `documentName === 'Scene'` → `'maps'`;
    else `'world'`); `containerOf(document: object): string | null` (maps → that Scene's `name`; compendiums →
    `game.packs.get(document.pack)?.title ?? document.pack`; world → null; text cut with `cleanForLog(text, 64)`).
  - `src/bridge/approvals/needs.js`:
    - typedef `Need` `{ area: WriteArea, action: WriteAction, uuid: string, documentName: string, name: string,
      container: string | null }`; typedef `NeedList` `{ add(need: Need): void, list(): Need[], keys(): string[],
      signature(): string, readonly size: number }`; typedef `SummaryRow` `{ area, action, count: number,
      types: string[], names: string[], more: number, containers: string[] }`.
    - `needKey(area, action): string` → `'<area>.<action>'`.
    - `needOf(document: object, area: WriteArea, action: WriteAction): Need` – `name` is `document.name ??
      document.key` cut to 64 bytes by `cleanForLog`, or `'<documentName> <id>'` when empty (walls have no name).
    - `createNeedList(): NeedList` – `add` ignores a repeat of the same key and uuid; `list` in first-add order;
      `keys` the distinct need keys sorted; `signature` the sorted `'<key>|<uuid>'` strings joined by `'\n'`.
    - `summarizeNeeds(needs: Need[]): SummaryRow[]` – one row per area and action present, ordered by `WRITE_AREAS`
      then `WRITE_ACTIONS`; `types` distinct sorted; `names` the first `SUMMARY_NAMES_MAX` (5) in order; `more` =
      count − names.length; `containers` distinct non-null, first `SUMMARY_CONTAINERS_MAX` (3).
  - `src/bridge/approvals/grants.js`: `createGrantStore({ now?: () => number }): GrantStore` with
    `grant(connection: string | undefined, keys: string[], untilMs: number): void`,
    `covers(connection: string | undefined, key: string): boolean` (false for an undefined connection or a lapsed
    grant: covered while `now() < untilMs`), `coversAll(connection, keys: string[]): boolean` (false for an empty
    list); module singleton `approvalGrants = createGrantStore()`.
  - `src/bridge/approvals/callApproval.js`:
    - `readPermission(area, action): WritePermission` – `sanitizePermission(game.settings.get('wiretap',
      permissionSetting(area, action)))`; a throwing read is `'ask'`.
    - `checkReason(reason: unknown): string | undefined` – undefined passes; a string of at most 500 characters
      (`reason.length`) passes; anything else throws `ScriptError('ARGS_INVALID', 'reason must be text of at most 500
      characters.')`.
    - typedefs `ApprovalRequest` `{ connection: string | undefined, keys: string[], rows: SummaryRow[],
      reason: string | undefined, signal: AbortSignal | undefined }`; `ApprovalAnswer` `{ answer: 'once' | 'turn' |
      'deny' | 'covered', cause?: 'denied' | 'closed' | 'timeout' | 'cancelled' }`; `ApprovalService`
      `{ request(request: ApprovalRequest): Promise<ApprovalAnswer>, grants: GrantStore }`; `CallWait`
      `{ pause(): void, resume(): void }`.
    - `createCallApproval({ connection, signal, wait, service, now }): CallApproval` (`wait` and `now` optional,
      `now` defaults to `Date.now`) with `uncovered(needs: Need[]): Need[]` (the needs whose key is neither approved
      earlier in this call nor `service.grants.covers(connection, key)`) and `ask(needs: Need[], reason?: string):
      Promise<void>`: calls `wait?.pause()`, awaits `service.request({ connection, keys, rows:
      summarizeNeeds(needs), reason, signal })`, calls `wait?.resume()` in a `finally`; `once` and `covered` add the
      keys to this call's approved set; `turn` does that and `service.grants.grant(connection, keys, now() +
      TURN_GRANT_MS)`; `deny` throws `ScriptError(APPROVAL_DENIED, text)` with text by cause: denied
      `The GM denied this write; nothing was written.`, closed `The GM closed the approval window; nothing was
      written.`, timeout `The GM did not answer within 120 s; nothing was written.`, cancelled `The call was cancelled
      while it waited for the GM; nothing was written.` (no cause reads as denied).
    - `approveWrite<T>(approval: CallApproval | undefined, { dryRun, reason }, prepare: (needs: NeedList) =>
      Promise<T>): Promise<T>` – the algorithm below.

`approveWrite` (its order is the safety property, so it is fixed here):

1. `first = createNeedList()`; `plan = await prepare(first)`.
2. If `dryRun` is true, or `first.size === 0`, return `plan`.
3. If `approval` is undefined, throw `ScriptError(GATE_DENIED, "This write needs the GM's approval, and this caller
   cannot ask for it; nothing was written.")`.
4. `missing = approval.uncovered(first.list())`; if empty, return `plan`.
5. `await approval.ask(missing, reason)` (throws on Deny).
6. `second = createNeedList()`; `replanned = await prepare(second)`.
7. If `second.signature() !== first.signature()` or `approval.uncovered(second.list()).length > 0`, throw
   `ScriptError(APPROVAL_STALE, 'The documents to write changed while the GM was asked; nothing was written. Call
   again.')`. Else return `replanned`.

Lang texts (`lang/en.json`, group `WIRETAP.Settings.WritePermissions`): Names "World changes", "World deletes",
"Map changes", "Map deletes", "Compendium changes", "Compendium deletes". Hints, in this pattern: World changes
"Agent tools that update or replace documents outside scenes and compendium packs (actors, items, journals, and the
rest). Ask opens an approval window for the GM." World deletes "Agent tools that delete such documents, or remove
their embedded documents in an update or replace. Deleting cannot be undone. Ask opens an approval window for the
GM." Map changes / Map deletes: the same with "scenes and everything in a scene (walls, lights, sounds, tiles,
drawings, regions, notes, templates, tokens)". Compendium changes / deletes: the same with "documents inside
compendium packs, a scene stored in a pack included". Choices: `Allow` "Always allow", `Ask` "Ask", `Deny` "Always
deny".

- [x] **Step 1: Write the failing tests**

```js
// tests/unit/writePermissionSettings.test.js
it('registers one world-scope GM setting per permission, defaulting to ask', () => {
   registerWritePermissionSettings();
   expect(registered.map(([, name]) => name)).toEqual(Object.keys(WRITE_PERMISSIONS));
   for (const [module, name, config] of registered) {
      expect(module).toBe('wiretap');
      expect(config).toMatchObject({ scope: 'world', restricted: true, config: true, type: String, default: 'ask' });
      expect(Object.keys(config.choices)).toEqual(['allow', 'ask', 'deny']);
      expect(config.name).toBe(permissionLangKey(name, 'Name'));
   }
});
it('has a name, a hint and the three choice texts in lang/en.json for every permission', () => { /* read the
   JSON, resolve each key from permissionLangKey and the three Choices keys; each is a non-empty string */ });

// tests/unit/writeAreas.test.js
it('puts a document inside a pack in compendiums, a scene stored in a pack included', () => {
   expect(areaOf({ documentName: 'Scene', pack: 'world.maps' })).toBe('compendiums');
   expect(areaOf({ documentName: 'Wall', pack: 'world.maps', parent: { documentName: 'Scene' } }))
      .toBe('compendiums');
});
it('puts a world scene and anything under it in maps, a token delta item included', () => {
   const scene = { documentName: 'Scene', name: 'Farm' };
   const token = { documentName: 'Token', parent: scene };
   const item = { documentName: 'Item', parent: { documentName: 'ActorDelta', parent: token } };
   expect(areaOf(scene)).toBe('maps');
   expect(areaOf(item)).toBe('maps');
   expect(containerOf(item)).toBe('Farm');
});
it('puts every other document in world', () => {
   expect(areaOf({ documentName: 'Actor' })).toBe('world');
   expect(areaOf({ documentName: 'Item', parent: { documentName: 'Actor' } })).toBe('world');
   expect(containerOf({ documentName: 'Actor' })).toBeNull();
});

// tests/unit/writeNeeds.test.js
it('keeps one need per key and uuid, and signs the list independent of order', () => { /* add the same need
   twice: size 1; two lists with the same needs added in reverse order have equal signature() */ });
it('summarizes per area then action, with five names, the rest counted, and three containers', () => {
   // 7 Wall deletes in scene "Farm": one row { area: 'maps', action: 'delete', count: 7, types: ['Wall'],
   // names: <first 5>, more: 2, containers: ['Farm'] }; a world change row sorts before it.
});
it('names an unnamed document by class and id', () => {
   expect(needOf({ documentName: 'Wall', id: 'abc', uuid: 'Scene.s.Wall.abc' }, 'maps', 'delete').name)
      .toBe('Wall abc');
});

// tests/unit/approvalGrants.test.js
it('covers a key for the granting connection only, until the grant lapses', () => {
   let clock = 1000;
   const grants = createGrantStore({ now: () => clock });
   grants.grant('A'.repeat(22), ['maps.delete'], clock + 300000);
   expect(grants.covers('A'.repeat(22), 'maps.delete')).toBe(true);
   expect(grants.covers('B'.repeat(22), 'maps.delete')).toBe(false);
   expect(grants.covers('A'.repeat(22), 'maps.change')).toBe(false);
   clock += 300000;
   expect(grants.covers('A'.repeat(22), 'maps.delete')).toBe(false);
});
it('grants nothing to a call with no connection key', () => {
   const grants = createGrantStore();
   grants.grant(undefined, ['world.change'], Date.now() + 300000);
   expect(grants.covers(undefined, 'world.change')).toBe(false);
});

// tests/unit/callApproval.test.js (a fake service records requests and returns a scripted answer)
it('reads a missing, unreadable or unknown permission as ask', () => { /* settings.get returns undefined, throws,
   or 'sometimes' -> readPermission(...) === 'ask'; 'allow' and 'deny' read as themselves */ });
it('accepts a reason of 500 characters and refuses 501 or a non-string', () => { /* 'x'.repeat(500) passes;
   'x'.repeat(501) and 5 throw ARGS_INVALID with the exact text */ });
it('returns the plan without asking on a dry run or when nothing needs the GM', async () => { /* prepare adds a
   need; dryRun: true -> service.request never called; prepare adds none -> never called */ });
it('refuses an ask with no approval to ask through', async () => { /* approval undefined, one need -> GATE_DENIED */ });
it('asks once, re-plans, and returns the re-planned result on approve this request', async () => {
   // prepare is called twice; the second result is returned; request carries rows from summarizeNeeds and the
   // reason; a later approveWrite in the same call with the same key does not ask again.
});
it('records a 5-minute grant for the connection on approve for this turn', async () => { /* grants.covers(conn,
   key) is true after, and false 300000 ms later on the injected clock */ });
it('throws APPROVAL_DENIED with the cause text on deny', async () => { /* causes denied, closed, timeout,
   cancelled -> exact texts above; prepare called once */ });
it('refuses when the re-plan differs', async () => { /* second prepare adds another uuid -> APPROVAL_STALE */ });
it('pauses and resumes the call wait around the ask, also when it is denied', async () => { /* wait.pause and
   wait.resume each called once, resume after the answer */ });
```

Fill each commented body with the assertions its comment states; the names above are the test names.

- [x] **Step 2: Run the tests and see them fail**

Run: `npx vitest run tests/unit/writePermissionSettings.test.js tests/unit/writeAreas.test.js
tests/unit/writeNeeds.test.js tests/unit/approvalGrants.test.js tests/unit/callApproval.test.js`
Expected: FAIL (modules not found).

- [x] **Step 3: Implement** the five modules with the signatures above, the `OnceInit.js` call and the lang keys.
  Update `tests/unit/OnceInit.test.js` to assert the six settings are registered during `init`.

- [x] **Step 4: Run the tests and see them pass**, then `npm test`, `npm run typecheck`, `npm run eslint`.

- [x] **Step 5: Commit** – message `feat: client write permission settings, needs, grants and approval flow`.

---

### Task 3: Approval window and queue

The owner asked for a Foundry window with "Approve this request", "Approve for this turn" and "Deny", showing the
agent's reason, sized to its content and scrolling past a maximum height. This task delivers the window and the queue
that shows one window at a time, times out after 120 s and closes on cancel.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-client`, `wiretap:wiretap-addon-skills`
(the Review add-on skills window is the pattern), `web-ui:svelte-5`, `foundry-vtt:foundry-svelte`.

**Files:**
- Create: `src/bridge/approvals/approvalQueue.js`, `src/apps/WriteApprovalApp.js`, `src/components/WriteApproval.svelte`
- Modify: `lang/en.json` (group `WIRETAP.WriteApproval`)
- Modify: `tests/setup.js` – add `globalThis.foundry.applications = { api: { ApplicationV2: <a minimal stub class with
  async render() and async close() that call _renderHTML/_replaceHTML and _onClose> } }`, because the call path
  (Task 8) imports `approvalQueue.js`, which imports the app, and an app class extends `ApplicationV2` when its module
  loads; without the stub every unit test of a write script would fail to import. (`tests/unit/OnceInit.test.js`
  replaces `foundry.applications` with its own; keep that working.)
- Test: `tests/unit/approvalQueue.test.js`, `tests/unit/WriteApproval.test.js`, `tests/unit/WriteApprovalApp.test.js`

**Interfaces:**
- Consumes (Task 2): `ApprovalRequest`, `ApprovalAnswer`, `ApprovalService`, `SummaryRow`, `approvalGrants`
  (`coversAll`). `APPROVAL_WAIT_MS` (Task 1).
- Produces:
  - `createApprovalQueue({ open, grants, timers? }): { request(request: ApprovalRequest): Promise<ApprovalAnswer> }`
    where `open(request: ApprovalRequest, onAnswer: (answer: 'once' | 'turn' | 'deny', cause?: 'closed') => void):
    { close(): void }`
    and `timers` defaults to `{ setTimeout, clearTimeout }`. Behaviour, in order, for each request (FIFO, one shown
    at a time): when its turn comes, a request whose `signal` is already aborted resolves `{ answer: 'deny', cause:
    'cancelled' }`; one whose keys `grants.coversAll(connection, keys)` resolves `{ answer: 'covered' }` without a
    window; otherwise `open` is called and the first of these settles it: the window's answer (`once` / `turn` as is,
    `deny` as `{ answer: 'deny', cause: 'denied' }`), the window closed without an answer (the app calls
    `onAnswer('deny')` after a close it did not start: cause `'closed'`, see below), `APPROVAL_WAIT_MS` elapsed
    (close the window, cause `'timeout'`), the signal aborting (close the window, cause `'cancelled'`). A signal that
    aborts while the request still waits in the queue resolves it at once with cause `'cancelled'` and it is never
    shown. Later calls to `onAnswer` are ignored.
  - `approvalService: ApprovalService` = `{ request: queue.request, grants: approvalGrants }`, the queue built with
    `open: openWriteApproval`.
  - `src/apps/WriteApprovalApp.js`: `class WriteApprovalApp extends foundry.applications.api.ApplicationV2` with
    `DEFAULT_OPTIONS` `{ classes: ['wiretap-write-approval'], window: { title: 'WIRETAP.WriteApproval.Title', icon:
    'fa-solid fa-user-shield', resizable: true }, position: { width: 560, height: 'auto' } }`; constructor
    `(options: { request: ApprovalRequest, onAnswer: (answer, cause?) => void })`; it mounts `WriteApproval` on first
    render and unmounts in `_onClose`; a button answer calls `onAnswer` then closes; `_onClose` without an earlier
    answer calls `onAnswer('deny', 'closed')`. `openWriteApproval(request, onAnswer): { close(): void }` renders a new
    window (`render({ force: true })`) and returns a `close` that closes it without answering (the queue already
    settled). The queue maps a `('deny', 'closed')` call to cause `'closed'` and a plain `'deny'` to `'denied'`.
  - `src/components/WriteApproval.svelte`: props `{ request: ApprovalRequest, onanswer: (answer: 'once' | 'turn' |
    'deny') => void }`. Renders: the reason when present, as text, under a heading; one row per `SummaryRow` –
    area label, action label, count, the types joined by ", ", the names joined by ", " plus "and N more" when `more` >
    0, and "In: <containers>" when present; three buttons in this order: Approve this request (`once`), Approve for
    this turn (5 minutes) (`turn`), Deny (`deny`). The body (reason and rows) is a scroll region with `max-height:
    75vh` and `overflow-y: auto` in the component's own scoped `<style>`; the buttons stay below it. Every string
    comes from `game.i18n` (`WIRETAP.WriteApproval.*`: Title "Agent write approval", Reason "Reason from the agent",
    NoReason "The agent gave no reason.", Areas.World/Maps/Compendiums "World"/"Maps"/"Compendiums",
    Actions.Change/Delete "Change"/"Delete", More "and {count} more", In "In: {names}", ApproveOnce "Approve this
    request", ApproveTurn "Approve for this turn (5 minutes)", Deny "Deny", TurnHint "Covers this agent connection
    only, for every area listed here.").

- [x] **Step 1: Write the failing tests**

```js
// tests/unit/approvalQueue.test.js (fake open records calls and exposes the onAnswer it got; vi.useFakeTimers())
it('shows one window at a time, in order', async () => { /* two requests: open called once; answer the first
   'once' -> first resolves { answer: 'once' }, then open called for the second */ });
it('answers a queued request covered by a grant made meanwhile without a window', async () => { /* first answered
   'turn' and the test grants its keys for connection C; the second request of C with the same keys resolves
   { answer: 'covered' } and open is called once in all */ });
it('denies after 120 s and closes the window', async () => {
   const pending = queue.request(request);
   await vi.advanceTimersByTimeAsync(119999);
   expect(closed).toBe(0);
   await vi.advanceTimersByTimeAsync(1);
   await expect(pending).resolves.toEqual({ answer: 'deny', cause: 'timeout' });
   expect(closed).toBe(1);
});
it('closes the window as a cancelled deny when the call is cancelled', async () => { /* abort the signal while
   shown -> { answer: 'deny', cause: 'cancelled' }, close called once; a request aborted while queued is never
   opened */ });
it('counts a window closed by the GM as a closed deny and ignores answers after the first', async () => { /* the
   fake calls onAnswer('deny', 'closed') then onAnswer('once') -> { answer: 'deny', cause: 'closed' } */ });

// tests/unit/WriteApproval.test.js (@testing-library/svelte, as tests/unit/SkillReview.test.js does)
it('shows the reason as text, never as markup', () => { /* reason '<b>x</b>' renders the literal text and no b
   element */ });
it('lists each area and action with count, types, five names, the rest counted and the scene', () => { /* rows
   from summarizeNeeds; asserts the localization keys the test i18n returns and the names */ });
it('answers once, turn or deny from its three buttons, in that order', async () => { /* click each -> onanswer
   called with 'once', 'turn', 'deny' */ });
it('says when the agent gave no reason', () => { /* reason undefined -> WIRETAP.WriteApproval.NoReason shown */ });

// tests/unit/WriteApprovalApp.test.js (over the ApplicationV2 stub of tests/setup.js)
it('answers deny with cause closed when closed without an answer', async () => { /* app._onClose({}) ->
   onAnswer('deny', 'closed') once */ });
it('answers once and does not answer again when it then closes', async () => { /* a button answer 'once', then
   _onClose -> onAnswer called exactly once with 'once' */ });
```

- [x] **Step 2: Run them and see them fail** – `npx vitest run tests/unit/approvalQueue.test.js
  tests/unit/WriteApproval.test.js tests/unit/WriteApprovalApp.test.js` → FAIL (modules missing).

- [x] **Step 3: Implement** the queue, the app and the component with the interfaces above, and the lang keys.

- [x] **Step 4: Run them and see them pass**, then `npm test`, `npm run typecheck`, `npm run eslint`,
  `npm run stylelint`, `npm run build` (the component compiles in the shipping build).

- [x] **Step 5: Commit** – message `feat: write approval window and queue`.

---

### Task 4: Unit-test permission fixture

The owner's default for every permission is Ask. Once the guard judges permissions (Task 5), every unit test that
writes would need a GM answer. This task makes unit tests default to "allow" for the six permissions, so later tasks
only touch the tests that are about permissions. It changes no product code and the suite stays green.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test`.

**Files:**
- Create: `tests/unit/writePermissionsFixture.js`
- Modify: `tests/setup.js` (the global `game.settings.get`), `tests/unit/mockWriteWorld.js` (its `settings: { get: ()
  => false }` near line 949), and every unit test that assigns `game.settings.get = (module, key) => gates[key]` (find
  them with `rg -l "settings\.get\s*=" tests/unit`; today: macroCommandGate, operatorGrid, riskGates, restoreBackup,
  sizeNotes, writeActAs, writeBackstop, writeBatch, writeBatchStrict, writeCopyCreate, writeCreate, writeDelete,
  writeFields, writeGuard, writeHardening, writeIdempotency, writeIdempotencyStrict, writeKeepId, writePhaseB,
  writeReplace, writeReplaceRestore, writeReplaceStrict, writeScripts, writeUpdate, foundryBridge.noSettingWrites,
  bridgeSettings.client, foundryBridge.client, foundryBridge.identify)

**Interfaces:**
- Consumes (Task 1): `WRITE_PERMISSIONS`.
- Produces: `ALLOW_WRITES` – frozen record of the six setting names, each `'allow'`;
  `settingsGetter(values: Record<string, unknown>): (module: string, key: string) => unknown` – returns
  `values[key]` when `values` has the own key, else `ALLOW_WRITES[key]` (undefined for any other key). Later tasks
  write `settingsGetter({ ...gates, mapDeletes: 'ask' })` to test a permission.

- [x] **Step 1: Write the failing test** `tests/unit/writePermissionsFixture.test.js`:

```js
it('allows every permission unless a test names its own value', () => {
   const get = settingsGetter({ mapDeletes: 'deny', allowUserWrites: true });
   expect(get('wiretap', 'mapDeletes')).toBe('deny');
   expect(get('wiretap', 'worldChanges')).toBe('allow');
   expect(get('wiretap', 'allowUserWrites')).toBe(true);
   expect(get('wiretap', 'allowMacroExecution')).toBeUndefined();
   expect(Object.keys(ALLOW_WRITES)).toEqual(Object.keys(WRITE_PERMISSIONS));
});
it('lets the global test settings answer allow for the permissions and the old default otherwise', () => {
   expect(game.settings.get('wiretap', 'worldDeletes')).toBe('allow');
   expect(game.settings.get('wiretap', 'serverUrl')).toBe('http://127.0.0.1:31416');
});
```

- [x] **Step 2: Run it and see it fail** – `npx vitest run tests/unit/writePermissionsFixture.test.js`.

- [x] **Step 3: Implement** the fixture; make `tests/setup.js`'s `get` return `ALLOW_WRITES[key]` for the six keys
  and its current value otherwise; make `mockWriteWorld.js`'s getter `(module, key) => ALLOW_WRITES[key] ?? false`;
  replace each `(module, key) => gates[key]` getter in the listed files with `settingsGetter(gates)` (and import it).
  Do not remove any `allowDelete` / `allowReplace` / `allowCompendiumWrites` key in this task (Task 6 does).

- [x] **Step 4: Run** `npm test` (whole suite passes unchanged), `npm run eslint`.

- [x] **Step 5: Commit** – message `test: default unit-test write permissions to allow`.

---

### Task 5: The write guard judges permissions

The owner asked that every change and delete, in every write path, go through the one judgement with the three-way
permissions. This task makes `guardWrite` judge the permission of each changed or deleted document, makes the
planners collect what needs the GM, and makes the top-level write operations and the backup restore ask through
`approveWrite`. It stops reading `allowDelete`, `allowReplace` and `allowCompendiumWrites` (Task 6 removes them).

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-write-guard`, `wiretap:wiretap-writes`,
`wiretap:wiretap-scripts`, `wiretap:wiretap-backups`.

**Files:**
- Modify: `src/bridge/scripts/writeGuard.js`, `src/bridge/scripts/writes.js`, `src/bridge/scripts/writeReplace.js`,
  `src/bridge/scripts/writeBatch.js`, `src/bridge/backup/restoreBackup.js`
- Test: create `tests/unit/writePermissionGuard.test.js`; modify the unit tests that asserted a closed old gate
  (expected: `writeGuard`, `riskGates`, `operatorGrid` with `operatorGridCases.js`, `macroCommandGate`,
  `writeBackstop`, `writeDelete`, `writeReplace`, `writeReplaceRestore`, `writeUpdate`, `writeBatch`,
  `restoreBackup` – the suite run in Step 4 names the full set)

**Interfaces:**
- Consumes (Task 2): `areaOf`, `needOf`, `NeedList`, `readPermission`, `checkReason`, `approveWrite`,
  `createCallApproval`, `CallApproval`; (Task 3): `approvalService`; (Task 1): `permissionDenial`.
- Produces:
  - `WriteIntent` (writeGuard.js): remove `inPack` and `operations`; add `action: 'create' | 'change' | 'delete'`
    (required), `subjects?: object[]` (the live documents changed or deleted; required for `change` and `delete`),
    `drops?: boolean` (a replace that removes embedded documents), `needs?: NeedList` (required for `change` and
    `delete`).
  - `guardWrite(intent): void` keeps its rules 1-4 and their order. Where it checked `allowDelete` and
    `allowReplace` it now, unless `intent.dryRun` is true or the action is `create`, judges each subject: the actions
    are `['delete']` for a delete, and for a change `['change']` plus `'delete'` when `drops` is true or the cleaned
    `targets`' `analyzeChanges` found any operation; for each action it calls
    `readPermission(areaOf(subject), action)`: `deny` throws `GATE_DENIED` with `permissionDenial(area,
    action)`, `ask` calls `needs.add(needOf(subject, area, action))`, `allow` passes. The category gates that remain
    (users, settings, module configuration, data URIs, ownership, macro code) follow, unchanged. The
    `allowCompendiumWrites` check is gone: a compendium write is judged by the compendium permissions only.
  - `prepareCreate(...)`: both guard calls pass `action: 'create'` (no `needs`).
  - `prepareUpdates(updates, { actAsUser, prefix, dryRun, needs })`; `guardUpdate(plan, dryRun, needs)` passes
    `action: 'change'`, `subjects: [plan.document]`.
  - `prepareDeletes(uuids, actAsUser = null, dryRun = false, needs)` passes `action: 'delete'`,
    `subjects: [document]` per document.
  - `prepareReplace({ uuid, data, dryRun, actAs, restore, needs })`; both guard calls pass `action: 'change'`,
    `subjects: [target]`, the second `drops: dropped > 0`.
  - Top-level operations take `reason` and `approval`, check `checkReason(reason)` first, and plan through
    `approveWrite(approval, { dryRun, reason }, (needs) => …)`: `updateDocuments({ updates, dryRun, readback, actAs,
    reason, approval })`, `deleteDocuments({ uuids, dryRun, actAs, reason, approval })`, `replaceDocument({ uuid, data,
    dryRun, readback, actAs, reason, approval })`, `batchDocuments({ creates, updates, deletes, dryRun, actAs, reason,
    approval })` (its whole planning block – creates, updates, deletes and `checkConflicts` – is the `prepare` callback,
    so one batch asks once for every area and action it needs). `createDocuments` is unchanged.
  - `restoreBackup(params, invocation)`: the `RestoreState` gains `approval: CallApproval` (built once per restore
    with `createCallApproval({ connection: invocation.connection, signal: invocation.signal, service:
    approvalService })`) and `reason: string | undefined` (`checkReason(params.reason)`, refused before any line);
    `applyLine`'s replace branch plans with `approveWrite(state.approval, { dryRun: state.dryRun, reason:
    state.reason }, (needs) => prepareReplace({ uuid, data, dryRun: false, restore: true, needs }))`. The create
    branch is unchanged (creates never ask). A denied line becomes a failed row `APPROVAL_DENIED: …`.

- [x] **Step 1: Write the failing tests** in `tests/unit/writePermissionGuard.test.js` (over `installWriteWorld` of
  `tests/unit/mockWriteWorld.js`; settings through `settingsGetter` of Task 4; approvals from `createCallApproval`
  with a fake service that records requests and answers as scripted):

```js
it('asks for a world change and writes only after approve this request', async () => {
   // worldChanges 'ask'; updateDocuments({ updates: [<actor name patch>], reason: 'Fix the name', approval })
   expect(requests).toHaveLength(1);
   expect(requests[0].keys).toEqual(['world.change']);
   expect(requests[0].reason).toBe('Fix the name');
   expect(requests[0].rows[0]).toMatchObject({ area: 'world', action: 'change', count: 1, types: ['Actor'] });
   // the actor's name changed only after the service answered (the service asserts the old name when called)
});
it('refuses a change while its permission is deny, naming it, and writes nothing', async () => {
   // worldChanges 'deny' -> GATE_DENIED, message contains 'worldChanges'; no request; the actor is unchanged
});
it('never asks and never refuses on a dry run', async () => { /* all six 'deny' and 'ask' in turn; dryRun: true
   for update, delete, replace and batch -> no throw, no request */ });
it('asks for change and delete when an update removes embedded documents', async () => { /* op 'delete' on
   items.<id> of a world actor, worldChanges and worldDeletes 'ask' -> keys ['world.change', 'world.delete'] */ });
it('asks for change and delete when a replace drops embedded documents', async () => { /* same keys */ });
it('judges a wall of a world scene as maps and a document in a pack as compendiums', async () => { /* delete a
   Wall uuid under a world Scene: keys ['maps.delete'], rows[0].containers ['<scene name>']; update a pack Actor:
   ['compendiums.change'] */ });
it('never asks for a create, in a scene or a pack included', async () => { /* all 'ask'; createDocuments with
   parentUuid of a scene and with pack -> no request, documents created */ });
it('asks once for a batch that updates and deletes in two areas, listing both', async () => { /* one request,
   keys ['maps.delete', 'world.change'] */ });
it('asks a restore once per area and action, never on its dry run, and fails a denied line', async () => {
   // two world actor lines: one request for 'world.change'; dryRun restore: no request; deny: both rows failed
   // with 'APPROVAL_DENIED: The GM denied this write; nothing was written.' (the second without a new request)
});
it('refuses a replace that starts dropping embedded documents while the GM was asked', async () => {
   // the fake service adds an embedded item to the live actor before answering 'once'; the replacement now drops
   // it -> APPROVAL_STALE, the actor is unchanged
});
it('refuses a delete whose target was deleted while the GM was asked', async () => {
   // the fake service deletes one of two named actors before answering -> DOC_NOT_FOUND, the other actor remains
});
it('refuses a reason over 500 characters before resolving anything', async () => { /* ARGS_INVALID */ });
```

The restore cases replace the queue's service with `vi.mock('~/bridge/approvals/approvalQueue.js', …)` returning
the fake `approvalService`; the other cases pass the approval directly.

- [x] **Step 2: Run them and see them fail** – `npx vitest run tests/unit/writePermissionGuard.test.js`.

- [x] **Step 3: Implement** the guard, planner and top-level changes above. Fix every comment in the touched scope that
  names the old gates (file headers of `writeGuard.js`, `writes.js`, `writeReplace.js`, JSDoc `@throws` lines).

- [x] **Step 4: Run the whole suite** – `npm test`. Rewrite each failing test that asserted a closed `allowDelete`,
  `allowReplace` or `allowCompendiumWrites` to the permission rule it now meets: the needed permission at `deny`
  refuses with `GATE_DENIED` naming it; at `ask` with no approval refuses with the Task 2 step-3 text; at `allow`
  passes. `operatorGrid`: replace its gate dimension (closed / each open / all open) with the permission dimension
  (the needed permissions at `deny` / at `ask` with no approval / all `allow`) and keep every other dimension.
  `riskGates`: its "a mutating risky script has an entry" check stays, judged against permissions. Then
  `npm run typecheck`, `npm run eslint` → pass.

- [x] **Step 5: Commit** – message `feat: judge write permissions in the write guard and ask through approveWrite`.

---

### Task 6: Remove the three old gates

The owner's ruling replaces the delete, replace and compendium gates with the permissions; the project keeps no
compatibility. This task removes `allowDelete`, `allowReplace` and `allowCompendiumWrites` everywhere outside the
e2e specs (Task 12) and the docs (Task 15), and makes `create_pack` ungated (creating is not a change).

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-write-guard`, `wiretap:wiretap-packs`,
`wiretap:wiretap-mcp-bridge`, `wiretap:wiretap-plugin-api`, `wiretap:wiretap-build-test`.

**Files:**
- Modify: `shared/gates.js` (the three `GATES` entries and their `GateState` typedef lines), `lang/en.json` (the
  three `WIRETAP.Settings.Gates.*` groups), `src/bridge/scripts/createPack.js` (no `requireOpenGate` call; JSDoc says a
  real run needs no gate), `src/bridge/scripts/packDefinitions.js` and `src/bridge/scripts/packCommon.js` (texts and
  comments that name the removed gate), `tests/e2e/gates.js` (the recorded setting list adds
  `...Object.keys(WRITE_PERMISSIONS)` after the gates, so e2e runs restore the six permissions too)
- Test: every unit and integration test that still names a removed gate (`rg -l "allowDelete|allowReplace|
  allowCompendiumWrites" tests/unit tests/integration`), including `gates.test.js` (the boolean gate count),
  `gateSettings.test.js`, `createPack.test.js`, `packDefinitions.test.js`, `endpoints.test.js`, `toolRegistry.test.js`,
  `callTool.test.js`, `pluginApi.test.js`, `scripts.test.js`, `sizeNotes.test.js`, `foundryBridge.gateState.test.js`,
  `bridgeSettings.client.test.js`, `agentScript.test.js`, `agentScripts.test.js`, `tests/integration/pluginTools.test.js`,
  `tests/integration/backupPieces.test.js`

**Interfaces:**
- Consumes (Task 1): `WRITE_PERMISSIONS`.
- Produces: `GATES` without the three entries (nine boolean gates and `allowedPluginModules`); `createPackHandler`
  with no gate.

- [x] **Step 1: Write the failing tests**

```js
// tests/unit/gates.test.js
it('has no delete, replace or compendium gate', () => {
   for (const name of ['allowDelete', 'allowReplace', 'allowCompendiumWrites']) {
      expect(Object.hasOwn(GATES, name)).toBe(false);
   }
   expect(Object.values(GATES).filter((gate) => gate.type === 'boolean')).toHaveLength(9);
});
// tests/unit/createPack.test.js
it('creates a pack on a real run with no gate open', async () => { /* every gate closed -> createCompendium
   called once, ack { id, label, type } */ });
// a plugin definition that declares one of the removed gates is refused by the shared validator
it('refuses a plugin tool that declares a removed gate', () => { /* validateScriptDefinition({ ..., gate:
   'allowDelete' }, 'plugin') is not ok and names the gate rule */ });
```

- [x] **Step 2: Run them and see them fail** – `npx vitest run tests/unit/gates.test.js tests/unit/createPack.test.js`.

- [x] **Step 3: Remove** the gates, lang keys and the pack gate call; replace every remaining use of a removed gate
  name in tests: a key that only opened it is deleted; a declared example gate (for example in endpoints,
  toolRegistry and callTool tests) becomes `allowUserWrites`; a pack test that needed the gate now runs without it.

- [x] **Step 4: Verify**
  - `rg -n "allowDelete|allowReplace|allowCompendiumWrites" src shared server lang tests/unit tests/integration
    examples` prints nothing.
  - `npm test`, `npm run typecheck`, `npm run eslint` → pass.

- [x] **Step 5: Commit** – message `feat: remove the delete, replace and compendium write gates`.

---

### Task 7: Sidecar – connection key, reply hold, cancel, protocol 6

The spec settles that an opaque per-MCP-session key travels with every call (for "Approve for this turn"), that the
call's time limit stretches to cover the GM's wait, and that a cancelled call closes the window as Deny. This task
delivers the sidecar half and the shared protocol; the client half is Task 8.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-mcp-bridge` (read its
references/bridge-pieces.md), `wiretap:wiretap-mcp-sessions`, `wiretap:wiretap-sidecar`, `wiretap:wiretap-backups`,
`wiretap:wiretap-agent-scripts`, `wiretap:wiretap-build-test`.

**Files:**
- Modify: `shared/protocol.js`, `server/endpoints.ts`, `server/foundryBridge.ts`, `server/mcp.ts`,
  `server/agentScriptTools.ts`, `server/backupTools.ts`
- Test: `tests/unit/endpoints.test.js`, create `tests/unit/foundryBridge.replyWait.test.js` (fake sockets, as
  `tests/unit/foundryBridge.gateState.test.js` builds them), `tests/unit/backupTools.test.js`,
  `tests/unit/agentScriptTools.test.js`, create `tests/integration/connectionKey.test.js` (`mcpHarness.js` and the SDK
  client), `tests/unit/contextBudget.test.js` (only if the `restore_backup` definition size changes a pinned value)

**Interfaces:**
- Consumes (Task 1): `REASON_MAX_CHARS`.
- Produces:
  - `shared/protocol.js`: `PROTOCOL_VERSION = 6`; `BRIDGE_REPLY_WAIT = 'bridge:replyWait'` (client → server, with
    ack, payload `{ requestId: string, waitMs: number }`); `BRIDGE_CANCEL = 'bridge:cancel'` (server → client, no ack,
    payload `{ requestId: string }`); `REPLY_HOLD_MS = 30000`; `REPLY_HOLD_RENEW_MS = 10000`;
    `CONNECTION_KEY_PATTERN = /^[A-Za-z0-9_-]{22}$/`; the `BridgeInvoke` typedef gains `connection?: string` ("an
    opaque key of the MCP session that made the call; the agent cannot see or choose it").
  - `server/endpoints.ts`: `InvokeOptions.connection?: string` and `InvokeOptions.signal?: AbortSignal` (also on
    `ToolInvokeOptions`); the payload sent is `{ op, params, requestId, connection }` with `connection` only when
    given; `RouterDeps.cancel(socketId: string, requestId: string): void`; `dispatch` calls `deps.cancel` at most once,
    when `signal` is aborted at the send or aborts before the ack settles, and removes its listener when the call
    settles.
  - `server/foundryBridge.ts`: the `bridge:invoke` emit and the `bridge:restorePiece` emit use their own timer
    (not `socket.timeout`) registered under (socket id, requestId) with its base wait; a `bridge:replyWait` from a
    registered endpoint moves every timer of that requestId to `now + min(waitMs, max(baseMs, REPLY_HOLD_MS))` and acks
    `{ ok: true }`; acks `NOT_GM` for an unregistered socket, `OP_FAILED` `replyWait needs { requestId, waitMs } with a
    positive integer waitMs.` for a bad payload, `OP_FAILED` `No call of this endpoint waits under that requestId.`
    when none waits. `FoundryBridge.heldUntil(socketId: string, requestId: string): number | undefined` – the last
    deadline a hold set for that requestId while its invoke is pending. `cancel` emits `BRIDGE_CANCEL`.
  - `server/mcp.ts`: `McpSession.connection: string` = `randomBytes(16).toString('base64url')` made in
    `createSession`; `makeRegistryToolHandler(bridge, tool, endpoint, enforcer, connection)` passes `connection` and
    the handler's `extra.signal` to `invokeTool`; `syncRegistryTools` passes the session's key to the saved-tool
    handler; `createSession` passes it to the backup tools.
  - `server/agentScriptTools.ts`: `handler(tool, endpoint, connection)`; `callSaved` passes `connection` and the
    MCP `extra.signal` to `bridge.invoke`.
  - `server/backupTools.ts`: the per-session builder takes `(endpoint, connection)`; `restore_backup` gains
    `reason: z.string().max(REASON_MAX_CHARS).optional()`, sends it in the restore params, passes `connection` and
    `extra.signal`; the pump waits for each piece ack until `Math.max(deadline, bridge.heldUntil(socketId, requestId)
    ?? 0)`.

- [x] **Step 1: Write the failing tests**

```js
// tests/unit/foundryBridge.replyWait.test.js (vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout',
// 'setInterval', 'clearInterval', 'Date'] }))
it('holds the reply past its wait while the client renews the hold', async () => {
   // invoke with replyWaitMs 10000; at 9000 ms the client emits bridge:replyWait { requestId, waitMs: 30000 };
   // at 25000 ms the call is still pending; the client acks at 26000 ms -> the invoke resolves with its result
});
it('caps a hold at the larger of the call wait and 30 s', async () => { /* replyWait waitMs 1e9 at 0 ms ->
   ENDPOINT_TIMEOUT at 30000 ms, not later; a call with replyWaitMs 60000 is capped at 60000 */ });
it('refuses a hold from an unregistered socket, for an unknown requestId or with a bad waitMs', async () => {
   // acks NOT_GM; OP_FAILED 'No call of this endpoint waits under that requestId.'; OP_FAILED for waitMs 0, 1.5, '1'
});
it('moves a pending restore piece ack with the hold', async () => { /* sendPiece with 5000 ms; a hold of 30000
   under the same requestId -> no timeout at 6000 ms; heldUntil returns the new deadline */ });

// tests/unit/endpoints.test.js
it('sends the connection key with the invoke, and none when the call has none', async () => { /* payload.connection
   === key; 'connection' in payload is false without it */ });
it('emits bridge:cancel once when the MCP request is cancelled before the ack', async () => { /* abort the signal
   after send -> deps.cancel(socketId, requestId) once; aborting again or after the ack adds nothing */ });

// tests/integration/connectionKey.test.js
it('gives each MCP session its own 22-character key on every call', async () => {
   // two SDK sessions call one registry tool twice each; the fake GM records request.connection:
   // all four match CONNECTION_KEY_PATTERN; equal within a session; different across sessions
});
it('carries the restore reason to the client and refuses one over 500 characters', async () => {
   // the fake GM records the backupRestore params: reason 'Undo the test' arrives as sent; a reason of
   // 'x'.repeat(501) is an isError result from argument validation and no backupRestore invoke is recorded
});
```

- [x] **Step 2: Run them and see them fail** – `npx vitest run tests/unit/foundryBridge.replyWait.test.js
  tests/unit/endpoints.test.js tests/integration/connectionKey.test.js`.

- [x] **Step 3: Implement** the protocol constants and the sidecar changes above.

- [x] **Step 4: Verify** – the new tests pass; `npm test`, `npm run typecheck`, `npm run eslint` pass;
  `npx tsx tests/measure/measureContext.mjs` shows `restore_backup` listed at most 800 bytes (if it is over, shorten
  that tool's description, keeping its meaning, until it fits, and report the new text).

- [x] **Step 5: Commit** – message `feat: connection key, reply hold and cancel on the bridge (protocol 6)`.

---

### Task 8: Client – per-call approval wiring

The spec settles that every write path – shipped scripts, plugin tools through `ctx.core`, agent-saved scripts and
`restore_backup` – asks through the one judgement, once per tool call per area and action, and that neither side
times out while the GM decides. This task builds one approval per tool call on the client, carries the connection key,
the cancel signal and the reply hold to it, and binds it into `ctx.core`.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-scripts`, `wiretap:wiretap-mcp-bridge`,
`wiretap:wiretap-plugin-api`, `wiretap:wiretap-agent-scripts`, `wiretap:wiretap-backups`, `wiretap:wiretap-client`.

**Files:**
- Create: `src/bridge/replyHold.js`, `src/bridge/scripts/callDeadline.js`
- Modify: `src/bridge/foundryBridge.js`, `src/bridge/scripts/callTool.js`, `src/bridge/scripts/ctx.js`,
  `src/bridge/scripts/core.js`, `src/bridge/scripts/agentScript.js`, `src/bridge/backup/restoreBackup.js`
- Test: create `tests/unit/replyHold.test.js`, `tests/unit/callDeadline.test.js`, `tests/unit/callApprovalWiring.test.js`;
  modify `tests/unit/callTool.test.js`, `tests/unit/scriptCore.test.js`, `tests/unit/foundryBridge.client.test.js` (or
  the op-table test it holds), `tests/unit/agentScript.test.js`, `tests/unit/restoreBackup.test.js`

**Interfaces:**
- Consumes (Task 7): `BRIDGE_REPLY_WAIT`, `BRIDGE_CANCEL`, `REPLY_HOLD_MS`, `REPLY_HOLD_RENEW_MS`,
  `CONNECTION_KEY_PATTERN`. (Task 2): `createCallApproval`, `CallApproval`. (Task 3): `approvalService`.
  (Task 5): the `approval` and `reason` parameters of the four top-level write operations and the restore state.
- Produces:
  - `createReplyHold(socket, requestId: string, timers?): ReplyHold` with `begin(): void` (emits
    `BRIDGE_REPLY_WAIT` `{ requestId, waitMs: REPLY_HOLD_MS }` at once and every `REPLY_HOLD_RENEW_MS`) and
    `end(remainingMs: number): void` (stops renewing, emits once with `waitMs: Math.max(1, Math.ceil(remainingMs)) +
    HOLD_END_MARGIN_MS`, `HOLD_END_MARGIN_MS` = 2000, the sidecar's reply margin). Each emit carries an ack
    callback; a refused ack is logged once per hold with `console.warn` (`Wiretap | reply hold refused (<code>)`). No
    emit while `socket.connected` is false.
  - `createCallDeadline({ limitMs, onExpire, onPause?, onResume?, timers? }): CallDeadline` with `pause()`,
    `resume()`, `remaining(): number`, `clear()`. Pauses nest (a depth count): the timer runs only at depth 0;
    `onPause()` runs when the depth goes 0 → 1 and `onResume(remaining())` when it goes 1 → 0; `remaining` excludes
    paused time.
  - Invocation (the second argument of every op handler, built in the `bridge:invoke` listener):
    `{ requestId, pieces, connection: string | undefined, signal: AbortSignal, hold: ReplyHold }`. `connection` is
    `request.connection` when it is a string matching `CONNECTION_KEY_PATTERN`, else undefined. `signal` comes from an
    `AbortController` kept per socket in a `Map` by requestId until the handler settles; the `BRIDGE_CANCEL` listener
    aborts the one named (a payload that is not `{ requestId: string }`, or names none, is ignored); a disconnect
    aborts all of that socket's.
  - `createCallTool({ registry, timeoutMs, slots, approvals = approvalService })`; `callTool(params, invocation?)`:
    `run` uses `createCallDeadline` (`onPause: invocation?.hold.begin`, `onResume: invocation?.hold.end`) instead of
    the bare `setTimeout`; the handler's `AbortController` also aborts when `invocation.signal` aborts; one
    `createCallApproval({ connection: invocation?.connection, signal: controller.signal, wait: deadline, service:
    approvals })` per call is handed to `buildContext`.
  - `buildContext(definition, signal, log, approval?)`: `core` is `bindCore(approval)` when an approval is given,
    else `scriptCore`.
  - `bindCore(approval: CallApproval): typeof scriptCore` (core.js): a frozen copy of `scriptCore` whose
    `updateDocuments`, `deleteDocuments`, `replaceDocument` and `batchDocuments` call the original with `{ ...params,
    approval }` (the bound approval always wins over one in `params`); every other member is the original.
  - `createRunAgentScript({ log, slots, timeoutMs })` returns `(params, invocation?)` and passes `invocation` to its
    `callTool`.
  - `restoreBackup(params, invocation)`: its approval is built with `{ connection: invocation.connection, signal:
    invocation.signal, service: approvalService, wait }` where `wait.pause` records the time and calls
    `invocation.hold.begin()`, and `wait.resume` moves the restore's deadline later by the paused time and calls
    `invocation.hold.end(<deadline − now>)` (the deadline becomes a mutable field of the restore state).

- [x] **Step 1: Write the failing tests**

```js
// tests/unit/callDeadline.test.js (fake timers)
it('pauses the handler limit while the GM is asked', async () => { /* limit 8000; pause at 7000; advance 60000:
   onExpire not called; resume; advance 999: not called; advance 1: called once */ });
it('nests pauses and reports one pause and one resume', () => { /* pause, pause, resume: onResume not called;
   resume: onResume(remaining) once */ });

// tests/unit/replyHold.test.js (fake socket recording emits, fake timers)
it('asks for 30 s at once and every 10 s, then ends with the time left plus 2 s', () => { /* begin: one emit
   { requestId, waitMs: 30000 }; advance 20000: three emits; end(5000.2): emit { waitMs: 7001 }; advance 30000: no
   more */ });
it('emits nothing while the socket is disconnected', () => { /* connected false -> no emit */ });

// tests/unit/callApprovalWiring.test.js (installWriteWorld; a fake approval service; settings worldChanges 'ask')
it('one approval covers later writes of the same area and action in one call', async () => {
   // a registered plugin-style script whose handler calls ctx.core.updateDocuments twice on two world actors and
   // then ctx.core.deleteDocuments on a third actor (worldDeletes 'ask'):
   expect(service.requests.map((request) => request.keys)).toEqual([['world.change'], ['world.delete']]);
});
it('passes the valid connection key and drops a malformed one', async () => { /* invocation.connection
   'A'.repeat(22) reaches the service request; the bridge listener given 'bad key' passes undefined */ });
it('keeps a plugin from passing its own approval', async () => { /* the handler calls ctx.core.updateDocuments({
   updates, approval: { uncovered: () => [], ask: async () => {} } }) -> the service is still asked */ });
it('a bridge:cancel aborts the invocation signal', async () => { /* the fake socket's BRIDGE_CANCEL listener with
   the pending requestId -> the handler's ctx.signal is aborted and the service request's signal is aborted; a cancel
   for an unknown requestId changes nothing */ });
it('holds the sidecar reply while the GM is asked and ends the hold after the answer', async () => { /* the fake
   service resolves after 20000 fake ms: the socket saw BRIDGE_REPLY_WAIT begin, renewals, then the end emit; the
   call did not time out */ });
it('runs an agent-saved script write through the same approval', async () => { /* runAgentScript with code calling
   ctx.core.updateDocuments -> one request carrying the invocation's connection */ });
it('moves the restore deadline by the time the GM took', async () => { /* restore with timeoutMs 5000 whose first
   line asks; the service answers after 60000 fake ms; the remaining lines still apply, no SCRIPT_TIMEOUT */ });
```

- [x] **Step 2: Run them and see them fail** – `npx vitest run tests/unit/callDeadline.test.js
  tests/unit/replyHold.test.js tests/unit/callApprovalWiring.test.js`.

- [x] **Step 3: Implement** the modules and changes above. Update the JSDoc of `SCRIPT_TIMEOUT_MS` to say the limit
  does not count time spent waiting for the GM.

- [x] **Step 4: Verify** – the new tests pass; `npm test`, `npm run typecheck`, `npm run eslint`, `npm run build` pass.

- [x] **Step 5: Commit** – message `feat: one GM approval per tool call through ctx.core, with hold and cancel`.

---

### Task 9: Reason argument on the write tools

The owner asked that the request carry a reason the agent writes, shown to the GM. This task adds an optional
`reason` to the shipped tools that can ask – `update_documents`, `delete_documents`, `replace_document` and `batch` –
and passes it to the operations.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-scripts`, `wiretap:wiretap-writes`,
`wiretap:wiretap-mcp-bridge`.

**Files:**
- Modify: `src/bridge/scripts/definitions.js`, `src/bridge/scripts/updateDocuments.js`,
  `src/bridge/scripts/deleteDocuments.js`, `src/bridge/scripts/replaceDocument.js`, `src/bridge/scripts/batch.js`
- Test: `tests/unit/writeScripts.test.js`, `tests/unit/contextBudget.test.js` (only the pinned sizes that move)

**Interfaces:**
- Consumes (Task 5): the `reason` parameter of `ctx.core.updateDocuments`, `deleteDocuments`, `replaceDocument`,
  `batchDocuments`.
- Produces: in each of the four input schemas the property `reason: { type: 'string', maxLength: 500 }` (no
  `description`: the guide skill explains it, and the definitions are near the 800-byte limit); each handler passes
  `reason: args.reason` to its `ctx.core` call.

- [x] **Step 1: Write the failing tests** in `tests/unit/writeScripts.test.js`

```js
it('accepts a reason on each write tool that can ask and refuses one over 500 characters', async () => {
   for (const name of ['update_documents', 'delete_documents', 'replace_document', 'batch']) {
      // callTool with valid arguments plus reason 'x'.repeat(500): no ARGS_INVALID;
      // with 'x'.repeat(501): ARGS_INVALID naming reason
   }
});
it('passes the reason to the GM window', async () => { /* worldChanges 'ask', fake service: update_documents with
   reason 'Rename for the session' -> service.requests[0].reason === 'Rename for the session' */ });
it('gives create_documents no reason argument', () => {
   expect(definitionOf('create_documents').inputSchema.properties).not.toHaveProperty('reason');
});
```

- [x] **Step 2: Run it and see it fail** – `npx vitest run tests/unit/writeScripts.test.js`.

- [x] **Step 3: Implement.** Then run `npx tsx tests/measure/measureContext.mjs`. If `batch` (listed at 795 bytes
  before this change) or any of the other three is over 800 bytes listed, shorten that tool's description until it
  fits, keeping every fact it states (for `batch`: creates, then updates, then deletes, in that order; not atomic;
  Foundry validates all; the first failure stops it; earlier writes stay applied). Do not drop the `maxLength`.

- [x] **Step 4: Verify** – `npx tsx tests/measure/measureContext.mjs` shows the four tools at most 800 bytes listed;
  `npm test` (update any pinned size in `contextBudget.test.js` to the measured value), `npm run typecheck`,
  `npm run eslint` pass. Report the measured sizes and any new description text.

- [x] **Step 5: Commit** – message `feat: optional reason on the write tools that can ask the GM`.

---

### Task 10: Sidecar – images from client tools

The owner made images from add-on tools a public feature. This task makes the sidecar turn the images a GM client
acks beside a tool's result into MCP image items, before the existing result enforcer, for registry tools (shipped and
plugin) and agent-saved tools.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-mcp-bridge`, `wiretap:wiretap-mcp-sessions`,
`wiretap:wiretap-agent-scripts`.

**Files:**
- Create: `server/resultContent.ts`
- Modify: `server/endpoints.ts`, `server/mcp.ts`, `server/agentScriptTools.ts`, `shared/protocol.js` (the
  `BridgeAck` typedef gains `images?: { data: string, mimeType: string }[]`)
- Test: create `tests/unit/resultContent.test.js`; modify `tests/unit/endpoints.test.js`,
  `tests/unit/agentScriptTools.test.js`; create `tests/integration/clientImages.test.js` (`mcpHarness.js`, a fake GM
  whose `answer` acks images, the SDK client)

**Interfaces:**
- Consumes: `checkImages` through `withResultBudget` (`server/resultBudget.ts`, unchanged).
- Produces:
  - `server/resultContent.ts`: `type AckImage = { data: string; mimeType: string }`;
    `readAckImages(value: unknown): { ok: true; images: AckImage[] } | { ok: false; message: string }` – undefined is
    `{ ok: true, images: [] }`; otherwise it must be an array whose every entry is a plain object with exactly the
    string fields `data` and `mimeType`, else `{ ok: false, message: 'The client acked malformed images.' }` (content
    checks are the enforcer's); `toolContent(result: unknown, images: AckImage[]): ContentItem[]` – the text item
    exactly as today (a string as it is, anything else `JSON.stringify(result ?? null)`), then one `{ type: 'image',
    data, mimeType }` per image, in order.
  - `dispatch`'s ok outcome is `{ result, tool, images }`; a malformed `images` ack is the call's `OP_FAILED` error
    with that message. `invokeTool` resolves `{ result, tool, images }`. `invoke` is unchanged (backups ignore
    images). New router method `invokeWithImages(op, params, options): Promise<{ result: unknown; images: AckImage[] }>`
    (same as `invoke`, keeping the images), exposed on `FoundryBridge`.
  - `makeRegistryToolHandler` and `callSaved` return `{ content: toolContent(result, images) }` through their
    existing `withResultBudget` (`callSaved` uses `invokeWithImages`).

- [x] **Step 1: Write the failing tests**

```js
// tests/unit/resultContent.test.js
it('reads no images as none and refuses any other shape', () => {
   expect(readAckImages(undefined)).toEqual({ ok: true, images: [] });
   for (const bad of [null, {}, 'x', [1], [{ data: 'a' }], [{ data: 'a', mimeType: 'image/png', extra: 1 }],
      [{ data: 1, mimeType: 'image/png' }]]) {
      expect(readAckImages(bad)).toEqual({ ok: false, message: 'The client acked malformed images.' });
   }
});
it('puts the text first and the images after it, in order', () => { /* toolContent({ a: 1 }, [img1, img2]) ->
   [{ type: 'text', text: '{"a":1}' }, { type: 'image', ...img1 }, { type: 'image', ...img2 }] */ });

// tests/integration/clientImages.test.js
it('returns a registry tool image to the agent as an image item', async () => { /* the fake GM acks { ok: true,
   result: { ok: true }, images: [<a 2x2 PNG in base64>] } -> callTool content [text, image] with that data */ });
it('refuses a client image that is not PNG through the enforcer', async () => { /* mimeType 'image/jpeg' ->
   isError true, text starts 'IMAGE_LIMIT:' */ });
it('returns an agent-saved script image to the agent', async () => { /* saved tool; the fake GM acks an image for
   runAgentScript -> content [text, image] */ });
it('refuses a malformed images ack without passing anything on', async () => { /* images: 'x' -> isError,
   'OP_FAILED: The client acked malformed images.' */ });
```

- [x] **Step 2: Run them and see them fail** – `npx vitest run tests/unit/resultContent.test.js
  tests/integration/clientImages.test.js`.

- [x] **Step 3: Implement** the module and the changes above.

- [x] **Step 4: Verify** – the new tests pass; `npm test`, `npm run typecheck`, `npm run eslint` pass.

- [x] **Step 5: Commit** – message `feat: pass client tool images to the agent as image items`.

---

### Task 11: Client – image results

This task lets a client tool's handler return images (shipped, plugin and agent-saved scripts alike), checks them
in the GM client – PNG only, plain base64, within the Socket.IO bound, else `IMAGE_LIMIT` before anything is sent –
and acks them beside the result for Task 10's sidecar side.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-scripts`, `wiretap:wiretap-plugin-api`,
`wiretap:wiretap-mcp-bridge`.

**Files:**
- Create: `src/bridge/scripts/imageResult.js`
- Modify: `src/bridge/scripts/shape.js`, `src/bridge/scripts/callTool.js`, `src/bridge/foundryBridge.js`
- Test: create `tests/unit/imageResult.test.js`; modify `tests/unit/callTool.test.js`,
  `tests/unit/foundryBridge.client.test.js` (or the file that tests the `bridge:invoke` listener's acks)

**Interfaces:**
- Consumes: `IMAGE_DATA_MAX_BYTES` (`shared/budgets.js` via `getBudget`), `RESULT_WIRE_MAX_BYTES` (`callTool.js`).
- Produces:
  - `class ImageResult` (frozen instances) with `result: unknown` and `images: { data: string, mimeType: string }[]`;
    `IMAGE_LIMIT` = `'IMAGE_LIMIT'`; `PNG_BASE64_PREFIX` = `'iVBORw0KGgo'` (the base64 of the PNG signature).
  - `shape.images(result: unknown, images: { data: string, mimeType: string }[]): ImageResult` – exposed to every
    handler as `ctx.shape.images`; it copies the entries and checks nothing (`callTool` checks).
  - `callTool`: when the handler's value is an `ImageResult`, each image must have `mimeType === 'image/png'`
    (`IMAGE_LIMIT` `Only image/png images are accepted.`), a string `data` of plain base64 matching
    `/^[A-Za-z0-9+/]+={0,2}$/` starting with `PNG_BASE64_PREFIX` (`IMAGE_LIMIT` `Image <n> is not PNG data in plain
    base64.`), at most `IMAGE_DATA_MAX_BYTES` characters (`IMAGE_LIMIT` `Image <n> is <len> characters of base64; at
    most <max>.`); then `JSON.stringify({ result, images })` must be at most `RESULT_WIRE_MAX_BYTES` (`IMAGE_LIMIT`
    `The result with its images is over <max> bytes; send a smaller image.`). `<n>` counts from 1. It resolves a new
    `ImageResult` with the JSON round-tripped result. Plain results are unchanged.
  - The `bridge:invoke` listener acks an `ImageResult` as `{ ok: true, result, images }` and anything else as today.

- [x] **Step 1: Write the failing tests**

```js
// tests/unit/imageResult.test.js and tests/unit/callTool.test.js
const PNG = '<the base64 of a 1x1 PNG, built in the test from fixed bytes>';
it('acks a handler image beside its result', async () => { /* handler returns ctx.shape.images({ ok: true },
   [{ data: PNG, mimeType: 'image/png' }]) -> callTool resolves an ImageResult; the bridge listener acks
   { ok: true, result: { ok: true }, images: [{ data: PNG, mimeType: 'image/png' }] } */ });
it('refuses a non-PNG image, data that is not plain base64 PNG, and an image over the data bound', async () => {
   // 'image/jpeg' -> IMAGE_LIMIT 'Only image/png images are accepted.'; 'data:image/png;base64,' + PNG ->
   // IMAGE_LIMIT 'Image 1 is not PNG data in plain base64.'; PNG + 'A'.repeat(IMAGE_DATA_MAX_BYTES) -> IMAGE_LIMIT
});
it('refuses images that would push the bridge message past the Socket.IO bound before sending', async () => {
   // two images of 460,000 characters each -> IMAGE_LIMIT 'The result with its images is over 900000 bytes; ...'
});
it('lets an agent-saved script return an image', async () => { /* runAgentScript code
   'return ctx.shape.images({}, [{ data: args.png, mimeType: "image/png" }]);' -> an ImageResult */ });
```

- [x] **Step 2: Run them and see them fail** – `npx vitest run tests/unit/imageResult.test.js tests/unit/callTool.test.js`.

- [x] **Step 3: Implement** the class, `shape.images`, the `callTool` checks and the ack.

- [x] **Step 4: Verify** – `npm test`, `npm run typecheck`, `npm run eslint`, `npm run build` pass.

- [x] **Step 5: Commit** – message `feat: client tools return PNG images through ctx.shape.images`.

---

### Task 12: E2E – the existing specs on permissions

With the three gates removed and every change and delete asking by default, the live-world e2e specs that wrote
with `allowDelete` / `allowReplace` / `allowCompendiumWrites` open must set the permissions instead. This task updates
them; it adds no new behaviour.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test` (read references/e2e-tool-specs.md),
`wiretap:wiretap-packs`, `wiretap:wiretap-backups`.

**Files:**
- Modify: every spec under `tests/e2e/` that names a removed gate (`rg -l "allowDelete|allowReplace|
  allowCompendiumWrites" tests/e2e`; expected: `writeTools.spec.js`, `backupTools.spec.js`, `gates.spec.js`,
  `packTools.spec.js`, `copyTools.spec.js`)

**Interfaces:**
- Consumes (Task 6): `tests/e2e/gates.js` records and restores the six permission settings. (Task 1):
  `WRITE_PERMISSIONS`.
- Produces: each spec sets the permission it needs through `game.settings.set('wiretap', <name>, 'allow')` after
  `recordGateSettings`, where it opened a removed gate before; a test that asserted a closed delete, replace or
  compendium gate now sets that permission to `'deny'` and asserts `GATE_DENIED` with the setting name in the text.

- [ ] **Step 1: Rewrite** each use of a removed gate as above. Keep every other assertion.

- [ ] **Step 2: Check the shared resources are free** – `Get-NetTCPConnection -LocalPort 30000,31416,31417,31418,31419
  -State Listen` returns nothing and no other e2e run is active.

- [ ] **Step 3: Run** `npx playwright test tests/e2e/writeTools.spec.js tests/e2e/backupTools.spec.js
  tests/e2e/gates.spec.js tests/e2e/packTools.spec.js tests/e2e/copyTools.spec.js` → all pass. Then `npm run build`,
  recycle the e2e chunks (`trash dist/registerProbe.js dist/registerProbe.js.map dist/TerminalConnection.svelte.js
  dist/TerminalConnection.svelte.js.map`), `npm run check:release` → passes.

- [ ] **Step 4: Verify** – `rg -n "allowDelete|allowReplace|allowCompendiumWrites" tests/e2e` prints nothing;
  `npm run eslint` passes.

- [ ] **Step 5: Commit** – message `test: e2e specs set write permissions instead of the removed gates`.

---

### Task 13: E2E – approval window and plugin image

The owner's requests are only met if a real GM window in a real Foundry asks, answers and scopes correctly, and an
add-on image reaches the agent. This task adds the live-world tests for both; the test answers the window itself.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test` (read references/e2e-tool-specs.md),
`wiretap:wiretap-plugin-api`.

**Files:**
- Create: `tests/e2e/writeApproval.spec.js`
- Modify: `tests/e2e/plugin-fixture/` (the fixture module's tool script: one more tool,
  `wiretap-e2e-plugin__pixel`, returning `ctx.shape.images({ ok: true }, [{ data: <a fixed 1x1 PNG base64>,
  mimeType: 'image/png' }])`), `tests/e2e/pluginTools.spec.js`

**Interfaces:**
- Consumes: the window (Task 3: root class `wiretap-write-approval`, buttons in the order Approve this request,
  Approve for this turn, Deny), `update_documents` and `delete_documents` with `reason` (Task 9), the e2e helpers
  `startGateSidecar`, `E2E_MCP_PORT`, `recordGateSettings` / `restoreGateSettings`, `recordDocument` (documents named
  with the `Wiretap E2E ` prefix), the SDK `Client` with `StreamableHTTPClientTransport` as `writeTools.spec.js` uses
  them.
- Produces: tests only.

Each test sets the permissions it needs to `'ask'` after `recordGateSettings`, starts the MCP call without awaiting it,
waits (at most 1,000 ms per wait) for `.wiretap-write-approval` in the GM page, reads it, clicks, then awaits the call.

- [ ] **Step 1: Write the tests**

```js
test('asks the GM for a world change, shows the reason, and writes after approve this request', async () => {
   // update_documents on a recorded actor with reason 'E2E reason <b>x</b>': the window text contains the literal
   // reason and 'World', 'Change'; before the click the actor is unchanged; click Approve this request; the call
   // succeeds and the actor's name changed; the window is gone.
});
test('writes nothing after deny and tells the agent the GM denied it', async () => {
   // click Deny -> isError, text starts 'APPROVAL_DENIED: The GM denied this write'; the actor is unchanged
});
test('counts closing the window as a deny', async () => { /* close through the window's close control ->
   APPROVAL_DENIED 'closed the approval window' text */ });
test('a turn grant covers the same MCP session but not another MCP session', async () => {
   // session A: Approve for this turn on a world change; session A's second change: no window, succeeds;
   // session B (a second SDK client): its change opens a window; Deny it -> APPROVAL_DENIED; B's actor unchanged
});
test('lists a scene wall delete under Maps with the scene name, once for the whole list', async () => {
   // a recorded scene with three walls; delete_documents of the three wall uuids -> one window naming 'Maps',
   // 'Delete', '3' and the scene name; approve -> all three gone
});
test('refuses without a window while the permission is always deny', async () => { /* worldDeletes 'deny' ->
   GATE_DENIED naming worldDeletes; no .wiretap-write-approval appears */ });

// tests/e2e/pluginTools.spec.js
test('returns the fixture plugin image to the agent as an image item', async () => {
   // with the fixture allowed: callTool wiretap-e2e-plugin__pixel -> content[1] is { type: 'image', mimeType:
   // 'image/png', data: <the fixed base64> }
});
```

- [ ] **Step 2: Check the shared resources are free** (as in Task 12, step 2).

- [ ] **Step 3: Run** `npx playwright test tests/e2e/writeApproval.spec.js tests/e2e/pluginTools.spec.js` → pass.
  Then `npm run build`, recycle the four e2e chunks with `trash`, `npm run check:release` → passes.

- [ ] **Step 4: Verify** – `npm test` (the fixture's unit tests, `tests/unit/noWallClockBounds.test.js` and the
  e2e-sidecar store test still pass) and `npm run eslint` pass.

- [ ] **Step 5: Commit** – message `test: e2e for the write approval window and plugin images`.

---

### Task 14: Example plugin image tool

The spec says the plugin API documentation and the example plugin show image results. This task adds one image tool to
the example plugin.

Skills to invoke first: `wiretap:wiretap-codebase-core`, `wiretap:wiretap-plugin-api`.

**Files:**
- Create: `examples/spell-text-plugin/spellCardTool.js`
- Modify: `examples/spell-text-plugin/index.js` (register the new tool beside the spell text tool, with the same
  `MODULE_ID`), `examples/spell-text-plugin/README.md` (or the example's existing readme file), `tests/unit/examplePlugin.test.js`

**Interfaces:**
- Consumes (Task 11): `ctx.shape.images`; `ctx.dom` (present for `requires: 'dom'` tools).
- Produces: a tool registered as `spell_card` (full name `wiretap-example-spells__spell_card`), `requires: 'dom'`,
  `mutates: false`, input `{ uuid: string }` (a spell Item), that draws the item's name and first 200 characters of
  plain description text on a 512 × 256 canvas and returns `ctx.shape.images({ uuid, name }, [{ data:
  canvas.toDataURL('image/png').slice('data:image/png;base64,'.length), mimeType: 'image/png' }])`. Its definition
  passes the plugin checks (description at most 240 characters; listed at most 800 bytes).

- [ ] **Step 1: Write the failing test** in `tests/unit/examplePlugin.test.js`

```js
it('registers a spell card tool that returns one PNG image beside its text', async () => {
   // load the example through the hook as the file's other tests do; stub document.createElement('canvas') with a
   // getContext that records calls and a toDataURL returning 'data:image/png;base64,iVBORw0KGgoAAAA'
   // the result is an ImageResult with result { uuid, name } and images [{ data: 'iVBORw0KGgoAAAA',
   // mimeType: 'image/png' }]; the definition requires 'dom'
});
```

- [ ] **Step 2: Run it and see it fail** – `npx vitest run tests/unit/examplePlugin.test.js`.

- [ ] **Step 3: Implement** the tool and add a short README section "Returning an image" (the call, PNG only, one
  image, longest side 1,280 px or less, the Socket.IO bound and `IMAGE_LIMIT`).

- [ ] **Step 4: Verify** – `npm test`, `npm run eslint` pass.

- [ ] **Step 5: Commit** – message `docs: example plugin returns a spell card image`.

---

### Task 15: Documentation, skills and graph

The project requires every milestone to end with its tracking files, the user docs and the codebase skills current.
This task writes them for M22.

Skills to invoke first: `wiretap:wiretap-codebase-core` (its skill-maintenance procedure), then each skill named below
before editing it.

**Files:**
- Modify: `docs/PLAN.md`, `docs/PROGRESS.md`, `docs/TODO.md` and `docs/OPEN_BUGS.md` (only if this milestone left an
  item), `README.md`, `skills/wiretap/SKILL.md` (and its reference files if it has them), the codebase skills under
  `C:/Users/emper/.claude/plugins/local/personal-skills/wiretap/skills/`: `wiretap-write-guard`, `wiretap-writes`,
  `wiretap-scripts`, `wiretap-plugin-api`, `wiretap-mcp-bridge`, `wiretap-mcp-sessions`, `wiretap-client`,
  `wiretap-backups`, `wiretap-agent-scripts`, `wiretap-packs`, `wiretap-build-test`, `wiretap-codebase-core`
  (subsystem map: the new `src/bridge/approvals/` folder; if it grows past what `wiretap-write-guard` can hold in
  about 250 lines, create `wiretap-write-approval` owning `src/bridge/approvals/**`, `src/apps/WriteApprovalApp.js`,
  `src/components/WriteApproval.svelte`, `shared/writePermissions.js` and their tests, and add it to the skills table
  in `.claude/CLAUDE.md`)

**Interfaces:**
- Consumes: everything above.
- Produces: documentation only.

- [ ] **Step 1: `docs/PLAN.md`** (forward-looking only: no counts, dates, results or "as built" notes):
  - Add decision `D36`: write permissions are six three-way settings (world, maps, compendiums × changes, deletes),
    default Ask, answered in a GM window with Approve this request / Approve for this turn (5 minutes, that MCP
    session's connection only, every area and action listed) / Deny; creates never ask; a dry run never asks; the
    window waits 120 s then denies; targets are re-checked after the answer. Edit the §4.6 risk-gates table and
    the D8, D29 and D30 text in place so none names `allowDelete`, `allowReplace` or `allowCompendiumWrites` (they are
    superseded by D36; `create_pack` needs no gate).
  - Add the M22 milestone section in the format of M16 (goal, scope, the exit criteria: the tests of Tasks 2, 3, 5, 7,
    8, 10, 11, 13) and put M22 in the Order line right after M16.
- [ ] **Step 2: `docs/PROGRESS.md`** – the M22 entry: what shipped, test counts from the final `npm test` run and the
  e2e specs run, the new codes and the protocol version 6.
- [ ] **Step 3: `README.md`** – a "Write permissions" section (the six settings and what each covers, the three
  choices, the window and its three answers, the 5-minute per-session grant, 120 s then Deny, dry runs never ask,
  creates never ask, the window opens on the GM client that runs the write – an unattended agent browser denies after
  120 s); remove the three gates from the gate list; a "Images from plugin tools" paragraph in the plugin section.
- [ ] **Step 4: `skills/wiretap/SKILL.md`** – tell the agent: changes and deletes may wait for the GM; pass a short
  `reason` (at most 500 characters) on `update_documents`, `delete_documents`, `replace_document`, `batch` and
  `restore_backup`; `APPROVAL_DENIED` means do not retry without asking the user; `APPROVAL_STALE` means read again,
  then call again; put related deletes in one call so the GM is asked once. The file must stay at 86 lines or fewer
  (`tests/unit/shippedSkill.test.js`); move detail into a reference file of the skill if needed.
- [ ] **Step 5: Codebase skills** – rewrite each listed skill to the current state (no history), including: the
  guard's permission judgement and the removed gates; `approveWrite` and the per-call approval; `bindCore`; the
  window and queue; the invocation fields; protocol 6, `bridge:replyWait`, `bridge:cancel`, the connection key; the
  `reason` arguments; image results on both sides; the new tests. Measure each `SKILL.md` after editing (under
  20,000 characters, and about 250 lines per the project's growth rule).
- [ ] **Step 6: Graph** – run `graphify update .` in the module root → it ends without an error.
- [ ] **Step 7: Verify** – `npm test` passes (the guide skill line cap, lang key tests); `rg -n "allowDelete|allowReplace|
  allowCompendiumWrites" README.md docs/PLAN.md skills` prints nothing.
- [ ] **Step 8: Commit** (the plugin skill files are outside the repository and are not in the commit) – message
  `docs: M22 write permissions and add-on images`.

---

## Self-review

- Spec coverage: six settings, default Ask (Tasks 1, 2); areas incl. a scene in a pack (Task 2 `areaOf`); changes,
  deletes, update/replace removing embedded documents (Task 5); deny with `GATE_DENIED` naming the setting (Tasks 1, 5);
  dry run never asks (Tasks 2, 5); window with three answers, reason, size and scroll (Task 3); 120 s then Deny, close
  and cancel are Deny, the limit extended (Tasks 3, 7, 8); turn grant 5 minutes, per connection, every listed area
  (Tasks 2, 3, 13); opaque key per MCP session, memory-only grants (Tasks 2, 7, 8); every write path incl. `ctx.core`,
  agent-saved scripts and restore (Tasks 5, 8); re-check after the answer (Tasks 2, 5); queue with grant re-check
  (Task 3); one window per tool call, batch included (Tasks 5, 8); images PNG only, `IMAGE_LIMIT` before sending
  (Tasks 10, 11); reason, one per call, plain text, never stored (Tasks 2, 3, 9); old gates removed (Tasks 5, 6, 12);
  docs, guide skill, example plugin, codebase skills (Tasks 14, 15).
- Types: `Need`, `NeedList`, `SummaryRow`, `ApprovalRequest`, `ApprovalAnswer`, `ApprovalService`, `CallApproval`,
  `CallWait` (Task 2) are the names Tasks 3, 5 and 8 use; `createCallDeadline`'s `pause` / `resume` satisfy
  `CallWait`; `ReplyHold` (Task 8) is the `hold` of the invocation; `AckImage` (Task 10) matches the client ack of
  Task 11.
