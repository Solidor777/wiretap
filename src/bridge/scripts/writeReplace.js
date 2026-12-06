/**
 * `replace_document`: replace a document with the data given, Foundry's import semantics. The steps follow
 * `ClientDocument#importFromJSON` (`client/documents/abstract/client-document.mjs`, read on Foundry 14.364) with two
 * differences: the update fires the document hooks (`preUpdate*`, `update*`) where the core JSON import passes
 * `noHook: true`, and any primary document class is accepted where the core import takes world documents only.
 *
 * 1. `Document.fromImport(source)` builds the document from the data with strict validation. Foundry migrates data
 * over the socket (`migrateDocumentData`, which has no timeout) unless `_stats.coreVersion` equals the running core
 * version, so the caller's `_stats` is never used: `coreVersion` is always set to the running version. Invalid
 * embedded documents are dropped by Foundry (`dropInvalidEmbedded`), not reported.
 * 2. `toObject()` and the steps of `WorldCollection#fromCompendium` (`client/documents/abstract/world-collection.mjs`):
 * `_id`, `sort` and `active` are dropped and `ownership` is cleared recursively.
 * 3. The fields in `metadata.preserveOnImport` (`_id`, `sort`, `ownership`, `folder`, `active` for a Scene) are
 * dropped, so the live document keeps them; `_stats` is dropped too. `_stats` is Foundry's bookkeeping and an agent
 * cannot write it: outside restore mode, `_stats` is dropped from the data given and from the replacement at every
 * depth (the document and every embedded document), so a full read round-trips, and when the data given held any the
 * result carries the warning `STATS_DROPPED_WARNING` in `warnings`. Each embedded document that stays (matched by
 * `_id`) is then written with the live document's `_stats`, so the replace keeps its `compendiumSource`,
 * `duplicateSource` and `createdTime` (the scene view numbers documents by `createdTime`); a new embedded document
 * gets none and Foundry stamps it. Restore mode keeps the embedded `_stats` of the backup.
 * 4. `document.update(data, { diff: false, recursive: false })`.
 *
 * What the update writes (MEASURED live on a throwaway actor, Foundry 14.364): `toObject()` of the imported document
 * holds EVERY top-level field, with the schema default for each field the caller omitted, and `recursive: false`
 * replaces each top-level field as a whole. A field the data omits therefore resets to its default. That includes the
 * embedded collections: an omitted `items` or `effects` array empties the collection, so the embedded documents are
 * deleted, and an omitted `flags` leaves `{}`, so the flags of every module are lost. Callers send the whole document
 * (the shape of a full read) with the changes made in it.
 *
 * Wiretap's own records are the one exception: `flags.wiretap` of the document and of every embedded document that
 * stays (matched by `_id`) is carried over from the live document, and a `flags.wiretap` in the data is ignored, so
 * that a full read round-trips and no record can be forged or erased. Any other way of reaching the scope (a dotted
 * key, an operator prefix, a `flags` value that is not an object) is refused by the write guard.
 *
 * The call is guarded as a whole before it writes: `guardWrite` judges the data as given and then the replacement
 * that would be written (the schema defaults included), validated by step 1, and a dry run stops before step 4. A
 * replace is a change for the write permissions, and a delete as well when the replacement removes embedded
 * documents; `replaceDocument` asks for approval of what is set to ask (`approveWrite`) before it writes. A
 * `User` cannot be replaced: the import would reset its role, permissions and password to defaults; use
 * `update_documents`.
 *
 * Restore mode puts a backed-up document back as it was. A plain replace keeps the live `ownership`, `folder` and
 * `sort` (steps 2 and 3), so restore mode writes the backed-up `sort`, `folder` and `ownership` of the document, and
 * the `ownership` of each first-level embedded document that stays (matched by `_id`), back into the replacement when
 * the data holds them. Its first guard does not judge an `ownership` value equal to the live one, nor the
 * `{ default: 0 }` ownership of an embedded document that has no live counterpart, since writing either changes no
 * permission; any other `ownership` still needs `allowOwnershipWrites`.
 */

