/**
 * The core op `placeTokens`: groups of actor tokens placed on a scene level, spread around a point to reachable free
 * spaces or set at exact points, hidden or not, with conditions, starting values on unlinked tokens, a name pattern and
 * the scene combat. Every argument of a call is checked and the agent's values judged by the write guard before any
 * write; every compendium actor of the call with no world copy is judged as a `create_documents` `fromUuids` copy
 * before any of them is imported, and the token data built from the world actors is judged by the write guard's create
 * path before one `createEmbeddedDocuments` call writes every token. A create is never judged by the write
 * permissions, so nothing is asked; a condition that may take another one from a linked token's actor is left off
 * unless the actor's change permission is Always allow. A cancelled call stops right before each write. No call rolls
 * initiative or starts a combat.
 */

import { groupWrites } from '$shared/docPath.js';
import { WRITTEN_UUIDS_KEY } from '$shared/protocol.js';
import { readPermission } from '~/bridge/approvals/callApproval.js';
import { areaOf } from '~/bridge/approvals/writeAreas.js';
import { addToCombat } from '~/bridge/scripts/combat.js';
import { SPREAD_RINGS_MAX, spreadPositions } from '~/bridge/scripts/placement.js';
import { ScriptError } from '~/bridge/scripts/registry.js';
import {
   addCondition,
   createConditionRecord,
   isCondition,
   mayReplaceCondition,
} from '~/bridge/scripts/tokenConditions.js';
import { createSubjectFailures, NOT_IN_COMBAT } from '~/bridge/scripts/tokenFailures.js';
import { parseJson } from '~/bridge/scripts/writeArgs.js';
import { copyDataFromUuids } from '~/bridge/scripts/writeCopy.js';
import { guardWrite } from '~/bridge/scripts/writeGuard.js';
import { foldListPaths } from '~/bridge/scripts/writePaths.js';
import { createDocuments } from '~/bridge/scripts/writes.js';
import { onLevel } from '~/bridge/view/numbers.js';
import { resolveTarget } from '~/bridge/view/target.js';
import { viewNumbers } from '~/bridge/view/viewCore.js';

/**
 * @typedef {object} TokenGroup
 * @property {string} actor - The uuid of a world or compendium actor.
 * @property {number} [count] - How many tokens the group places; the number of `positions`, else 1.
 * @property {{ x: number, y: number }} [at] - The scene point the tokens spread around.
 * @property {Array<{ x: number, y: number }>} [positions] - The exact top-left points of the tokens.
 * @property {boolean} [hidden] - Whether the tokens are hidden until revealed.
 * @property {string[]} [conditions] - The status effect ids turned on for every token.
 * @property {Array<{ path: string, value: string }>} [values] - Starting values of the unlinked tokens: an actor data
 * path and its JSON text value, written into each token's delta.
 * @property {string} [name] - The token name; `{n}` is replaced by 1 to `count` within the group.
 * @property {boolean} [combat] - Whether the tokens join the scene combat.
 */

/**
 * @typedef {object} PlacedGroup
 * @property {number} placed - How many tokens the group placed.
 * @property {Array<{ id: string, label: string }>} tokens - Each placed token's id and view number.
 * @property {number} [skipped] - How many tokens found no space; only when the group placed fewer than `count`.
 * @property {string} [reason] - Why tokens were skipped; only with `skipped`.
 */

/**
 * @typedef {object} PlaceTokensResult
 * @property {PlacedGroup[]} groups - One entry per group, in argument order.
 * @property {number} [failed] - How many placed tokens miss a condition or their combatant; only when any does.
 * @property {import('~/bridge/scripts/tokenFailures.js').SubjectFailure[]} [failures] - The first 10 of them; only when
 * any placed token failed.
 * @property {string[]} writtenUuids - Under `WRITTEN_UUIDS_KEY`: the uuids of every document the call wrote, in write
 * order (an imported actor, the tokens, the condition effects created or deleted, the combatants added). Only the write
 * log reads it; the sidecar removes it before the agent sees the result.
 */

/**
 * @typedef {object} CheckedGroup
 * @property {TokenGroup} group - The group's arguments.
 * @property {number} count - How many tokens the group places.
 * @property {Array<{ path: string, value: unknown }>} values - The parsed values.
 * @property {boolean} [fromPack] - Whether the group names a compendium actor.
 */

/**
 * Resolve an actor uuid to the actor document it names, world or compendium.
 * @param {string} uuid - The uuid of a world or compendium actor.
 * @returns {Promise<object>} The Actor document.
 * @throws {ScriptError} DOC_NOT_FOUND when the uuid names no Actor.
 */
