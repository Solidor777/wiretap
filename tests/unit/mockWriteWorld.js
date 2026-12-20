/**
 * A mocked Foundry world for the write-script tests: document classes whose create, update and delete calls are
 * spies, embedded collections, validation that fails on marked input, and the globals the write operations read
 * (`CONST`, `CONFIG`, `fromUuid`, `game`, `foundry`). Not a test file (vitest only collects `*.test.js`). Every name
 * is a `MOCK_` value.
 */

import {
   DataFieldOperator,
   FIELD_CLASSES,
   ForcedDeletion,
   ForcedReplacement,
   buildSchema,
   cloneData,
   convertOperators,
} from './mockFoundryData.js';
import { createMockPack } from './mockPacks.js';
import { ALLOW_WRITES } from './writePermissionsFixture.js';

/** @type {number} The counter that makes generated document ids unique. */
let idCounter = 0;

/**
 * Build a 16-character document id.
 * @returns {string} A unique id.
 */
function nextId() {
   idCounter += 1;
   return `MOCKID${String(idCounter).padStart(10, '0')}`;
}

/**
 * Build the nested failure tree Foundry keeps for a flat table of failures: `a.b` becomes a failure `a` that holds the
 * field failure `b`.
 * @param {Record<string, string>} table - The failure message by field path.
 * @returns {{ message: string, fields: Record<string, object>, elements: object[] }} The root failure.
 */
function failureTree(table) {
   /** @type {{ message: string, fields: Record<string, object>, elements: object[] }} The root failure. */
   const root = {
      message: 'SchemaField#_validateRecursive',
      fields: {},
      elements: [],
   };
   for (const [path, message] of Object.entries(table)) {
      /** @type {typeof root} The failure being extended. */
      let node = root;
      const parts = path.split('.');
      for (const [index, part] of parts.entries()) {
         node.fields[part] ??= {
            message: 'SchemaField#_validateRecursive',
            fields: {},
            elements: [],
         };
         node = node.fields[part];
         if (index === parts.length - 1) {
            node.message = message;
         }
      }
   }
   return root;
}

/**
 * Stand-in for `DataModelValidationError` as measured on Foundry 14.364: `getAllFailures()` reports no failure (its
 * aggregation drops every leaf), while the public `getFailure()` returns the root failure tree.
 */
export class MockValidationError extends Error {
   /**
    * Build the error.
    * @param {Record<string, string>} failures - The failure message by field path.
    * @param {boolean} [aggregates] - Whether `getAllFailures` reports the failures, as the documented behaviour does.
    */
   constructor(failures, aggregates = false) {
      super('validation failed');
      this.failures = failures;
      this.aggregates = aggregates;
   }

   /**
    * Report the failures the way Foundry's `getAllFailures` is documented to, or none as measured.
    * @returns {Record<string, { message: string }>} The failures by path.
    */
   getAllFailures() {
      if (!this.aggregates) {
         return {};
      }
      return Object.fromEntries(Object.entries(this.failures).map(([path, message]) => [path, { message }]));
   }

   /**
    * Return the root failure for no key, as Foundry's does.
    * @param {string} [key] - A field path; unsupported by this stand-in.
    * @returns {object | null} The root failure tree, or null for a key.
    */
   getFailure(key) {
      return key ? null : failureTree(this.failures);
   }
}

/**
 * Name the type of a value as Foundry's `foundry.utils.getType` does (`common/utils/helpers.mjs`): the `typeof`
 * text of a primitive, `null`, `Object` for a plain object, `Array`, else `Unknown`. Foundry also names `Set`,
 * `Map`, `Promise`, `Error`, `Color` and `HTMLElement` instances; the mock world compares none of them.
 * @param {unknown} value - The value to name.
 * @returns {string} The type name.
 */
function typeOf(value) {
   if (typeof value !== 'object') {
      return typeof value;
   }
   if (value === null) {
      return 'null';
   }
   if (isPlainObject(value)) {
      return 'Object';
   }
   if (Array.isArray(value)) {
      return 'Array';
   }
   return 'Unknown';
}

/**
 * Tell whether a value is a plain object: an object literal or one with no prototype.
 * @param {unknown} value - Any value to classify.
 * @returns {boolean} True for a plain object.
 */
function isPlainObject(value) {
   if (typeof value !== 'object' || value === null) {
      return false;
   }
   /** @type {object | null} The prototype of the value. */
   const prototype = Object.getPrototypeOf(value);
   return prototype === Object.prototype || prototype === null;
}

/**
 * Compare two values as Foundry's `foundry.utils.equals` does (`common/utils/helpers.mjs`): strictly equal values
 * are equal; values of different types are not; an array equals another array of equal members in order (Foundry's
 * `Array.prototype.equals`, `common/primitives/array.mjs`, which the mock does not install); another object with an
 * `equals` method answers through it; any other non-plain object is unequal; two plain objects are equal when they
 * have as many keys and each value of the first equals the second's value under that key.
 * @param {unknown} a - The first value.
 * @param {unknown} b - The second value.
 * @returns {boolean} True when the two values are equal.
 */
function equals(a, b) {
   if (a === b) {
      return true;
   }
   /** @type {string} The type name of the first value. */
   const type = typeOf(a);
   if (type !== typeOf(b)) {
      return false;
   }
   if (type === 'Array') {
      return a.length === b.length && a.every((member, index) => equals(member, b[index]));
   }
   if (typeof a?.equals === 'function') {
      return a.equals(b);
   }
   if (type !== 'Object') {
      return false;
   }
   return (
      Object.keys(a).length === Object.keys(b).length &&
      Object.entries(a).every(([key, value]) => equals(value, b[key]))
   );
}

