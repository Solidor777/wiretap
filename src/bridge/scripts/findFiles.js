/**
 * The shipped `find_files` script: finds files by name under a folder of Foundry user data, walking its subfolders
 * breadth first within a folder cap, a match cap and a time cap, and returns full paths. The definition is in
 * `fileDefinitions.js`.
 */

import { FIND_FOLDERS_MAX, FIND_TIME_MAX_MS, browseFolder, nameMatcher } from '~/bridge/scripts/files.js';
import { getBudget } from '$shared/budgets.js';
import { utf8Bytes } from '$shared/utf8.js';

/**
 * The result of one walk.
 * @typedef {object} FindResult
 * @property {string} path - The folder the walk started at.
 * @property {string[]} files - The matching files as full paths, in walk order.
 * @property {number} visited - The folders browsed.
 * @property {true} [cut] - Set when a cap stopped the walk or matches were left out.
 */

/**
 * Walk a folder and its subfolders for files whose name matches.
 * @param {{ path?: string, name: string, kind?: string, limit?: number }} args - The validated arguments.
 * @param {import('~/bridge/scripts/ctx.js').ScriptContext} ctx - The call context (unused).
 * @param {{ now: () => number }} [deps] - The clock the time cap reads, in milliseconds.
 * @returns {Promise<FindResult>} The matches, within `SEARCH_PAGE_MAX_BYTES`.
 * @throws {import('~/bridge/scripts/registry.js').ScriptError} `ARGS_INVALID`, `FILES_DENIED` or `PATH_NOT_FOUND`.
 */
export async function findFilesHandler(args, ctx, deps = { now: () => performance.now() }) {
   /** @type {(filePath: string) => boolean} The name test; a bad pattern is refused before any folder is browsed. */
   const matches = nameMatcher(args.name);
   /** @type {string} The start folder; the root when left out. */
   const path = args.path ?? '';
   /** @type {number} The most matches returned. */
   const limit = args.limit ?? getBudget('SEARCH_DEFAULT_LIMIT').value;
   /** @type {number} The clock reading at the start of the walk. */
   const start = deps.now();
   /** @type {string[]} The folders still to browse, in breadth-first order. */
   const queue = [path];
   /** @type {FindResult} What the walk found so far. */
   const result = {
      path,
      files: [],
      visited: 0,
   };
   walk: while (queue.length > 0) {
      if (result.visited >= FIND_FOLDERS_MAX || (result.visited > 0 && deps.now() - start > FIND_TIME_MAX_MS)) {
         result.cut = true;
         break;
      }
      /** @type {{ path: string, dirs: string[], files: string[] }} The next folder's listing. */
      const listing = await browseFolder(queue.shift(), args.kind ?? 'any');
      result.visited += 1;
      for (const filePath of listing.files) {
         if (!matches(filePath)) {
            continue;
         }
         if (result.files.length >= limit) {
            result.cut = true;
            break walk;
         }
         result.files.push(filePath);
      }
      queue.push(...listing.dirs);
   }
   /** @type {number} The result byte bound. */
   const maxBytes = getBudget('SEARCH_PAGE_MAX_BYTES').value;
   // Leave out the last rows until the result fits; `cut` is part of the measured result.
   while (result.files.length > 0 && utf8Bytes(JSON.stringify({
      ...result,
      cut: true,
   })) > maxBytes) {
      result.files.pop();
      result.cut = true;
   }
   return result;
}
