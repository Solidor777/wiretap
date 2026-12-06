import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { NUMBER_PREFIXES, onLevel, viewNumbersOf } from '../../src/bridge/view/numbers.js';
import { viewNumbers } from '../../src/bridge/view/viewCore.js';

/**
 * Build a document stub with an id and a creation time.
 * @param {string} id - The document id.
 * @param {number} createdTime - The `_stats.createdTime` value.
 * @param {object} [fields] - More fields of the document.
 * @returns {object} The document stub.
 */
function doc(id, createdTime, fields = {}) {
   return {
      id,
      _stats: { createdTime },
      ...fields,
   };
}

/**
 * Build a stand-in for a Foundry collection: iterable over its documents, with `get`, `contents` and `size`.
 * @param {object[]} documents - The stubs the collection holds, in creation order.
 * @returns {object} The collection stand-in.
 */
function collection(documents) {
   /** @type {Map<string, object>} The documents by id. */
   const byId = new Map(documents.map((entry) => [
      entry.id,
      entry,
   ]));
   return {
      get: (id) => byId.get(id),
      contents: [...documents],
      size: documents.length,
      filter: (test) => documents.filter(test),
      map: (change) => documents.map(change),
      [Symbol.iterator]: () => documents[Symbol.iterator](),
   };
}

/** @type {{ id: string }} The scene's initial level. */
const level1 = { id: 'LEVEL00000000001' };

/** @type {{ id: string }} The scene's second level. */
const level2 = { id: 'LEVEL00000000002' };

/** @type {{ initialLevel: { id: string } }} The scene the level rules read the initial level from. */
const scene = { initialLevel: level1 };

describe('viewNumbersOf', () => {
   it('numbers in creation order, then by id, with the kind prefix', () => {
      /** @type {object[]} Walls given out of order; a and b share a creation time. */
      const walls = [
         doc('c', 3),
         doc('b', 1),
         doc('a', 1),
      ];
      expect(viewNumbersOf(walls, 'walls')).toEqual([
         {
            label: 'w1',
            id: 'a',
         },
         {
            label: 'w2',
            id: 'b',
         },
         {
            label: 'w3',
            id: 'c',
         },
      ]);
   });

   it('keeps numbers when a document is created later', () => {
      /** @type {object[]} Two walls. */
      const before = [
         doc('b', 2),
         doc('a', 1),
      ];
      /** @type {{ label: string, id: string }[]} The numbers before the new wall. */
      const first = viewNumbersOf(before, 'walls');
      /** @type {{ label: string, id: string }[]} The numbers after a wall created later. */
      const second = viewNumbersOf([
         ...before,
         doc('0', 5),
      ], 'walls');
      expect(second.slice(0, 2)).toEqual(first);
      expect(second[2]).toEqual({
         label: 'w3',
         id: '0',
      });
   });

   it('uses t, i and l for tokens, tiles and lights', () => {
      expect(NUMBER_PREFIXES).toEqual({
         walls: 'w',
         tokens: 't',
         tiles: 'i',
         lights: 'l',
      });
      /** @type {object[]} Two documents of any kind. */
      const documents = [
         doc('a', 1),
         doc('b', 2),
      ];
      expect(viewNumbersOf(documents, 'tokens').map((entry) => entry.label)).toEqual([
         't1',
         't2',
      ]);
      expect(viewNumbersOf(documents, 'tiles').map((entry) => entry.label)).toEqual([
         'i1',
         'i2',
      ]);
      expect(viewNumbersOf(documents, 'lights').map((entry) => entry.label)).toEqual([
         'l1',
         'l2',
      ]);
   });
});

describe('onLevel', () => {
   it('puts a wall, tile or light on a level when its levels set is empty or holds the level', () => {
      for (const kind of [
         'walls',
         'tiles',
         'lights',
      ]) {
         /** @type {object} A document on every level. */
         const everyLevel = doc('a', 1, { levels: new Set() });
         /** @type {object} A document on the second level only. */
         const upper = doc('b', 1, { levels: new Set([level2.id]) });
         expect(onLevel(everyLevel, kind, level1, scene), kind).toBe(true);
         expect(onLevel(everyLevel, kind, level2, scene), kind).toBe(true);
         expect(onLevel(upper, kind, level1, scene), kind).toBe(false);
         expect(onLevel(upper, kind, level2, scene), kind).toBe(true);
      }
   });

   it('puts a token on its level, and a token with no level on the initial level only', () => {
      /** @type {object} A token on the second level. */
      const upper = doc('a', 1, { level: level2.id });
      /** @type {object} A token with no level. */
      const none = doc('b', 1, { level: null });
      expect(onLevel(upper, 'tokens', level2, scene)).toBe(true);
      expect(onLevel(upper, 'tokens', level1, scene)).toBe(false);
      expect(onLevel(none, 'tokens', level1, scene)).toBe(true);
      expect(onLevel(none, 'tokens', level2, scene)).toBe(false);
   });
});

describe('viewNumbers', () => {
   /** @type {unknown} The `game` global the test setup installed, put back after each test. */
   let savedGame;

   beforeEach(() => {
      savedGame = globalThis.game;
      /** @type {object} A scene with one wall on every level, one on the second level and one on the first. */
      const viewed = {
         id: 'SCENE00000000001',
         initialLevel: level1,
         levels: collection([
            level1,
            level2,
         ]),
         walls: collection([
            doc('WALL000000000003', 3, { levels: new Set([level1.id]) }),
            doc('WALL000000000002', 2, { levels: new Set([level2.id]) }),
            doc('WALL000000000001', 1, { levels: new Set() }),
         ]),
         tokens: collection([]),
         tiles: collection([]),
         lights: collection([]),
         dimensions: {
            sceneX: 0,
            sceneY: 0,
            sceneWidth: 1000,
            sceneHeight: 800,
            width: 1000,
            height: 800,
            size: 100,
            distance: 5,
         },
         grid: { units: 'ft' },
      };
      globalThis.game = {
         ...savedGame,
         scenes: {
            viewed,
            get: (id) => (id === viewed.id ? viewed : undefined),
         },
      };
   });

   afterEach(() => {
      globalThis.game = savedGame;
   });

   it('numbers the documents of one kind on a scene level', async () => {
      expect(await viewNumbers('SCENE00000000001', level2.id, 'walls')).toEqual([
         {
            label: 'w1',
            id: 'WALL000000000001',
         },
         {
            label: 'w2',
            id: 'WALL000000000002',
         },
      ]);
      // The viewed scene and its initial level are the defaults.
      expect(await viewNumbers(undefined, undefined, 'walls')).toEqual([
         {
            label: 'w1',
            id: 'WALL000000000001',
         },
         {
            label: 'w2',
            id: 'WALL000000000003',
         },
      ]);
   });

   it('viewNumbers refuses an unknown kind with ARGS_INVALID and an unknown scene with SCENE_NOT_FOUND', async () => {
      await expect(Promise.resolve().then(() => viewNumbers('SCENE00000000001', level1.id, 'drawings')))
         .rejects.toMatchObject({ code: 'ARGS_INVALID' });
      await expect(Promise.resolve().then(() => viewNumbers('SCENE0000MISSING', level1.id, 'walls')))
         .rejects.toMatchObject({ code: 'SCENE_NOT_FOUND' });
   });
});
