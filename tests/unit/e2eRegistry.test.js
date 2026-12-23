// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import config from '../../playwright.config.mjs';
import { checkDataFolderListing } from '../e2e/dataFolderGuard.js';
import globalSetup from '../e2e/global-setup.js';
import globalTeardown from '../e2e/global-teardown.js';
import {
   HEARTBEAT_FRESH_MS,
   HEARTBEAT_INTERVAL_MS,
   isRunAlive,
   lastSignOfLife,
   readHeartbeat,
   startHeartbeat,
} from '../e2e/heartbeat.js';
import { e2eLog } from '../e2e/log.js';
import { finalizeRegistry, finishRun, refuseLiveRun, restorePendingRegistry } from '../e2e/registry.js';
import {
   ALLOWED_DOCUMENT_NAMES,
   assertSettled,
   censusPrefixed,
   entryKind,
   entryProblem,
   listChangedDocuments,
   recordDocument,
   recordProblem,
   settingsSkip,
   settleRegistry,
   sweepUnrecorded,
   teardownRecorded,
} from '../e2e/registryCore.js';
import { E2E_PREFIX, E2E_SETTING_KEY_PREFIX, TEST_WORLD } from '../e2e/registryShared.js';
import { claimRunGm } from '../e2e/runGm.js';
import {
   compareSettings,
   differenceLine,
   endRun,
   isComparedSetting,
   readValidRunRecord,
   restoreCrashedRun,
   restoreSettings,
   runGmId,
   runRecordProblem,
   startRun,
   touchRun,
} from '../e2e/runRecord.js';

/**
 * @type {{ calls: string[], gateKeys: string[], fixtureKeys: string[] }} The names of the mocked e2e steps in call
 * order, and the keys the mocked gate and fixture readers return.
 */
const mocked = vi.hoisted(() => ({
   calls: [],
   gateKeys: [],
   fixtureKeys: [],
}));

/**
 * Build a mock that records its name in `mocked.calls` and returns what `result` gives.
 * @type {(name: string, result?: (...args: unknown[]) => unknown) => import('vitest').Mock}
 */
const named = vi.hoisted(() => (name, result = () => undefined) => vi.fn((...args) => {
   mocked.calls.push(name);
   return result(...args);
}));

/** @type {import('vitest').Mock} The heartbeat stop the mocked `beginRun` returns. */
const stopHeartbeat = vi.hoisted(() => vi.fn());

vi.mock('node:child_process', () => ({ execSync: named('execSync') }));
vi.mock('../e2e/gates.js', () => ({
   pendingGateSettingKeys: named('pendingGateSettingKeys', () => mocked.gateKeys),
   restorePendingGateRecord: named('restorePendingGateRecord', async () => {}),
}));
vi.mock('../e2e/pluginFixture.js', () => ({
   pendingFixtureSettingKeys: named('pendingFixtureSettingKeys', () => mocked.fixtureKeys),
   restorePendingFixtureRecord: named('restorePendingFixtureRecord', async () => {}),
}));
vi.mock('../e2e/pluginFixtureInstall.js', () => ({ installFixturePlugin: named('installFixturePlugin') }));
vi.mock('../e2e/dataFolderGuard.js', () => ({
   recordDataFolderListing: named('recordDataFolderListing'),
   checkDataFolderListing: named('checkDataFolderListing'),
   E2E_USER_DATA: 'MOCK_USER_DATA',
   DATA_LISTING_FILE: 'MOCK_LISTING_FILE',
}));
vi.mock('../e2e/log.js', () => ({ e2eLog: named('e2eLog') }));
vi.mock('../e2e/registry.js', () => ({
   restorePendingRegistry: named('restorePendingRegistry', async () => {}),
   restorePendingRun: named('restorePendingRun', async () => {}),
   ensureRunGm: named('ensureRunGm', async () => {}),
   refuseLiveRun: named('refuseLiveRun'),
   beginRun: named('beginRun', async () => stopHeartbeat),
   finalizeRegistry: named('finalizeRegistry', async () => {}),
   finishRun: named('finishRun', async () => {}),
}));

/** @type {string} The scratch directory of these tests; its files are overwritten, never deleted. */
const SCRATCH = path.resolve('test', 'tmp', 'e2e-registry-unit');

/** @type {string} The running-list file of the test now running. */
let file;

/** @type {Map<string, object>} The mock world documents by uuid. */
let documents;

/** @type {string[]} The uuids passed to a mock `delete`. */
let deleted;

/** @type {{ combats: object[], scenes: object[] }} The mock world state. */
let world;

/**
 * A `Map` of mock packs by collection id that iterates its values, as Foundry's `Collection` does
 * (`common/utils/collection.mjs`).
 * @extends {Map<string, object>}
 */
class MockPacks extends Map {
   /**
    * Iterate the packs, not the entries.
    * @returns {IterableIterator<object>} An iterator over the mock packs, in insertion order.
    */
   [Symbol.iterator]() {
      return this.values();
   }
}

/** @type {MockPacks} The mock compendium packs of `game.packs`. */
let packs;

/** @type {string} A `compendiumConfiguration` key of a pack no e2e run created; it must always survive. */
const UNRELATED_PACK_KEY = 'MOCK-module.pack';

/** @type {Record<string, object>} The mock value of the core setting `compendiumConfiguration`, keyed by pack id. */
let packConfiguration;

/** @type {import('vitest').Mock} The mock `game.settings.set`. */
let settingsSet;

/** @type {Array<Record<string, any>>} The mock users of `game.users` other than the signed-in one. */
let users;

/** @type {number} Counter that makes each test's file distinct. */
let serial = 0;

/**
 * Build a 16-character document id from a number.
 * @param {number} number - The counter placed in the id digits.
 * @returns {string} A 16-character alphanumeric id.
 */
function idOf(number) {
   return `MOCKDOC${String(number).padStart(9, '0')}`;
}

/**
 * Add a mock world document.
 * @param {string} documentName - The document class.
 * @param {number} number - The counter placed in the id digits.
 * @param {object} [overrides] - Fields replacing the defaults (`name`, `pack`, `parent`, `documentName`, `uuid`).
 * @returns {object} The mock document.
 */
function addDocument(documentName, number, overrides = {}) {
   /** @type {string} The document id. */
   const id = idOf(number);
   /** @type {string} The document uuid; an embedded or pack document passes its own. */
   const uuid = overrides.uuid ?? `${documentName}.${id}`;
   /** @type {Record<string, any>} The mock document. */
   const document = {
      id,
      uuid,
      documentName,
      name: `${E2E_PREFIX}doc ${number}`,
      pack: null,
      parent: null,
      delete: async () => {
         deleted.push(uuid);
         documents.delete(uuid);
      },
      ...overrides,
   };
   documents.set(uuid, document);
   return document;
}

/**
 * Add a mock embedded document under a parent, linked to it through `parent` as Foundry links one.
 * @param {Record<string, any>} parent - The mock parent document.
 * @param {string} documentName - The embedded document class.
 * @param {number} number - The counter placed in the id digits.
 * @param {object} [overrides] - Fields replacing the defaults (`name`).
 * @returns {Record<string, any>} The mock embedded document, `<parent uuid>.<documentName>.<id>`.
 */
function addEmbedded(parent, documentName, number, overrides = {}) {
   return addDocument(documentName, number, {
      uuid: `${parent.uuid}.${documentName}.${idOf(number)}`,
      parent,
      ...overrides,
   });
}

/**
 * Add a mock document inside a mock pack. Its `delete` throws while the pack is locked, as Foundry refuses a change to
 * a locked pack.
 * @param {Record<string, any>} pack - The mock pack from `addPack`.
 * @param {string} documentName - The document class.
 * @param {number} number - The counter placed in the id digits.
 * @param {object} [overrides] - Fields replacing the defaults (`name`).
 * @returns {Record<string, any>} The mock pack document, `Compendium.<pack id>.<documentName>.<id>`.
 */
function addPackDocument(pack, documentName, number, overrides = {}) {
   /** @type {Record<string, any>} The mock document. */
   const document = addDocument(documentName, number, {
      uuid: `Compendium.${pack.collection}.${documentName}.${idOf(number)}`,
      pack: pack.collection,
      ...overrides,
   });
   /** @type {() => Promise<void>} The plain mock delete. */
   const remove = document.delete;
   document.delete = async () => {
      if (pack.locked) {
         throw new Error(`MOCK pack ${pack.collection} is locked`);
      }
      await remove();
   };
   return document;
}

/**
 * Build the running-list entry that names a mock document by its uuid and leaf.
 * @param {Record<string, any>} document - The mock document.
 * @returns {object} An entry with the document's class, id and uuid, created by `unit`.
 */
function entryFor(document) {
   return {
      documentName: document.documentName,
      id: document.id,
      uuid: document.uuid,
      createdBy: 'unit',
   };
}

/**
 * Build an embedded entry under a mock Scene.
 * @param {string} documentName - The leaf class.
 * @returns {object} The entry `Scene.<id 1>.<documentName>.<id 2>`.
 */
function embedded(documentName) {
   return {
      documentName,
      id: idOf(2),
      uuid: `Scene.${idOf(1)}.${documentName}.${idOf(2)}`,
      createdBy: 'unit',
   };
}

/**
 * Build an embedded Item entry under a root of the given class.
 * @param {string} root - The root class.
 * @returns {object} The entry `<root>.<id 1>.Item.<id 2>`.
 */
function embeddedUnder(root) {
   return {
      ...embedded('Item'),
      uuid: `${root}.${idOf(1)}.Item.${idOf(2)}`,
   };
}

/**
 * Build a pack-document Item entry in the given pack.
 * @param {string} packPrefix - `Compendium.<package>.<pack>`.
 * @returns {object} The entry `<packPrefix>.Item.<id 1>`.
 */
function packDocIn(packPrefix) {
   return {
      documentName: 'Item',
      id: idOf(1),
      uuid: `${packPrefix}.Item.${idOf(1)}`,
      createdBy: 'unit',
   };
}

/**
 * Build an embedded entry with a long chain of Items under an Actor.
 * @param {number} depth - The number of `.Item.<id>` parts after `Actor.<id>`.
 * @returns {object} The entry, its leaf the last Item.
 */
function longChain(depth) {
   /** @type {string[]} The `Item.<id>` parts. */
   const items = Array.from({ length: depth }, (_, index) => `Item.${idOf(index + 2)}`);
   return {
      documentName: 'Item',
      id: idOf(depth + 1),
      uuid: [
         `Actor.${idOf(1)}`,
         ...items,
      ].join('.'),
      createdBy: 'unit',
   };
}

/**
 * Build a valid running-list entry for a mock document.
 * @param {string} documentName - The document class.
 * @param {number} number - The counter placed in the id digits.
 * @returns {object} The running-list entry that names the mock document.
 */
function entryOf(documentName, number) {
   return {
      documentName,
      id: idOf(number),
      uuid: `${documentName}.${idOf(number)}`,
      createdBy: 'unit',
   };
}

/**
 * Add a mock compendium pack. Its `deleteCompendium` records the id in `deleted` and removes the pack but not its
 * `compendiumConfiguration` key; its `configure` applies the given configuration and, as Foundry's does
 * (`client/documents/collections/compendium-collection.mjs`), writes it under the pack id in that setting.
 * @param {string} name - The pack name; the id is `world.<name>`.
 * @param {object} [overrides] - Fields replacing the defaults (`title`, `metadata`, `locked`).
 * @returns {Record<string, any>} The mock pack.
 */
function addPack(name, overrides = {}) {
   /** @type {string} The pack collection id. */
   const collection = `world.${name}`;
   /** @type {Record<string, any>} The mock pack. */
   const pack = {
      collection,
      title: `${E2E_PREFIX}pack ${name}`,
      metadata: { packageType: 'world' },
      locked: false,
      ...overrides,
   };
   pack.configure = vi.fn(async (configuration) => {
      Object.assign(pack, configuration);
      await game.settings.set('core', 'compendiumConfiguration', {
         ...packConfiguration,
         [collection]: {
            ...packConfiguration[collection],
            ...configuration,
         },
      });
   });
   pack.deleteCompendium = vi.fn(async () => {
      deleted.push(collection);
      packs.delete(collection);
   });
   packs.set(collection, pack);
   return pack;
}

/**
 * Build a valid running-list entry for a mock pack.
 * @param {string} name - The pack name; the id is `world.<name>`.
 * @returns {object} The running-list entry that names the mock pack.
 */
function packEntryOf(name) {
   return {
      documentName: 'Compendium',
      id: `world.${name}`,
      uuid: `Compendium.world.${name}`,
      createdBy: 'unit',
   };
}

/**
 * Write a running list straight to the file.
 * @param {object} record - The running-list content to write as JSON.
 * @returns {void}
 */
function writeRaw(record) {
   fs.mkdirSync(SCRATCH, { recursive: true });
   fs.writeFileSync(file, JSON.stringify(record));
}

/**
 * Build a pending record of the test world.
 * @param {object[]} entries - The documents the record lists as created.
 * @returns {object} The record.
 */
function pendingOf(entries) {
   return {
      pending: true,
      world: TEST_WORLD,
      entries,
   };
}

/**
 * Build a mock user whose `assignHotbarMacro` is a `vi.fn`.
 * @param {string} id - The 16-character document id of the mock user.
 * @param {string} name - The name the hotbar lines print and the e2e prefix check reads.
 * @param {Record<string, string>} hotbar - The macro id in each hotbar slot.
 * @returns {Record<string, any>} The mock user.
 */
function userOf(id, name, hotbar) {
   return {
      id,
      name,
      hotbar,
      assignHotbarMacro: vi.fn(async () => {}),
   };
}

/**
 * Add a mock chat message with no flavor. Its `author` is null when no mock user has the id, as Foundry gives for a
 * deleted user.
 * @param {string} id - The id the sweep passes to `ChatMessage.deleteDocuments`.
 * @param {number} timestamp - The page-clock stamp, in ms since the epoch.
 * @param {string} [authorId] - The stored author id.
 * @returns {Record<string, any>} The mock message.
 */
function addMessage(id, timestamp, authorId = U) {
   return addDocument('ChatMessage', 0, {
      id,
      uuid: `ChatMessage.${id}`,
      name: undefined,
      timestamp,
      author: users.find((user) => user.id === authorId) ?? null,
      _source: { author: authorId },
   });
}

