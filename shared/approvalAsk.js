/**
 * The approval-ask contract shared by the Foundry client and the Node sidecar: the limits of a write summary row, the
 * answers and deny causes of a `bridge:approvalAsk`, and the sanitizer the sidecar runs on each ask. Plain JS with no
 * dependencies beyond the shared protocol, write-permission and log-text modules.
 */

import { CONNECTION_KEY_PATTERN } from './protocol.js';
import {
   DETAIL_MAX_CHARS,
   REASON_MAX_CHARS,
   WRITE_ACTIONS,
   WRITE_AREAS,
   WRITE_PERMISSIONS,
} from './writePermissions.js';
import { cleanForApproval } from './logText.js';

/**
 * The most document names one summary row lists.
 * @type {number}
 */
export const SUMMARY_NAMES_MAX = 5;

/**
 * The most container names one summary row lists.
 * @type {number}
 */
export const SUMMARY_CONTAINERS_MAX = 3;

/**
 * The longest name, document type or container kept in a summary row, in UTF-8 bytes.
 * @type {number}
 */
export const SUMMARY_TEXT_MAX_BYTES = 64;

/**
 * The most document types one summary row lists in an ask.
 * @type {number}
 */
export const SUMMARY_TYPES_MAX = 64;

/**
 * The most summary rows one ask holds: one per write-permission setting.
 * @type {number}
 */
export const APPROVAL_ROWS_MAX = Object.keys(WRITE_PERMISSIONS).length;

/**
 * The longest `requestId` of an ask, in characters.
 * @type {number}
 */
export const REQUEST_ID_MAX_CHARS = 64;

/**
 * The longest cleaned reason kept from an ask, in UTF-8 bytes.
 * @type {number}
 */
export const APPROVAL_REASON_MAX_BYTES = 1500;

/**
 * The longest cleaned detail kept from an ask, in UTF-8 bytes.
 * @type {number}
 */
export const APPROVAL_DETAIL_MAX_BYTES = 1500;

/**
 * The answers to an ask: approve this request, approve for this turn, deny.
 * @type {readonly ('once' | 'turn' | 'deny')[]}
 */
export const APPROVAL_ANSWERS = Object.freeze([
   'once',
   'turn',
   'deny',
]);

/**
 * Why an ask was answered with a deny: the person denied it, the call or question was cancelled, the question ran out
 * of time, or the MCP client cannot show a question.
 * @type {readonly ('denied' | 'cancelled' | 'timeout' | 'unsupported')[]}
 */
export const APPROVAL_ASK_CAUSES = Object.freeze([
   'denied',
   'cancelled',
   'timeout',
   'unsupported',
]);

/**
 * @typedef {object} SummaryRow
 * @property {import('./writePermissions.js').WriteArea} area - The area of the row.
 * @property {import('./writePermissions.js').WriteAction} action - The action of the row.
 * @property {number} count - How many documents the row covers.
 * @property {string[]} types - The distinct document class names, sorted.
 * @property {string[]} names - The first names, at most `SUMMARY_NAMES_MAX`.
 * @property {number} more - How many documents are not named.
 * @property {string[]} containers - The distinct containers, at most `SUMMARY_CONTAINERS_MAX`.
 */

/**
 * @typedef {{ ok: true, ask: import('./protocol.js').BridgeApprovalAsk } | { ok: false, reason: string }}
 * ApprovalAskOutcome
 */

/**
 * Check whether a value is a plain object: not null and not an array.
 * @param {unknown} value - The candidate.
 * @returns {value is Record<string, unknown>} Whether it is a plain object.
 */