import { cleanForLog } from '$shared/logText.js';
import { exportDocument } from '~/bridge/scripts/canonical.js';
import { ScriptError } from '~/bridge/scripts/registry.js';
import { checkActAs, resolveActAs } from '~/bridge/scripts/writeActAs.js';
import { FLAG_SCOPE, keyNames } from '$shared/writeKeys.js';
import { isPlainObject, walkEmbedded } from '~/bridge/scripts/writeFields.js';
import { guardWrite } from '~/bridge/scripts/writeGuard.js';
import { approveWrite, checkReason } from '~/bridge/approvals/callApproval.js';
import {
   failuresOf,
   refuseUnsafeData,
   resolveWritable,
   settingKeyOf,
   validationError,
} from '~/bridge/scripts/writes.js';

/**
 * @typedef {object} ReplaceParams
 * @property {string} uuid - The document to replace, a world, embedded or pack document of a primary class.
 * @property {Record<string, unknown>} data - The new data of the document, the shape of a full read.
 * @property {boolean} [dryRun] - Validate and report; write nothing.
 * @property {boolean} [readback] - Add the canonical export of the replaced document as `exported`.
 * @property {string} [actAs] - The id of a user whose permission to update is checked in advance (advisory).
 * @property {string} [reason] - Why the agent replaces, shown to whoever is asked when the replace needs approval.
 * @property {import('~/bridge/approvals/callApproval.js').CallApproval} [approval] - The call's approval state; a
 * replace that needs approval is refused without it.
 */

/**
 * @typedef {object} ReplacedRow
 * @property {string} uuid - The replaced document.
 * @property {string[]} changed - The top-level fields written, in data order.
 * @property {boolean} [dryRun] - True when nothing was written.
 * @property {number} [dropped] - How many embedded documents (nested ones included) the replacement removes; absent
 * when none.
 * @property {Record<string, unknown>} [exported] - The canonical export, only when read-back was requested.
 * @property {true} [partial] - Set with `exported` when the export left part of the document out at a redaction bound.
 * @property {string[]} [warnings] - What the replace left out of the data given; absent when nothing was left out.
 */

/**
 * @typedef {object} ReplacePlan
 * @property {object} target - The live document to replace.
 * @property {Record<string, unknown>} replacement - The data the update writes.
 * @property {string[]} changed - The top-level fields the replacement writes, in data order.
 * @property {number} dropped - How many embedded documents (nested ones included) the replacement removes.
 * @property {boolean} dryRun - True when the replace is only previewed.
 * @property {string[]} warnings - What the replace left out of the data given, for the result.
 */

/**
 * @typedef {object} PrepareReplaceParams
 * @property {string} uuid - The document to replace, a world, embedded or pack document of a primary class.
 * @property {Record<string, unknown>} data - The new data of the document, the shape of a full read.
 * @property {boolean} [dryRun] - Validate and report; write nothing.
 * @property {string} [actAs] - The id of a user whose permission to update is checked in advance (advisory).
 * @property {boolean} [restore] - Restore mode: write the backed-up `sort`, `folder` and `ownership` back.
 * @property {import('~/bridge/approvals/needs.js').NeedList} [needs] - Receives what needs approval;
 * required for a call that is not a preview, a restore's dry run included.
 */

// The top-level fields restore mode writes back from the data: the ones a plain replace keeps live.
const RESTORED_FIELDS = Object.freeze([
   'sort',
   'folder',
   'ownership',
]);

// The ownership an embedded document is created with when its data names none, which grants no permission.
const DEFAULT_OWNERSHIP = Object.freeze({ default: 0 });

/**
 * The field of Foundry's bookkeeping of a document, which an agent's replacement data may not write.
 * @type {string}
 */
const STATS_KEY = '_stats';

/**
 * The warning a replace result carries when `_stats` was dropped from the data given.
 * @type {string}
 */
export const STATS_DROPPED_WARNING = '_stats is read-only: it was dropped from the replacement and not written';

/**
 * Remove `_stats` from a document's data and from every embedded document in it, at any depth, in place. A key counts
 * by its first segment read through `keyNames`, so a dotted key into `_stats` is removed too.
 * @param {Function} documentClass - The document class of the root data.
 * @param {Record<string, unknown>} root - The data tree, a copy the caller owns.
 * @returns {boolean} True when any `_stats` was removed.
 * @throws {ScriptError} `ARGS_INVALID` when the data nests embedded documents past the depth the walk follows.
 */
