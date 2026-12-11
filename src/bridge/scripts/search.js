/**
 * The document search behind `search_documents`. Candidates come from the world collection, the embedded collection of
 * a parent, the embedded collections of every readable world document of a parent class (`parentType`), or a
 * compendium index; a world or embedded document is judged readable and exported by the canonical
 * functions of `canonical.js`, so the exclusions hold here too: a Setting in the `wiretap.` namespace never appears in
 * a row, a total or a match, and a filter or field on a User password path is refused. Matches are ordered by name and
 * uuid, or with `sort` by the scalar at the sort path and then the uuid (`compareSortEntries` of `searchFilters.js`),
 * so a page is deterministic and an opaque cursor names a position, not an offset.
 *
 * Filters. The grammar and the comparisons are in `searchFilters.js`. A `~` or `!~` pattern can run for a very long
 * time on some values, so the candidates that pass every other filter wait in a batch of `SEARCH_BATCH_SIZE` and each
 * pattern filter tests the batch in its own pattern worker (`patternMatcher.js`); the pattern tests of one call share
 * `FILTER_PATTERN_TIME_MAX_MS`, and a test past it refuses the call with `PATTERN_TIMEOUT`. The workers are closed when
 * the call ends and when it is aborted.
 *
 * Cost per call. Every readable document of the class gets an ordering key from its live name and the keys are sorted,
 * which is O(N log N) in the size of the collection on every call, with a yield every `SEARCH_BATCH_SIZE` documents;
 * no cap applies to that step. The scan that follows is bounded: name, subtype and folder tests read the live document
 * and cost no export, a document is exported only to test another filter, to read a sort value or to build a row with
 * `fields`, and a call examines at most `SEARCH_SCAN_MAX` candidates after its cursor and exports at most
 * `SEARCH_EXPORT_MAX` of them, then reports `cut` and a cursor that resumes. The scan goes on past `limit` matches
 * until a cap or the end, because `total` counts the matches it examined. A sorted call scans from the first
 * candidate in name order under the same caps, orders the matches it found and returns those after its cursor. A
 * sorted call that a cap stops is refused with `SORT_INCOMPLETE` and returns nothing: an order over part of the
 * candidates is not the order asked for, and the refusal names `fullSort` and `timeoutMs`. With `fullSort` a sorted
 * call has no scan or export cap, so its order covers every candidate; its result starts with a `warnings` entry that
 * names how many documents it read, since the cost grows with the collection.
 *
 * Abort: the loop checks its signal at each yield and stops with `SEARCH_ABORTED`. A compendium `getIndex` call is not
 * abortable, and one batch of candidates may finish after the call timed out.
 *
 * Compendium index: the paths asked of `getIndex` merge into the pack's shared index and stay in memory for the
 * session. Only a path of one segment can be refused as a whole subtree; whether `system.<name>` is an object is not
 * known from the path, so a two-segment path may add a whole sub-object to every index entry.
 */

import { getBudget } from '$shared/budgets.js';
import { cleanForLog } from '$shared/logText.js';
import { parsePath, resolvePath } from '$shared/docPath.js';
import { truncateUtf8, utf8Bytes } from '$shared/utf8.js';
import { SECRET_KEY, USER_EXCLUDED_FIELDS, exportDocument, unreadable } from '~/bridge/scripts/canonical.js';
import { createPatternMatcher } from '~/bridge/scripts/patternMatcher.js';
import { ScriptError } from '~/bridge/scripts/registry.js';
import {
   FILTER_PATTERN_TIME_MAX_MS,
   compareSortEntries,
   matchesValue,
   parseFilterOp,
} from '~/bridge/scripts/searchFilters.js';

/**
 * Longest name kept in a row and in the ordering key, in UTF-8 bytes.
 * @type {number}
 */
const NAME_MAX_BYTES = 40;

/**
 * Longest string value in a row's field map, in UTF-8 bytes.
 * @type {number}
 */
const VALUE_MAX_BYTES = 64;

/**
 * Longest caller text echoed in an error, in UTF-8 bytes.
 * @type {number}
 */
const ECHO_MAX_BYTES = 48;

/**
 * Top-level filter paths a live document answers without an export.
 * @type {readonly string[]}
 */
const CHEAP_FIELDS = Object.freeze([
   'name',
   'type',
   'folder',
]);

/**
 * Top-level paths that name a whole subtree; a compendium index is never asked for one.
 * @type {readonly string[]}
 */
const WHOLE_SUBTREE_ROOTS = Object.freeze([
   'system',
   'items',
   'effects',
   'flags',
   'prototypeToken',
   'pages',
   'results',
   'ownership',
]);

/**
 * Document classes that are never searched in a compendium: their documents are not stored in packs and their
 * exclusions are enforced on live documents only.
 * @type {readonly string[]}
 */
const WORLD_ONLY = Object.freeze([
   'Setting',
   'User',
]);

