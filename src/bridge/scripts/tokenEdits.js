/**
 * The core op `editTokens`: changes to tokens already on a scene level, chosen by id or view number or by a filter,
 * with one approval for the whole call. Token fields (position, level, visibility, name and the delta values of
 * unlinked tokens) are written as one update of the scene through the `update_documents` planner (`prepareUpdates`),
 * so every gate of the write guard and the `mapChanges` permission judge them. Turning a condition off deletes the
 * condition's active effects but is asked as a change of the actor, in the actor's area; removing a token from combat
 * deletes its combatant, so it asks as a delete in the world. Turning a condition on and adding to combat are creates
 * and ask nothing.
 */

import { cleanForLog } from '$shared/logText.js';
import { groupWrites } from '$shared/docPath.js';
import { GATE_DENIED, WRITTEN_UUIDS_KEY } from '$shared/protocol.js';
import { permissionDenial } from '$shared/writePermissions.js';
import { approveWrite, checkReason, readPermission } from '~/bridge/approvals/callApproval.js';
import { needOf } from '~/bridge/approvals/needs.js';
import { areaOf } from '~/bridge/approvals/writeAreas.js';
import { addToCombat, combatantsOf } from '~/bridge/scripts/combat.js';
import { unchangedByFoundry } from '~/bridge/scripts/foundryDiff.js';
import { createPatternMatcher } from '~/bridge/scripts/patternMatcher.js';
import { SPREAD_RINGS_MAX, spreadPositions } from '~/bridge/scripts/placement.js';
import { ScriptError } from '~/bridge/scripts/registry.js';
import { FILTER_PATTERN_MAX_CHARS, FILTER_PATTERN_TIME_MAX_MS } from '~/bridge/scripts/searchFilters.js';
import { parseJson } from '~/bridge/scripts/writeArgs.js';
import { prepareUpdates, runUpdates } from '~/bridge/scripts/writes.js';
import { onLevel } from '~/bridge/view/numbers.js';
import { resolveTarget } from '~/bridge/view/target.js';
import { viewNumbers } from '~/bridge/view/viewCore.js';

/**
 * The change kinds of a call, in the order the approval detail names them.
 * @type {ReadonlyArray<string>}
 */
export const EDIT_KINDS = Object.freeze([
   'move',
   'hidden',
   'conditions',
   'values',
   'name',
   'combat',
]);

/**
 * The most failures a result lists; `failed` carries the true count.
 * @type {number}
 */
const FAILURES_MAX = 10;

/**
 * The longest failure message in a result, in UTF-8 bytes.
 * @type {number}
 */
const FAILURE_MESSAGE_MAX_BYTES = 120;

/**
 * The flags a name pattern may carry: none, or `i` to ignore case.
 * @type {ReadonlyArray<string>}
 */
const NAME_PATTERN_FLAGS = Object.freeze([
   '',
   'i',
]);

/**
 * @typedef {object} TokenFilter
 * @property {string} [name] - A `/body/` or `/body/i` pattern the token name matches, or a name matched exactly.
 * @property {string} [actor] - An actor uuid: the actor of a linked token, or the world actor a token was made from.
 * @property {boolean} [hidden] - Whether the token is hidden.
 */

/**
 * @typedef {object} TokenMove
 * @property {{ x: number, y: number }} [at] - The scene point the tokens spread around.
 * @property {Array<{ x: number, y: number }>} [positions] - The exact top-left points, one per selected token.
 * @property {string} [level] - The id of the level the tokens move to.
 */

/**
 * @typedef {object} TokenFailure
 * @property {string} token - The id of the token whose write failed.
 * @property {string} code - The error code.
 * @property {string} message - The error text, at most `FAILURE_MESSAGE_MAX_BYTES` UTF-8 bytes.
 */

