import { getBudget } from '$shared/budgets.js';
import { parsePath, resolvePath, resolvePaths } from '$shared/docPath.js';
import { truncateUtf8, utf8Bytes } from '$shared/utf8.js';
import { ImageResult } from '~/bridge/scripts/imageResult.js';

/**
 * @typedef {object} CompactOptions
 * @property {RegExp} [keyPattern] - Matches the key names of the `system` leaves that appear in the view; defaults to
 * `DEFAULT_KEY_PATTERN`.
 * @property {string[]} [keyPaths] - Dotted paths below `system` naming the leaves to show, in order; when this is a
 * list, `keyPattern` is not used. A path that does not end at a scalar, or holds an unsafe segment, is skipped.
 * @property {string[]} [embedded] - The names of the embedded collections to list as tuples; defaults to every
 * top-level array whose first element is an object with a string `_id`.
 * @property {string} [version] - The content version of the document, shown in the header between `type` and
 * `fields` (cut to 32 bytes) when it is a non-empty string.
 * @property {boolean} [partial] - Whether the export the view is built from left part of the document out; the view
 * then carries `partial: true`.
 */

/**
 * @typedef {object} LeafOutcome
 * @property {Array<[string, string | number | boolean]>} leaves - At most `COMPACT_LEAVES_MAX` path and value pairs.
 * @property {boolean} cut - Whether a leaf was left out or cut: a matching leaf past the count or path bound, a string
 * value cut to `VALUE_MAX_BYTES`, or a non-empty object the walk did not enter at its depth or object bound.
 */

/**
 * @typedef {object} ShapeRefusal
 * @property {false} ok - The call is refused.
 * @property {string} error - `<code>: <message>`.
 * @property {import('$shared/budgets.js').LimitPass} [limit] - The kept limit a refused path passed, on `PATH_LIMIT`.
 */

/**
 * @typedef {{ ok: true, value: Record<string, unknown>, missing: string[] } | ShapeRefusal} ProjectOutcome
 */

/**
 * @typedef {{ ok: true, values: Record<string, unknown>, missing: string[] } | ShapeRefusal} PathsOutcome
 */

/**
 * The key names of the `system` leaves a compact view shows when the caller names no pattern.
 * @type {RegExp}
 */
export const DEFAULT_KEY_PATTERN = /^(value|max|min|level|rank|quantity|equipped|formula|damage|armor|cost)$/;

/**
 * Most `system` leaves in one compact view.
 * @type {number}
 */
export const COMPACT_LEAVES_MAX = 24;

/**
 * Deepest `system` nesting the leaf walk enters; the `system` object itself is level 1.
 * @type {number}
 */
const LEAF_DEPTH_MAX = 6;

/**
 * Most objects the leaf walk visits, so a huge or cyclic tree costs bounded work.
 * @type {number}
 */
const LEAF_NODES_MAX = 2000;

/**
 * Longest `system` leaf path kept in a compact view, in characters; a longer one is left out.
 * @type {number}
 */
const LEAF_PATH_MAX_CHARS = 96;

/**
 * Longest string value in a compact view or an ack, in UTF-8 bytes.
 * @type {number}
 */
const VALUE_MAX_BYTES = 64;

/**
 * Longest `uuid` in a compact view, in UTF-8 bytes.
 * @type {number}
 */
const UUID_MAX_BYTES = 96;

/**
 * Longest `type` in a compact view, in UTF-8 bytes.
 * @type {number}
 */
const TYPE_MAX_BYTES = 32;

/**
 * Longest `version` in a compact view, in UTF-8 bytes.
 * @type {number}
 */
const VERSION_MAX_BYTES = 32;

/**
 * Most embedded collections one compact view lists; further collections are left out and the view is marked cut.
 * @type {number}
 */
const COLLECTIONS_MAX = 8;

/**
 * Longest embedded collection name in a compact view, in UTF-8 bytes; a longer name is shortened.
 * @type {number}
 */
const COLLECTION_NAME_MAX_BYTES = 32;

