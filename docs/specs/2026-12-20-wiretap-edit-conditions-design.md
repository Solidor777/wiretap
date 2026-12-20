# Edit conditions design

Date: 2026-12-20. Status: design, decided by the controller under the owner's delegation. Closes the condition toggle
entry of `docs/TODO.md`.

## Intent

Every Wiretap path that turns a condition on or off starts from a token on a scene: `edit_tokens` needs `scene` and
picks tokens, and `place_tokens` makes the token first. An agent cannot put Poisoned on an actor that has no token on
a scene: a player character not placed right now, a monster before it is placed, or a linked actor whose conditions
should follow it to every scene. The generic write tools are no substitute: creating an ActiveEffect with
`create_documents` skips `Actor#toggleStatusEffect`, the one place that knows Foundry's status-to-effect mapping and
that game systems replace to keep conditions as items or to make conditions exclude each other. `edit_conditions`
turns conditions on and off for actors named by uuid, through the same toggle code the token tools use.

## Goals

- An agent turns conditions on and off for one or more actors by uuid, with no scene and no token needed.
- A token's actor can be named too (by the token's uuid), so a token on any scene is reachable without `scene` and
  `level`.
- The behaviour matches `edit_tokens` exactly: the same condition check, the same toggle and repeat rules, the same
  write permissions and ask rule, one GM approval per call, the same failure and `writtenUuids` shape.
- One condition implementation serves both tools. `edit_tokens`'s result stays byte-identical.

## Non-goals

- No item use, rests or other system rules: Foundry core has none, so they belong in a system add-on.
- No `dryRun` (neither token tool has one).
- No change to `place_tokens`: it keeps its own rule (never asks) and its message naming `edit_tokens`, which stays
  true for a token that exists.
- No condition writes into compendium packs.
- No refactor of the other places that read a permission (`fog.js`, `approveChange.js`).

## Anti-goals (a failure even if it works)

- `edit_conditions` asks less than `edit_tokens` would for the same actor and condition, or asks under another area.
- A condition is written without `toggleStatusEffect`, so a game system's own condition rules are skipped.
- The extraction changes what `edit_tokens` returns, asks or writes in any case.

## Constraints

- Project rules: no backwards compatibility (nothing published), system agnostic (no game system named in code), result
  budgets, the context-budget test (`tests/unit/contextBudget.test.js`), the listed-size guideline (800 B warns),
  static imports only, no test code in the bundle.
- The shipped guide `skills/wiretap/SKILL.md` is at its line cap: 87 lines after trailing blank lines are trimmed, and
  `tests/unit/shippedSkill.test.js` allows at most 87 (measured: line count of the file and the test's
  `toBeLessThanOrEqual(87)`). A new tool must fold into existing lines.
- `shared/schemaValidate.js` is in `shared/`; the builder coordinates with any other work on that folder.

## Approaches considered

1. **A new shipped script `edit_conditions`, sharing the condition code with the token tools (chosen).** A small
   tool whose subject is an actor. The duplicated plan-and-write loop of `editTokens` moves into shared functions both
   tools call; the failure factory (renamed `createSubjectFailures`) gains a key-name parameter so this tool reports
   `actor` and `edit_tokens` keeps `token`.
2. **`actors` as a second selector in `edit_tokens`.** Rejected: `scene` is required and resolved before selection,
   so the op needs a second path anyway; every non-condition change (move, hidden, values, name, combat) would have to
   be refused with `actors`, a rule the schema cannot state; the listed definition, already 1,426 B and over the
   800 B guideline, grows; and the failure key and approval detail become mixed. It hides an actor tool inside a scene
   tool.
3. **A generic `edit_actors` with conditions as its first change kind.** Rejected: no second change kind exists in
   Foundry core that `update_documents` does not already cover, and system rules belong in add-ons.

## Design

### The tool

`edit_conditions`, definition `editConditionsDefinition`:

```
actors:     string[]  required, minItems 1. Uuids of Actor documents or of Token documents.
conditions: { on?: string[], off?: string[] }  required; the same schema object as edit_tokens' conditions.
reason:     string    maxLength REASON_MAX_CHARS; shown with the approval question.
```