/**
 * @typedef {object} EditTokensResult
 * @property {number} changed - How many selected tokens were changed with no failure.
 * @property {number} [failed] - How many selected tokens had a write fail; only when any did.
 * @property {TokenFailure[]} [failures] - The first `FAILURES_MAX` failures; only when any token failed.
 * @property {string[]} writtenUuids - Under `WRITTEN_UUIDS_KEY`: the uuids of every document the call wrote, in write
 * order (the tokens Foundry updated, the condition effects created and deleted, the combatants added and removed).
 * Only the write log reads it; the sidecar removes it before the agent sees the result.
 */

/**
 * @typedef {object} EditPlan
 * @property {import('~/bridge/scripts/writes.js').UpdatePlan[]} updates - The planned scene update, or none.
 * @property {Array<{ path: string, value: unknown }>} patches - The patches of the scene update.
 * @property {Array<{ token: string, code: string, message: string }>} skipped - The tokens a spread found no space
 * for, which get no patch.
 * @property {object[]} combatants - The combatants a `combat: 'remove'` deletes.
 */

/**
 * Throw `ARGS_INVALID` with a text.
 * @param {string} message - The refusal text.
 * @returns {never} Never returns.
 * @throws {ScriptError} ARGS_INVALID.
 */
function refuse(message) {
   throw new ScriptError('ARGS_INVALID', message);
}

/**
 * Read a name filter as a pattern or as plain text. A `/body/` or `/body/i` value is a pattern; the body runs from
 * the first slash to the last and follows the length rule of the search filter patterns. Any other value is plain
 * text, matched exactly.
 * @param {string} value - The filter's name value.
 * @returns {{ body: string, flags: string } | null} The pattern, or null for plain text.
 * @throws {ScriptError} ARGS_INVALID for a body over `FILTER_PATTERN_MAX_CHARS` characters or one that does not
 * compile.
 */
function namePattern(value) {
   /** @type {number} Where a pattern body would end. */
   const end = value.lastIndexOf('/');
   /** @type {string} The text after the last slash. */
   const flags = value.slice(end + 1);
   if (!value.startsWith('/') || end <= 0 || !NAME_PATTERN_FLAGS.includes(flags)) {
      return null;
   }
   /** @type {string} The pattern body. */
   const body = value.slice(1, end);
   if (body.length > FILTER_PATTERN_MAX_CHARS) {
      refuse(`filter.name has a pattern over ${FILTER_PATTERN_MAX_CHARS} characters.`);
   }
   try {
      new RegExp(body, flags);
   } catch {
      refuse('filter.name has a pattern that is not a valid regular expression.');
   }
   return {
      body,
      flags,
   };
}

/**
 * Test token names against a name pattern in the pattern worker, which a pattern that backtracks for too long cannot
 * hang the GM tab in.
 * @param {{ body: string, flags: string }} pattern - The pattern body and its flags.
 * @param {string[]} names - The token names.
 * @returns {Promise<boolean[]>} Whether each name matches, in order.
 * @throws {ScriptError} PATTERN_TIMEOUT when the test runs past `FILTER_PATTERN_TIME_MAX_MS`.
 */
async function matchNames(pattern, names) {
   /** @type {import('~/bridge/scripts/patternMatcher.js').PatternMatcher} The matcher of the pattern. */
   const matcher = createPatternMatcher(pattern.body, { Worker: globalThis.Worker }, pattern.flags);
   try {
      /** @type {boolean[] | null} The answers, or null when the worker did not answer in time. */
      const answers = await matcher.test(names, FILTER_PATTERN_TIME_MAX_MS);
      if (answers === null) {
         throw new ScriptError(
            'PATTERN_TIMEOUT',
            `The name pattern ran past ${FILTER_PATTERN_TIME_MAX_MS} ms; nothing was written. Use a simpler pattern.`,
            {
               limit: {
                  budget: 'FILTER_PATTERN_TIME_MAX_MS',
                  value: FILTER_PATTERN_TIME_MAX_MS,
                  limit: FILTER_PATTERN_TIME_MAX_MS,
               },
            },
         );
      }
      return answers;
   } finally {
      matcher.close();
   }
}

