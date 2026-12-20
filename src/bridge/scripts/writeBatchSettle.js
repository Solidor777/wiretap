/**
 * What became of the operations of a `foundry.documents.modifyBatch` call, and the repair of the client after a failed
 * one. Foundry reports the outcome in a way that cannot be read by position, so this module reads it from the
 * documents (Foundry 14.364, `client/data/client-backend.mjs` `modifyDocumentBatch` and `#handleModifyDocumentBatch`):
 *
 * - The client runs each operation through its own pre-write workflow first and rewrites the operation in place: the
 * entries a hook cancelled and the updates that change nothing are removed. An operation with nothing left is not
 * sent and keeps `dryRun: true`; the others lose it. So `operation.dryRun === true` after the call means "not sent",
 * and the surviving entries are what remained in `data`, `updates` and `ids`.
 * - The results hold one list of documents per request the server answered without an error, in order. A request that
 * failed has no list and the client only shows a notification, so a missing request cannot be told from a skipped one
 * by position. Each list is matched to the next sent operation it fits (same class, the ids of the surviving entries or
 * the count of created documents).
 *
 * The server answers a failed batch with one of two outcomes, never a mix (`dist/database/backend/server-backend.mjs`,
 * the backend's private batch method, read from the minified text):
 *
 * - Validation pass: every request is run as a dry run first. When any of them fails, the server answers every result,
 * those after the failing request included, and writes nothing (`if(o)return void a({results:r})`). The client
 * applies the dry-run answers as if they were real, so each answered operation is only an echo.
 * - Sequential pass: otherwise the requests are written one by one up to the first error (`if(o)break`); every request
 * before it is written and nothing after it is answered (the batch is not atomic).
 *
 * `decideOutcome` tells the two apart: an answer after the failed operation proves the validation pass; otherwise the
 * first answered operation before it whose write can be told against the server (`checkWritten`) settles all of
 * them, since the server wrote all or none. The client copy is never the evidence: the dry-run echo of an update can
 * leave it as it was (MEASURED on Foundry 14.370), so an update is judged by the server copy against the values from
 * before the batch. After a validation pass every echoed operation is repaired
 * (`repairEcho`): the repair changes client collections, client document sources and client views only, never the
 * server.
 */

import { cleanForLog } from '$shared/logText.js';
import { ScriptError } from '~/bridge/scripts/registry.js';
import { isPlainObject } from '~/bridge/scripts/writeFields.js';
import { storedValue } from '~/bridge/scripts/writePaths.js';

/**
 * @typedef {'applied' | 'unchanged' | 'partial' | 'cancelled' | 'failed' | 'echo' | 'unverified'} OperationState
 * `applied`: written in full. `unchanged`: an update with nothing to change or cancelled by a hook. `partial`: a create
 * or delete a hook cancelled in part, the rest written. `cancelled`: a create or delete a hook cancelled in whole.
 * `failed`: sent, and the server answered with an error. `echo`: answered, but only by the dry-run pass of a failed
 * batch, so the server wrote nothing. `unverified`: answered before the first failed operation of a batch whose outcome
 * could not be told, so whether the server wrote it is unknown; its documents are never named as applied.
 */

/**
 * @typedef {object} OperationResult
 * @property {OperationState} state - What became of the operation.
 * @property {object[]} documents - The documents Foundry reported for it; empty when it reported none.
 */

/**
 * @typedef {object} SettleEntry
 * @property {'create' | 'update' | 'delete'} kind - What the operation does.
 * @property {number} expected - How many documents the operation was planned to touch.
 * @property {object | null} parent - The parent document of an embedded operation, null for a world or pack operation.
 * Foundry deletes `operation.parent` while it sends the request, so it is kept here.
 * @property {object} operation - The operation object handed to `modifyBatch`, rewritten by Foundry in place.
 * @property {Map<string, PathWrite[]>} [writes] - For an update, the paths each document writes, by document id,
 * recorded before the batch was sent.
 */

