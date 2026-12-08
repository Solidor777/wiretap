/**
 * The filter grammar and the sort order of `search_documents`. A filter is a dotted path, one operator and a value:
 * `=` and `!=` compare the scalar at the path as text, `<` `<=` `>` `>=` compare a number value with a number, and
 * `~` / `!~` test a `/pattern/` or `/pattern/i` regular expression. A pattern can run for a very long time on some
 * values (catastrophic backtracking), so it is never run here: `search.js` runs it in the pattern worker of
 * `patternMatcher.js` under `FILTER_PATTERN_TIME_MAX_MS`.
 */

import { cleanForLog } from '$shared/logText.js';
import { ScriptError } from '~/bridge/scripts/registry.js';

/**
 * The most characters in the body of a filter pattern.
 * @type {number}
 */
export const FILTER_PATTERN_MAX_CHARS = 100;

/**
 * The most time, in milliseconds, the pattern tests of one search call may take together.
 * @type {number}
 */
export const FILTER_PATTERN_TIME_MAX_MS = 5000;

/**
 * Longest filter text echoed in a refusal, in UTF-8 bytes.
 * @type {number}
 */
const ECHO_MAX_BYTES = 48;

/**
 * The characters an operator starts with.
 * @type {RegExp}
 */
const OPERATOR_START = /[=!<>~]/;

/**
 * The operators, longest first, so a two-character operator is read before its one-character start.
 * @type {readonly string[]}
 */
const OPERATORS = Object.freeze([
   '!~',
   '!=',
   '<=',
   '>=',
   '<',
   '>',
   '=',
   '~',
]);

/**
 * The operators that compare a number value with a number.
 * @type {readonly string[]}
 */
const NUMBER_OPERATORS = Object.freeze([
   '<',
   '<=',
   '>',
   '>=',
]);

/**
 * The flags a filter pattern may carry: none, or `i` to ignore case.
 * @type {readonly string[]}
 */
const PATTERN_FLAGS = Object.freeze([
   '',
   'i',
]);

/**
 * @typedef {object} FilterOp
 * @property {string} path - The dotted path before the operator, not yet checked.
 * @property {'=' | '!=' | '<' | '<=' | '>' | '>=' | '~' | '!~'} op - The operator.
 * @property {string} value - The text after the operator.
 * @property {number} [number] - The value as a number, for `<` `<=` `>` `>=`.
 * @property {{ body: string, flags: '' | 'i' }} [pattern] - The pattern body and flags, for `~` and `!~`.
 */

/**
 * @typedef {object} SortEntry
 * @property {string | number | undefined} value - The scalar at the sort path: a number, other scalars as text, or
 * `undefined` when missing.
 * @property {string} uuid - The document uuid, which orders entries with equal values.
 */

/**
 * Build an `ARGS_INVALID` refusal that names the filter.
 * @param {string} filter - The filter text.
 * @param {string} reason - Why the filter is refused, starting lower case.
 * @returns {ScriptError} The error.
 */
function refuse(filter, reason) {
   return new ScriptError('ARGS_INVALID', `The filter '${cleanForLog(filter, ECHO_MAX_BYTES)}' ${reason}.`);
}

/**
 * Read a `/body/` or `/body/i` pattern value. The body runs from the first slash to the last, so a slash inside it
 * is kept.
 * @param {string} filter - The filter text, echoed in a refusal.
 * @param {string} value - The text after the operator.
 * @returns {{ body: string, flags: '' | 'i' }} The body and flags.
 * @throws {ScriptError} `ARGS_INVALID` for a value that is not a pattern, a body over `FILTER_PATTERN_MAX_CHARS`
 * characters, or a pattern that does not compile.
 */
function parsePattern(filter, value) {
   /** @type {number} Where the body ends. */
   const end = value.lastIndexOf('/');
   /** @type {string} The text after the closing slash. */
   const flags = value.slice(end + 1);
   if (!value.startsWith('/') || end <= 0 || !PATTERN_FLAGS.includes(flags)) {
      throw refuse(filter, 'needs a /pattern/ or /pattern/i value');
   }
   /** @type {string} The pattern body. */
   const body = value.slice(1, end);
   if (body.length > FILTER_PATTERN_MAX_CHARS) {
      throw refuse(filter, `has a pattern over ${FILTER_PATTERN_MAX_CHARS} characters`);
   }
   try {
      new RegExp(body, flags);
   } catch {
      throw refuse(filter, 'has a pattern that is not a valid regular expression');
   }
   return {
      body,
      flags,
   };
}