/**
 * Longest id of an embedded tuple, in UTF-8 bytes (a Foundry id is 16 characters).
 * @type {number}
 */
const TUPLE_ID_MAX_BYTES = 16;

/**
 * Longest name of an embedded tuple, in UTF-8 bytes.
 * @type {number}
 */
const TUPLE_NAME_MAX_BYTES = 24;

/**
 * Longest type of an embedded tuple, in UTF-8 bytes.
 * @type {number}
 */
const TUPLE_TYPE_MAX_BYTES = 16;

/**
 * Most fields in one ack.
 * @type {number}
 */
const ACK_KEYS_MAX = 16;

/**
 * Longest key in an ack, in UTF-8 bytes.
 * @type {number}
 */
const ACK_KEY_MAX_BYTES = 32;

/**
 * Longest ack string value to start from, in UTF-8 bytes; shortened until the whole ack fits.
 * @type {number}
 */
const ACK_VALUE_START_BYTES = 80;

/**
 * Check that a value is a plain object: not null, not an array.
 * @param {unknown} value - The candidate to check.
 * @returns {boolean} Whether it is.
 */
function isRecord(value) {
   return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Read an own property only.
 * @param {object} source - The object to read.
 * @param {string} key - The property name.
 * @returns {unknown} The own value, or undefined when absent or inherited.
 */
function own(source, key) {
   return Object.hasOwn(source, key) ? source[key] : undefined;
}

/**
 * Define an own, enumerable data property, so a key such as `__proto__` is stored as data.
 * @param {Record<string, unknown>} target - The object to extend.
 * @param {string} key - The property name.
 * @param {unknown} value - The property value.
 * @returns {void}
 */
function setOwn(target, key, value) {
   Object.defineProperty(target, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
   });
}

/**
 * Measure a value as the JSON text a tool returns.
 * @param {unknown} value - The value to measure.
 * @returns {number} The UTF-8 byte length of its JSON.
 */
function jsonBytes(value) {
   return utf8Bytes(JSON.stringify(value));
}

/**
 * Bound a leaf value: a string is cut to `VALUE_MAX_BYTES`.
 * @param {string | number | boolean} value - The scalar.
 * @returns {{ value: string | number | boolean, cut: boolean }} The bounded value and whether it was cut.
 */
function leafValue(value) {
   if (typeof value !== 'string') {
      return {
         value,
         cut: false,
      };
   }
   /** @type {string} The bounded text. */
   const bounded = truncateUtf8(value, VALUE_MAX_BYTES);
   return {
      value: bounded,
      cut: bounded !== value,
   };
}

/**
 * Collect the scalar leaves of a `system` tree whose key matches the pattern. Depth-first in property order; arrays
 * are not entered and each object is entered once. Once the leaves are full the walk goes on only until it finds one
 * more matching leaf, which marks the outcome cut.
 * @param {unknown} system - The `system` value of the document.
 * @param {RegExp} pattern - Matches a leaf key; has no `g` or `y` flag.
 * @returns {LeafOutcome} The leaves and whether any was left out or cut.
 */