/**
 * Name a run file no test writes, for a settle that must find no run.
 * @returns {string} A path under the scratch root, distinct for each test.
 */
function absentRunFile() {
   return path.join(SCRATCH, `run-absent-${serial}.json`);
}

/**
 * Name the running list and an absent run file for a teardown or sweep in the test now running, so the suite's real
 * files are never read.
 * @returns {{ file: string, runFile: string }} The running-list file and the run file.
 */
function ownFiles() {
   return {
      file,
      runFile: absentRunFile(),
   };
}

/** @type {{ evaluate: (fn: Function, arg?: unknown) => Promise<unknown> }} A page whose evaluate runs in place. */
const page = { evaluate: async (fn, arg) => fn(arg) };

beforeEach(() => {
   serial += 1;
   mocked.calls.length = 0;
   mocked.gateKeys = [];
   mocked.fixtureKeys = [];
   file = path.join(SCRATCH, `case-${serial}.json`);
   writeRaw({
      pending: false,
      world: TEST_WORLD,
      entries: [],
   });
   documents = new Map();
   deleted = [];
   world = {
      combats: [],
      scenes: [],
   };
   packs = new MockPacks();
   packConfiguration = { [UNRELATED_PACK_KEY]: { folder: null } };
   users = [];
   settingsSet = vi.fn(async (namespace, key, value) => {
      if (namespace === 'core' && key === 'compendiumConfiguration') {
         packConfiguration = value;
      }
   });
   globalThis.game = {
      world: { id: TEST_WORLD },
      packs,
      settings: {
         get: (namespace, key) => (namespace === 'core' && key === 'compendiumConfiguration' ? packConfiguration : {}),
         set: settingsSet,
         settings: new Map(),
      },
      get combats() {
         return world.combats;
      },
      get scenes() {
         return world.scenes;
      },
      actors: { has: (id) => documents.has(`Actor.${id}`) },
      macros: { has: (id) => documents.has(`Macro.${id}`) },
      get messages() {
         return game.collections.get('ChatMessage');
      },
      user: userOf(idOf(900), 'MOCK GM', {}),
      users: {
         get: (id) => users.find((user) => user.id === id),
         [Symbol.iterator]: () => users[Symbol.iterator](),
      },
      collections: {
         get: (documentName) => [...documents.values()].filter((document) => document.documentName === documentName),
      },
   };
   globalThis.fromUuid = async (uuid) => documents.get(uuid) ?? null;
   globalThis.ChatMessage = {
      deleteDocuments: vi.fn(async (ids) => {
         for (const id of ids) {
            documents.delete(`ChatMessage.${id}`);
         }
      }),
   };
   globalThis.CONST = {
      USER_ROLES: {
         ASSISTANT: 3,
         GAMEMASTER: 4,
      },
   };
});

afterEach(() => {
   delete globalThis.game;
   delete globalThis.fromUuid;
   delete globalThis.ChatMessage;
   delete globalThis.CONST;
   delete globalThis.User;
});

describe('entryProblem and recordProblem', () => {
   it('accepts a well-formed entry of every allowed type', () => {
      for (const documentName of ALLOWED_DOCUMENT_NAMES) {
         /** @type {object} A well-formed entry of this type; a pack is named by its collection id. */
         const entry = documentName === 'Compendium' ? packEntryOf('wiretap-e2e-1') : entryOf(documentName, 1);
         expect(entryProblem(entry), documentName).toBeNull();
      }
   });

   it('accepts a well-formed pack entry and refuses a pack id on another type', () => {
      expect(entryProblem({
         documentName: 'Compendium',
         id: 'world.wiretap-e2e-1',
         uuid: 'Compendium.world.wiretap-e2e-1',
         createdBy: 'unit',
      })).toBeNull();
      expect(entryProblem(packEntryOf('a_B-9'))).toBeNull();
      for (const id of [
         'system.pack',
         'world.',
         'world.a b',
         `world.${'a'.repeat(65)}`,
      ]) {
         expect(entryProblem({
            ...packEntryOf('x'),
            id,
            uuid: `Compendium.${id}`,
         }), id).toMatch(/pack id/);
      }
      expect(entryProblem({
         ...packEntryOf('x'),
         id: idOf(1),
         uuid: `Compendium.${idOf(1)}`,
      })).toMatch(/is not a world, embedded or pack document uuid/);
      expect(entryProblem(packEntryOf('a'.repeat(64)))).toBeNull();
      for (const uuid of [
         'world.x',
         'Compendium.world.y',
         'Actor.world.x',
         'Compendium.world.x.Actor.MOCKDOC000000001',
      ]) {
         expect(entryProblem({
            ...packEntryOf('x'),
            uuid,
         }), uuid).toMatch(/uuid/);
      }
      expect(entryProblem({
         documentName: 'Actor',
         id: 'world.x',
         uuid: 'Actor.world.x',
         createdBy: 'unit',
      })).toMatch(/is not a world, embedded or pack document uuid/);
   });

   it.each([
      [
         'a uuid in a module pack',
         {
            ...entryOf('Actor', 1),
            uuid: `Compendium.mockmodule.pack.Actor.${idOf(1)}`,
         },
         /not in a world pack/,
      ],
      [
         'a type that is not allowed',
         {
            ...entryOf('Actor', 1),
            documentName: 'Adventure',
            uuid: `Adventure.${idOf(1)}`,
         },
         /allowed/,
      ],
      [
         'a FogExploration',
         {
            ...entryOf('Actor', 1),
            documentName: 'FogExploration',
            uuid: `FogExploration.${idOf(1)}`,
         },
         /allowed/,
      ],
      [
         'an id of the wrong shape',
         {
            ...entryOf('Actor', 1),
            id: 'short',
            uuid: 'Actor.short',
         },
         /16-character/,
      ],
      [
         'a uuid of another id',
         {
            ...entryOf('Actor', 1),
            uuid: `Actor.${idOf(2)}`,
         },
         /uuid/,
      ],
      [
         'a uuid of another type',
         {
            ...entryOf('Actor', 1),
            uuid: `Item.${idOf(1)}`,
         },
         /uuid/,
      ],
      [
         'an embedded uuid',
         {
            ...entryOf('Actor', 1),
            uuid: `Actor.${idOf(1)}.Item.${idOf(2)}`,
         },
         /uuid/,
      ],
      [
         'a createdBy that is not text',
         {
            ...entryOf('Actor', 1),
            createdBy: 5,
         },
         /createdBy/,
      ],
      [
         'null',
         null,
         /object/,
      ],
      [
         'a list',
         [],
         /object/,
      ],
   ])('refuses %s', (label, entry, reason) => {
      expect(entryProblem(entry)).toMatch(reason);
   });

   it('refuses a record of another world, a non-list of entries and a bad entry', () => {
      expect(
         recordProblem(
            {
               ...pendingOf([]),
               world: 'other-world',
            },
            TEST_WORLD,
         ),
      ).toMatch(/world/);
      expect(
         recordProblem(
            {
               ...pendingOf([]),
               entries: {},
            },
            TEST_WORLD,
         ),
      ).toMatch(/entries/);
      expect(
         recordProblem(
            {
               ...pendingOf([]),
               pending: 'yes',
            },
            TEST_WORLD,
         ),
      ).toMatch(/pending/);
      expect(recordProblem(pendingOf([{}]), TEST_WORLD)).toMatch(/is not a world, embedded or pack document uuid/);
      expect(recordProblem(pendingOf([entryOf('Actor', 1)]), TEST_WORLD)).toBeNull();
   });
});

describe('embedded and pack-document entries', () => {
   it('tells the three entry kinds apart by the uuid alone', () => {
      expect(entryKind(`Actor.${idOf(1)}`)).toBe('world');
      expect(entryKind('Compendium.world.pk')).toBe('world');
      expect(entryKind(`Scene.${idOf(1)}.Token.${idOf(2)}`)).toBe('embedded');
      expect(entryKind(`Compendium.world.pk.Item.${idOf(1)}`)).toBe('packDocument');
      expect(entryKind(`Actor.${idOf(1)}.Item`)).toBeNull();
   });

   it('accepts embedded and pack-document entries whose leaf is the entry', () => {
      expect(entryProblem(embedded('Token'))).toBeNull();
      expect(entryProblem({
         documentName: 'ActiveEffect',
         id: idOf(3),
         uuid: `Actor.${idOf(1)}.Item.${idOf(2)}.ActiveEffect.${idOf(3)}`,
         createdBy: 'unit',
      })).toBeNull();
      expect(entryProblem(packDocIn('Compendium.world.pk'))).toBeNull();
   });

   it('refuses a leaf that disagrees, a bad root, a foreign pack, a bad pack name and an over-long uuid', () => {
      expect(entryProblem({
         ...embedded('Token'),
         documentName: 'Item',
      })).toMatch(/last document/);
      expect(entryProblem({
         ...embedded('Token'),
         id: idOf(9),
      })).toMatch(/last document/);
      expect(entryProblem(embeddedUnder('Folder'))).toMatch(/root 'Folder'/);
      expect(entryProblem(embeddedUnder('Adventure'))).toMatch(/root 'Adventure'/);
      expect(entryProblem(packDocIn('Compendium.system.x'))).toBe('a pack document entry is not in a world pack');
      expect(entryProblem(packDocIn('Compendium.world.bad name!'))).toMatch(/is not a world pack id/);
      expect(entryProblem(longChain(15))).toMatch(/longer than 300 characters/);
      expect(entryProblem({
         ...embedded('Item'),
         uuid: `Compendium.${idOf(1)}.Item.${idOf(2)}`,
      })).not.toBeNull();
   });

   it('deletes a recorded embedded document and leaves its unrecorded parent', async () => {
      const actor = addDocument('Actor', 1);
      const item = addEmbedded(actor, 'Item', 2);
      writeRaw(pendingOf([entryFor(item)]));
      await teardownRecorded(page, ownFiles());
      expect(deleted).toEqual([`Actor.${idOf(1)}.Item.${idOf(2)}`]);
      expect(documents.has(`Actor.${idOf(1)}`)).toBe(true);
   });

   it('refuses an unprefixed embedded document and one whose root is in a pack, deleting nothing', async () => {
      const unprefixed = addEmbedded(addDocument('Actor', 1), 'Item', 2, { name: 'MOCK unprefixed item' });
      writeRaw(pendingOf([entryFor(unprefixed)]));
      await expect(teardownRecorded(page, ownFiles())).rejects.toThrow(/not named with the e2e prefix/);
      const inPack = addEmbedded(addDocument('Actor', 3, { pack: 'world.pk' }), 'Item', 4);
      writeRaw(pendingOf([entryFor(inPack)]));
      await expect(teardownRecorded(page, ownFiles())).rejects.toThrow(/in a compendium/);
      expect(deleted).toEqual([]);
   });

   it('deletes a document in a locked world pack and leaves the pack locked', async () => {
      const pack = addPack('pk', { locked: true });
      const leaf = addPackDocument(pack, 'Item', 1);
      writeRaw(pendingOf([entryFor(leaf)]));
      await teardownRecorded(page, ownFiles());
      expect(pack.configure.mock.calls).toEqual([
         [{ locked: false }],
         [{ locked: true }],
      ]);
      expect(pack.locked).toBe(true);
      expect(deleted).toContain(leaf.uuid);
   });

   it('refuses a document in a module pack, deleting nothing', async () => {
      const pack = addPack('pk', { metadata: { packageType: 'module' } });
      const leaf = addPackDocument(pack, 'Item', 1);
      writeRaw(pendingOf([entryFor(leaf)]));
      await expect(teardownRecorded(page, ownFiles())).rejects.toThrow(/not in a world pack/);
      expect(deleted).toEqual([]);
   });

   it('re-locks a world pack when the delete inside it throws', async () => {
      const pack = addPack('pk', { locked: true });
      const leaf = addPackDocument(pack, 'Item', 1);
      leaf.delete = vi.fn(async () => {
         throw new Error('MOCK refusal');
      });
      writeRaw(pendingOf([entryFor(leaf)]));
      await expect(teardownRecorded(page, ownFiles())).rejects.toThrow(/MOCK refusal/);
      expect(pack.configure.mock.calls.at(-1)).toEqual([{ locked: true }]);
      expect(pack.locked).toBe(true);
   });

   it('skips an entry whose recorded parent went first', async () => {
      addDocument('Actor', 1);
      writeRaw(pendingOf([
         entryOf('Actor', 1),
         {
            documentName: 'Item',
            id: idOf(2),
            uuid: `Actor.${idOf(1)}.Item.${idOf(2)}`,
            createdBy: 'unit',
         },
      ]));
      await teardownRecorded(page, ownFiles());
      expect(deleted).toEqual([`Actor.${idOf(1)}`]);
   });

   it('deletes embedded and pack-document entries before world entries, the later-recorded first', async () => {
      const worldActor = addDocument('Actor', 1);
      const embeddedItem = addEmbedded(addDocument('Actor', 2), 'Item', 3);
      const packItem = addPackDocument(addPack('pk'), 'Item', 4);
      writeRaw(pendingOf([
         entryFor(worldActor),
         entryFor(embeddedItem),
         entryFor(packItem),
      ]));
      await teardownRecorded(page, ownFiles());
      expect(deleted).toEqual([
         packItem.uuid,
         embeddedItem.uuid,
         worldActor.uuid,
      ]);
   });
});

describe('recordDocument', () => {
   it('records a valid entry and accumulates entries of the same world', async () => {
      await recordDocument(page, entryOf('Actor', 1), { file });
      await recordDocument(page, entryOf('Item', 2), { file });
      const record = JSON.parse(fs.readFileSync(file, 'utf8'));
      expect(record.pending).toBe(true);
      expect(record.entries.map((entry) => entry.uuid)).toEqual([
         `Actor.${idOf(1)}`,
         `Item.${idOf(2)}`,
      ]);
   });

   it('refuses an entry the teardown would refuse, and records nothing', async () => {
      const entry = {
         ...entryOf('Actor', 1),
         uuid: `Compendium.mockmodule.pack.Actor.${idOf(1)}`,
      };
      await expect(recordDocument(page, entry, { file })).rejects.toThrow(/refuses to record/);
      expect(JSON.parse(fs.readFileSync(file, 'utf8')).pending).toBe(false);
   });

   it('refuses to record in a world other than the test world', async () => {
      globalThis.game.world.id = 'live-campaign';
      await expect(recordDocument(page, entryOf('Actor', 1), { file })).rejects.toThrow(/only runs in/);
   });
});

