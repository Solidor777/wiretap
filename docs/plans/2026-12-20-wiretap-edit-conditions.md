# Wiretap edit conditions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the shipped tool `edit_conditions`, which turns conditions on and off for actors named by actor or token
uuid, with no scene and no token needed, through the same condition code, permissions and single GM approval as
`edit_tokens`.

**Architecture:** The condition plan-and-write loops of `editTokens` move into two shared functions in
`src/bridge/scripts/tokenConditions.js` (`planConditionNeeds`, `applyConditions`) that take subjects shaped `{ id, actor
}`; the private `addNeed` moves to `src/bridge/approvals/callApproval.js` as an export; the failure factory becomes
`createSubjectFailures(key = 'token')`. A new core op `editConditions` (`src/bridge/scripts/conditions.js`) resolves
each uuid with `resolveDocument`, refuses compendium entries, non-actors and tokens with no actor, dedupes by actor
identity, asks once through `approveWrite` and writes through `applyConditions`. What `edit_tokens` returns, asks and
writes does not change.

**Tech Stack:** Foundry VTT v14 client JavaScript (`Actor#toggleStatusEffect`, `fromUuid`, `TokenDocument#actor`),
vitest 4 with mock Foundry globals, Playwright headless e2e on the live test-titan world through the gate sidecar.

**Spec:** `docs/specs/2026-12-20-wiretap-edit-conditions-design.md` (decided by the controller under the owner's
delegation). The owner's own words for this run: `~/.claude/work/dispatcher-mode/user-words.md` (reviewers
receive both).

**Test order (project testing rule).** Task 1 is a live reading with no verdict. Task 2 is a refactor guarded by the
existing suites plus two pins. Task 3 builds the tool with no new tests (existing list pins are updated so the suite
stays green) and ends with one end-to-end run whose output is saved under `debug/dumps/` for the owner, who is away and
sees it on return. Tasks 4 and 5 then write the tests. Each new unit assertion must fail without the change: Task 4
proves it by restoring the product files of the commit before Task 3 (`BASE`, found with
`git log --format=%H -1 --grep="^feat: add edit_conditions"` followed by `~1`).

## Controller rulings (2026-12-20)

- Task 1 measured `trailingSegmentResolves` false on Foundry 14.370: a uuid with an extra trailing segment does not
  resolve to the actor. The design now refuses it as not found; the unit mock maps no such uuid and the trailing-segment
  case is cut (it would model behaviour Foundry does not have). Canonical-uuid reporting stays.
- Every document an e2e test creates is named with the `Wiretap E2E ` prefix, because the e2e cleanup deletes only
  documents so named; the condition actor is `Wiretap E2E Condition Target`.

## Global Constraints

Every task's requirements include these.

- Repository `C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap`, on the branch the controller has checked out
  (do not switch branches). Use absolute paths in commands.
- Load the named `wiretap:*` skills before reading the files a task touches (they describe the current code and nothing
  loads them by path).
- 120-column wrap. Multi-line `{}` for every conditional scope. Objects with more than one property and arrays with more
  than one entry are multi-line.
- Every variable is typed (JSDoc `@type`) with a one-line comment; locals inside test bodies are exempt, test helpers
  are not. Every function has a JSDoc block with purpose, typed params (`{Type} [optional] - text`) and typed return.
- Comments state what the code does or why, in the present tense; no history, no task, plan or spec references. Fix any
  comment in a touched scope that the code now contradicts.
- No backwards compatibility: nothing is published, so rename freely (`createTokenFailures` is renamed, not aliased).
- System agnostic: no game system named in code or test names (a mock override is "a game system's toggle").
- No permanent file deletion anywhere: remove a file only through the recycle bin (`trash` with forward-slash paths,
  then check the path is gone).
- In a subagent, Bash commands with `grep`, `egrep`, `fgrep`, `sed` or a heredoc are blocked: use the Grep tool, Read
  with offset and limit, PowerShell `Select-String`, and Write then run a file.
- Tests: `npx vitest run <files>` for the touched files plus the tests that read changed code (each task names them);
  the full suite is not needed. Lint: `npx eslint shared src tests` (never `eslint .`: `test/tmp` is huge). No `server/`
  file changes, so `npm run typecheck` is not needed.
- No test asserts on a wall-clock duration. Every e2e wait inside a loaded page is at most 1000 ms (`POLL_MS`); exempt:
  world boot, login, reload, build, scene canvas draws. Test data is synthetic (`MOCK_` names, 16-character mock ids).
- The live Foundry server on port 30000 and the sidecar ports 31416-31419 are a one-at-a-time resource: free only when
  `Get-NetTCPConnection -LocalPort 30000,31416,31417,31418,31419 -State Listen` returns nothing and no other e2e run
  (this project's or titan's) is active. `dist/` is shared with the e2e build: after any e2e run, run `npm run build`,
  recycle `dist/registerProbe.js`, `dist/TerminalConnection.svelte.js` and their maps, then `npm run check:release`
  passes.
- No test code in shipping builds; static imports only (no dynamic `import()`).
- Spec values: result budget `ACK_BATCH_MAX_BYTES` (4,000); failures listed at most 10, messages at most 120 UTF-8
  bytes; `REASON_MAX_CHARS` 500; `DETAIL_WARN_CHARS` 500; condition ids in refusal and detail texts cleaned to 48 bytes;
  the listed-size guideline (800 B) warns and refuses nothing; the shipped guide `skills/wiretap/SKILL.md` stays at most
  87 lines with trailing blank lines trimmed (it is 87 now) and no line over 120 columns.
- Commit each task once its checks pass, messages `refactor: ...`, `feat: ...`, `test: ...`, `docs: ...`, each ending
  with the two lines `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and `Claude-Session:
  https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum`. Do not push.

## Review Focus

The five inputs the spec implies but its own test list does not pin, most likely to bite first. Each has a test in Task
4.

- The same uuid twice in `actors`: one subject, one toggle per condition ("dedupes the same uuid given twice").
- `conditions: { on: [], off: [] }`: refused with the no-condition text, not a silent no-op (the refusal table).
- The same id in `on` and `off` of one call: turned on, then off, no replaced failure, the status gone ("turns an id
  given in both lists on and then off").
- A missing uuid of 10,000 characters: `DOC_NOT_FOUND` with a short message, the echo cut to 48 bytes ("keeps the
  not-found text short for a huge uuid").
- Good entries followed by one bad entry: refused before any toggle runs on the good ones ("refuses a call whose last
  entry is bad before toggling the good ones").

## File Structure

- Modify `src/bridge/scripts/tokenConditions.js`: `ConditionSubject` typedef, subject-named JSDoc, `planConditionNeeds`,
  `applyConditions`.
- Modify `src/bridge/scripts/tokenFailures.js` (`createSubjectFailures`), `src/bridge/scripts/tokenEdits.js`,
  `src/bridge/scripts/tokens.js` (rename only), `src/bridge/approvals/callApproval.js` (`addNeed`).
- Create `src/bridge/scripts/conditionDefinitions.js` (definition and the shared conditions schema),
  `src/bridge/scripts/conditions.js` (core op), `src/bridge/scripts/editConditions.js` (handler).
- Modify `src/bridge/scripts/buildDefinitions.js`, `core.js`, `index.js`, `shared/schemaValidate.js`,
  `skills/wiretap/SKILL.md`, `skills/wiretap/reference.md`.
- Tests: create `tests/unit/tokenFailures.test.js`, `tests/unit/editConditions.test.js`; modify the unit, integration
  and e2e files each task lists.
- Docs: `README.md`, `CHANGELOG.md`, `docs/PLAN.md`, `docs/TODO.md`, `docs/PROGRESS.md`, `.claude/CLAUDE.md`; skills
  under `~/.claude/plugins/local/personal-skills/wiretap/skills/` (outside the repository).
- Scratch (untracked, recycled in Task 6): `tests/e2e/editConditionsReading.spec.js`,
  `tests/e2e/editConditionsRun.spec.js`. Their dumps `debug/dumps/edit-conditions-*.json` (gitignored) stay for the
  owner.

---

### Task 1: Live reading of the facts the tests rest on (no verdict)

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build`,
`wiretap:wiretap-build-test`, `foundry-vtt:foundry-vtt`.