function collectLeaves(system, pattern) {
   /** @type {Array<[string, string | number | boolean]>} The leaves found. */
   const leaves = [];
   /** @type {boolean} Whether a leaf was left out or cut. */
   let cut = false;
   /** @type {Set<object>} The objects already entered. */
   const seen = new Set();
   /** @type {{ nodes: number }} The visit counter. */
   const budget = { nodes: 0 };

   /**
    * Walk one object.
    * @param {Record<string, unknown>} node - The object.
    * @param {string} path - Its dotted path from the document.
    * @param {number} depth - Its nesting level.
    * @returns {void}
    */
   function walk(node, path, depth) {
      if (seen.has(node)) {
         return;
      }
      if (budget.nodes >= LEAF_NODES_MAX) {
         cut = true;
         return;
      }
      seen.add(node);
      budget.nodes += 1;
      for (const key of Object.keys(node)) {
         if (cut && leaves.length >= COMPACT_LEAVES_MAX) {
            return;
         }
         /** @type {unknown} The property value. */
         const value = node[key];
         /** @type {string} The property's dotted path. */
         const keyPath = `${path}.${key}`;
         if (
            typeof value === 'string' ||
            typeof value === 'boolean' ||
            (typeof value === 'number' && Number.isFinite(value))
         ) {
            if (!pattern.test(key)) {
               continue;
            }
            if (keyPath.length > LEAF_PATH_MAX_CHARS || leaves.length >= COMPACT_LEAVES_MAX) {
               cut = true;
               continue;
            }
            /** @type {ReturnType<typeof leafValue>} The bounded value. */
            const bounded = leafValue(value);
            cut ||= bounded.cut;
            leaves.push([
               keyPath,
               bounded.value,
            ]);
         } else if (isRecord(value)) {
            if (depth < LEAF_DEPTH_MAX) {
               walk(value, keyPath, depth + 1);
            } else if (Object.keys(value).length > 0) {
               cut = true;
            }
         }
      }
   }

   if (isRecord(system)) {
      walk(system, 'system', 1);
   }
   return {
      leaves,
      cut,
   };
}

/**
 * Read the named scalar leaves of a `system` tree, in the order named. Reads own properties only.
 * @param {unknown} system - The `system` value of the document.
 * @param {unknown[]} keyPaths - Dotted paths below `system`.
 * @returns {LeafOutcome} The leaves, and whether a path past the path bound, a scalar past the count bound or a cut
 * string value left something out.
 */
function pathLeaves(system, keyPaths) {
   /** @type {Array<[string, string | number | boolean]>} The leaves found. */
   const leaves = [];
   /** @type {boolean} Whether a leaf was left out or cut. */
   let cut = false;
   for (const keyPath of keyPaths) {
      if (typeof keyPath !== 'string') {
         continue;
      }
      if (`system.${keyPath}`.length > LEAF_PATH_MAX_CHARS) {
         cut = true;
         continue;
      }
      /** @type {string[]} The path's segments. */
      const names = keyPath.split('.');
      if (names.some((name) => name === '' || name === 'prototype' || name in Object.prototype)) {
         continue;
      }
      /** @type {unknown} The node reached so far. */
      let node = system;
      for (const name of names) {
         node = isRecord(node) ? own(node, name) : undefined;
      }
      /** @type {boolean} Whether the node is a scalar a leaf can show. */
      const scalar =
         typeof node === 'string' || typeof node === 'boolean' || (typeof node === 'number' && Number.isFinite(node));
      if (!scalar) {
         continue;
      }
      if (leaves.length >= COMPACT_LEAVES_MAX) {
         cut = true;
         break;
      }
      /** @type {ReturnType<typeof leafValue>} The bounded value. */
      const bounded = leafValue(node);
      cut ||= bounded.cut;
      leaves.push([
         `system.${keyPath}`,
         bounded.value,
      ]);
   }
   return {
      leaves,
      cut,
   };
}

/**
 * Pick the embedded collections to list: the named ones, else every top-level array whose first element is an object
 * with a string `_id`.
 * @param {Record<string, unknown>} doc - The document export.
 * @param {string[] | undefined} named - The caller's collection names.
 * @returns {string[]} The collection names in property order.
 */
function embeddedNames(doc, named) {
   if (Array.isArray(named)) {
      return named.filter((name) => typeof name === 'string' && Array.isArray(own(doc, name)));
   }
   return Object.keys(doc).filter((key) => {
      const value = doc[key];
      return Array.isArray(value) && isRecord(value[0]) && typeof own(value[0], '_id') === 'string';
   });
}

/**
 * Build the compact tuple of one embedded document. A shortened name or type keeps only its "…" marker; a cut id
 * cannot be used, so it marks the view cut.
 * @param {unknown} element - The embedded document.
 * @param {{ cut: boolean }} trimmed - Set to cut when the id is cut to its bound.
 * @returns {[string, string, string]} Its id, name and type, each bounded.
 */