describe('teardownRecorded', () => {
   it('deletes the recorded documents through document.delete and marks the record done', async () => {
      addDocument('Actor', 1);
      addDocument('Item', 2);
      writeRaw(pendingOf([
         entryOf('Actor', 1),
         entryOf('Item', 2),
      ]));
      await teardownRecorded(page, ownFiles());
      expect(deleted.sort()).toEqual([
         `Actor.${idOf(1)}`,
         `Item.${idOf(2)}`,
      ]);
      expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({
         pending: false,
         world: TEST_WORLD,
         entries: [],
      });
   });

   it('deletes a Folder after the documents it holds', async () => {
      addDocument('Folder', 1);
      addDocument('Actor', 2);
      writeRaw(pendingOf([
         entryOf('Folder', 1),
         entryOf('Actor', 2),
      ]));
      await teardownRecorded(page, ownFiles());
      expect(deleted).toEqual([
         `Actor.${idOf(2)}`,
         `Folder.${idOf(1)}`,
      ]);
   });

   it('skips a recorded document that no longer exists', async () => {
      writeRaw(pendingOf([entryOf('Actor', 1)]));
      await teardownRecorded(page, ownFiles());
      expect(deleted).toEqual([]);
      expect(JSON.parse(fs.readFileSync(file, 'utf8')).pending).toBe(false);
   });

   it('does nothing when nothing is pending or no file exists', async () => {
      addDocument('Actor', 1);
      await teardownRecorded(page, ownFiles());
      await teardownRecorded(page, {
         ...ownFiles(),
         file: path.join(SCRATCH, 'never-written.json'),
      });
      expect(deleted).toEqual([]);
   });

   it('throws for a record with a compendium uuid and deletes nothing', async () => {
      addDocument('Actor', 1);
      writeRaw(pendingOf([
         entryOf('Actor', 1),
         {
            ...entryOf('Actor', 2),
            uuid: `Compendium.mockmodule.pack.Actor.${idOf(2)}`,
         },
      ]));
      await expect(teardownRecorded(page, ownFiles())).rejects.toThrow(/not in a world pack/);
      expect(deleted).toEqual([]);
      expect(JSON.parse(fs.readFileSync(file, 'utf8')).pending).toBe(true);
   });

   it('throws for a record with a document type that is not allowed and deletes nothing', async () => {
      addDocument('Actor', 1);
      writeRaw(pendingOf([
         entryOf('Actor', 1),
         {
            ...entryOf('Actor', 2),
            documentName: 'Adventure',
            uuid: `Adventure.${idOf(2)}`,
         },
      ]));
      await expect(teardownRecorded(page, ownFiles())).rejects.toThrow(/allowed/);
      expect(deleted).toEqual([]);
   });

   it('throws for a record of another world and deletes nothing', async () => {
      addDocument('Actor', 1);
      writeRaw({
         ...pendingOf([entryOf('Actor', 1)]),
         world: 'live-campaign',
      });
      await expect(teardownRecorded(page, ownFiles())).rejects.toThrow(/belongs to world 'live-campaign'/);
      expect(deleted).toEqual([]);
   });

   it('throws when the page is in another world than the test world', async () => {
      addDocument('Actor', 1);
      writeRaw(pendingOf([entryOf('Actor', 1)]));
      globalThis.game.world.id = 'live-campaign';
      await expect(teardownRecorded(page, ownFiles())).rejects.toThrow(/only runs in/);
      expect(deleted).toEqual([]);
   });

   it('throws for a record that is not valid JSON', async () => {
      fs.writeFileSync(file, '{ not json');
      await expect(teardownRecorded(page, ownFiles())).rejects.toThrow(/not valid JSON/);
   });

   it('refuses a document whose type differs from the recorded one, and deletes nothing', async () => {
      addDocument('Actor', 1);
      addDocument('Actor', 2, { documentName: 'Item' });
      writeRaw(pendingOf([
         entryOf('Actor', 1),
         entryOf('Actor', 2),
      ]));
      await expect(teardownRecorded(page, ownFiles())).rejects.toThrow(/resolves to a Item, not a Actor/);
      expect(deleted).toEqual([]);
   });

   it('refuses a document without the e2e prefix, and deletes nothing', async () => {
      addDocument('Actor', 1);
      addDocument('Actor', 2, { name: 'MOCK_player_character' });
      writeRaw(pendingOf([
         entryOf('Actor', 1),
         entryOf('Actor', 2),
      ]));
      await expect(teardownRecorded(page, ownFiles())).rejects.toThrow(/not named with the e2e prefix/);
      expect(deleted).toEqual([]);
   });

   it('refuses a document in a compendium pack, and deletes nothing', async () => {
      addDocument('Actor', 1, { pack: 'world.monsters' });
      writeRaw(pendingOf([entryOf('Actor', 1)]));
      await expect(teardownRecorded(page, ownFiles())).rejects.toThrow(/in a compendium/);
      expect(deleted).toEqual([]);
   });

   it('refuses an embedded document, and deletes nothing', async () => {
      addDocument('Item', 1, { parent: { id: 'MOCKPARENT' } });
      writeRaw(pendingOf([entryOf('Item', 1)]));
      await expect(teardownRecorded(page, ownFiles())).rejects.toThrow(/not a world document/);
      expect(deleted).toEqual([]);
   });
});

describe('identity rules and deletion order', () => {
   it('deletes the types that point at others before the ones they point at, and Folders last', async () => {
      addDocument('Folder', 1);
      addDocument('Actor', 2);
      addDocument('Scene', 3);
      addDocument('Combat', 4);
      addDocument('ChatMessage', 5, {
         name: undefined,
         flavor: `${E2E_PREFIX}msg`,
      });
      addDocument('Setting', 6, {
         name: undefined,
         key: `${E2E_SETTING_KEY_PREFIX}one`,
      });
      writeRaw(pendingOf([
         entryOf('Folder', 1),
         entryOf('Actor', 2),
         entryOf('Scene', 3),
         entryOf('Combat', 4),
         entryOf('ChatMessage', 5),
         entryOf('Setting', 6),
      ]));
      await teardownRecorded(page, ownFiles());
      expect(deleted).toEqual([
         `ChatMessage.${idOf(5)}`,
         `Combat.${idOf(4)}`,
         `Setting.${idOf(6)}`,
         `Scene.${idOf(3)}`,
         `Actor.${idOf(2)}`,
         `Folder.${idOf(1)}`,
      ]);
   });

   it('judges a chat message by its flavor and a setting by its key, never by name', async () => {
      addDocument('ChatMessage', 1, {
         name: `${E2E_PREFIX}in the name only`,
         flavor: 'a real message',
      });
      addDocument('Setting', 2, {
         name: `${E2E_PREFIX}in the name only`,
         key: 'core.time',
      });
      addDocument('ChatMessage', 3, {
         name: undefined,
         flavor: `${E2E_PREFIX}mine`,
      });
      addDocument('Setting', 4, {
         name: undefined,
         key: `${E2E_SETTING_KEY_PREFIX}mine`,
      });
      expect((await sweepUnrecorded(page, ownFiles())).sort()).toEqual([
         `ChatMessage ${E2E_PREFIX}mine`,
         `Setting ${E2E_SETTING_KEY_PREFIX}mine`,
      ]);
      expect([...documents.keys()].sort()).toEqual([
         `ChatMessage.${idOf(1)}`,
         `Setting.${idOf(2)}`,
      ]);
      writeRaw(pendingOf([entryOf('ChatMessage', 1)]));
      await expect(teardownRecorded(page, ownFiles())).rejects.toThrow(/not named with the e2e prefix/);
      writeRaw(pendingOf([entryOf('Setting', 2)]));
      await expect(teardownRecorded(page, ownFiles())).rejects.toThrow(/not named with the e2e prefix/);
      expect(deleted).toHaveLength(2);
   });

   it('counts a prefixed chat message and setting as leftovers', async () => {
      addDocument('ChatMessage', 1, {
         name: undefined,
         flavor: `${E2E_PREFIX}left`,
      });
      addDocument('Setting', 2, {
         name: undefined,
         key: `${E2E_SETTING_KEY_PREFIX}left`,
      });
      expect((await censusPrefixed(page, { runFile: absentRunFile() })).sort()).toEqual([
         `ChatMessage ${E2E_PREFIX}left`,
         `Setting ${E2E_SETTING_KEY_PREFIX}left`,
      ]);
   });

   it('never deletes the signed-in user or a game master, recorded or swept', async () => {
      globalThis.game.user = { id: idOf(1) };
      addDocument('User', 1, {
         isGM: true,
         role: 4,
      });
      addDocument('User', 2, {
         isGM: true,
         role: 4,
      });
      addDocument('User', 3, {
         isGM: false,
         role: 1,
      });
      writeRaw(pendingOf([entryOf('User', 1)]));
      await expect(teardownRecorded(page, ownFiles())).rejects.toThrow(/signed-in user or a game master/);
      writeRaw(pendingOf([entryOf('User', 2)]));
      await expect(teardownRecorded(page, ownFiles())).rejects.toThrow(/signed-in user or a game master/);
      await expect(sweepUnrecorded(page, ownFiles())).rejects.toThrow(/refuses to delete: User/);
      // Nothing is deleted, not even the account that is neither the signed-in user nor a game master.
      expect(deleted).toEqual([]);
      expect(documents.size).toBe(3);
   });
});

describe('safety of the record, the sweep and the world guard', () => {
   it('refuses to record over a corrupt, foreign or invalid earlier record and keeps it as it was', async () => {
      for (const content of [
         '{ not json',
         JSON.stringify({
            pending: true,
            world: 'test-other',
            entries: [entryOf('Actor', 1)],
         }),
         JSON.stringify({
            pending: true,
            world: TEST_WORLD,
            entries: [{ documentName: 'Adventure' }],
         }),
      ]) {
         fs.writeFileSync(file, content);
         await expect(recordDocument(page, entryOf('Actor', 2), { file })).rejects.toThrow();
         expect(fs.readFileSync(file, 'utf8')).toBe(content);
      }
   });

   it('refuses to write a record of more than 1,000 entries', async () => {
      /** @type {object[]} A running list at the entry limit. */
      const entries = Array.from({ length: 1000 }, (_, index) => entryOf('Actor', index + 1));
      writeRaw(pendingOf(entries));
      /** @type {string} The running list as written before the refused call. */
      const before = fs.readFileSync(file, 'utf8');
      await expect(recordDocument(page, entryOf('Actor', 5000), { file })).rejects.toThrow(/1000/);
      expect(fs.readFileSync(file, 'utf8')).toBe(before);
   });

   it('re-tests the identity of each document right before deleting it', async () => {
      /** @type {Record<string, any>} The document that is renamed between the inspection and the delete. */
      const actor = addDocument('Actor', 1);
      addDocument('Actor', 2);
      writeRaw(pendingOf([
         entryOf('Actor', 1),
         entryOf('Actor', 2),
      ]));
      /** @type {number} The evaluate calls made so far. */
      let calls = 0;
      /** @type {{ evaluate: (fn: Function, arg?: unknown) => Promise<unknown> }} A page that renames the document. */
      const racing = {
         evaluate: async (fn, arg) => {
            calls += 1;
            // The inspection (call 2, after the world check) passed; the document is renamed before the delete runs.
            if (calls === 3) {
               actor.name = 'A real character';
            }
            return fn(arg);
         },
      };
      await expect(teardownRecorded(racing, ownFiles())).rejects.toThrow(/is not named with the e2e prefix\./);
      expect(deleted).not.toContain(`Actor.${idOf(1)}`);
   });

   it('deletes nothing in a sweep that finds a violation, even for documents that are safe', async () => {
      addDocument('Actor', 1);
      addDocument('Item', 2, { pack: 'world.items' });
      await expect(sweepUnrecorded(page, ownFiles())).rejects.toThrow(/refuses to delete/);
      expect(deleted).toEqual([]);
   });

   it('refuses a world whose id does not start with test- unless it is named by the environment', async () => {
      /** @type {string | undefined} The environment value to restore. */
      const previous = process.env.WIRETAP_E2E_ALLOW_WORLD;
      globalThis.game.world.id = 'live-campaign';
      try {
         delete process.env.WIRETAP_E2E_ALLOW_WORLD;
         await expect(sweepUnrecorded(page, {
            ...ownFiles(),
            world: 'live-campaign',
         })).rejects.toThrow(/test-/);
         process.env.WIRETAP_E2E_ALLOW_WORLD = 'another-world';
         await expect(sweepUnrecorded(page, {
            ...ownFiles(),
            world: 'live-campaign',
         })).rejects.toThrow(/test-/);
         process.env.WIRETAP_E2E_ALLOW_WORLD = 'live-campaign';
         await expect(sweepUnrecorded(page, {
            ...ownFiles(),
            world: 'live-campaign',
         })).resolves.toEqual([]);
         globalThis.game.world.id = 'test-spare';
         delete process.env.WIRETAP_E2E_ALLOW_WORLD;
         await expect(sweepUnrecorded(page, {
            ...ownFiles(),
            world: 'test-spare',
         })).resolves.toEqual([]);
      } finally {
         if (previous === undefined) {
            delete process.env.WIRETAP_E2E_ALLOW_WORLD;
         } else {
            process.env.WIRETAP_E2E_ALLOW_WORLD = previous;
         }
      }
   });

   it('matches the setting key prefix at the start and with the same case only', async () => {
      addDocument('Setting', 1, {
         name: undefined,
         key: `core.${E2E_SETTING_KEY_PREFIX}mid`,
      });
      addDocument('Setting', 2, {
         name: undefined,
         key: E2E_SETTING_KEY_PREFIX.toUpperCase() + 'upper',
      });
      addDocument('Setting', 3, {
         name: undefined,
         key: `${E2E_SETTING_KEY_PREFIX}real`,
      });
      expect(await sweepUnrecorded(page, ownFiles())).toEqual([`Setting ${E2E_SETTING_KEY_PREFIX}real`]);
      expect(documents.size).toBe(2);
      writeRaw(pendingOf([entryOf('Setting', 1)]));
      await expect(teardownRecorded(page, ownFiles())).rejects.toThrow(/not named with the e2e prefix/);
      writeRaw(pendingOf([entryOf('Setting', 2)]));
      await expect(teardownRecorded(page, ownFiles())).rejects.toThrow(/not named with the e2e prefix/);
   });

   it('tears down a recorded prefixed Assistant user', async () => {
      globalThis.game.user = { id: idOf(9) };
      addDocument('User', 1, {
         isGM: true,
         role: 3,
      });
      writeRaw(pendingOf([entryOf('User', 1)]));
      await teardownRecorded(page, ownFiles());
      expect(deleted).toEqual([`User.${idOf(1)}`]);
      expect(documents.size).toBe(0);
   });

   it('reports an unrecorded prefixed Assistant user and deletes nothing', async () => {
      globalThis.game.user = { id: idOf(9) };
      addDocument('User', 2, {
         isGM: true,
         role: 3,
      });
      // An Assistant holds game-master powers, so the sweep reports it like a Gamemaster and leaves it in place.
      await expect(sweepUnrecorded(page, ownFiles())).rejects.toThrow(/refuses to delete: User/);
      expect(deleted).toEqual([]);
      expect(documents.size).toBe(1);
   });

   it('still sweeps an unrecorded prefixed Player user', async () => {
      globalThis.game.user = { id: idOf(9) };
      addDocument('User', 3, {
         isGM: false,
         role: 1,
      });
      expect(await sweepUnrecorded(page, ownFiles())).toEqual([`User ${E2E_PREFIX}doc 3`]);
      expect(documents.size).toBe(0);
   });

   it('refuses a prefixed signed-in Assistant user, recorded or swept', async () => {
      globalThis.game.user = { id: idOf(1) };
      addDocument('User', 1, {
         isGM: true,
         role: 3,
      });
      writeRaw(pendingOf([entryOf('User', 1)]));
      await expect(teardownRecorded(page, ownFiles())).rejects.toThrow(/signed-in user or a game master/);
      await expect(sweepUnrecorded(page, ownFiles())).rejects.toThrow(/refuses to delete: User/);
      expect(deleted).toEqual([]);
   });

   it('refuses a prefixed Gamemaster user', async () => {
      globalThis.game.user = { id: idOf(9) };
      /** @type {Record<string, any>} The Assistant that is promoted between the inspection and the delete. */
      const promoted = addDocument('User', 1, {
         isGM: true,
         role: 3,
      });
      addDocument('User', 2, {
         isGM: true,
         role: 4,
      });
      // Refused at the inspection.
      writeRaw(pendingOf([entryOf('User', 2)]));
      await expect(teardownRecorded(page, ownFiles())).rejects.toThrow(/signed-in user or a game master/);
      // Refused right before the delete when the inspection passed.
      writeRaw(pendingOf([entryOf('User', 1)]));
      /** @type {number} The evaluate calls made so far. */
      let calls = 0;
      /** @type {{ evaluate: (fn: Function, arg?: unknown) => Promise<unknown> }} A page that promotes the user. */
      const racing = {
         evaluate: async (fn, arg) => {
            calls += 1;
            // The inspection (call 2, after the world check) passed; the user becomes a Gamemaster before the delete.
            if (calls === 3) {
               promoted.role = 4;
            }
            return fn(arg);
         },
      };
      await expect(teardownRecorded(racing, ownFiles())).rejects.toThrow(/is the signed-in user or a game master\./);
      // Refused by the sweep.
      await expect(sweepUnrecorded(page, ownFiles())).rejects.toThrow(/refuses to delete: User/);
      expect(deleted).toEqual([]);
   });
});

