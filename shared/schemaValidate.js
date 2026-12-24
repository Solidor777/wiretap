/**
 * Dependency-free validation of tool arguments against the JSON Schema subset that the sidecar converts to zod
 * (`jsonSchemaToZodShape` in `server/toolRegistry.ts`). The Foundry client uses it to judge the arguments of a
 * `callTool` before a script handler runs, so a call that bypassed the sidecar's check still meets the script's own
 * declared schema. Plain JS because both sides can import it.
 *
 * Supported constructs (anything else refuses the schema for every source): a root `object` schema whose properties
 * are `string` (`enum`, `minLength`, `maxLength`), `number` and `integer` (`minimum`, `maximum`), `boolean`, `array`
 * (`items`, `minItems`, `maxItems`) or nested `object` (`properties`, `required`, `additionalProperties: false`), each
 * with an optional non-empty single-line `description`; bounds are non-negative integers, an enum is a non-empty list
 * of strings, and property names match `[A-Za-z_][A-Za-z0-9_]{0,63}` and are not `Object.prototype` members.
 *
 * Server protection, for every source: `schemaProcessProblem` walks the schema before anything else reads it, and
 * refuses a schema that expands past `SCHEMA_PROCESS_NODES_MAX` (1,000,000) nodes, each reused object counted every
 * time it appears, a schema that contains itself, and a schema that nests objects and arrays past
 * `SCHEMA_PROCESS_DEPTH_MAX` (256) values deep, too deep for the recursive steps that process it later. Each refusal
 * concerns that one schema only, so a hostile schema cannot stop either side. The name lookups use sets, so the
 * compile takes time linear in the schema.
 *
 * Every size and complexity rule warns and never refuses, whoever wrote the schema: the guidelines
 * (`SCHEMA_GUIDELINES`: nesting of 4 levels, the root being level 1; 64 schema nodes; 32 properties per object; 32
 * enum values of at most 64 characters; string and item-count bounds of at most 100,000; every array declaring a
 * `maxItems` of at most `SCHEMA_ARRAY_ITEMS_MAX`; node descriptions of at most `DESCRIPTION_MAX_CHARS`) add one
 * `guidelineWarning` line per guideline passed, carrying the largest measured value, in `SCHEMA_GUIDELINES` order;
 * then the two server guidelines add one line each: nesting past `SCHEMA_PLUGIN_DEPTH_MAX` (32) levels and more than
 * `SCHEMA_EXPANDED_NODES_MAX` (60,000) expanded nodes. An array without `maxItems` has no item cap. The item
 * guideline does not apply to the tools in `UNCAPPED_LIST_TOOLS`, whose arrays declare no `maxItems`. The sidecar
 * imports these limits and helpers from here.
 *
 * Semantics follow zod's object handling: an undeclared property is dropped from the validated copy when the object
 * does not declare `additionalProperties: false` (never an error), and is an error when it does (zod's `strict`). A
 * property absent or `undefined` is allowed unless listed in `required`, and `null` is a value of no type.
 * `tests/unit/schemaValidate.test.js` holds the fixtures that both implementations must judge alike; a drift fails it.
 *
 * Value bound: a validation visits at most `VALUE_NODES_MAX` values, so an enormous array costs bounded work.
 */

import { getBudget } from './budgets.js';
import { CONTROL_PATTERN } from './logText.js';
import { truncateUtf8 } from './utf8.js';

/**
 * @typedef {{ ok: false, error: string }} ValueFailure
 * A failed validation: the first problem, naming the argument path, at most 256 bytes and never caller text; a longer
 * text is cut and ends in the `…` marker.
 */

/**
 * @typedef {{ ok: true, value: Record<string, unknown> } | ValueFailure} ValidationOutcome
 * The result of validating arguments: a fresh copy that holds only the declared properties, or the first problem.
 */

/**
 * @typedef {(value: unknown) => ValidationOutcome} ArgumentValidator
 * Validates one arguments value; never throws.
 */

/**
 * @typedef {{ ok: true, validate: ArgumentValidator, listed: Record<string, unknown>, warnings: string[] }} Compiled
 * A compiled schema: its validator, listed form and guideline warnings.
 */

/**
 * @typedef {Compiled | { ok: false, reason: string }} CompileOutcome
 * The result of compiling a schema: the compiled schema, or the short reason the schema is refused.
 */

/**
 * The most values one validation visits (the root, every property and every array element each count one); a larger
 * tree is refused as too large.
 * @type {number}
 */
export const VALUE_NODES_MAX = 10_000;

/**
 * The longest error text, in UTF-8 bytes. A longer text is cut with `truncateUtf8`, so it ends in the `…` marker,
 * which counts toward the bound.
 * @type {number}
 */
export const VALIDATION_ERROR_MAX_BYTES = 256;