function tupleOf(element, trimmed) {
   /** @type {Record<string, unknown>} The document, or an empty object for a non-object element. */
   const doc = isRecord(element) ? element : {};
   /**
    * Read one string field, bounded.
    * @param {string} key - The field name.
    * @param {number} max - The byte bound.
    * @returns {{ value: string, cut: boolean }} The bounded text, or an empty string when the field is not a string,
    * and whether it was cut.
    */
   const text = (key, max) => {
      const value = own(doc, key);
      if (typeof value !== 'string') {
         return {
            value: '',
            cut: false,
         };
      }
      /** @type {string} The bounded text. */
      const bounded = truncateUtf8(value, max);
      return {
         value: bounded,
         cut: bounded !== value,
      };
   };
   /** @type {{ value: string, cut: boolean }} The bounded id. */
   const id = text('_id', TUPLE_ID_MAX_BYTES);
   trimmed.cut ||= id.cut;
   return [
      id.value,
      text('name', TUPLE_NAME_MAX_BYTES).value,
      text('type', TUPLE_TYPE_MAX_BYTES).value,
   ];
}

/**
 * Build the compact view of a document export: `uuid`, `name`, `type`, the `version` option when it is a non-empty
 * string, the `system` leaves named by `keyPaths` or whose key matches a pattern (`fields`, at most 24),
 * and the embedded documents as `[id, name, type]` tuples (`embedded`: at most 8 collections, their names shortened to
 * 32 bytes, at most 40 tuples in all, with the true `total` of each collection). Every string is bounded. `cut: true`
 * says the view loses data, so the agent can ask with `fields`, `paths` or `mode: 'full'`: a `uuid`, `version`,
 * tuple id or leaf value cut to its compact length (a cut identifier cannot be used), a matching leaf past the leaf
 * count or path bound, a non-empty object the leaf walk did not enter at its depth or object bound, a collection left
 * out, or an entry dropped to fit. A name, a type or a collection name shortened to its compact length keeps only its
 * "…" marker and does not set `cut`.
 * While the serialized view exceeds `COMPACT_VIEW_MAX_BYTES` it loses entries: the larger of the leaves and the tuples
 * loses its last entry, then any remaining leaf, then a collection with no tuples left, then the header fields, so the
 * size bound holds for any data. `partial: true` is copied from the option. Reads own properties only and never
 * throws.
 * @param {unknown} doc - The canonical document export (plain data).
 * @param {CompactOptions} [options] - The leaf key paths or key pattern, the embedded collection names, the version
 * and the partial mark.
 * @returns {Record<string, unknown>} The compact view; `{}` when the input is not an object.
 */
