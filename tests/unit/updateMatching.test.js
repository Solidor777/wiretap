import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GATE_DENIED } from '$shared/protocol.js';
import { APPROVAL_DENIED, APPROVAL_STALE } from '$shared/writePermissions.js';
import { createGrantStore } from '~/bridge/approvals/grants.js';
import { createCallApproval, longDetailWarning } from '~/bridge/approvals/callApproval.js';
import { DRY_RUN_NAMES_MAX, MATCH_MAX, updateMatching } from '~/bridge/scripts/matching.js';
import { MockValidationError, installWriteWorld } from './mockWriteWorld.js';
import { settingsGetter } from './writePermissionsFixture.js';

/**
 * The pattern matcher the search builds for a pattern filter. A test that needs a pattern answer sets `answer`; the
 * worker does not exist in Node, so the matcher is replaced here.
 * @type {{ answer: (names: string[]) => boolean[] | null }}
 */
const pattern = vi.hoisted(() => ({ answer: (names) => names.map(() => true) }));

vi.mock('~/bridge/scripts/patternMatcher.js', () => ({
   createPatternMatcher: vi.fn(() => ({
      test: async (names) => pattern.answer(names),
      close: () => undefined,
   })),
}));

/** @type {string} The connection key of the asking session. */
const CONNECTION = 'A'.repeat(22);

/** @type {string} The id of the mock compendium of items. */
const PACK_ID = 'world.mockitems';

/** @type {ReturnType<typeof installWriteWorld>} The mocked world. */
let world;

/** @type {Record<string, unknown>} Stored setting values keyed by setting name; unnamed permissions answer allow. */
let stored;

/** @type {{ request: import('vitest').Mock, grants: object }} The fake approval service. */
let service;

/** @type {object} The call approval the tool receives. */
let approval;

/** @type {Map<string, object>} The compendium documents by uuid, found by `fromUuid` and `getDocument`. */
let packDocuments;

/**
 * Install a fresh approval service and call approval whose question answers with the given answer.
 * @param {object | (() => Promise<object>)} answer - The answer to give, or a function that runs when the GM is asked
 * and then answers.
 * @param {AbortSignal} [signal] - The call's signal.
 * @param {Set<string>} [written] - Receives the uuids the call records as written.
 * @returns {void}
 */
function answerWith(answer, signal, written) {
   service = {
      request: vi.fn(typeof answer === 'function' ? answer : async () => answer),
      grants: createGrantStore({ now: () => 1000 }),
   };
   approval = createCallApproval({
      connection: CONNECTION,
      signal,
      service,
      written,
   });
}

/**
 * Make a collection iterate its values, as Foundry's `Collection` does (`common/utils/collection.mjs:14`): the search
 * reads a world or embedded collection with `Array.from`.
 * @param {object} collection - A world collection of the mock world, or an embedded `Map`.
 * @returns {object} The same collection.
 */
function iterateValues(collection) {
   collection[Symbol.iterator] = () => collection.values()[Symbol.iterator]();
   return collection;
}

/**
 * Add a world Item with a price under `flags.world.price`.
 * @param {string} name - The item name, a `MOCK_` value.
 * @param {unknown} [price] - The price; omitted when undefined.
 * @returns {object} The live item.
 */
function addItem(name, price) {
   return world.add('Item', {
      name,
      type: 'weapon',
      ...(price === undefined ? {} : { flags: { world: { price } } }),
   });
}

/**
 * Add an embedded Item with a price to a parent.
 * @param {object} parent - The live parent.
 * @param {string} name - The name of the new item, a `MOCK_` value.
 * @param {number} price - The value stored under `flags.world.price`.
 * @returns {object} The embedded item.
 */
function addChildItem(parent, name, price) {
   return world.addChild(parent, 'Item', {
      name,
      type: 'weapon',
      flags: { world: { price } },
   });
}

/**
 * Add a compendium Item, loaded through the pack and found by its compendium uuid.
 * @param {string} name - The name of the new item, a `MOCK_` value.
 * @param {number} price - The value stored under `flags.world.price`.
 * @returns {object} The pack document.
 */
function addPackItem(name, price) {
   /** @type {object} The document, kept out of the world collection. */
   const document = new world.classes.Item({
      name,
      type: 'weapon',
      flags: { world: { price } },
   }, {
      pack: PACK_ID,
      restoring: true,
   });
   Object.defineProperty(document, 'uuid', { value: `Compendium.${PACK_ID}.Item.${document.id}` });
   packDocuments.set(document.uuid, document);
   return document;
}

/**
 * Set a value at a dotted path, creating the objects on the way.
 * @param {Record<string, unknown>} object - The object to fill.
 * @param {string} path - The dotted path.
 * @param {unknown} value - The value to set.
 * @returns {void}
 */
function setPath(object, path, value) {
   /** @type {string[]} The keys of the path. */
   const keys = path.split('.');
   /** @type {Record<string, unknown>} The object being filled. */
   let target = object;
   for (const key of keys.slice(0, -1)) {
      target[key] ??= {};
      target = target[key];
   }
   target[keys.at(-1)] = value;
}

/**
 * Install the mock compendium of items on `game.packs`.
 * @param {boolean} locked - Whether the pack is locked.
 * @returns {object} The installed compendium, with spies on `getIndex` and `getDocument`.
 */
function installPack(locked) {
   /** @type {object} The pack: its index answers the requested fields from each document's source. */
   const pack = {
      documentName: 'Item',
      collection: PACK_ID,
      title: 'MOCK Items',
      locked,
      getIndex: vi.fn(async ({ fields = [] } = {}) => [...packDocuments.values()].map((document) => {
         /** @type {Record<string, unknown>} The index entry. */
         const entry = {
            _id: document.id,
            uuid: document.uuid,
            name: document.name,
            type: document.type,
         };
         for (const field of fields) {
            /** @type {unknown} The value at the field path. */
            const value = field.split('.').reduce((node, key) => node?.[key], document.toObject());
            if (value !== undefined) {
               setPath(entry, field, value);
            }
         }
         return entry;
      })),
      getDocument: vi.fn(async (id) => [...packDocuments.values()].find((document) => document.id === id) ?? null),
   };
   game.packs.get = (id) => (id === PACK_ID ? pack : undefined);
   return pack;
}

/**
 * The write calls the mock world recorded: document updates and embedded updates.
 * @returns {string[]} The calls, as `<Class>.<call>`.
 */
function writeCalls() {
   return world.calls.filter((call) => call.endsWith('.update') || call.endsWith('.updateEmbeddedDocuments'));
}

/**
 * The price stored on a document.
 * @param {object} document - The live document.
 * @returns {unknown} The `flags.world.price` of its source.
 */
function priceOf(document) {
   return document._source.flags?.world?.price;
}