/**
 * @typedef {object} PathWrite
 * @property {string} path - A dotted path an update writes, relative to its document.
 * @property {unknown} before - What the document stored at the path before the batch was sent; undefined for nothing.
 * @property {unknown} sent - The change value sent for the path: a plain value or a Foundry operator object.
 */

/**
 * Tell whether Foundry sent an operation: the client leaves `dryRun: true` on an operation it had nothing to send for.
 * @param {SettleEntry} entry - The operation.
 * @returns {boolean} True when a request went to the server.
 */
function wasSent(entry) {
   return entry.operation.dryRun !== true;
}

/**
 * The ids of the entries that survived the client's pre-write workflow, or a count for a create: a create carries
 * client ids (`createId`), but its answer is matched by count.
 * @param {SettleEntry} entry - The operation.
 * @returns {string[] | number} The surviving ids of an update or delete; the number of surviving data of a create.
 */
function survivors(entry) {
   if (entry.kind === 'create') {
      return entry.operation.data.length;
   }
   return entry.kind === 'update' ? entry.operation.updates.map((update) => update._id) : entry.operation.ids;
}

/**
 * Tell whether a list of reported documents answers an operation. A result is the dry-run echo of another operation
 * when its parent differs from the operation's, or, for a create (sent with client ids but matched by count here), when
 * a document of it carries an id another sent operation updates or deletes.
 * @param {SettleEntry} entry - The sent operation.
 * @param {object[]} documents - One result list.
 * @param {SettleEntry[]} entries - Every operation of the call, in send order.
 * @returns {boolean} True when the list has the class, the parent and the ids (or the count, for a create) the
 * operation sent.
 */
function fits(entry, documents, entries) {
   if (documents.some((document) => document.documentName !== entry.operation.documentName)) {
      return false;
   }
   if (documents.some((document) => (document.parent?.uuid ?? null) !== (entry.parent?.uuid ?? null))) {
      return false;
   }
   /** @type {string[] | number} What the operation sent. */
   const sent = survivors(entry);
   if (typeof sent === 'number') {
      /** @type {Set<string>} The ids the other sent operations touch. */
      const foreign = new Set(
         entries
            .filter((other) => other !== entry && wasSent(other) && other.kind !== 'create')
            .flatMap((other) => survivors(other)),
      );
      return documents.length === sent && !documents.some((document) => foreign.has(document.id));
   }
   return documents.length === sent.length && sent.every((id) => documents.some((document) => document.id === id));
}

/**
 * Match the results of `modifyBatch` to the operations that were sent.
 * @param {SettleEntry[]} entries - The operations, in send order.
 * @param {object[][]} results - The result lists Foundry returned.
 * @returns {OperationResult[]} What became of each operation, in the same order.
 */
export function settle(entries, results) {
   /** @type {number} The first result list not yet matched. */
   let cursor = 0;
   return entries.map((entry) => {
      if (!wasSent(entry)) {
         return {
            state: entry.kind === 'update' ? 'unchanged' : 'cancelled',
            documents: [],
         };
      }
      for (let index = cursor; index < results.length; index += 1) {
         if (fits(entry, results[index], entries)) {
            cursor = index + 1;
            /** @type {string[] | number} What was sent. */
            const sent = survivors(entry);
            /** @type {number} How many entries the client sent. */
            const count = typeof sent === 'number' ? sent : sent.length;
            // An update is never 'partial': an entry Foundry dropped (it changed nothing, or a hook cancelled it) is
            // told apart by id when the batch is acknowledged, and gets no paths, exactly like a single update that
            // reports `changed: []`. Only creates and deletes, which have nothing to compare, count a shortfall.
            return {
               state: entry.kind !== 'update' && count < entry.expected ? 'partial' : 'applied',
               documents: results[index],
            };
         }
      }
      return {
         state: 'failed',
         documents: [],
      };
   });
}

