import { SUMMARY_CONTAINERS_MAX, SUMMARY_NAMES_MAX, SUMMARY_TEXT_MAX_BYTES } from '$shared/approvalAsk.js';
import { cleanForApproval } from '$shared/logText.js';
import { WRITE_ACTIONS, WRITE_AREAS } from '$shared/writePermissions.js';
import { containerOf } from '~/bridge/approvals/writeAreas.js';

/**
 * @typedef {object} Need
 * @property {import('$shared/writePermissions.js').WriteArea} area - The area the write touches.
 * @property {import('$shared/writePermissions.js').WriteAction} action - The action the write performs.
 * @property {string} uuid - The UUID of the document the write touches.
 * @property {string} documentName - The document class name.
 * @property {string} name - The cleaned display name of the document.
 * @property {string | null} container - The Scene or pack holding the document, or null in the world.
 * @property {string} [owner] - The module id that owns an `approveChange` item; absent on a document need. It puts the
 * need under its own key, so a turn grant from one module's question covers neither document writes nor another
 * module's questions.
 */

/**
 * @typedef {object} NeedList
 * @property {(need: Need) => void} add - Add a need; a repeat of the same key and UUID is ignored.
 * @property {() => Need[]} list - The needs in the order they were first added.
 * @property {() => string[]} keys - The distinct need keys, sorted.
 * @property {() => string} signature - The sorted `<key>|<uuid>` strings joined by newlines.
 * @property {number} size - How many needs the list holds.
 */

/**
 * Name the key of an area and action pair, kept per module for an `approveChange` need.
 * @param {import('$shared/writePermissions.js').WriteArea} area - The area of the write.
 * @param {import('$shared/writePermissions.js').WriteAction} action - The action of the write.
 * @param {string} [owner] - The module id that owns an `approveChange` item; undefined for a document.
 * @returns {string} `<area>.<action>`, or `<area>.<action>@<owner>` when an owner is given.
 */
export function needKey(area, action, owner) {
   return owner === undefined ? `${area}.${action}` : `${area}.${action}@${owner}`;
}

/**
 * Describe one document a write touches. An unnamed document (a wall has no name) is named by class and id.
 * @param {object} document - The document to write.
 * @param {import('$shared/writePermissions.js').WriteArea} area - The area of the write.
 * @param {import('$shared/writePermissions.js').WriteAction} action - The action of the write.
 * @returns {Need} The need record.
 */
export function needOf(document, area, action) {
   /** @type {unknown} The document's own name, or its key (a Setting has a key and no name). */
   const raw = document.name ?? document.key;
   /** @type {string} The cleaned name, empty when the document has none. */
   const cleaned = typeof raw === 'string' ? cleanForApproval(raw, SUMMARY_TEXT_MAX_BYTES).trim() : '';
   return {
      area,
      action,
      uuid: document.uuid,
      documentName: document.documentName,
      name: cleaned || `${document.documentName} ${document.id}`,
      container: containerOf(document),
   };
}

/**
 * Make an empty need list.
 * @returns {NeedList} An empty list that rejects repeats of a need.
 */
export function createNeedList() {
   /** @type {Map<string, Need>} The needs by `<key>|<uuid>`, in first-add order. */
   const needs = new Map();
   return {
      add(need) {
         const id = `${needKey(need.area, need.action, need.owner)}|${need.uuid}`;
         if (!needs.has(id)) {
            needs.set(id, need);
         }
      },
      list() {
         return [...needs.values()];
      },
      keys() {
         return [...new Set([...needs.values()].map((need) => needKey(need.area, need.action, need.owner)))].sort();
      },
      signature() {
         return [...needs.keys()].sort().join('\n');
      },
      get size() {
         return needs.size;
      },
   };
}

/**
 * Group needs into one row per area and action, ordered by the registry's area then action order.
 * @param {Need[]} needs - The needs to summarize.
 * @returns {import('$shared/approvalAsk.js').SummaryRow[]} The rows for the window.
 */
export function summarizeNeeds(needs) {
   /** @type {import('$shared/approvalAsk.js').SummaryRow[]} The rows built so far. */
   const rows = [];
   for (const area of WRITE_AREAS) {
      for (const action of WRITE_ACTIONS) {
         const group = needs.filter((need) => need.area === area && need.action === action);
         if (group.length === 0) {
            continue;
         }
         /** @type {string[]} The names of the group's documents, in order. */
         const names = group.map((need) => need.name).slice(0, SUMMARY_NAMES_MAX);
         rows.push({
            area,
            action,
            count: group.length,
            types: [...new Set(group.map((need) => need.documentName))].sort(),
            names,
            more: group.length - names.length,
            containers: [...new Set(group.map((need) => need.container).filter((container) => container !== null))]
               .slice(0, SUMMARY_CONTAINERS_MAX),
         });
      }
   }
   return rows;
}