/**
 * Guideline for the deepest object and array nesting of a schema; the root object is level 1 and scalar leaves are not
 * counted. Deeper warns.
 * @type {number}
 */
export const SCHEMA_DEPTH_MAX = 4;

/**
 * Server guideline for the deepest object and array nesting of any schema; deeper warns. Each level costs a stack frame
 * of the compile and the conversion, and a schema too deep for the stack is refused by the processing checks.
 * @type {number}
 */
export const SCHEMA_PLUGIN_DEPTH_MAX = 32;

/**
 * Server guideline for the most schema nodes the compile expands; more warns. A schema built in code can reuse one
 * object at several levels, and the walk visits it each time it appears, so the count is of expanded nodes. No schema
 * of more nodes fits in one registry message: the client's registry push is bounded to 900,000 bytes of JSON and every
 * node serializes to at least 15 bytes (the shortest, `{"type":"string"}`, is 17), and 900,000 / 15 = 60,000.
 * @type {number}
 */
export const SCHEMA_EXPANDED_NODES_MAX = 60_000;

/**
 * Server protection: the most objects and arrays `schemaProcessProblem` expands in one schema, a reused one counted
 * every time it appears; the walk stops as soon as it passes this limit and the schema is refused, so a schema that
 * reuses one object at many levels (2^33 expanded nodes from 33 objects) cannot hold either process.
 * @type {number}
 */
export const SCHEMA_PROCESS_NODES_MAX = 1_000_000;

/**
 * Server protection: the deepest nesting of objects and arrays, the root being 1, that `schemaProcessProblem` accepts;
 * a deeper schema is refused before any recursive step reads it. Each object schema level costs two values (the schema
 * and its `properties` map), so this allows 127 object levels. Measured on Node 26 with zod 4: the SDK's listing of
 * the converted schema (`toJsonSchemaCompat`) exhausts the call stack from about 800 object levels in a fresh process,
 * and the depth at which it does so falls as the caller's stack grows, so the ceiling sits well below it.
 * @type {number}
 */
export const SCHEMA_PROCESS_DEPTH_MAX = 256;

/**
 * The refusal of a schema nested past `SCHEMA_PROCESS_DEPTH_MAX`, or whose walk exhausts the call stack.
 * @type {string}
 */
export const SCHEMA_TOO_DEEP_REASON = 'the schema could not be processed: it nests deeper than this process can walk';

/**
 * The refusal of a schema that expands past `SCHEMA_PROCESS_NODES_MAX` nodes.
 * @type {string}
 */
export const SCHEMA_TOO_LARGE_REASON = 'the schema could not be processed: it expands to more than '
   + `${SCHEMA_PROCESS_NODES_MAX} nodes, more than this process can walk`;

/**
 * The refusal of a schema that contains itself, which no JSON text can hold.
 * @type {string}
 */
export const SCHEMA_CYCLE_REASON = 'inputSchema cannot be serialized: it contains itself';

/**
 * Guideline for the most schema nodes in one schema; more warns.
 * @type {number}
 */
export const SCHEMA_NODES_MAX = 64;

/**
 * Guideline for the most properties of one object schema; more warns.
 * @type {number}
 */
export const SCHEMA_PROPERTIES_MAX = 32;

/**
 * Guideline for the most values of one string enum; more warns.
 * @type {number}
 */
export const SCHEMA_ENUM_MAX = 32;

/**
 * Guideline for the longest value of a string enum, in characters; longer warns.
 * @type {number}
 */
export const SCHEMA_ENUM_VALUE_MAX_CHARS = 64;

/**
 * Guideline for the largest `minLength`, `maxLength`, `minItems` or `maxItems` a schema declares; larger warns.
 * @type {number}
 */
export const SCHEMA_BOUND_MAX = 100_000;

/**
 * Longest keyword echoed in a refusal reason; the reason is logged for the script author.
 * @type {number}
 */
export const KEYWORD_LABEL_MAX_CHARS = 48;

/**
 * A schema property name.
 * @type {RegExp}
 */
export const PROPERTY_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

/**
 * The keywords allowed on every node.
 * @type {readonly string[]}
 */
export const COMMON_KEYWORDS = Object.freeze([
   'type',
   'description',
]);

/**
 * The extra keywords allowed per `type`; a keyword outside the union with the common ones refuses the schema.
 * @type {Readonly<Record<string, readonly string[]>>}
 */
export const TYPE_KEYWORDS = Object.freeze({
   string: [
      'enum',
      'minLength',
      'maxLength',
   ],
   number: [
      'minimum',
      'maximum',
   ],
   integer: [
      'minimum',
      'maximum',
   ],
   boolean: [],
   array: [
      'items',
      'minItems',
      'maxItems',
   ],
   object: [
      'properties',
      'required',
      'additionalProperties',
   ],
});

