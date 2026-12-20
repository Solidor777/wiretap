/**
 * `batch`: creates, updates and deletes in one `foundry.documents.modifyBatch` call (`foundry.documents.modifyBatch`
 * and `ClientDatabaseBackend#modifyDocumentBatch`, read in Foundry 14.364).
 *
 * What Foundry does with a batch (read in `client/data/client-backend.mjs` and in the socket handler of the
 * `modifyDocumentBatch` event in `dist/database/backend/server-backend.mjs`; the handler's private name differs
 * between builds, so the behaviour is cited, not the name): the client runs every operation through its own pre-write
 * workflow, then the server validates every request first (a dry run of each) and writes nothing when one fails, and
 * otherwise applies the requests one by one and stops at the first failure. There is no rollback, so the batch is NOT
 * atomic although the doc comment of `modifyBatch` says it is: the requests before a failing one stay applied. The
 * client swallows the errors of both passes (a notification) and returns only the documents of the requests that were
 * answered without an error. `writeBatchSettle.js` reads the outcome from those documents, checks it against the
 * server after a failure and repairs the client view.
 *
 * Every sub-operation is planned by the same planners as `create_documents`, `update_documents` and
 * `delete_documents`, so each one passes the write guard, Foundry's validation and the `actAs` check before the first
 * write, and a dry run stops there. The operations are sent in a fixed order: creates, updates, deletes. An operation
 * cannot refer to a document an earlier operation creates.
 */

import { cleanForLog } from '$shared/logText.js';
import { ScriptError } from '~/bridge/scripts/registry.js';
import { resolveActAs } from '~/bridge/scripts/writeActAs.js';
import { createId } from '~/bridge/scripts/writeArgs.js';
import { approveWrite, checkReason } from '~/bridge/approvals/callApproval.js';
import { confirmAfterFailure, incomplete, isComplete, settle } from '~/bridge/scripts/writeBatchSettle.js';
import { storedValue, watchPaths } from '~/bridge/scripts/writePaths.js';
import {
   deletionRows,
   groupDeletions,
   prepareCreate,
   prepareDeletes,
   prepareUpdates,
   rowOf,
} from '~/bridge/scripts/writes.js';

/**
 * @typedef {object} BatchParams
 * @property {object[]} [creates] - Create entries `{ documentName, data[], parentUuid?, pack?, keepId? }`.
 * @property {object[]} [updates] - Update entries `{ uuid, patches[] }`, one per document.
 * @property {string[]} [deletes] - The uuids to delete.
 * @property {boolean} [dryRun] - Validate and report; write nothing.
 * @property {string} [actAs] - The id of a user whose permission is checked in advance (advisory).
 * @property {string} [reason] - Why the agent writes, shown to whoever is asked when the batch needs approval.
 * @property {import('~/bridge/approvals/callApproval.js').CallApproval} [approval] - The call's approval state; a
 * batch that needs approval is refused without it.
 */

/**
 * @typedef {object} BatchOperation
 * @property {'create' | 'update' | 'delete'} kind - What the operation does.
 * @property {number} expected - How many documents Foundry should report for the operation.
 * @property {object | null} parent - The parent document of an embedded operation, or null. Foundry deletes it from
 * the operation while sending.
 * @property {object} operation - The operation object handed to `modifyBatch`.
 * @property {string[]} [ids] - The id each document of a create operation is sent with, in data order.
 * @property {import('~/bridge/scripts/writes.js').UpdatePlan} [plan] - The update plan, for an update operation.
 * @property {string} [collection] - The embedded collection name of an embedded update, if it is one.
 * @property {Map<string, import('~/bridge/scripts/writeBatchSettle.js').PathWrite[]>} [writes] - For an update, the
 * paths each document of the operation writes, by document id (`recordWrites`).
 */

/**
 * Collect the documents an update plan writes: the document itself when it has own paths, and embedded children.
 * @param {import('~/bridge/scripts/writes.js').UpdatePlan} plan - An update plan.
 * @returns {object[]} The documents the plan writes.
 */
function updatedDocuments(plan) {
   return [
      ...(plan.paths.length > 0 ? [plan.document] : []),
      ...plan.embedded.flatMap((group) => group.entries.map((item) => item.document)),
   ];
}