function dropStats(documentClass, root) {
   /** @type {boolean} Whether a `_stats` key was removed. */
   let removed = false;
   walkEmbedded(documentClass, root, undefined, (model, data) => {
      for (const key of Object.keys(data)) {
         if (keyNames(key)[0] === STATS_KEY) {
            delete data[key];
            removed = true;
         }
      }
   });
   return removed;
}

/**
 * Remove the `wiretap` scope from every `flags` object of a data tree, in place, so a full read can be sent back.
 * Only a structured `flags: { wiretap: ... }` is removed; any other way of naming the scope stays for the guard.
 * @param {unknown} root - The data tree, a copy the caller owns.
 * @returns {void}
 */
export function stripWiretapFlags(root) {
   /** @type {unknown[]} Nodes still to visit. */
   const pending = [root];
   /** @type {Set<unknown>} Nodes already visited, so a cyclic value ends. */
   const seen = new Set();
   while (pending.length > 0) {
      /** @type {unknown} The node to visit. */
      const node = pending.pop();
      if (typeof node !== 'object' || node === null || seen.has(node)) {
         continue;
      }
      seen.add(node);
      if (Array.isArray(node)) {
         pending.push(...node);
         continue;
      }
      if (isPlainObject(node.flags) && Object.hasOwn(node.flags, FLAG_SCOPE)) {
         delete node.flags[FLAG_SCOPE];
      }
      pending.push(...Object.values(node));
   }
}

/**
 * Copy the `flags.wiretap` record of a live document and of its surviving embedded documents into the replacement,
 * in place. An embedded document survives when the replacement holds an element with the same `_id`; the schema finds
 * the embedded documents of every kind and depth (collections, a single embedded document, a token delta).
 * @param {Record<string, unknown>} replacement - The data that will be written.
 * @param {Record<string, unknown>} live - `toObject()` of the live document.
 * @param {{ schema: object }} documentClass - The class of both.
 * @returns {void}
 */
function carryWiretapFlags(replacement, live, documentClass) {
   walkEmbedded(documentClass, live, replacement, (model, liveData, replacementData) => {
      /** @type {unknown} The live record. */
      const record = liveData.flags?.[FLAG_SCOPE];
      if (replacementData !== undefined && record !== undefined) {
         replacementData.flags = {
            ...replacementData.flags,
            [FLAG_SCOPE]: structuredClone(record),
         };
      }
   });
}

/**
 * Copy the live `_stats` of each surviving embedded document into the replacement, in place, so the write keeps
 * Foundry's bookkeeping of the documents that stay. An embedded document survives when the replacement holds an
 * element with the same `_id`; the root document is skipped, since its `_stats` is left out of the write.
 * @param {Record<string, unknown>} replacement - The data that will be written, without any `_stats`.
 * @param {Record<string, unknown>} live - `toObject()` of the live document.
 * @param {{ schema: object }} documentClass - The class of both.
 * @returns {void}
 */
function carryLiveStats(replacement, live, documentClass) {
   walkEmbedded(documentClass, live, replacement, (model, liveData, replacementData) => {
      if (liveData !== live && replacementData !== undefined && liveData[STATS_KEY] !== undefined) {
         replacementData[STATS_KEY] = structuredClone(liveData[STATS_KEY]);
      }
   });
}

/**
 * Count the embedded documents of every kind and depth that a replacement removes: those of the live data that the
 * replacement has no element with the same `_id` (or no value, for a single embedded document) for, with everything
 * inside them, and the same inside the documents that stay. Embedded data models that are not documents are not
 * counted.
 * @param {Record<string, unknown>} live - `toObject()` of the live document.
 * @param {Record<string, unknown>} replacement - The replacement data for the same document.
 * @param {{ schema: object }} documentClass - The class of both.
 * @returns {number} How many embedded documents are removed.
 */
function droppedEmbedded(live, replacement, documentClass) {
   /** @type {number} The documents removed so far. */
   let dropped = 0;
   walkEmbedded(documentClass, live, replacement, (model, liveData, replacementData) => {
      if (replacementData === undefined && model.documentName !== undefined) {
         dropped += 1;
      }
   });
   return dropped;
}