/**
 * Choose the tokens of a call on the level, in view number order whatever order the arguments name them in.
 * @param {import('~/bridge/view/target.js').ViewTarget} target - The scene and level.
 * @param {string[] | undefined} tokens - Token ids or view numbers (`t3`).
 * @param {TokenFilter | undefined} filter - The filter, when `tokens` is not given.
 * @returns {Promise<object[]>} The selected Token documents.
 * @throws {ScriptError} ARGS_INVALID unless exactly one of `tokens` and `filter` is given; DOC_NOT_FOUND for a
 * token not on the level; PATTERN_TIMEOUT.
 */
async function selectTokens(target, tokens, filter) {
   if ((tokens === undefined) === (filter === undefined)) {
      refuse('Give tokens or filter, not both and not neither.');
   }
   /** @type {Array<{ label: string, id: string }>} The level's tokens in view number order. */
   const numbered = viewNumbers(target.scene.id, target.level.id, 'tokens');
   /** @type {object[]} The level's Token documents in view number order. */
   const onTheLevel = numbered.map((entry) => target.scene.tokens.get(entry.id));
   if (tokens !== undefined) {
      /** @type {Set<string>} The ids the call names. */
      const ids = new Set();
      for (const reference of tokens) {
         /** @type {{ label: string, id: string } | undefined} The numbered token the reference names. */
         const found = numbered.find((entry) => entry.id === reference || entry.label === reference);
         if (found === undefined) {
            throw new ScriptError('DOC_NOT_FOUND', `No token ${cleanForLog(reference, 48)} on the level.`);
         }
         ids.add(found.id);
      }
      return onTheLevel.filter((token) => ids.has(token.id));
   }
   /** @type {object[]} The tokens that pass the actor and visibility filters. */
   let selected = onTheLevel.filter((token) => {
      if (filter.hidden !== undefined && token.hidden !== filter.hidden) {
         return false;
      }
      // A world actor's uuid is Actor.<id> (common/abstract/document.mjs, Document#uuid).
      return filter.actor === undefined || token.actor?.uuid === filter.actor
         || `Actor.${token.actorId}` === filter.actor;
   });
   if (filter.name !== undefined) {
      /** @type {{ body: string, flags: string } | null} The name pattern, or null for plain text. */
      const pattern = namePattern(filter.name);
      if (pattern === null) {
         selected = selected.filter((token) => token.name === filter.name);
      } else if (selected.length > 0) {
         /** @type {boolean[]} Whether each selected name matches. */
         const answers = await matchNames(pattern, selected.map((token) => token.name));
         selected = selected.filter((token, index) => answers[index]);
      }
   }
   return selected;
}

/**
 * Name the change kinds a call uses, in `EDIT_KINDS` order.
 * @param {object} changes - The change arguments of the call.
 * @returns {string[]} The kinds used.
 */
function kindsOf(changes) {
   return EDIT_KINDS.filter((kind) => {
      /** @type {unknown} The argument of the kind. */
      const value = changes[kind];
      if (kind === 'values') {
         return Array.isArray(value) && value.length > 0;
      }
      if (kind === 'conditions') {
         return (value?.on?.length ?? 0) + (value?.off?.length ?? 0) > 0;
      }
      return value !== undefined;
   });
}

/**
 * Check the change arguments that need no live state: the move form, the condition ids and the value paths, which
 * follow the path rules of `update_documents` (`groupWrites` of `shared/docPath.js`) relative to the token's actor
 * data.
 * @param {object} params - The change arguments.
 * @param {TokenMove} [params.move] - Where the tokens go: a spread point, exact points or a level.
 * @param {{ on?: string[], off?: string[] }} [params.conditions] - The conditions turned on and off.
 * @param {Array<{ path: string, value: string }>} [params.values] - The delta values, JSON text.
 * @returns {Array<{ path: string, value: unknown }>} The parsed values.
 * @throws {ScriptError} ARGS_INVALID or a `PATH_*` code.
 */