/**
 * Refuse a batch that deletes a document it also updates, or deletes the parent of an updated child.
 * @param {import('~/bridge/scripts/writes.js').UpdatePlan[]} plans - The update plans.
 * @param {object[]} deleted - The documents to delete.
 * @returns {void}
 * @throws {ScriptError} `ARGS_INVALID`.
 */
function checkConflicts(plans, deleted) {
   /** @type {Set<string>} The canonical uuids to delete. */
   const doomed = new Set(deleted.map((document) => document.uuid));
   for (const plan of plans) {
      for (const document of updatedDocuments(plan)) {
         for (let ancestor = document; ancestor; ancestor = ancestor.parent) {
            if (doomed.has(ancestor.uuid)) {
               throw new ScriptError('ARGS_INVALID', 'A batch may not update a document it also deletes.');
            }
         }
      }
   }
}

/**
 * Build the operations of a prepared batch, in the order creates, updates, deletes.
 *
 * Every created document is sent with an id under `keepId: true` (`createId`: the kept `_id` under `keepId`, else a
 * fresh id), as `runCreate` does: the server answers a create in the order its `createNewId` lookups finish
 * (`dist/database/backend/server-backend.mjs` `_createDocuments`, which the batch handler reaches through
 * `modifyDocument`), so only the ids link the answer to the data.
 * @param {import('~/bridge/scripts/writes.js').CreatePlan[]} creates - The create plans.
 * @param {import('~/bridge/scripts/writes.js').UpdatePlan[]} updates - The update plans.
 * @param {object[]} deleted - The documents to delete.
 * @returns {BatchOperation[]} The operations with what each should report.
 */
export function buildOperations(creates, updates, deleted) {
   /** @type {BatchOperation[]} The operations built so far, in send order. */
   const operations = [];
   for (const plan of creates) {
      /** @type {Record<string, unknown>[]} The data to send, each with the id its document is created with. */
      const data = plan.payload.map((item) => ({
         ...item,
         _id: createId(item, plan.keepId),
      }));
      operations.push({
         kind: 'create',
         expected: plan.payload.length,
         parent: plan.target.parent ?? null,
         ids: data.map((item) => item._id),
         operation: {
            action: 'create',
            documentName: plan.documentName,
            data,
            keepId: true,
            ...(plan.target.parent ? { parent: plan.target.parent } : {}),
            ...(plan.target.pack === null ? {} : { pack: plan.target.pack }),
         },
      });
   }
   for (const plan of updates) {
      if (plan.paths.length > 0) {
         operations.push({
            kind: 'update',
            expected: 1,
            parent: plan.document.parent ?? null,
            plan,
            operation: {
               action: 'update',
               documentName: plan.document.documentName,
               updates: [
                  {
                     ...plan.changes,
                     _id: plan.document.id,
                  },
               ],
               ...(plan.document.parent ? { parent: plan.document.parent } : {}),
               ...(plan.document.pack ? { pack: plan.document.pack } : {}),
            },
         });
      }
      for (const group of plan.embedded) {
         operations.push({
            kind: 'update',
            expected: group.entries.length,
            parent: plan.document,
            plan,
            collection: group.collection,
            operation: {
               action: 'update',
               documentName: group.documentName,
               updates: group.entries.map((item) => ({
                  ...item.changes,
                  _id: item._id,
               })),
               parent: plan.document,
            },
         });
      }
   }
   for (const group of groupDeletions(deleted)) {
      operations.push({
         kind: 'delete',
         expected: group.ids.length,
         parent: group.parent ?? null,
         operation: {
            action: 'delete',
            documentName: group.documentName,
            ids: group.ids,
            ...(group.parent ? { parent: group.parent } : {}),
            ...(group.pack === null ? {} : { pack: group.pack }),
         },
      });
   }
   return operations;
}

/**
 * Remember the stored values of every path the updates of a batch write, before it is sent.
 * @param {import('~/bridge/scripts/writes.js').UpdatePlan[]} plans - The update plans.
 * @returns {Map<object, ReturnType<typeof watchPaths>>} Tells the changed paths, by the live document that is updated.
 */
function watchUpdates(plans) {
   return new Map(plans.flatMap((plan) => [
      [
         plan.document,
         watchPaths(plan.document, plan.paths),
      ],
      ...plan.embedded.flatMap((group) => group.entries.map((item) => [
         item.document,
         watchPaths(item.document, item.paths, `${group.collection}.${item._id}.`),
      ])),
   ]));
}