/**
 * Tell whether the server answered an operation: `settle` found its result list.
 * @param {OperationResult} result - What became of the operation.
 * @returns {boolean} True for an `applied` or `partial` operation.
 */
function isAnswered(result) {
   return result.state === 'applied' || result.state === 'partial';
}

/**
 * The compendium pack an operation writes into. A top-level pack operation carries `pack` (`buildOperations`); an
 * embedded document takes its pack from its parent (`common/abstract/document.mjs`), so the parent is read too.
 * @param {SettleEntry} entry - The operation.
 * @returns {string | null} The pack id, or null for a world operation.
 */
function packOf(entry) {
   return entry.operation.pack ?? entry.parent?.pack ?? null;
}

/**
 * Tell whether the pack of an operation has left `game.packs`, for example because it was deleted while the batch ran.
 * Nothing about such an operation can be read or repaired.
 * @param {SettleEntry} entry - The operation.
 * @returns {boolean} True when the operation belongs to a pack the client no longer has.
 */
function packGone(entry) {
   /** @type {string | null} The pack of the operation. */
   const pack = packOf(entry);
   return pack !== null && game.packs.get(pack) === undefined;
}

/**
 * The top-level ancestor of a document: the document itself when it has no parent.
 * @param {object} document - A client document.
 * @returns {object} The document at the top of its parent chain.
 */
function rootOf(document) {
   /** @type {object} The ancestor reached so far. */
   let root = document;
   while (root.parent) {
      root = root.parent;
   }
   return root;
}

/**
 * The client collection that holds an operation's documents, found as Foundry's `#getCollection` finds it
 * (`client/data/client-backend.mjs`): a Folder inside a pack lives in the pack's `folders`, not in its document map.
 * @param {SettleEntry} entry - The operation whose documents the collection holds.
 * @returns {object | null} The embedded collection of the parent, the pack (or its `folders`), or the world
 * collection of the class; null when the operation's pack is gone.
 */
function clientCollection(entry) {
   /** @type {string} The class of the operation's documents. */
   const documentName = entry.operation.documentName;
   if (entry.parent) {
      return entry.parent.getEmbeddedCollection(documentName);
   }
   /** @type {string | null} The pack of the operation. */
   const packId = packOf(entry);
   if (packId !== null) {
      /** @type {object | undefined} The pack, absent once it is deleted. */
      const pack = game.packs.get(packId);
      if (pack === undefined) {
         return null;
      }
      return documentName === 'Folder' ? pack.folders : pack;
   }
   return game.collections.get(documentName);
}

/**
 * Ask the server which of the given documents it holds, without touching any client collection. A pack is read with
 * the call `CompendiumCollection#getDocuments` makes, but without its `set` into the pack cache; a `get` is allowed on
 * a locked pack (`common/abstract/backend.mjs`).
 * @param {SettleEntry} entry - The operation whose documents are asked for.
 * @param {string[]} ids - The ids to look for.
 * @returns {Promise<Map<string, object>>} The server's documents among the asked ids, by id.
 */
async function serverDocuments(entry, ids) {
   /** @type {{ database: { get: Function } }} The configured document class. */
   const documentClass = CONFIG[entry.operation.documentName].documentClass;
   /** @type {string | null} The pack of a top-level pack operation. */
   const pack = packOf(entry);
   // The list query `_id__in` finds world and pack documents in one read (MEASURED on Foundry 14.370: two of two
   // asked documents for each). A read under a parent answers through `parent` alone, also for a parent in a pack
   // (MEASURED on 14.370: one of one), and returns the parent's whole child list whatever the query.
   /** @type {Record<string, unknown>} The query of the read. */
   const query = { _id__in: ids };
   /** @type {object[]} The documents the server answered. */
   const answer = entry.parent
      ? await documentClass.database.get(documentClass, {
         query,
         parent: entry.parent,
      })
      : pack !== null
         ? await documentClass.database.get(documentClass, {
            query,
            pack,
         }, game.user)
         : await documentClass.database.get(documentClass, { query });
   return new Map(
      answer
         .filter((document) => ids.includes(document.id))
         .map((document) => [document.id, document]),
   );
}