function checkChanges({ move, conditions, values }) {
   if (move !== undefined) {
      if (move.at !== undefined && move.positions !== undefined) {
         refuse('move.at and move.positions exclude each other.');
      }
      if (move.at === undefined && move.positions === undefined && move.level === undefined) {
         refuse('move needs at, positions or level.');
      }
   }
   for (const id of [
      ...(conditions?.on ?? []),
      ...(conditions?.off ?? []),
   ]) {
      if (!CONFIG.statusEffects.some((effect) => effect.id === id)) {
         refuse(`No condition ${cleanForLog(id, 48)}.`);
      }
   }
   /** @type {Array<{ path: string, value: unknown }>} The parsed values. */
   const parsed = (values ?? []).map((entry, index) => ({
      path: entry.path,
      value: parseJson(entry.value, `values[${index}].value`),
   }));
   if (parsed.length > 0) {
      /** @type {ReturnType<typeof groupWrites>} The path rules' verdict on the values. */
      const grouped = groupWrites(parsed, []);
      if (!grouped.ok) {
         throw new ScriptError(grouped.error.code, grouped.error.message, { limit: grouped.error.limit });
      }
   }
   return parsed;
}

/**
 * Plan where moved tokens go. Exact positions are taken in selection order. A spread takes the nearest free spaces
 * reachable from `at` (`spreadPositions`), one spread per token size and shape in first-use order; the destination
 * level's tokens count as occupied except the moved tokens themselves, and the spaces taken by an earlier group join
 * them.
 * @param {import('~/bridge/view/target.js').ViewTarget} target - The scene and level of the call.
 * @param {object} level - The Level document the tokens move to.
 * @param {object[]} selection - The selected tokens.
 * @param {TokenMove} move - The spread point or the exact points.
 * @returns {{ positions: Map<string, { x: number, y: number }>, skipped: string[] }} The position of each token
 * placed, and the ids of the tokens a spread found no space for.
 * @throws {ScriptError} ARGS_INVALID when `positions` does not hold one point per token.
 */
function planPositions(target, level, selection, move) {
   /** @type {Map<string, { x: number, y: number }>} The new position of each moved token. */
   const positions = new Map();
   if (move.positions !== undefined) {
      if (move.positions.length !== selection.length) {
         refuse(`move.positions has ${move.positions.length} points for ${selection.length} tokens.`);
      }
      for (const [index, token] of selection.entries()) {
         positions.set(token.id, move.positions[index]);
      }
      return {
         positions,
         skipped: [],
      };
   }
   /** @type {object} The Scene document. */
   const scene = target.scene;
   /** @type {Set<string>} The ids of the moved tokens. */
   const moved = new Set(selection.map((token) => token.id));
   /** @type {import('~/bridge/scripts/placement.js').TokenBox[]} The tokens taken on the level, sized in spaces. */
   const occupied = scene.tokens
      .filter((token) => !moved.has(token.id) && onLevel(token, 'tokens', level, scene))
      .map((token) => ({
         x: token.x,
         y: token.y,
         width: token.width,
         height: token.height,
         shape: token.shape,
      }));
   /** @type {object[]} The scene's walls, as the spread reads them. */
   const walls = scene.walls.map((wall) => ({
      c: wall.c,
      move: wall.move,
      door: wall.door,
      ds: wall.ds,
      dir: wall.dir,
      levels: wall.levels,
   }));
   /** @type {Map<string, object[]>} The selected tokens grouped by size and shape, in first-use order. */
   const bySize = new Map();
   for (const token of selection) {
      /** @type {string} The size and shape key of the token. */
      const key = `${token.width}x${token.height}x${token.shape}`;
      bySize.set(key, [
         ...(bySize.get(key) ?? []),
         token,
      ]);
   }
   /** @type {string[]} The ids of the tokens that found no space. */
   const skipped = [];
   for (const group of bySize.values()) {
      /** @type {import('~/bridge/scripts/placement.js').TokenSize} The group's token size in spaces and shape. */
      const size = {
         width: group[0].width,
         height: group[0].height,
         shape: group[0].shape,
      };
      /** @type {{ positions: Array<{ x: number, y: number }>, skipped: number }} The spread of the group. */
      const spread = spreadPositions({
         grid: scene.grid,
         sceneRect: {
            x: target.rect.sceneX,
            y: target.rect.sceneY,
            width: target.rect.sceneWidth,
            height: target.rect.sceneHeight,
         },
         at: move.at,
         count: group.length,
         size,
         occupied: [...occupied],
         walls,
         levelId: level.id,
      });
      for (const [index, token] of group.entries()) {
         /** @type {{ x: number, y: number } | undefined} The token's space, if the spread found one. */
         const position = spread.positions[index];
         if (position === undefined) {
            skipped.push(token.id);
            continue;
         }
         positions.set(token.id, position);
         occupied.push({
            x: position.x,
            y: position.y,
            ...size,
         });
      }
   }
   return {
      positions,
      skipped,
   };
}