/**
 * Build the data an update writes from the data a caller gave, by the import steps above.
 * @param {Function} documentClass - The document class of the target.
 * @param {object} target - The live document.
 * @param {Record<string, unknown>} data - The data the caller gave.
 * @returns {Promise<Record<string, unknown>>} The replacement data, with the schema defaults of omitted fields.
 * @throws {ScriptError} `VALIDATION_FAILED` when Foundry rejects the data as invalid; any other error passes through.
 */
async function replacementOf(documentClass, target, data) {
   /** @type {Record<string, unknown>} A copy of the data that carries the running core version. */
   const source = foundry.utils.deepClone(data);
   source._stats = {
      ...source._stats,
      coreVersion: game.version,
   };
   /** @type {{ toObject: () => Record<string, unknown> }} The document built with strict validation. */
   let imported;
   try {
      imported = await documentClass.fromImport(source, {
         parent: target.parent,
         pack: target.pack,
      });
   } catch (error) {
      if (error instanceof foundry.data.validation.DataModelValidationError) {
         throw validationError(failuresOf(error, ''), 1, 1);
      }
      throw error;
   }
   /** @type {Record<string, unknown>} The data of the imported document. */
   const replacement = imported.toObject();
   delete replacement._id;
   delete replacement.sort;
   delete replacement.active;
   documentClass._clearFieldsRecursively(replacement, ['ownership']);
   for (const key of documentClass.metadata.preserveOnImport) {
      delete replacement[key];
   }
   delete replacement._stats;
   return replacement;
}

/**
 * Judge a replace with the write guard: the data as given, or the replacement that would be written.
 * @param {object} target - The live document.
 * @param {Record<string, unknown>} values - The data or the replacement.
 * @param {boolean} dryRun - Whether the replace is only previewed, which the write permissions never judge.
 * @param {import('~/bridge/approvals/needs.js').NeedList | undefined} needs - Receives what needs approval.
 * @param {boolean} [drops] - Whether the replacement removes embedded documents, which is a delete as well.
 * @returns {void}
 * @throws {ScriptError} `GATE_DENIED`.
 */
function guardReplace(target, values, dryRun, needs, drops = false) {
   /** @type {string} The class of the document. */
   const documentName = target.documentName;
   guardWrite({
      documentName,
      action: 'change',
      subjects: [target],
      drops,
      needs,
      dryRun,
      values: [values],
      ...(documentName === 'Setting'
         ? {
            settingTargets: [
               settingKeyOf(target.key),
               ...('key' in values ? [settingKeyOf(values.key)] : []),
            ],
         }
         : {}),
   });
}

/**
 * Find the member of an embedded data array that has a given `_id`.
 * @param {unknown} members - The embedded data array, or any other value.
 * @param {unknown} id - The `_id` to find.
 * @returns {Record<string, unknown> | undefined} The member, or undefined when there is none.
 */
function memberWithId(members, id) {
   if (!Array.isArray(members) || typeof id !== 'string') {
      return undefined;
   }
   return members.find((member) => isPlainObject(member) && member._id === id);
}

/**
 * Build the data the first guard of a restore judges: the data without each `ownership` that equals its live
 * counterpart (the document's own, and each first-level embedded document's matched by `_id`), and without an embedded
 * document's `{ default: 0 }` ownership when it has no live counterpart. Writing either value changes no permission.
 * @param {Record<string, unknown>} given - The data to restore, without Wiretap records.
 * @param {Record<string, unknown>} live - `toObject()` of the live document.
 * @param {{ hierarchy: Record<string, unknown> }} documentClass - The class of both; the keys of its `hierarchy`
 * are the first-level embedded collections.
 * @returns {Record<string, unknown>} A shallow copy of the data with those values left out.
 */