/**
 * @typedef {object} SearchParams
 * @property {string} documentName - The document class.
 * @property {string} [type] - Only documents of this subtype.
 * @property {string} [query] - Only documents whose name contains this text, ignoring case.
 * @property {string[]} [filters] - `<path><operator><value>` filters on scalar values (`=` `!=` `<` `<=` `>` `>=` `~`
 * `!~`), all of which must match.
 * @property {string} [pack] - The compendium to search.
 * @property {string} [parentUuid] - The parent whose embedded documents to search.
 * @property {string} [parentType] - The parent class whose every readable world document's embedded documents to
 * search; excludes `pack` and `parentUuid`.
 * @property {{ path: string, direction?: 'asc' | 'desc' }} [sort] - Orders the matches by the scalar at `path`;
 * ascending by default.
 * @property {string[]} [fields] - Dotted paths whose scalar values are added to each row.
 * @property {number} [limit] - Rows per page; defaults to `SEARCH_DEFAULT_LIMIT`.
 * @property {string} [cursor] - The `nextCursor` of the previous page.
 * @property {boolean} [fullSort] - With `sort`: no scan or export cap, so the order covers every candidate. Ignored
 * without `sort`.
 * @property {number} [timeoutMs] - The call's time limit, read by the `callTool` dispatcher; the search ignores it.
 */

/**
 * @typedef {object} Candidate
 * @property {string} uuid - The document uuid.
 * @property {string} name - The document name (a Setting shows its key).
 * @property {string} type - The subtype, or an empty string.
 * @property {object} source - The live document or the index entry the candidate came from.
 * @property {boolean} live - Whether `source` is a live document (exported canonically) or an index entry.
 * @property {string} key - The ordering key.
 * @property {Record<string, unknown> | null} [data] - The canonical export, once a filter or a row has needed it.
 * @property {boolean} [partial] - True when that export left part of the document out at a redaction bound.
 * @property {string | number} [sortValue] - The scalar at the sort path, once a sorted call has matched the candidate.
 */

/**
 * @typedef {object} SearchResult
 * @property {string[]} [warnings] - The first key, present on a `fullSort` call: how many documents it read.
 * @property {unknown[][]} rows - The rows of the page.
 * @property {number} total - The matches among the candidates examined from the cursor onward. A sorted call scans
 * from the first candidate, so its total counts the sorted matches that come after the cursor in sort order.
 * @property {boolean} [cut] - True when an unsorted call stopped at its scan or export cap before the end of the
 * candidates; a sorted call a cap stops is refused instead.
 * @property {number} [scanned] - The candidates examined, present with `cut`.
 * @property {string} [nextCursor] - Resumes after the last row, or after the last candidate examined when a call is
 * cut.
 * @property {boolean} [fieldsDropped] - True when a lone row lost its `fields` values to fit the page.
 * @property {boolean} [partial] - True when an export a filter or a row read left part of a document out at a
 * redaction bound, so a filter or field value may be missing from it.
 */

/**
 * @typedef {{ segments: object[], path: string }} ParsedPath
 */

/**
 * @typedef {import('~/bridge/scripts/searchFilters.js').FilterOp & { parsed: ParsedPath }} SearchFilter
 */

/**
 * @typedef {object} SearchDeps
 * @property {typeof createPatternMatcher} createPatternMatcher - Makes the pattern matcher of a pattern filter.
 */

/**
 * Build a coded error.
 * @param {string} code - A stable error code such as `CURSOR_INVALID`.
 * @param {string} message - The refusal text, cut to 256 bytes.
 * @param {import('$shared/budgets.js').LimitPass} [limit] - The kept limit a `PATH_LIMIT` refusal passed.
 * @returns {ScriptError} The error.
 */
function fail(code, message, limit) {
   return new ScriptError(code, truncateUtf8(message, 256), { limit });
}

/**
 * Parse a dotted path for a filter or a field, refusing wildcards and the password paths of a User.
 * @param {string} path - A dotted path from a filter or a field list.
 * @param {string} documentName - The searched class.
 * @returns {ParsedPath} The parsed path.
 * @throws {ScriptError} A `PATH_*` code.
 */
function parseSearchPath(path, documentName) {
   /** @type {ReturnType<typeof parsePath>} The parse. */
   const parsed = parsePath(path);
   if (!parsed.ok) {
      throw fail(parsed.error.code, parsed.error.message, parsed.error.limit);
   }
   if (parsed.segments.some((segment) => segment.type === 'wildcard')) {
      throw fail('PATH_INVALID', 'A search path has no wildcard.');
   }
   if (documentName === 'User' && USER_EXCLUDED_FIELDS.includes(parsed.segments[0].name)) {
      throw fail('PATH_EXCLUDED', 'This field is not searchable.');
   }
   return {
      segments: parsed.segments,
      path,
   };
}

/**
 * Split a filter into its path, operator and value and check its path.
 * @param {string} filter - The filter text.
 * @param {string} documentName - The searched class.
 * @returns {SearchFilter} The parsed filter with its parsed path.
 * @throws {ScriptError} `ARGS_INVALID` from `parseFilterOp`, or a `PATH_*` code.
 */
function parseFilter(filter, documentName) {
   /** @type {import('~/bridge/scripts/searchFilters.js').FilterOp} The path, operator and value. */
   const op = parseFilterOp(filter);
   return {
      ...op,
      parsed: parseSearchPath(op.path, documentName),
   };
}