/**
 * List the leaf values of a change object as dotted paths, whether its keys are dotted or nested.
 * @param {Record<string, unknown>} object - The changes of one document.
 * @param {string} [prefix] - The path of the object.
 * @returns {Array<[string, unknown]>} Each leaf path and its value.
 */
function leavesOf(object, prefix = '') {
   return Object.entries(object).flatMap(([key, value]) => {
      /** @type {string} The dotted path of this key. */
      const path = `${prefix}${key}`;
      return value !== null && typeof value === 'object' && !Array.isArray(value)
         ? leavesOf(value, `${path}.`)
         : [[path, value]];
   });
}

/**
 * A field cleaner that leaves every value as given, as Foundry's cleaning does for a value already of its field's type.
 * @param {string} path - The dotted path of the value.
 * @param {unknown} value - The value given.
 * @returns {unknown} The same value.
 */
function keepValue(path, value) {
   return value;
}

/**
 * Compute what Foundry's dry-run `updateSource` returns: the cleaned changes that differ from the source, nested.
 * Foundry cleans each change against its field and diffs it with the source (`client/data/client-backend.mjs:246-262`,
 * `common/abstract/data.mjs:684`); the mock cleans with the given cleaner and diffs leaf by leaf, so a
 * partial object whose keys all hold their stored values has an empty diff.
 * @param {object} document - The live document.
 * @param {Record<string, unknown>} changes - The changes, nested or with dotted keys.
 * @param {(path: string, value: unknown) => unknown} clean - Cleans one leaf value as its field would.
 * @returns {Record<string, unknown>} The differences, nested; empty when nothing would change.
 */
function cleanedDiff(document, changes, clean) {
   /** @type {Record<string, unknown>} The differences found so far. */
   const diff = {};
   for (const [path, value] of leavesOf(changes)) {
      if (path === '_id') {
         continue;
      }
      /** @type {unknown} The value after cleaning against its field. */
      const cleaned = clean(path, value);
      if (path.split('.').reduce((node, key) => node?.[key], document._source) !== cleaned) {
         setPath(diff, path, cleaned);
      }
   }
   return diff;
}

/**
 * Give a document Foundry's `updateSource`, answering a dry run with the cleaned diff. A call that is not a dry run
 * throws, since a real one would change the source.
 * @param {object} document - The live document.
 * @param {(path: string, value: unknown) => unknown} clean - Cleans one leaf value as its field would.
 * @returns {void}
 */
function giveUpdateSource(document, clean) {
   document.updateSource = vi.fn((changes, options) => {
      if (options?.dryRun !== true) {
         throw new Error('MOCK updateSource is called only as a dry run.');
      }
      return cleanedDiff(document, changes, clean);
   });
}

/**
 * Make a document's update answer as Foundry's does: the client backend cleans the changes and drops an update whose
 * cleaned diff is empty (`client/data/client-backend.mjs:246-262`), and `Document#update` then returns
 * `updates.shift()`, undefined (`common/abstract/document.mjs:753`); otherwise the cleaned diff is written. The
 * document also gets the dry-run `updateSource` that reports the same diff.
 * @param {object} document - The live world document.
 * @param {(path: string, value: unknown) => unknown} [clean] - Cleans one leaf value as its field would; by default
 * every value is kept as given.
 * @returns {void}
 */
function diffUpdate(document, clean = keepValue) {
   /** @type {Function} The mock world's update of this document. */
   const write = document.update.getMockImplementation();
   giveUpdateSource(document, clean);
   document.update.mockImplementation(async (changes, options) => {
      /** @type {Record<string, unknown>} The cleaned changes that differ from the source. */
      const diff = cleanedDiff(document, changes, clean);
      return Object.keys(diff).length === 0 ? undefined : write(diff, options);
   });
}

/**
 * Make a parent's embedded update leave out of its answer each embedded document whose diff is empty, as Foundry's
 * client backend does (`client/data/client-backend.mjs:262`), and give each embedded document the dry-run
 * `updateSource` that reports the same diff.
 * @param {object} parent - The live parent.
 * @param {string} collection - The embedded collection name, for example `items`.
 * @returns {void}
 */
function diffEmbeddedUpdate(parent, collection) {
   for (const child of parent[collection].values()) {
      giveUpdateSource(child, keepValue);
   }
   /** @type {Function} The mock world's embedded update of this parent. */
   const write = parent.updateEmbeddedDocuments.getMockImplementation();
   parent.updateEmbeddedDocuments.mockImplementation(async (name, updates) => write(
      name,
      updates.filter((update) => {
         /** @type {object} The embedded document the update names. */
         const child = parent[collection].get(update._id);
         return Object.keys(cleanedDiff(child, update, keepValue)).length > 0;
      }),
   ));
}

/**
 * The search arguments that match the items priced 100 to 500.
 * @type {{ documentName: string, filters: string[] }}
 */
const PRICED = {
   documentName: 'Item',
   filters: [
      'flags.world.price>=100',
      'flags.world.price<=500',
   ],
};

/**
 * The change that raises a price by ten percent.
 * @type {Array<{ path: string, op: string, value: string }>}
 */
const RAISE = [
   {
      path: 'flags.world.price',
      op: '*=',
      value: '1.1',
   },
];

/**
 * A change whose quoted value alone passes 500 characters, so the approval detail is long and the result warns.
 * @type {Array<{ path: string, value: string }>}
 */
const LONG_CHANGES = [
   {
      path: 'flags.world.note',
      value: JSON.stringify('x'.repeat(600)),
   },
];

beforeEach(() => {
   world = installWriteWorld(vi.fn, { userId: 'MOCKGM0000000001' });
   /** @type {Function} The world collection lookup of the mock world. */
   const collectionOf = game.collections.get;
   game.collections.get = (name) => {
      /** @type {object | undefined} The collection, made to iterate its values. */
      const collection = collectionOf(name);
      return collection === undefined ? undefined : iterateValues(collection);
   };
   packDocuments = new Map();
   /** @type {Function} The world uuid lookup of the mock world. */
   const worldUuid = globalThis.fromUuid;
   globalThis.fromUuid = vi.fn(async (uuid) => packDocuments.get(uuid) ?? worldUuid(uuid));
   stored = {};
   game.settings.get = (module, key) => settingsGetter(stored)(module, key);
   pattern.answer = (names) => names.map(() => true);
   answerWith({
      answer: 'once',
      route: 'window',
   });
});

afterEach(() => {
   vi.restoreAllMocks();
   for (const name of [
      'CONST',
      'CONFIG',
      'fromUuid',
      'game',
   ]) {
      delete globalThis[name];
   }
});

describe('updateMatching limits', () => {
   it('exports the match cap and the dry-run name count', () => {
      expect(MATCH_MAX).toBe(1000);
      expect(DRY_RUN_NAMES_MAX).toBe(10);
   });
});