async function sourceActor(uuid) {
   /** @type {object | null} The document the uuid names. */
   const document = await fromUuid(uuid);
   if (document?.documentName !== 'Actor') {
      throw new ScriptError('DOC_NOT_FOUND', `No Actor ${uuid}.`);
   }
   return document;
}

/**
 * Find the world actor imported from a compendium actor: the first whose `_stats.compendiumSource` names it, which
 * `WorldCollection#fromCompendium` sets on an import (`client/documents/abstract/world-collection.mjs:115`).
 * @param {object} actor - The compendium Actor document.
 * @returns {object | undefined} The imported world actor, or undefined when there is none.
 */
function importedCopyOf(actor) {
   return game.actors.find((candidate) => candidate._stats?.compendiumSource === actor.uuid);
}

/**
 * Judge a compendium actor exactly as `create_documents` judges a `fromUuids` copy of it: `copyDataFromUuids` builds
 * the copy and a dry run of `createDocuments` runs the write guard and Foundry validation on it. Nothing is written.
 * @param {object} actor - The compendium Actor document.
 * @returns {Promise<void>}
 * @throws {ScriptError} The code of the copy check (GATE_DENIED, VALIDATION_FAILED and the others `create_documents`
 * gives a `fromUuids` copy) when it refuses the actor.
 */
async function judgeImport(actor) {
   await createDocuments({
      documentName: 'Actor',
      data: await copyDataFromUuids({
         documentName: 'Actor',
         fromUuids: [actor.uuid],
      }),
      dryRun: true,
   });
}

/**
 * Resolve an actor uuid to a world actor. A world actor is itself. A compendium actor is the world actor imported from
 * it (`importedCopyOf`), else a new import at the world root (`client/documents/abstract/world-collection.mjs:80`).
 * The caller judges every compendium actor of its call with `judgeImport` before it calls this for any of them, so a
 * refusal imports nothing. The import is a write, so the call's approval is checked for a cancel after the actor is
 * fetched, right before `importFromCompendium`: a cancel that lands during the fetch imports nothing.
 * @param {string} uuid - The uuid of a world or compendium actor.
 * @param {import('~/bridge/approvals/callApproval.js').CallApproval} [approval] - The call's approval, checked for a
 * cancel before an import.
 * @param {(uuids: string[]) => void} [note] - Receives the uuid of the world actor when this call imports it.
 * @returns {Promise<object>} The world Actor document.
 * @throws {ScriptError} DOC_NOT_FOUND when the uuid names no Actor, or APPROVAL_DENIED when the call is cancelled
 * before an import.
 */
export async function worldActorFor(uuid, approval, note) {
   /** @type {object} The actor the uuid names. */
   const actor = await sourceActor(uuid);
   if (!actor.pack) {
      return actor;
   }
   /** @type {object | undefined} The world actor already imported from the compendium actor. */
   const imported = importedCopyOf(actor);
   if (imported) {
      return imported;
   }
   approval?.stopIfCancelled();
   /** @type {object} The world actor the import creates. */
   const created = await game.actors.importFromCompendium(
      game.packs.get(actor.pack),
      actor.id,
      {},
      { clearFolder: true },
   );
   note?.([created.uuid]);
   return created;
}

/**
 * Check one group's arguments and parse its values. The value paths follow the path rules of `update_documents`
 * (`groupWrites` of `shared/docPath.js`), read relative to the token's actor data.
 * @param {TokenGroup} group - The group's arguments.
 * @param {number} index - The group's index, for error texts.
 * @returns {CheckedGroup} The group with its token count and parsed values.
 * @throws {ScriptError} ARGS_INVALID, or a `PATH_*` code of the path rules.
 */
function checkGroup(group, index) {
   if (group.at !== undefined && group.positions !== undefined) {
      throw new ScriptError('ARGS_INVALID', 'at and positions exclude each other.');
   }
   if (group.at === undefined && group.positions === undefined) {
      throw new ScriptError('ARGS_INVALID', `groups[${index}] needs at or positions.`);
   }
   /** @type {number} How many tokens the group places. */
   const count = group.count ?? group.positions?.length ?? 1;
   if (group.positions !== undefined && group.positions.length !== count) {
      throw new ScriptError(
         'ARGS_INVALID',
         `groups[${index}] has ${group.positions.length} positions for count ${count}.`,
      );
   }
   for (const id of group.conditions ?? []) {
      if (!isCondition(id)) {
         throw new ScriptError('ARGS_INVALID', `groups[${index}]: no condition ${id}.`);
      }
   }
   /** @type {Array<{ path: string, value: unknown }>} The parsed values. */
   const values = (group.values ?? []).map((entry, valueIndex) => ({
      path: entry.path,
      value: parseJson(entry.value, `groups[${index}].values[${valueIndex}].value`),
   }));
   if (values.length > 0) {
      /** @type {ReturnType<typeof groupWrites>} The path rules' verdict on the values. */
      const grouped = groupWrites(values, []);
      if (!grouped.ok) {
         throw new ScriptError(grouped.error.code, grouped.error.message, { limit: grouped.error.limit });
      }
   }
   return {
      group,
      count,
      values,
   };
}

