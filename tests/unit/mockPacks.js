/**
 * A mocked Foundry compendium pack for the write-script tests: the document cache, the index and the Folder collection
 * of a `CompendiumCollection` (`client/documents/collections/compendium-collection.mjs`). Not a test file (vitest
 * only collects `*.test.js`).
 */

/**
 * @typedef {object} MockPackIndexEntry
 * @property {string} _id - The document id.
 * @property {string} name - The document name.
 * @property {string} uuid - The document uuid.
 */

/**
 * @typedef {object} MockPack
 * @property {string} collection - The pack id.
 * @property {string} documentName - The class of the documents the pack holds.
 * @property {boolean} locked - Whether Foundry refuses writes into the pack.
 * @property {{ id: string, label: string, packageType: string }} metadata - The pack metadata.
 * @property {string} title - The pack title.
 * @property {Map<string, MockPackIndexEntry>} index - The index entry of each cached document, by id.
 * @property {Map<string, object>} folders - The Folder documents of the pack, by id.
 * @property {(id: string) => object | undefined} get - Read a cached document.
 * @property {(id: string) => boolean} has - Tell whether a document is cached.
 * @property {() => IterableIterator<object>} values - The cached documents.
 * @property {number} size - How many documents are cached.
 * @property {(id: string, document: object) => Map<string, object>} set - Cache a document and write its index entry;
 * a Folder goes into `folders` instead.
 * @property {(id: string) => boolean} delete - Uncache a document and drop its index entry.
 * @property {Function} indexDocument - Spy that writes the index entry of a document.
 * @property {Function} render - Spy for a render of the pack's window.
 * @property {Function} getDocuments - Spy that throws, since a read through it fills the whole cache.
 */

/**
 * Build a mock compendium pack. `set` and `delete` keep the index in step with the cache as Foundry's `set`
 * (which calls `indexDocument` and routes a Folder into `folders`) and `delete` (which drops the index entry) do.
 * @param {(implementation?: Function) => Function} fn - The mock-function factory (vi.fn).
 * @param {string} id - The pack id, for example 'world.mock-pack'.
 * @param {{ documentName: string, locked?: boolean, packageType?: string, folders?: Map<string, object> }} options -
 * The class of the pack's documents, its lock (when not given, locked unless the owning package is the world), the
 * type of the package that owns it and its Folder documents.
 * @returns {MockPack} The pack, empty until documents are set into it.
 */
export function createMockPack(fn, id, options) {
   /** @type {Map<string, object>} The cached documents by id. */
   const cache = new Map();
   /** @type {Map<string, MockPackIndexEntry>} The index entry of each cached document, by id. */
   const index = new Map();
   /** @type {Map<string, object>} The Folder documents of the pack, by id. */
   const folders = options.folders ?? new Map();
   /** @type {MockPack} The pack, read by its own `set` for `indexDocument`. */
   const pack = {
      collection: id,
      documentName: options.documentName,
      // Foundry's `CompendiumCollection#locked` falls back to whether the owning package is not the world.
      locked: options.locked ?? (options.packageType ?? 'world') !== 'world',
      metadata: {
         id,
         label: id,
         packageType: options.packageType ?? 'world',
      },
      title: id,
      index,
      folders,
      get: (documentId) => cache.get(documentId),
      has: (documentId) => cache.has(documentId),
      values: () => cache.values(),
      get size() {
         return cache.size;
      },
      set(documentId, document) {
         if (document.documentName === 'Folder') {
            return folders.set(documentId, document);
         }
         pack.indexDocument(document);
         return cache.set(documentId, document);
      },
      delete(documentId) {
         index.delete(documentId);
         return cache.delete(documentId);
      },
      indexDocument: fn((document) => {
         index.set(document.id, {
            _id: document.id,
            name: document._source.name,
            uuid: document.uuid,
         });
      }),
      render: fn(),
      getDocuments: fn(async () => {
         throw new Error('getDocuments fills the pack cache');
      }),
   };
   return pack;
}