/**
 * Build the scene patches of the token field changes, token by token in selection order. A skipped token gets no
 * patch.
 * @param {object[]} selection - The selected tokens.
 * @param {Set<string>} skipped - The ids of the tokens a spread found no space for.
 * @param {object} changes - The token field changes.
 * @param {Map<string, { x: number, y: number }>} changes.positions - The new position of each moved token.
 * @param {string} [changes.level] - The id of the level the tokens move to.
 * @param {boolean} [changes.hidden] - The new visibility.
 * @param {string} [changes.name] - The name pattern; `{n}` is the token's place in the selection, from 1.
 * @param {Array<{ path: string, value: unknown }>} changes.values - The parsed delta values.
 * @returns {Array<{ path: string, value: unknown }>} The patches of the scene.
 */
function tokenPatches(selection, skipped, { positions, level, hidden, name, values }) {
   /** @type {Array<{ path: string, value: unknown }>} The patches of the scene. */
   const patches = [];
   for (const [index, token] of selection.entries()) {
      if (skipped.has(token.id)) {
         continue;
      }
      /** @type {Record<string, unknown>} The token fields written, by path below the token. */
      const fields = {};
      /** @type {{ x: number, y: number } | undefined} The token's new position. */
      const position = positions.get(token.id);
      if (position !== undefined) {
         fields.x = position.x;
         fields.y = position.y;
      }
      if (level !== undefined) {
         fields.level = level;
      }
      if (hidden !== undefined) {
         fields.hidden = hidden;
      }
      if (name !== undefined) {
         fields.name = name.replaceAll('{n}', String(index + 1));
      }
      for (const entry of values) {
         fields[`delta.${entry.path}`] = entry.value;
      }
      for (const [path, value] of Object.entries(fields)) {
         patches.push({
            path: `tokens.${token.id}.${path}`,
            value,
         });
      }
   }
   return patches;
}

/**
 * List the effects `Actor#toggleStatusEffect(id, { active: false })` deletes from an actor, by its own rule
 * (`client/documents/actor.mjs:547-570`): for a status whose configuration has a fixed `_id`, it deletes the effect
 * with that id, whatever statuses the effect holds, and nothing else; for a status with no `_id`, it deletes every
 * effect whose statuses are exactly the one id, enabled, disabled or suppressed alike. `Actor#statuses` holds the
 * statuses of active effects only, so it cannot tell.
 * @param {object} actor - The Actor document.
 * @param {string} id - The status id.
 * @returns {object[]} The ActiveEffect documents turning the status off deletes; none when it deletes nothing.
 */
function toggleDeleted(actor, id) {
   /** @type {object} The status configuration, keyed by id in `CONFIG.statusEffects`. */
   const status = CONFIG.statusEffects[id];
   if (status._id) {
      /** @type {object | undefined} The effect with the status's fixed id. */
      const effect = actor.effects.get(status._id);
      return effect === undefined ? [] : [effect];
   }
   return actor.effects.filter((effect) => effect.statuses.size === 1 && effect.statuses.has(id));
}

/**
 * Add the need of a write the update guard does not judge: refused under Always deny, listed under Ask, passed under
 * Always allow. A condition turned off is a change of its actor, though Foundry deletes the effect; a combat removal is
 * a delete of the combatant.
 * @param {import('~/bridge/approvals/needs.js').NeedList} needs - Receives what the call must ask about.
 * @param {object} document - The actor whose condition is turned off, or the combatant that is deleted.
 * @param {import('$shared/writePermissions.js').WriteArea} area - Where the document lives: `world` or `maps`.
 * @param {import('$shared/writePermissions.js').WriteAction} action - `change` for a condition, `delete` for a
 * combatant.
 * @returns {void}
 * @throws {ScriptError} GATE_DENIED when the area's permission for the action is Always deny.
 */