/**
 * Whether a path is one a live document answers without an export: a top-level name, type or folder.
 * @param {ParsedPath} parsed - A filter or sort path.
 * @returns {boolean} True for a cheap path.
 */
function isCheapPath(parsed) {
   return parsed.segments.length === 1 && CHEAP_FIELDS.includes(parsed.segments[0].name);
}

/**
 * Read a scalar at a parsed path of a data object.
 * @param {unknown} data - The export or index entry.
 * @param {ParsedPath} parsed - The path.
 * @returns {string | number | boolean | undefined} The scalar, or undefined when absent or not a scalar.
 */
function scalarAt(data, parsed) {
   /** @type {ReturnType<typeof resolvePath>} What the path resolves to. */
   const found = resolvePath(data, parsed.segments);
   if (!found.found) {
      return undefined;
   }
   /** @type {{ value: unknown }} The value found at the path. */
   const { value } = found;
   /** @type {boolean} Whether the value is a scalar a filter or a row can show. */
   const scalar =
      typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
   return scalar ? value : undefined;
}

/**
 * Build the ordering key of a candidate: the shortened name, then the uuid.
 * @param {string} name - The document name, cut to 40 bytes.
 * @param {string} uuid - The document uuid, which breaks ties between equal names.
 * @returns {string} The string that orders and positions a row.
 */
function keyOf(name, uuid) {
   return `${truncateUtf8(name.replaceAll('\u0000', ' '), NAME_MAX_BYTES)}\u0000${uuid}`;
}

/**
 * Encode text as unpadded base64url of its UTF-8 bytes.
 * @param {string} text - The cursor text to encode.
 * @returns {string} The base64url text.
 */