/**
 * The root keys an echoed update entry has reverted: the top-level keys of the expanded entry without `_id` and
 * without the embedded collections of `documentClass.hierarchy`, plus each single embedded document field of the
 * hierarchy it wrote, such as a Token's `delta`. An embedded child of a collection is reverted by its own operation;
 * reverting it through its parent would swap child instances that open sheets hold. A single embedded document keeps
 * its live instance through a source update (`common/data/fields.mjs` `EmbeddedDocumentField#initialize`), so no
 * child instance is swapped. Keys outside the update are never touched, so a change another client made meanwhile
 * stays.
 * @param {{ hierarchy: Record<string, unknown> }} documentClass - The configured document class.
 * @param {Record<string, unknown>} update - One update entry, with its `_id`.
 * @returns {string[]} The keys to revert, in the order the entry writes them.
 */
function revertedKeys(documentClass, update) {
   return Object.keys(foundry.utils.expandObject(update)).filter(
      (key) => key !== '_id' &&
         (!(key in documentClass.hierarchy) ||
            documentClass.hierarchy[key] instanceof foundry.data.fields.EmbeddedDocumentField),
   );
}

/**
 * Tell whether an embedded operation's parent, or any ancestor of it, is a target of a delete operation sent before
 * the first failed operation. The failed delete and those after it never reach the server, so the parent is still
 * there and a read through it is evidence. A delete is matched by class, id, parent and pack, so a document of the
 * same id elsewhere does not count.
 * @param {SettleEntry} entry - The operation.
 * @param {SettleEntry[]} entries - The operations before the first failed one, in send order.
 * @returns {boolean} True when the batch deletes a document the operation lies under.
 */
function underDeletedParent(entry, entries) {
   /** @type {SettleEntry[]} The delete operations before the first failed one. */
   const deletes = entries.filter((other) => other.kind === 'delete');
   for (let ancestor = entry.parent; ancestor; ancestor = ancestor.parent) {
      if (deletes.some((other) => other.operation.documentName === ancestor.documentName &&
         other.operation.ids.includes(ancestor.id) &&
         (other.parent?.uuid ?? null) === (ancestor.parent?.uuid ?? null) &&
         packOf(other) === (ancestor.pack ?? null))) {
         return true;
      }
   }
   return false;
}

/**
 * Tell whether a path an update writes counts as evidence: a path below a child field of `documentClass.hierarchy`
 * (an embedded collection, or a single embedded document such as a Token's `delta`) is judged by no read of the
 * document itself, and `_stats` is written by the server whatever the update holds.
 * @param {{ hierarchy: Record<string, unknown> }} documentClass - The configured document class.
 * @param {PathWrite} write - One path the update writes.
 * @returns {boolean} True when the server copy at the path tells whether the update was written.
 */
function isJudged(documentClass, write) {
   /** @type {string} The root key of the path. */
   const root = write.path.split('.')[0];
   return root !== '_stats' && !(root in documentClass.hierarchy);
}

/**
 * The value a path holds once its update is written: nothing for a `ForcedDeletion`, the inner value of any other
 * operator, a plain object merged into the stored plain object as Foundry merges an update, else the sent value.
 * @param {PathWrite} write - One path the update writes.
 * @returns {unknown} The value the server copy holds at the path when the update was written.
 */
function writtenValue(write) {
   /**
    * The update operator classes.
    * @type {{ ForcedDeletion: Function, DataFieldOperator: Function & { get: Function } }}
    */
   const operators = foundry.data.operators;
   if (write.sent instanceof operators.ForcedDeletion) {
      return undefined;
   }
   if (write.sent instanceof operators.DataFieldOperator) {
      return operators.DataFieldOperator.get(write.sent);
   }
   return isPlainObject(write.sent) && isPlainObject(write.before)
      ? foundry.utils.mergeObject(write.before, write.sent, { inplace: false })
      : write.sent;
}