/**
 * The shipped tools whose list arguments have no item cap: a call carries as many documents, update entries, uuids,
 * paths, fields, filters, token and tile groups, placements, actors and conditions as the GM sends, so the item
 * guideline (`maxItemsMissing`, `maxItems`) does not apply to their arrays. A call stays bounded by `VALUE_NODES_MAX`,
 * the MCP request body bound (inline arguments) and the sidecar's 64 MB handle-input total (handle arguments); the
 * scripts log one warning line past each best-practice size (`src/bridge/scripts/sizeNotes.js`). Implicit coupling:
 * `server/toolRegistry.ts` judges the same names.
 * @type {readonly string[]}
 */
export const UNCAPPED_LIST_TOOLS = Object.freeze([
   'create_documents',
   'update_documents',
   'delete_documents',
   'replace_document',
   'batch',
   'get_document',
   'search_documents',
   'place_tokens',
   'edit_tokens',
   'edit_conditions',
   'place_tiles',
   'update_matching',
]);

/**
 * The complexity guidelines, in the order their warnings are emitted.
 * @type {readonly string[]}
 */
export const SCHEMA_GUIDELINES = Object.freeze([
   'depth',
   'nodes',
   'properties',
   'enumValues',
   'enumValueChars',
   'bound',
   'maxItemsMissing',
   'maxItems',
   'descriptionChars',
]);

/**
 * The warning text of each guideline, built from the measured value and the guideline's own constant.
 * @type {Readonly<Record<string, (measured: number) => string>>}
 */
const GUIDELINE_TEXTS = Object.freeze({
   depth: (measured) => {
      return `schema nests objects and arrays ${measured} levels deep, over the ${SCHEMA_DEPTH_MAX}-level guideline`;
   },
   nodes: (measured) => {
      return `schema has ${measured} nodes, over the ${SCHEMA_NODES_MAX}-node guideline`;
   },
   properties: (measured) => {
      return `an object schema has ${measured} properties, over the ${SCHEMA_PROPERTIES_MAX}-property guideline`;
   },
   enumValues: (measured) => {
      return `an enum has ${measured} values, over the ${SCHEMA_ENUM_MAX}-value guideline`;
   },
   enumValueChars: (measured) => {
      return `an enum value is ${measured} characters, over the ${SCHEMA_ENUM_VALUE_MAX_CHARS}-character guideline`;
   },
   bound: (measured) => {
      return `a length or item bound is ${measured}, over the ${SCHEMA_BOUND_MAX} guideline`;
   },
   maxItemsMissing: () => {
      return 'an array schema declares no maxItems; the guideline is a maxItems of at most ' +
         `${getBudget('SCHEMA_ARRAY_ITEMS_MAX').value}`;
   },
   maxItems: (measured) => {
      return `an array schema allows ${measured} items, over the ` +
         `${getBudget('SCHEMA_ARRAY_ITEMS_MAX').value}-item guideline`;
   },
   descriptionChars: (measured) => {
      return `a schema description is ${measured} characters, over the ` +
         `${getBudget('DESCRIPTION_MAX_CHARS').value}-character guideline`;
   },
});

/**
 * Build the warning line of one guideline a schema passed.
 * @param {string} guideline - A name from `SCHEMA_GUIDELINES`.
 * @param {number} measured - The largest value measured for it (ignored by `maxItemsMissing`).
 * @returns {string} The warning text.
 */
export function guidelineWarning(guideline, measured) {
   return GUIDELINE_TEXTS[guideline](measured);
}

/**
 * @typedef {object} CompileState
 * @property {number} nodes - Schema nodes compiled so far, the root included.
 * @property {number} deepest - The deepest object or array level compiled so far.
 * @property {boolean} strictNested - Whether every object below the root refuses an undeclared key.
 * @property {boolean} uncappedLists - Whether the schema's tool is in `UNCAPPED_LIST_TOOLS`, so the item guideline does
 * not apply to its arrays.
 * @property {Map<string, number>} measured - The largest measured value of each guideline the schema passed.
 */

/**
 * @typedef {object} CheckState
 * @property {number} nodes - Values visited so far in this validation.
 */

/**
 * @typedef {(value: unknown, path: string, state: CheckState) => { error: string } | { value: unknown }} CompiledNode
 * A compiled schema node: returns the first problem, or the cleaned copy of the value.
 */

/** Thrown while compiling for a construct outside the subset; carries the short reason. */
class SchemaRefusal extends Error {}

/**
 * Read an own property only, so an inherited or polluted field is never taken for data.
 * @param {object} source - The object to read.
 * @param {string} key - The property name.
 * @returns {unknown} The own value, or undefined when the property is absent or inherited.
 */
function ownValue(source, key) {
   return Object.hasOwn(source, key) ? source[key] : undefined;
}

/**
 * Check that a value is a plain object: not null, not an array.
 * @param {unknown} value - The candidate to check.
 * @returns {boolean} Whether it is.
 */