function addNeed(needs, document, area, action) {
   /** @type {import('$shared/writePermissions.js').WritePermission} The permission of the write. */
   const permission = readPermission(area, action);
   if (permission === 'deny') {
      throw new ScriptError(GATE_DENIED, permissionDenial(area, action));
   }
   if (permission === 'ask') {
      needs.add(needOf(document, area, action));
   }
}

/**
 * Describe a caught error as a failure entry.
 * @param {string} token - The id of the token whose write failed.
 * @param {unknown} error - What the write threw.
 * @returns {TokenFailure} The failure entry.
 */
function failureOf(token, error) {
   return {
      token,
      code: error instanceof ScriptError ? error.code : 'OP_FAILED',
      message: cleanForLog(String(error?.message ?? error), FAILURE_MESSAGE_MAX_BYTES),
   };
}

/**
 * Change tokens on a scene level with one approval for the whole call. The tokens are chosen by `tokens` (ids or view
 * numbers) or by `filter`. Token fields become one update of the scene through `prepareUpdates` and `runUpdates`; a
 * condition is turned on or off with `Actor#toggleStatusEffect` (`client/documents/actor.mjs:542`); combat adds go
 * through `addToCombat`, and removals delete the tokens' combatants from their combats. A failed condition or combat
 * write of one token is recorded and the rest go on. A token a spread finds no space for fails with `NO_SPACE`, and a
 * patched token Foundry did not update, though its cleaned changes differ from its source, fails with
 * `WRITE_NOT_APPLIED`, as does a token whose condition effect or combatant Foundry did not delete. The failures are
 * keyed by `token`, not `uuid`, so the write log does not list a failed token as written; the uuid of every document
 * the call did write goes into the result's written-uuids list (`WRITTEN_UUIDS_KEY`) for the write log.
 * @param {object} params - What to change.
 * @param {string} params.scene - The world scene id.
 * @param {string} [params.level] - The level id; the scene's initial level by default.
 * @param {string[]} [params.tokens] - Token ids or view numbers of the level.
 * @param {TokenFilter} [params.filter] - Chooses tokens by name, actor or visibility.
 * @param {TokenMove} [params.move] - Moves the tokens to exact points or spreads them around a point.
 * @param {boolean} [params.hidden] - Hides or reveals the tokens.
 * @param {{ on?: string[], off?: string[] }} [params.conditions] - Status effect ids turned on and off.
 * @param {Array<{ path: string, value: string }>} [params.values] - Actor data paths and JSON text values written into
 * each unlinked token's delta.
 * @param {string} [params.name] - The new token name; `{n}` is the token's place in the selection, from 1.
 * @param {'add' | 'remove'} [params.combat] - Adds the tokens to the scene combat or removes their combatants.
 * @param {string} [params.reason] - The agent's reason, shown with the approval question.
 * @param {import('~/bridge/approvals/callApproval.js').CallApproval} [params.approval] - The call's approval.
 * @returns {Promise<EditTokensResult>} How many tokens changed, and the failures.
 * @throws {ScriptError} ARGS_INVALID, DOC_NOT_FOUND, SCENE_NOT_FOUND, LEVEL_NOT_FOUND, PATTERN_TIMEOUT, a `PATH_*`
 * code, GATE_DENIED, APPROVAL_DENIED, APPROVAL_STALE, VALIDATION_FAILED or WRITE_NOT_APPLIED.
 */