describe('sweepUnrecorded', () => {
   it('deletes the world documents named with the prefix across the allowed types and spares the rest', async () => {
      addDocument('Actor', 1);
      addDocument('Item', 2);
      addDocument('Scene', 3);
      addDocument('Actor', 4, { name: 'MOCK_player_character' });
      addDocument('Actor', 5, { name: `Prefix inside ${E2E_PREFIX}not at the start` });
      const swept = await sweepUnrecorded(page, ownFiles());
      expect(swept.sort()).toEqual([
         `Actor ${E2E_PREFIX}doc 1`,
         `Item ${E2E_PREFIX}doc 2`,
         `Scene ${E2E_PREFIX}doc 3`,
      ]);
      expect(deleted).toHaveLength(3);
      expect([...documents.keys()].sort()).toEqual([
         `Actor.${idOf(4)}`,
         `Actor.${idOf(5)}`,
      ]);
   });

   it('deletes a Folder after the documents', async () => {
      addDocument('Folder', 1);
      addDocument('Actor', 2);
      await sweepUnrecorded(page, ownFiles());
      expect(deleted).toEqual([
         `Actor.${idOf(2)}`,
         `Folder.${idOf(1)}`,
      ]);
   });

   it('returns nothing when nothing is named with the prefix', async () => {
      addDocument('Actor', 1, { name: 'MOCK_other' });
      expect(await sweepUnrecorded(page, ownFiles())).toEqual([]);
      expect(deleted).toEqual([]);
   });

   it('refuses to delete a prefixed document that is in a pack or embedded, and throws', async () => {
      addDocument('Actor', 1, { pack: 'world.monsters' });
      addDocument('Item', 2, { parent: { id: 'MOCKPARENT' } });
      await expect(sweepUnrecorded(page, ownFiles())).rejects.toThrow(
         /refuses to delete: Actor Actor\.\w+; Item Item\.\w+/,
      );
      expect(deleted).toEqual([]);
   });

   it('throws in a world other than the test world and deletes nothing', async () => {
      addDocument('Actor', 1);
      globalThis.game.world.id = 'live-campaign';
      await expect(sweepUnrecorded(page, ownFiles())).rejects.toThrow(/only runs in/);
      expect(deleted).toEqual([]);
   });
});

describe('censusPrefixed', () => {
   it('counts prefixed documents and the signed-in user\'s combats and tokens without an actor', async () => {
      addDocument('Actor', 1);
      addDocument('Actor', 2, { name: 'MOCK_kept' });
      const byGm = { lastModifiedBy: game.user.id };
      world.combats = [
         {
            id: 'combat1',
            _stats: byGm,
         },
      ];
      world.scenes = [
         {
            id: 'scene1',
            _stats: byGm,
            tokens: [
               {
                  id: 'tokenA',
                  actorId: idOf(2),
               },
               {
                  id: 'tokenB',
                  actorId: idOf(99),
               },
               {
                  id: 'tokenC',
                  actorId: null,
               },
            ],
         },
      ];
      expect(await censusPrefixed(page, { runFile: absentRunFile() })).toEqual([
         `Actor ${E2E_PREFIX}doc 1`,
         'Combat combat1',
         'Token scene1.tokenB (orphan)',
      ]);
   });

   it('is empty for a clean world', async () => {
      expect(await censusPrefixed(page, { runFile: absentRunFile() })).toEqual([]);
   });
});

describe('settleRegistry and assertSettled', () => {
   it('tears down, sweeps and counts, and reports a clean world', async () => {
      addDocument('Actor', 1);
      writeRaw(pendingOf([entryOf('Actor', 1)]));
      const result = await settleRegistry(page, {
         file,
         runFile: absentRunFile(),
      });
      expect(result).toEqual({
         swept: [],
         hotbar: [],
         census: [],
         settings: [],
         foreign: [],
      });
      expect(() => assertSettled(result)).not.toThrow();
   });

   it('fails the run when the sweep found an unrecorded document', async () => {
      addDocument('Actor', 1);
      const result = await settleRegistry(page, {
         file,
         runFile: absentRunFile(),
      });
      expect(result.swept).toEqual([`Actor ${E2E_PREFIX}doc 1`]);
      expect(() => assertSettled(result)).toThrow(/sweep removed 1 unrecorded e2e items: Actor/);
   });

   it('fails the run when the census is not empty', async () => {
      world.combats = [
         {
            id: 'combat1',
            _stats: { lastModifiedBy: game.user.id },
         },
      ];
      const result = await settleRegistry(page, {
         file,
         runFile: absentRunFile(),
      });
      expect(() => assertSettled(result)).toThrow(/census found 1 leftovers: Combat combat1/);
   });

   it('bounds the failure message for a long list', () => {
      const swept = Array.from({ length: 50 }, (_, index) => `Actor ${E2E_PREFIX}${index}`);
      expect(() => assertSettled({
         swept,
         hotbar: [],
         census: [],
         settings: [],
         foreign: [],
      })).toThrow(/and 40 more/);
   });
});

describe('compendium packs', () => {
   it('tears a recorded pack down through deleteCompendium, unlocking it first only when it is locked', async () => {
      /** @type {Record<string, any>} A pack the GM locked. */
      const locked = addPack('locked', { locked: true });
      /** @type {Record<string, any>} A pack that is not locked. */
      const open = addPack('open');
      writeRaw(pendingOf([
         packEntryOf('locked'),
         packEntryOf('open'),
      ]));
      await teardownRecorded(page, ownFiles());
      expect(locked.configure).toHaveBeenCalledTimes(1);
      expect(locked.configure).toHaveBeenCalledWith({ locked: false });
      expect(locked.configure.mock.invocationCallOrder[0]).toBeLessThan(
         locked.deleteCompendium.mock.invocationCallOrder[0],
      );
      expect(locked.deleteCompendium).toHaveBeenCalledTimes(1);
      expect(open.configure).not.toHaveBeenCalled();
      expect(open.deleteCompendium).toHaveBeenCalledTimes(1);
      expect(deleted.sort()).toEqual([
         'world.locked',
         'world.open',
      ]);
      expect(JSON.parse(fs.readFileSync(file, 'utf8')).pending).toBe(false);
   });

   it('refuses to delete a recorded pack that is a system pack or whose title lacks the e2e prefix, and deletes '
      + 'nothing', async () => {
         /** @type {Record<string, any>} A safe pack recorded beside the unsafe ones. */
         const safe = addPack('safe');
         /** @type {Record<string, any>} A system pack named with the prefix. */
         const system = addPack('system', { metadata: { packageType: 'system' } });
         /** @type {Record<string, any>} A world pack a human titled. */
         const human = addPack('human', { title: 'MOCK_monsters' });
         for (const entries of [
            [
               packEntryOf('safe'),
               packEntryOf('system'),
            ],
            [
               packEntryOf('safe'),
               packEntryOf('human'),
            ],
         ]) {
            writeRaw(pendingOf(entries));
            await expect(teardownRecorded(page, ownFiles())).rejects.toThrow(
               /refuses to delete: world\.(system|human)/,
            );
            expect(JSON.parse(fs.readFileSync(file, 'utf8')).pending).toBe(true);
         }
         for (const pack of [
            safe,
            system,
            human,
         ]) {
            expect(pack.deleteCompendium).not.toHaveBeenCalled();
            expect(pack.configure).not.toHaveBeenCalled();
         }
         expect(deleted).toEqual([]);
      });

   it('re-tests the identity of a pack right before deleting it', async () => {
      /** @type {Record<string, any>} The pack that is retitled between the inspection and the delete. */
      const pack = addPack('racing', { locked: true });
      writeRaw(pendingOf([packEntryOf('racing')]));
      /** @type {number} The evaluate calls made so far. */
      let calls = 0;
      /** @type {{ evaluate: (fn: Function, arg?: unknown) => Promise<unknown> }} A page that retitles the pack. */
      const racing = {
         evaluate: async (fn, arg) => {
            calls += 1;
            // The inspection (call 2, after the world check) passed; the pack is retitled before the delete runs.
            if (calls === 3) {
               pack.title = 'MOCK_monsters';
            }
            return fn(arg);
         },
      };
      await expect(teardownRecorded(racing, ownFiles())).rejects.toThrow(
         /is not a world pack titled with the e2e prefix\./,
      );
      expect(pack.configure).not.toHaveBeenCalled();
      expect(pack.deleteCompendium).not.toHaveBeenCalled();
   });

   it('skips a recorded pack that no longer exists', async () => {
      writeRaw(pendingOf([packEntryOf('gone')]));
      await teardownRecorded(page, ownFiles());
      expect(deleted).toEqual([]);
      expect(JSON.parse(fs.readFileSync(file, 'utf8')).pending).toBe(false);
   });

   it('deletes recorded packs after the documents', async () => {
      addPack('first');
      addDocument('Folder', 1);
      addDocument('Actor', 2);
      writeRaw(pendingOf([
         packEntryOf('first'),
         entryOf('Folder', 1),
         entryOf('Actor', 2),
      ]));
      await teardownRecorded(page, ownFiles());
      expect(deleted).toEqual([
         `Actor.${idOf(2)}`,
         `Folder.${idOf(1)}`,
         'world.first',
      ]);
   });

   it('sweeps unrecorded world packs titled with the prefix and spares system packs, module packs and unprefixed '
      + 'world packs', async () => {
      /** @type {Record<string, any>} A locked world pack titled with the prefix. */
      const locked = addPack('locked', { locked: true });
      addPack('open');
      /** @type {Record<string, any>[]} The packs the sweep must leave alone. */
      const spared = [
         addPack('human', { title: 'MOCK_monsters' }),
         addPack('inside', { title: `MOCK ${E2E_PREFIX}not at the start` }),
         addPack('system', {
            title: 'MOCK_system_pack',
            metadata: { packageType: 'system' },
         }),
         addPack('module', {
            title: 'MOCK_module_pack',
            metadata: { packageType: 'module' },
         }),
      ];
      addDocument('Folder', 1);
      expect(await sweepUnrecorded(page, ownFiles())).toEqual([
         `Folder ${E2E_PREFIX}doc 1`,
         `Compendium ${E2E_PREFIX}pack locked`,
         `Compendium ${E2E_PREFIX}pack open`,
      ]);
      expect(locked.configure).toHaveBeenCalledWith({ locked: false });
      expect(deleted).toEqual([
         `Folder.${idOf(1)}`,
         'world.locked',
         'world.open',
      ]);
      for (const pack of spared) {
         expect(pack.deleteCompendium).not.toHaveBeenCalled();
         expect(pack.configure).not.toHaveBeenCalled();
      }
   });

   it('a sweep with a violation deletes no pack', async () => {
      /** @type {Record<string, any>} A world pack the sweep would delete without the violation. */
      const safe = addPack('safe');
      /** @type {Record<string, any>} A module pack titled with the prefix. */
      const foreign = addPack('foreign', { metadata: { packageType: 'module' } });
      addDocument('Actor', 1);
      await expect(sweepUnrecorded(page, ownFiles())).rejects.toThrow(/refuses to delete: Compendium world\.foreign/);
      expect(safe.deleteCompendium).not.toHaveBeenCalled();
      expect(foreign.deleteCompendium).not.toHaveBeenCalled();
      expect(deleted).toEqual([]);
   });

   it('counts a prefixed world pack as a leftover line "Compendium <title>"', async () => {
      addPack('left');
      addPack('human', { title: 'MOCK_monsters' });
      addPack('system', { metadata: { packageType: 'system' } });
      expect(await censusPrefixed(page, { runFile: absentRunFile() })).toEqual([`Compendium ${E2E_PREFIX}pack left`]);
   });

   it('settleRegistry tears down, sweeps and counts packs together with documents', async () => {
      addPack('recorded', { locked: true });
      addPack('unrecorded');
      addDocument('Actor', 1);
      writeRaw(pendingOf([
         packEntryOf('recorded'),
         entryOf('Actor', 1),
      ]));
      /** @type {import('../e2e/registryCore.js').SettleResult} The settle outcome. */
      const result = await settleRegistry(page, {
         file,
         runFile: absentRunFile(),
      });
      expect(result).toEqual({
         swept: [`Compendium ${E2E_PREFIX}pack unrecorded`],
         hotbar: [],
         census: [],
         settings: [],
         foreign: [],
      });
      expect(deleted).toEqual([
         `Actor.${idOf(1)}`,
         'world.recorded',
         'world.unrecorded',
      ]);
      expect(packs.size).toBe(0);
   });
});