- `version: '1.0.0'`, `requires: 'api'`, `mutates: true`, `strictNested: true`, no `gate` (the core op judges the
  write permissions, as for `edit_tokens`), result budget `ACK_BATCH_MAX_BYTES`, `destructive` left at the default
  (true): turning a condition off deletes effects.
- Lists: no `maxItems`, and `edit_conditions` joins `UNCAPPED_LIST_TOOLS` in `shared/schemaValidate.js`. The
  reason is the shared conditions schema: its `on` and `off` lists declare no `maxItems`, so the item guideline
  would warn on the tool whatever `actors` declares; a cap on `actors` alone would not remove the warning. The
  header of `conditionDefinitions.js` states this reason.
- Description (wording left to the builder, within the listed-size guideline): turn conditions on or off for actors,
  by actor or token uuid, with one GM approval.

### Order of a call (`editConditions` core op)

1. `checkReason(reason)`.
2. At least one id in `on` or `off`, else `ARGS_INVALID` ("Give at least one condition in on or off."). Every id
   passes `isCondition` (key lookup in `CONFIG.statusEffects`), else `ARGS_INVALID` "No condition <id>." (the
   `edit_tokens` text, id cleaned to 48 bytes).
3. Resolve every entry of `actors` with `resolveDocument({ uuid })` of `canonical.js` (it calls `fromUuid`; not
   found or malformed is `DOC_NOT_FOUND`). Then per resolved entry, in this order:
   - The entry itself (the Token or Actor `fromUuid` returned) has `pack` set: `ARGS_INVALID` "<uuid> is in a
     compendium: put its actor in the world first with create_documents fromUuids, or place it with place_tokens."
     The check runs on the entry before its actor is found, because a linked token's actor is a world actor:
     `TokenDocument#actor` returns `baseActor`, which is `game.actors.get(this.actorId)`
     (`client/documents/token.mjs:251,262-264`), so a linked token in a compendium scene would otherwise reach a world
     actor whose id happens to match. An unlinked token in a compendium scene gets this text too, not the no-actor
     text. `Document#pack` falls back to the parent's pack (`common/abstract/document.mjs:55-60`), so a token in a
     compendium scene has `pack` set.
   - An `Actor`: the actor itself.
   - A `Token` (`TokenDocument`): `token.actor`. A linked token gives its world actor; an unlinked token gives its
     synthetic actor (read: `TokenDocument#actor` returns `delta.syntheticActor` for an unlinked token,
     `client/documents/token.mjs:250-253`). A lazy delta returns null only while
     `TokenDocument._preventActorDeltaAccess` is true (`token.mjs:252`), and `client/game.mjs:929` sets it to false
     once the world documents are initialized; after that, reading `token.actor` builds the synthetic actor even on a
     scene nobody views. So after `ready` a null actor means the base actor is gone: `ARGS_INVALID` "Token <uuid>
     has no actor."
   - Any other class: `ARGS_INVALID` "<uuid> is a <documentName>, not an Actor or a Token."
   Each entry is named from here on by the canonical `uuid` of the resolved entry (`token.uuid` for a Token entry,
   `actor.uuid` for an Actor entry), never by the text given. That text is untrusted and unbounded (`actors` items
   have no `maxLength`), and it need not be the document's uuid (an unlinked token's synthetic actor and its token
   name one actor). Foundry's own uuid is bounded and the agent still recognizes it. A uuid with an extra trailing
   segment does not resolve to the actor in Foundry 14.370 (measured live), so it is refused as not found.
   Every entry is resolved and checked before anything is asked or written; one bad entry refuses the call.
4. Dedupe by actor identity: two uuids can name the same document (an actor's uuid and the uuid of one of its linked
   tokens, or an unlinked token's uuid and its synthetic actor's uuid). The canonical uuid of the first entry that named
   an actor is the one its failures report.