function isRecord(value) {
   return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Check a description's form: a non-empty string without control characters. Its length is a guideline, judged apart.
 * @param {unknown} value - The candidate.
 * @returns {value is string} Whether it is well formed.
 */
export function isWellFormedDescription(value) {
   return typeof value === 'string' && value.length > 0 && !CONTROL_PATTERN.test(value);
}

/**
 * Hold a schema to one complexity guideline: a schema over it records the measured value, keeping the largest, for one
 * warning after the walk.
 * @param {CompileState} state - The compile state.
 * @param {string} guideline - A name from `SCHEMA_GUIDELINES`.
 * @param {number} measured - The measured value.
 * @param {number} limit - The guideline's largest allowed value.
 * @returns {void}
 */
function holdGuideline(state, guideline, measured, limit) {
   if (measured <= limit) {
      return;
   }
   state.measured.set(guideline, Math.max(measured, state.measured.get(guideline) ?? measured));
}

/**
 * Read a length or item bound: absent, or a non-negative integer held to the bound guideline.
 * @param {Record<string, unknown>} node - The schema node.
 * @param {string} keyword - `minLength`, `maxLength`, `minItems` or `maxItems`.
 * @param {CompileState} state - The compile state.
 * @returns {number | undefined} The bound, or undefined when the node does not declare it.
 * @throws {SchemaRefusal} When the bound is not a non-negative integer.
 */
function readBound(node, keyword, state) {
   /** @type {unknown} The declared bound. */
   const value = ownValue(node, keyword);
   if (value === undefined) {
      return undefined;
   }
   if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new SchemaRefusal(`${keyword} must be a non-negative integer`);
   }
   holdGuideline(state, 'bound', value, SCHEMA_BOUND_MAX);
   return value;
}

/**
 * Build a failure for a path.
 * @param {string} path - The argument path, `arguments` for the root.
 * @param {string} reason - The fixed phrase.
 * @returns {{ error: string }} The failure.
 */
function problem(path, reason) {
   return { error: `${path}: ${reason}` };
}

/**
 * Join a path and a child segment.
 * @param {string} path - The parent path; empty for the root.
 * @param {string | number} segment - A property name or an array index.
 * @returns {string} The child path.
 */
function child(path, segment) {
   return path === '' ? String(segment) : `${path}.${segment}`;
}

/**
 * Count one visited value against the value bound.
 * @param {CheckState} state - The counter of this validation.
 * @param {string} path - The path of the value.
 * @returns {{ error: string } | null} The failure when the bound is passed, else null.
 */
function visit(state, path) {
   state.nodes += 1;
   return state.nodes > VALUE_NODES_MAX ? problem(path || 'arguments', 'the arguments are too large') : null;
}

/**
 * Count the characters of a string as Unicode code points, as JSON Schema defines `minLength` and `maxLength` and as
 * the sidecar's zod counts them; an emoji outside the basic plane is one character, not two. The two sides must count
 * alike, or the client refuses an argument the sidecar let through.
 * @param {string} text - The string.
 * @returns {number} The number of code points.
 */
export function codePointLength(text) {
   /** @type {number} The code points counted so far. */
   let count = 0;
   for (const _ of text) {
      count++;
   }
   return count;
}

/**
 * Compile a string node.
 * @param {Record<string, unknown>} node - The JSON Schema node to compile.
 * @param {CompileState} state - The node count and guideline measurements of this compile.
 * @returns {CompiledNode} The compiled node.
 * @throws {SchemaRefusal} When the node uses a construct outside the supported subset.
 */
function compileString(node, state) {
   /** @type {number | undefined} The declared minimum length. */
   const minLength = readBound(node, 'minLength', state);
   /** @type {number | undefined} The declared maximum length. */
   const maxLength = readBound(node, 'maxLength', state);
   /** @type {unknown} The declared enum. */
   const values = ownValue(node, 'enum');
   if (values !== undefined) {
      if (!Array.isArray(values) || values.length === 0 || !values.every((value) => typeof value === 'string')) {
         throw new SchemaRefusal('enum must be a non-empty list of strings');
      }
      holdGuideline(state, 'enumValues', values.length, SCHEMA_ENUM_MAX);
      holdGuideline(
         state,
         'enumValueChars',
         values.reduce((longest, value) => Math.max(longest, value.length), 0),
         SCHEMA_ENUM_VALUE_MAX_CHARS,
      );
      // The length bounds do not apply to an enum: the sidecar's zod enum ignores them, and so does this validator.
      /** @type {Set<string>} The allowed values. */
      const allowed = new Set(values);
      return (value, path) => {
         if (typeof value !== 'string') {
            return problem(path, 'expected a string');
         }
         return allowed.has(value) ? { value } : problem(path, 'is not an allowed value');
      };
   }
   return (value, path) => {
      if (typeof value !== 'string') {
         return problem(path, 'expected a string');
      }
      if (minLength !== undefined && codePointLength(value) < minLength) {
         return problem(path, `needs at least ${minLength} characters`);
      }
      if (maxLength !== undefined && codePointLength(value) > maxLength) {
         return problem(path, `allows at most ${maxLength} characters`);
      }
      return { value };
   };
}