describe('compendiumConfiguration keys of e2e packs', () => {
   it('the teardown removes the key of each recorded pack it deleted or found gone, and nothing else', async () => {
      addPack('wiretap-e2e-locked', { locked: true });
      addPack('wiretap-e2e-open');
      packConfiguration['world.wiretap-e2e-gone'] = {
         folder: null,
         locked: false,
      };
      packConfiguration['world.wiretap-e2e-unrecorded'] = {
         folder: null,
         locked: false,
      };
      writeRaw(pendingOf([
         packEntryOf('wiretap-e2e-locked'),
         packEntryOf('wiretap-e2e-open'),
         packEntryOf('wiretap-e2e-gone'),
      ]));
      await teardownRecorded(page, ownFiles());
      expect(packConfiguration).toEqual({
         [UNRELATED_PACK_KEY]: { folder: null },
         'world.wiretap-e2e-unrecorded': {
            folder: null,
            locked: false,
         },
      });
   });

   it('the teardown writes no setting when no recorded pack has a key', async () => {
      addPack('wiretap-e2e-open');
      writeRaw(pendingOf([packEntryOf('wiretap-e2e-open')]));
      await teardownRecorded(page, ownFiles());
      expect(settingsSet).not.toHaveBeenCalled();
      expect(packConfiguration).toEqual({ [UNRELATED_PACK_KEY]: { folder: null } });
   });

   it('the sweep removes the key of each pack it deleted and leaves every other key', async () => {
      addPack('wiretap-e2e-locked', { locked: true });
      addPack('human', {
         title: 'MOCK_monsters',
         locked: true,
      });
      packConfiguration['world.human'] = { locked: true };
      packConfiguration['world.wiretap-e2e-stale'] = {
         folder: null,
         locked: false,
      };
      expect(await sweepUnrecorded(page, ownFiles())).toEqual([`Compendium ${E2E_PREFIX}pack wiretap-e2e-locked`]);
      expect(packConfiguration).toEqual({
         [UNRELATED_PACK_KEY]: { folder: null },
         'world.human': { locked: true },
         'world.wiretap-e2e-stale': {
            folder: null,
            locked: false,
         },
      });
   });

   it('the census reports an e2e pack key whose pack no longer exists', async () => {
      addPack('wiretap-e2e-live', { title: 'MOCK_live' });
      packConfiguration['world.wiretap-e2e-live'] = { locked: false };
      packConfiguration['world.wiretap-e2e-pack-1'] = {
         folder: null,
         locked: false,
      };
      packConfiguration['world.e2e-other-project'] = { locked: false };
      expect(await censusPrefixed(page, { runFile: absentRunFile() })).toEqual([
         'compendiumConfiguration world.wiretap-e2e-pack-1',
      ]);
   });

   it('the sweep and the teardown write the emptied setting while the pending run\'s snapshot lacks it', async () => {
      // A fresh world: the run started with no stored Setting for the pack configuration, and the removal empties it.
      const runFile = path.join(SCRATCH, `run-fresh-${serial}.json`);
      fs.writeFileSync(runFile, JSON.stringify(pendingRun([snapOf('core.other', '1')])));
      const files = {
         ...ownFiles(),
         runFile,
      };
      const stored = { delete: vi.fn(async () => {}) };
      game.settings.storage = new Map([
         [
            'world',
            { getSetting: (key) => (key === 'core.compendiumConfiguration' ? stored : undefined) },
         ],
      ]);
      packConfiguration = { 'world.wiretap-e2e-swept': { locked: true } };
      addPack('wiretap-e2e-swept', { locked: true });
      settingsSet.mockClear();
      await sweepUnrecorded(page, files);
      expect(settingsSet).toHaveBeenCalledWith('core', 'compendiumConfiguration', {});
      packConfiguration = { 'world.wiretap-e2e-recorded': { locked: false } };
      addPack('wiretap-e2e-recorded');
      writeRaw(pendingOf([packEntryOf('wiretap-e2e-recorded')]));
      settingsSet.mockClear();
      await teardownRecorded(page, files);
      expect(settingsSet).toHaveBeenCalledWith('core', 'compendiumConfiguration', {});
      expect(stored.delete).not.toHaveBeenCalled();
   });
});

/** @type {string} A mock user id of a user-scope setting. */
const U = 'MOCKUSER00000001';

/** @type {string} A second mock user id holding the same keys as `U`. */
const U2 = 'MOCKUSER00000002';

/** @type {string} A mock user id no mock user has. */
const GONE_USER = 'MOCKGONEUSER0001';

/** @type {string} The id of a user outside the run, whom no mock user has. */
const FOREIGN = 'MOCKFOREIGN00001';

/** @type {string} The id of a chat message a user of the run wrote. */
const MINE = 'MOCKMSGMINE00001';

/** @type {string} The id of a chat message a user outside the run wrote. */
const THEIRS = 'MOCKMSGTHEIRS001';

/**
 * A `Map` of mock Setting documents by key and user that iterates its values, as the world setting collection does.
 * @extends {Map<string, object>}
 */
class MockSettings extends Map {
   /**
    * Iterate the settings, not the entries.
    * @returns {IterableIterator<object>} An iterator over the mock settings, in insertion order.
    */
   [Symbol.iterator]() {
      return this.values();
   }

   /**
    * Find the setting of a key and user, as `WorldSettings#getSetting` does.
    * @param {string} key - The `<namespace>.<name>` key to find.
    * @param {string | null} [user] - The user id of a user-scope setting.
    * @returns {object | undefined} The mock setting of that key and user, if one exists.
    */
   getSetting(key, user = null) {
      return this.get(JSON.stringify([
         key,
         user,
      ]));
   }
}

/** @type {MockSettings} The mock world setting collection. */
let worldSettings;

/**
 * Add a mock Setting document.
 * @param {string} key - The `<namespace>.<name>` key of the new setting.
 * @param {string | null} value - The stored JSON string.
 * @param {string | null} [user] - The user id of a user-scope setting.
 * @param {{ modifiedTime?: number, lastModifiedBy?: string }} [stats] - The `_stats` fields.
 * @returns {object} The mock setting.
 */
function addSetting(key, value, user = null, stats = {}) {
   /** @type {object} The mock setting. */
   const setting = {
      key,
      user,
      _source: {
         key,
         user,
         value,
      },
      _stats: {
         modifiedTime: 5000,
         lastModifiedBy: U,
         ...stats,
      },
      update: vi.fn(),
      delete: vi.fn(),
   };
   worldSettings.set(JSON.stringify([
      key,
      user,
   ]), setting);
   return setting;
}

/**
 * Build a setting snapshot entry.
 * @param {string} key - The setting key.
 * @param {string | null} value - The snapshot value.
 * @param {string | null} [user] - The user id of a user-scope setting.
 * @returns {{ key: string, user: string | null, value: string | null }} The snapshot entry.
 */
function snapOf(key, value, user = null) {
   return {
      key,
      user,
      value,
   };
}

/**
 * Build a numbered world setting snapshot entry.
 * @param {number} number - The counter placed in the key.
 * @returns {{ key: string, user: null, value: string }} The snapshot entry `core.s<number>`.
 */
function snap(number) {
   return snapOf(`core.s${number}`, '1');
}

/**
 * Build a pending run record of the test world.
 * @param {object[]} [settings] - The setting snapshot.
 * @returns {object} The run record, started at 10, last active at 20 and with `U` as its only user.
 */
function pendingRun(settings = []) {
   return {
      pending: true,
      world: TEST_WORLD,
      runStartedAt: 10,
      lastActiveAt: 20,
      settings,
      runUserIds: [U],
      acceptedIds: [],
   };
}

/**
 * Write a run record straight to the run file.
 * @param {object | string} record - The record to write as JSON, or raw text.
 * @returns {void}
 */
function writeRun(record) {
   fs.mkdirSync(SCRATCH, { recursive: true });
   fs.writeFileSync(runFile, typeof record === 'string' ? record : JSON.stringify(record));
}

/** @type {string} The run file of the test now running. */
let runFile;

/** @type {string} The heartbeat file of the test now running; empty, so no heartbeat, until a test writes one. */
let beatFile;

/**
 * Write a heartbeat straight to the heartbeat file.
 * @param {object | string} beat - The heartbeat to write as JSON, or raw text.
 * @returns {void}
 */
function writeBeat(beat) {
   fs.mkdirSync(SCRATCH, { recursive: true });
   fs.writeFileSync(beatFile, typeof beat === 'string' ? beat : JSON.stringify(beat));
}

/**
 * Read the run file of the test now running.
 * @returns {import('../e2e/runRecord.js').RunRecord} The parsed run record.
 */
function readRun() {
   return JSON.parse(fs.readFileSync(runFile, 'utf8'));
}