function compact(doc, options = {}) {
   if (!isRecord(doc)) {
      return {};
   }
   try {
      /** @type {number} The view budget. */
      const budget = getBudget('COMPACT_VIEW_MAX_BYTES').value;
      /** @type {number} The tuple cap. */
      const tuplesMax = getBudget('COMPACT_EMBEDDED_TUPLES_MAX').value;
      /** @type {RegExp} The caller's key pattern, or the default. */
      const requested = options.keyPattern ?? DEFAULT_KEY_PATTERN;
      /** @type {RegExp} The key pattern without stateful flags, so repeated tests do not depend on `lastIndex`. */
      const pattern = new RegExp(requested.source, requested.flags.replace(/[gy]/g, ''));
      /** @type {{ cut: boolean }} Set when the uuid, the version or a tuple id is cut to its compact length. */
      const trimmed = { cut: false };
      /** @type {Record<string, unknown>} The view header. */
      const header = {};
      for (const [key, max] of [
         ['uuid', UUID_MAX_BYTES],
         ['name', VALUE_MAX_BYTES],
         ['type', TYPE_MAX_BYTES],
      ]) {
         const value = own(doc, key);
         if (typeof value === 'string') {
            header[key] = truncateUtf8(value, max);
            if (key === 'uuid') {
               trimmed.cut ||= header[key] !== value;
            }
         }
      }
      if (typeof options.version === 'string' && options.version !== '') {
         header.version = truncateUtf8(options.version, VERSION_MAX_BYTES);
         trimmed.cut ||= header.version !== options.version;
      }
      /** @type {LeafOutcome} The leaves and whether any was left out or cut. */
      const leafOutcome = Array.isArray(options.keyPaths)
         ? pathLeaves(own(doc, 'system'), options.keyPaths)
         : collectLeaves(own(doc, 'system'), pattern);
      /** @type {Array<[string, string | number | boolean]>} The leaves, trimmed to fit. */
      const leaves = leafOutcome.leaves;
      /**
       * The embedded collections and their tuples.
       * @type {Array<{ name: string, total: number, rows: Array<[string, string, string]> }>}
       */
      const collections = [];
      /** @type {number} Embedded tuples the view may still list. */
      let remaining = tuplesMax;
      /** @type {boolean} Whether a collection was left out of the view. */
      let skipped = false;
      /** @type {Set<string>} The collection names already listed, as shortened. */
      const listedNames = new Set();
      for (const full of embeddedNames(doc, options.embedded)) {
         /** @type {string} The collection name as shown. */
         const name = truncateUtf8(full, COLLECTION_NAME_MAX_BYTES);
         if (collections.length >= COLLECTIONS_MAX || listedNames.has(name)) {
            skipped = true;
            continue;
         }
         listedNames.add(name);
         /** @type {unknown[]} The collection's elements. */
         const elements = doc[full];
         /** @type {Array<[string, string, string]>} The tuples of this collection. */
         const rows = [];
         for (let index = 0; index < elements.length && remaining > 0; index += 1) {
            rows.push(tupleOf(elements[index], trimmed));
            remaining -= 1;
         }
         collections.push({
            name,
            total: elements.length,
            rows,
         });
      }

      /**
       * Assemble the view from the current leaves and tuples.
       * @param {boolean} cut - Whether to mark the view as cut.
       * @returns {Record<string, unknown>} The view.
       */
      const assemble = (cut) => {
         /** @type {Record<string, unknown>} The view under construction. */
         const view = { ...header };
         if (leaves.length > 0) {
            view.fields = Object.fromEntries(leaves);
         }
         if (collections.length > 0) {
            view.embedded = {};
            for (const collection of collections) {
               setOwn(view.embedded, collection.name, {
                  total: collection.total,
                  rows: collection.rows,
               });
            }
         }
         if (options.partial === true) {
            view.partial = true;
         }
         if (cut) {
            view.cut = true;
         }
         return view;
      };

      /**
       * Whether the view loses data: an entry dropped to fit the budget, a collection left out, a leaf the walk left
       * out or cut, or the uuid, the version or a tuple id cut to its compact length.
       * @type {boolean}
       */
      let cut = skipped || leafOutcome.cut || trimmed.cut;
      /** @type {string[]} The header fields in the order they are dropped when nothing else is left to drop. */
      const headerDrop = [
         'version',
         'type',
         'name',
         'uuid',
      ];
      while (jsonBytes(assemble(cut)) > budget) {
         cut = true;
         /** @type {number} The bytes the leaves take. */
         const leafBytes = jsonBytes(leaves);
         /** @type {number} The bytes the tuples take. */
         const tupleBytes = jsonBytes(collections.map((collection) => collection.rows));
         /** @type {typeof collections[number] | undefined} The last collection that still has a tuple. */
         const last = collections.findLast((collection) => collection.rows.length > 0);
         if (leaves.length > 0 && (leafBytes >= tupleBytes || last === undefined)) {
            leaves.pop();
         } else if (last !== undefined) {
            last.rows.pop();
         } else if (collections.length > 0) {
            collections.pop();
         } else {
            /** @type {string | undefined} The next header field to drop. */
            const field = headerDrop.shift();
            if (field === undefined) {
               break;
            }
            delete header[field];
         }
      }
      return assemble(cut);
   } catch {
      return {};
   }
}

