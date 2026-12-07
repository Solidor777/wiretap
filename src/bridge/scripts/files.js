/**
 * User-data folder reading shared by `browse_files` and `find_files`: the kind-to-extension map, one Foundry browse
 * of a folder, file names and `/pattern/` bodies for matching, and the `browse_files` cursor.
 */

import { hashText } from '~/bridge/scripts/contentHash.js';
import { FILE_KINDS } from '~/bridge/scripts/fileDefinitions.js';
import { ScriptError } from '~/bridge/scripts/registry.js';
import { truncateUtf8 } from '$shared/utf8.js';

export { FILE_KINDS };

/**
 * The most folders one `find_files` walk browses.
 * @type {number}
 */
export const FIND_FOLDERS_MAX = 200;

/**
 * The walk time, in milliseconds, after which `find_files` stops: between folders, between files and inside a
 * `/pattern/` test. It stays below the 8,000 ms script limit so the walk returns what it found instead of timing out.
 * @type {number}
 */
export const FIND_TIME_MAX_MS = 5000;

/**
 * The longest `/pattern/` body, in characters. The time a pattern test takes is bounded by the walk time, not by this.
 * @type {number}
 */
export const FIND_PATTERN_MAX_CHARS = 100;

/**
 * The longest part of Foundry's refusal text kept in a `PATH_NOT_FOUND` message, in bytes.
 * @type {number}
 */
const FOUNDRY_MESSAGE_MAX_BYTES = 200;

/**
 * The `CONST` table of extensions for each file kind other than `any`.
 * @type {Record<string, string>}
 */
const KIND_TABLES = {
   image: 'IMAGE_FILE_EXTENSIONS',
   audio: 'AUDIO_FILE_EXTENSIONS',
   video: 'VIDEO_FILE_EXTENSIONS',
};

/**
 * The extensions Foundry's browse filters by for a file kind.
 * @param {string} kind - One of `FILE_KINDS`.
 * @returns {string[] | undefined} The extensions with a leading dot, or undefined for `any`.
 */
export function extensionsOf(kind) {
   /** @type {string | undefined} The name of the kind's `CONST` table. */
   const table = KIND_TABLES[kind];
   if (table === undefined) {
      return undefined;
   }
   return Object.keys(CONST[table]).map((extension) => `.${extension}`);
}

/**
 * Browse one folder of Foundry user data as the current user.
 * @param {string} path - The folder path; an empty string is the root.
 * @param {string} kind - One of `FILE_KINDS`; a kind other than `any` lists only its files.
 * @returns {Promise<{ path: string, dirs: string[], files: string[] }>} The folder Foundry browsed and its subfolders
 * and files as full paths, in Foundry's order.
 * @throws {ScriptError} `FILES_DENIED` when the user may not browse files; `PATH_NOT_FOUND` when Foundry refuses the
 * folder.
 */
export async function browseFolder(path, kind) {
   if (!game.user.can('FILES_BROWSE')) {
      throw new ScriptError('FILES_DENIED', 'This user may not browse files (FILES_BROWSE).');
   }
   /** @type {string[] | undefined} The extensions to filter by. */
   const extensions = extensionsOf(kind);
   /** @type {{ target: string, dirs: string[], files: string[] }} What Foundry's browse answered. */
   let listing;
   try {
      listing = await foundry.applications.apps.FilePicker.implementation.browse(
         'data',
         path,
         extensions ? { extensions } : {},
      );
   } catch (error) {
      /** @type {string} Foundry's refusal text, bounded. */
      const reason = truncateUtf8(String(error?.message ?? error), FOUNDRY_MESSAGE_MAX_BYTES);
      throw new ScriptError('PATH_NOT_FOUND', `The folder could not be browsed: ${reason}`);
   }
   return {
      path: listing.target,
      dirs: listing.dirs,
      files: listing.files,
   };
}

/**
 * The last segment of a path as Foundry returns it, without a trailing slash.
 * @param {string} path - A full path.
 * @returns {string} The text after the path's final slash.
 */
export function lastSegment(path) {
   /** @type {string} The path without a trailing slash. */
   const trimmed = path.endsWith('/') ? path.slice(0, -1) : path;
   return trimmed.slice(trimmed.lastIndexOf('/') + 1);
}

/**
 * Decode a percent-encoded path segment for matching.
 * @param {string} segment - The segment as Foundry returns it.
 * @returns {string} The decoded segment, or the raw segment when it does not decode.
 */
function decodeSegment(segment) {
   try {
      return decodeURIComponent(segment);
   } catch {
      return segment;
   }
}

/**
 * The file name a `find_files` name is tested against.
 * @param {string} filePath - A full path as Foundry returns it.
 * @returns {string} The decoded last segment of the path.
 */
export function fileName(filePath) {
   return decodeSegment(lastSegment(filePath));
}

/**
 * Read the pattern body of a `find_files` name, checking that it compiles.
 * @param {string} name - A case-insensitive text to contain, or `/body/` for a case-insensitive regular expression.
 * @returns {string | undefined} The body between the slashes, or undefined for a text to contain.
 * @throws {ScriptError} `ARGS_INVALID` for a pattern body over `FIND_PATTERN_MAX_CHARS` characters or one that does not
 * compile.
 */
export function patternBody(name) {
   if (name.length < 2 || !name.startsWith('/') || !name.endsWith('/')) {
      return undefined;
   }
   /** @type {string} The pattern body. */
   const body = name.slice(1, -1);
   if (body.length > FIND_PATTERN_MAX_CHARS) {
      throw new ScriptError('ARGS_INVALID', `name: a /pattern/ is at most ${FIND_PATTERN_MAX_CHARS} characters`);
   }
   try {
      new RegExp(body, 'i');
   } catch {
      throw new ScriptError('ARGS_INVALID', 'name: the /pattern/ is not a valid regular expression');
   }
   return body;
}

/**
 * Encode the position of the next `browse_files` page as an opaque cursor. The cursor holds a hash of the folder path,
 * not the path itself, so it stays within the 200-character `cursor` argument for any path up to 1,000 characters.
 * @param {string} path - The folder path the page lists.
 * @param {number} offset - The index of the first entry of the next page.
 * @returns {string} A base64url cursor.
 */
export function encodeCursor(path, offset) {
   /** @type {Uint8Array} The cursor's JSON as UTF-8. */
   const bytes = new TextEncoder().encode(JSON.stringify({
      path: hashText(path),
      offset,
   }));
   return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/**
 * Decode a `browse_files` cursor for a folder.
 * @param {string} cursor - A `nextCursor` value from an earlier page.
 * @param {string} path - The folder path of this call.
 * @returns {number} The index of the first entry of the page.
 * @throws {ScriptError} `ARGS_INVALID` when the cursor does not decode or was made for another folder.
 */
export function decodeCursor(cursor, path) {
   /** @type {unknown} The decoded cursor, or undefined when it does not decode. */
   let decoded;
   try {
      /** @type {Uint8Array} The cursor's bytes. */
      const bytes = Uint8Array.from(atob(cursor.replaceAll('-', '+').replaceAll('_', '/')), (character) => {
         return character.charCodeAt(0);
      });
      decoded = JSON.parse(new TextDecoder().decode(bytes));
   } catch {
      decoded = undefined;
   }
   if (!Number.isSafeInteger(decoded?.offset) || decoded.offset < 0) {
      throw new ScriptError('ARGS_INVALID', 'cursor: not a cursor of browse_files; browse again without it');
   }
   if (decoded.path !== hashText(path)) {
      throw new ScriptError('ARGS_INVALID', 'cursor: made for another folder; browse again without it');
   }
   return decoded.offset;
}