/**
 * Build the delta object of a group's values: each value set at its path.
 * @param {Array<{ path: string, value: unknown }>} values - The parsed values.
 * @returns {Record<string, unknown>} The delta data.
 */
function deltaOf(values) {
   /** @type {Record<string, unknown>} The delta data. */
   const delta = {};
   for (const entry of values) {
      foundry.utils.setProperty(delta, entry.path, entry.value);
   }
   return delta;
}

/**
 * Place groups of actor tokens on a scene level in one create. Spread groups take the nearest free spaces reachable
 * from `at` (`spreadPositions`), counting the tokens on the level and those placed by earlier groups of the call as
 * occupied; a group that finds fewer spaces than `count` places the rest and reports the skipped number. Each
 * token's data comes from `Actor#getTokenDocument` with the scene passed as parent, because the agent browser has no
 * `canvas.scene` (`client/documents/actor.mjs:332-335`). Conditions are turned on with `Actor#toggleStatusEffect`
 * (`client/documents/actor.mjs:542`) after the create, and the tokens of groups that set `combat` are added to the
 * scene combat. The call's approval is checked right before each compendium actor import, the create, each condition
 * write and the combat write, so a cancelled call writes nothing more. The uuid of every document written goes into
 * the result's written-uuids list (`WRITTEN_UUIDS_KEY`) for the write log. A token whose condition (`addCondition`) or
 * combatant Foundry did not add stays placed and is listed in `failures` with `WRITE_NOT_APPLIED`.
 * @param {object} params - What to place.
 * @param {string} params.scene - The world scene id.
 * @param {string} [params.level] - The level id; the scene's initial level by default.
 * @param {TokenGroup[]} params.groups - The token groups.
 * @param {import('~/bridge/approvals/callApproval.js').CallApproval} [params.approval] - The call's approval, checked
 * for a cancel before each write.
 * @returns {Promise<PlaceTokensResult>} Each group's placed tokens.
 * @throws {ScriptError} SCENE_NOT_FOUND, LEVEL_NOT_FOUND, ARGS_INVALID, DOC_NOT_FOUND, GATE_DENIED, STATS_READ_ONLY or
 * a `PATH_*` code, or APPROVAL_DENIED when the call is cancelled.
 */