/**
 * Expand dotted keys into nested objects at every level, as Foundry's `expandObject` does before a document is
 * cleaned (`common/utils/helpers.mjs` `expandObjectInPlace`).
 * @param {unknown} value - The data.
 * @returns {unknown} The data with every dotted key expanded.
 */
export function expandKeys(value) {
   if (Array.isArray(value)) {
      return value.map((member) => expandKeys(member));
   }
   if (typeof value !== 'object' || value === null) {
      return value;
   }
   if (Object.getPrototypeOf(value) !== Object.prototype) {
      // An operator instance or another advanced object is returned as is, as Foundry's expandObject does.
      return value;
   }
   /** @type {Record<string, unknown>} The expanded copy. */
   const result = {};
   for (const [key, member] of Object.entries(value)) {
      /** @type {string[]} The path the key names. */
      const parts = key.split('.');
      /** @type {Record<string, unknown>} The object being filled. */
      let target = result;
      for (const part of parts.slice(0, -1)) {
         if (typeof target[part] !== 'object' || target[part] === null) {
            target[part] = {};
         }
         target = target[part];
      }
      target[parts.at(-1)] = expandKeys(member);
   }
   return result;
}

/**
 * The top-level keys a class keeps when it is cleaned; a class not listed here keeps every key. `Setting` has only
 * `key`, `value` and `user`, so a `namespace` is pruned as Foundry's schema cleaning prunes it
 * (`common/documents/setting.mjs`).
 * @type {Record<string, string[]>}
 */
export const SCHEMA_KEYS = {
   Setting: [
      '_id',
      'key',
      'value',
      'user',
      'invalid',
      '_stats',
   ],
};

/**
 * The initial values an import gives the fields its data omits, per class, as the schema's `initial` options do. A
 * Macro's `type` starts as `chat` and its `command` as empty text (`common/documents/macro.mjs`), so a replacement
 * always holds a command.
 * @type {Record<string, Record<string, unknown>>}
 */
export const IMPORT_INITIALS = {
   Macro: {
      type: 'chat',
      command: '',
   },
};

/**
 * Clean data the way the database backend does before a creation: expand dotted keys, prune the top-level keys the
 * class schema does not hold, and trim a Setting's `key` text, as its `StringField` (`trim: true` by default,
 * `common/data/fields.mjs`) does.
 * @param {string} documentName - The document class.
 * @param {Record<string, unknown>} data - The data to clean.
 * @returns {Record<string, unknown>} The cleaned copy.
 */
function cleanFor(documentName, data) {
   /** @type {Record<string, unknown>} The expanded copy; the test-only `invalid` table keeps its dotted keys. */
   const expanded = {
      ...convertOperators(expandKeys(cloneData(data))),
      ...(data.invalid === undefined ? {} : { invalid: structuredClone(data.invalid) }),
   };
   /** @type {string[] | undefined} The keys the class keeps. */
   const keep = SCHEMA_KEYS[documentName];
   if (keep === undefined) {
      return expanded;
   }
   /** @type {Record<string, unknown>} The copy with only the kept keys. */
   const kept = Object.fromEntries(Object.entries(expanded).filter(([key]) => keep.includes(key)));
   if (documentName === 'Setting' && typeof kept.key === 'string') {
      kept.key = kept.key.trim();
   }
   return kept;
}

/**
 * Reduce the `ownership` of one document's data to `{ default }`, or drop it when it has no numeric `default`, in
 * place: the callback the `clearOwnership` step of `ClientDocument#toCompendium` hands to `_clearFieldsRecursively`
 * (`client/documents/abstract/client-document.mjs:1125-1132`), which calls it once per document of the hierarchy.
 * @param {Record<string, unknown>} data - The data of one document.
 * @returns {void}
 */
function reduceOwnership(data) {
   if (!Object.hasOwn(data, 'ownership')) {
      return;
   }
   /** @type {unknown} The default level, if any. */
   const level = data.ownership?.default;
   delete data.ownership;
   if (typeof level === 'number') {
      data.ownership = { default: level };
   }
}

/**
 * Apply expanded changes to a source object the way a Foundry update does: a plain object merges, a forced
 * replacement assigns its value as a whole and a forced deletion removes the key.
 * @param {Record<string, unknown>} target - The source object, changed in place.
 * @param {Record<string, unknown>} changes - The expanded changes.
 * @param {boolean} [recursive] - Whether a plain object merges into the stored one; false assigns it as a whole.
 * @returns {void}
 */
function applyChanges(target, changes, recursive = true) {
   for (const [key, value] of Object.entries(changes)) {
      if (value instanceof ForcedDeletion) {
         delete target[key];
      } else if (value instanceof DataFieldOperator) {
         target[key] = cloneData(DataFieldOperator.get(value));
      } else if (
         recursive &&
         typeof value === 'object' &&
         value !== null &&
         !Array.isArray(value) &&
         typeof target[key] === 'object' &&
         target[key] !== null &&
         !Array.isArray(target[key])
      ) {
         applyChanges(target[key], value, recursive);
      } else {
         target[key] = cloneData(value);
      }
   }
}

/**
 * Find the failures a change set marks: a value of `INVALID` (or an operator that wraps it) fails its key.
 * @param {Record<string, unknown>} changes - The change set Foundry would validate.
 * @returns {Record<string, string>} The failure message by key.
 */
function markedFailures(changes) {
   /** @type {Record<string, string>} The failures found. */
   const failures = {};
   for (const [key, value] of Object.entries(changes)) {
      /** @type {unknown} The value inside an operator. */
      const inner = DataFieldOperator.get(value);
      if (inner === 'INVALID') {
         failures[key] = 'is invalid';
      }
   }
   return failures;
}