describe('updateMatching dry run and counting', () => {
   it('a dry run returns the count and the first 10 names and asks nothing', async () => {
      stored.worldChanges = 'ask';
      /** @type {string[]} The names of the twelve priced items, in name order. */
      const names = Array.from({ length: 12 }, (unused, index) => `MOCK_item_${String(index + 1).padStart(2, '0')}`);
      for (const name of names.toReversed()) {
         addItem(name, 200);
      }
      addItem('MOCK_item_cheap', 5);
      expect(await updateMatching({
         ...PRICED,
         changes: RAISE,
         dryRun: true,
         approval,
      })).toEqual({
         dryRun: true,
         count: 12,
         names: names.slice(0, 10),
      });
      expect(service.request).not.toHaveBeenCalled();
      expect(writeCalls()).toEqual([]);
   });

   it('refuses more than 1,000 matches with MATCH_LIMIT and the count, writing nothing', async () => {
      stored.worldChanges = 'ask';
      for (let index = 0; index < 1001; index += 1) {
         addItem(`MOCK_item_${String(index).padStart(4, '0')}`, 200);
      }
      await expect(updateMatching({
         ...PRICED,
         changes: RAISE,
         approval,
      })).rejects.toMatchObject({
         code: 'MATCH_LIMIT',
         message: expect.stringContaining('1001'),
      });
      await expect(updateMatching({
         ...PRICED,
         changes: RAISE,
         dryRun: true,
         approval,
      })).rejects.toMatchObject({ code: 'MATCH_LIMIT' });
      expect(service.request).not.toHaveBeenCalled();
      expect(writeCalls()).toEqual([]);
   }, 60_000);

   it('pages through the whole search past the scan and export caps', async () => {
      for (let index = 0; index < 2500; index += 1) {
         addItem(`MOCK_item_${String(index).padStart(4, '0')}`, index % 25 < 4 ? 250 : 900);
      }
      expect(await updateMatching({
         ...PRICED,
         changes: RAISE,
         dryRun: true,
         approval,
      })).toMatchObject({
         dryRun: true,
         count: 400,
      });
   }, 60_000);
});