function isPlainObject(value) {
   return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Check whether a value is a safe integer of at least a bound.
 * @param {unknown} value - The candidate.
 * @param {number} min - The smallest accepted value.
 * @returns {boolean} Whether it is a safe integer of at least `min`.
 */
function isCount(value, min) {
   return Number.isSafeInteger(value) && /** @type {number} */ (value) >= min;
}

/**
 * Check whether a value is an array of at most `max` strings.
 * @param {unknown} value - The candidate.
 * @param {number} max - The most entries accepted.
 * @returns {value is string[]} Whether it is such an array.
 */
function isTextList(value, max) {
   return Array.isArray(value) && value.length <= max && value.every((entry) => typeof entry === 'string');
}

/**
 * Clean each text of a list to the summary text bound.
 * @param {string[]} list - The texts.
 * @returns {string[]} The cleaned texts.
 */
function cleanList(list) {
   return list.map((entry) => cleanForApproval(entry, SUMMARY_TEXT_MAX_BYTES));
}

/**
 * Check one summary row of an ask and copy its listed fields with cleaned text.
 * @param {unknown} value - The untrusted row.
 * @returns {SummaryRow | string} The cleaned row, or the fixed reason it is refused.
 */
function sanitizeRow(value) {
   if (!isPlainObject(value)) {
      return 'a summary row is not an object';
   }
   if (!WRITE_AREAS.includes(/** @type {never} */ (value.area))) {
      return 'a summary row names an unknown area';
   }
   if (!WRITE_ACTIONS.includes(/** @type {never} */ (value.action))) {
      return 'a summary row names an unknown action';
   }
   if (!isCount(value.count, 1)) {
      return 'a summary row count is not a positive integer';
   }
   if (!isCount(value.more, 0)) {
      return 'a summary row more count is not a non-negative integer';
   }
   if (!isTextList(value.types, SUMMARY_TYPES_MAX)) {
      return `a summary row types list is not at most ${SUMMARY_TYPES_MAX} strings`;
   }
   if (!isTextList(value.names, SUMMARY_NAMES_MAX)) {
      return `a summary row names list is not at most ${SUMMARY_NAMES_MAX} strings`;
   }
   if (!isTextList(value.containers, SUMMARY_CONTAINERS_MAX)) {
      return `a summary row containers list is not at most ${SUMMARY_CONTAINERS_MAX} strings`;
   }
   return {
      area: /** @type {import('./writePermissions.js').WriteArea} */ (value.area),
      action: /** @type {import('./writePermissions.js').WriteAction} */ (value.action),
      count: /** @type {number} */ (value.count),
      types: cleanList(value.types),
      names: cleanList(value.names),
      more: /** @type {number} */ (value.more),
      containers: cleanList(value.containers),
   };
}

/**
 * Check an untrusted `bridge:approvalAsk` payload and copy its listed fields with cleaned text. A refusal's reason is a
 * fixed text that never quotes the payload.
 * @param {unknown} payload - The untrusted payload.
 * @returns {ApprovalAskOutcome} The cleaned ask, or the reason it is refused.
 */
export function sanitizeApprovalAsk(payload) {
   if (!isPlainObject(payload)) {
      return {
         ok: false,
         reason: 'the ask is not an object',
      };
   }
   const { requestId, connection, rows, reason, detail } = payload;
   if (typeof requestId !== 'string' || requestId.length === 0 || requestId.length > REQUEST_ID_MAX_CHARS) {
      return {
         ok: false,
         reason: `the requestId is not a string of 1 to ${REQUEST_ID_MAX_CHARS} characters`,
      };
   }
   if (typeof connection !== 'string' || !CONNECTION_KEY_PATTERN.test(connection)) {
      return {
         ok: false,
         reason: 'the connection is not a connection key',
      };
   }
   if (!Array.isArray(rows) || rows.length === 0 || rows.length > APPROVAL_ROWS_MAX) {
      return {
         ok: false,
         reason: `the rows are not a list of 1 to ${APPROVAL_ROWS_MAX} summary rows`,
      };
   }
   if (reason !== undefined && (typeof reason !== 'string' || reason.length > REASON_MAX_CHARS)) {
      return {
         ok: false,
         reason: `the reason is not a string of at most ${REASON_MAX_CHARS} characters`,
      };
   }
   if (detail !== undefined && (typeof detail !== 'string' || detail.length > DETAIL_MAX_CHARS)) {
      return {
         ok: false,
         reason: `the detail is not a string of at most ${DETAIL_MAX_CHARS} characters`,
      };
   }
   /** @type {SummaryRow[]} The cleaned rows. */
   const cleanRows = [];
   for (const value of rows) {
      /** @type {SummaryRow | string} The cleaned row, or the reason it is refused. */
      const outcome = sanitizeRow(value);
      if (typeof outcome === 'string') {
         return {
            ok: false,
            reason: outcome,
         };
      }
      cleanRows.push(outcome);
   }
   /** @type {import('./protocol.js').BridgeApprovalAsk} The cleaned ask. */
   const ask = {
      requestId,
      connection,
      rows: cleanRows,
   };
   if (reason !== undefined) {
      ask.reason = cleanForApproval(reason, APPROVAL_REASON_MAX_BYTES);
   }
   if (detail !== undefined) {
      ask.detail = cleanForApproval(detail, APPROVAL_DETAIL_MAX_BYTES);
   }
   return {
      ok: true,
      ask,
   };
}