/**
 * Compile a number or integer node.
 * @param {Record<string, unknown>} node - The JSON Schema node to compile.
 * @param {boolean} integer - Whether the node is an integer.
 * @returns {CompiledNode} The compiled node.
 * @throws {SchemaRefusal} When the node uses a construct outside the supported subset.
 */
function compileNumber(node, integer) {
   /** @type {unknown} The declared minimum. */
   const minimum = ownValue(node, 'minimum');
   /** @type {unknown} The declared maximum. */
   const maximum = ownValue(node, 'maximum');
   if (minimum !== undefined && (typeof minimum !== 'number' || !Number.isFinite(minimum))) {
      throw new SchemaRefusal('minimum must be a finite number');
   }
   if (maximum !== undefined && (typeof maximum !== 'number' || !Number.isFinite(maximum))) {
      throw new SchemaRefusal('maximum must be a finite number');
   }
   return (value, path) => {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
         return problem(path, integer ? 'expected an integer' : 'expected a number');
      }
      if (integer && !Number.isSafeInteger(value)) {
         return problem(path, 'expected an integer');
      }
      if (minimum !== undefined && value < minimum) {
         return problem(path, `must be at least ${minimum}`);
      }
      if (maximum !== undefined && value > maximum) {
         return problem(path, `must be at most ${maximum}`);
      }
      return { value };
   };
}

/**
 * Compile an array node.
 * @param {Record<string, unknown>} node - The JSON Schema node to compile.
 * @param {number} depth - The nesting level of this node.
 * @param {CompileState} counter - The compile state.
 * @returns {CompiledNode} The compiled node.
 * @throws {SchemaRefusal} When the node uses a construct outside the supported subset.
 */
function compileArray(node, depth, counter) {
   if (!Object.hasOwn(node, 'items')) {
      throw new SchemaRefusal('an array schema needs items');
   }
   /** @type {CompiledNode} The compiled element schema. */
   const element = compileNode(ownValue(node, 'items'), depth + 1, counter);
   /** @type {number | undefined} The declared minimum item count. */
   const minItems = readBound(node, 'minItems', counter);
   /** @type {number | undefined} The declared maximum item count; an array may leave it out and has no cap then. */
   const maxItems = readBound(node, 'maxItems', counter);
   // The arrays of a tool in `UNCAPPED_LIST_TOOLS` have no item cap, so they are not held to the item guideline.
   if (!counter.uncappedLists) {
      if (maxItems === undefined) {
         // A missing cap counts as one array over the guideline; its warning carries no measured value.
         holdGuideline(counter, 'maxItemsMissing', 1, 0);
      } else {
         holdGuideline(counter, 'maxItems', maxItems, getBudget('SCHEMA_ARRAY_ITEMS_MAX').value);
      }
   }
   return (value, path, state) => {
      if (!Array.isArray(value)) {
         return problem(path, 'expected a list');
      }
      /** @type {number} The element count, read once. */
      const length = value.length;
      if (minItems !== undefined && length < minItems) {
         return problem(path, `needs at least ${minItems} items`);
      }
      if (maxItems !== undefined && length > maxItems) {
         return problem(path, `allows at most ${maxItems} items`);
      }
      /** @type {unknown[]} The cleaned elements. */
      const cleaned = [];
      for (let index = 0; index < length; index += 1) {
         /** @type {string} The dotted path used in error texts. */
         const elementPath = child(path, index);
         const counted = visit(state, elementPath);
         if (counted !== null) {
            return counted;
         }
         /** @type {ReturnType<CompiledNode>} The element's verdict. */
         const verdict = element(value[index], elementPath, state);
         if ('error' in verdict) {
            return verdict;
         }
         cleaned.push(verdict.value);
      }
      return { value: cleaned };
   };
}

/**
 * Compile an object node.
 * @param {Record<string, unknown>} node - The JSON Schema node to compile.
 * @param {number} depth - The nesting level of this node.
 * @param {CompileState} counter - The compile state.
 * @returns {CompiledNode} The compiled node.
 * @throws {SchemaRefusal} When the node uses a construct outside the supported subset.
 */