/**
 * Judge one path of an update against the server copy.
 * @param {object} server - The server copy of the updated document.
 * @param {PathWrite} write - One path the update writes.
 * @returns {'idle' | 'unwritten' | 'written' | 'other'} `idle` when the write would store what was already stored
 * (no evidence), `unwritten` when the server still holds the value from before the batch, `written` when it holds
 * the written value, `other` for anything else.
 */
function judgePath(server, write) {
   /** @type {unknown} The value the path holds once the update is written. */
   const written = writtenValue(write);
   if (foundry.utils.equals(written, write.before)) {
      return 'idle';
   }
   /** @type {unknown} What the server holds at the path. */
   const stored = storedValue(server, write.path);
   if (foundry.utils.equals(stored, write.before)) {
      return 'unwritten';
   }
   return foundry.utils.equals(stored, written) ? 'written' : 'other';
}

/**
 * Tell whether the server wrote one answered operation. Reads the server copy and changes nothing.
 *
 * An update is judged by the server copy alone, path by path, against the values recorded before the batch was sent
 * (`recordWrites` in `writeBatch.js`): the server still holding every value from before means not written, holding
 * every written value means written, anything else no verdict. The live client copy is not compared: the dry-run echo
 * of a failed batch can leave it as it was (MEASURED on Foundry 14.370), so it would equal the server copy of an
 * update that was never written. A path below a child field of the hierarchy, a `_stats` path and a path whose write
 * would store what was already stored are no evidence; an update with no other path gives no verdict.
 *
 * An embedded operation under a parent that a delete before the first failed operation deletes is no evidence either:
 * once the server has deleted the parent, a read through it finds no child whether or not the operation was written.
 * @param {SettleEntry} entry - The answered operation.
 * @param {object[]} documents - The documents Foundry reported for it.
 * @param {SettleEntry[]} entries - The operations before the first failed one, in send order.
 * @returns {Promise<boolean | null>} True when the server holds the operation's change, false when it holds none of
 * it, null when this cannot be told (a mixed answer, no judged path, a missing pack or server document, a parent a
 * delete before the failure deletes, a read that throws).
 */
async function checkWritten(entry, documents, entries) {
   if (packGone(entry) || underDeletedParent(entry, entries)) {
      return null;
   }
   try {
      if (entry.kind === 'create' || entry.kind === 'delete') {
         /** @type {string[]} The ids of the created or deleted documents. */
         const ids = entry.kind === 'create' ? documents.map((document) => document.id) : entry.operation.ids;
         /** @type {Map<string, object>} The documents the server holds among them. */
         const held = await serverDocuments(entry, ids);
         /** @type {boolean} Whether the server holds every one of them. */
         const all = ids.every((id) => held.has(id));
         if (held.size === 0) {
            return entry.kind === 'delete';
         }
         if (all) {
            return entry.kind === 'create';
         }
         return null;
      }
      /** @type {Function & { hierarchy: Record<string, unknown> }} The configured document class. */
      const documentClass = CONFIG[entry.operation.documentName].documentClass;
      /** @type {{ id: string, writes: PathWrite[] }[]} Each sent update entry with a judged path, with those paths. */
      const checked = entry.operation.updates
         .map((update) => ({
            id: update._id,
            writes: (entry.writes?.get(update._id) ?? []).filter((write) => isJudged(documentClass, write)),
         }))
         .filter((item) => item.writes.length > 0);
      if (checked.length === 0) {
         return null;
      }
      /** @type {Map<string, object>} The server copies of the updated documents. */
      const held = await serverDocuments(entry, checked.map((item) => item.id));
      /** @type {string[]} The verdict of every judged path that is evidence. */
      const verdicts = [];
      for (const item of checked) {
         /** @type {object | undefined} The server copy. */
         const server = held.get(item.id);
         if (server === undefined) {
            return null;
         }
         verdicts.push(...item.writes.map((write) => judgePath(server, write)).filter((verdict) => verdict !== 'idle'));
      }
      if (verdicts.length === 0) {
         return null;
      }
      if (verdicts.every((verdict) => verdict === 'written')) {
         return true;
      }
      return verdicts.every((verdict) => verdict === 'unwritten') ? false : null;
   } catch {
      return null;
   }
}

