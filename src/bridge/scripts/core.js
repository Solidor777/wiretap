/**
 * The core operations scripts call through `ctx.core`. Each runs against the live world on this client; an operation
 * in a gated category calls `requireGate` first. Scripts call these operations, never the reverse.
 */

import { getBudget } from '$shared/budgets.js';
import { utf8Bytes } from '$shared/utf8.js';
import { approveChange } from '~/bridge/approvals/approveChange.js';
import { exportDocument, resolveDocument } from '~/bridge/scripts/canonical.js';
import { editConditions } from '~/bridge/scripts/conditions.js';
import { resetFog } from '~/bridge/scripts/fog.js';
import { updateMatching } from '~/bridge/scripts/matching.js';
import { describeSchema } from '~/bridge/scripts/schemaDescribe.js';
import { searchDocuments } from '~/bridge/scripts/search.js';
import { ScriptError } from '~/bridge/scripts/registry.js';
import { placeTiles } from '~/bridge/scripts/tiles.js';
import { editTokens } from '~/bridge/scripts/tokenEdits.js';
import { placeTokens } from '~/bridge/scripts/tokens.js';
import { batchDocuments } from '~/bridge/scripts/writeBatch.js';
import { replaceDocument } from '~/bridge/scripts/writeReplace.js';
import { createDocuments, deleteDocuments, updateDocuments } from '~/bridge/scripts/writes.js';
import { viewNumbers, viewScene } from '~/bridge/view/viewCore.js';

/**
 * The longest error text this client acks, in UTF-8 bytes; a core operation builds its messages to fit it whole.
 * @type {number}
 */
export const ERROR_MESSAGE_MAX_BYTES = 256;

/**
 * Describe the document classes of this world: the game system, the world, embedded and compendium-only document
 * names, and the subtypes of each class (the abstract base type left out). While the serialized result exceeds
 * `DOCUMENT_TYPES_MAX_BYTES` the longest subtype list is left out and its class named in `omitted`, so the size bound
 * holds for any world.
 * @returns {{ system: string, world: string[], embedded: string[], packOnly?: string[],
 * subtypes: Record<string, string[]>, omitted?: string[] }} The description.
 */
function documentTypes() {
   /** @type {Record<string, string[]>} The subtypes of every class that has any. */
   const subtypes = {};
   for (const name of CONST.ALL_DOCUMENT_TYPES) {
      /** @type {string[]} The class's concrete subtypes. */
      const types = (game.documentTypes?.[name] ?? []).filter((type) => type !== CONST.BASE_DOCUMENT_TYPE);
      if (types.length > 0) {
         subtypes[name] = types;
      }
   }
   /** @type {string[]} Primary types that live only in compendium packs. */
   const packOnly = CONST.ALL_DOCUMENT_TYPES.filter(
      (name) => !CONST.WORLD_DOCUMENT_TYPES.includes(name) && !CONST.EMBEDDED_DOCUMENT_TYPES.includes(name),
   );
   /** @type {string[]} The classes whose subtype lists were left out to fit. */
   const omitted = [];
   /**
    * Assemble the description from the subtype lists kept so far.
    * @returns {Record<string, unknown>} The description.
    */
   const assemble = () => ({
      system: game.system.id,
      world: [...CONST.WORLD_DOCUMENT_TYPES],
      embedded: [...CONST.EMBEDDED_DOCUMENT_TYPES],
      ...(packOnly.length > 0 ? { packOnly } : {}),
      subtypes,
      ...(omitted.length > 0 ? { omitted } : {}),
   });
   /** @type {number} The largest serialized result. */
   const limit = getBudget('DOCUMENT_TYPES_MAX_BYTES').value;
   while (utf8Bytes(JSON.stringify(assemble())) > limit && Object.keys(subtypes).length > 0) {
      /** @type {string} The class with the longest subtype list. */
      const longest = Object.keys(subtypes).reduce((best, name) =>
         subtypes[name].length > subtypes[best].length ? name : best,
      );
      delete subtypes[longest];
      omitted.push(longest);
   }
   return assemble();
}

/**
 * Read a document through the canonical export: resolve the reference, refuse an unreadable document and apply the
 * export exclusions, so nothing excluded ever leaves this function.
 * @param {import('~/bridge/scripts/canonical.js').DocumentReference} reference - A uuid, or a class name and id.
 * @param {import('~/bridge/scripts/canonical.js').ExportOptions} options - The export options.
 * @returns {Promise<{ data: Record<string, unknown>, documentName: string, partial: boolean }>} The plain export, the
 * document class, and whether the export left part of the document out at a redaction bound.
 * @throws {ScriptError} `ARGS_INVALID`, `DOC_NOT_FOUND`, `DOC_EXCLUDED` or `DOC_UNREADABLE`.
 */
async function readDocument(reference, options) {
   /** @type {{ documentName: string }} The live document. */
   const document = await resolveDocument(reference);
   /** @type {import('~/bridge/scripts/canonical.js').ExportOutcome} The export, or its refusal. */
   const outcome = exportDocument(document, options);
   if (!outcome.ok) {
      throw new ScriptError(outcome.code, outcome.message);
   }
   return {
      data: outcome.data,
      documentName: document.documentName,
      partial: outcome.partial === true,
   };
}

