/**
 * Judge an update the way Foundry's client backend judges it before it writes: a change whose cleaned difference from
 * the document's source is empty is left out of the update. The core ops use it to tell a document whose changes
 * equal its stored values from one whose changes Foundry refused.
 */

import { foldListPaths } from '~/bridge/scripts/writePaths.js';

/**
 * Nest dotted paths into the expanded object Foundry's backend passes to `updateSource`: `cleanData` expands dotted
 * keys by default (`common/abstract/data.mjs:320`, called at `client/data/client-backend.mjs:234-238`), and a
 * document's own `updateSource` preparation may look for a top-level key, as `TokenDocument` does for `delta`
 * (`common/documents/token.mjs:247`). The write planner refuses a path that is a prefix of another
 * (`shared/docPath.js` `groupWrites`), so no value overwrites a nested object built for another path.
 * @param {Record<string, unknown>} changes - The changed values, by dotted path below the document.
 * @returns {Record<string, unknown>} The same values in nested objects.
 */
function expandChanges(changes) {
   /** @type {Record<string, unknown>} The nested changes. */
   const expanded = {};
   for (const [path, value] of Object.entries(changes)) {
      /** @type {string[]} The keys of the path. */
      const keys = path.split('.');
      /** @type {Record<string, unknown>} The object that holds the last key. */
      const holder = keys.slice(0, -1).reduce((node, key) => {
         node[key] ??= {};
         return node[key];
      }, expanded);
      holder[keys.at(-1)] = value;
   }
   return expanded;
}

/**
 * Tell whether Foundry finds no change in a document's changes, judged as Foundry judges it: a dry-run
 * `updateSource` with cleaning returns the differences of the cleaned changes from the source, and Foundry leaves a
 * document whose differences are empty out of the update (`client/data/client-backend.mjs:246-262`). A dry run that
 * throws is a document Foundry also leaves out, for invalid changes, so it is a change not applied.
 * @param {object} document - The document the changes were written to.
 * @param {Record<string, unknown>} changes - The changed values, by dotted path below the document.
 * @returns {boolean} Whether the cleaned changes equal the document's source.
 */
export function unchangedByFoundry(document, changes) {
   try {
      /** @type {object} The differences of the cleaned changes from the source. */
      const diff = document.updateSource(expandChanges(foldListPaths(document, changes).changes), {
         clean: true,
         dryRun: true,
         fallback: false,
      });
      return Object.keys(diff).length === 0;
   } catch {
      return false;
   }
}