describe('updateMatching approval', () => {
   it('asks once with the count, the filters and the changes', async () => {
      stored.worldChanges = 'ask';
      addItem('MOCK_item_a', 100);
      addItem('MOCK_item_b', 250);
      addItem('MOCK_item_c', 500);
      addItem('MOCK_item_d', 900);
      await updateMatching({
         ...PRICED,
         changes: RAISE,
         reason: 'raise prices',
         approval,
      });
      expect(service.request).toHaveBeenCalledTimes(1);
      expect(service.request.mock.calls[0][0]).toMatchObject({
         keys: ['world.change'],
         reason: 'raise prices',
      });
      /** @type {string} The detail the GM is shown. */
      const detail = service.request.mock.calls[0][0].detail;
      expect(detail.startsWith(
         'update_matching: 3 Item documents; changes: ' +
            `${JSON.stringify('flags.world.price')} *= ${JSON.stringify('1.1')}`,
      )).toBe(true);
      /** @type {number} Where the changes end: the filters come after them. */
      const changesEnd = detail.indexOf(JSON.stringify('1.1')) + JSON.stringify('1.1').length;
      for (const filter of PRICED.filters) {
         expect(detail.indexOf(JSON.stringify(filter)), filter).toBeGreaterThanOrEqual(changesEnd);
      }
      expect(writeCalls()).toEqual([
         'Item.update',
         'Item.update',
         'Item.update',
      ]);
   });

   it('shows a 500-character query and the changes whole in the detail, and warns in the result', async () => {
      stored.worldChanges = 'ask';
      /** @type {string} A 500-character name, matched by a query of the whole name. */
      const longName = `MOCK_${'x'.repeat(495)}`;
      addItem(longName, 100);
      /** @type {object} The tool's result. */
      const result = await updateMatching({
         documentName: 'Item',
         query: longName,
         changes: RAISE,
         approval,
      });
      expect(service.request).toHaveBeenCalledTimes(1);
      /** @type {string} The detail the GM is shown. */
      const detail = service.request.mock.calls[0][0].detail;
      expect(detail.length).toBeGreaterThan(500);
      expect(detail).toContain(`changes: ${JSON.stringify('flags.world.price')} *= ${JSON.stringify('1.1')}`);
      expect(detail.endsWith(`query=${JSON.stringify(longName)}`)).toBe(true);
      expect(Object.keys(result)[0]).toBe('warnings');
      expect(result.warnings).toEqual([longDetailWarning(detail, 'window')]);
   });

   it('quotes a filter that holds "; changes:", after the real changes', async () => {
      stored.worldChanges = 'ask';
      addItem('MOCK_item_a', 100);
      /** @type {string} A filter that matches every name and carries text shaped like a changes section. */
      const forged = 'name!=x; changes: img = "ok"';
      await updateMatching({
         documentName: 'Item',
         query: 'MOCK_item_a',
         filters: [forged],
         changes: RAISE,
         approval,
      });
      expect(service.request).toHaveBeenCalledTimes(1);
      /** @type {string} The detail the GM is shown. */
      const detail = service.request.mock.calls[0][0].detail;
      /** @type {string} The real changes section, which opens the detail. */
      const realChanges =
         'update_matching: 1 Item documents; changes: ' +
         `${JSON.stringify('flags.world.price')} *= ${JSON.stringify('1.1')}`;
      expect(detail.startsWith(realChanges)).toBe(true);
      /** @type {number} Where the quoted filter starts. */
      const quoted = detail.indexOf(JSON.stringify(forged));
      expect(quoted).toBeGreaterThanOrEqual(realChanges.length);
      /** @type {string} The detail with the quoted filter taken out. */
      const outsideQuotes = detail.slice(0, quoted) + detail.slice(quoted + JSON.stringify(forged).length);
      expect(outsideQuotes.split('changes:')).toHaveLength(2);
   });

   it('under Ask, asks with the whole long changes and starts the result with the warning', async () => {
      stored.worldChanges = 'ask';
      /** @type {object} The one match. */
      const item = addItem('MOCK_item_a', 100);
      /** @type {object} The tool's result. */
      const result = await updateMatching({
         documentName: 'Item',
         changes: LONG_CHANGES,
         approval,
      });
      expect(service.request).toHaveBeenCalledTimes(1);
      /** @type {string} The detail the GM is shown. */
      const detail = service.request.mock.calls[0][0].detail;
      expect(detail).toContain(JSON.stringify(LONG_CHANGES[0].value));
      expect(result).toEqual({
         warnings: [longDetailWarning(detail, 'window')],
         changed: 1,
         failed: 0,
         rows: [
            {
               uuid: item.uuid,
               changed: ['flags.world.note'],
            },
         ],
      });
      expect(Object.keys(result)[0]).toBe('warnings');
      expect(result.warnings[0]).toMatch(new RegExp(`^WARNING: The GM was shown a ${detail.length}-character change`));
      expect(item._source.flags.world.note).toBe('x'.repeat(600));
   });

   it('a dry run of long changes gives the same warning in advance, first in its result', async () => {
      stored.worldChanges = 'ask';
      addItem('MOCK_item_a', 100);
      /** @type {object} The dry run's result. */
      const result = await updateMatching({
         documentName: 'Item',
         changes: LONG_CHANGES,
         dryRun: true,
         approval,
      });
      /** @type {string} The detail the real run shows. */
      const detail = `update_matching: 1 Item documents; changes: ${JSON.stringify('flags.world.note')} = ` +
         `${JSON.stringify(LONG_CHANGES[0].value)}; filters: none`;
      expect(result).toEqual({
         warnings: [longDetailWarning(detail, undefined)],
         dryRun: true,
         count: 1,
         names: ['MOCK_item_a'],
      });
      expect(Object.keys(result)[0]).toBe('warnings');
      expect(service.request).not.toHaveBeenCalled();
      expect(writeCalls()).toEqual([]);
   });

   it('a dry run of short changes carries no warning', async () => {
      stored.worldChanges = 'ask';
      addItem('MOCK_item_a', 100);
      expect(await updateMatching({
         documentName: 'Item',
         changes: RAISE,
         dryRun: true,
         approval,
      })).toEqual({
         dryRun: true,
         count: 1,
         names: ['MOCK_item_a'],
      });
   });

   it('under Always allow, writes long changes with no question and no warning', async () => {
      stored.worldChanges = 'allow';
      /** @type {object} The one match. */
      const item = addItem('MOCK_item_a', 100);
      expect(await updateMatching({
         documentName: 'Item',
         changes: LONG_CHANGES,
         approval,
      })).toEqual({
         changed: 1,
         failed: 0,
         rows: [
            {
               uuid: item.uuid,
               changed: ['flags.world.note'],
            },
         ],
      });
      expect(service.request).not.toHaveBeenCalled();
      expect(item._source.flags.world.note).toBe('x'.repeat(600));
   });

   it('the real run searches again and asks with the count it finds', async () => {
      stored.worldChanges = 'ask';
      addItem('MOCK_item_a', 100);
      addItem('MOCK_item_b', 250);
      addItem('MOCK_item_c', 500);
      expect(await updateMatching({
         ...PRICED,
         changes: RAISE,
         dryRun: true,
         approval,
      })).toMatchObject({ count: 3 });
      addItem('MOCK_item_d', 300);
      await updateMatching({
         ...PRICED,
         changes: RAISE,
         approval,
      });
      expect(service.request).toHaveBeenCalledTimes(1);
      expect(service.request.mock.calls[0][0].detail).toMatch(/^update_matching: 4 Item documents/);
   });

   it('a change while the GM is asked is APPROVAL_STALE and writes nothing', async () => {
      stored.worldChanges = 'ask';
      addItem('MOCK_item_a', 100);
      addItem('MOCK_item_b', 250);
      addItem('MOCK_item_c', 500);
      answerWith(async () => {
         addItem('MOCK_item_d', 300);
         return {
            answer: 'once',
            route: 'window',
         };
      });
      await expect(updateMatching({
         ...PRICED,
         changes: RAISE,
         approval,
      })).rejects.toMatchObject({ code: APPROVAL_STALE });
      expect(service.request).toHaveBeenCalledTimes(1);
      expect(writeCalls()).toEqual([]);
   });

   it('a new embedded match under a parent that already had one is APPROVAL_STALE and writes nothing', async () => {
      stored.worldChanges = 'ask';
      /** @type {object} The actor that holds the matches. */
      const actor = world.add('Actor', {
         name: 'MOCK_actor_a',
         type: 'npc',
      });
      addChildItem(actor, 'MOCK_item_a', 100);
      iterateValues(actor.items);
      answerWith(async () => {
         addChildItem(actor, 'MOCK_item_b', 200);
         return {
            answer: 'once',
            route: 'window',
         };
      });
      await expect(updateMatching({
         ...PRICED,
         parentType: 'Actor',
         changes: RAISE,
         approval,
      })).rejects.toMatchObject({ code: APPROVAL_STALE });
      expect(service.request).toHaveBeenCalledTimes(1);
      expect(writeCalls()).toEqual([]);
   });

   it('a dropped embedded match under a parent that keeps another is APPROVAL_STALE and writes nothing', async () => {
      stored.worldChanges = 'ask';
      /** @type {object} The actor that holds the matches. */
      const actor = world.add('Actor', {
         name: 'MOCK_actor_a',
         type: 'npc',
      });
      addChildItem(actor, 'MOCK_item_a', 100);
      /** @type {object} The embedded match removed while the GM is asked. */
      const dropped = addChildItem(actor, 'MOCK_item_b', 200);
      iterateValues(actor.items);
      answerWith(async () => {
         actor.items.delete(dropped.id);
         return {
            answer: 'once',
            route: 'window',
         };
      });
      await expect(updateMatching({
         ...PRICED,
         parentType: 'Actor',
         changes: RAISE,
         approval,
      })).rejects.toMatchObject({ code: APPROVAL_STALE });
      expect(service.request).toHaveBeenCalledTimes(1);
      expect(writeCalls()).toEqual([]);
   });

   it('shows control, bidirectional and format characters in quoted agent text as \\uXXXX escapes', async () => {
      stored.worldChanges = 'ask';
      addItem('MOCK_item_a', 100);
      /**
       * Every character the detail escapes: DEL, C1 controls, line separators, bidi marks and other Unicode format
       * characters (the Arabic letter mark, a zero-width space, the byte order mark).
       * @type {string}
       */
      const hidden = String.fromCharCode(
         0x7f,
         0x80,
         0x85,
         0x9f,
         0x2028,
         0x2029,
         0x061c,
         0x200b,
         0xfeff,
         0x200e,
         0x200f,
         0x202a,
         0x202b,
         0x202c,
         0x202d,
         0x202e,
         0x2066,
         0x2067,
         0x2068,
         0x2069,
      );
      /** @type {RegExp} Matches any one of the hidden characters, everywhere it occurs. */
      const hiddenPattern = new RegExp(`[${hidden}]`, 'g');
      /** @type {RegExp} Matches any one of the hidden characters; not global, so a test keeps no position. */
      const anyHidden = new RegExp(`[${hidden}]`);
      /** @type {string} The JSON text of a value that holds every hidden character. */
      const valueText = JSON.stringify(`MOCK_${hidden}_note`);
      /** @type {string} A filter that matches every name and holds every hidden character. */
      const filter = `name!=MOCK_${hidden}_none`;
      await updateMatching({
         documentName: 'Item',
         query: 'MOCK_item_a',
         filters: [filter],
         changes: [
            {
               path: 'flags.world.note',
               value: valueText,
            },
         ],
         approval,
      });
      expect(service.request).toHaveBeenCalledTimes(1);
      /** @type {string} The detail the GM is shown, in lower case so the escape's hex case does not matter. */
      const detail = service.request.mock.calls[0][0].detail.toLowerCase();
      expect(detail).not.toMatch(anyHidden);
      for (const piece of [
         valueText,
         filter,
      ]) {
         /** @type {string} The piece in JSON string form with each hidden character as its \\uXXXX escape. */
         const shown = JSON.stringify(piece).replace(hiddenPattern, (character) =>
            `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
         expect(detail, piece).toContain(shown.toLowerCase());
      }
   });

   it('Always deny refuses with GATE_DENIED before any ask', async () => {
      stored.worldChanges = 'deny';
      addItem('MOCK_item_a', 100);
      await expect(updateMatching({
         ...PRICED,
         changes: RAISE,
         approval,
      })).rejects.toMatchObject({
         code: GATE_DENIED,
         message: expect.stringContaining('worldChanges'),
      });
      expect(service.request).not.toHaveBeenCalled();
      expect(writeCalls()).toEqual([]);
   });

   it('a cancelled call stops writing', async () => {
      stored.worldChanges = 'ask';
      addItem('MOCK_item_a', 100);
      addItem('MOCK_item_b', 250);
      /** @type {AbortController} The call's cancel, fired after the GM answers. */
      const controller = new AbortController();
      answerWith(async () => {
         controller.abort();
         return {
            answer: 'once',
            route: 'window',
         };
      }, controller.signal);
      await expect(updateMatching({
         ...PRICED,
         changes: RAISE,
         approval,
         signal: controller.signal,
      })).rejects.toMatchObject({ code: APPROVAL_DENIED });
      expect(writeCalls()).toEqual([]);
   });

   it('a cancel between parents fails with WRITE_NOT_APPLIED naming what was written, and writes nothing more',
      async () => {
         stored.worldChanges = 'ask';
         /** @type {AbortController} The call's cancel, fired by the first parent's write. */
         const controller = new AbortController();
         /** @type {Set<string>} The uuids the call records as written. */
         const written = new Set();
         answerWith({
            answer: 'once',
            route: 'window',
         }, controller.signal, written);
         /** @type {object[]} The two actors that hold the items. */
         const actors = [
            world.add('Actor', {
               name: 'MOCK_actor_a',
               type: 'npc',
            }),
            world.add('Actor', {
               name: 'MOCK_actor_b',
               type: 'npc',
            }),
         ];
         /** @type {object[]} The embedded matches, one per actor, in match order. */
         const children = [
            addChildItem(actors[0], 'MOCK_item_a', 100),
            addChildItem(actors[1], 'MOCK_item_b', 200),
         ];
         for (const actor of actors) {
            iterateValues(actor.items);
            /** @type {Function} The mock world's embedded update of this actor. */
            const write = actor.updateEmbeddedDocuments.getMockImplementation();
            // Whichever parent is written first cancels the call once its write is sent.
            actor.updateEmbeddedDocuments.mockImplementation(async (...args) => {
               controller.abort();
               return write(...args);
            });
         }
         /** @type {unknown} What the call threw. */
         const thrown = await updateMatching({
            ...PRICED,
            parentType: 'Actor',
            changes: RAISE,
            approval,
            signal: controller.signal,
         }).then(() => undefined, (error) => error);
         expect(thrown).toMatchObject({ code: 'WRITE_NOT_APPLIED' });
         expect(thrown.message).toContain(children[0].uuid);
         expect(thrown.message).not.toContain(actors[1].uuid);
         expect([...written]).toEqual([children[0].uuid]);
         expect(service.request).toHaveBeenCalledTimes(1);
         expect(writeCalls()).toEqual(['Actor.updateEmbeddedDocuments']);
         expect(actors[1].updateEmbeddedDocuments).not.toHaveBeenCalled();
      });
});

describe('updateMatching guard', () => {
   it('every gate still applies: an ownership change is GATE_DENIED while allowOwnershipWrites is off', async () => {
      addItem('MOCK_item_a', 100);
      await expect(updateMatching({
         ...PRICED,
         changes: [
            {
               path: 'ownership.default',
               value: '3',
            },
         ],
         approval,
      })).rejects.toMatchObject({ code: GATE_DENIED });
      expect(service.request).not.toHaveBeenCalled();
      expect(writeCalls()).toEqual([]);
   });

   it('refuses a change to _stats with STATS_READ_ONLY', async () => {
      addItem('MOCK_item_a', 100);
      await expect(updateMatching({
         ...PRICED,
         changes: [
            {
               path: '_stats.modifiedTime',
               value: '5',
            },
         ],
         approval,
      })).rejects.toMatchObject({ code: 'STATS_READ_ONLY' });
      expect(writeCalls()).toEqual([]);
   });

   it('refuses _id with PATH_UNSAFE_SEGMENT, on a world and an embedded match, asking nothing', async () => {
      stored.worldChanges = 'ask';
      addItem('MOCK_item_a', 100);
      /** @type {object} The actor that holds an embedded match. */
      const actor = world.add('Actor', {
         name: 'MOCK_actor_a',
         type: 'npc',
      });
      addChildItem(actor, 'MOCK_item_b', 200);
      iterateValues(actor.items);
      for (const parentType of [
         undefined,
         'Actor',
      ]) {
         await expect(updateMatching({
            ...PRICED,
            ...(parentType === undefined ? {} : { parentType }),
            changes: [
               {
                  path: '_id',
                  value: '"MOCKNEWID0000001"',
               },
            ],
            approval,
         }), String(parentType)).rejects.toMatchObject({ code: 'PATH_UNSAFE_SEGMENT' });
      }
      expect(service.request).not.toHaveBeenCalled();
      expect(writeCalls()).toEqual([]);
   });

   it('refuses flags.wiretap with GATE_DENIED, on a world and an embedded match, asking nothing', async () => {
      stored.worldChanges = 'ask';
      addItem('MOCK_item_a', 100);
      /** @type {object} The actor that holds an embedded match. */
      const actor = world.add('Actor', {
         name: 'MOCK_actor_a',
         type: 'npc',
      });
      addChildItem(actor, 'MOCK_item_b', 200);
      iterateValues(actor.items);
      for (const parentType of [
         undefined,
         'Actor',
      ]) {
         await expect(updateMatching({
            ...PRICED,
            ...(parentType === undefined ? {} : { parentType }),
            changes: [
               {
                  path: 'flags.wiretap.x',
                  value: '1',
               },
            ],
            approval,
         }), String(parentType)).rejects.toMatchObject({
            code: GATE_DENIED,
            message: expect.stringContaining('flags.wiretap'),
         });
      }
      expect(service.request).not.toHaveBeenCalled();
      expect(writeCalls()).toEqual([]);
   });

   it('refuses with PATTERN_TIMEOUT when a pattern filter passes its time', async () => {
      addItem('MOCK_item_a', 100);
      pattern.answer = () => null;
      await expect(updateMatching({
         documentName: 'Item',
         filters: ['name~/^MOCK/'],
         changes: RAISE,
         approval,
      })).rejects.toMatchObject({ code: 'PATTERN_TIMEOUT' });
      expect(service.request).not.toHaveBeenCalled();
      expect(writeCalls()).toEqual([]);
   });
});

describe('updateMatching changes', () => {
   it('computes += and *= from the current number', async () => {
      /** @type {object} The item raised by an addition. */
      const added = addItem('MOCK_item_add', 100);
      expect(await updateMatching({
         documentName: 'Item',
         query: 'MOCK_item_add',
         changes: [
            {
               path: 'flags.world.price',
               op: '+=',
               value: '5',
            },
         ],
         approval,
      })).toMatchObject({
         changed: 1,
         failed: 0,
      });
      expect(priceOf(added)).toBe(105);
      /** @type {object} The item raised by a multiplication. */
      const doubled = addItem('MOCK_item_double', 100);
      expect(await updateMatching({
         documentName: 'Item',
         query: 'MOCK_item_double',
         changes: [
            {
               path: 'flags.world.price',
               op: '*=',
               value: '2',
            },
         ],
         approval,
      })).toMatchObject({
         changed: 1,
         failed: 0,
      });
      expect(priceOf(doubled)).toBe(200);
   });

   it('sets a value with = and with no op', async () => {
      /** @type {object} The item whose price is set. */
      const item = addItem('MOCK_item_a', 100);
      await updateMatching({
         documentName: 'Item',
         changes: [
            {
               path: 'flags.world.price',
               value: '42',
            },
         ],
         approval,
      });
      expect(priceOf(item)).toBe(42);
   });

   it('refuses a += or *= value that is not a finite number with ARGS_INVALID', async () => {
      addItem('MOCK_item_a', 100);
      for (const [op, value] of [
         [
            '+=',
            '"five"',
         ],
         [
            '*=',
            'null',
         ],
         [
            '*=',
            'not json',
         ],
      ]) {
         await expect(updateMatching({
            documentName: 'Item',
            changes: [
               {
                  path: 'flags.world.price',
                  op,
                  value,
               },
            ],
            approval,
         })).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      }
      expect(writeCalls()).toEqual([]);
   });

   it('fails a document whose value is missing or not a number for += and *=, and writes the rest', async () => {
      /** @type {object[]} The two items with a numeric price. */
      const good = [
         addItem('MOCK_item_a', 100),
         addItem('MOCK_item_b', 200),
      ];
      /** @type {object} The item whose price is text. */
      const bad = addItem('MOCK_item_c', 'cheap');
      /** @type {object} The result of the call. */
      const result = await updateMatching({
         documentName: 'Item',
         type: 'weapon',
         changes: [
            {
               path: 'flags.world.price',
               op: '+=',
               value: '1',
            },
         ],
         approval,
      });
      expect(result).toMatchObject({
         changed: 2,
         failed: 1,
         failures: [
            {
               target: bad.uuid,
               code: 'VALUE_NOT_NUMBER',
            },
         ],
      });
      expect(good.map(priceOf)).toEqual([
         101,
         201,
      ]);
      expect(priceOf(bad)).toBe('cheap');
      /** @type {object} An item with no price at all. */
      const missing = addItem('MOCK_item_none');
      expect(await updateMatching({
         documentName: 'Item',
         query: 'MOCK_item_none',
         changes: [
            {
               path: 'flags.world.price',
               op: '*=',
               value: '2',
            },
         ],
         approval,
      })).toMatchObject({
         changed: 0,
         failed: 1,
         failures: [
            {
               target: missing.uuid,
               code: 'VALUE_NOT_NUMBER',
            },
         ],
      });
   });

   it("fails a document Foundry's validation rejects, and writes the rest", async () => {
      /** @type {object} An item Foundry's validation accepts. */
      const good = addItem('MOCK_item_a', 100);
      /** @type {object} An item whose validation fails. */
      const bad = addItem('MOCK_item_b', 200);
      bad.validate = vi.fn(() => {
         throw new MockValidationError({ 'flags.world.price': 'must be an integer' });
      });
      /** @type {object} The result of the call. */
      const result = await updateMatching({
         ...PRICED,
         changes: RAISE,
         approval,
      });
      expect(result).toMatchObject({
         changed: 1,
         failed: 1,
         failures: [
            {
               target: bad.uuid,
               code: 'VALIDATION_FAILED',
            },
         ],
      });
      expect(good.update).toHaveBeenCalledTimes(1);
      expect(bad.update).not.toHaveBeenCalled();
   });

   it('reports failures capped at 10 with the true failed count', async () => {
      addItem('MOCK_item_good', 100);
      for (let index = 0; index < 12; index += 1) {
         addItem(`MOCK_item_bad_${String(index).padStart(2, '0')}`, 'cheap');
      }
      /** @type {object} The result of the call. */
      const result = await updateMatching({
         documentName: 'Item',
         changes: [
            {
               path: 'flags.world.price',
               op: '+=',
               value: '1',
            },
         ],
         approval,
      });
      expect(result.changed).toBe(1);
      expect(result.failed).toBe(12);
      expect(result.failures).toHaveLength(10);
   });

   it('names failed documents under target, never uuid, so the write log does not list them as written', async () => {
      addItem('MOCK_item_bad', 'cheap');
      /** @type {object} The result of the call. */
      const result = await updateMatching({
         documentName: 'Item',
         changes: [
            {
               path: 'flags.world.price',
               op: '+=',
               value: '1',
            },
         ],
         approval,
      });
      expect(Object.keys(result.failures[0])).toEqual([
         'target',
         'code',
         'message',
      ]);
      expect(JSON.stringify(result.failures)).not.toContain('"uuid"');
   });

   it('counts a document Foundry did not update as a WRITE_NOT_APPLIED failure, not as changed', async () => {
      /** @type {object} The item Foundry updates. */
      const good = addItem('MOCK_item_a', 100);
      /** @type {object} The item whose update Foundry does not apply. */
      const skipped = addItem('MOCK_item_b', 200);
      skipped.update.mockImplementation(async () => undefined);
      /** @type {object} The result of the call. */
      const result = await updateMatching({
         ...PRICED,
         changes: RAISE,
         approval,
      });
      expect(result).toMatchObject({
         changed: 1,
         failed: 1,
         failures: [
            {
               target: skipped.uuid,
               code: 'WRITE_NOT_APPLIED',
            },
         ],
      });
      expect(priceOf(good)).toBeCloseTo(110);
   });

   it('counts an embedded match Foundry did not update as a WRITE_NOT_APPLIED failure', async () => {
      /** @type {object} The actor that holds the matches. */
      const actor = world.add('Actor', {
         name: 'MOCK_actor_a',
         type: 'npc',
      });
      addChildItem(actor, 'MOCK_item_a', 100);
      /** @type {object} The embedded match Foundry leaves out of its answer. */
      const skipped = addChildItem(actor, 'MOCK_item_b', 200);
      iterateValues(actor.items);
      actor.updateEmbeddedDocuments.mockImplementation(async (name, updates) => Promise.all(updates
         .filter((update) => update._id !== skipped.id)
         .map(({ _id, ...changes }) => actor.items.get(_id).update(changes))));
      expect(await updateMatching({
         ...PRICED,
         parentType: 'Actor',
         changes: RAISE,
         approval,
      })).toMatchObject({
         changed: 1,
         failed: 1,
         failures: [
            {
               target: skipped.uuid,
               code: 'WRITE_NOT_APPLIED',
            },
         ],
      });
   });

   it('returns the written documents as { uuid, changed } rows and keeps failed ones out of them', async () => {
      /** @type {object[]} The two items written. */
      const written = [
         addItem('MOCK_item_a', 100),
         addItem('MOCK_item_b', 200),
      ];
      /** @type {object} The item whose price is text, which fails. */
      const bad = addItem('MOCK_item_c', 'cheap');
      /** @type {object} The result of the call. */
      const result = await updateMatching({
         documentName: 'Item',
         changes: [
            {
               path: 'flags.world.price',
               op: '+=',
               value: '1',
            },
         ],
         approval,
      });
      expect(result.rows).toEqual(written.map((item) => ({
         uuid: item.uuid,
         changed: ['flags.world.price'],
      })));
      expect(result.failures).toEqual([
         expect.objectContaining({ target: bad.uuid }),
      ]);
      expect(JSON.stringify(result.rows)).not.toContain(bad.uuid);
   });

   it('names each written embedded match in the rows by its own uuid', async () => {
      /** @type {object} The actor that holds the matches. */
      const actor = world.add('Actor', {
         name: 'MOCK_actor_a',
         type: 'npc',
      });
      /** @type {object[]} The two embedded matches. */
      const children = [
         addChildItem(actor, 'MOCK_item_a', 100),
         addChildItem(actor, 'MOCK_item_b', 200),
      ];
      iterateValues(actor.items);
      /** @type {object} The result of the call. */
      const result = await updateMatching({
         ...PRICED,
         parentType: 'Actor',
         changes: RAISE,
         approval,
      });
      expect(result.rows).toEqual(children.map((child) => ({
         uuid: child.uuid,
         changed: ['flags.world.price'],
      })));
   });

   it('reports a match whose write changes nothing as a row with changed [], not as a failure', async () => {
      /** @type {object} The item that already holds the value set. */
      const same = addItem('MOCK_item_a', 100);
      /** @type {object} The item the set changes. */
      const other = addItem('MOCK_item_b', 200);
      for (const item of [
         same,
         other,
      ]) {
         diffUpdate(item);
      }
      /** @type {object} The result of the call. */
      const result = await updateMatching({
         ...PRICED,
         changes: [
            {
               path: 'flags.world.price',
               value: '100',
            },
         ],
         approval,
      });
      expect(result.rows).toEqual([
         {
            uuid: same.uuid,
            changed: [],
         },
         {
            uuid: other.uuid,
            changed: ['flags.world.price'],
         },
      ]);
      expect(result.failed).toBe(0);
      expect(result.failures).toBeUndefined();
      expect(priceOf(other)).toBe(100);
   });

   it('reports *= 1 and += 0 as rows with changed [], not as failures', async () => {
      /** @type {object[]} The two items in the price range. */
      const items = [
         addItem('MOCK_item_a', 100),
         addItem('MOCK_item_b', 250),
      ];
      for (const item of items) {
         diffUpdate(item);
      }
      for (const [op, value] of [
         [
            '*=',
            '1',
         ],
         [
            '+=',
            '0',
         ],
      ]) {
         /** @type {object} The result of the call. */
         const result = await updateMatching({
            ...PRICED,
            changes: [
               {
                  path: 'flags.world.price',
                  op,
                  value,
               },
            ],
            approval,
         });
         expect(result.rows, op).toEqual(items.map((item) => ({
            uuid: item.uuid,
            changed: [],
         })));
         expect(result.failed, op).toBe(0);
         expect(result.failures, op).toBeUndefined();
      }
      expect(items.map(priceOf)).toEqual([
         100,
         250,
      ]);
   });

   it('reports an embedded match whose write changes nothing as a row with changed [], not as a failure', async () => {
      /** @type {object} The actor that holds the matches. */
      const actor = world.add('Actor', {
         name: 'MOCK_actor_a',
         type: 'npc',
      });
      /** @type {object[]} The two embedded matches. */
      const children = [
         addChildItem(actor, 'MOCK_item_a', 100),
         addChildItem(actor, 'MOCK_item_b', 200),
      ];
      iterateValues(actor.items);
      diffEmbeddedUpdate(actor, 'items');
      /** @type {object} The result of the call. */
      const result = await updateMatching({
         ...PRICED,
         parentType: 'Actor',
         changes: [
            {
               path: 'flags.world.price',
               op: '*=',
               value: '1',
            },
         ],
         approval,
      });
      expect(result.rows).toEqual(children.map((child) => ({
         uuid: child.uuid,
         changed: [],
      })));
      expect(result.failed).toBe(0);
      expect(result.failures).toBeUndefined();
   });
   it('reports a match whose trimmed name Foundry cleans to the stored one as a row with changed []', async () => {
      /** @type {object} The item whose name the trimmed value already holds. */
      const same = addItem('MOCK_item_a', 100);
      /** @type {object} The item whose name the change does alter, though Foundry drops its update. */
      const dropped = addItem('MOCK_item_b', 200);
      /**
       * Trim a string name, as a `StringField` with `trim: true` cleans it (`common/data/fields.mjs:1765`).
       * @param {string} path - The dotted path of the value.
       * @param {unknown} value - The value given.
       * @returns {unknown} The trimmed name, or the value as given.
       */
      const trimName = (path, value) => (path === 'name' && typeof value === 'string' ? value.trim() : value);
      for (const item of [
         same,
         dropped,
      ]) {
         diffUpdate(item, trimName);
      }
      dropped.update.mockImplementation(async () => undefined);
      /** @type {object} The result of the call. */
      const result = await updateMatching({
         ...PRICED,
         changes: [
            {
               path: 'name',
               value: JSON.stringify('MOCK_item_a  '),
            },
         ],
         approval,
      });
      expect(result.rows).toEqual([
         {
            uuid: same.uuid,
            changed: [],
         },
      ]);
      expect(result.failed).toBe(1);
      expect(result.failures).toEqual([
         expect.objectContaining({
            target: dropped.uuid,
            code: 'WRITE_NOT_APPLIED',
         }),
      ]);
      expect(same.name).toBe('MOCK_item_a');
   });

   it('reports a match whose partial object holds only stored values as a row with changed []', async () => {
      /** @type {object} The item whose stored flags hold the price given and a note the change leaves out. */
      const item = world.add('Item', {
         name: 'MOCK_item_a',
         type: 'weapon',
         flags: {
            world: {
               price: 100,
               note: 'MOCK_note',
            },
         },
      });
      diffUpdate(item);
      /** @type {object} The result of the call. */
      const result = await updateMatching({
         ...PRICED,
         changes: [
            {
               path: 'flags.world',
               value: JSON.stringify({ price: 100 }),
            },
         ],
         approval,
      });
      expect(result.rows).toEqual([
         {
            uuid: item.uuid,
            changed: [],
         },
      ]);
      expect(result.failed).toBe(0);
      expect(result.failures).toBeUndefined();
      expect(item._source.flags.world).toEqual({
         price: 100,
         note: 'MOCK_note',
      });
   });

   it('reports an integer-field *= that Foundry rounds back to the stored value as a row with changed []', async () => {
      /** @type {object} The item whose quantity, 3, times 1.1 rounds back to 3. */
      const item = world.add('Item', {
         name: 'MOCK_item_a',
         type: 'weapon',
         system: { quantity: 3 },
      });
      /**
       * Round the quantity, as a `NumberField` with `integer: true` cleans it (`common/data/fields.mjs:1528`).
       * @param {string} path - The dotted path of the value.
       * @param {unknown} value - The value given.
       * @returns {unknown} The rounded quantity, or the value as given.
       */
      const roundQuantity = (path, value) => (path === 'system.quantity' ? Math.round(value) : value);
      diffUpdate(item, roundQuantity);
      /** @type {object} The result of the call. */
      const result = await updateMatching({
         documentName: 'Item',
         query: 'MOCK_item_a',
         changes: [
            {
               path: 'system.quantity',
               op: '*=',
               value: '1.1',
            },
         ],
         approval,
      });
      expect(result.rows).toEqual([
         {
            uuid: item.uuid,
            changed: [],
         },
      ]);
      expect(result.failed).toBe(0);
      expect(result.failures).toBeUndefined();
      expect(item._source.system.quantity).toBe(3);
   });
});

describe('updateMatching embedded and compendium matches', () => {
   it('writes embedded matches one parent at a time', async () => {
      stored.worldChanges = 'ask';
      /** @type {object[]} The two actors that hold the items. */
      const actors = [
         world.add('Actor', {
            name: 'MOCK_actor_a',
            type: 'npc',
         }),
         world.add('Actor', {
            name: 'MOCK_actor_b',
            type: 'npc',
         }),
      ];
      addChildItem(actors[0], 'MOCK_item_a', 100);
      addChildItem(actors[0], 'MOCK_item_b', 200);
      addChildItem(actors[1], 'MOCK_item_c', 300);
      addChildItem(actors[1], 'MOCK_item_d', 900);
      for (const actor of actors) {
         iterateValues(actor.items);
      }
      expect(await updateMatching({
         ...PRICED,
         parentType: 'Actor',
         changes: RAISE,
         approval,
      })).toMatchObject({
         changed: 3,
         failed: 0,
      });
      expect(service.request).toHaveBeenCalledTimes(1);
      expect(service.request.mock.calls[0][0].keys).toEqual(['world.change']);
      expect(actors[0].updateEmbeddedDocuments).toHaveBeenCalledTimes(1);
      expect(actors[1].updateEmbeddedDocuments).toHaveBeenCalledTimes(1);
      expect(actors[0].updateEmbeddedDocuments.mock.calls[0][1]).toHaveLength(2);
      expect(actors[1].updateEmbeddedDocuments.mock.calls[0][1]).toHaveLength(1);
      expect(writeCalls()).toEqual([
         'Actor.updateEmbeddedDocuments',
         'Actor.updateEmbeddedDocuments',
      ]);
   });

   it('asks under mapChanges for embedded matches in scenes', async () => {
      stored.mapChanges = 'ask';
      /** @type {object} The scene that holds the tokens. */
      const scene = world.add('Scene', { name: 'MOCK_scene' });
      world.addChild(scene, 'Token', { name: 'MOCK_guard_1' });
      world.addChild(scene, 'Token', { name: 'MOCK_guard_2' });
      iterateValues(scene.tokens);
      expect(await updateMatching({
         documentName: 'Token',
         parentType: 'Scene',
         query: 'MOCK_guard',
         changes: [
            {
               path: 'flags.world.alert',
               value: 'true',
            },
         ],
         approval,
      })).toMatchObject({
         changed: 2,
         failed: 0,
      });
      expect(service.request).toHaveBeenCalledTimes(1);
      expect(service.request.mock.calls[0][0].keys).toEqual(['maps.change']);
      expect(scene.updateEmbeddedDocuments).toHaveBeenCalledTimes(1);
   });

   it('loads compendium matches and asks under compendiumChanges', async () => {
      stored.compendiumChanges = 'ask';
      /** @type {object} The installed compendium of items. */
      const pack = installPack(false);
      /** @type {object[]} The pack items in the price range. */
      const priced = [
         addPackItem('MOCK_pack_a', 100),
         addPackItem('MOCK_pack_b', 300),
      ];
      addPackItem('MOCK_pack_c', 900);
      expect(await updateMatching({
         ...PRICED,
         pack: PACK_ID,
         changes: [
            {
               path: 'flags.world.price',
               op: '+=',
               value: '10',
            },
         ],
         approval,
      })).toMatchObject({
         changed: 2,
         failed: 0,
      });
      expect(pack.getIndex).toHaveBeenCalled();
      expect(service.request).toHaveBeenCalledTimes(1);
      expect(service.request.mock.calls[0][0].keys).toEqual(['compendiums.change']);
      expect(priced.map(priceOf)).toEqual([
         110,
         310,
      ]);
   });

   it('a match in a locked pack refuses the call with PACK_LOCKED before any ask', async () => {
      stored.compendiumChanges = 'ask';
      installPack(true);
      /** @type {object} The pack item. */
      const item = addPackItem('MOCK_pack_a', 100);
      await expect(updateMatching({
         ...PRICED,
         pack: PACK_ID,
         changes: RAISE,
         approval,
      })).rejects.toMatchObject({
         code: 'PACK_LOCKED',
         message: 'The pack is locked; unlock it in Foundry first.',
      });
      expect(service.request).not.toHaveBeenCalled();
      expect(item.update).not.toHaveBeenCalled();
   });
});