describe('run file and settings snapshot', () => {
   beforeEach(() => {
      runFile = path.join(SCRATCH, `run-${serial}.json`);
      beatFile = path.join(SCRATCH, `beat-${serial}.json`);
      writeBeat('');
      writeRun({
         pending: false,
         world: TEST_WORLD,
         runStartedAt: null,
         lastActiveAt: null,
         settings: [],
      });
      worldSettings = new MockSettings();
      game.settings.storage = new Map([
         [
            'world',
            worldSettings,
         ],
      ]);
      users.push(
         userOf(U, 'E2E GM 1', {}),
         userOf(U2, 'E2E GM 2', {}),
      );
      vi.spyOn(Date, 'now').mockReturnValue(1000);
      globalThis.Setting = { create: vi.fn() };
   });

   afterEach(() => {
      vi.restoreAllMocks();
      delete globalThis.Setting;
   });

   it('runRecordProblem refuses a bad pending record and accepts a good one', () => {
      expect(runRecordProblem({
         ...pendingRun(),
         runStartedAt: 'x',
      }, TEST_WORLD)).toMatch(/runStartedAt is not a number/);
      expect(runRecordProblem({
         ...pendingRun(),
         runStartedAt: 20,
         lastActiveAt: 10,
      }, TEST_WORLD)).toMatch(/lastActiveAt is before runStartedAt/);
      expect(runRecordProblem(pendingRun([snapOf('core.a', '1', 'bad')]), TEST_WORLD)).toMatch(/bad user id/);
      expect(runRecordProblem(pendingRun(Array.from({ length: 5001 }, (_, n) => snap(n))), TEST_WORLD)).toMatch(/5000/);
      expect(runRecordProblem(pendingRun(), 'live-campaign')).toMatch(/belongs to world/);
      expect(runRecordProblem(pendingRun(), TEST_WORLD)).toBeNull();
   });

   it('every run-file writer refuses a corrupt file and leaves it as it was', async () => {
      writeRun('{ not json');
      expect(() => readValidRunRecord(runFile, TEST_WORLD)).toThrow(/not valid JSON/);
      await expect(startRun(page, { file: runFile })).rejects.toThrow(/not valid JSON/);
      await expect(touchRun(page, { file: runFile })).rejects.toThrow(/not valid JSON/);
      await expect(endRun(page, { file: runFile })).rejects.toThrow(/not valid JSON/);
      expect(fs.readFileSync(runFile, 'utf8')).toBe('{ not json');
      expect(readValidRunRecord(path.join(SCRATCH, `run-missing-${serial}.json`), TEST_WORLD)).toBeNull();
      writeRun({
         ...pendingRun([snap(1)]),
         world: 'test-spare',
      });
      const spare = fs.readFileSync(runFile, 'utf8');
      await expect(startRun(page, { file: runFile })).rejects.toThrow(/belongs to world/);
      await expect(touchRun(page, { file: runFile })).rejects.toThrow(/belongs to world/);
      await expect(endRun(page, { file: runFile })).rejects.toThrow(/belongs to world/);
      expect(fs.readFileSync(runFile, 'utf8')).toBe(spare);
   });

   it('touchRun and endRun refuse a page in another world and leave the pending file as it was', async () => {
      addSetting('core.a', '2');
      writeRun(pendingRun([snapOf('core.a', '1')]));
      const before = fs.readFileSync(runFile, 'utf8');
      game.world.id = 'test-spare';
      await expect(touchRun(page, { file: runFile })).rejects.toThrow(/refuses to run in world 'test-spare'/);
      await expect(endRun(page, { file: runFile })).rejects.toThrow(/refuses to run in world 'test-spare'/);
      expect(fs.readFileSync(runFile, 'utf8')).toBe(before);
   });

   it('startRun refuses a live list over SETTINGS_MAX before it writes', async () => {
      for (let number = 0; number <= 5000; number += 1) {
         addSetting(`core.s${number}`, '1');
      }
      const before = fs.readFileSync(runFile, 'utf8');
      await expect(startRun(page, { file: runFile })).rejects.toThrow(/at most 5000/);
      expect(fs.readFileSync(runFile, 'utf8')).toBe(before);
   });

   it('startRun snapshots every world-collection setting but the e2e ones, stamped with the page clock', async () => {
      addSetting('core.a', '1');
      addSetting('core.b', '"x"', U);
      addSetting(`${E2E_SETTING_KEY_PREFIX}x`, '2');
      const record = await startRun(page, { file: runFile });
      const expected = {
         pending: true,
         world: TEST_WORLD,
         runStartedAt: 1000,
         lastActiveAt: 1000,
         settings: [
            snapOf('core.a', '1'),
            snapOf('core.b', '"x"', U),
         ],
         runUserIds: [game.user.id],
         acceptedIds: [],
      };
      expect(record).toEqual(expected);
      expect(JSON.parse(fs.readFileSync(runFile, 'utf8'))).toEqual(expected);
   });

   it('startRun refuses a pending run file and leaves it as it was', async () => {
      writeRun(pendingRun([snap(1)]));
      const before = fs.readFileSync(runFile, 'utf8');
      await expect(startRun(page, { file: runFile })).rejects.toThrow(/is pending: restore it first/);
      expect(fs.readFileSync(runFile, 'utf8')).toBe(before);
   });

   it('compareSettings finds changed, removed and added settings keyed by key and user', async () => {
      addSetting('core.a', '3');
      addSetting('core.b', '"x"', U);
      addSetting('core.b', '"z"', U2);
      addSetting('core.new', '4');
      const snapshot = [
         snapOf('core.a', '1'),
         snapOf('core.b', '"x"', U),
         snapOf('core.b', '"y"', U2),
         snapOf('core.gone', '2'),
      ];
      expect(await compareSettings(page, snapshot, new Set())).toEqual([
         {
            key: 'core.a',
            user: null,
            kind: 'changed',
            value: '1',
            modifiedTime: 5000,
            modifiedBy: 'E2E GM 1',
            modifiedById: U,
            liveValue: '3',
         },
         {
            key: 'core.b',
            user: U2,
            kind: 'changed',
            value: '"y"',
            modifiedTime: 5000,
            modifiedBy: 'E2E GM 1',
            modifiedById: U,
            liveValue: '"z"',
         },
         {
            key: 'core.gone',
            user: null,
            kind: 'removed',
            value: '2',
            modifiedTime: null,
            modifiedBy: null,
            modifiedById: null,
            liveValue: null,
         },
         {
            key: 'core.new',
            user: null,
            kind: 'added',
            value: null,
            modifiedTime: 5000,
            modifiedBy: 'E2E GM 1',
            modifiedById: U,
            liveValue: '4',
         },
      ]);
   });

   it('compareSettings sorts a world setting before the user copies of the same key', async () => {
      addSetting('core.k', '2', U2);
      addSetting('core.k', '2');
      addSetting('core.k', '2', U);
      const differences = await compareSettings(page, [], new Set());
      expect(differences.map((difference) => difference.user)).toEqual([
         null,
         U,
         U2,
      ]);
   });

   it('compareSettings leaves out e2e keys and the skip keys and changes nothing', async () => {
      const e2e = addSetting(`${E2E_SETTING_KEY_PREFIX}a`, '2');
      const skipped = addSetting('core.skipped', '2');
      const snapshot = [
         snapOf(`${E2E_SETTING_KEY_PREFIX}a`, '1'),
         snapOf('core.skipped', '1'),
      ];
      expect(await compareSettings(page, snapshot, new Set(['core.skipped']))).toEqual([]);
      for (const setting of [
         e2e,
         skipped,
      ]) {
         expect(setting.update).not.toHaveBeenCalled();
         expect(setting.delete).not.toHaveBeenCalled();
      }
   });

   it('isComparedSetting leaves out e2e keys and ignored keys on either side of the compare', () => {
      const ignored = ['core.noisy'];
      expect(isComparedSetting('core.a', ignored)).toBe(true);
      expect(isComparedSetting('core.noisy', ignored)).toBe(false);
      expect(isComparedSetting(`${E2E_SETTING_KEY_PREFIX}a`, ignored)).toBe(false);
      expect(isComparedSetting('core.noisy')).toBe(true);
   });

   it('compareSettings gives the modifier id when that user is gone', async () => {
      addSetting('core.a', '2', null, { lastModifiedBy: GONE_USER });
      const [difference] = await compareSettings(page, [snapOf('core.a', '1')], new Set());
      expect(difference.modifiedBy).toBe(GONE_USER);
   });

   it('compareSettings counts a stored value equal to the registered default as no stored Setting', async () => {
      game.settings.settings.set('core.emptied', { default: {} });
      game.settings.settings.set('core.cleared', { default: 'x' });
      game.settings.settings.set('core.other', { default: 1 });
      addSetting('core.emptied', '{}');
      addSetting('core.unregistered', '{}');
      addSetting('core.other', '2');
      const differences = await compareSettings(page, [
         snapOf('core.cleared', '"x"'),
         snapOf('core.gone', '1'),
      ], new Set());
      expect(differences.map(({ key, kind }) => `${key} ${kind}`)).toEqual([
         'core.gone removed',
         'core.other added',
         'core.unregistered added',
      ]);
   });

   it('differenceLine writes the user and the modifier when known', () => {
      expect(differenceLine({
         key: 'core.b',
         user: U2,
         kind: 'changed',
         value: '1',
         modifiedTime: 0,
         modifiedBy: 'A',
      }, 'differs')).toBe(
         `Setting core.b differs (changed) for user ${U2}, last modified 1970-01-01T00:00:00.000Z by A`,
      );
      expect(differenceLine({
         key: 'core.g',
         user: null,
         kind: 'removed',
         value: '1',
         modifiedTime: null,
         modifiedBy: null,
      }, 'differs')).toBe('Setting core.g differs (removed)');
   });

   it('touchRun moves lastActiveAt to the page clock and writes nothing when not pending', async () => {
      const before = fs.readFileSync(runFile, 'utf8');
      await touchRun(page, { file: runFile });
      expect(fs.readFileSync(runFile, 'utf8')).toBe(before);
      writeRun(pendingRun([snap(1)]));
      await touchRun(page, { file: runFile });
      expect(JSON.parse(fs.readFileSync(runFile, 'utf8'))).toEqual({
         ...pendingRun([snap(1)]),
         lastActiveAt: 1000,
      });
   });

   it('endRun writes the cleared record and returns nothing when nothing differs', async () => {
      addSetting('core.a', '1');
      writeRun(pendingRun([snapOf('core.a', '1')]));
      expect(await endRun(page, { file: runFile })).toEqual({
         restored: [],
         foreign: [],
      });
      expect(JSON.parse(fs.readFileSync(runFile, 'utf8'))).toEqual({
         pending: false,
         world: TEST_WORLD,
         runStartedAt: null,
         lastActiveAt: null,
         settings: [],
         runUserIds: [],
         acceptedIds: [],
      });
   });

   it('restoreSettings updates changed, creates removed and deletes unregistered added settings', async () => {
      const unchanged = addSetting('core.b', '"x"', U);
      const changed = addSetting('core.b', '"z"', U2);
      const added = addSetting('core.new', '4');
      const differences = await compareSettings(page, [
         snapOf('core.b', '"x"', U),
         snapOf('core.b', '"y"', U2),
         snapOf('core.gone', '2'),
      ], new Set());
      const lines = await restoreSettings(page, differences);
      expect(changed.update).toHaveBeenCalledWith({ value: '"y"' });
      expect(unchanged.update).not.toHaveBeenCalled();
      expect(Setting.create).toHaveBeenCalledWith({
         key: 'core.gone',
         user: null,
         value: '2',
      });
      expect(added.delete).toHaveBeenCalledTimes(1);
      expect(lines).toEqual([
         `Setting core.b restored (changed) for user ${U2}, last modified 1970-01-01T00:00:05.000Z by E2E GM 1`,
         'Setting core.gone restored (removed)',
         'Setting core.new restored (added), last modified 1970-01-01T00:00:05.000Z by E2E GM 1',
      ]);
   });

   it('restoreSettings writes an added setting\'s registered default, deleting it only without one', async () => {
      game.settings.settings.set('core.compendiumConfiguration', { default: {} });
      game.settings.settings.set('core.computed', { default: () => 1 });
      const registered = addSetting('core.compendiumConfiguration', '{"world.wiretap-e2e-pack":{"locked":false}}');
      const computed = addSetting('core.computed', '2');
      const unregistered = addSetting('core.unknown', '4');
      await restoreSettings(page, await compareSettings(page, [], new Set()));
      expect(registered.update).toHaveBeenCalledWith({ value: '{}' });
      expect(registered.delete).not.toHaveBeenCalled();
      expect(computed.delete).toHaveBeenCalledTimes(1);
      expect(computed.update).not.toHaveBeenCalled();
      expect(unregistered.delete).toHaveBeenCalledTimes(1);
      expect(unregistered.update).not.toHaveBeenCalled();
   });

   it('restoreSettings skips the settings of a user who no longer exists and logs the user id once', async () => {
      const kept = addSetting('core.c', '"z"', U);
      const differences = await compareSettings(page, [
         snapOf('core.c', '"y"', U),
         snapOf('core.d', '"y"', GONE_USER),
         snapOf('core.e', '"y"', GONE_USER),
      ], new Set());
      vi.mocked(e2eLog).mockClear();
      const lines = await restoreSettings(page, differences);
      expect(Setting.create).not.toHaveBeenCalled();
      expect(kept.update).toHaveBeenCalledWith({ value: '"y"' });
      expect(lines).toEqual([
         `Setting core.c restored (changed) for user ${U}, last modified 1970-01-01T00:00:05.000Z by E2E GM 1`,
      ]);
      expect(vi.mocked(e2eLog).mock.calls).toEqual([
         [
            `left 2 settings of user ${GONE_USER}, who no longer exists: Setting core.d not restored (removed) for `
               + `user ${GONE_USER}; Setting core.e not restored (removed) for user ${GONE_USER}`,
         ],
      ]);
   });

   it('endRun restores what differs, clears the record and returns the lines', async () => {
      const setting = addSetting('core.a', '2');
      writeRun(pendingRun([snapOf('core.a', '1')]));
      expect(await endRun(page, { file: runFile })).toEqual({
         restored: ['Setting core.a restored (changed), last modified 1970-01-01T00:00:05.000Z by E2E GM 1'],
         foreign: [],
      });
      expect(setting.update).toHaveBeenCalledWith({ value: '1' });
      expect(JSON.parse(fs.readFileSync(runFile, 'utf8'))).toEqual({
         pending: false,
         world: TEST_WORLD,
         runStartedAt: null,
         lastActiveAt: null,
         settings: [],
         runUserIds: [],
         acceptedIds: [],
      });
      const cleared = fs.readFileSync(runFile, 'utf8');
      expect(await endRun(page, { file: runFile })).toEqual({
         restored: [],
         foreign: [],
      });
      expect(fs.readFileSync(runFile, 'utf8')).toBe(cleared);
   });

   it('a settle moves lastActiveAt to the page clock when the run file is pending', async () => {
      mocked.gateKeys = ['wiretap.backupFolder'];
      addSetting('core.a', '2');
      addSetting('wiretap.backupFolder', '"MOCK-later"');
      writeRun({
         ...pendingRun([
            snapOf('core.a', '1'),
            snapOf('wiretap.backupFolder', '"MOCK-first"'),
         ]),
         lastActiveAt: 1000,
      });
      vi.spyOn(Date, 'now').mockReturnValue(2000);
      await settleRegistry(page, {
         file,
         runFile,
      });
      expect(JSON.parse(fs.readFileSync(runFile, 'utf8')).lastActiveAt).toBe(2000);
   });

   it('a settle restores a changed setting, lists it and assertSettled throws', async () => {
      const setting = addSetting('core.a', '2');
      writeRun(pendingRun([snapOf('core.a', '1')]));
      const result = await settleRegistry(page, {
         file,
         runFile,
      });
      expect(setting.update).toHaveBeenCalledWith({ value: '1' });
      expect(result.settings).toEqual([
         'Setting core.a restored (changed), last modified 1970-01-01T00:00:05.000Z by E2E GM 1',
      ]);
      expect(() => assertSettled(result)).toThrow(
         /the settle restored 1 settings the spec changed: Setting core\.a restored/,
      );
   });

   it('a settle skips a gate key while the gate record is pending and restores it once it is not', async () => {
      mocked.gateKeys = ['wiretap.allowMacroExecution'];
      const setting = addSetting('wiretap.allowMacroExecution', 'true');
      writeRun(pendingRun([snapOf('wiretap.allowMacroExecution', 'false')]));
      const pendingResult = await settleRegistry(page, {
         file,
         runFile,
      });
      expect(pendingResult.settings).toEqual([]);
      expect(setting.update).not.toHaveBeenCalled();
      mocked.gateKeys = [];
      const result = await settleRegistry(page, {
         file,
         runFile,
      });
      expect(setting.update).toHaveBeenCalledWith({ value: 'false' });
      expect(result.settings).toEqual([
         'Setting wiretap.allowMacroExecution restored (changed), last modified 1970-01-01T00:00:05.000Z by E2E GM 1',
      ]);
   });

   it('restoreCrashedRun restores up to the last sign of life and leaves removed, untimed and later ones', async () => {
      const early = addSetting('core.a', '2', null, { modifiedTime: 2000 });
      const untimed = addSetting('core.untimed', '6', null, { modifiedTime: null });
      const late = addSetting('core.late', '2', null, {
         modifiedTime: 2001,
         lastModifiedBy: idOf(950),
      });
      const addedEarly = addSetting('core.addedEarly', '4', null, { modifiedTime: 2000 });
      const addedLate = addSetting('core.addedLate', '5', null, {
         modifiedTime: 2001,
         lastModifiedBy: idOf(950),
      });
      users.push(userOf(idOf(950), 'MOCK Person', {}));
      const notPending = fs.readFileSync(runFile, 'utf8');
      expect(await restoreCrashedRun(page, {
         file: runFile,
         heartbeatFile: beatFile,
      })).toEqual({
         restored: [],
         left: [],
      });
      expect(fs.readFileSync(runFile, 'utf8')).toBe(notPending);
      writeRun({
         ...pendingRun([
            snapOf('core.a', '1'),
            snapOf('core.gone', '3'),
            snapOf('core.late', '1'),
         ]),
         lastActiveAt: 2000,
      });
      const { restored, left } = await restoreCrashedRun(page, {
         file: runFile,
         heartbeatFile: beatFile,
      });
      expect(early.update).toHaveBeenCalledWith({ value: '1' });
      expect(Setting.create).not.toHaveBeenCalled();
      expect(late.update).not.toHaveBeenCalled();
      expect(addedEarly.delete).toHaveBeenCalledTimes(1);
      expect(addedLate.delete).not.toHaveBeenCalled();
      expect(untimed.delete).not.toHaveBeenCalled();
      expect(restored).toEqual([
         'Setting core.a restored (changed), last modified 1970-01-01T00:00:02.000Z by E2E GM 1',
         'Setting core.addedEarly restored (added), last modified 1970-01-01T00:00:02.000Z by E2E GM 1',
      ]);
      expect(left).toEqual([
         'Setting core.addedLate left as it is (added), last modified 1970-01-01T00:00:02.001Z by MOCK Person',
         'Setting core.gone left as it is (removed)',
         'Setting core.late left as it is (changed), last modified 1970-01-01T00:00:02.001Z by MOCK Person',
         'Setting core.untimed left as it is (added)',
      ]);
      expect(JSON.parse(fs.readFileSync(runFile, 'utf8'))).toEqual({
         pending: false,
         world: TEST_WORLD,
         runStartedAt: null,
         lastActiveAt: null,
         settings: [],
         runUserIds: [],
         acceptedIds: [],
      });
   });

   it('a crashed-run settle neither compares settings nor moves lastActiveAt', async () => {
      addSetting('core.a', '2');
      writeRun({
         ...pendingRun([snapOf('core.a', '1')]),
         lastActiveAt: 1000,
      });
      vi.spyOn(Date, 'now').mockReturnValue(2000);
      const setting = worldSettings.getSetting('core.a');
      const result = await settleRegistry(page, {
         file,
         runFile,
         heartbeatFile: beatFile,
         crashedRun: true,
      });
      expect(JSON.parse(fs.readFileSync(runFile, 'utf8')).lastActiveAt).toBe(1000);
      expect(result.settings).toEqual([]);
      expect(setting.update).not.toHaveBeenCalled();
   });

   it('a settle given a run file that does not exist writes none', async () => {
      const absent = absentRunFile();
      expect(fs.existsSync(absent)).toBe(false);
      await settleRegistry(page, {
         file,
         runFile: absent,
      });
      expect(fs.existsSync(absent)).toBe(false);
   });

   it('sweeps and reports unflavored messages stamped at or after the run start and leaves earlier ones', async () => {
      writeRun({
         ...pendingRun(),
         runStartedAt: 1000,
         lastActiveAt: 2000,
      });
      addMessage('m1', 1000);
      addMessage('m2', 1500);
      addMessage('m0', 999);
      const census = await censusPrefixed(page, { runFile });
      expect(census).toContain('ChatMessage m1 (since run start)');
      expect(census).toContain('ChatMessage m2 (since run start)');
      const result = await settleRegistry(page, {
         file,
         runFile,
      });
      expect(vi.mocked(ChatMessage.deleteDocuments).mock.calls).toEqual([
         [
            [
               'm1',
               'm2',
            ],
         ],
      ]);
      expect(result.swept).toContain('ChatMessage m1 (since run start)');
      expect(result.swept).toContain('ChatMessage m2 (since run start)');
      expect(documents.has('ChatMessage.m0')).toBe(true);
      expect(result.census).toEqual([]);
   });

   it('touches no chat message when the run file is not pending', async () => {
      addMessage('m1', 1500);
      const census = await censusPrefixed(page, { runFile });
      const result = await settleRegistry(page, {
         file,
         runFile,
      });
      expect(vi.mocked(ChatMessage.deleteDocuments)).not.toHaveBeenCalled();
      for (const line of [
         ...census,
         ...result.swept,
         ...result.census,
      ]) {
         expect(line).not.toMatch(/since run start/);
      }
      expect(documents.has('ChatMessage.m1')).toBe(true);
      // Control: the same message falls in the window once the run file is pending.
      writeRun({
         ...pendingRun(),
         runStartedAt: 1000,
         lastActiveAt: 2000,
      });
      expect(await censusPrefixed(page, { runFile })).toContain('ChatMessage m1 (since run start)');
   });

   it('a crashed-run settle sweeps messages between the two stamps and leaves and warns about later ones', async () => {
      writeRun({
         ...pendingRun(),
         runStartedAt: 1000,
         lastActiveAt: 2000,
      });
      // With no heartbeat the window ends at the run's last settle.
      addMessage('m1', 1999);
      addMessage('m2', 2000);
      addMessage('m3', 2001);
      vi.mocked(e2eLog).mockClear();
      const result = await settleRegistry(page, {
         file,
         runFile,
         heartbeatFile: beatFile,
         crashedRun: true,
      });
      expect(vi.mocked(ChatMessage.deleteDocuments).mock.calls).toEqual([
         [
            [
               'm1',
               'm2',
            ],
         ],
      ]);
      expect(documents.has('ChatMessage.m3')).toBe(true);
      expect(result.swept).not.toContain('ChatMessage m3 (since run start)');
      expect(vi.mocked(e2eLog)).toHaveBeenCalledWith(expect.stringContaining(
         'left 1 chat messages created after the crashed run\'s last sign of life: '
            + 'ChatMessage m3 at 1970-01-01T00:00:02.001Z',
      ));
   });

   it('counts and clears a broken hotbar slot of every run user and reports it on its own', async () => {
      const player = userOf(idOf(901), 'Wiretap E2E Player', { 3: 'MOCKMACROGONE001' });
      game.user = userOf(idOf(902), 'E2E GM 1', { 7: 'MOCKMACROGONE002' });
      users.push(player, game.user);
      writeRun({
         ...pendingRun(),
         runUserIds: [
            game.user.id,
            player.id,
         ],
      });
      const lines = [
         'Hotbar Wiretap E2E Player slot 3',
         'Hotbar E2E GM 1 slot 7',
      ];
      expect(await censusPrefixed(page, { runFile })).toEqual(lines);
      const result = await settleRegistry(page, {
         file,
         runFile,
      });
      expect(player.assignHotbarMacro).toHaveBeenCalledWith(null, 3);
      expect(game.user.assignHotbarMacro).toHaveBeenCalledWith(null, 7);
      expect(result.hotbar).toEqual(lines);
      expect(result.swept).toEqual([]);
      expect(() => assertSettled({
         ...result,
         census: [],
      })).toThrow(/^e2e registry: the settle emptied 2 hotbar slots whose macro is gone: Hotbar Wiretap E2E Player/);
   });

   it('leaves a slot whose macro exists and every user outside the run', async () => {
      addDocument('Macro', 5, { name: 'MOCK macro' });
      const outsider = userOf(idOf(903), 'Someone Else', { 2: 'MOCKMACROGONE003' });
      game.user = userOf(idOf(902), 'E2E GM 1', {
         4: idOf(5),
         6: 'MOCKMACROGONE004',
      });
      users.push(outsider, game.user);
      writeRun({
         ...pendingRun(),
         runUserIds: [game.user.id],
      });
      const census = await censusPrefixed(page, { runFile });
      const result = await settleRegistry(page, {
         file,
         runFile,
      });
      expect(outsider.assignHotbarMacro).not.toHaveBeenCalled();
      // Control: the broken slot of the run user is the only one cleared and reported.
      expect(vi.mocked(game.user.assignHotbarMacro).mock.calls).toEqual([
         [
            null,
            6,
         ],
      ]);
      expect(census).toEqual(['Hotbar E2E GM 1 slot 6']);
      expect(result.hotbar).toEqual(['Hotbar E2E GM 1 slot 6']);
   });

   it('empties no hotbar slot when no run is pending', async () => {
      game.user = userOf(idOf(902), 'E2E GM 1', { 6: 'MOCKMACROGONE004' });
      users.push(game.user);
      const result = await settleRegistry(page, {
         file,
         runFile,
      });
      expect(game.user.assignHotbarMacro).not.toHaveBeenCalled();
      expect(result.hotbar).toEqual([]);
      expect(result.census).toEqual([]);
   });

   it('a run file that is not pending needs no run users, and a pending one does', () => {
      const idle = {
         pending: false,
         world: TEST_WORLD,
         runStartedAt: null,
         lastActiveAt: null,
         settings: [],
      };
      expect(runRecordProblem(idle, TEST_WORLD)).toBeNull();
      for (const runUserIds of [
         undefined,
         [],
         ['short'],
         Array.from({ length: 1001 }, (_, number) => idOf(number)),
      ]) {
         expect(runRecordProblem({
            ...pendingRun(),
            runUserIds,
         }, TEST_WORLD)).toBe('runUserIds is not a list of 1 to 1000 user ids');
      }
      for (const acceptedIds of [
         undefined,
         ['short'],
         Array.from({ length: 5001 }, (_, number) => idOf(number)),
      ]) {
         expect(runRecordProblem({
            ...pendingRun(),
            acceptedIds,
         }, TEST_WORLD)).toBe('acceptedIds is not a list of at most 5000 document ids');
      }
   });

   it('runGmId names the first run user of a pending run only', () => {
      expect(runGmId({ file: runFile })).toBeNull();
      writeRun({
         ...pendingRun(),
         runUserIds: [
            U2,
            U,
         ],
      });
      expect(runGmId({ file: runFile })).toBe(U2);
   });

   it('a teardown lists prefixed and recorded users as run users before it deletes them', async () => {
      const P = idOf(910);
      const G = idOf(911);
      const own = {
         file,
         runFile,
      };
      users.push(userOf(P, `${E2E_PREFIX}Player`, {}));
      addDocument('User', 910, {
         isGM: false,
         role: 1,
      });
      writeRaw(pendingOf([
         entryOf('User', 910),
         entryOf('User', 911),
      ]));
      writeRun(pendingRun());
      await teardownRecorded(page, own);
      expect(deleted).toEqual([`User.${P}`]);
      expect(readRun().runUserIds).toEqual([
         U,
         P,
         G,
      ]);
      // A message the deleted user wrote is still the run's.
      users = users.filter((user) => user.id !== P);
      addMessage(MINE, 1500, P);
      expect((await settleRegistry(page, own)).swept).toEqual([`ChatMessage ${MINE} (since run start)`]);
   });

   it('a teardown with no pending running list still lists a live prefixed user', async () => {
      users.push(userOf(idOf(912), `${E2E_PREFIX}Unrecorded`, {}));
      writeRun(pendingRun());
      await teardownRecorded(page, {
         file,
         runFile,
      });
      expect(readRun().runUserIds).toEqual([
         U,
         idOf(912),
      ]);
   });

   it('a settle deletes a run user message and reports a foreign one once', async () => {
      const own = {
         file,
         runFile,
      };
      addMessage(MINE, 15);
      addMessage(THEIRS, 15, FOREIGN);
      writeRun(pendingRun());
      const first = await settleRegistry(page, own);
      expect(ChatMessage.deleteDocuments).toHaveBeenCalledExactlyOnceWith([MINE]);
      expect(first.foreign).toEqual([`ChatMessage ${THEIRS} at 1970-01-01T00:00:00.015Z by ${FOREIGN}`]);
      expect(first.census).toEqual([]);
      expect(() => assertSettled(first)).toThrow(/1 items no run user made or changed were left as they are: Chat/);
      expect(readRun().acceptedIds).toEqual([THEIRS]);
      expect((await settleRegistry(page, own)).foreign).toEqual([]);
      expect(documents.has(`ChatMessage.${THEIRS}`)).toBe(true);
   });

   it('a settle reports a foreign combat and a token without an actor in a foreign scene once', async () => {
      const own = {
         file,
         runFile,
      };
      const remove = vi.fn();
      const byForeign = { lastModifiedBy: FOREIGN };
      world.combats = [
         {
            id: idOf(1),
            _stats: { lastModifiedBy: U },
            delete: remove,
         },
         {
            id: idOf(2),
            _stats: byForeign,
            delete: remove,
         },
      ];
      world.scenes = [
         {
            id: idOf(3),
            _stats: byForeign,
            tokens: [
               {
                  id: idOf(4),
                  actorId: idOf(99),
                  delete: remove,
               },
            ],
         },
      ];
      writeRun(pendingRun());
      const first = await settleRegistry(page, own);
      expect(first.census).toEqual([`Combat ${idOf(1)}`]);
      expect(first.foreign).toEqual([
         `Combat ${idOf(2)} last changed by ${FOREIGN}`,
         `Token ${idOf(3)}.${idOf(4)} (orphan) in a scene last changed by ${FOREIGN}`,
      ]);
      const second = await settleRegistry(page, own);
      expect(second.census).toEqual(first.census);
      expect(second.foreign).toEqual([]);
      expect(remove).not.toHaveBeenCalled();
   });

   it('a crashed-run settle only warns about a foreign message and combat', async () => {
      addMessage(THEIRS, 15, FOREIGN);
      world.combats = [
         {
            id: idOf(2),
            _stats: { lastModifiedBy: FOREIGN },
         },
      ];
      writeRun(pendingRun());
      vi.mocked(e2eLog).mockClear();
      const result = await settleRegistry(page, {
         file,
         runFile,
         heartbeatFile: beatFile,
         crashedRun: true,
      });
      expect(result.foreign).toEqual([]);
      expect(result.census).toEqual([]);
      expect(ChatMessage.deleteDocuments).not.toHaveBeenCalled();
      expect(vi.mocked(e2eLog).mock.calls).toEqual([
         [expect.stringMatching(new RegExp(`^left 2 .*${THEIRS}.*Combat ${idOf(2)}`))],
      ]);
   });

   it('a settle restores a run user setting, accepts a foreign one and restores a removed one', async () => {
      const own = {
         file,
         runFile,
      };
      const mine = addSetting('core.mine', '2');
      const theirs = addSetting('core.theirs', '2', null, { lastModifiedBy: FOREIGN });
      const added = addSetting('core.new', '4', null, { lastModifiedBy: FOREIGN });
      writeRun(pendingRun([
         snapOf('core.mine', '1'),
         snapOf('core.theirs', '1'),
         snapOf('core.gone', '3'),
      ]));
      const first = await settleRegistry(page, own);
      expect(mine.update).toHaveBeenCalledWith({ value: '1' });
      expect(theirs.update).not.toHaveBeenCalled();
      expect(added.delete).not.toHaveBeenCalled();
      expect(Setting.create).toHaveBeenCalledTimes(1);
      expect(first.settings).toHaveLength(2);
      expect(first.foreign).toEqual([
         expect.stringContaining('Setting core.new left as it is (added)'),
         expect.stringContaining('Setting core.theirs left as it is (changed)'),
      ]);
      expect(readRun().settings).toEqual([
         snapOf('core.mine', '1'),
         snapOf('core.theirs', '2'),
         snapOf('core.gone', '3'),
         snapOf('core.new', '4'),
      ]);
      expect((await settleRegistry(page, own)).foreign).toEqual([]);
   });

   it('endRun leaves and names a foreign change', async () => {
      const theirs = addSetting('core.theirs', '2', null, { lastModifiedBy: FOREIGN });
      writeRun(pendingRun([snapOf('core.theirs', '1')]));
      expect(await endRun(page, { file: runFile })).toEqual({
         restored: [],
         foreign: [expect.stringContaining('core.theirs left as it is (changed)')],
      });
      expect(theirs.update).not.toHaveBeenCalled();
      expect(readRun().pending).toBe(false);
   });

   it('restoreCrashedRun leaves a setting someone else changed inside the window', async () => {
      const theirs = addSetting('core.theirs', '2', null, {
         modifiedTime: 15,
         lastModifiedBy: FOREIGN,
      });
      writeRun(pendingRun([snapOf('core.theirs', '1')]));
      const { restored, left } = await restoreCrashedRun(page, {
         file: runFile,
         heartbeatFile: beatFile,
      });
      expect(restored).toEqual([]);
      expect(left).toEqual([expect.stringContaining('core.theirs left as it is (changed)')]);
      expect(theirs.update).not.toHaveBeenCalled();
   });

   it('crash recovery reaches to the last heartbeat and no further', async () => {
      const EARLY = idOf(920);
      const LATE = idOf(921);
      addMessage(EARLY, 40);
      addMessage(LATE, 51);
      const inWindow = addSetting('core.a', '2', null, { modifiedTime: 40 });
      const late = addSetting('core.late', '2', null, { modifiedTime: 51 });
      writeRun(pendingRun([
         snapOf('core.a', '1'),
         snapOf('core.late', '1'),
      ]));
      writeBeat({
         runStartedAt: 10,
         beatAt: 50,
      });
      const result = await settleRegistry(page, {
         file,
         runFile,
         heartbeatFile: beatFile,
         crashedRun: true,
      });
      expect(result.swept).toEqual([`ChatMessage ${EARLY} (since run start)`]);
      expect(result.census).toEqual([]);
      expect(documents.has(`ChatMessage.${LATE}`)).toBe(true);
      const { restored, left } = await restoreCrashedRun(page, {
         file: runFile,
         heartbeatFile: beatFile,
      });
      expect(restored).toEqual([expect.stringContaining('core.a restored')]);
      expect(left).toEqual([expect.stringContaining('core.late left as it is')]);
      expect(inWindow.update).toHaveBeenCalledWith({ value: '1' });
      expect(late.update).not.toHaveBeenCalled();
   });

   it('lastSignOfLife uses only a readable heartbeat of the same run', () => {
      writeBeat({
         runStartedAt: 10,
         beatAt: 50,
      });
      expect(lastSignOfLife(pendingRun(), beatFile)).toBe(50);
      writeBeat({
         runStartedAt: 10,
         beatAt: 15,
      });
      expect(lastSignOfLife(pendingRun(), beatFile)).toBe(20);
      writeBeat({
         runStartedAt: 11,
         beatAt: 50,
      });
      expect(lastSignOfLife(pendingRun(), beatFile)).toBe(20);
      for (const unusable of [
         '',
         'null',
         '{"runStartedAt":10}',
      ]) {
         writeBeat(unusable);
         expect(lastSignOfLife(pendingRun(), beatFile), unusable).toBe(20);
      }
      expect(lastSignOfLife(pendingRun(), path.join(SCRATCH, 'beat-absent.json'))).toBe(20);
   });

   it('listChangedDocuments splits by who changed a document and skips prefixed, older and run GM ones', async () => {
      const byU = {
         modifiedTime: 10,
         lastModifiedBy: U,
      };
      const ours = addDocument('Actor', 1, {
         name: 'MOCK ours',
         _stats: byU,
      });
      const other = addDocument('Item', 2, {
         name: 'MOCK theirs',
         _stats: {
            modifiedTime: 10,
            lastModifiedBy: FOREIGN,
         },
      });
      addDocument('Actor', 3, { _stats: byU });
      addDocument('Actor', 4, {
         name: 'MOCK older',
         _stats: {
            ...byU,
            modifiedTime: 9,
         },
      });
      addDocument('Scene', 5, {
         name: 'MOCK untimed',
         _stats: {
            ...byU,
            modifiedTime: null,
         },
      });
      addDocument('User', 6, {
         id: U,
         name: 'E2E GM 1',
         _stats: byU,
      });
      for (const documentName of [
         'ChatMessage',
         'Setting',
      ]) {
         addDocument(documentName, 7, {
            name: 'MOCK netted elsewhere',
            _stats: byU,
         });
      }
      expect(await listChangedDocuments(page, { runFile })).toEqual({
         byRun: [],
         byOthers: [],
      });
      writeRun(pendingRun());
      expect(await listChangedDocuments(page, { runFile })).toEqual({
         byRun: [`Actor "MOCK ours" (${ours.uuid})`],
         byOthers: [`Item "MOCK theirs" (${other.uuid})`],
      });
      expect(deleted).toEqual([]);
   });
});