export async function placeTokens({ scene, level, groups, approval }) {
   /** @type {import('~/bridge/view/target.js').ViewTarget} The scene and level the tokens go on. */
   const target = resolveTarget({
      scene,
      level,
   });
   /** @type {CheckedGroup[]} The checked groups, in argument order. */
   const checked = groups.map(checkGroup);
   /** @type {Map<string, object>} The compendium actors of the call with no world copy, by uuid. */
   const toImport = new Map();
   for (const entry of checked) {
      /** @type {object} The actor the group names, before any import. */
      const actor = await sourceActor(entry.group.actor);
      entry.fromPack = Boolean(actor.pack);
      if (actor.pack && !importedCopyOf(actor)) {
         toImport.set(actor.uuid, actor);
      }
      if (entry.values.length === 0) {
         continue;
      }
      if (actor.prototypeToken.actorLink) {
         throw new ScriptError(
            'ARGS_INVALID',
            `The tokens of ${actor.uuid} are linked, so their values are the actor's: `
               + 'change them with update_documents.',
         );
      }
      // A value that goes into a list of the actor becomes the whole list: the delta replaces the actor's list. The
      // token is built from the world copy of a compendium actor when there is one, so the list is read from it.
      entry.values = Object.entries(foldListPaths(importedCopyOf(actor) ?? actor, Object.fromEntries(
         entry.values.map((value) => [
            value.path,
            value.value,
         ]),
      )).changes).map(([path, value]) => ({
         path,
         value,
      }));
      guardWrite({
         documentName: 'Token',
         action: 'create',
         values: [{ delta: deltaOf(entry.values) }],
         agentData: true,
      });
   }
   // Every compendium actor of the call is judged before any is imported, so a refusal of one copies none.
   for (const actor of toImport.values()) {
      await judgeImport(actor);
   }
   /** @type {Map<string, Promise<object>>} The world actor of each actor uuid, resolved once per call. */
   const worldActors = new Map();
   /** @type {Map<string, number>} The shape Foundry gives a new token of each actor uuid on this scene. */
   const shapes = new Map();
   /** @type {string[]} The uuids of the documents the call writes, in write order, for the write log. */
   const written = [];
   /**
    * Note documents the call wrote: in its result's list, and in the call's record, which names them when it fails.
    * @param {string[]} uuids - The uuids of the documents.
    * @returns {void}
    */
   const note = (uuids) => {
      written.push(...uuids);
      approval?.recordWritten(uuids);
   };
   /** @type {object} The Scene document the tokens are created in. */
   const sceneDocument = target.scene;
   /** @type {import('~/bridge/scripts/placement.js').TokenBox[]} The level's tokens, sized in grid spaces. */
   const occupied = sceneDocument.tokens
      .filter((token) => onLevel(token, 'tokens', target.level, sceneDocument))
      .map((token) => ({
         x: token.x,
         y: token.y,
         width: token.width,
         height: token.height,
         shape: token.shape,
      }));
   /** @type {object[]} The scene's walls, as the spread reads them. */
   const walls = sceneDocument.walls.map((wall) => ({
      c: wall.c,
      move: wall.move,
      door: wall.door,
      ds: wall.ds,
      dir: wall.dir,
      levels: wall.levels,
   }));
   /** @type {Record<string, unknown>[]} The data of every token of the call. */
   const data = [];
   /** @type {Array<{ ids: string[], skipped: number, tokens?: object[] }>} Each group's token ids and skipped count. */
   const planned = [];
   for (const entry of checked) {
      if (!worldActors.has(entry.group.actor)) {
         // A cancelled call stops before the actor is resolved; `worldActorFor` checks again after the fetch, right
         // before an import, because the cancel can land while the actor is fetched.
         approval?.stopIfCancelled();
         worldActors.set(entry.group.actor, worldActorFor(entry.group.actor, approval, note));
      }
      /** @type {object} The world actor the tokens come from. */
      const actor = await worldActors.get(entry.group.actor);
      if (!shapes.has(entry.group.actor)) {
         // A prototype token has no shape (`common/data/data.mjs:614-616`), so Foundry gives a new token one when it
         // builds the document: an ellipse on a hex grid, else a rectangle (`BaseToken#_initializeSource`,
         // `common/documents/token.mjs:231-233`). A token document built with the scene as parent reads that shape
         // from Foundry itself, so the planned spaces match the spaces the created token covers.
         shapes.set(
            entry.group.actor,
            (await actor.getTokenDocument({ level: target.level.id }, { parent: sceneDocument })).shape,
         );
      }
      /** @type {import('~/bridge/scripts/placement.js').TokenSize} The token size in grid spaces and its shape. */
      const size = {
         width: actor.prototypeToken.width,
         height: actor.prototypeToken.height,
         shape: shapes.get(entry.group.actor),
      };
      /** @type {{ positions: Array<{ x: number, y: number }>, skipped: number }} The token positions. */
      const spread = entry.group.positions === undefined
         ? spreadPositions({
            grid: sceneDocument.grid,
            sceneRect: {
               x: target.rect.sceneX,
               y: target.rect.sceneY,
               width: target.rect.sceneWidth,
               height: target.rect.sceneHeight,
            },
            at: entry.group.at,
            count: entry.count,
            size,
            occupied: [...occupied],
            walls,
            levelId: target.level.id,
         })
         : {
            positions: entry.group.positions,
            skipped: 0,
         };
      /** @type {string[]} The ids the group's tokens are created with. */
      const ids = [];
      for (const [index, position] of spread.positions.entries()) {
         /** @type {Record<string, unknown>} The token fields the call sets. */
         const fields = {
            x: position.x,
            y: position.y,
            level: target.level.id,
            hidden: entry.group.hidden === true,
         };
         if (entry.group.name !== undefined) {
            fields.name = entry.group.name.replaceAll('{n}', String(index + 1));
         }
         /** @type {Record<string, unknown>} The data of this token, values written into its delta. */
         const tokenData = (await actor.getTokenDocument(fields, { parent: sceneDocument })).toObject();
         // A new token has no delta source, so its data gives delta: null (common/documents/token.mjs:952), and
         // setProperty keeps a null step instead of making an object (common/utils/helpers.mjs:861-864).
         tokenData.delta ??= {};
         for (const value of entry.values) {
            foundry.utils.setProperty(tokenData, `delta.${value.path}`, value.value);
         }
         // Foundry answers a create in the order its new ids resolve, not the request's, so each token is sent with
         // its own id under keepId and matched by it (see runCreate in writes.js).
         tokenData._id = foundry.utils.randomID();
         ids.push(tokenData._id);
         data.push(tokenData);
         occupied.push({
            x: position.x,
            y: position.y,
            ...size,
         });
      }
      planned.push({
         ids,
         skipped: spread.skipped,
      });
   }
   try {
      guardWrite({
         documentName: 'Token',
         action: 'create',
         values: data,
      });
   } catch (error) {
      if (!(error instanceof ScriptError) || !checked.some((entry) => entry.fromPack)) {
         throw error;
      }
      // The import is not undone: the world copy is the one a later call finds again by its compendium source.
      throw new ScriptError(
         error.code,
         `No token was placed; the imported compendium actor stays in the world. ${error.message}`,
      );
   }
   approval?.stopIfCancelled();
   /** @type {object[]} The created tokens. */
   const created = await sceneDocument.createEmbeddedDocuments('Token', data, { keepId: true });
   note(created.map((token) => token.uuid));
   /** @type {Map<string, object>} The created tokens by the id they were sent with. */
   const byId = new Map(created.map((token) => [
      token._id,
      token,
   ]));
   /** @type {import('~/bridge/scripts/tokenFailures.js').SubjectFailures} The first failure of each placed token. */
   const failures = createSubjectFailures();
   /**
    * The conditions left off a linked token, by token id: each may take away a condition its world actor had before
    * the call, which this op cannot ask about. An unlinked token's conditions are its own, new with it.
    * @type {Map<string, string[]>}
    */
   const barred = new Map();
   for (const [index, entry] of checked.entries()) {
      for (const id of planned[index].ids) {
         /** @type {object | undefined} The created token; none when a hook stopped it. */
         const token = byId.get(id);
         if (token?.actorLink && readPermission(areaOf(token.actor), 'change') !== 'allow') {
            barred.set(
               token.id,
               (entry.group.conditions ?? []).filter((condition) => mayReplaceCondition(token.actor, condition)),
            );
         }
      }
   }
   /** @type {import('~/bridge/scripts/tokenConditions.js').ConditionRecord} The conditions the call turns on. */
   const turnedOn = createConditionRecord();
   /** @type {object[]} The tokens that join the scene combat. */
   const combatTokens = [];
   for (const [index, entry] of checked.entries()) {
      /** @type {object[]} The group's created tokens. */
      const tokens = planned[index].ids.map((id) => byId.get(id)).filter((token) => token !== undefined);
      for (const token of tokens) {
         for (const id of entry.group.conditions ?? []) {
            approval?.stopIfCancelled();
            if (barred.get(token.id)?.includes(id)) {
               failures.notApplied(
                  token.id,
                  `Condition ${id} may replace another one: turn it on with edit_tokens.`,
               );
               continue;
            }
            /** @type {Awaited<ReturnType<typeof addCondition>>} Whether the condition is on, and what was written. */
            const condition = await addCondition(token, id);
            note([
               ...condition.created,
               ...condition.deleted,
            ]);
            turnedOn.note(token, id, condition);
            if (!condition.added) {
               failures.notApplied(token.id, `Foundry did not add condition ${id}.`);
            }
         }
      }
      if (entry.group.combat === true) {
         combatTokens.push(...tokens);
      }
      planned[index].tokens = tokens;
   }
   for (const { subject, id } of turnedOn.replaced()) {
      failures.notApplied(subject, `Condition ${id} was replaced by another condition of this call.`);
   }
   if (combatTokens.length > 0) {
      approval?.stopIfCancelled();
      for (const token of await addToCombat(sceneDocument, combatTokens, note)) {
         failures.notApplied(token.id, NOT_IN_COMBAT);
      }
   }
   /** @type {Map<string, string>} The view number of each token on the level after the create. */
   const labels = new Map(viewNumbers(sceneDocument.id, target.level.id, 'tokens').map((entry) => [
      entry.id,
      entry.label,
   ]));
   return {
      groups: planned.map((entry) => ({
         placed: entry.tokens.length,
         tokens: entry.tokens.map((token) => ({
            id: token.id,
            label: labels.get(token.id),
         })),
         ...(entry.skipped > 0
            ? {
               skipped: entry.skipped,
               reason: `no free reachable space within ${SPREAD_RINGS_MAX} rings of the point`,
            }
            : {}),
      })),
      ...failures.fields(),
      [WRITTEN_UUIDS_KEY]: written,
   };
}