/**
 * Tell which of the server's two outcomes a failed batch had. An answered operation after the first failed one can
 * only come from the validation pass, so no read is needed. Otherwise the answered operations before the failure are
 * checked in order until one gives a verdict: the server wrote all of them or none.
 * @param {SettleEntry[]} entries - The operations, in send order.
 * @param {OperationResult[]} states - What `settle` made of them; at least one is `failed`.
 * @param {number} firstFailed - The position of the first failed operation.
 * @returns {Promise<'validation' | 'sequential' | null>} The outcome, or null when no check could tell it.
 */
async function decideOutcome(entries, states, firstFailed) {
   if (states.slice(firstFailed + 1).some((result) => isAnswered(result))) {
      return 'validation';
   }
   for (const [index, result] of states.slice(0, firstFailed).entries()) {
      if (!isAnswered(result)) {
         continue;
      }
      /** @type {boolean | null} Whether the server wrote this operation. */
      const written = await checkWritten(entries[index], result.documents, entries.slice(0, firstFailed));
      if (written !== null) {
         return written ? 'sequential' : 'validation';
      }
   }
   return null;
}

/**
 * Put the server's values back into a live document's source on the given root keys and `_stats`, without a server
 * write and without hooks, then do the client follow-through Foundry ran for the echo's update
 * (`client/data/client-backend.mjs`, `client-document.mjs` `_onUpdate`) step by step. `equals` compares both ways,
 * so a key the echo added inside an object (a new flag) counts as a difference, and `recursive: false` replaces each
 * reverted root key as a whole (`common/abstract/data.mjs` `updateSource`), so that key is removed. `_stats` is
 * reverted because the echo changed its `modifiedTime`. In-place revert of a world Actor, a pack Actor and a Token
 * leaves `toObject()` equal to the server copy on the reverted keys (MEASURED on Foundry 14.370).
 *
 * `document._onUpdate` is not called: it forwards to the system data model's and the placeable's handlers, and game
 * systems commonly start new writes there, which the repair must never do. The canvas is redrawn once for the whole
 * batch instead (`confirmAfterFailure`).
 * @param {object} document - The live client document.
 * @param {object} serverDocument - The server copy of the document.
 * @param {string[]} keys - The root keys the echoed update wrote.
 * @returns {Record<string, unknown> | null} The reverted values by key, or null when nothing differed.
 */
function revertToServer(document, serverDocument, keys) {
   /** @type {Record<string, unknown>} The server's data. */
   const server = serverDocument.toObject();
   /** @type {Record<string, unknown>} The client's data. */
   const client = document.toObject();
   /** @type {string[]} The keys on which the client differs from the server. */
   const changed = [
      ...keys,
      '_stats',
   ].filter((key) => !foundry.utils.equals(client[key], server[key]));
   if (changed.length === 0) {
      return null;
   }
   /** @type {Record<string, unknown>} The server's values of the differing keys. */
   const reverted = Object.fromEntries(changed.map((key) => [
      key,
      server[key],
   ]));
   document.updateSource(reverted, { recursive: false });
   document.render(false, {
      renderContext: `update${document.documentName}`,
      renderData: reverted,
   });
   if (!document.parent && document.pack && document.documentName !== 'Folder') {
      game.packs.get(document.pack).indexDocument(document);
   }
   if ('name' in reverted) {
      game.documentIndex.replaceDocument(document);
   }
   return reverted;
}