5. One `approveWrite(approval, { dryRun: false, reason, detail }, prepare)`, where `prepare` runs the shared need
   planner (below) over the actors. Detail line: `edit_conditions: <n> actors; on: <ids>; off: <ids>`, a part left out
   when its list is empty. The detail is shown whole as plain text (`callApproval.js`, `ApprovalRequest.detail`),
   the lists are uncapped and a system's status keys are arbitrary strings, so each list names at most 3 ids, each
   cleaned with `cleanForApproval` (`shared/logText.js`) to 48 bytes, joined by ", ", then "and <N> more". The
   detail then stays under `DETAIL_WARN_CHARS` (500) for any input. `edit_tokens` names only change kinds in its
   detail (`tokenEdits.js:548`), so it has no such list.
6. The shared writer: on for every id and actor, then the replaced check, then off for every id and actor, with
   `approval.stopIfCancelled()` before each toggle (and between the repeats of a turn-off).
7. Result `{ changed, failed?, failures?, writtenUuids }`.

### Permissions (identical to `edit_tokens`)

- The area of each actor is `areaOf(actor)`: a world actor is `world` (`worldChanges`); an unlinked token's actor
  has the token and scene in its parent chain, so it is `maps` (`mapChanges`).
- A `change` need in that area is added only for an `off` id the toggle may delete from (`mayRemoveCondition`) or
  an `on` id that may replace another condition (`mayReplaceCondition`). Always deny of that setting is `GATE_DENIED`
  naming it; Ask adds the need, so one window covers the whole call; Always allow adds none.
- A plain `on` on an actor whose toggle is Foundry's own never asks: it only creates, and creating never asks.
- Same known limit as `edit_tokens`: a game system's override or a module hook can write anything inside the toggle.

### Result

- `changed`: actors with no failure (actors after dedupe, minus failed).
- `failures`: the first 10, each `{ actor: <canonical uuid>, code, message }`, message at most 120 UTF-8 bytes; `failed`
  carries the true count. Texts are those of `edit_tokens`: "Foundry did not add condition <id>." and "Foundry did not
  delete the effect of condition <id>." (`WRITE_NOT_APPLIED`), "Condition <id> was replaced by another condition of
  this call.", and a throw recorded with its code (`OP_FAILED` when not a `ScriptError`); the rest of the call goes on.
- `writtenUuids` (`WRITTEN_UUIDS_KEY`): each effect or item a turn-on created or deleted, then each one a turn-off
  deleted, in write order. Each write also goes to `approval.recordWritten`. The sidecar's write log lists the field
  and removes it before the agent sees the result, as for the token tools.

### Shared code (files touched)

- `src/bridge/scripts/tokenConditions.js`: unchanged functions keep taking a subject shaped `{ id, actor }`; they read
  only `.actor` and `.id` (read: the whole file). Token callers pass the token; `edit_conditions` passes
  `{ id: <canonical uuid>, actor }`, so `createConditionRecord().replaced()` reports the same name as the failures.
  Rename the JSDoc parameter to `subject` and its type to `ConditionSubject`. Add:
  - `planConditionNeeds(needs, subjects, conditions, addNeed)`: the two need loops now at
    `tokenEdits.js:583-595`, unchanged in order and rule, including the null-actor guard: a subject whose `actor` is
    null adds no need (`token.actor &&` at `tokenEdits.js:584,591`), and its toggle later fails as that subject's
    failure. `edit_tokens` keeps this; for `edit_conditions` it never fires, because step 3 refuses null actors.
  - `applyConditions({ subjects, conditions, approval, note, failures })`: the write loops now at
    `tokenEdits.js:659-693` (on, replaced, off), unchanged in order, texts and cancel checks.
- `addNeed` (private in `tokenEdits.js:455-466`) moves to `src/bridge/approvals/callApproval.js` as an export,
  beside `readPermission` and `approveWrite`; `editTokens` keeps using it for combatant deletes. No cycle results:
  `callApproval.js` already imports `needs.js` (line 12), `needs.js` imports only `$shared/*` and
  `writeAreas.js`, and `needOf` (`needs.js`) and `permissionDenial` (`shared/writePermissions.js`) are already
  exported.
- `src/bridge/scripts/tokenFailures.js`: the factory is renamed `createSubjectFailures(key = 'token')`, since it now
  serves actors too; its callers (`tokenEdits.js`, `tokens.js`) use the new name. Each failure object is
  `{ [key]: id, code, message }` with `key` first, so `edit_tokens` and `place_tokens` output is byte-identical.
  The typedef names the key as a parameter.
