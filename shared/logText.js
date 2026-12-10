/**
 * Safe text for single log lines and one-line fields, shared by the Foundry client and the sidecar. Plain JS with no
 * dependencies beyond `utf8.js`.
 */

import { truncateUtf8 } from './utf8.js';

/**
 * The Unicode line and paragraph separators, built from code points so the source holds no raw line terminator.
 * @type {string}
 */
const LINE_SEPARATORS = String.fromCharCode(0x2028, 0x2029);

/**
 * C0 and C1 control characters (newlines included) and the Unicode line separators: text that can forge or split a log
 * line.
 * @type {RegExp}
 */
export const CONTROL_PATTERN = new RegExp(`[\\u0000-\\u001f\\u007f-\\u009f${LINE_SEPARATORS}]`);

/**
 * The same set, global, for replacement.
 * @type {RegExp}
 */
const CONTROL_PATTERN_GLOBAL = new RegExp(CONTROL_PATTERN.source, 'g');

/**
 * The characters that hide, split or reorder text a reader approves: every Unicode format character (general category
 * Cf: soft hyphen, zero-width characters, bidirectional marks, embeddings and isolates, the byte order mark, the tag
 * characters) and the line and paragraph separators. The approval window, the MCP approval question and the
 * `update_matching` detail show each of them as a `\uXXXX` escape. Global, for replacement.
 * @type {RegExp}
 */
export const HIDDEN_CHARACTERS = /[\p{Cf}\u2028\u2029]/gu;

/**
 * Write a character as visible escapes: a backslash, `u` and four lower-case hex digits per UTF-16 code unit, so a
 * character outside the Basic Multilingual Plane is two escapes, as in JSON.
 * @param {string} character - One hidden character, one or two UTF-16 code units long.
 * @returns {string} Its escapes, for example `\u202e`.
 */
export function escapeCharacter(character) {
   /** @type {string} The escapes written so far. */
   let escaped = '';
   for (let index = 0; index < character.length; index += 1) {
      escaped += `\\u${character.charCodeAt(index).toString(16).padStart(4, '0')}`;
   }
   return escaped;
}

/**
 * Show every hidden character of a text (`HIDDEN_CHARACTERS`) as its `\uXXXX` escape.
 * @param {string} text - Agent text a reader is shown.
 * @returns {string} The text with each hidden character escaped.
 */
export function escapeHidden(text) {
   return text.replace(HIDDEN_CHARACTERS, escapeCharacter);
}

/**
 * Make untrusted text safe for one line of an approval question: hidden characters shown as escapes
 * (`escapeHidden`), then the remaining control characters replaced by spaces and the text cut to a byte bound
 * (`cleanForLog`).
 * @param {string} text - The untrusted text.
 * @param {number} maxBytes - The byte bound.
 * @returns {string} The cleaned text.
 */
export function cleanForApproval(text, maxBytes) {
   return cleanForLog(escapeHidden(text), maxBytes);
}

/**
 * Default bound of a thrown value's text in a log line, in UTF-8 bytes.
 * @type {number}
 */
export const LOG_CAUSE_BYTES = 200;

/**
 * Make untrusted text safe for one log line: control characters replaced by spaces, cut to a byte bound. A value that
 * is not a string is shown as its type.
 * @param {unknown} text - The untrusted text.
 * @param {number} maxBytes - The byte bound.
 * @returns {string} The cleaned text.
 */
export function cleanForLog(text, maxBytes) {
   if (typeof text !== 'string') {
      return `<${typeof text}>`;
   }
   return truncateUtf8(text.replace(CONTROL_PATTERN_GLOBAL, ' '), maxBytes);
}

/**
 * Describe a thrown value for one log line without ever throwing: its message (an Error) or string form, cleaned and
 * bounded. A value that cannot be read becomes a fixed text.
 * @param {unknown} cause - The thrown value.
 * @param {number} [maxBytes] - The byte bound (default `LOG_CAUSE_BYTES`).
 * @returns {string} The safe text.
 */
export function describeCause(cause, maxBytes = LOG_CAUSE_BYTES) {
   try {
      return cleanForLog(cause instanceof Error ? cause.message : String(cause), maxBytes);
   } catch {
      return 'unprintable value';
   }
}