export async function editTokens({
   scene,
   level,
   tokens,
   filter,
   move,
   hidden,
   conditions,
   values,
   name,
   combat,
   reason,
   approval,
}) {
   /** @type {string | undefined} The reason that passed the length check. */
   const checkedReason = checkReason(reason);
   /** @type {string[]} The change kinds the call uses. */
   const kinds = kindsOf({
      move,
      hidden,
      conditions,
      values,
      name,
      combat,
   });
   if (kinds.length === 0) {
      refuse('Give at least one change: move, hidden, conditions, values, name or combat.');
   }
   /** @type {Array<{ path: string, value: unknown }>} The parsed delta values. */
   const parsedValues = checkChanges({
      move,
      conditions,
      values,
   });
   /** @type {import('~/bridge/view/target.js').ViewTarget} The scene and level of the call. */
   const target = resolveTarget({
      scene,
      level,
   });
   /** @type {object} The level the moved tokens end on. */
   const destination = move?.level === undefined ? target.level : target.scene.levels.get(move.level);
   if (!destination) {
      throw new ScriptError('LEVEL_NOT_FOUND', `No level ${cleanForLog(move.level, 48)}.`);
   }
   /** @type {object[]} The selected tokens, in view number order. */
   const selection = await selectTokens(target, tokens, filter);
   if (parsedValues.length > 0) {
      /** @type {object | undefined} A selected linked token, whose values are its world actor's. */
      const linked = selection.find((token) => token.actorLink);
      if (linked !== undefined) {
         refuse(`Token ${linked.id} is linked, so its values are its actor's: change them with update_documents.`);
      }
   }
   /** @type {string} The tool's account of the writes, shown with the approval question. */
   const detail = `edit_tokens: ${selection.length} tokens; changes: ${kinds.join(', ')}`;
   /** @type {string[]} The ids of the selected tokens. */
   const ids = selection.map((token) => token.id);

   /** @type {EditPlan} The approved plan. */
   const plan = await approveWrite(approval, {
      dryRun: false,
      reason: checkedReason,
      detail,
   }, async (needs) => {
      /** @type {{ positions: Map<string, { x: number, y: number }>, skipped: string[] }} The moved positions. */
      const moved = move?.at === undefined && move?.positions === undefined
         ? {
            positions: new Map(),
            skipped: [],
         }
         : planPositions(target, destination, selection, move);
      /** @type {Array<{ path: string, value: unknown }>} The patches of the scene. */
      const patches = tokenPatches(selection, new Set(moved.skipped), {
         positions: moved.positions,
         level: move?.level,
         hidden,
         name,
         values: parsedValues,
      });
      /** @type {import('~/bridge/scripts/writes.js').UpdatePlan[]} The planned scene update, or none. */
      const updates = patches.length === 0
         ? []
         : await prepareUpdates([
            {
               uuid: target.scene.uuid,
               patches,
            },
         ], { needs });
      for (const id of conditions?.off ?? []) {
         for (const token of selection) {
            if (token.actor && toggleDeleted(token.actor, id).length > 0) {
               addNeed(needs, token.actor, areaOf(token.actor), 'change');
            }
         }
      }
      /** @type {object[]} The combatants removed. */
      const combatants = combat === 'remove' ? combatantsOf(target.scene, ids) : [];
      for (const combatant of combatants) {
         addNeed(needs, combatant, 'world', 'delete');
      }
      return {
         updates,
         patches,
         skipped: moved.skipped.map((token) => ({
            token,
            code: 'NO_SPACE',
            message: `no free reachable space within ${SPREAD_RINGS_MAX} rings of the point`,
         })),
         combatants,
      };
   });

   /** @type {Map<string, TokenFailure>} The first failure of each token, in the order they happened. */
   const failures = new Map();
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
   for (const failure of plan.skipped) {
      failures.set(failure.token, failure);
   }
   /**
    * Record the first failure of a token.
    * @param {string} token - The id of the token.
    * @param {unknown} error - What its write threw.
    * @returns {void}
    */
   const record = (token, error) => {
      if (!failures.has(token)) {
         failures.set(token, failureOf(token, error));
      }
   };
   if (plan.updates.length > 0) {
      approval?.stopIfCancelled();
      /** @type {import('~/bridge/scripts/writes.js').UpdatedRow[]} The acknowledgements of the scene update. */
      const rows = await runUpdates(plan.updates, {
         approval,
         recordEmbedded: true,
      });
      /** @type {Set<string>} The ids of the tokens with a path Foundry applied. */
      const applied = new Set(rows.flatMap((row) => row.changed).map((path) => path.split('.')[1]));
      /** @type {Map<string, Record<string, unknown>>} The patched values of each token, by path below the token. */
      const changesById = new Map();
      for (const patch of plan.patches) {
         /** @type {string[]} The patch path: `tokens`, the token id, then the path below the token. */
         const [, id, ...rest] = patch.path.split('.');
         changesById.set(id, {
            ...changesById.get(id),
            [rest.join('.')]: patch.value,
         });
      }
      for (const token of selection) {
         if (applied.has(token.id)) {
            note([token.uuid]);
         }
      }
      for (const [id, changes] of changesById) {
         if (!applied.has(id) && !unchangedByFoundry(target.scene.tokens.get(id), changes)) {
            record(id, new ScriptError('WRITE_NOT_APPLIED', 'Foundry did not apply the token changes.'));
         }
      }
   }
   for (const [active, list] of [
      [
         true,
         conditions?.on ?? [],
      ],
      [
         false,
         conditions?.off ?? [],
      ],
   ]) {
      for (const id of list) {
         for (const token of selection) {
            approval?.stopIfCancelled();
            // The effects turning the status off is to delete, read before Foundry deletes them.
            /** @type {object[]} */
            const doomed = active ? [] : toggleDeleted(token.actor, id);
            try {
               /** @type {object | boolean | undefined} The effect created, or a boolean or nothing when none was. */
               const effect = await token.actor.toggleStatusEffect(id, { active });
               if (typeof effect === 'object') {
                  note([effect.uuid]);
               }
               // A hook can keep an effect, and the toggle does not say so: one the actor still has was not deleted.
               /** @type {object[]} */
               const deleted = doomed.filter((entry) => !token.actor.effects.some((kept) => kept.id === entry.id));
               note(deleted.map((entry) => entry.uuid));
               if (deleted.length < doomed.length) {
                  record(token.id, new ScriptError(
                     'WRITE_NOT_APPLIED',
                     `Foundry did not delete the effect of condition ${id}.`,
                  ));
               }
            } catch (error) {
               record(token.id, error);
            }
         }
      }
   }
   if (combat === 'add' && selection.length > 0) {
      approval?.stopIfCancelled();
      try {
         await addToCombat(target.scene, selection, note);
      } catch (error) {
         for (const id of ids) {
            record(id, error);
         }
      }
   }
   /** @type {Map<object, object[]>} The removed combatants grouped by their combat. */
   const byCombat = new Map();
   for (const combatant of plan.combatants) {
      byCombat.set(combatant.parent, [
         ...(byCombat.get(combatant.parent) ?? []),
         combatant,
      ]);
   }
   for (const [combatDocument, list] of byCombat) {
      approval?.stopIfCancelled();
      try {
         /** @type {object[]} The combatants Foundry deleted; one a hook kept is left out. */
         const deleted = await combatDocument.deleteEmbeddedDocuments(
            'Combatant',
            list.map((combatant) => combatant.id),
         );
         note(deleted.map((combatant) => combatant.uuid));
         /** @type {Set<string>} The uuids of the deleted combatants. */
         const gone = new Set(deleted.map((combatant) => combatant.uuid));
         for (const combatant of list) {
            if (!gone.has(combatant.uuid)) {
               record(combatant.tokenId, new ScriptError(
                  'WRITE_NOT_APPLIED',
                  'Foundry did not remove the token from combat.',
               ));
            }
         }
      } catch (error) {
         for (const combatant of list) {
            record(combatant.tokenId, error);
         }
      }
   }
   /** @type {EditTokensResult} The changed count, with the failures when any token failed. */
   const result = { changed: selection.length - failures.size };
   if (failures.size > 0) {
      result.failed = failures.size;
      result.failures = [...failures.values()].slice(0, FAILURES_MAX);
   }
   result[WRITTEN_UUIDS_KEY] = written;
   return result;
}