The owner asked for the remaining Wiretap backlog to be closed; this plan delivers the condition toggle item as the tool
`edit_conditions` (spec `docs/specs/2026-12-20-wiretap-edit-conditions-design.md`). Its tests rest on Foundry facts read
from source but not yet seen live. This task records them on the live world as readings, with no pass or fail and no
change to any tracked file, because the e2e cases of a later task are built on them.

**Files:**
- Create (scratch, untracked, not committed): `tests/e2e/editConditionsReading.spec.js`
- Output: `debug/dumps/edit-conditions-reading-<UTC yyyyMMddTHHmmssZ>.json`

**Interfaces:**
- Consumes: `login` (`tests/e2e/fixtures.js`), `createBuildScene` (`tests/e2e/buildScenes.js`), `recordGateSettings`,
  `restoreGateSettings` (`tests/e2e/gates.js`), `settleRegistry`, `teardownRecorded`, `assertSettled`
  (`tests/e2e/registry.js`). Copy the `beforeAll` / `afterAll` shape of `tests/e2e/buildScenes.spec.js`; no sidecar or
  MCP client is needed, since every reading is a `page.evaluate`.

- [ ] **Step 1: Write the reading spec**

One `test` that, after `createBuildScene(page)`, creates one unlinked goblin token on the Ground level in the page
(`scene.createEmbeddedDocuments('Token', [(await actor.getTokenDocument({ x: 1000, y: 1000, level: ground
})).toObject()])`; it goes with the recorded scene) and reads, with `statusId = CONFIG.statusEffects[0].id`:

| Key | What is read |
|---|---|
| `preventActorDeltaAccess` | `foundry.documents.TokenDocument._preventActorDeltaAccess` after `ready` |
| `syntheticUuid` | `token.actor.uuid` |
| `syntheticSameObject` | `(await fromUuid(token.uuid + '.Actor.' + token.actorId)) === token.actor` |
| `trailingSegmentResolves` | `(await fromUuid(actor.uuid + '.Extra')) === actor` for the goblin world actor |
| `inheritsBaseEffect` | after `await actor.toggleStatusEffect(statusId, { active: true })` on the world actor: `token.actor.statuses.has(statusId)`, and the effect ids of `token.actor.effects` beside the world actor's; the status is turned off again in a `finally` |

Write the readings, `game.version` and the UTC time (`new Date().toISOString()`) to the dump with `fs.writeFileSync`
(create `debug/dumps/` with `recursive: true`). The spec asserts nothing about the readings.

- [ ] **Step 2: Run it once**

Check the shared resource is free (Global Constraints), then run
`npx playwright test tests/e2e/editConditionsReading.spec.js`.
Expected: exit 0 and the dump exists. Then rebuild `dist/` as Global Constraints says.

- [ ] **Step 3: Report**

Paste the dump's JSON. Expected from the source (Inferred, not a verdict): `preventActorDeltaAccess` false,
`syntheticSameObject` true, `trailingSegmentResolves` true, `inheritsBaseEffect` true (an unlinked token's synthetic
actor holds every effect of its base actor that its delta does not replace or tombstone,
`common/abstract/embedded-collection-delta.mjs:96-104`). Tasks 3 and 5 rely on the last one; any other value goes to the
controller before Task 3 starts.

---

### Task 2: Share the condition writes of the token tools