/**
 * Split a filter into its path, operator and value. The operator starts at the first of the characters
 * `= ! < > ~` and is the longest operator found there.
 * @param {string} filter - The filter text.
 * @returns {FilterOp} The parsed filter.
 * @throws {ScriptError} `ARGS_INVALID` for a filter with no path or no operator, a number comparison whose value is
 * not a finite number, or a pattern operator whose value is not a valid pattern.
 */
export function parseFilterOp(filter) {
   /** @type {number} Where the first operator character is, or -1. */
   const start = filter.search(OPERATOR_START);
   /** @type {string | undefined} The operator at that place. */
   const op = start < 0 ? undefined : OPERATORS.find((operator) => filter.startsWith(operator, start));
   if (op === undefined || start === 0) {
      throw refuse(filter, 'is not path, operator (= != < <= > >= ~ !~) and value');
   }
   /** @type {FilterOp} The parsed filter. */
   const parsed = {
      path: filter.slice(0, start),
      op,
      value: filter.slice(start + op.length),
   };
   if (NUMBER_OPERATORS.includes(op)) {
      /** @type {number} The value as a number. */
      const number = Number(parsed.value);
      if (parsed.value.trim() === '' || !Number.isFinite(number)) {
         throw refuse(filter, `needs a number after ${op}`);
      }
      parsed.number = number;
   } else if (op === '~' || op === '!~') {
      parsed.pattern = parsePattern(filter, parsed.value);
   }
   return parsed;
}

/**
 * Whether a value at a filter path satisfies a comparison filter. A missing or non-scalar value never matches, for
 * every operator including `!=`. The pattern operators `~` and `!~` are answered by the pattern worker, not here.
 * @param {unknown} actual - The value at the filter path.
 * @param {FilterOp} filter - A parsed filter whose operator is `=`, `!=`, `<`, `<=`, `>` or `>=`.
 * @returns {boolean} Whether the value matches.
 */
export function matchesValue(actual, filter) {
   /** @type {boolean} Whether the value is a scalar a filter can test. */
   const scalar =
      typeof actual === 'string' ||
      typeof actual === 'boolean' ||
      (typeof actual === 'number' && Number.isFinite(actual));
   if (!scalar) {
      return false;
   }
   if (filter.op === '=') {
      return String(actual) === filter.value;
   }
   if (filter.op === '!=') {
      return String(actual) !== filter.value;
   }
   if (typeof actual !== 'number') {
      return false;
   }
   if (filter.op === '<') {
      return actual < filter.number;
   }
   if (filter.op === '<=') {
      return actual <= filter.number;
   }
   if (filter.op === '>') {
      return actual > filter.number;
   }
   return actual >= filter.number;
}

/**
 * Order two sort entries. Present values come before missing ones in both directions; ascending puts numbers before
 * text, numbers by value and text by `localeCompare` with the runtime's default locale; descending reverses the
 * order of present values; equal values are ordered by uuid ascending, by code unit.
 * @param {SortEntry} a - The first entry.
 * @param {SortEntry} b - The second entry.
 * @param {'asc' | 'desc'} direction - `asc` for the ascending order, `desc` to reverse the order of present values.
 * @returns {number} Negative when `a` comes first, positive when `b` does, 0 for the same uuid and value.
 */
export function compareSortEntries(a, b, direction) {
   /** @type {number} The order of the values alone. */
   let order = 0;
   if (a.value === undefined || b.value === undefined) {
      order = (a.value === undefined ? 1 : 0) - (b.value === undefined ? 1 : 0);
   } else {
      if (typeof a.value === 'number' && typeof b.value === 'number') {
         order = a.value - b.value;
      } else if (typeof a.value === 'number' || typeof b.value === 'number') {
         order = typeof a.value === 'number' ? -1 : 1;
      } else {
         order = a.value.localeCompare(b.value);
      }
      if (direction === 'desc') {
         order = -order;
      }
   }
   if (order !== 0) {
      return order;
   }
   return a.uuid < b.uuid ? -1 : a.uuid > b.uuid ? 1 : 0;
}