function toBase64Url(text) {
   /** @type {Uint8Array} The text's bytes. */
   const bytes = new TextEncoder().encode(text);
   return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/**
 * Decode base64url text made by `toBase64Url`.
 * @param {string} cursor - The base64url text.
 * @returns {string} The decoded text.
 * @throws {Error} When the text is not base64 or its bytes are not UTF-8.
 */
function fromBase64Url(cursor) {
   /** @type {Uint8Array} The decoded bytes. */
   const bytes = Uint8Array.from(atob(cursor.replaceAll('-', '+').replaceAll('_', '/')), (character) =>
      character.charCodeAt(0),
   );
   return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

/**
 * The refusal of a cursor this search did not issue for these arguments.
 * @returns {ScriptError} The `CURSOR_INVALID` error.
 */
function invalidCursor() {
   return fail('CURSOR_INVALID', 'The cursor is not valid; search again without it.');
}

/**
 * Encode the position after a candidate as an opaque cursor.
 * @param {string} key - The ordering key of the last row of the page.
 * @returns {string} A base64url cursor.
 */
function encodeCursor(key) {
   return toBase64Url(key);
}

/**
 * Decode a cursor into an ordering key.
 * @param {string} cursor - A `nextCursor` value from an earlier unsorted page.
 * @returns {string} The key it names.
 * @throws {ScriptError} `CURSOR_INVALID` when the cursor is not one an unsorted search issued.
 */
function decodeCursor(cursor) {
   try {
      /** @type {string} The decoded key: the name, one NUL and the uuid. */
      const key = fromBase64Url(cursor);
      if (key.indexOf('\u0000') > 0) {
         return key;
      }
   } catch {
      // A malformed cursor is reported below.
   }
   throw invalidCursor();
}

/**
 * Encode the position after a candidate of a sorted page as an opaque cursor: base64url JSON of the sort it was made
 * for, the candidate's sort value and its uuid.
 * @param {string} sortName - The sort path and direction, separated by one space.
 * @param {Candidate} candidate - The last row of the page.
 * @returns {string} A base64url cursor.
 */
function encodeSortCursor(sortName, candidate) {
   return toBase64Url(JSON.stringify({
      s: sortName,
      v: candidate.sortValue,
      u: candidate.uuid,
   }));
}

/**
 * Decode a sorted cursor into the sort entry it names.
 * @param {string} cursor - A `nextCursor` value from an earlier sorted page.
 * @param {string} sortName - The sort path and direction of this call, separated by one space.
 * @returns {import('~/bridge/scripts/searchFilters.js').SortEntry} The position the next page starts after.
 * @throws {ScriptError} `CURSOR_INVALID` when the cursor is not one a search with this sort issued.
 */
function decodeSortCursor(cursor, sortName) {
   /** @type {any} The decoded position. */
   let position;
   try {
      position = JSON.parse(fromBase64Url(cursor));
   } catch {
      throw invalidCursor();
   }
   /** @type {unknown} The sort value of the position. */
   const value = position?.v;
   if (
      position?.s !== sortName ||
      typeof position.u !== 'string' ||
      !(value === undefined || typeof value === 'number' || typeof value === 'string')
   ) {
      throw invalidCursor();
   }
   return {
      value,
      uuid: position.u,
   };
}

/**
 * Choose the paths a compendium index is asked for. The pack index is shared state: `getIndex` merges the requested
 * fields into the pack's one index and keeps them for the session (`CompendiumCollection#getIndex`), so the request is
 * bounded to a few short scalar paths and never names a whole subtree.
 * @param {ParsedPath[]} paths - The parsed filter and field paths.
 * @returns {string[]} The distinct paths to request.
 * @throws {ScriptError} `ARGS_INVALID` when a path or the set of paths is outside the bounds.
 */
function indexPathsOf(paths) {
   /** @type {string[]} The distinct paths. */
   const distinct = Array.from(new Set(paths.map((entry) => entry.path)));
   /** @type {number} The most distinct paths. */
   const fieldsMax = getBudget('SEARCH_INDEX_FIELDS_MAX').value;
   /** @type {number} The most segments of a path. */
   const segmentsMax = getBudget('SEARCH_INDEX_SEGMENTS_MAX').value;
   if (distinct.length > fieldsMax) {
      throw fail('ARGS_INVALID', `A compendium search takes at most ${fieldsMax} distinct filter and field paths.`);
   }
   for (const entry of paths) {
      // A pack index entry is raw source data, not a redacted export: a secret-named segment is never asked for.
      if (entry.segments.some((segment) => typeof segment.name === 'string' && SECRET_KEY.test(segment.name))) {
         throw fail('PATH_EXCLUDED', 'This field is not searchable.');
      }
      if (
         entry.segments.length > segmentsMax ||
         (entry.segments.length === 1 && WHOLE_SUBTREE_ROOTS.includes(entry.segments[0].name))
      ) {
         throw fail(
            'ARGS_INVALID',
            `A compendium path has at most ${segmentsMax} segments and is not a whole subtree such as 'system'.`,
         );
      }
   }
   return distinct;
}

/**
 * Collect the embedded documents of one class in every readable world document of a parent class. A parent class
 * embeds a class when its document class's `metadata.embedded` names it (`common/documents/actor.mjs:31`:
 * `embedded: {ActiveEffect: "effects", Item: "items"}`).
 * @param {string} documentName - The embedded class searched.
 * @param {SearchParams} params - The search, with `parentType` set.
 * @returns {{ items: object[], live: boolean }} The embedded documents, which are live documents.
 * @throws {ScriptError} `ARGS_INVALID` when `parentType` comes with `parentUuid` or `pack`, does not embed the class,
 * or is not a world collection.
 */
function parentTypeSource(documentName, params) {
   /** @type {SearchParams} The scope fields of the search. */
   const { pack, parentUuid, parentType } = params;
   if (parentUuid !== undefined || pack !== undefined) {
      throw fail('ARGS_INVALID', 'parentType excludes parentUuid and pack.');
   }
   /** @type {string} The parent class as echoed in a refusal. */
   const echo = cleanForLog(parentType, ECHO_MAX_BYTES);
   /** @type {Record<string, string> | undefined} The embedded classes of the parent class by name. */
   const embedded = CONFIG[parentType]?.documentClass?.metadata?.embedded;
   if (embedded === undefined || !Object.hasOwn(embedded, documentName)) {
      throw fail('ARGS_INVALID', `'${echo}' documents do not embed ${documentName} documents.`);
   }
   /** @type {Iterable<object> | undefined} The world collection of the parent class. */
   const parents = game.collections.get(parentType);
   if (parents === undefined) {
      throw fail('ARGS_INVALID', `'${echo}' documents are not a world collection.`);
   }
   /** @type {object[]} The embedded documents of every readable parent. */
   const items = [];
   for (const parent of parents) {
      if (unreadable(parent) === null) {
         items.push(...parent.getEmbeddedCollection(documentName));
      }
   }
   return {
      items,
      live: true,
   };
}

/**
 * Collect the live documents or index entries to search.
 * @param {SearchParams} params - The search.
 * @param {ParsedPath[]} paths - The parsed filter and field paths an index entry must carry.
 * @returns {Promise<{ items: object[], live: boolean }>} The items and whether they are live documents.
 * @throws {ScriptError} `ARGS_INVALID` or `DOC_NOT_FOUND`.
 */
async function sourceOf(params, paths) {
   /** @type {SearchParams} The scope fields of the search. */
   const { documentName, pack, parentUuid, parentType } = params;
   if (!CONST.ALL_DOCUMENT_TYPES.includes(documentName)) {
      throw fail('ARGS_INVALID', `Unknown documentName '${cleanForLog(documentName, ECHO_MAX_BYTES)}'.`);
   }
   if (parentType !== undefined) {
      return parentTypeSource(documentName, params);
   }
   if (pack !== undefined && parentUuid !== undefined) {
      throw fail('ARGS_INVALID', 'pack and parentUuid exclude each other.');
   }
   if (pack !== undefined) {
      if (WORLD_ONLY.includes(documentName)) {
         throw fail('ARGS_INVALID', `${documentName} documents are not searched in a compendium.`);
      }
      /** @type {{ documentName: string, collection?: string, getIndex: Function } | undefined} The pack found. */
      const compendium = game.packs.get(pack);
      if (compendium === undefined || compendium.documentName !== documentName) {
         throw fail('DOC_NOT_FOUND', `No ${documentName} compendium '${cleanForLog(pack, ECHO_MAX_BYTES)}'.`);
      }
      /** @type {Iterable<object>} The index entries, with only the fields the search needs. */
      const index = await compendium.getIndex({ fields: indexPathsOf(paths) });
      return {
         items: Array.from(index).map((entry) => ({
            ...entry,
            uuid: entry.uuid ?? `Compendium.${compendium.collection ?? pack}.${documentName}.${entry._id}`,
         })),
         live: false,
      };
   }
   if (parentUuid !== undefined) {
      try {
         /** @type {{ getEmbeddedCollection?: Function } | null} The document that holds the embedded collection. */
         const parent = await fromUuid(parentUuid);
         /** @type {Iterable<object> | undefined} The embedded documents. */
         const collection = parent?.getEmbeddedCollection?.(documentName);
         if (collection !== undefined) {
            return {
               items: Array.from(collection),
               live: true,
            };
         }
      } catch {
         // A parent without that collection is reported below.
      }
      throw fail('DOC_NOT_FOUND', `No ${documentName} documents under '${cleanForLog(parentUuid, ECHO_MAX_BYTES)}'.`);
   }
   /** @type {Iterable<object> | undefined} The world collection. */
   const collection = game.collections.get(documentName);
   if (collection === undefined) {
      throw fail('ARGS_INVALID', `${documentName} documents are searched with pack or parentUuid.`);
   }
   return {
      items: Array.from(collection),
      live: true,
   };
}

/**
 * Read the canonical export of a live candidate once and keep it on the candidate.
 * @param {Candidate} candidate - A live candidate.
 * @returns {Record<string, unknown> | null} The export, or null when the document is not exportable.
 */
function exportOf(candidate) {
   if (candidate.data === undefined) {
      /** @type {ReturnType<typeof exportDocument>} The export. */
      const exported = exportDocument(candidate.source, {});
      candidate.data = exported.ok ? exported.data : null;
      candidate.partial = exported.ok && exported.partial === true;
   }
   return candidate.data;
}

/**
 * Add the requested fields of a candidate to a row as a flat map of scalars.
 * @param {Candidate} candidate - A match whose field values are wanted.
 * @param {ParsedPath[]} fields - The parsed field paths.
 * @returns {Record<string, string | number | boolean>} The scalars found; long strings are shortened.
 */
function fieldValues(candidate, fields) {
   /** @type {unknown} The data to read: the canonical export of a live document, or the index entry. */
   const data = candidate.live ? (exportOf(candidate) ?? {}) : candidate.source;
   /** @type {Record<string, string | number | boolean>} The values found. */
   const values = {};
   for (const field of fields) {
      /** @type {string | number | boolean | undefined} The scalar at the path. */
      const value = scalarAt(data, field);
      if (value !== undefined) {
         values[field.path] = typeof value === 'string' ? truncateUtf8(value, VALUE_MAX_BYTES) : value;
      }
   }
   return values;
}

/**
 * Read a top-level scalar of a live document without exporting it.
 * @param {object} item - The live document.
 * @param {string} name - `name`, `type` or `folder`.
 * @returns {string | undefined} The value, or undefined when the document does not show it as text.
 */
function liveValue(item, name) {
   /** @type {unknown} The raw property; a folder is a document, a stand-in may hold its id. */
   const raw = name === 'folder' ? (item.folder?.id ?? item.folder) : item[name];
   return typeof raw === 'string' ? raw : undefined;
}

/**
 * Yield to the event loop for one macrotask. A message event is used because timers are clamped to 4 ms once nested.
 * @returns {Promise<void>} Resolves after the event loop has run its other queued tasks.
 */
export function yieldToEventLoop() {
   return new Promise((resolve) => {
      /** @type {MessageChannel} A one-shot channel. */
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
         channel.port1.close();
         resolve();
      };
      channel.port2.postMessage(null);
   });
}

/**
 * Read the scalar at a path of a candidate, exporting its document only when the live document cannot answer.
 * @param {Candidate} candidate - The document or index entry under test.
 * @param {ParsedPath} parsed - The path.
 * @param {{ exported: number, exportMax: number }} used - The exports used and allowed in this call.
 * @returns {{ value: string | number | boolean | undefined } | null} The scalar, undefined when missing, not a scalar
 * or not exportable; null when the export cap stops the read.
 */
function readValue(candidate, parsed, used) {
   if (candidate.live && isCheapPath(parsed)) {
      /** @type {string | undefined} The value the live document shows as text. */
      const cheap = liveValue(candidate.source, parsed.segments[0].name);
      if (cheap !== undefined) {
         return { value: cheap };
      }
   }
   if (candidate.live && candidate.data === undefined) {
      if (used.exported >= used.exportMax) {
         return null;
      }
      used.exported += 1;
   }
   /** @type {unknown} The data the path is read from. */
   const data = candidate.live ? exportOf(candidate) : candidate.source;
   return { value: data === null ? undefined : scalarAt(data, parsed) };
}

/**
 * Judge a candidate against the comparison filters and read what its pattern filters and its sort need. The
 * comparison filters on cheap paths come first, so a candidate they refuse costs no export.
 * @param {Candidate} candidate - The document or index entry under test, with its ordering key.
 * @param {SearchFilter[]} compare - The filters with `=` `!=` `<` `<=` `>` `>=`, cheap paths first.
 * @param {SearchFilter[]} patterns - The filters with `~` or `!~`.
 * @param {ParsedPath | undefined} sortPath - The sort path, when the call sorts.
 * @param {{ exported: number, exportMax: number }} used - The exports used and allowed in this call.
 * @returns {{ patternValues: Array<string | number | boolean>, sortValue: string | number | undefined } | false |
 * null} The values the pattern filters test, in their order, and the sort value; false when a filter refuses the
 * candidate (a pattern filter refuses a missing value); null when the export cap stops the judgement.
 */
function judge(candidate, compare, patterns, sortPath, used) {
   for (const filter of compare) {
      /** @type {ReturnType<typeof readValue>} The value at the filter path. */
      const read = readValue(candidate, filter.parsed, used);
      if (read === null) {
         return null;
      }
      if (!matchesValue(read.value, filter)) {
         return false;
      }
   }
   /** @type {Array<string | number | boolean>} The values the pattern filters test. */
   const patternValues = [];
   for (const filter of patterns) {
      /** @type {ReturnType<typeof readValue>} The value at the filter path. */
      const read = readValue(candidate, filter.parsed, used);
      if (read === null) {
         return null;
      }
      if (read.value === undefined) {
         return false;
      }
      patternValues.push(read.value);
   }
   /** @type {string | number | undefined} The sort value: numbers as numbers, other scalars as text. */
   let sortValue;
   if (sortPath !== undefined) {
      /** @type {ReturnType<typeof readValue>} The value at the sort path. */
      const read = readValue(candidate, sortPath, used);
      if (read === null) {
         return null;
      }
      sortValue = read.value === undefined || typeof read.value === 'number' ? read.value : String(read.value);
   }
   return {
      patternValues,
      sortValue,
   };
}

/**
 * Search documents and return one page.
 * @param {SearchParams} params - The validated search.
 * @param {AbortSignal} [signal] - Aborts when the call times out; the search stops at its next batch and a running
 * pattern test ends.
 * @param {SearchDeps} [deps] - The pattern matcher factory.
 * @returns {Promise<SearchResult>} The page, within `SEARCH_PAGE_MAX_BYTES`.
 * @throws {ScriptError} `ARGS_INVALID`, `DOC_NOT_FOUND`, `PATH_*`, `CURSOR_INVALID`, `PATTERN_TIMEOUT`,
 * `SEARCH_ABORTED`, or `SORT_INCOMPLETE` for a sorted call without `fullSort` that a cap stops.
 */
export async function searchDocuments(params, signal, deps = { createPatternMatcher }) {
   /** @type {SearchParams} The class, subtype, name query and sort of the search. */
   const { documentName, type, query, sort } = params;
   /** @type {SearchFilter[]} The parsed filters. */
   const filters = (params.filters ?? []).map((filter) => parseFilter(filter, documentName));
   /** @type {SearchFilter[]} The comparison filters, cheap paths first so a refusal there costs no export. */
   const compare = [
      ...filters.filter((filter) => !filter.pattern && isCheapPath(filter.parsed)),
      ...filters.filter((filter) => !filter.pattern && !isCheapPath(filter.parsed)),
   ];
   /** @type {SearchFilter[]} The pattern filters. */
   const patterns = filters.filter((filter) => filter.pattern !== undefined);
   /** @type {ParsedPath[]} The parsed field paths. */
   const fields = (params.fields ?? []).map((field) => parseSearchPath(field, documentName));
   /** @type {ParsedPath | undefined} The parsed sort path. */
   const sortPath = sort === undefined ? undefined : parseSearchPath(sort.path, documentName);
   /** @type {'asc' | 'desc'} The sort direction. */
   const direction = sort?.direction ?? 'asc';
   /** @type {string} The sort a sorted cursor is made for: the path and direction, separated by one space. */
   const sortName = sort === undefined ? '' : `${sort.path} ${direction}`;
   /** @type {import('~/bridge/scripts/searchFilters.js').SortEntry | undefined} A sorted page starts after this. */
   const position =
      sort === undefined || params.cursor === undefined ? undefined : decodeSortCursor(params.cursor, sortName);
   /** @type {string} The key an unsorted page must start after, or an empty string. */
   const after = sort !== undefined || params.cursor === undefined ? '' : decodeCursor(params.cursor);
   /** @type {number} The rows per page; the page still stops at `SEARCH_PAGE_MAX_BYTES`. */
   const limit = Math.max(Math.trunc(params.limit ?? getBudget('SEARCH_DEFAULT_LIMIT').value), 1);
   /** @type {string} The lower-cased query. */
   const needle = query === undefined ? '' : query.toLowerCase();
   /** @type {{ items: object[], live: boolean }} The candidates and whether they are live documents. */
   const { items, live } = await sourceOf(params, [
      ...filters.map((filter) => filter.parsed),
      ...fields,
      ...(sortPath === undefined ? [] : [sortPath]),
   ]);
   /** @type {number} Candidates examined between yields, and candidates in one batch of pattern tests. */
   const batchSize = getBudget('SEARCH_BATCH_SIZE').value;
   /** @type {boolean} Whether a sorted call reads every candidate, with no scan or export cap. */
   const fullSort = sort !== undefined && params.fullSort === true;
   /** @type {number} Candidates one call examines. */
   const scanMax = fullSort ? Infinity : getBudget('SEARCH_SCAN_MAX').value;
   /** @type {{ exported: number, exportMax: number }} Exports used and allowed. */
   const used = {
      exported: 0,
      exportMax: fullSort ? Infinity : getBudget('SEARCH_EXPORT_MAX').value,
   };

   /**
    * The refusal of an aborted call.
    * @returns {ScriptError} The `SEARCH_ABORTED` error.
    */
   const aborted = () => fail('SEARCH_ABORTED', 'The search was aborted; search again with the cursor to continue.');

   /**
    * Yield to the event loop and stop when the call was aborted.
    * @returns {Promise<void>} Resolves when the search may go on.
    * @throws {ScriptError} `SEARCH_ABORTED`.
    */
   const pause = async () => {
      await yieldToEventLoop();
      if (signal?.aborted === true) {
         throw aborted();
      }
   };

   /** @type {Candidate[]} Every readable document with its ordering key. */
   const ordered = [];
   for (const item of items) {
      if (live && unreadable(item) !== null) {
         continue;
      }
      /** @type {string} The name; a Setting has none and shows its key. */
      const name = typeof item.name === 'string' ? item.name : typeof item.key === 'string' ? item.key : '';
      ordered.push({
         uuid: item.uuid,
         name,
         type: typeof item.type === 'string' ? item.type : '',
         source: item,
         live,
         key: keyOf(name, item.uuid),
      });
      if (ordered.length % batchSize === 0) {
         await pause();
      }
   }
   ordered.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

   /** @type {Candidate[]} The matches among the candidates examined, in name order. */
   const matches = [];
   /** @type {number} The candidates examined. */
   let scanned = 0;
   /** @type {boolean} Whether a cap stopped the scan before the end. */
   let cut = false;
   /** @type {string} The key of the last candidate examined. */
   let lastKey = after;
   /** @type {Array<{ candidate: Candidate, values: Array<string | number | boolean> }>} Candidates awaiting tests. */
   let pending = [];
   /** @type {number} The time the pattern tests of this call took, in milliseconds. */
   let patternMs = 0;
   /** @type {import('~/bridge/scripts/patternMatcher.js').PatternMatcher[]} One matcher per pattern filter. */
   const matchers = [];

   /**
    * Close every pattern matcher, which settles a running pattern test with `null`.
    * @returns {void}
    */
   const closeMatchers = () => {
      for (const matcher of matchers) {
         matcher.close();
      }
   };

   /**
    * Test the waiting candidates against each pattern filter in turn and add those that pass every one to the
    * matches, in order.
    * @returns {Promise<void>} Resolves when the batch is judged.
    * @throws {ScriptError} `SEARCH_ABORTED`, or `PATTERN_TIMEOUT` when the tests pass `FILTER_PATTERN_TIME_MAX_MS`.
    */
   const flush = async () => {
      for (let index = 0; index < patterns.length && pending.length > 0; index++) {
         /** @type {number} The clock reading before the test. */
         const started = performance.now();
         /** @type {boolean[] | null} Whether each waiting value matches the pattern; null when the test did not end. */
         const answers = await matchers[index].test(
            pending.map((entry) => String(entry.values[index])),
            FILTER_PATTERN_TIME_MAX_MS - patternMs,
         );
         patternMs += performance.now() - started;
         if (answers === null) {
            if (signal?.aborted === true) {
               throw aborted();
            }
            throw fail(
               'PATTERN_TIMEOUT',
               `A filter pattern ran past ${FILTER_PATTERN_TIME_MAX_MS} ms; nothing was returned. ` +
                  'Use a simpler pattern.',
               {
                  budget: 'FILTER_PATTERN_TIME_MAX_MS',
                  value: Math.round(patternMs),
                  limit: FILTER_PATTERN_TIME_MAX_MS,
               },
            );
         }
         /** @type {boolean} Whether the filter keeps the values that do not match. */
         const negated = patterns[index].op === '!~';
         pending = pending.filter((_, at) => answers[at] !== negated);
      }
      matches.push(...pending.map((entry) => entry.candidate));
      pending = [];
   };

   signal?.addEventListener('abort', closeMatchers);
   try {
      for (const filter of patterns) {
         matchers.push(
            deps.createPatternMatcher(filter.pattern.body, { Worker: globalThis.Worker }, filter.pattern.flags),
         );
      }
      for (const candidate of ordered) {
         if (sort === undefined && candidate.key <= after) {
            continue;
         }
         if (scanned >= scanMax) {
            cut = true;
            break;
         }
         /** @type {ReturnType<typeof judge>} The judgement; null when the export cap stops the call. */
         let judged = false;
         if (
            (type === undefined || candidate.type === type) &&
            (needle === '' || candidate.name.toLowerCase().includes(needle))
         ) {
            judged = judge(candidate, compare, patterns, sortPath, used);
         }
         if (judged === null) {
            cut = true;
            break;
         }
         scanned += 1;
         lastKey = candidate.key;
         if (judged !== false) {
            candidate.sortValue = judged.sortValue;
            pending.push({
               candidate,
               values: judged.patternValues,
            });
            if (pending.length >= batchSize) {
               await flush();
            }
         }
         if (scanned % batchSize === 0) {
            await pause();
         }
      }
      await flush();
   } finally {
      signal?.removeEventListener('abort', closeMatchers);
      closeMatchers();
   }
   if (cut && sort !== undefined) {
      // The scan cap counts every candidate of the scope, filtered or not, so only a narrower scope shortens it; the
      // export cap counts only the candidates `type` and `query` let through. The scan check runs before the export,
      // so a call the export cap stopped has scanned fewer than the scan cap.
      throw fail(
         'SORT_INCOMPLETE',
         scanned >= scanMax
            ? `A sorted search orders only what it reads; this one hit its scan cap after ${scanned} documents, so ` +
               'nothing was returned. Filters do not shorten the scan: set parentUuid, parentType or pack, or retry ' +
               'with fullSort: true (slow; add timeoutMs).'
            : `A sorted search orders only what it reads; this one hit its export cap after ${scanned} documents, ` +
               'so nothing was returned. Narrow type or query (they pick what is exported), or retry with fullSort: ' +
               'true (slow; add timeoutMs).',
      );
   }

   /**
    * The sort entry of a matched candidate.
    * @param {Candidate} candidate - A match of a sorted call.
    * @returns {import('~/bridge/scripts/searchFilters.js').SortEntry} Its sort value and uuid.
    */
   const entryOf = (candidate) => ({
      value: candidate.sortValue,
      uuid: candidate.uuid,
   });
   /** @type {Candidate[]} The matches a page is cut from, in page order: name order, or sort order after the cursor. */
   let listed = matches;
   if (sort !== undefined) {
      listed = [...matches].sort((a, b) => compareSortEntries(entryOf(a), entryOf(b), direction));
      if (position !== undefined) {
         listed = listed.filter((candidate) => compareSortEntries(entryOf(candidate), position, direction) > 0);
      }
   }
   /** @type {Candidate[]} The candidates of this page. */
   const page = listed.slice(0, limit);
   /** @type {number} The largest page. */
   const pageMax = getBudget('SEARCH_PAGE_MAX_BYTES').value;
   /**
    * The rows of this page, before the page budget cuts them. Rows are built only until their bytes alone pass the
    * page budget: a page holds every row it keeps, so no later row can be kept, and a large `limit` costs no export
    * or fitting work past that point.
    * @type {unknown[][]}
    */
   const rows = [];
   /** @type {number} The bytes of the rows built so far. */
   let rowBytes = 0;
   for (const candidate of page) {
      if (rowBytes > pageMax) {
         break;
      }
      /** @type {unknown[]} The row: uuid, name, type and, when fields were asked for, their values. */
      const row = [
         candidate.uuid,
         truncateUtf8(candidate.name, VALUE_MAX_BYTES),
         candidate.type,
      ];
      if (fields.length > 0) {
         row.push(fieldValues(candidate, fields));
      }
      rows.push(row);
      rowBytes += utf8Bytes(JSON.stringify(row));
   }
   /** @type {boolean} Whether an export this call read left part of a document out. */
   const partial = ordered.some((candidate) => candidate.partial === true);
   /**
    * Build the result for the first `count` rows.
    * @param {number} count - How many rows to keep.
    * @returns {SearchResult} The result.
    */
   const build = (count) => {
      /** @type {SearchResult} The result without a cursor. */
      const result = {
         ...(fullSort
            ? {
               warnings: [
                  `fullSort read all ${scanned} documents with no scan or export cap; it can be slow on a large ` +
                     'collection.',
               ],
            }
            : {}),
         rows: rows.slice(0, count),
         total: listed.length,
      };
      if (cut) {
         result.cut = true;
         result.scanned = scanned;
      }
      if (count < listed.length) {
         result.nextCursor =
            sort === undefined ? encodeCursor(page[count - 1].key) : encodeSortCursor(sortName, page[count - 1]);
      } else if (cut) {
         result.nextCursor = encodeCursor(lastKey);
      }
      if (fieldsDropped) {
         result.fieldsDropped = true;
      }
      if (partial) {
         result.partial = true;
      }
      return result;
   };
   /** @type {boolean} Whether a row lost its field values to fit the page. */
   let fieldsDropped = false;
   /** @type {number} The rows kept. */
   let count = rows.length;
   while (count > 1 && utf8Bytes(JSON.stringify(build(count))) > pageMax) {
      count -= 1;
   }
   if (count === 1 && rows[0].length > 3 && utf8Bytes(JSON.stringify(build(1))) > pageMax) {
      // A lone row whose field values overflow the page degrades to its uuid, name and type.
      rows[0] = rows[0].slice(0, 3);
      fieldsDropped = true;
   }
   return build(count);
}