/**
 * Record on each update operation, before the batch is sent, every path each of its documents writes with the value
 * the document stores there and the value sent. After a failed batch the settle step judges an update by the server
 * copy against these values: the dry-run echo of a failed batch can leave the client copy as it was (MEASURED on
 * Foundry 14.370), so the client copy tells nothing.
 * @param {BatchOperation[]} operations - The operations to send; each update gets its `writes`.
 * @returns {void}
 */
function recordWrites(operations) {
   for (const entry of operations.filter((candidate) => candidate.kind === 'update')) {
      /** @type {Array<{ document: object, changes: Record<string, unknown> }>} The documents and their changes. */
      const targets = entry.collection === undefined
         ? [
            {
               document: entry.plan.document,
               changes: entry.plan.changes,
            },
         ]
         : entry.plan.embedded
            .filter((group) => group.collection === entry.collection)
            .flatMap((group) => group.entries.map((item) => ({
               document: item.document,
               changes: item.changes,
            })));
      entry.writes = new Map(targets.map(({ document, changes }) => [
         document.id,
         Object.entries(changes).map(([path, sent]) => ({
            path,
            before: foundry.utils.deepClone(storedValue(document, path)),
            sent: foundry.utils.deepClone(sent),
         })),
      ]));
   }
}

/**
 * Build the acknowledgement of an applied batch from what Foundry reported.
 * @param {BatchOperation[]} operations - The operations that were sent.
 * @param {import('~/bridge/scripts/writeBatchSettle.js').OperationResult[]} states - What became of each operation.
 * @param {object[]} deleted - The documents deleted.
 * @param {ReturnType<typeof watchUpdates>} watched - Tells the changed paths of each updated document.
 * @returns {{ created: object[], updated: object[], deleted: object[] }} The rows by kind.
 */
function acknowledge(operations, states, deleted, watched) {
   /** @type {object[]} The created rows. */
   const created = [];
   /** @type {Map<object, Set<string>>} The paths changed per update plan. */
   const applied = new Map();
   for (const [index, entry] of operations.entries()) {
      if (entry.kind === 'create') {
         /** @type {Map<string, object>} The created documents by id, in whatever order Foundry answered. */
         const byId = new Map(states[index].documents.map((document) => [
            document.id,
            document,
         ]));
         created.push(...entry.ids.map((id) => rowOf(byId.get(id), false)));
      } else if (entry.kind === 'update') {
         if (!applied.has(entry.plan)) {
            applied.set(entry.plan, new Set());
         }
         /** @type {Map<string, object>} The documents Foundry reported updated, by id. */
         const byId = new Map(states[index].documents.map((document) => [
            document.id,
            document,
         ]));
         /** @type {object[]} The live documents the operation addresses. */
         const targets = entry.collection === undefined
            ? [entry.plan.document]
            : entry.plan.embedded
               .filter((group) => group.collection === entry.collection)
               .flatMap((group) => group.entries.map((item) => item.document));
         for (const target of targets.filter((candidate) => byId.has(candidate.id))) {
            for (const path of watched.get(target)(byId.get(target.id))) {
               applied.get(entry.plan).add(path);
            }
         }
      }
   }
   return {
      created,
      updated: [...applied.entries()].map(([plan, paths]) => ({
         uuid: plan.document.uuid,
         changed: plan.patches.map((patch) => patch.path).filter((path) => paths.has(path)),
      })),
      deleted: deletionRows(deleted),
   };
}

/**
 * Run creates, updates and deletes as one batch. See the file header for what Foundry guarantees.
 * @param {BatchParams} params - The operations.
 * @returns {Promise<{ created: object[], updated: object[], deleted: object[], dryRun?: true, warnings?: string[] }>}
 * The rows by kind, with `warnings` (each warning once) when a create dropped `_stats` from the data given.
 * The created rows come create entry by create entry, each entry's documents in data order, whatever order Foundry
 * answers in; one updated row per update entry, in the order given; one deleted row per uuid, in the order given.
 * @throws {ScriptError} `ARGS_INVALID`, `DOC_NOT_FOUND`, `PACK_LOCKED`, `GATE_DENIED`, `VALIDATION_FAILED`,
 * `DELETE_REFUSED`, `ACT_AS_DENIED` or `WRITE_NOT_APPLIED`.
 */
