/**
 * The paths of an update measured against the stored data: patches of one entry of a plain list, and which paths an
 * update changed.
 *
 * Foundry replaces an array as a whole (`ArrayField` in `common/data/fields.mjs`, `mergeObject` in
 * `common/utils/helpers.mjs`), so a change keyed `system.attack.1.damage` would erase every other entry of the list.
 * `foldListPaths` turns such a change into a write of the whole list with that one entry changed. An embedded
 * collection is stored as an array too, but Foundry matches its entries by `_id` and never drops the ones a change
 * leaves out, so its paths stay as they are.
 */

import { cleanForLog } from '$shared/logText.js';
import { ScriptError } from '~/bridge/scripts/registry.js';
import {
   isDocumentList,
   isEmbeddedCollectionPath,
   isOperatorObject,
   isPlainObject,
} from '~/bridge/scripts/writeFields.js';

/**
 * Matches the position of a list entry.
 * @type {RegExp}
 */
const INDEX_PATTERN = /^(?:0|[1-9]\d*)$/;

/**
 * Longest path text an error echoes, in UTF-8 bytes.
 * @type {number}
 */
const PATH_ECHO_BYTES = 80;

/**
 * Step from a stored value to its child: a list entry by position or by `_id`, or an own property.
 * @param {unknown} node - The stored value.
 * @param {string} name - The path segment.
 * @returns {unknown} The child, or undefined.
 */
function childOf(node, name) {
   if (Array.isArray(node)) {
      return INDEX_PATTERN.test(name) && Number(name) < node.length
         ? node[Number(name)]
         : node.find((entry) => entry?._id === name);
   }
   return isPlainObject(node) && Object.hasOwn(node, name) ? node[name] : undefined;
}

/**
 * Find the first plain list a path goes into.
 * @param {{ schema: { getField: Function } }} model - The document class the path is relative to.
 * @param {object | undefined} source - The stored data of the document.
 * @param {string[]} names - The segments of the path.
 * @returns {{ depth: number, list: unknown[] } | null} How many segments name the list, and the list; null when the
 * path goes into none.
 */
function findList(model, source, names) {
   /** @type {unknown} The value reached so far. */
   let node = source;
   for (const [depth, name] of names.entries()) {
      if (Array.isArray(node) && !isEmbeddedCollectionPath(model, source, names.slice(0, depth))) {
         return {
            depth,
            list: node,
         };
      }
      node = childOf(node, name);
   }
   return null;
}

/**
 * Find the actor whose data a path falls back to, for a path into a token's delta. The delta stores only what differs
 * from the actor, and the token's actor holds the actor's data with the delta applied.
 * @param {{ documentName?: string, actor?: object | null, syntheticActor?: object | null }} document - The document the
 * path is relative to.
 * @param {string[]} names - The segments of the path.
 * @returns {{ actor: object, skip: number } | null} The actor and how many segments name the delta, or null.
 */
function deltaActorOf(document, names) {
   if (document.documentName === 'ActorDelta' && document.syntheticActor) {
      return {
         actor: document.syntheticActor,
         skip: 0,
      };
   }
   return document.documentName === 'Token' && names[0] === 'delta' && document.actor
      ? {
         actor: document.actor,
         skip: 1,
      }
      : null;
}

/**
 * Find the plain list a path of a document goes into; a list a token's delta lacks is read from the token's actor.
 * @param {{ constructor: object, _source?: object }} document - The live document.
 * @param {string[]} names - The segments of the path.
 * @returns {{ depth: number, list: unknown[] } | null} The list, as `findList` answers it.
 */
function listOf(document, names) {
   /** @type {{ depth: number, list: unknown[] } | null} The list in the document's own data. */
   const own = findList(document.constructor, document._source, names);
   /** @type {ReturnType<typeof deltaActorOf>} The actor a missing list is read from. */
   const base = own === null ? deltaActorOf(document, names) : null;
   if (base === null) {
      return own;
   }
   /** @type {{ depth: number, list: unknown[] } | null} The list in the data of the token's actor. */
   const inherited = findList(base.actor.constructor, base.actor._source, names.slice(base.skip));
   return inherited === null
      ? null
      : {
         depth: inherited.depth + base.skip,
         list: inherited.list,
      };
}

/**
 * Write one change below a list, in place.
 * @param {unknown[]} list - A copy of the stored list.
 * @param {string[]} names - The segments below the list, the entry's position first.
 * @param {unknown} value - The change value, an operator object for a replacement or a deletion.
 * @param {string} path - The path of the list, for error texts.
 * @returns {void}
 * @throws {ScriptError} `PATH_INVALID` for a position the list does not have, a path below a text, number or other
 * plain value, or the deletion of an entry.
 */