- `src/bridge/scripts/tokenEdits.js`: calls the two shared functions; nothing else changes.
- New `src/bridge/scripts/conditions.js`: the core op `editConditions({ actors, conditions, reason, approval })` and
  its result typedef.
- New `src/bridge/scripts/editConditions.js`: the thin handler `editConditionsHandler(args, ctx)` returning
  `ctx.core.editConditions(args)`.
- New `src/bridge/scripts/conditionDefinitions.js` (relative imports only, so `tsx` loads it for the size
  measurement): `editConditionsDefinition` and the exported conditions object schema (`CONDITION_CHANGES_SCHEMA`),
  which `buildDefinitions.js` imports for `edit_tokens` so both tools share one object and `edit_tokens`' listed
  schema does not change.
- `src/bridge/scripts/core.js`: `editConditions` in `scriptCore`, its type, and `bound(editConditions)` in
  `bindCore`; the comment's "ten approval-taking" becomes eleven (`editConditions` asks).
- `src/bridge/scripts/index.js`: the entry in `SHIPPED_SCRIPTS` after `edit_tokens`.
- `shared/schemaValidate.js`: `edit_conditions` in `UNCAPPED_LIST_TOOLS`.

## Tests

Facts the tests rest on, and the first build step, before any test is written:

- Inferred: `fromUuid` of an unlinked token's actor uuid returns the same object as `token.actor`. The synthetic
  actor's id is the token's `actorId` (`ActorDelta#_initialize` rebuilds it when they differ,
  `client/documents/actor-delta.mjs:28`), and its uuid is built from its parent token
  (`common/abstract/document.mjs:321-328`, `buildUuid({ id, documentName, parent, pack })`), so it reads
  `Scene.<s>.Token.<t>.Actor.<actorId>`. `fromUuid` resolves the last pair with `getEmbeddedDocument('Actor', actorId)`,
  which reads `getEmbeddedCollection('Actor')` (`common/abstract/document.mjs:842-845`); for a token that puts
  `token.actor` into `token.actors` under `actorId` (`client/documents/token.mjs:1631-1636`). So dedupe by identity
  covers this pair too. e2e case 1 confirms it live with that uuid form.