function compileObject(node, depth, counter) {
   /** @type {unknown} The declared additionalProperties. */
   const additional = ownValue(node, 'additionalProperties');
   if (additional !== undefined && additional !== false) {
      throw new SchemaRefusal('additionalProperties may only be false');
   }
   /** @type {boolean} Whether an undeclared key is refused: declared, or any nested object when requested. */
   const strict = additional === false || (counter.strictNested === true && depth > 1);
   /** @type {unknown} The declared properties; none when the schema declares no `properties`. */
   const properties = ownValue(node, 'properties') ?? {};
   if (!isRecord(properties)) {
      throw new SchemaRefusal('properties must be an object');
   }
   /** @type {string[]} The property names, own and enumerable. */
   const names = Object.keys(properties);
   /** @type {Set<string>} The property names, for constant-time lookups that keep the work linear in the schema. */
   const declared = new Set(names);
   holdGuideline(counter, 'properties', names.length, SCHEMA_PROPERTIES_MAX);
   /** @type {unknown} The declared required list. */
   const requiredList = ownValue(node, 'required') ?? [];
   if (!Array.isArray(requiredList) || !requiredList.every((name) => typeof name === 'string')) {
      throw new SchemaRefusal('required must be an array of property names');
   }
   /** @type {Set<string>} The names a value must set, for constant-time lookups. */
   const requiredNames = new Set(requiredList);
   for (const name of requiredNames) {
      if (!declared.has(name)) {
         throw new SchemaRefusal('required names a property that is not declared');
      }
   }
   /** @type {Array<{ name: string, required: boolean, check: CompiledNode }>} The compiled properties. */
   const fields = [];
   for (const name of names) {
      if (!PROPERTY_NAME_PATTERN.test(name) || name in Object.prototype) {
         throw new SchemaRefusal('a property name is not allowed');
      }
      fields.push({
         name,
         required: requiredNames.has(name),
         check: compileNode(properties[name], depth + 1, counter),
      });
   }
   return (value, path, state) => {
      if (!isRecord(value)) {
         return problem(path || 'arguments', 'expected an object');
      }
      if (strict && Object.keys(value).some((key) => !declared.has(key))) {
         return problem(path || 'arguments', 'has a property that is not an argument');
      }
      /** @type {Record<string, unknown>} The cleaned copy: declared properties only. */
      const cleaned = {};
      for (const field of fields) {
         /** @type {unknown} The property value; an inherited one is not an argument. */
         const present = Object.hasOwn(value, field.name) ? value[field.name] : undefined;
         /** @type {string} The property's path. */
         const fieldPath = child(path, field.name);
         if (present === undefined) {
            if (field.required) {
               return problem(fieldPath, 'is required');
            }
            continue;
         }
         const counted = visit(state, fieldPath);
         if (counted !== null) {
            return counted;
         }
         /** @type {ReturnType<CompiledNode>} The property's verdict. */
         const verdict = field.check(present, fieldPath, state);
         if ('error' in verdict) {
            return verdict;
         }
         cleaned[field.name] = verdict.value;
      }
      return { value: cleaned };
   };
}

/**
 * Compile one schema node; throws a SchemaRefusal for anything outside the supported subset.
 * @param {unknown} node - The JSON Schema node.
 * @param {number} depth - The nesting level of this node (the root object is 1).
 * @param {CompileState} counter - The compile state.
 * @returns {CompiledNode} The compiled node.
 * @throws {SchemaRefusal} When the node uses a construct outside the supported subset.
 */
function compileNode(node, depth, counter) {
   counter.nodes += 1;
   holdGuideline(counter, 'nodes', counter.nodes, SCHEMA_NODES_MAX);
   if (!isRecord(node)) {
      throw new SchemaRefusal('a schema node is not an object');
   }
   /** @type {unknown} The node's declared type. */
   const type = ownValue(node, 'type');
   if (typeof type !== 'string' || !Object.hasOwn(TYPE_KEYWORDS, type)) {
      throw new SchemaRefusal('type must be one of string, number, integer, boolean, array or object');
   }
   if (type === 'object' || type === 'array') {
      counter.deepest = Math.max(counter.deepest, depth);
      holdGuideline(counter, 'depth', depth, SCHEMA_DEPTH_MAX);
   }
   /** @type {string[]} The keywords this type allows. */
   const allowed = [
      ...COMMON_KEYWORDS,
      ...TYPE_KEYWORDS[type],
   ];
   for (const keyword of Object.keys(node)) {
      if (!allowed.includes(keyword)) {
         throw new SchemaRefusal(`unsupported schema keyword "${keyword.slice(0, KEYWORD_LABEL_MAX_CHARS)}"`);
      }
   }
   /** @type {CompiledNode} The compiled node under construction. */
   let compiled;
   switch (type) {
      case 'string':
         compiled = compileString(node, counter);
         break;
      case 'number':
      case 'integer':
         compiled = compileNumber(node, type === 'integer');
         break;
      case 'boolean':
         compiled = (value, path) => {
            return typeof value === 'boolean' ? { value } : problem(path, 'expected true or false');
         };
         break;
      case 'array':
         compiled = compileArray(node, depth, counter);
         break;
      default:
         compiled = compileObject(node, depth, counter);
         break;
   }
   /** @type {unknown} The node's description, validated on every node. */
   const description = ownValue(node, 'description');
   if (description !== undefined) {
      if (!isWellFormedDescription(description)) {
         throw new SchemaRefusal('description must be a non-empty single-line string');
      }
      holdGuideline(counter, 'descriptionChars', description.length, getBudget('DESCRIPTION_MAX_CHARS').value);
   }
   return compiled;
}