export async function batchDocuments({
   creates = [],
   updates = [],
   deletes = [],
   dryRun = false,
   actAs,
   reason,
   approval,
}) {
   /** @type {string | undefined} The reason that passed the length check, shown with the approval question. */
   const checkedReason = checkReason(reason);
   if (!Array.isArray(creates) || !Array.isArray(updates) || !Array.isArray(deletes)) {
      throw new ScriptError('ARGS_INVALID', 'creates, updates and deletes must be lists.');
   }
   if (creates.length + updates.length + deletes.length === 0) {
      throw new ScriptError('ARGS_INVALID', 'Give at least one create, update or delete.');
   }
   /** @type {{ id: string, name?: string } | null} The advisory user, if any. */
   const actAsUser = resolveActAs(actAs);
   // The whole planning block is one approval unit, so a batch asks once for every area and action it needs.
   const { createPlans, updatePlans, deleted } = await approveWrite(approval, {
      dryRun,
      reason: checkedReason,
   }, async (needs) => {
      /** @type {import('~/bridge/scripts/writes.js').CreatePlan[]} The checked plan of each create entry. */
      const planned = [];
      for (const [index, entry] of creates.entries()) {
         planned.push(
            await prepareCreate({
               ...entry,
               actAsUser,
               prefix: `creates[${index}]`,
               agentData: true,
            }),
         );
      }
      /** @type {import('~/bridge/scripts/writes.js').UpdatePlan[]} The checked plan of each updated document. */
      const updated =
         updates.length === 0
            ? []
            : await prepareUpdates(updates, {
               actAsUser,
               prefix: 'updates',
               dryRun,
               needs,
            });
      /** @type {object[]} The documents to delete. */
      const removed = deletes.length === 0 ? [] : await prepareDeletes(deletes, actAsUser, dryRun, needs);
      checkConflicts(updated, removed);
      return {
         createPlans: planned,
         updatePlans: updated,
         deleted: removed,
      };
   });
   /** @type {BatchOperation[]} The operations to send. */
   const operations = buildOperations(createPlans, updatePlans, deleted);
   /** @type {string[]} What the creates left out of the data given, each warning once. */
   const warnings = [...new Set(createPlans.flatMap((plan) => plan.warnings))];
   /** @type {{ warnings?: string[] }} The warnings part of the result; empty when nothing was left out. */
   const warned = warnings.length > 0 ? { warnings } : {};
   if (dryRun) {
      return {
         ...warned,
         dryRun: true,
         created: createPlans.flatMap((plan) => plan.built.map((document) => rowOf(document, true))),
         updated: updatePlans.map((plan) => ({
            uuid: plan.document.uuid,
            changed: plan.patches.map((patch) => patch.path),
            dryRun: true,
         })),
         deleted: deletionRows(deleted),
      };
   }
   approval?.stopIfCancelled();
   /** @type {ReturnType<typeof watchUpdates>} Tells the changed paths of each updated document. */
   const watched = watchUpdates(updatePlans);
   recordWrites(operations);
   /** @type {object[][]} The documents Foundry reported per answered request. */
   const results = await foundry.documents.modifyBatch(operations.map((entry) => entry.operation));
   /** @type {ReturnType<typeof settle>} What became of each operation. */
   const states = settle(operations, results);
   if (states.some((result) => result.state === 'failed')) {
      await confirmAfterFailure(operations, states);
   }
   // Only an applied or partial operation is recorded: an unverified or echoed one is left out because the server may
   // not hold it. An update is recorded as its row names it: by the document the caller addressed.
   approval?.recordWritten(operations.flatMap((entry, index) => {
      /** @type {import('~/bridge/scripts/writeBatchSettle.js').OperationResult} What became of the operation. */
      const result = states[index];
      if (result.state !== 'applied' && result.state !== 'partial') {
         return [];
      }
      return entry.kind === 'update'
         ? [entry.plan.document.uuid]
         : result.documents.map((document) => document.uuid);
   }));
   if (!isComplete(states)) {
      throw incomplete(states);
   }
   return {
      ...acknowledge(operations, states, deleted, watched),
      ...warned,
   };
}