function withoutUnchangedOwnership(given, live, documentClass) {
   /** @type {Record<string, unknown>} The data to judge. */
   const judged = { ...given };
   if (Object.hasOwn(judged, 'ownership') && foundry.utils.equals(judged.ownership, live.ownership)) {
      delete judged.ownership;
   }
   for (const collection of Object.keys(documentClass.hierarchy)) {
      if (!Array.isArray(judged[collection])) {
         continue;
      }
      judged[collection] = judged[collection].map((member) => {
         if (!isPlainObject(member) || !Object.hasOwn(member, 'ownership')) {
            return member;
         }
         /** @type {Record<string, unknown> | undefined} The live embedded document with the same `_id`. */
         const counterpart = memberWithId(live[collection], member._id);
         /** @type {boolean} Whether writing the ownership changes no permission. */
         const unchanged = counterpart === undefined
            ? foundry.utils.equals(member.ownership, DEFAULT_OWNERSHIP)
            : foundry.utils.equals(member.ownership, counterpart.ownership);
         if (!unchanged) {
            return member;
         }
         /** @type {Record<string, unknown>} The member without its ownership. */
         const rest = { ...member };
         delete rest.ownership;
         return rest;
      });
   }
   return judged;
}

/**
 * Write the backed-up `sort`, `folder` and `ownership` of a document, and the `ownership` of each first-level
 * embedded document (matched by `_id`), into the replacement, in place, where the data holds them.
 * @param {Record<string, unknown>} replacement - The data that will be written.
 * @param {Record<string, unknown>} given - The data to restore.
 * @param {{ hierarchy: Record<string, unknown> }} documentClass - The class whose hierarchy lists the collections.
 * @returns {void}
 */
function restoreKeptFields(replacement, given, documentClass) {
   for (const key of RESTORED_FIELDS) {
      if (Object.hasOwn(given, key)) {
         replacement[key] = foundry.utils.deepClone(given[key]);
      }
   }
   for (const collection of Object.keys(documentClass.hierarchy)) {
      if (!Array.isArray(replacement[collection])) {
         continue;
      }
      for (const member of replacement[collection]) {
         /** @type {Record<string, unknown> | undefined} The backed-up embedded document with the same `_id`. */
         const backedUp = isPlainObject(member) ? memberWithId(given[collection], member._id) : undefined;
         if (backedUp !== undefined && Object.hasOwn(backedUp, 'ownership')) {
            member.ownership = foundry.utils.deepClone(backedUp.ownership);
         }
      }
   }
}

/**
 * Check, guard and build a replace without writing: every check of `replaceDocument`, in its order, ending before the
 * update. See the file header for the semantics and for restore mode.
 * @param {PrepareReplaceParams} params - What to replace.
 * @returns {Promise<ReplacePlan>} The plan to run.
 * @throws {ScriptError} `ARGS_INVALID`, `DOC_NOT_FOUND`, `PATH_UNSAFE_VALUE`, `GATE_DENIED`, `VALIDATION_FAILED` or
 * `ACT_AS_DENIED`.
 */
export async function prepareReplace({ uuid, data, dryRun = false, actAs, restore = false, needs }) {
   if (!isPlainObject(data)) {
      throw new ScriptError('ARGS_INVALID', 'data must be a JSON object.');
   }
   refuseUnsafeData(data);
   /** @type {Awaited<ReturnType<typeof resolveWritable>>} The live document to replace. */
   const target = await resolveWritable(uuid);
   /** @type {string} The class of the document. */
   const documentName = target.documentName;
   if (!CONST.PRIMARY_DOCUMENT_TYPES.includes(documentName)) {
      throw new ScriptError(
         'ARGS_INVALID',
         `${cleanForLog(documentName, 48)} cannot be replaced; use update_documents with op replace.`,
      );
   }
   if (documentName === 'User') {
      throw new ScriptError(
         'ARGS_INVALID',
         'A User cannot be replaced: the import resets role, permissions and password. Use update_documents.',
      );
   }
   /** @type {Record<string, unknown>} The data without any Wiretap record, which a caller cannot write. */
   const given = foundry.utils.deepClone(data);
   stripWiretapFlags(given);
   /** @type {Function} The configured document class of the target. */
   const documentClass = CONFIG[documentName].documentClass;
   /** @type {boolean} Whether `_stats` was dropped from the agent's data; a restore writes the backup's own. */
   const statsDropped = !restore && dropStats(documentClass, given);
   guardReplace(
      target,
      restore ? withoutUnchangedOwnership(given, target.toObject(), documentClass) : given,
      dryRun,
      needs,
   );
   /** @type {{ id: string, name?: string } | null} The advisory user, if any. */
   const actAsUser = resolveActAs(actAs);
   /** @type {Record<string, unknown>} The data an update writes. */
   const replacement = await replacementOf(documentClass, target, given);
   if (!restore) {
      // The import fills each embedded document's `_stats` with defaults; none of it is the agent's to write.
      dropStats(documentClass, replacement);
   }
   /** @type {Record<string, unknown>} The live data. */
   const live = target.toObject();
   /** @type {number} How many embedded documents the replacement removes. */
   const dropped = droppedEmbedded(live, replacement, documentClass);
   guardReplace(target, replacement, dryRun, needs, dropped > 0);
   carryWiretapFlags(replacement, live, documentClass);
   if (restore) {
      restoreKeptFields(replacement, given, documentClass);
   } else {
      carryLiveStats(replacement, live, documentClass);
   }
   checkActAs(actAsUser, 'update', [
      {
         document: target,
         data: replacement,
      },
   ]);
   return {
      target,
      replacement,
      changed: Object.keys(replacement),
      dropped,
      dryRun,
      warnings: statsDropped ? [STATS_DROPPED_WARNING] : [],
   };
}