/**
 * Make no check: an unbound call has no approval, so there is nothing to cancel.
 * @returns {undefined} Nothing.
 */
function stopIfCancelledUnbound() {
   return undefined;
}

/**
 * Ask for approval of a change that is not a document with no call approval bound: Always allow and a dry run pass,
 * Always deny refuses, and Ask is `GATE_DENIED` because this caller cannot ask. The items are owned by `wiretap`.
 * @param {import('~/bridge/approvals/approveChange.js').ChangeParams} params - The change to approve.
 * @returns {Promise<undefined>} Resolves once the change is allowed.
 * @throws {ScriptError} `ARGS_INVALID` or `GATE_DENIED`.
 */
function approveChangeUnbound(params) {
   return approveChange(params, {
      approval: undefined,
      owner: 'wiretap',
   });
}

/**
 * The frozen core operation table a script receives as `ctx.core`: the reads, the writes, the scene view and its
 * numbering, the fog reset, the token and tile placement, the token edits, the condition edits of actors, the edit of
 * every search match, and the approval of a change that is not a document with its cancel check.
 * @type {Readonly<{ documentTypes: typeof documentTypes, readDocument: typeof readDocument,
 * searchDocuments: typeof searchDocuments, describeSchema: typeof describeSchema,
 * createDocuments: typeof createDocuments, updateDocuments: typeof updateDocuments,
 * deleteDocuments: typeof deleteDocuments, replaceDocument: typeof replaceDocument,
 * batchDocuments: typeof batchDocuments, viewScene: typeof viewScene, viewNumbers: typeof viewNumbers,
 * resetFog: typeof resetFog, placeTokens: typeof placeTokens, editTokens: typeof editTokens,
 * editConditions: typeof editConditions, placeTiles: typeof placeTiles, updateMatching: typeof updateMatching,
 * approveChange: typeof approveChangeUnbound, stopIfCancelled: typeof stopIfCancelledUnbound }>}
 */
export const scriptCore = Object.freeze({
   documentTypes,
   readDocument,
   searchDocuments,
   describeSchema,
   createDocuments,
   updateDocuments,
   deleteDocuments,
   replaceDocument,
   batchDocuments,
   viewScene,
   viewNumbers,
   resetFog,
   placeTokens,
   editTokens,
   editConditions,
   placeTiles,
   updateMatching,
   approveChange: approveChangeUnbound,
   stopIfCancelled: stopIfCancelledUnbound,
});

/**
 * Bind a call's approval into the write operations of the core table. The returned table is a frozen copy of
 * `scriptCore` whose eleven approval-taking writes (`createDocuments`, `updateDocuments`, `deleteDocuments`,
 * `replaceDocument`, `batchDocuments`, `resetFog`, `placeTokens`, `editTokens`, `editConditions`, `placeTiles` and
 * `updateMatching`) receive `approval` with their params: all but the three that only create (`createDocuments`,
 * `placeTokens` and `placeTiles`) ask for approval through it, and all eleven check it right before each write, so a
 * cancelled call writes nothing more. The bound approval replaces any `approval` a script put in its params, so a
 * script cannot swap in an approval of its own. `approveChange` asks through the same approval with `owner` as the
 * owner of its items, and the params' own `approval` and `owner` are never read; `stopIfCancelled` is the approval's
 * own check, which a caller of `approveChange` runs right before its write. Every other member is the one of
 * `scriptCore`.
 *
 * A shipped script's table also has `recordWritten`, which names documents the script wrote through Foundry itself, not
 * through this table, so the write log can name them when the call fails later; the writes of this table record their
 * own. It is not public API: plugin tools and agent-saved scripts do not receive it.
 * @param {import('~/bridge/approvals/callApproval.js').CallApproval} approval - The approval state of the call.
 * @param {string} [owner] - The module id that owns the items `approveChange` names (default `wiretap`).
 * @param {boolean} [shipped] - Whether the script is one of Wiretap's own, which adds `recordWritten`.
 * @returns {typeof scriptCore & { recordWritten?: (uuids: string[]) => void }} The table a script of that call receives
 * as `ctx.core`.
 */
export function bindCore(approval, owner = 'wiretap', shipped = false) {
   /**
    * Wrap a write operation so it always receives the call's approval.
    * @param {(params: object) => Promise<unknown>} operation - The original operation.
    * @returns {(params: object) => Promise<unknown>} The operation that adds `approval` to its params.
    */
   const bound = (operation) => (params) => operation({ ...params, approval });
   return Object.freeze({
      ...scriptCore,
      createDocuments: bound(createDocuments),
      updateDocuments: bound(updateDocuments),
      deleteDocuments: bound(deleteDocuments),
      replaceDocument: bound(replaceDocument),
      batchDocuments: bound(batchDocuments),
      resetFog: bound(resetFog),
      placeTokens: bound(placeTokens),
      editTokens: bound(editTokens),
      editConditions: bound(editConditions),
      placeTiles: bound(placeTiles),
      updateMatching: bound(updateMatching),
      approveChange: (params) => approveChange(params, {
         approval,
         owner,
      }),
      stopIfCancelled: () => approval.stopIfCancelled(),
      ...(shipped ? { recordWritten: (uuids) => approval.recordWritten(uuids) } : {}),
   });
}