/**
 * Turn a path-grammar refusal into a shape refusal: the error text `<code>: <message>` and, for `PATH_LIMIT`, the
 * limit the path passed. `shared/docPath.js` bounds its messages to `PATH_ERROR_MAX_BYTES` (256) and the code adds
 * under 30 bytes.
 * @param {import('$shared/docPath.js').PathError} error - The refusal from `shared/docPath.js`.
 * @returns {ShapeRefusal} The failed outcome `ctx.shape.project` and `ctx.shape.paths` return.
 */
function pathRefusal(error) {
   /** @type {ShapeRefusal} The refusal text, with the passed limit when there is one. */
   const refusal = {
      ok: false,
      error: `${error.code}: ${error.message}`,
   };
   if (error.limit !== undefined) {
      refusal.limit = error.limit;
   }
   return refusal;
}

/**
 * Whether one list of names starts with another.
 * @param {string[]} prefix - The candidate prefix.
 * @param {string[]} names - The names to test.
 * @returns {boolean} True when `names` begins with every name of `prefix` (equal lists count).
 */
function startsWith(prefix, names) {
   return prefix.length <= names.length && prefix.every((name, index) => name === names[index]);
}

/**
 * Project a document export onto one or more field paths: the result holds only those fields, nested as in the
 * export, so `system.attributes.hp.value` returns `{ system: { attributes: { hp: { value } } } }`. An embedded element
 * addressed by `_id` keeps that id as an object key. A field that resolves to nothing is listed in `missing`. A field
 * that lies inside an earlier one is skipped and a field that contains earlier ones replaces them. A wildcard is
 * refused (use `paths`), as is any path `shared/docPath.js` refuses.
 * @param {unknown} doc - The canonical document export (plain data).
 * @param {unknown} fields - The field paths.
 * @returns {ProjectOutcome} The projection and the missing fields, or the refusal.
 */
function project(doc, fields) {
   try {
      if (!Array.isArray(fields) || fields.length === 0) {
         return {
            ok: false,
            error: 'PATH_INVALID: fields must be a list of one or more paths.',
         };
      }
      /** @type {Array<{ field: string, names: string[], found: boolean, value: unknown }>} The resolved fields. */
      const resolved = [];
      for (const field of new Set(fields)) {
         /** @type {ReturnType<typeof parsePath>} The parse of the field. */
         const parsed = parsePath(field);
         if (!parsed.ok) {
            return pathRefusal(parsed.error);
         }
         if (parsed.segments.some((segment) => segment.type === 'wildcard')) {
            return {
               ok: false,
               error: 'PATH_INVALID: fields do not accept a wildcard; use paths.',
            };
         }
         /** @type {ReturnType<typeof resolvePath>} What the field resolves to. */
         const found = resolvePath(doc, parsed.segments);
         resolved.push({
            field,
            names: parsed.segments.map((segment) => segment.name),
            found: found.found,
            value: found.found ? found.value : undefined,
         });
      }
      /** @type {Record<string, unknown>} The projection. */
      const value = {};
      /** @type {string[]} The fields that resolved to nothing. */
      const missing = [];
      /** @type {string[][]} The name lists assigned so far. */
      const assigned = [];
      for (const entry of resolved) {
         if (!entry.found) {
            missing.push(entry.field);
            continue;
         }
         if (assigned.some((earlier) => startsWith(earlier, entry.names))) {
            continue;
         }
         assigned.push(entry.names);
         /** @type {Record<string, unknown>} The object being filled. */
         let target = value;
         for (const name of entry.names.slice(0, -1)) {
            // A parent is either built here or absent: a field inside an earlier whole field was skipped above, so no
            // object of the document is ever written to.
            /** @type {Record<string, unknown>} The parent for the next segment. */
            const next = isRecord(target[name]) ? target[name] : {};
            setOwn(target, name, next);
            target = next;
         }
         setOwn(target, entry.names.at(-1), entry.value);
      }
      return {
         ok: true,
         value,
         missing,
      };
   } catch {
      return {
         ok: false,
         error: 'PATH_INVALID: the document could not be read.',
      };
   }
}