**Agent:** `wiretap:foundry-module-dev`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build`,
`wiretap:wiretap-write-approval`, `wiretap:wiretap-scripts`, `wiretap:wiretap-build-test`, `foundry-vtt:foundry-vtt`.

The owner asked for the backlog to be closed; this task prepares the condition tool (spec
`docs/specs/2026-12-20-wiretap-edit-conditions-design.md`, "Shared code") by moving the condition plan-and-write loops
of `editTokens` into shared functions, so one condition implementation serves both tools. Nothing `edit_tokens` or
`place_tokens` returns, asks or writes may change in any case (an anti-goal of the spec): the existing suites are the
regression, and two pins are added first.

**Files:**
- Modify: `src/bridge/scripts/tokenConditions.js`, `src/bridge/scripts/tokenFailures.js`,
  `src/bridge/scripts/tokenEdits.js` (`addNeed` at lines 443-464, the need loops at 582-595, the factory at 613-614, the
  write loops at 659-694), `src/bridge/scripts/tokens.js` (lines 26, 62, 437-438),
  `src/bridge/approvals/callApproval.js`
- Test: `tests/unit/editTokens.test.js` (one new case); create `tests/unit/tokenFailures.test.js`

**Interfaces:**
- Produces, in `src/bridge/approvals/callApproval.js` (moved unchanged from `tokenEdits.js`, same JSDoc): `export
  function addNeed(needs: NeedList, document: object, area: WriteArea, action: WriteAction): void` - under `deny` throws
  `ScriptError(GATE_DENIED, permissionDenial(area, action))`, under `ask` adds `needOf(document, area, action)`, under
  `allow` adds nothing. Add `needOf` to the existing `needs.js` import and `permissionDenial` to the
  `$shared/writePermissions.js` import.
- Produces, in `src/bridge/scripts/tokenFailures.js`:
  - `export function createSubjectFailures(key = 'token'): SubjectFailures` with the same `record`, `notApplied`,
    `count`, `fields` members (their first parameter renamed `subject`); each failure object is built `{ [key]: subject,
    code, message }`, the key first.
  - Typedefs `SubjectFailure` (the key named by the factory's `key`, `token` or `actor`, then `code` and `message`) and
    `SubjectFailures`. `NOT_IN_COMBAT` stays. The header says the key is `token` or `actor` and never `uuid`, so the
    write log does not list a failed subject as written.
- Produces, in `src/bridge/scripts/tokenConditions.js`:
  - `@typedef {{ id: string, actor: object | null }} ConditionSubject` - what a condition is turned on or off for: a
    Token document, or an actor entry `{ id: <canonical uuid>, actor }`. `addCondition`, `removeCondition` and
    `createConditionRecord().note` take a `ConditionSubject` named `subject` in their JSDoc; their code is unchanged
    (they read only `.actor` and `.id`). `ConditionRecord.replaced()` keeps its `{ token, id }` entries; its JSDoc says
    `token` holds the subject's `id`.
  - `export function planConditionNeeds(needs, subjects, conditions, addNeed): void` with `needs: NeedList`, `subjects:
    ConditionSubject[]`, `conditions: { on?: string[], off?: string[] } | undefined`, `addNeed: typeof
    import('~/bridge/approvals/callApproval.js').addNeed` - the two loops now at `tokenEdits.js:582-595`, same order
    (every `on` id over every subject, then every `off` id), same rule (`subject.actor && mayReplaceCondition` /
    `mayRemoveCondition`, then `addNeed(needs, subject.actor, areaOf(subject.actor), 'change')`), the null-actor guard
    kept. Import `areaOf` from `~/bridge/approvals/writeAreas.js`.
  - `export async function applyConditions({ subjects, conditions, approval, note, failures }): Promise<void>` with
    `subjects: ConditionSubject[]`, `conditions` as above, `approval: CallApproval | undefined`, `note: (uuids:
    string[]) => void`, `failures: SubjectFailures` - the loops now at `tokenEdits.js:659-694`: on for every id and
    subject (cancel check before each toggle; `note` of created then deleted; the record's `note`; `Foundry did not add
    condition ${id}.`), then the replaced check (`Condition ${id} was replaced by another condition of this call.`),
    then off for every id and subject (cancel check before each toggle and between repeats; `Foundry did not delete the
    effect of condition ${id}.`); a throw is `failures.record(subject.id, error)` and the rest goes on.
- Produces: `editTokens` calls `planConditionNeeds(needs, selection, conditions, addNeed)` where the need loops were and
  `applyConditions({ subjects: selection, conditions, approval, note, failures })` where the write loops were; the
  combatant `addNeed` call imports it from `callApproval.js`; `EditTokensResult.failures` and `PlaceTokensResult`'s
  `failures` are typed `SubjectFailure[]`.

- [ ] **Step 1: Pin the null-actor guard and the failure key order**

In `tests/unit/editTokens.test.js`, inside `describe('editTokens approval and writes')`:

```js
it('a selected token with no actor adds no need under Ask and fails, and the others are written', async () => {
   const effect = {
      ...makeEffect('poisoned', {}),
      uuid: `${tokens[0].actor.uuid}.ActiveEffect.POISONED00000001`,
   };
   tokens[0].actor.effects = [effect];
   tokens[0].actor.toggleStatusEffect = vi.fn(async () => {
      tokens[0].actor.effects = [];
      tokens[0].actor.statuses = new Set();
      return undefined;
   });
   tokens[1].actor = null;
   const result = await editTokens({
      scene: SCENE_ID,
      level: L1,
      tokens: [
         't1',
         't2',
      ],
      conditions: { off: ['poisoned'] },
      approval,
   });
   expect(service.request).toHaveBeenCalledTimes(1);
   expect(service.request.mock.calls[0][0].rows).toEqual([
      expect.objectContaining({
         area: 'maps',
         action: 'change',
         count: 1,
      }),
   ]);
   expect(result).toEqual({
      changed: 1,
      failed: 1,
      failures: [
         {
            token: tokenId(2),
            code: 'OP_FAILED',
            message: expect.any(String),
         },
      ],
      [WRITTEN_UUIDS_KEY]: [effect.uuid],
   });
});
```

Create `tests/unit/tokenFailures.test.js` (no Foundry globals needed):

```js
describe('createSubjectFailures', () => {
   it('keys each failure by token by default, the key first', () => {
      const failures = createSubjectFailures();
      failures.notApplied('TOKEN00000000001', 'MOCK text');
      expect(Object.keys(failures.fields().failures[0])).toEqual([
         'token',
         'code',
         'message',
      ]);
   });

   it('keys each failure by actor when asked, the key first', () => {
      const failures = createSubjectFailures('actor');
      failures.record('Actor.ACTOR00000000001', new Error('MOCK error'));
      expect(Object.keys(failures.fields().failures[0])).toEqual([
         'actor',
         'code',
         'message',
      ]);
      expect(failures.fields().failures[0]).toEqual({
         actor: 'Actor.ACTOR00000000001',
         code: 'OP_FAILED',
         message: 'MOCK error',
      });
   });
});
```

- [ ] **Step 2: Run them**

Run: `npx vitest run tests/unit/editTokens.test.js tests/unit/tokenFailures.test.js`
Expected: the new `editTokens` case PASSES on the current code (it pins behaviour the extraction must keep; if it fails,
stop and report the output), and `tokenFailures.test.js` FAILS (`createSubjectFailures` is not exported).

- [ ] **Step 3: Do the extraction as listed under Interfaces**

Move code without changing its order, texts or cancel checks. Update every import and JSDoc type reference of the old
names (`tokenEdits.js`, `tokens.js`). Keep the `tokenEdits.js` header and the `editTokens` JSDoc true.

- [ ] **Step 4: Run the regression set**

```bash
npx vitest run tests/unit/editTokens.test.js tests/unit/tokenFailures.test.js tests/unit/tokenConditions.test.js tests/unit/placeTokens.test.js tests/unit/callApproval.test.js tests/unit/scriptCore.test.js tests/unit/sceneCombat.test.js
npx eslint shared src tests
```
Expected: every test passes; eslint exits 0. `git diff --stat -- tests` shows only the new case in `editTokens.test.js`
and the new file: no existing assertion changed.

- [ ] **Step 5: Commit**

```bash
git add src/bridge/scripts/tokenConditions.js src/bridge/scripts/tokenFailures.js src/bridge/scripts/tokenEdits.js src/bridge/scripts/tokens.js src/bridge/approvals/callApproval.js tests/unit/editTokens.test.js tests/unit/tokenFailures.test.js
git commit -m "refactor: share the condition writes of the token tools" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 3: The `edit_conditions` tool, then one end-to-end run