/**
 * Write a prepared replace: `update(data, { diff: false, recursive: false })` with the document hooks.
 * @param {ReplacePlan} plan - A plan from `prepareReplace`.
 * @param {boolean} [readback] - Add the canonical export of the replaced document as `exported`.
 * @param {import('~/bridge/approvals/callApproval.js').CallApproval} [approval] - The call's approval state; a
 * cancelled call writes nothing.
 * @returns {Promise<ReplacedRow>} The acknowledgement: the uuid and the top-level fields written.
 * @throws {ScriptError} `APPROVAL_DENIED` when the call was cancelled, `WRITE_NOT_APPLIED` when a hook cancelled
 * the update.
 */
export async function runReplace(plan, readback = false, approval = undefined) {
   approval?.stopIfCancelled();
   /** @type {object | undefined} The updated document, or undefined when a hook cancelled the update. */
   const updated = await plan.target.update(foundry.utils.deepClone(plan.replacement), {
      diff: false,
      recursive: false,
   });
   if (updated === undefined) {
      throw new ScriptError('WRITE_NOT_APPLIED', 'A hook cancelled the replacement; nothing was written.');
   }
   /** @type {ReplacedRow} The acknowledgement. */
   const row = {
      uuid: plan.target.uuid,
      changed: plan.changed,
      ...(plan.dropped > 0 ? { dropped: plan.dropped } : {}),
      ...(plan.warnings.length > 0 ? { warnings: plan.warnings } : {}),
   };
   if (readback) {
      /** @type {ReturnType<typeof exportDocument>} The canonical export, or its refusal. */
      const exported = exportDocument(plan.target, {});
      if (exported.ok) {
         row.exported = exported.data;
         if (exported.partial === true) {
            row.partial = true;
         }
      }
   }
   return row;
}

/**
 * Replace a document with the data given. See the file header for the exact semantics.
 * @param {ReplaceParams} params - What to replace.
 * @returns {Promise<ReplacedRow>} The acknowledgement: the uuid and the top-level fields written.
 * @throws {ScriptError} `ARGS_INVALID`, `DOC_NOT_FOUND`, `PATH_UNSAFE_VALUE`, `GATE_DENIED`, `APPROVAL_DENIED`,
 * `APPROVAL_STALE`, `VALIDATION_FAILED`, `ACT_AS_DENIED` or `WRITE_NOT_APPLIED`.
 */
export async function replaceDocument({ uuid, data, dryRun = false, readback = false, actAs, reason, approval }) {
   /** @type {string | undefined} The reason that passed the length check, shown with the approval question. */
   const checkedReason = checkReason(reason);
   /** @type {ReplacePlan} The checked replace. */
   const plan = await approveWrite(approval, {
      dryRun,
      reason: checkedReason,
   }, (needs) => prepareReplace({
      uuid,
      data,
      dryRun,
      actAs,
      needs,
   }));
   if (plan.dryRun) {
      return {
         uuid: plan.target.uuid,
         changed: plan.changed,
         dryRun: true,
         ...(plan.dropped > 0 ? { dropped: plan.dropped } : {}),
         ...(plan.warnings.length > 0 ? { warnings: plan.warnings } : {}),
      };
   }
   return runReplace(plan, readback, approval);
}
