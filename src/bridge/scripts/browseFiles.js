/**
 * The shipped `browse_files` script: lists one folder of Foundry user data, folders then files, as names relative to
 * the folder, paged by `limit` and a cursor. The definition is in `fileDefinitions.js`.
 */

import { browseFolder, decodeCursor, encodeCursor, lastSegment } from '~/bridge/scripts/files.js';
import { getBudget } from '$shared/budgets.js';
import { utf8Bytes } from '$shared/utf8.js';

/**
 * One page of a folder listing.
 * @typedef {object} BrowsePage
 * @property {string} path - The folder Foundry browsed.
 * @property {string[]} dirs - The page's subfolder names.
 * @property {string[]} files - The page's file names.
 * @property {number} total - The folder's entry count, subfolders and files.
 * @property {string} [nextCursor] - The cursor of the next page, when entries remain.
 */

/**
 * Build the page of the entries from `offset` to `end`.
 * @param {string} folder - The folder Foundry browsed.
 * @param {string} path - The folder path of the call, which the cursor names.
 * @param {{ name: string, dir: boolean }[]} entries - Every entry of the folder, subfolders first.
 * @param {number} offset - The first entry of the page.
 * @param {number} end - The entry after the page's last.
 * @returns {BrowsePage} The entries in that range, with a cursor when entries follow.
 */
function buildPage(folder, path, entries, offset, end) {
   /** @type {{ name: string, dir: boolean }[]} The page's entries. */
   const rows = entries.slice(offset, end);
   /** @type {BrowsePage} The page without a cursor. */
   const page = {
      path: folder,
      dirs: rows.filter((row) => row.dir).map((row) => row.name),
      files: rows.filter((row) => !row.dir).map((row) => row.name),
      total: entries.length,
   };
   if (end < entries.length) {
      page.nextCursor = encodeCursor(path, end);
   }
   return page;
}

/**
 * List one page of a folder.
 * @param {{ path?: string, kind?: string, limit?: number, cursor?: string }} args - The validated arguments.
 * @param {import('~/bridge/scripts/ctx.js').ScriptContext} ctx - The call context (unused).
 * @returns {Promise<BrowsePage>} The page, within `SEARCH_PAGE_MAX_BYTES`; a page holds at least one entry when the
 * folder has one left.
 * @throws {import('~/bridge/scripts/registry.js').ScriptError} `ARGS_INVALID`, `FILES_DENIED` or `PATH_NOT_FOUND`.
 */
export async function browseFilesHandler(args, ctx) {
   /** @type {string} The folder path; the root when left out. */
   const path = args.path ?? '';
   /** @type {number} The first entry of the page. */
   const offset = args.cursor === undefined ? 0 : decodeCursor(args.cursor, path);
   /** @type {{ path: string, dirs: string[], files: string[] }} The folder's listing. */
   const listing = await browseFolder(path, args.kind ?? 'any');
   /** @type {{ name: string, dir: boolean }[]} Every entry, subfolders first, each as its last segment. */
   const entries = [
      ...listing.dirs.map((dir) => ({
         name: lastSegment(dir),
         dir: true,
      })),
      ...listing.files.map((filePath) => ({
         name: lastSegment(filePath),
         dir: false,
      })),
   ];
   /** @type {number} The page byte bound. */
   const maxBytes = getBudget('SEARCH_PAGE_MAX_BYTES').value;
   /** @type {number} The entry after the page's last, before the byte bound cuts it. */
   let end = Math.min(offset + (args.limit ?? getBudget('SEARCH_DEFAULT_LIMIT').value), entries.length);
   /** @type {BrowsePage} The page to return, rebuilt each time an entry is dropped. */
   let page = buildPage(listing.path, path, entries, offset, end);
   // Drop entries from the end until the page fits; the cursor then resumes at the first entry left out.
   while (end > offset + 1 && utf8Bytes(JSON.stringify(page)) > maxBytes) {
      end -= 1;
      page = buildPage(listing.path, path, entries, offset, end);
   }
   return page;
}