**Agent:** `wiretap:foundry-module-dev`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build`,
`wiretap:wiretap-scripts`, `wiretap:wiretap-write-approval`, `wiretap:wiretap-build-test`, `foundry-vtt:foundry-vtt`.

The owner asked for the backlog to be closed and the module release ready; this task builds `edit_conditions` (spec
`docs/specs/2026-12-20-wiretap-edit-conditions-design.md`, sections "The tool" through "Shared code") and runs it once
on the live world. It writes no new tests (project rule: new behaviour runs end to end first; later tasks write the
tests), but it updates the existing tests that pin exact tool lists, so the suite stays green. The previous task added
`planConditionNeeds`, `applyConditions` and `ConditionSubject` to `tokenConditions.js`, `createSubjectFailures(key)` to
`tokenFailures.js` and the exported `addNeed` to `callApproval.js`.

Why the design is this way, so you can judge cases this text does not list: `edit_conditions` must never ask less than
`edit_tokens` would for the same actor and condition, never write a condition without `toggleStatusEffect` (a game
system's own condition rules live there), and never reach a world actor through a compendium entry.

**Files:**
- Create: `src/bridge/scripts/conditionDefinitions.js`, `src/bridge/scripts/conditions.js`,
  `src/bridge/scripts/editConditions.js`
- Modify: `src/bridge/scripts/buildDefinitions.js` (the inline `conditions` object of `editTokensDefinition`, lines
  157-164), `src/bridge/scripts/core.js`, `src/bridge/scripts/index.js`, `shared/schemaValidate.js`
  (`UNCAPPED_LIST_TOOLS`, line 233), `skills/wiretap/SKILL.md`, `skills/wiretap/reference.md`
- Modify (existing list pins): `tests/unit/writeScripts.test.js` (shipped names, near line 147),
  `tests/unit/schemaValidate.test.js` (exact `UNCAPPED_LIST_TOOLS`, near line 1319), `tests/unit/scriptCore.test.js`
  (keys, near line 70), `tests/unit/scriptFixtures.js` (`shippedScripts()`), `tests/unit/contextBudget.test.js` (listed
  names, near line 140), `tests/unit/contextBudgetHarness.js` (`FIXTURES`: every listed tool needs one),
  `tests/integration/readTools.test.js` (listed names, near line 59)
- Scratch (untracked): `tests/e2e/editConditionsRun.spec.js`, dump `debug/dumps/edit-conditions-run-<UTC>.json`

**Interfaces:**
- Consumes: `planConditionNeeds`, `applyConditions`, `isCondition`, `ConditionSubject` (`tokenConditions.js`);
  `createSubjectFailures`, `SubjectFailure` (`tokenFailures.js`); `addNeed`, `approveWrite`, `checkReason`,
  `CallApproval` (`callApproval.js`); `resolveDocument` (`canonical.js`); `cleanForLog`, `cleanForApproval`
  (`$shared/logText.js`); `WRITTEN_UUIDS_KEY` (`$shared/protocol.js`); `ScriptError` (`registry.js`).
- Produces, in `src/bridge/scripts/conditionDefinitions.js` (relative imports only, `../../../shared/budgets.js` and
  `../../../shared/writePermissions.js`, so `tsx` loads it for the size measurement):
  - `export const CONDITION_CHANGES_SCHEMA`: `{ type: 'object', properties: { on: LIST, off: LIST },
    additionalProperties: false }` with `LIST` `{ type: 'array', items: { type: 'string' } }` (no `maxItems`), the same
    object `edit_tokens` lists today, so its listed schema does not change. `buildDefinitions.js` imports it for
    `editTokensDefinition.inputSchema.properties.conditions` and keeps its own `CONDITIONS_SCHEMA` for `place_tokens`.
  - `export const editConditionsDefinition`: `name: 'edit_conditions'`, `version: '1.0.0'`, a one-sentence description
    (turn conditions on or off for actors, by actor or token uuid, with one GM approval), `inputSchema`
    `{ type: 'object', properties: { actors: { type: 'array', items: { type: 'string' }, minItems: 1 }, conditions:
    CONDITION_CHANGES_SCHEMA, reason: { type: 'string', maxLength: REASON_MAX_CHARS } }, required: ['actors',
    'conditions'], additionalProperties: false }`, `result: { budgetBytes: getBudget('ACK_BATCH_MAX_BYTES').value }`,
    `requires: 'api'`, `mutates: true`, `strictNested: true`; no `gate` and no `destructive` (the default, destructive:
    turning a condition off deletes effects). The file header states why no list has `maxItems`: the shared conditions
    lists declare none, so the item guideline would warn whatever `actors` declared, and the tool is in
    `UNCAPPED_LIST_TOOLS`.
- Produces, in `src/bridge/scripts/conditions.js`:
  - `@typedef {object} EditConditionsResult`: `changed: number`, `failed?: number`, `failures?: SubjectFailure[]`, and
    the written-uuids list under `WRITTEN_UUIDS_KEY`.
  - `export async function editConditions({ actors, conditions, reason, approval }): Promise<EditConditionsResult>` with
    `actors: string[]`, `conditions: { on?: string[], off?: string[] }`, `reason?: string`, `approval?: CallApproval`;
    throws `ARGS_INVALID`, `DOC_NOT_FOUND`, `GATE_DENIED`, `APPROVAL_DENIED` or `APPROVAL_STALE`.
- Produces: `export function editConditionsHandler(args, ctx): Promise<EditConditionsResult>` in
  `src/bridge/scripts/editConditions.js`, returning `ctx.core.editConditions(args)` (model: `editTokens.js`).
- Produces: `scriptCore.editConditions` and `bindCore(...).editConditions = bound(editConditions)` in `core.js`; the
  `SHIPPED_SCRIPTS` entry right after `edit_tokens` in `index.js`; `'edit_conditions'` after `'edit_tokens'` in
  `UNCAPPED_LIST_TOOLS`.

- [ ] **Step 1: Write `conditionDefinitions.js` and point `edit_tokens` at the shared schema**

As in Interfaces.

- [ ] **Step 2: Write `editConditions` in `conditions.js`, in this order**

1. `checkReason(reason)`.
2. No id in `on` or `off`: `ARGS_INVALID` "Give at least one condition in on or off." Then every id passes
   `isCondition`, else `ARGS_INVALID` `No condition ${cleanForLog(id, 48)}.` (the `edit_tokens` text).
3. Resolve every entry in order with `resolveDocument({ uuid })` (its `DOC_NOT_FOUND` passes through). Then check each
   resolved entry in order, naming it by `entry.uuid`, the canonical uuid, never the text given:
   - `entry.pack` set: `ARGS_INVALID` `${entry.uuid} is in a compendium: put its actor in the world first with
     create_documents fromUuids, or place it with place_tokens.` (one line of text). This runs before the actor is read:
     a linked token's `actor` is a world actor even in a compendium scene.
   - `entry.documentName === 'Actor'`: the actor is the entry.
   - `entry.documentName === 'Token'`: the actor is `entry.actor`; null is `ARGS_INVALID` `Token ${entry.uuid} has no
     actor.`
   - Else `ARGS_INVALID` `${entry.uuid} is a ${entry.documentName}, not an Actor or a Token.`
4. Dedupe by actor object identity (a `Map` keyed by the actor), keeping the first entry's canonical uuid:
   `subjects: ConditionSubject[]` as `{ id: <that uuid>, actor }` in first-seen order.
5. `approveWrite(approval, { dryRun: false, reason: checkedReason, detail }, (needs) => planConditionNeeds(needs,
   subjects, conditions, addNeed))`. `detail` is `edit_conditions: ${subjects.length} actors`, then `; on: <list>` when
   `on` is not empty, then `; off: <list>` when `off` is not empty. `<list>` is the first 3 ids, each
   `cleanForApproval(id, 48)`, joined by `', '`, then `' and <N> more'` when N more remain (example:
   `on: a, b, c and 2 more`). The list rule is one private function `namedIds(ids: string[]): string`.
6. `failures = createSubjectFailures('actor')`, a `note` that pushes to the written list and calls
   `approval?.recordWritten(uuids)` (as `editTokens` does), then
   `await applyConditions({ subjects, conditions, approval, note, failures })`.
7. Return `{ changed: subjects.length - failures.count(), ...failures.fields(), [WRITTEN_UUIDS_KEY]: written }`.

The file header states this order in two or three sentences, the permission rule (identical to `edit_tokens`: the
actor's area by `areaOf`, a change need only for a possible deletion or replacement) and the known limit (a game
system's override or a module hook can write anything inside the toggle).

- [ ] **Step 3: Wire the tool**

`editConditions.js` handler; `core.js` (import, `scriptCore` member and its type in the `scriptCore` JSDoc, `bindCore`
member, and the `bindCore` comment: eleven approval-taking writes, the list gains `editConditions`, which asks);
`index.js` entry; `UNCAPPED_LIST_TOOLS`.

- [ ] **Step 4: Fold the tool into the shipped guide**

`skills/wiretap/SKILL.md`: name `mcp__wiretap__edit_conditions` in the "Build scenes" bullet (conditions of `actors` by
actor or token uuid, no scene needed) and add `edit_conditions` to the "may ask" bullet. Both bullets are full today, so
shorten their wording to fit: the file stays at 87 lines, no line passes 120 columns, and every `mcp__wiretap__` name
and "Details: `reference.md`" stay. `skills/wiretap/reference.md`: a bullet `**`mcp__wiretap__edit_conditions`.**` after
the `edit_tokens` bullet (arguments; a token uuid reaches the token's actor, a linked token's world actor or an unlinked
token's own; compendium entries refused; the same asks as `edit_tokens`; failures keyed `actor`), and the "Failures"
bullet says the token tools key by `token` and `edit_conditions` by `actor`.

- [ ] **Step 5: Update the existing list pins**

Add `edit_conditions` (`editConditions` in `scriptCore.test.js`'s sorted keys) to the files listed under Files, where
each list's order puts it (shipped order: after `edit_tokens`; sorted lists: alphabetical); `editConditionsDefinition`
after `editTokensDefinition` in `shippedScripts()` of `scriptFixtures.js` (imported from
`../../src/bridge/scripts/conditionDefinitions.js`). In `FIXTURES` of `contextBudgetHarness.js`, after `edit_tokens`:

```js
edit_conditions: [
   {
      label: 'edit_conditions ack with 10 failures',
      budget: 'ACK_BATCH_MAX_BYTES',
      run: async ({ client, setGmAck }) => {
         setGmAck(okAck({
            changed: 40,
            failed: 25,
            failures: tenFailures('actor'),
         }));
         return reachedGm(await client.callTool({
            name: 'edit_conditions',
            arguments: {
               actors: ['Actor.MOCKACTOR0000001'],
               conditions: { on: ['MOCK_poisoned'] },
               reason: 'MOCK poison the scout',
            },
         }), 'edit_conditions');
      },
   },
],
```

- [ ] **Step 6: Run the touched suites**

```bash
npx vitest run tests/unit/editTokens.test.js tests/unit/tokenConditions.test.js tests/unit/tokenFailures.test.js tests/unit/buildDefinitions.test.js tests/unit/writeScripts.test.js tests/unit/schemaValidate.test.js tests/unit/schemaStrict.test.js tests/unit/scriptCore.test.js tests/unit/shippedScriptList.test.js tests/unit/shippedSkill.test.js tests/unit/contextBudget.test.js tests/integration/readTools.test.js tests/integration/writeLog.test.js
npx eslint shared src tests
npx tsx tests/measure/measureContext.mjs
```
Expected: every test passes; eslint exits 0; the measure prints the listed size of `edit_conditions` (report it; at or
below 800 B is the aim, a larger size is reported, not refused) and `edit_tokens` at 1,426 B as before.

- [ ] **Step 7: Run it once end to end and save the output**

Write the scratch spec `tests/e2e/editConditionsRun.spec.js` on the `beforeAll` / `afterAll` shape of
`tests/e2e/buildScenes.spec.js` (gate sidecar, settings recorded and restored, an MCP client on `E2E_MCP_PORT`). It
creates the build scene (`createBuildScene`), places two goblins with `place_tokens`, and creates in the page a second
world actor named `Wiretap E2E Condition Target`, recorded with `recordDocument` (not the goblin: Task 1 reads that an unlinked
token's actor shows its base actor's effects, which would mix the two actors up). With
`statusId = CONFIG.statusEffects[0].id`: (a) under Always allow, `edit_conditions` on for `Actor.<target id>` and the
first goblin's token uuid; (b) `worldChanges` and `mapChanges` set to Ask, then off for both: wait for the one window,
read its row texts and `.wiretap-approval__detail`, click Approve this request, read the result and both actors'
statuses. Write every call's arguments and text, the window rows and detail, and the statuses before and after to the
dump. Run `npx playwright test tests/e2e/editConditionsRun.spec.js`, then rebuild `dist/` (Global Constraints).
Expected: the dump exists; paste it in the report (the controller shows it to the owner).

- [ ] **Step 8: Commit**

```bash
git add src/bridge/scripts/conditionDefinitions.js src/bridge/scripts/conditions.js src/bridge/scripts/editConditions.js src/bridge/scripts/buildDefinitions.js src/bridge/scripts/core.js src/bridge/scripts/index.js shared/schemaValidate.js skills/wiretap/SKILL.md skills/wiretap/reference.md tests/unit/writeScripts.test.js tests/unit/schemaValidate.test.js tests/unit/scriptCore.test.js tests/unit/scriptFixtures.js tests/unit/contextBudget.test.js tests/unit/contextBudgetHarness.js tests/integration/readTools.test.js
git commit -m "feat: add edit_conditions" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```
The scratch spec stays untracked.

---

### Task 4: Unit and integration tests of `edit_conditions`

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build`,
`wiretap:wiretap-write-approval`, `wiretap:wiretap-scripts`, `wiretap:wiretap-build-test`, `wiretap:wiretap-write-log`.