- Read: the write log never counts a failure keyed `actor` as a written document. Its collector reads only strings
  under a `uuid` key, the first item of each `rows` entry, a `changed` array and `WRITTEN_UUIDS_KEY`
  (`server/writeLog.ts:11-12` and the collector's comment at `:128-130`). The integration case below still proves
  that `writtenUuids` is listed and stripped.
- Record the end-to-end run (a world actor on, a token actor off, one Ask window) and show it before writing tests.

Unit (`tests/unit/editConditions.test.js`, new, over the core op with the existing mock world):

- World actor on with Foundry's toggle: no ask under Ask; effect uuid in `writtenUuids`.
- Off with a deletion under Ask: one window for several actors; under Always deny `GATE_DENIED` naming the setting;
  under Always allow no window.
- World actor and unlinked token actor in one call: needs under `worldChanges` and `mapChanges`, asked once.
- Override toggle (the mock pattern of `tokenConditions.test.js`): asks for off and for an `on` that may replace.
- Repeat-until-gone off; a condition replaced by a later one of the call fails its actor.
- Token uuid resolves to `token.actor`, also for a token on a scene that is not viewed (the mock models a non-null
  actor); linked token and its actor deduped to one subject, failures keyed by the first entry's canonical uuid.
- A uuid with an extra trailing segment is refused as not found.
- Refusals before any write: not found, non-Actor class, compendium actor, a linked token in a compendium scene and an
  unlinked token in a compendium scene (both get the compendium text), token with no actor, unknown condition, no
  condition at all.
- Many `on` and `off` ids: the detail names 3 per list, cleaned, then "and <N> more", and stays under
  `DETAIL_WARN_CHARS`.
- Cancel between actors stops with `APPROVAL_DENIED`; `recordWritten` received the earlier writes.
- Failure objects keyed `actor`, at most 10, messages bounded.

Before the extraction, `editTokens.test.js` gains one case for a selected token whose actor is null (no need added
under Ask, the token reported as a failure, the others written), since no case covers the null-actor guard now. A new
`tests/unit/tokenFailures.test.js` checks the factory's key order with `Object.keys`: with the default the first key
is `token`, with `'actor'` it is `actor` (the byte-identity claim needs key order, which deep-equal does not check).

Existing suites: `editTokens.test.js` and `tokenConditions.test.js` stay green otherwise unchanged (the regression for
the extraction and the `token` key); `buildDefinitions.test.js` (or a new `conditionDefinitions` case in it),
`shippedScriptList.test.js` (pin `requires: 'api'`, `mutates: true`), `schemaStrict.test.js` and
`schemaValidate.test.js` lists, `contextBudget.test.js` with a listed-size and result entry in
`contextBudgetHarness.js` (an ack with 10 failures, like `edit_tokens`'), `shippedSkill.test.js`. Integration:
add the name to `tests/integration/readTools.test.js` and `writeLog.test.js` tool lists; the write log case checks
the line lists `writtenUuids` and not the failed actors. The builder greps `tests/` for `edit_tokens` to find any
other list of shipped or mutating tools.

e2e: additions to `tests/e2e/buildScenes.spec.js`, no new spec. `edit_conditions` joins the tool-list check in
`beforeAll`. Cases, reusing its scene, its placed goblins and `statusId`, plus a separate world actor, the condition
target ("Wiretap E2E Condition Target", which no token is made from):

1. Under Always allow: `statusId` on for the condition target and, in the same call, for one placed goblin token by
   token uuid. The goblin world actor cannot be the world actor here: an unlinked token's actor shows every effect of
   its base actor, so a status on the goblin actor would show on the token's actor too. Both actors hold the status;
   then off for both, and the status is gone. A second call names the token's actor by its own uuid
   (`Scene.<s>.Token.<t>.Actor.<actorId>`), confirming the inferred uuid path live.
2. Setup under Always allow: `statusId` on for the world actor and a token's actor, and the test asserts both hold it.
   Then under Ask: an off for both opens one window whose rows show the world and map areas and whose detail line is
   `edit_conditions: 2 actors; off: <statusId>`; approve once, no second window. Without the setup nothing would be
   deleted, so no need would be added and no window would open.
3. The same setup and assertion, then under Always deny of the world change setting: the same off is `GATE_DENIED`,
   and both actors still hold the status.

The placed goblins are unlinked (`tests/e2e/buildScenes.js:42`, `prototypeToken: { actorLink: false }`), so a
token's actor is a map-area actor. The builder restores the actors' statuses and the permission settings as the
spec's other cases do. Game-system overrides stay unit-tested only: test-titan runs no system that replaces the toggle
(inferred from the system-agnostic test world).

## Documentation

- `README.md`: the tool lists, the permission text that names `edit_tokens` for the turn-off rule, and the read-only
  hint lines.
- `CHANGELOG.md`: the new tool.
- `skills/wiretap/SKILL.md`: fold `mcp__wiretap__edit_conditions` into the existing `edit_tokens` lines and the "may
  ask" list without adding a line (cap 87); `skills/wiretap/reference.md`: a full entry.
- `docs/TODO.md`: delete the condition toggle entry. `docs/PROGRESS.md`: record the work.
- Plugin skills to the built state: `wiretap-build` (files, the tool, the shared condition functions, the failure key),
  `wiretap-scripts` (`SHIPPED_SCRIPTS`, `bindCore` eleven), `wiretap-write-approval` (the action rule sentence and
  the op count), `wiretap-mcp-bridge` (tool list), `wiretap-codebase-core` (the scene building paths row), and the
  `wiretap-build` owned-files line in `.claude/CLAUDE.md`.

## Left to the builder

- The description text, within the listed-size guideline; measure with `npx tsx tests/measure/measureContext.mjs`.
- Exact names of the two shared functions and their parameter object.
- The exact wording of the new refusal texts, following the existing short-sentence style.