/**
 * Read one or more paths from a document export with the shared path grammar, wildcards included: the result is
 * `{ values: { <path>: value }, missing: [<path>] }`.
 * @param {unknown} doc - The canonical document export (plain data).
 * @param {unknown} list - The path strings to read.
 * @returns {PathsOutcome} The values and missing paths, or the refusal.
 */
function paths(doc, list) {
   try {
      /** @type {ReturnType<typeof resolvePaths>} The shared resolver's verdict. */
      const result = resolvePaths(doc, list);
      if (!result.ok) {
         return pathRefusal(result.error);
      }
      return {
         ok: true,
         values: result.values,
         missing: result.missing,
      };
   } catch {
      return {
         ok: false,
         error: 'PATH_INVALID: the document could not be read.',
      };
   }
}

/**
 * Build an acknowledgement of a write that fits the 256-byte ack budget: the scalar fields of the input (strings,
 * finite numbers, booleans, null), at most 16, with string values shortened until the whole ack fits and then fields
 * dropped from the end if they still do not. Keys that are members of `Object.prototype` are left out.
 * @param {unknown} fields - The fields to acknowledge.
 * @returns {Record<string, string | number | boolean | null>} A fresh object within `ACK_MAX_BYTES`.
 */
function ack(fields) {
   if (!isRecord(fields)) {
      return {};
   }
   try {
      /** @type {number} The ack budget. */
      const budget = getBudget('ACK_MAX_BYTES').value;
      /** @type {Array<[string, string | number | boolean | null]>} The scalar entries. */
      const entries = [];
      for (const key of Object.keys(fields)) {
         if (entries.length >= ACK_KEYS_MAX) {
            break;
         }
         /** @type {unknown} The field value. */
         const value = fields[key];
         if (key in Object.prototype) {
            continue;
         }
         if (
            typeof value === 'string' ||
            typeof value === 'boolean' ||
            value === null ||
            (typeof value === 'number' && Number.isFinite(value))
         ) {
            entries.push([
               truncateUtf8(key, ACK_KEY_MAX_BYTES),
               value,
            ]);
         }
      }
      /**
       * Build the ack from the kept entries with strings cut to a byte bound.
       * @param {number} stringBytes - The bound of each string value.
       * @returns {Record<string, string | number | boolean | null>} The candidate ack.
       */
      const build = (stringBytes) => {
         /** @type {Record<string, string | number | boolean | null>} The candidate under construction. */
         const candidate = {};
         for (const [key, value] of entries) {
            setOwn(candidate, key, typeof value === 'string' ? truncateUtf8(value, stringBytes) : value);
         }
         return candidate;
      };
      /** @type {number} The current string bound. */
      let cap = ACK_VALUE_START_BYTES;
      /** @type {Record<string, string | number | boolean | null>} The candidate ack. */
      let candidate = build(cap);
      // Shorten the strings first; once they cannot shrink further, drop fields from the end. An empty ack always
      // fits.
      while (jsonBytes(candidate) > budget) {
         if (cap > 4) {
            cap = Math.floor(cap / 2);
         } else {
            entries.pop();
         }
         candidate = build(cap);
      }
      return candidate;
   } catch {
      return {};
   }
}

/**
 * Pair a result with images to send beside it. Nothing is checked here: `callTool` refuses an image that is not PNG
 * data in plain base64 or that makes the bridge message too large.
 * @param {unknown} result - The plain-data result.
 * @param {Array<{ data: string, mimeType: string }>} images - The images; each entry is copied.
 * @returns {ImageResult} The result with its images.
 */
function images(result, images) {
   return new ImageResult(result, images);
}

/**
 * The result shaping helpers a script receives as `ctx.shape`. All are pure functions of plain data.
 * @type {Readonly<{ compact: typeof compact, project: typeof project, paths: typeof paths, ack: typeof ack,
 * images: typeof images }>}
 */
export const shape = Object.freeze({
   compact,
   project,
   paths,
   ack,
   images,
});
