/**
 * The shipped `find_files` script: finds files by name under a folder of Foundry user data, walking its subfolders
 * breadth first within a folder cap, a match cap and a time cap, and returns full paths. A `/pattern/` name runs in a
 * worker (`patternMatcher.js`) so a slow pattern cannot block the GM tab. The definition is in
 * `fileDefinitions.js`.
 */

import {
   FIND_FOLDERS_MAX,
   FIND_TIME_MAX_MS,
   browseFolder,
   fileName,
   patternBody,
} from '~/bridge/scripts/files.js';
import { createPatternMatcher } from '~/bridge/scripts/patternMatcher.js';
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
 * Walk a folder and its subfolders for files whose name matches. A plain name is tested on the main thread; a
 * `/pattern/` is tested off it, one folder's names at a time, by a pattern matcher that is closed on every exit.
 * @param {{ path?: string, name: string, kind?: string, limit?: number }} args - The validated arguments.
 * @param {import('~/bridge/scripts/ctx.js').ScriptContext} ctx - The call context; an abort of `ctx.signal` closes the
 * pattern matcher, which ends a running pattern test, and ends the walk after a running folder listing.
 * @param {{ now: () => number, createPatternMatcher?: typeof createPatternMatcher }} [deps] - The clock the time cap
 * reads, in milliseconds, and the pattern matcher factory.
 * @returns {Promise<FindResult>} The matches, within `SEARCH_PAGE_MAX_BYTES`.
 * @throws {import('~/bridge/scripts/registry.js').ScriptError} `ARGS_INVALID`, `FILES_DENIED` or `PATH_NOT_FOUND`.
 */
export async function findFilesHandler(args, ctx, deps = {
   now: () => performance.now(),
   createPatternMatcher,
}) {
   /** @type {string | undefined} The pattern body; a bad pattern is refused before any folder is browsed. */
   const body = patternBody(args.name);
   /** @type {string} The text a plain name's matches contain, lower case. */
   const needle = args.name.toLowerCase();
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
   /** @type {import('~/bridge/scripts/patternMatcher.js').PatternMatcher | undefined} The matcher of a pattern. */
   const matcher = body === undefined ? undefined : deps.createPatternMatcher(body);
   /**
    * Close the matcher when the call is aborted, which settles a running pattern test with `null`.
    * @returns {void}
    */
   function onAbort() {
      matcher?.close();
   }
   ctx.signal?.addEventListener('abort', onAbort);
   try {
      walk: while (queue.length > 0) {
         if (result.visited >= FIND_FOLDERS_MAX || (result.visited > 0 && deps.now() - start > FIND_TIME_MAX_MS)) {
            result.cut = true;
            break;
         }
         /** @type {{ path: string, dirs: string[], files: string[] }} The next folder's listing. */
         const listing = await browseFolder(queue.shift(), args.kind ?? 'any');
         result.visited += 1;
         // An abort during the listing ends the walk before any pattern test or further listing.
         if (ctx.signal?.aborted) {
            result.cut = true;
            break;
         }
         /** @type {string[]} The names the folder's files are tested by. */
         const names = listing.files.map(fileName);
         /** @type {boolean[] | null} Whether each name matches; `null` when the pattern test did not finish. */
         const matched = matcher === undefined || names.length === 0
            ? names.map((name) => name.toLowerCase().includes(needle))
            : await matcher.test(names, FIND_TIME_MAX_MS - (deps.now() - start));
         if (matched === null) {
            result.cut = true;
            break;
         }
         for (let index = 0; index < listing.files.length; index++) {
            if (deps.now() - start > FIND_TIME_MAX_MS) {
               result.cut = true;
               break walk;
            }
            if (!matched[index]) {
               continue;
            }
            if (result.files.length >= limit) {
               result.cut = true;
               break walk;
            }
            result.files.push(listing.files[index]);
         }
         queue.push(...listing.dirs);
      }
   } finally {
      ctx.signal?.removeEventListener('abort', onAbort);
      matcher?.close();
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