The owner asked for the backlog closed and the module release ready; this task writes the tests of the new tool (spec
`docs/specs/2026-12-20-wiretap-edit-conditions-design.md`, "Tests"). The tool is built and was run end to end. Its core
op is `editConditions({ actors, conditions, reason, approval })` in `src/bridge/scripts/conditions.js`; the definition
`editConditionsDefinition` and `CONDITION_CHANGES_SCHEMA` are in `src/bridge/scripts/conditionDefinitions.js`.

**Files:**
- Create: `tests/unit/editConditions.test.js`
- Modify: `tests/unit/shippedScriptList.test.js`, `tests/unit/schemaStrict.test.js`,
  `tests/unit/buildDefinitions.test.js`, `tests/unit/contextBudget.test.js` (the listed-size case near line 292),
  `tests/integration/readTools.test.js` (the `readOnlyHint` false list near line 110),
  `tests/integration/writeLog.test.js` (the `it.each` near line 183)

**Interfaces:**
- Consumes: `editConditions` (`conditions.js`); `editConditionsDefinition`, `CONDITION_CHANGES_SCHEMA`
  (`conditionDefinitions.js`); `editTokensDefinition` (`buildDefinitions.js`); `createCallApproval` (`callApproval.js`);
  `createGrantStore` (`grants.js`); `permissionDenial`, `APPROVAL_DENIED`, `DETAIL_WARN_CHARS`
  (`$shared/writePermissions.js`); `GATE_DENIED`, `WRITTEN_UUIDS_KEY` (`$shared/protocol.js`).

- [ ] **Step 1: Write `tests/unit/editConditions.test.js`**

