/**
 * The ask-the-GM call for a change that is not a document (a module's own stored data, such as a light preset). It is
 * judged under the six write permission settings like a document write: Always deny refuses, Always allow passes, and
 * Ask puts the named items to the GM. A turn grant from it is kept per owning module (`<area>.<action>@<owner>`), so it
 * covers that module's later questions of the same area and action only, never a document write or another module.
 */

import { SUMMARY_TEXT_MAX_BYTES } from '$shared/approvalAsk.js';
import { cleanForApproval } from '$shared/logText.js';
import { GATE_DENIED } from '$shared/protocol.js';
import { permissionDenial, WRITE_ACTIONS, WRITE_AREAS } from '$shared/writePermissions.js';
import { approveWrite, checkReason, readPermission } from '~/bridge/approvals/callApproval.js';
import { ScriptError } from '~/bridge/scripts/registry.js';

/**
 * @typedef {object} ChangeItem
 * @property {string} label - What changes, as the GM reads it (a preset name). Not blank once cleaned.
 * @property {string} type - What kind of thing it is (for example 'Light preset'). Not blank once cleaned. Shown where
 * a write shows the document class.
 */

/**
 * @typedef {object} ChangeParams
 * @property {import('$shared/writePermissions.js').WriteArea} area - The area the change is judged under.
 * @property {import('$shared/writePermissions.js').WriteAction} action - The action the change performs.
 * @property {ChangeItem[]} items - The things that change; at least one.
 * @property {string} [reason] - The agent's reason, shown with the question; at most `REASON_MAX_CHARS` characters.
 * @property {string} [detail] - The caller's account of the change, shown with the question; `approveWrite` cuts it
 * to `DETAIL_MAX_CHARS`.
 * @property {boolean} [dryRun] - True asks nothing; an Always deny still refuses, as for every write.
 */

/**
 * Clean one item text for the approval question, as `needOf` cleans a document name.
 * @param {string} text - The caller's text.
 * @returns {string} The text with hidden characters escaped and controls blanked, cut to `SUMMARY_TEXT_MAX_BYTES`.
 */
function cleanText(text) {
   return cleanForApproval(text, SUMMARY_TEXT_MAX_BYTES).trim();
}

/**
 * Tell whether a value is text the GM can read: a string not empty once cleaned as the question shows it.
 * @param {unknown} value - The value to test.
 * @returns {boolean} True for a string with text left after `cleanText`.
 */
function isText(value) {
   return typeof value === 'string' && cleanText(value).length > 0;
}

/**
 * Ask for approval of a change that is not a document, under the write permission of its area and action. The call
 * writes nothing: the caller makes its own write after this resolves, and calls `stopIfCancelled` right before that
 * write, so a call cancelled after the answer writes nothing.
 * @param {ChangeParams} params - The change to approve.
 * @param {object} binding - What the call binds; a script cannot pass these through its params.
 * @param {import('~/bridge/approvals/callApproval.js').CallApproval | undefined} binding.approval - The call's
 * approval, or undefined when the caller cannot ask.
 * @param {string} binding.owner - The module id that owns the items; each need's uuid is `<owner>:<label>`, so
 * items of one owner that share a label count as one item in the question, and its key is `<area>.<action>@<owner>`.
 * @returns {Promise<undefined>} Resolves once the change is allowed or approved.
 * @throws {ScriptError} `ARGS_INVALID` for bad params (a label or type blank once cleaned included), `GATE_DENIED`
 * under Always deny or when Ask meets a caller that cannot ask, `APPROVAL_DENIED` on a deny or a cancel,
 * `APPROVAL_STALE` when the needs changed while asked.
 */
export async function approveChange(params, { approval, owner }) {
   const { area, action, items, reason, detail, dryRun } = params;
   if (!WRITE_AREAS.includes(area)) {
      throw new ScriptError('ARGS_INVALID', 'area must be world, maps or compendiums.');
   }
   if (!WRITE_ACTIONS.includes(action)) {
      throw new ScriptError('ARGS_INVALID', 'action must be change or delete.');
   }
   if (
      !Array.isArray(items)
      || items.length === 0
      || !items.every((item) => isText(item?.label) && isText(item?.type))
   ) {
      throw new ScriptError('ARGS_INVALID', 'items must be a list of { label, type } with text that is not blank.');
   }
   /** @type {string | undefined} The reason, undefined when none was given. */
   const checkedReason = checkReason(reason);
   if (detail !== undefined && typeof detail !== 'string') {
      throw new ScriptError('ARGS_INVALID', 'detail must be text.');
   }
   if (dryRun !== undefined && typeof dryRun !== 'boolean') {
      throw new ScriptError('ARGS_INVALID', 'dryRun must be true or false.');
   }
   await approveWrite(approval, {
      dryRun: dryRun === true,
      reason: checkedReason,
      detail,
   }, async (needs) => {
      /** @type {import('$shared/writePermissions.js').WritePermission} The permission of the area and action. */
      const permission = readPermission(area, action);
      if (permission === 'deny') {
         throw new ScriptError(GATE_DENIED, permissionDenial(area, action));
      }
      if (permission === 'ask') {
         for (const item of items) {
            needs.add({
               area,
               action,
               uuid: `${owner}:${item.label}`,
               documentName: cleanText(item.type),
               name: cleanText(item.label),
               container: null,
               owner,
            });
         }
      }
   });
   return undefined;
}