describe('the heartbeat timer and the freshness of a run', () => {
   beforeEach(() => {
      beatFile = path.join(SCRATCH, `beat-${serial}.json`);
      writeBeat('');
      vi.useFakeTimers();
   });

   afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
   });

   it('beats at once and on the interval, skips a later beat that fails and stops', () => {
      vi.setSystemTime(1000);
      const stop = startHeartbeat(10, beatFile);
      expect(readHeartbeat(beatFile)).toEqual({
         runStartedAt: 10,
         beatAt: 1000,
      });
      vi.spyOn(fs, 'writeFileSync').mockImplementationOnce(() => {
         throw new Error('MOCK EBUSY');
      });
      vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
      expect(readHeartbeat(beatFile).beatAt).toBe(1000);
      vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
      expect(readHeartbeat(beatFile).beatAt).toBe(5000);
      stop();
      vi.advanceTimersByTime(10 * HEARTBEAT_INTERVAL_MS);
      expect(readHeartbeat(beatFile).beatAt).toBe(5000);
   });

   it('throws when the first beat cannot be written', () => {
      vi.spyOn(fs, 'writeFileSync').mockImplementationOnce(() => {
         throw new Error('MOCK EACCES');
      });
      expect(() => startHeartbeat(10, beatFile)).toThrow('MOCK EACCES');
      expect(vi.getTimerCount()).toBe(0);
   });

   it('a beat cut off half way leaves the last whole beat to read', () => {
      vi.setSystemTime(1000);
      const stop = startHeartbeat(10, beatFile);
      const realWrite = fs.writeFileSync;
      vi.spyOn(fs, 'writeFileSync').mockImplementationOnce((target) => {
         realWrite(target, '');
         throw new Error('MOCK cut write');
      });
      vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
      stop();
      expect(readHeartbeat(beatFile)).toEqual({
         runStartedAt: 10,
         beatAt: 1000,
      });
   });

   it('a run is alive only while it is pending and its own beat is fresh', () => {
      vi.setSystemTime(100_000);
      writeBeat({
         runStartedAt: 10,
         beatAt: 99_000,
      });
      expect(isRunAlive(pendingRun(), beatFile)).toBe(true);
      expect(isRunAlive(null, beatFile)).toBe(false);
      expect(isRunAlive({
         ...pendingRun(),
         pending: false,
      }, beatFile)).toBe(false);
      expect(isRunAlive({
         ...pendingRun(),
         runStartedAt: 11,
      }, beatFile)).toBe(false);
      writeBeat({
         runStartedAt: 10,
         beatAt: 100_000 - HEARTBEAT_FRESH_MS,
      });
      expect(isRunAlive(pendingRun(), beatFile)).toBe(false);
   });
});