function writeEntry(list, names, value, path) {
   /** @type {Record<string, unknown> | unknown[]} The container the next segment is looked up in. */
   let holder = list;
   for (const [depth, name] of names.entries()) {
      if (Array.isArray(holder) && !(INDEX_PATTERN.test(name) && Number(name) < holder.length)) {
         throw new ScriptError(
            'PATH_INVALID',
            `No entry '${cleanForLog(name, 32)}' in the list at `
               + `${cleanForLog([path, ...names.slice(0, depth)].join('.'), PATH_ECHO_BYTES)} (${holder.length} `
               + 'entries, counted from 0). To add an entry, write the whole list.',
         );
      }
      if (depth < names.length - 1) {
         if (holder[name] === undefined || holder[name] === null) {
            holder[name] = {};
         } else if (typeof holder[name] !== 'object') {
            throw new ScriptError(
               'PATH_INVALID',
               `The value at ${cleanForLog([path, ...names.slice(0, depth + 1)].join('.'), PATH_ECHO_BYTES)} is a `
                  + `${typeof holder[name]}, so it has no field '${cleanForLog(names[depth + 1], 32)}'.`,
            );
         }
         holder = holder[name];
         continue;
      }
      if (value instanceof foundry.data.operators.ForcedDeletion) {
         if (Array.isArray(holder)) {
            throw new ScriptError(
               'PATH_INVALID',
               'A list entry cannot be deleted by position: write the whole list without it.',
            );
         }
         delete holder[name];
      } else if (isOperatorObject(value)) {
         holder[name] = foundry.data.operators.DataFieldOperator.get(value);
      } else {
         holder[name] = isPlainObject(value) && isPlainObject(holder[name])
            ? foundry.utils.mergeObject(holder[name], value, { inplace: false })
            : value;
      }
   }
}

/**
 * Turn every change that goes into a plain list into a write of the whole list. Changes into one list become one
 * write. A change that goes into no list stays as it is.
 *
 * The write guard judges `judged` instead of `changes`: it holds only the patched entries of each list, so stored
 * entries the caller did not name are not judged as written by it. A path into a list of whole documents (the content
 * lists of an Adventure) is refused: an operator is applied here, so the guard could not see that one below such an
 * entry removes documents or flags.
 * @param {{ constructor: object, _source?: object }} document - The live document the changes are relative to.
 * @param {Record<string, unknown>} changes - The changes by dotted path, operator objects as built from `op`.
 * @returns {{ changes: Record<string, unknown>, judged: Record<string, unknown> }} The changes to hand to
 * Foundry and the changes the guard judges.
 * @throws {ScriptError} `PATH_INVALID` for a path into a list of documents, or as `writeEntry`.
 */
export function foldListPaths(document, changes) {
   /** @type {Map<string, unknown>} The changes by path. */
   const folded = new Map();
   /** @type {Map<string, Set<number>>} The positions patched in each list, by the path of the list. */
   const patched = new Map();
   for (const [path, value] of Object.entries(changes)) {
      /** @type {string[]} The segments of the path. */
      const names = path.split('.');
      /** @type {{ depth: number, list: unknown[] } | null} The list the path goes into, if any. */
      const found = listOf(document, names);
      if (found === null) {
         folded.set(path, value);
         continue;
      }
      /** @type {string} Names the whole list; changes into one list share it. */
      const listPath = names.slice(0, found.depth).join('.');
      if (isDocumentList(document.constructor, document._source, names.slice(0, found.depth))) {
         throw new ScriptError(
            'PATH_INVALID',
            `${cleanForLog(listPath, PATH_ECHO_BYTES)} is a list of whole documents, which a path cannot change one `
               + 'by one: write the whole list.',
         );
      }
      if (!folded.has(listPath)) {
         folded.set(listPath, foundry.utils.deepClone(found.list));
         patched.set(listPath, new Set());
      }
      writeEntry(folded.get(listPath), names.slice(found.depth), value, listPath);
      patched.get(listPath).add(Number(names[found.depth]));
   }
   return {
      changes: Object.fromEntries(folded),
      judged: Object.fromEntries([...folded].map(([path, value]) => [
         path,
         patched.has(path) ? value.filter((_entry, position) => patched.get(path).has(position)) : value,
      ])),
   };
}

/**
 * Read what a document stores at a path: a list entry by position or by `_id`, or an own property, step by step.
 * @param {{ _source?: object }} document - Holds the stored data that is read.
 * @param {string} path - Dotted, relative to the document.
 * @returns {unknown} The stored value (not a copy), undefined for a path that holds nothing.
 */
export function storedValue(document, path) {
   return path.split('.').reduce(childOf, document._source);
}

/**
 * Turn what a document stores at a path into text.
 * @param {{ _source?: object }} document - Holds the stored data that is read.
 * @param {string} path - Dotted, relative to the document.
 * @returns {string | undefined} The JSON text of the value, undefined for a path that holds nothing.
 */
function storedText(document, path) {
   return JSON.stringify(storedValue(document, path));
}

/**
 * Remember the stored values of the paths an update is about to write, to tell afterwards which of them it changed.
 * Foundry drops an unknown field without an error and a hook can take a field out of an update, so an updated
 * document alone does not show that a path was applied.
 * @param {{ _source?: object }} document - The live document, before the write.
 * @param {string[]} paths - The paths the update writes, as the caller gave them.
 * @param {string} [prefix] - The start of every path that names the document itself, for example `items.<_id>.`.
 * @returns {(updated: { _source?: object }) => string[]} Answers the paths whose stored value differs in the document
 * Foundry returned, in the order given.
 */
export function watchPaths(document, paths, prefix = '') {
   /** @type {Map<string, string | undefined>} The stored text of each path before the write. */
   const before = new Map(paths.map((path) => [
      path,
      storedText(document, path.slice(prefix.length)),
   ]));
   return (updated) => paths.filter((path) => storedText(updated, path.slice(prefix.length)) !== before.get(path));
}