/**
 * Repair the client for one operation that is known to be an echo: remove a ghost create, put back a phantom delete,
 * revert a phantom update, then re-render the touched views once, as the echo's `_onModifyContents` did. A pack
 * collection's own `set` and `delete` keep `pack.index` right (`compendium-collection.mjs`). A read that throws, or
 * a pack that is gone, skips the operation, whose client copy then stays as the echo made it.
 * @param {SettleEntry} entry - The echoed operation.
 * @param {object[]} documents - The documents Foundry reported for it.
 * @returns {Promise<boolean>} True once the operation is repaired, false when it is skipped.
 */
async function repairEcho(entry, documents) {
   if (packGone(entry)) {
      return false;
   }
   /** @type {object} The client collection of the operation's documents; its pack is present. */
   const collection = clientCollection(entry);
   /** @type {Function & { hierarchy: Record<string, unknown>, fromSource: Function }} The configured document class. */
   const documentClass = CONFIG[entry.operation.documentName].documentClass;
   /** @type {string | null} The pack of the operation. */
   const pack = packOf(entry);
   if (entry.kind === 'create') {
      for (const document of documents) {
         collection.delete(document.id);
         game.documentIndex.removeDocument(document);
      }
   } else {
      /** @type {string[]} The ids the operation asked for. */
      const ids = entry.kind === 'delete'
         ? entry.operation.ids
         : entry.operation.updates.map((update) => update._id);
      /** @type {Map<string, object> | null} The server copies, or null when the read threw. */
      const held = await serverDocuments(entry, ids).catch(() => null);
      if (held === null) {
         return false;
      }
      if (entry.kind === 'delete') {
         for (const [id, document] of held) {
            if (collection.get(id) !== undefined) {
               continue;
            }
            // A top-level pack document comes back already bound to its pack (`client-backend.mjs`, `fromSource` with
            // `pack`); a world or embedded document is rebuilt with its parent and the parent's pack.
            /** @type {object} The document put back. */
            const restored = !entry.parent && pack !== null
               ? document
               : documentClass.fromSource(document.toObject(), {
                  parent: entry.parent,
                  pack,
               });
            collection.set(id, restored);
            game.documentIndex.addDocument(restored);
         }
      } else {
         for (const update of entry.operation.updates) {
            /** @type {object | undefined} The server copy. */
            const server = held.get(update._id);
            /** @type {object | undefined} The live client document. */
            const live = collection.get(update._id);
            if (server !== undefined && live !== undefined) {
               revertToServer(live, server, revertedKeys(documentClass, update));
            }
         }
      }
   }
   if (entry.parent) {
      entry.parent.reset();
      /** @type {object} The top-level ancestor of the parent. */
      const root = rootOf(entry.parent);
      // Index fields can be drawn from embedded data, so the root's pack index entry is rewritten.
      if (root.pack && root.documentName !== 'Folder') {
         game.packs.get(root.pack).indexDocument(root);
      }
      entry.parent.render(false);
   } else if (pack !== null) {
      game.packs.get(pack).render(false);
   } else {
      collection.render(false);
   }
   return true;
}

/**
 * After a failure, tell the outcome of the batch and act on it. Validation pass: every answered operation becomes
 * `echo` and is repaired, then the canvas is redrawn once when a touched document is the viewed scene or lies under
 * it, since `collection.set`, `collection.delete` and `updateSource` draw, move or destroy no placeable object. A
 * repair that throws skips the rest of its operation alone: the operation stays `echo` with its client copy part
 * repaired, its documents still count as touched for the redraw, and the other repairs, the redraw and the caller's
 * `WRITE_NOT_APPLIED` still follow. A repair skipped before it changed anything (a gone pack, a read that throws)
 * touches nothing.
 * Sequential pass: nothing changes, the client already holds what the server wrote. Unknown: every answered operation
 * before the failure becomes `unverified` and nothing is repaired, because the right repair is unknown.
 * @param {SettleEntry[]} entries - The operations.
 * @param {OperationResult[]} states - What `settle` made of them, at least one `failed`; changed in place.
 * @returns {Promise<void>} Resolves once every answered operation is settled and the client repaired.
 */