describe('claimRunGm', () => {
   beforeEach(() => {
      globalThis.User = { create: vi.fn(async () => {}) };
   });

   it('creates the user once, as a Gamemaster, only in the test world', async () => {
      await claimRunGm(page);
      expect(User.create).toHaveBeenCalledExactlyOnceWith({
         name: 'Wiretap GM',
         role: 4,
      });
      game.world.id = 'live-campaign';
      await expect(claimRunGm(page)).rejects.toThrow(/refuses/);
      expect(User.create).toHaveBeenCalledTimes(1);
   });

   it('keeps an existing Gamemaster and refuses a lower role', async () => {
      const existing = {
         ...userOf(idOf(930), 'Wiretap GM', {}),
         role: 4,
      };
      users.push(existing);
      await expect(claimRunGm(page)).resolves.toBeUndefined();
      existing.role = 3;
      await expect(claimRunGm(page)).rejects.toThrow(
         'e2e refuses the user \'Wiretap GM\': it exists without the Gamemaster role.',
      );
      expect(User.create).not.toHaveBeenCalled();
   });
});

describe('settings skip and run order', () => {
   it('settingsSkip holds the keys whose own record is still pending', () => {
      mocked.gateKeys = ['wiretap.backupFolder'];
      mocked.fixtureKeys = ['core.moduleConfiguration'];
      writeRaw(pendingOf([packEntryOf('wiretap-e2e-1')]));
      expect(settingsSkip({ file })).toEqual(new Set([
         'wiretap.backupFolder',
         'core.moduleConfiguration',
         'core.compendiumConfiguration',
      ]));
      mocked.gateKeys = [];
      mocked.fixtureKeys = [];
      writeRaw(pendingOf([entryOf('Actor', 1)]));
      expect(settingsSkip({ file })).toEqual(new Set());
      expect(settingsSkip({ file: path.join(SCRATCH, `list-absent-${serial}.json`) })).toEqual(new Set());
   });

   it(
      'global setup restores in order before it starts the run, and looks for a live run again before the restores',
      async () => {
         await globalSetup({ workers: 1 });
         expect(mocked.calls).toEqual([
            'refuseLiveRun',
            'recordDataFolderListing',
            'execSync',
            'execSync',
            'installFixturePlugin',
            'ensureRunGm',
            'refuseLiveRun',
            'restorePendingFixtureRecord',
            'restorePendingGateRecord',
            'restorePendingRegistry',
            'refuseLiveRun',
            'restorePendingRun',
            'beginRun',
         ]);
      },
   );

   it('global setup refuses more than one worker before it touches anything', async () => {
      await expect(globalSetup({ workers: 2 })).rejects.toThrow(/one worker, not 2/);
      expect(mocked.calls).toEqual([]);
   });

   it('global setup returns the teardown, and the config names none', async () => {
      const teardown = await globalSetup({ workers: 1 });
      expect(config.globalTeardown).toBeUndefined();
      expect(mocked.calls).not.toContain('finalizeRegistry');
      await teardown();
      expect(mocked.calls.slice(-3)).toEqual([
         'finalizeRegistry',
         'finishRun',
         'checkDataFolderListing',
      ]);
   });

   it('the returned teardown stops the heartbeat even when it fails', async () => {
      stopHeartbeat.mockClear();
      const teardown = await globalSetup({ workers: 1 });
      expect(stopHeartbeat).not.toHaveBeenCalled();
      vi.mocked(finalizeRegistry).mockRejectedValueOnce(new Error('MOCK registry'));
      await expect(teardown()).rejects.toThrow('MOCK registry');
      expect(stopHeartbeat).toHaveBeenCalledTimes(1);
   });

   it('a live run stops the setup before the build', async () => {
      vi.mocked(refuseLiveRun).mockImplementationOnce(() => {
         throw new Error('MOCK alive');
      });
      await expect(globalSetup({ workers: 1 })).rejects.toThrow('MOCK alive');
      expect(mocked.calls).toEqual([]);
   });

   it('a setup step that throws runs no teardown step', async () => {
      vi.mocked(restorePendingRegistry).mockRejectedValueOnce(new Error('MOCK setup'));
      await expect(globalSetup({ workers: 1 })).rejects.toThrow('MOCK setup');
      expect(mocked.calls).not.toContain('finalizeRegistry');
      expect(mocked.calls).not.toContain('beginRun');
   });

   it('global teardown runs finishRun when finalizeRegistry throws and reports both failures', async () => {
      vi.mocked(finishRun).mockClear();
      vi.mocked(finalizeRegistry).mockImplementationOnce(async () => {
         throw new Error('MOCK registry');
      });
      await expect(globalTeardown()).rejects.toThrow('MOCK registry');
      expect(vi.mocked(finishRun)).toHaveBeenCalledTimes(1);
      vi.mocked(finalizeRegistry).mockImplementationOnce(async () => {
         throw new Error('MOCK registry');
      });
      vi.mocked(finishRun).mockImplementationOnce(async () => {
         throw new Error('MOCK settings');
      });
      const failure = await globalTeardown().catch((error) => error);
      expect(failure.message).toBe('MOCK registry\nMOCK settings');
      vi.mocked(finishRun).mockImplementationOnce(async () => {
         throw new Error('MOCK settings');
      });
      vi.mocked(checkDataFolderListing).mockImplementationOnce(() => {
         throw new Error('MOCK listing');
      });
      await expect(globalTeardown()).rejects.toThrow(new Error('MOCK settings\nMOCK listing'));
   });
});