/**
 * Build the mock world and install it on `globalThis`.
 * @param {(implementation?: Function) => Function} fn - The mock-function factory (`vi.fn`).
 * @param {object} [options] - What the mock world holds: document classes and fixtures.
 * @param {Record<string, string>} [options.embedded] - Embedded collections of every parent class, document name to
 * collection name.
 * @param {object[]} [options.users] - The users `{ id, role, name }` of `game.users`.
 * @param {string} [options.userId] - The signed-in user id.
 * @param {Record<string, { documentName: string, locked?: boolean, packageType?: string, folders?: Map<string, object>
 * }>} [options.packs] - The packs by id; each becomes a `createMockPack` pack that `game.packs.get` returns.
 * @param {Record<string, string[]>} [options.documentTypes] - The subtypes of each class (`game.documentTypes`).
 * @returns {object} The world: `classes`, `byUuid`, `add`, `addChild`, `calls`, `cancel`, `createOrder`,
 * `batch`, `importDefaults`, `server` (a snapshot of each stored document's own `_source` by uuid, embedded
 * collections left out), `packs` (the mock packs by id), `documentIndex` (`game.documentIndex`, its three calls
 * spies) and `canvas` (`globalThis.canvas`, no viewed scene, `draw` a spy).
 */
export function installWriteWorld(fn, options = {}) {
   /** @type {Record<string, string>} Embedded collections: document name to collection name. */
   const embedded = options.embedded ?? {
      Item: 'items',
      ActiveEffect: 'effects',
   };
   /** @type {Map<string, object>} Every live document by uuid. */
   const byUuid = new Map();
   /**
    * Hook-like cancellation: whole-call switches, and the ids or names a hook cancels one by one.
    * @type {{ cancelCreate: boolean, cancelUpdate: boolean, cancelDelete: boolean, updateIds: Set<string>,
    * deleteIds: Set<string>, createNames: Set<string> }}
    */
   const cancel = {
      cancelCreate: false,
      cancelUpdate: false,
      cancelDelete: false,
      updateIds: new Set(),
      deleteIds: new Set(),
      createNames: new Set(),
   };
   /**
    * The order in which a create call, or a create operation of `modifyBatch`, returns its documents. `reverse`
    * returns them in the reverse of the request's order: Foundry's server pushes each created document after awaiting
    * a fresh id, so the order it answers in is not the request's (`dist/database/backend/server-backend.mjs`
    * `_createDocuments`, which a batch create also reaches).
    * @type {{ reverse: boolean }}
    */
   const createOrder = { reverse: false };
   /**
    * Return created documents in the order `createOrder` asks for.
    * @param {object[]} documents - The created documents, in the request's order.
    * @returns {object[]} The documents as the mocked server answers them.
    */
   const answerOrder = (documents) => (createOrder.reverse ? documents.toReversed() : documents);
   /**
    * What the server holds, by uuid: a copy of each stored document's own `_source`, embedded collections left out, so
    * a change only the client made (a dry-run echo, `updateSource`) cannot be told from a server write. A client-only
    * ghost is not among them.
    * @type {Map<string, Record<string, unknown>>}
    */
   const server = new Map();
   /** @type {Record<string, import('./mockPacks.js').MockPack>} The compendium packs by id (`game.packs`). */
   const packs = Object.fromEntries(Object.entries(options.packs ?? {}).map(([id, entry]) => [
      id,
      createMockPack(fn, id, entry),
   ]));
   /** @type {Record<string, Function>} The render spy of each world collection, by class name. */
   const collectionRenders = {};

   /**
    * Copy a document's own source as the server stores it: the embedded collections are stored apart. The copy is
    * `cloneData`'s, as `foundry.utils.deepClone` copies, since a mock source can hold an operator object inside a
    * value that `structuredClone` cannot copy.
    * @param {object} document - The stored or written document whose source is copied.
    * @returns {Record<string, unknown>} The copy.
    */
   function snapshotOf(document) {
      /** @type {Record<string, unknown>} The copy of the source. */
      const source = cloneData(document._source);
      for (const collection of Object.values(document.constructor.metadata.embedded)) {
         delete source[collection];
      }
      return source;
   }

   /**
    * Record a document's current source as what the server holds.
    * @param {object} document - The written document.
    * @returns {void}
    */
   function store(document) {
      server.set(document.uuid, snapshotOf(document));
   }

   /**
    * Apply changes to a document's client source and refresh the fields that mirror it (`name`, `flags`,
    * `_stats`), as Foundry's client does with an update it receives. What the server holds is not touched.
    * @param {object} document - The client document.
    * @param {Record<string, unknown>} changes - The changes, dotted keys and operators allowed.
    * @param {boolean} [recursive] - Whether a plain object merges into the stored one; false assigns each named
    * top-level field as a whole.
    * @returns {Record<string, unknown>} The cleaned changes that were applied.
    */
   function applySource(document, changes, recursive = true) {
      /** @type {Record<string, unknown>} The changes as the backend cleans them. */
      const cleaned = cleanFor(document.documentName, changes);
      applyChanges(document._source, cleaned, recursive);
      document._source._id = document.id;
      document.name = document._source.name;
      document.flags = cloneData(document._source.flags ?? {});
      document._stats = document._source._stats;
      return cleaned;
   }

   /**
    * Remove a document and its embedded documents from what the server holds, as a delete cascades.
    * @param {string} uuid - The uuid of the deleted document.
    * @returns {void}
    */
   function unstore(uuid) {
      /** @type {string[]} The uuids of the document and of every document embedded under it. */
      const removed = [...server.keys()].filter((key) => key === uuid || key.startsWith(`${uuid}.`));
      for (const key of removed) {
         server.delete(key);
      }
   }

   /**
    * Build a fresh document from what the server holds, with every embedded document the server holds under it, as
    * Foundry's server read answers the whole document (`dist/database/backend/server-backend.mjs` `_getDocuments`).
    * The snapshots stay free of children: each child is rebuilt from its own snapshot under `<uuid>.<Name>.`.
    * @param {string} documentName - The class of the document.
    * @param {Record<string, unknown>} source - The server's snapshot of the document.
    * @param {{ parent: object | null, pack: string | null }} context - The parent and pack of the read.
    * @returns {object} The fresh document, in no client collection.
    */
   function readServer(documentName, source, context) {
      /** @type {object} The fresh document. */
      const document = new classes[documentName](cloneData(source), {
         ...context,
         restoring: true,
      });
      for (const [childName, collection] of Object.entries(classes[documentName].metadata.embedded)) {
         /** @type {string} The uuid prefix of the document's children of this class. */
         const prefix = `${document.uuid}.${childName}.`;
         for (const [uuid, childSource] of server) {
            if (uuid.startsWith(prefix) && !uuid.slice(prefix.length).includes('.')) {
               document[collection].set(childSource._id, readServer(childName, childSource, {
                  parent: document,
                  pack: null,
               }));
            }
         }
      }
      return document;
   }

   /**
    * The client collection of a pack that holds documents of a class, as Foundry's `#getCollection` finds it
    * (`client/data/client-backend.mjs`): the pack's Folder collection for a Folder, else the pack.
    * @param {string} packId - The id of the pack, as `game.packs.get` takes it.
    * @param {string} documentName - The class of the documents.
    * @returns {{ get: Function, set: Function, delete: Function }} The pack, or its Folder collection.
    */
   function packCollection(packId, documentName) {
      /** @type {import('./mockPacks.js').MockPack} The pack `game.packs` holds under the id. */
      const pack = globalThis.game.packs.get(packId);
      return documentName === 'Folder' ? pack.folders : pack;
   }
   /** @type {string[]} The order in which write calls happened, as `<Class>.<call>`. */
   const calls = [];
   /** @type {Record<string, Function>} The document classes by name. */
   const classes = {};
   /** @type {Record<string, unknown>} Fields every import fills in when the data omits them, like schema defaults. */
   const importDefaults = {};

   /**
    * Define the mock class of one document name.
    * @param {string} documentName - The Foundry document name, for example Actor.
    * @param {Record<string, string>} children - The embedded collections of this class.
    * @returns {Function} The mock document class.
    */
   function defineClass(documentName, children) {
      /** The mock document class. */
      class MockDoc {
         static documentName = documentName;

         static metadata = {
            embedded: children,
            preserveOnImport: [
               '_id',
               'sort',
               'ownership',
               'folder',
            ],
         };

         static #schema;

         static get schema() {
            MockDoc.#schema ??= buildSchema(documentName, classes, children);
            return MockDoc.#schema;
         }

         /**
          * The hierarchical fields by name, as Foundry's `Document.hierarchy` lists them
          * (`common/abstract/document.mjs`): every embedded collection and every single embedded document, such as
          * a Token's `delta`.
          * @returns {Record<string, object>} The fields of the embedded collections and embedded documents.
          */
         static get hierarchy() {
            return Object.fromEntries(
               Object.entries(MockDoc.schema.fields).filter(([, field]) =>
                  field instanceof FIELD_CLASSES.EmbeddedCollectionField ||
                  field instanceof FIELD_CLASSES.EmbeddedDocumentField),
            );
         }

         static cleanData = fn((data) => cleanFor(documentName, data));

         /**
          * Clear fields of a document's data and of its embedded documents, following `hierarchy` only, as Foundry's
          * `Document._clearFieldsRecursively` does (`common/abstract/document.mjs:1311-1330`): an array outside the
          * hierarchy, such as an Adventure's content sets, is not entered, and a tombstone is skipped.
          * @param {Record<string, unknown>} data - The data of one document, changed in place.
          * @param {string[]} fields - The top-level field names to clear.
          * @param {object} [options] - How to clear.
          * @param {(data: Record<string, unknown>, field: string) => void} [options.callback] - Clears one field of one
          * document instead of deleting it.
          * @returns {void}
          */
         static _clearFieldsRecursively(data, fields, options = {}) {
            for (const field of fields) {
               if (typeof options.callback === 'function') {
                  options.callback(data, field);
               } else {
                  delete data[field];
               }
            }
            for (const [collection, field] of Object.entries(MockDoc.hierarchy)) {
               /** @type {unknown} The stored members of the collection, if any. */
               const members = data[collection];
               if (!Array.isArray(members)) {
                  continue;
               }
               for (const member of members.filter((candidate) => !candidate._tombstone)) {
                  field.model._clearFieldsRecursively(member, fields, options);
               }
            }
         }

         static fromImport = fn(
            async (source, context) =>
               new MockDoc(
                  cleanFor(documentName, {
                     ...importDefaults,
                     ...IMPORT_INITIALS[documentName],
                     ...source,
                  }),
                  context,
               ),
         );

         static fromSource = fn((data, context) => new MockDoc(data, {
            ...context,
            restoring: true,
         }));

         static database = {
            get: fn(async (documentClass, operation) => {
               calls.push(`${documentName}.get`);
               /** @type {Record<string, unknown>} The query of the read. */
               const query = operation.query ?? {};
               /** @type {string} The uuid prefix of the documents in the scope of the read. */
               const scope = operation.parent
                  ? `${operation.parent.uuid}.${documentName}.`
                  : operation.pack
                     ? `Compendium.${operation.pack}.${documentName}.`
                     : `${documentName}.`;
               // A world or pack read matches `_id` by equality only; an operator finds nothing (MEASURED on Foundry
               // 14.364).
               // Its own list query `_id__in` finds world and pack documents (MEASURED on Foundry 14.370).
               /** @type {unknown[]} The ids asked for. */
               const ids = typeof query._id === 'string'
                  ? [query._id]
                  : Array.isArray(query._id__in) ? query._id__in : [];
               /** @type {Record<string, unknown>[]} What the server holds in that scope; no deeper document. */
               const held = [...server.entries()]
                  .filter(([uuid]) => uuid.startsWith(scope) && !uuid.slice(scope.length).includes('.'))
                  .map(([, source]) => source);
               // A parent read answers the parent's whole child list whatever the query, as the server's
               // `_getDocuments` does (`dist/database/backend/server-backend.mjs`).
               return held
                  .filter((source) => operation.parent || ids.includes(source._id))
                  .map((source) => readServer(documentName, source, {
                     parent: operation.parent ?? null,
                     pack: operation.pack ?? null,
                  }));
            }),
         };

         static createDocuments = fn(async (data, operation = {}) => {
            calls.push(`${documentName}.createDocuments`);
            if (cancel.cancelCreate) {
               return [];
            }
            data = data.filter((item) => !cancel.createNames.has(item.name));
            if (operation.parent) {
               return answerOrder(data.map((item) => operation.parent.attach(documentName, item, operation)));
            }
            return answerOrder(data.map((item) => {
               /** @type {Record<string, unknown>} The data as the backend cleans it. */
               const cleaned = cleanFor(documentName, item);
               /** @type {MockDoc} The created document. */
               const document = new MockDoc({
                  ...cleaned,
                  _id: operation.keepId ? item._id : nextId()
               }, operation);
               if (operation.pack) {
                  packCollection(operation.pack, documentName).set(document.id, document);
               }
               return document;
            }));
         });

         static deleteDocuments = fn(async (ids, operation = {}) => {
            calls.push(`${documentName}.deleteDocuments`);
            if (cancel.cancelDelete) {
               return [];
            }
            /** @type {MockDoc[]} The documents the ids name. */
            const documents = ids
               .map((id) => byUuid.get(operation.pack
                  ? `Compendium.${operation.pack}.${documentName}.${id}`
                  : `${documentName}.${id}`))
               .filter((document) => document !== undefined);
            for (const document of documents) {
               // A pack the world was not given has no cache, as in `add`; only the server copy goes.
               if (packs[operation.pack] !== undefined) {
                  packCollection(operation.pack, documentName).delete(document.id);
               }
               unstore(document.uuid);
            }
            return documents;
         });

         /**
          * Build a document; fails like Foundry's strict constructor on data that marks failures.
          * @param {Record<string, unknown>} data - The source data.
          * @param {object} [context] - The parent and pack.
          */
         constructor(data, context = {}) {
            if (data.invalid !== undefined) {
               throw new MockValidationError(data.invalid);
            }
            this.documentName = documentName;
            this.id = data._id ?? nextId();
            this.parent = context.parent ?? null;
            this._pack = context.pack ?? null;
            this.name = data.name;
            this.type = data.type;
            this.key = data.key;
            this.role = data.role;
            this.flags = structuredClone(data.flags ?? {});
            this._stats = data._stats;
            this._source = structuredClone({
               ...data,
               _id: this.id
            });
            for (const collection of Object.values(children)) {
               this[collection] = new Map();
            }
            this.update = fn(async (changes, options = {}) => {
               calls.push(`${documentName}.update`);
               if (cancel.cancelUpdate) {
                  return undefined;
               }
               // A merge by default; `recursive: false` replaces every top-level field it names as a whole.
               applySource(this, changes, options.recursive !== false);
               store(this);
               return this;
            });
            this.delete = fn(async () => {
               calls.push(`${documentName}.delete`);
               if (cancel.cancelDelete) {
                  return undefined;
               }
               unstore(this.uuid);
               return this;
            });
            this.render = fn();
            this.canUserModify = fn((user) => {
               if (user.role >= 4) {
                  return true;
               }
               /** @type {Record<string, number>} The ownership that applies to the document. */
               const ownership = this._source.ownership ?? this.parent?._source.ownership ?? {};
               return (ownership[user.id] ?? ownership.default ?? 0) >= 3;
            });
            this.validate = fn(({ changes } = {}) => {
               /** @type {Record<string, string>} The marked failures. */
               const failures = markedFailures(changes ?? {});
               if (Object.keys(failures).length > 0) {
                  throw new MockValidationError(failures);
               }
               return true;
            });
            this.getEmbeddedCollection = (name) => {
               if (children[name] === undefined) {
                  throw new Error(`${name} is not embedded`);
               }
               return this[children[name]];
            };
            this.createEmbeddedDocuments = fn(async (name, data, operation = {}) => {
               calls.push(`${documentName}.createEmbeddedDocuments`);
               if (cancel.cancelCreate) {
                  return [];
               }
               return answerOrder(data.map((item) => this.attach(name, item, operation)));
            });
            this.updateEmbeddedDocuments = fn(async (name, updates) => {
               calls.push(`${documentName}.updateEmbeddedDocuments`);
               if (cancel.cancelUpdate) {
                  return [];
               }
               return updates.map(({ _id, ...changes }) => {
                  /** @type {object} The updated child. */
                  const child = this[children[name]].get(_id);
                  applyChanges(child._source, cleanFor(name, changes));
                  store(child);
                  return child;
               });
            });
            this.deleteEmbeddedDocuments = fn(async (name, ids) => {
               calls.push(`${documentName}.deleteEmbeddedDocuments`);
               if (cancel.cancelDelete) {
                  return [];
               }
               /** @type {(object | undefined)[]} The children the ids name. */
               const deleted = ids.map((id) => this[children[name]].get(id));
               for (const child of deleted.filter((candidate) => candidate !== undefined)) {
                  unstore(child.uuid);
               }
               return deleted;
            });
            this.reset = () => undefined;
            this.traverseEmbeddedDocuments = function* traverse() {
               for (const collection of Object.values(children)) {
                  for (const child of this[collection].values()) {
                     yield [collection, child];
                     yield* child.traverseEmbeddedDocuments();
                  }
               }
            };
            if (context.creation !== true && context.restoring !== true) {
               byUuid.set(this.uuid, this);
               if (context.ghost !== true) {
                  store(this);
               }
            }
         }

         /**
          * Add an embedded child document.
          * @param {string} name - The embedded document name.
          * @param {Record<string, unknown>} item - The child data.
          * @param {{ keepId?: boolean }} [operation] - The operation flags.
          * @param {boolean} [ghost] - Whether the child exists only in the client, as a dry-run echo makes it.
          * @returns {object} The child.
          */
         attach(name, item, operation = {}, ghost = false) {
            /** @type {object} The child document. */
            const child = new classes[name](
               {
                  ...cleanFor(name, item),
                  _id: operation.keepId ? item._id : nextId(),
               },
               {
                  parent: this,
                  ghost,
               },
            );
            this[children[name]].set(child.id, child);
            return child;
         }

         get pack() {
            return this._pack ?? this.parent?.pack ?? null;
         }

         get uuid() {
            if (this.parent !== null && this.parent !== undefined) {
               return `${this.parent.uuid}.${documentName}.${this.id}`;
            }
            return this._pack ? `Compendium.${this._pack}.${documentName}.${this.id}` : `${documentName}.${this.id}`;
         }

         /**
          * Apply changes to the source in this client only, as Foundry's `DataModel#updateSource` does
          * (`common/abstract/data.mjs`); the server copy is not touched.
          * @param {Record<string, unknown>} changes - The changes to the source, dotted keys and operators allowed.
          * @param {object} [options] - How to apply them.
          * @param {boolean} [options.recursive] - Whether a plain object merges into the stored one; false assigns
          * each named top-level field as a whole.
          * @returns {Record<string, unknown>} The cleaned changes that were applied.
          */
         updateSource(changes, { recursive = true } = {}) {
            return applySource(this, changes, recursive);
         }

         toObject() {
            /** @type {Record<string, unknown>} The source with the embedded collections as arrays. */
            const source = structuredClone(this._source);
            for (const collection of Object.values(children)) {
               if (this[collection].size > 0) {
                  source[collection] = [...this[collection].values()].map((child) => child.toObject());
               }
            }
            return source;
         }

         /**
          * Export the data for a compendium with the option defaults of Foundry's `ClientDocument#toCompendium`
          * (`client/documents/abstract/client-document.mjs`): `_id` dropped unless `keepId`, `sort` dropped, `folder`
          * kept, the three `_stats` source keys dropped, and the `ownership` of the document and of each document of
          * its hierarchy reduced to `{ default }`.
          * @param {object | null} pack - The target pack; unused, as in Foundry's base method.
          * @param {object} [options] - The export options.
          * @param {boolean} [options.keepId] - Keep `_id`.
          * @param {boolean} [options.clearSort] - Drop `sort`.
          * @param {boolean} [options.clearFolder] - Drop `folder`.
          * @param {boolean} [options.clearSource] - Drop `_stats.compendiumSource`, `duplicateSource` and
          * `exportSource`.
          * @param {boolean} [options.clearOwnership] - Reduce every `ownership` to its `default` level.
          * @returns {Record<string, unknown>} The exported copy.
          */
         toCompendium(pack, {
            keepId = false,
            clearSort = true,
            clearFolder = false,
            clearSource = true,
            clearOwnership = true,
         } = {}) {
            /** @type {Record<string, unknown>} The copy of the data, embedded documents included. */
            const data = this.toObject();
            if (!keepId) {
               delete data._id;
            }
            if (clearSort) {
               delete data.sort;
            }
            if (clearFolder) {
               delete data.folder;
            }
            if (clearSource && typeof data._stats === 'object' && data._stats !== null) {
               delete data._stats.compendiumSource;
               delete data._stats.duplicateSource;
               delete data._stats.exportSource;
            }
            if (clearOwnership) {
               MockDoc._clearFieldsRecursively(data, ['ownership'], { callback: reduceOwnership });
            }
            return data;
         }
      }
      return MockDoc;
   }

   const names = [
      'Actor',
      'Item',
      'ActiveEffect',
      'Scene',
      'Setting',
      'User',
      'JournalEntry',
      'Token',
      'ActorDelta',
      'Macro',
      'Adventure',
      'Region',
      'RegionBehavior',
      'Folder',
   ];
   /** @type {Record<string, Record<string, string>>} The embedded collections of every class but the Actor. */
   const childrenOf = {
      Item: { ActiveEffect: 'effects' },
      Scene: {
         Token: 'tokens',
         Region: 'regions',
      },
      Region: { RegionBehavior: 'behaviors' },
      ActorDelta: {
         Item: 'items',
         ActiveEffect: 'effects',
      },
   };
   for (const documentName of names) {
      classes[documentName] = defineClass(
         documentName,
         documentName === 'Actor' ? embedded : (childrenOf[documentName] ?? {}),
      );
   }
   classes.Actor.metadata.embedded = embedded;
   Object.defineProperty(classes.Adventure, 'contentFields', {
      /**
       * The content sets of an Adventure by field name, each with the class of its entries, as Foundry's
       * `BaseAdventure.contentFields` lists every SetField of the schema (`common/documents/adventure.mjs:69-75`).
       * @returns {Record<string, Function>} The entry class of each content set.
       */
      get() {
         return Object.fromEntries(
            Object.entries(classes.Adventure.schema.fields)
               .filter(([, field]) => field instanceof FIELD_CLASSES.SetField)
               .map(([name, field]) => [
                  name,
                  field.element.model,
               ]),
         );
      },
   });
   globalThis.CONST = {
      BASE_DOCUMENT_TYPE: 'base',
      ALL_DOCUMENT_TYPES: [...names],
      WORLD_DOCUMENT_TYPES: [
         'Actor',
         'Item',
         'Scene',
         'Setting',
         'User',
         'JournalEntry',
         'Macro',
         'Folder',
      ],
      EMBEDDED_DOCUMENT_TYPES: [
         'ActiveEffect',
         'Token',
         'ActorDelta',
         'Region',
         'RegionBehavior',
      ],
      PRIMARY_DOCUMENT_TYPES: [
         'Actor',
         'Item',
         'ActiveEffect',
         'Setting',
         'User',
         'JournalEntry',
         'Scene',
         'Macro',
         'Adventure',
         'Folder',
      ],
      USER_ROLES: {
         NONE: 0,
         PLAYER: 1,
         TRUSTED: 2,
         ASSISTANT: 3,
         GAMEMASTER: 4,
      },
   };
   globalThis.CONFIG = Object.fromEntries(names.map((name) => [name, { documentClass: classes[name] }]));
   globalThis.foundry = {
      ...globalThis.foundry,
      data: {
         validation: { DataModelValidationError: MockValidationError },
         operators: {
            DataFieldOperator,
            ForcedReplacement,
            ForcedDeletion,
         },
         fields: FIELD_CLASSES,
      },
      utils: {
         ...globalThis.foundry?.utils,
         deepClone: (value) => cloneData(value),
         expandObject: (value) => expandKeys(value),
         isEmpty: (value) => Object.keys(value).length === 0,
         mergeObject: (original, other) => {
            /** @type {Record<string, unknown>} The merged copy; the originals stay as they are. */
            const merged = cloneData(original);
            applyChanges(merged, expandKeys(other));
            return merged;
         },
         equals: (a, b) => equals(a, b),
         diffObject: (original, other) =>
            Object.fromEntries(
               Object.entries(other).filter(([key, value]) => JSON.stringify(original[key]) !== JSON.stringify(value)),
            ),
         randomID: () => nextId().slice(-16).padStart(16, 'M'),
      },
   };
   globalThis.fromUuid = fn(async (uuid) => byUuid.get(uuid) ?? null);

   /**
    * The knobs and the log of `modifyBatch`. `failure` makes the server fail the operation at `index` of the batch:
    * phase 2 applies the operations before it and stops (the sequential write), phase 1 applies nothing and answers
    * every other operation with the dry-run echo the client handles as if it were real (Foundry 14.364).
    * `echoUpdates: false` makes the echo of an update leave the client copy as it was, as measured on Foundry 14.370;
    * a real write still reaches both copies.
    * @type {{ failAt: number, rejectAll: boolean, ops: object[][], failure: { index: number, phase: 1 | 2 } | null,
    * echoUpdates: boolean }}
    */
   const batch = {
      failAt: Number.POSITIVE_INFINITY,
      rejectAll: false,
      ops: [],
      failure: null,
      echoUpdates: true,
   };

   /**
    * Tell whether an update changes nothing: every plain value equals the stored one.
    * @param {object} document - The live document.
    * @param {Record<string, unknown>} update - The update entry, with its `_id`.
    * @returns {boolean} True when Foundry would drop the entry as a no-op.
    */
   function isNoop(document, update) {
      return Object.entries(expandKeys(update))
         .filter(([key]) => key !== '_id')
         .every(([key, value]) => JSON.stringify(document._source[key]) === JSON.stringify(value));
   }

   /**
    * Find a live document an operation addresses.
    * @param {object} operation - The operation that names the parent.
    * @param {string} id - The document id.
    * @returns {object | undefined} The document.
    */
   function findTarget(operation, id) {
      if (operation.parent) {
         return operation.parent.getEmbeddedCollection(operation.documentName).get(id);
      }
      if (operation.pack) {
         return packCollection(operation.pack, operation.documentName).get(id);
      }
      return byUuid.get(`${operation.documentName}.${id}`);
   }

   /**
    * Do what the client does to an operation before it sends it: drop the entries a hook cancelled and the updates
    * that change nothing, in place, and mark an operation with no entry left as not sent (`dryRun` stays true).
    * @param {object} operation - The operation, changed in place.
    * @returns {boolean} Whether anything is left to send.
    */
   function preprocess(operation) {
      if (operation.action === 'create') {
         operation.data = operation.data.filter((item) => !cancel.cancelCreate && !cancel.createNames.has(item.name));
      } else if (operation.action === 'update') {
         operation.updates = operation.updates.filter((update) => {
            const document = findTarget(operation, update._id);
            return (
               document !== undefined &&
               !cancel.cancelUpdate &&
               !cancel.updateIds.has(update._id) &&
               !isNoop(document, update)
            );
         });
      } else {
         operation.ids = operation.ids.filter((id) => !cancel.cancelDelete && !cancel.deleteIds.has(id));
      }
      const left = (operation.data ?? operation.updates ?? operation.ids).length;
      if (left === 0) {
         operation.dryRun = true;
      }
      return left > 0;
   }

   /**
    * Apply (or echo) one sent operation and return the documents it reports. The echo changes the client as Foundry's
    * client applies the dry-run answer (`client/data/client-backend.mjs`): a created document joins its collection,
    * an update reaches the client source, a deleted document leaves its collection; only a real write reaches
    * `server`. A pack operation reaches its pack's collection, as Foundry's `#getCollection` does.
    * @param {object} operation - The operation to perform.
    * @param {boolean} real - True when the server writes it; false for the dry-run echo of a failed validation pass.
    * @returns {object[]} The documents of the result.
    */
   function perform(operation, real) {
      if (operation.action === 'create') {
         return answerOrder(operation.data.map((item) => {
            const data = {
               ...cleanFor(operation.documentName, item),
               _id: operation.keepId && item._id ? item._id : nextId(),
            };
            if (operation.parent) {
               return operation.parent.attach(operation.documentName, item, operation, !real);
            }
            /** @type {object} The created top-level document. */
            const document = new classes[operation.documentName](data, {
               pack: operation.pack,
               ghost: !real,
            });
            if (operation.pack) {
               packCollection(operation.pack, operation.documentName).set(document.id, document);
            }
            return document;
         }));
      }
      if (operation.action === 'update') {
         return operation.updates.map((update) => {
            const document = findTarget(operation, update._id);
            if (real || batch.echoUpdates) {
               applySource(document, update);
            }
            if (real) {
               store(document);
            }
            return document;
         });
      }
      return operation.ids.map((id) => {
         const document = findTarget(operation, id);
         if (operation.parent) {
            operation.parent.getEmbeddedCollection(operation.documentName).delete(id);
         } else {
            if (operation.pack) {
               packCollection(operation.pack, operation.documentName).delete(id);
            }
            byUuid.delete(document.uuid);
         }
         if (real) {
            unstore(document.uuid);
         }
         return document;
      });
   }

   globalThis.foundry.documents = {
      modifyBatch: fn(async (operations) => {
         calls.push('modifyBatch');
         batch.ops.push(
            operations.map((operation) => ({
               action: operation.action,
               documentName: operation.documentName,
               count: (operation.data ?? operation.updates ?? operation.ids).length,
               parent: operation.parent?.uuid ?? null,
               pack: operation.pack ?? null,
            })),
         );
         /** @type {boolean[]} Whether each operation still has an entry to send. */
         const sent = operations.map((operation) => preprocess(operation));
         if (batch.rejectAll) {
            return [];
         }
         /** @type {{ index: number, phase: 1 | 2 } | null} Where and how the server fails. */
         const failure = batch.failure ?? (Number.isFinite(batch.failAt) ? { index: batch.failAt, phase: 2 } : null);
         /** @type {object[][]} The documents of each operation that reports a result. */
         const results = [];
         for (const [index, operation] of operations.entries()) {
            if (!sent[index]) {
               continue;
            }
            if (failure !== null && failure.phase === 2 && index >= failure.index) {
               break;
            }
            if (failure !== null && failure.phase === 1 && index === failure.index) {
               continue;
            }
            results.push(perform(operation, failure === null || failure.phase === 2));
         }
         // Foundry deletes `operation.parent` while it builds the request of a sent operation (client-backend.mjs,
         // `#buildRequest`), so a caller cannot read it after the call.
         for (const [index, operation] of operations.entries()) {
            if (sent[index] && operation.parent) {
               operation.parentUuid = operation.parent.uuid;
               delete operation.parent;
            }
         }
         return results;
      }),
   };

   /** @type {Map<string, object>} World documents of the user class, by id (`game.users`). */
   const users = new Map();
   for (const user of options.users ?? []) {
      users.set(user.id, user);
   }
   globalThis.game = {
      version: '14.364',
      user: { id: options.userId ?? 'MOCKUSER' },
      users: Object.assign([...users.values()], {
         get: (id) => users.get(id),
      }),
      settings: { get: (module, key) => ALLOW_WRITES[key] ?? false },
      collections: {
         get: (name) =>
            CONST.WORLD_DOCUMENT_TYPES.includes(name)
               ? {
                  get size() {
                     return this.values().length;
                  },
                  values: () =>
                     [...byUuid.values()].filter((document) => document.documentName === name && !document.parent),
                  set: (id, document) => byUuid.set(`${name}.${id}`, document),
                  delete: (id) => byUuid.delete(`${name}.${id}`),
                  get: (id) => byUuid.get(`${name}.${id}`),
                  render: (collectionRenders[name] ??= fn()),
               }
               : undefined,
      },
      packs: {
         get: (id) => packs[id],
      },
      documentIndex: {
         addDocument: fn(),
         removeDocument: fn(),
         replaceDocument: fn(),
      },
      world: { id: 'MOCKWORLD' },
      system: {
         id: 'mocksystem',
         version: '1.0.0',
      },
      documentTypes: options.documentTypes ?? {},
   };
   globalThis.game.folders = globalThis.game.collections.get('Folder');
   globalThis.canvas = {
      scene: null,
      level: null,
      draw: fn(async () => undefined),
   };

   return {
      classes,
      byUuid,
      cancel,
      createOrder,
      calls,
      batch,
      server,
      importDefaults,
      packs,
      documentIndex: globalThis.game.documentIndex,
      canvas: globalThis.canvas,
      /**
       * Create a live stored document directly, without a write call. A top-level document with a `pack` also joins
       * that pack's cache (a Folder its `folders`).
       * @param {string} documentName - The class name.
       * @param {Record<string, unknown>} data - The source data.
       * @param {object} [context] - The parent and pack.
       * @returns {object} The document.
       */
      add(documentName, data, context = {}) {
         /** @type {object} The stored document. */
         const document = new classes[documentName](data, context);
         /** @type {import('./mockPacks.js').MockPack | undefined} The pack of the document, when the world has it. */
         const pack = context.parent ? undefined : packs[context.pack];
         // A pack the world was not given has no cache to join; the document stays reachable through `byUuid`.
         if (pack !== undefined) {
            pack.set(document.id, document);
         }
         return document;
      },
      /**
       * Add an embedded child to a live parent.
       * @param {object} parent - The parent document.
       * @param {string} name - The embedded document name.
       * @param {Record<string, unknown>} data - The source data of the embedded document.
       * @returns {object} The embedded mock document.
       */
      addChild(parent, name, data) {
         return parent.attach(name, data, { keepId: data._id !== undefined });
      },
   };
}