/**
 * The largest and smallest safe integers, which the sidecar's zod conversion lists as the default bounds of an integer.
 * @type {number}
 */
const SAFE_INTEGER_MAX = Number.MAX_SAFE_INTEGER;

/**
 * Build the listed form of one schema node: the JSON Schema the sidecar's tool listing shows for it (zod's JSON Schema
 * output), without the `description` of a non-property node, which that output drops. The node must have compiled.
 * @param {Record<string, unknown>} node - A compiled schema node.
 * @returns {Record<string, unknown>} The listed form.
 */
function listedNode(node) {
   /** @type {unknown} The node's type. */
   const type = ownValue(node, 'type');
   /** @type {Record<string, unknown>} The listed form under construction. */
   const listed = { type };
   /**
    * Copy a keyword the node declares.
    * @param {string} keyword - The schema keyword whose value is copied when the node has it.
    * @returns {void}
    */
   const copy = (keyword) => {
      if (ownValue(node, keyword) !== undefined) {
         listed[keyword] = ownValue(node, keyword);
      }
   };
   switch (type) {
      case 'string':
         if (ownValue(node, 'enum') !== undefined) {
            copy('enum');
         } else {
            copy('minLength');
            copy('maxLength');
         }
         break;
      case 'number':
         copy('minimum');
         copy('maximum');
         break;
      case 'integer':
         listed.minimum = ownValue(node, 'minimum') ?? -SAFE_INTEGER_MAX;
         listed.maximum = ownValue(node, 'maximum') ?? SAFE_INTEGER_MAX;
         break;
      case 'array':
         listed.items = listedNode(ownValue(node, 'items'));
         copy('minItems');
         copy('maxItems');
         break;
      case 'object': {
         /** @type {Record<string, Record<string, unknown>>} The listed properties. */
         const properties = {};
         /** @type {Record<string, unknown>} The declared properties. */
         const declared = ownValue(node, 'properties') ?? {};
         for (const name of Object.keys(declared)) {
            properties[name] = listedNode(declared[name]);
            if (ownValue(declared[name], 'description') !== undefined) {
               properties[name].description = ownValue(declared[name], 'description');
            }
         }
         listed.properties = properties;
         /** @type {string[]} The required names. */
         const required = ownValue(node, 'required') ?? [];
         if (required.length > 0) {
            listed.required = required;
         }
         if (ownValue(node, 'additionalProperties') === false) {
            listed.additionalProperties = false;
         }
         break;
      }
      default:
         break;
   }
   return listed;
}

/**
 * Find what stops a schema from being processed, before anything else reads it: a walk of every object and array value
 * it holds, a reused one counted every time it appears. Nothing serializes or compiles the schema first, so a schema
 * that expands to billions of nodes from a few shared objects costs at most `SCHEMA_PROCESS_NODES_MAX` visits, and a
 * schema nested past `SCHEMA_PROCESS_DEPTH_MAX` stops the walk at that depth.
 * @param {unknown} schema - The untrusted schema.
 * @returns {string | null} `SCHEMA_TOO_LARGE_REASON`, `SCHEMA_CYCLE_REASON` or `SCHEMA_TOO_DEEP_REASON` (nested past
 * the depth ceiling, or the walk exhausted the call stack), or null when the schema can be processed.
 * @throws {Error} When reading the schema throws anything other than the stack's `RangeError` (a throwing getter).
 */
export function schemaProcessProblem(schema) {
   /** @type {{ count: number }} The objects and arrays visited so far. */
   const visited = { count: 0 };
   try {
      return processProblem(schema, visited, new Set());
   } catch (cause) {
      if (cause instanceof RangeError) {
         return SCHEMA_TOO_DEEP_REASON;
      }
      throw cause;
   }
}

/**
 * Walk one value of a schema for `schemaProcessProblem`; recursive, at most `SCHEMA_PROCESS_DEPTH_MAX` calls deep.
 * @param {unknown} value - The value to walk.
 * @param {{ count: number }} visited - The objects and arrays visited so far.
 * @param {Set<object>} ancestors - The objects and arrays on the path from the root to this value.
 * @returns {string | null} The reason the schema cannot be processed, or null.
 */