Mock world, modelled on the `beforeEach` of `tests/unit/editTokens.test.js` (no module mocks: the real `areaOf`,
`needOf`, `resolveDocument` and condition functions run): `stored` permissions all `ask`, read by `game.settings.get`;
`CONFIG.statusEffects` keyed configs `poisoned`, `prone`, `blinded`, `deafened` and `ZWID` (the id `zero\u200bwidth`
with a real U+200B, built in the test as `'zero' + String.fromCharCode(0x200b) + 'width'`);
`foundry.documents.Actor.prototype.toggleStatusEffect = coreToggle`, a `vi.fn` `function` that acts on `this` (on: push
`{ uuid: <actor uuid>.ActiveEffect.ON<id>, statuses: new Set([id]), active: true }` and return it, or return `true` when
already held; off: remove the effects whose statuses are exactly the id, returning `false` when it removed one, else
`undefined`; it keeps `statuses` in step), shared by every actor unless a test gives one its own (a game system's
toggle); `globalThis.fromUuid = vi.fn(async (uuid) => table.get(uuid) ?? null)`. Documents (16-character ids, `MOCK_`
names): world actors `Actor.ACTOR00000000002` (captain) and `Actor.ACTOR00000000004` (scout), `parent: null`, `pack:
null`; scene `Scene.SCENE00000000001`; an unlinked token `Scene.SCENE00000000001.Token.TOKEN00000000001` whose synthetic
actor has uuid `<token uuid>.Actor.ACTOR00000000001` and `parent` the token (also in the table under that uuid); a
linked token `...Token.TOKEN00000000003` whose `actor` is the captain; a token `...Token.TOKEN00000000006` with `actor:
null`; a compendium actor `Compendium.world.monsters.Actor.ACTOR00000000009` (`pack: 'world.monsters'`); in a compendium
scene (`pack: 'world.maps'`) a linked token whose `actor` is the captain and an unlinked token with its own synthetic
actor; `JournalEntry.JOURNAL000000001`;. No `canvas` global
exists, so the unlinked token's scene is one nobody views. `approval` is `createCallApproval({ connection, service,
written })` with `service.request` answering `{ answer: 'once', route: 'window' }` and `written` a `Set`.

Tests (name, then what it asserts; texts are exact):

| Test | Asserts |
|---|---|
| turns a condition on for a world actor with Foundry's toggle without asking | `editConditions({ actors: ['Actor.ACTOR00000000002'], conditions: { on: ['prone'] }, approval })` equals `{ changed: 1, [WRITTEN_UUIDS_KEY]: ['Actor.ACTOR00000000002.ActiveEffect.ONprone'] }`; `service.request` not called; `[...written]` equals that uuid |
| asks once for an off that deletes from several actors | captain and scout hold `poisoned`; off `poisoned` for both: `request` called once, `keys` `['world.change']`, `rows[0].count` 2; both lose the status |
| refuses an off that deletes under Always deny, naming the setting | `stored.worldChanges = 'deny'`: rejects `{ code: GATE_DENIED, message: permissionDenial('world', 'change') }`; `coreToggle` not called |
| asks nothing for an off under Always allow | `stored.worldChanges = 'allow'`: `request` not called; both lose the status |
| asks under mapChanges and worldChanges once for a token's actor and a world actor | actors `[unlinked token uuid, 'Actor.ACTOR00000000002']`, both holding `poisoned`, off: one request, `keys` `['maps.change', 'world.change']` |
| asks for an off and for an on that may replace under a game system's toggle | captain with its own `vi.fn` toggle: off `prone` (captain holds no prone) asks `['world.change']`; with a `poisoned` effect, on `prone` asks `['world.change']` (two calls, one request each) |
| repeats a turn-off until nothing more is deleted | captain's own toggle removes one `prone` copy per run (returns `false` while it removed one): two copies, toggle called 3 times, written list is the two copies' uuids, `changed` 1 |
| fails an actor whose condition a later condition of the call replaced | `stored.worldChanges = 'allow'`; captain's own toggle: on `prone` deletes the `poisoned` effect it created; on `['poisoned', 'prone']`: `changed` 0, `failed` 1, `failures` `[{ actor: 'Actor.ACTOR00000000002', code: 'WRITE_NOT_APPLIED', message: 'Condition poisoned was replaced by another condition of this call.' }]` |
| resolves a token uuid to its actor on a scene nobody views | on `prone` for the unlinked token uuid: written list `['Scene.SCENE00000000001.Token.TOKEN00000000001.Actor.ACTOR00000000001.ActiveEffect.ONprone']` |
| dedupes a linked token with its actor and reports the first entry's uuid | captain's own toggle answers `undefined` and adds nothing; actors `[linked token uuid, 'Actor.ACTOR00000000002']`, on `prone`: toggle called once; result `{ changed: 0, failed: 1, failures: [{ actor: 'Scene.SCENE00000000001.Token.TOKEN00000000003', code: 'WRITE_NOT_APPLIED', message: 'Foundry did not add condition prone.' }], [WRITTEN_UUIDS_KEY]: [] }` |
| dedupes an unlinked token with its synthetic actor's uuid | actors `[unlinked token uuid, its actor uuid]`, off `poisoned` held: one request whose `detail` starts `'edit_conditions: 1 actors'`; toggle called once |
| refuses before any write (`it.each`) | each row rejects with the code and exact message; `service.request` and every toggle not called. `'Actor.MISSING000000001'`: `DOC_NOT_FOUND` `"No document 'Actor.MISSING000000001'."`; `'JournalEntry.JOURNAL000000001'`: `ARGS_INVALID` `'JournalEntry.JOURNAL000000001 is a JournalEntry, not an Actor or a Token.'`; the compendium actor, the compendium-scene linked token and the compendium-scene unlinked token: `ARGS_INVALID` `'<its uuid> is in a compendium: put its actor in the world first with create_documents fromUuids, or place it with place_tokens.'`; `'Scene.SCENE00000000001.Token.TOKEN00000000006'`: `ARGS_INVALID` `'Token Scene.SCENE00000000001.Token.TOKEN00000000006 has no actor.'`; `conditions: { on: ['nosuch'] }`: `'No condition nosuch.'`; `conditions: {}` and `conditions: { on: [], off: [] }`: `'Give at least one condition in on or off.'` |
| names at most 3 ids per list in the detail, cleaned, then how many more | captain holds `prone`; on `[ZWID, 'poisoned', 'prone', 'blinded', 'deafened']`, off `['prone']`: `detail` equals `'edit_conditions: 1 actors; on: zero\\u200bwidth, poisoned, prone and 2 more; off: prone'` (the U+200B shown as its escape text); with ten configured 200-character ids in each list (the captain holding the first off id), the detail contains `' and 7 more'` twice and its length is at most `DETAIL_WARN_CHARS` |
| stops with APPROVAL_DENIED when cancelled between actors | captain's toggle aborts the call's `AbortController` and creates an effect; actors captain then scout: rejects `{ code: APPROVAL_DENIED }`; scout not toggled; `[...written]` is the captain's effect uuid |
| keys failures by actor, at most 10, with the true count and bounded messages | 12 world actors whose toggles throw `new Error('m'.repeat(300))`: `failed` 12, `failures` length 10, each with `Object.keys` `['actor', 'code', 'message']`, `code` `'OP_FAILED'`, `new TextEncoder().encode(message).length` at most 120 |
| dedupes the same uuid given twice | actors `['Actor.ACTOR00000000002', 'Actor.ACTOR00000000002']`, on `prone`: `coreToggle` called once, `changed` 1 |
| turns an id given in both lists on and then off | captain, `{ on: ['prone'], off: ['prone'] }` under Always allow: written list `['Actor.ACTOR00000000002.ActiveEffect.ONprone', 'Actor.ACTOR00000000002.ActiveEffect.ONprone']`, no `failures`, captain has no `prone` status |
| keeps the not-found text short for a huge uuid | `'Actor.' + 'X'.repeat(10000)`: `DOC_NOT_FOUND`, message UTF-8 length at most 80 |
| refuses a call whose last entry is bad before toggling the good ones | actors `['Actor.ACTOR00000000002', 'JournalEntry.JOURNAL000000001']`: `ARGS_INVALID`; `coreToggle` not called |

- [ ] **Step 2: Add the list and shape cases**

- `shippedScriptList.test.js`: `'edit_conditions'` joins the names (and the title) of the "mutating api scripts" case.
- `schemaStrict.test.js`: `'edit_conditions'` joins the `arrayContaining` of the uncapped-list case.
- `buildDefinitions.test.js`, new case "edit_conditions shares the conditions schema with edit_tokens":
  `expect(editConditionsDefinition.inputSchema.properties.conditions).toBe(CONDITION_CHANGES_SCHEMA)` and the same for
  `editTokensDefinition`;
  `toMatchObject({ name: 'edit_conditions', version: '1.0.0', requires: 'api', mutates: true, strictNested: true,
  result: { budgetBytes: 4000 } })`; `gate` and `destructive` undefined; `required` `['actors', 'conditions']`;
  `actors.minItems` 1 and `actors.maxItems` undefined; `reason.maxLength` 500; `openObjects(editConditionsDefinition
  .inputSchema, 'args')` (the file's helper) equals `[]`.
- `contextBudget.test.js`: `'edit_conditions'` after `'edit_tokens'` in the listed-size case near line 292 (and its
  title).
- `readTools.test.js`: `'edit_conditions'` joins the `readOnlyHint` false list.
- `writeLog.test.js`: an `it.each` row after `edit_tokens`: name `'edit_conditions'`, shown
  `{ changed: 1, failed: 1, failures: [{ actor: 'Actor.MOCKACTOR0000002', code: 'WRITE_NOT_APPLIED', message: 'Foundry
  did not add condition prone.' }] }`, written `['Actor.MOCKACTOR0000001.ActiveEffect.MOCKEFFECT000001']` (the case
  asserts the line's `uuids` equal the written list, so the failed actor is not logged).

- [ ] **Step 3: Run the new tests**

```bash
npx vitest run tests/unit/editConditions.test.js tests/unit/shippedScriptList.test.js tests/unit/schemaStrict.test.js tests/unit/buildDefinitions.test.js tests/unit/contextBudget.test.js tests/integration/readTools.test.js tests/integration/writeLog.test.js
npx eslint shared src tests
```
Expected: all pass; eslint exits 0.

- [ ] **Step 4: Show the new tests fail without the change**

`tests/unit/editConditions.test.js` imports a module absent at `BASE`, so it fails by import. For the rest, in Git Bash:

```bash
BASE=$(git log --format=%H -1 --grep="^feat: add edit_conditions")~1
git restore --source="$BASE" --worktree -- src/bridge/scripts/index.js src/bridge/scripts/buildDefinitions.js shared/schemaValidate.js
npx vitest run tests/unit/shippedScriptList.test.js tests/unit/schemaStrict.test.js tests/unit/buildDefinitions.test.js tests/integration/readTools.test.js
git restore --source=HEAD --worktree -- src/bridge/scripts/index.js src/bridge/scripts/buildDefinitions.js shared/schemaValidate.js
git status --short src shared
```
Expected: the new assertions of those four files fail; `git status` then shows no product file changed. Two new
assertions cannot fail this way, and the report says so: the `contextBudget` listed-size line reads the definitions
through the test fixture `scriptFixtures.js`, and the `writeLog` row pins sidecar behaviour (a key other than `uuid` is
not logged) that predates the tool; both stay as regression pins of the tool's result shape.

- [ ] **Step 5: Commit**

```bash
git add tests/unit/editConditions.test.js tests/unit/shippedScriptList.test.js tests/unit/schemaStrict.test.js tests/unit/buildDefinitions.test.js tests/unit/contextBudget.test.js tests/integration/readTools.test.js tests/integration/writeLog.test.js
git commit -m "test: cover edit_conditions" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 5: e2e cases on the live world

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build`,
`wiretap:wiretap-build-test`, `wiretap:wiretap-write-approval`.

The owner asked for the backlog closed and the module release ready; this task adds the live-world cases of
`edit_conditions` (spec `docs/specs/2026-12-20-wiretap-edit-conditions-design.md`, "Tests", e2e) to the existing spec,
and the tool to the agent-browser matrix, which fails for any listed tool it lacks. An unlinked token's actor shows
every effect of its base actor (read in source and live in an earlier reading), and the placed goblins are unlinked
tokens of the goblin world actor (`tests/e2e/buildScenes.js:43`), so the world-actor entries use a separate world actor,
never the goblin: otherwise the token actor's status would come from the world actor and the cases would prove nothing.

**Files:**
- Modify: `tests/e2e/buildScenes.js` (new helper), `tests/e2e/buildScenes.spec.js` (the tool-list check in `beforeAll`,
  three cases after the last test, the top comment), `tests/e2e/agentTools.spec.js` (one matrix entry after
  `edit_tokens`, near line 657)

**Interfaces:**
- Produces, in `tests/e2e/buildScenes.js`: `export async function createConditionActor(page): Promise<{ actorId: string,
  actorUuid: string }>` - creates a world actor named `Wiretap E2E Condition Target` of the first Actor subtype
  (`firstSubtype`) and records it with `recordDocument` and the file's `CREATED_BY`, as `createBuildScene` records the
  goblin.
- Consumes: `callText`, `callJson`, `setPermissions`, `WINDOW`, `APPROVE_ONCE`, `POLL_MS`, `statusId`, `made`,
  `groundIds` of `buildScenes.spec.js`.

- [ ] **Step 1: Write the cases**

`beforeAll` adds `'edit_conditions'` to the `arrayContaining` list and creates `target = await
createConditionActor(page)` after `createBuildScene`. A spec helper `readStatuses(uuids: string[]): Promise<boolean[]>`
reads in the page, per uuid, whether the actor holds `statusId` (a token uuid reads its `actor`). `tokenUuid` is
`Scene.<made.sceneId>.Token.<groundIds[0]>`. Each case first sets every write permission to `allow` and, in a `finally`,
turns `statusId` off for both actors under Always allow.

1. "turns a condition on and off for a world actor and a token's actor":
   `callJson('edit_conditions', { actors: [target.actorUuid, tokenUuid], conditions: { on: [statusId] } })` gives
   `changed` 2 and `readStatuses` `[true, true]`; the same with `off` gives `[false, false]`. Then an `on` naming only
   the token's actor by its own uuid (`<tokenUuid>.Actor.<actorId>`, `actorId` read in the page) gives `changed` 1 and
   `readStatuses([tokenUuid])` `[true]`.
2. "asks once for a world actor and a token's actor turning a condition off": `on` for both, assert `[true, true]`;
   `setPermissions(page, ['worldChanges', 'mapChanges'], 'ask')`; start the `off` call without awaiting; one window
   within `POLL_MS`; its rows name the world and the map area (read the rows' text as the window shows it); detail
   `edit_conditions: 2 actors; off: ${statusId}`; click Approve this request; the call is not an error and gives
   `changed` 2; no window afterwards; `[false, false]`.
3. "refuses the off under Always deny of world changes": the setup of case 2;
   `setPermissions(page, ['worldChanges'], 'deny')`; `callText` gives `isError` true and a text containing
   `GATE_DENIED`; `[true, true]`.

- [ ] **Step 2: Add the matrix entry**

In `agentTools.spec.js` after `edit_tokens`: name `'edit_conditions'`, budget `'ACK_BATCH_MAX_BYTES'`, args
`(s) => ({ actors: [`Scene.${s.scene.sceneId}.Token.${s.tokenIds[0]}`], conditions: { on: [s.statusId] } })`, verify
`changed` 1. Add `statusId` to the matrix state (its typedef and the setup that fills `s`), read as
`CONFIG.statusEffects[0].id` in the page. The token goes with the recorded scene at teardown.

- [ ] **Step 3: Run the specs**

Check the shared resource is free, then run `npx playwright test tests/e2e/buildScenes.spec.js
tests/e2e/agentTools.spec.js`. Expected: both pass. Then `npx eslint shared src tests` exits 0, and `dist/` is rebuilt
(Global Constraints) until `npm run check:release` passes.

- [ ] **Step 4: Commit**

```bash
git add tests/e2e/buildScenes.js tests/e2e/buildScenes.spec.js tests/e2e/agentTools.spec.js
git commit -m "test: cover edit_conditions on the live world" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

---

### Task 6: Documentation, skills and graph

**Agent:** `wiretap:wiretap-coder`. **Load first:** `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build`,
`wiretap:wiretap-scripts`, `wiretap:wiretap-write-approval`, `wiretap:wiretap-mcp-bridge`, `wiretap:wiretap-build-test`.

The owner asked for the backlog closed and the module release ready; this task brings the documents and the plugin
skills to the built state of `edit_conditions` (spec `docs/specs/2026-12-20-wiretap-edit-conditions-design.md`,
"Documentation"). Read the code for every claim; record only what you read or measured. `docs/PLAN.md` stays
forward-looking (no as-built notes, counts or dates); history goes to `docs/PROGRESS.md`; the current code goes to the
skills.

**Files:**
- Modify: `README.md` (the `readOnlyHint` false list near line 274; the scene-building paragraph near line 551, with a
  sentence for `edit_conditions` and its `failures` keyed `actor`; the tool name list near line 764; the permission text
  near line 1451, which names `edit_tokens` for the condition rule; the detail-line sentence near line 1461; the write
  log list near line 1511), `CHANGELOG.md` (one bullet at the end of the `## 0.0.2` section), `docs/PLAN.md` (an
  `edit_conditions(actors[], conditions, reason?)` row after the `edit_tokens` row of the tool table near line 309, and
  the tool named beside `edit_tokens` wherever PLAN.md lists the scene-building tools), `docs/TODO.md` (delete the
  condition toggle entry, lines 30-32), `docs/PROGRESS.md` (an entry dated from `date`: the tool, the shared condition
  code, the e2e cases, the listed size measured in Task 3), `.claude/CLAUDE.md` (the `wiretap:wiretap-build` owned-files
  line gains `conditions`, `conditionDefinitions`, `editConditions` and their tests; its scope gains `edit_conditions`);
  `docs/OPEN_BUGS.md` / `docs/CLOSED_BUGS.md` only for a bug found during this work.
- Modify (skills, under `~/.claude/plugins/local/personal-skills/wiretap/skills/`, not committed):
  `wiretap-build/SKILL.md` (files, the tool and its order, `planConditionNeeds` / `applyConditions`,
  `createSubjectFailures` and its key, the new tests, the e2e cases, the listed size), `wiretap-scripts/SKILL.md`
  (`SHIPPED_SCRIPTS`, `scriptCore`, `bindCore` eleven ops, the guide's line cap 87 as `shippedSkill.test.js` pins),
  `wiretap-write-approval/SKILL.md` (the action rule names `edit_conditions` beside `edit_tokens`, eleven ops, `addNeed`
  in `callApproval.js`, the detail users), `wiretap-mcp-bridge/SKILL.md` (the tool list in its description),
  `wiretap-codebase-core/SKILL.md` (the scene building row), and `wiretap-build-test/references/context-budget-test.md`
  only if it lists the fixtures by tool.
- Recycle (scratch): `tests/e2e/editConditionsReading.spec.js`, `tests/e2e/editConditionsRun.spec.js`. Leave the dumps
  under `debug/dumps/`: the owner has not seen them yet.

- [ ] **Step 1: Edit the repository documents, then commit**

Run `npx vitest run tests/unit/shippedSkill.test.js tests/unit/contextBudget.test.js`. Expected: pass.

```bash
git add README.md CHANGELOG.md docs/PLAN.md docs/TODO.md docs/PROGRESS.md .claude/CLAUDE.md
git commit -m "docs: document edit_conditions" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01GuTjnWMoGZ1pmZto7TwRum"
```

- [ ] **Step 2: Edit the skills, then measure every edited SKILL.md**

Run (PowerShell), for each: `(Get-Content -Raw <path>).Length`. Expected: each below 20000. A skill that would pass it
moves detail into a `references/` file with a one-line pointer (move, do not cut). Report the numbers.

- [ ] **Step 3: Recycle the scratch specs**

`trash` with forward-slash paths for the two scratch specs, then `Test-Path` false for each.

- [ ] **Step 4: Update the graph**

Run `graphify update .` from the repository root. Expected: exits 0.

- [ ] **Step 5: Report**

The files edited, the skill sizes, the graph result, the dump paths left for the owner, and any skill claim found wrong
and fixed.

---

## Model/Effort directives

Execution method: one at a time (superpowers:subagent-driven-development with dispatching-sdd-agents); loop owner mainline.

Implementers as named per task (`wiretap:foundry-module-dev` for Tasks 2 and 3, `wiretap:wiretap-coder` for Tasks 1 and
4 to 6); reviewers `wiretap:wiretap-spec-reviewer` then `wiretap:wiretap-code-reviewer`; final review
`sdd-final-reviewer`. Task 1 changes no tracked file: the controller checks its dump against the table of its Step 1 in
place of the review pair.

## Buddy-check directives

Tasks 2 and 3 touch the permission and approval path (the shared need planner, `addNeed` moved into
`src/bridge/approvals/callApproval.js`, and a new op that asks under the write permissions): each is a buddy-check task
with `wiretap:wiretap-spec-reviewer` and `wiretap:wiretap-code-reviewer` as the two reviewers, in place of its ordinary
review pair (pre-authorized by the owner for such tasks). Focus: `edit_conditions` never asks less than `edit_tokens`
would for the same actor and condition, or under another area; no condition is written without `toggleStatusEffect`; no
compendium entry reaches a world actor; `edit_tokens` returns, asks and writes exactly as before.