export async function confirmAfterFailure(entries, states) {
   /** @type {number} The position of the first failed operation. */
   const firstFailed = states.findIndex((result) => result.state === 'failed');
   /** @type {'validation' | 'sequential' | null} The outcome of the batch. */
   const outcome = await decideOutcome(entries, states, firstFailed);
   if (outcome === 'sequential') {
      return;
   }
   if (outcome === null) {
      for (const result of states.slice(0, firstFailed).filter((candidate) => isAnswered(candidate))) {
         result.state = 'unverified';
      }
      return;
   }
   /** @type {number[]} The positions of the echoed operations. */
   const echoed = states.flatMap((result, index) => (isAnswered(result) ? [index] : []));
   /** @type {number[]} The positions of the echoed operations whose repair changed or may have changed the client. */
   const touched = [];
   for (const index of echoed) {
      states[index].state = 'echo';
      /** @type {boolean} Whether the repair ran past its skip checks; a throw past them may have changed the client. */
      const started = await repairEcho(entries[index], states[index].documents).catch(() => true);
      if (started) {
         touched.push(index);
      }
   }
   /** @type {object | null | undefined} The viewed scene; absent in a client with the canvas off. */
   const scene = globalThis.canvas?.scene;
   if (!scene) {
      return;
   }
   /** @type {object[]} The top-level documents of the touched operations. */
   const roots = touched.flatMap((index) => (entries[index].parent
      ? [rootOf(entries[index].parent)]
      : states[index].documents));
   if (roots.some((root) => root.uuid === scene.uuid)) {
      // The scene is passed because a bare `draw()` draws the active scene, and the level keeps the viewer where they
      // were (`client/canvas/board.mjs` `draw`).
      await globalThis.canvas.draw(scene, { level: globalThis.canvas.level?.id });
   }
}

/**
 * Tell whether every operation was written or had nothing to write.
 * @param {OperationResult[]} states - What became of the operations.
 * @returns {boolean} True when the batch is complete.
 */
export function isComplete(states) {
   return states.every((result) => result.state === 'applied' || result.state === 'unchanged');
}

/**
 * Build the error for a batch that was not written in full: how many operations were applied and why the others were
 * not, then the first applied documents. An `unverified` operation is counted apart and its documents are not named.
 * @param {OperationResult[]} states - What became of the operations.
 * @returns {ScriptError} A `WRITE_NOT_APPLIED` error, at most 256 bytes.
 */
export function incomplete(states) {
   /**
    * Count the operations in a state.
    * @param {OperationState} state - The state to count.
    * @returns {number} How many operations are in that state.
    */
   const count = (state) => states.filter((result) => result.state === state).length;
   /** @type {string[]} The parts after the applied count, for the states that occurred. */
   const parts = [
      [
         'unchanged',
         'unchanged',
      ],
      [
         'partial',
         'partly cancelled by a hook',
      ],
      [
         'unverified',
         'unverified',
      ],
      [
         'cancelled',
         'cancelled by a hook',
      ],
      [
         'failed',
         'failed',
      ],
      [
         'echo',
         'not written',
      ],
   ]
      .filter(([state]) => count(state) > 0)
      .map(([state, label]) => `${count(state)} ${label}`);
   /** @type {string} The uuids of the applied documents, as many as fit. */
   const uuids = states
      .filter((result) => result.state === 'applied' || result.state === 'partial')
      .flatMap((result) => result.documents)
      .map((document) => document.uuid)
      .slice(0, 3)
      .join(', ');
   return new ScriptError(
      'WRITE_NOT_APPLIED',
      cleanForLog(
         `${count('applied')} of ${states.length} operations applied` +
            `${parts.length === 0 ? '' : `, ${parts.join(', ')}`}; the batch is not atomic` +
            `${uuids === '' ? '.' : `: ${uuids}.`}`,
         256,
      ),
   );
}