function processProblem(value, visited, ancestors) {
   if (typeof value !== 'object' || value === null) {
      return null;
   }
   if (ancestors.has(value)) {
      return SCHEMA_CYCLE_REASON;
   }
   // The ancestors are exactly the objects and arrays above this value, so this value sits one level below them.
   if (ancestors.size >= SCHEMA_PROCESS_DEPTH_MAX) {
      return SCHEMA_TOO_DEEP_REASON;
   }
   visited.count += 1;
   if (visited.count > SCHEMA_PROCESS_NODES_MAX) {
      return SCHEMA_TOO_LARGE_REASON;
   }
   ancestors.add(value);
   for (const member of Object.values(value)) {
      /** @type {string | null} The member's problem, if it has one. */
      const found = processProblem(member, visited, ancestors);
      if (found !== null) {
         return found;
      }
   }
   ancestors.delete(value);
   return null;
}

/**
 * Build the warnings of a compiled schema: one line per guideline passed, in `SCHEMA_GUIDELINES` order, then the depth
 * and expanded-node server guidelines. The sidecar's conversion builds its warnings here too, so both sides word them
 * alike.
 * @param {{ measured: Map<string, number>, nodes: number, deepest: number }} state - The largest measured value of each
 * guideline passed, the expanded node count and the deepest object or array level.
 * @returns {string[]} The warning lines.
 */
export function schemaWarnings(state) {
   /** @type {string[]} The guideline lines. */
   const warnings = SCHEMA_GUIDELINES.filter((guideline) => state.measured.has(guideline)).map((guideline) => {
      return guidelineWarning(guideline, state.measured.get(guideline));
   });
   if (state.deepest > SCHEMA_PLUGIN_DEPTH_MAX) {
      warnings.push(
         `schema nests ${state.deepest} levels deep, over the ${SCHEMA_PLUGIN_DEPTH_MAX}-level server guideline`,
      );
   }
   if (state.nodes > SCHEMA_EXPANDED_NODES_MAX) {
      warnings.push(
         `schema expands to ${state.nodes} nodes, over the ${SCHEMA_EXPANDED_NODES_MAX}-node server guideline`,
      );
   }
   return warnings;
}

/**
 * Compile a tool argument schema to a validator. The schema is judged by the same rules as the sidecar's conversion, so
 * a schema that compiles here converts there. `listed` is the schema as the sidecar lists it (what the agent's context
 * pays for): the client measures the size of that form, not of the raw schema, so it warns as the sidecar warns.
 * `tests/unit/schemaValidate.test.js` asserts `listed` equals the sidecar's listing for the parity fixtures.
 * @param {unknown} schema - The JSON Schema of the arguments.
 * @param {{ strictNested?: boolean, tool?: string }} [options] - `strictNested`: every object
 * below the root refuses an undeclared key, though the listed form does not say so (it would take definition budget).
 * `tool`: the name of the tool the schema belongs to; a name in `UNCAPPED_LIST_TOOLS` lifts the item guideline.
 * @returns {CompileOutcome} The validator, listed form and warnings, or the short reason the schema is refused. Never
 * throws.
 */
export function compileSchema(schema, options = {}) {
   try {
      if (!isRecord(schema) || ownValue(schema, 'type') !== 'object') {
         throw new SchemaRefusal('the schema root must be an object schema');
      }
      /** @type {string | null} Why the schema cannot be processed, checked before the compile reads it. */
      const unprocessable = schemaProcessProblem(schema);
      if (unprocessable !== null) {
         throw new SchemaRefusal(unprocessable);
      }
      /** @type {CompileState} The state of this compile. */
      const state = {
         nodes: 0,
         deepest: 0,
         strictNested: options.strictNested === true,
         uncappedLists: typeof options.tool === 'string' && UNCAPPED_LIST_TOOLS.includes(options.tool),
         measured: new Map(),
      };
      /** @type {CompiledNode} The compiled root. */
      const root = compileNode(schema, 1, state);
      return {
         ok: true,
         warnings: schemaWarnings(state),
         listed: {
            $schema: 'http://json-schema.org/draft-07/schema#',
            ...listedNode(schema),
         },
         validate: (value) => {
            try {
               /** @type {CheckState} The value counter of this validation. */
               const state = { nodes: 1 };
               /** @type {ReturnType<CompiledNode>} The verdict on the whole value. */
               const verdict = root(value, '', state);
               if ('error' in verdict) {
                  return {
                     ok: false,
                     error: truncateUtf8(verdict.error, VALIDATION_ERROR_MAX_BYTES),
                  };
               }
               return {
                  ok: true,
                  value: verdict.value,
               };
            } catch {
               return {
                  ok: false,
                  error: 'arguments: could not be read',
               };
            }
         },
      };
   } catch (cause) {
      // A compile too deep for the stack throws a RangeError, which concerns this schema only.
      /** @type {string} The reason for a failure that is not a refusal. */
      const failure = cause instanceof RangeError ? SCHEMA_TOO_DEEP_REASON : 'the schema is unreadable';
      return {
         ok: false,
         reason: cause instanceof SchemaRefusal ? cause.message : failure,
      };
   }
}
