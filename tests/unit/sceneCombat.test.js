import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { sceneCombat, addToCombat, combatantsOf } from '~/bridge/scripts/combat.js';

/** @type {import('vitest').Mock} Receives the uuids of the documents a call under test wrote. */
const note = vi.fn();

/** @type {object | undefined} The `game` global the setup file made, restored after each test. */
let savedGame;

/** @type {object | undefined} The `foundry` global the setup file made, restored after each test. */
let savedFoundry;

/** @type {object} The scene the tests place tokens on. */
let scene;

/** @type {object} A second scene, whose combats the tests must not pick. */
let otherScene;

/** @type {object[]} The combats of the world, in collection order. */
let combats;

/** @type {{ create: import('vitest').Mock }} The Combat document class `getDocumentClass` returns. */
let Combat;

/**
 * Build a stand-in for a Foundry collection: iterable over its documents, with the lookups the code may use.
 * @param {object[]} documents - The stubs the collection holds, in creation order.
 * @returns {object} The collection stand-in.
 */
function collection(documents) {
   return {
      get: (id) => documents.find((entry) => entry.id === id),
      get contents() {
         return [...documents];
      },
      get size() {
         return documents.length;
      },
      find: (test) => documents.find(test),
      filter: (test) => documents.filter(test),
      some: (test) => documents.some(test),
      map: (change) => documents.map(change),
      [Symbol.iterator]: () => documents[Symbol.iterator](),
   };
}

/**
 * Build a combatant of a combat.
 * @param {string} id - The document id the combatant carries.
 * @param {string} tokenId - The id of its token.
 * @param {string} sceneId - The id of its token's scene.
 * @returns {object} The combatant stand-in.
 */
function makeCombatant(id, tokenId, sceneId) {
   return {
      id,
      tokenId,
      sceneId,
   };
}

/**
 * Build a combat with spies on the calls that would start, activate or change it.
 * @param {string} id - The document id the combat carries.
 * @param {object | null} combatScene - The scene the combat is linked to, or null for none.
 * @param {boolean} active - Whether the combat is the active one.
 * @param {object[]} [combatants] - The combatants it holds.
 * @returns {object} The combat stand-in.
 */
function makeCombat(id, combatScene, active, combatants = []) {
   return {
      id,
      scene: combatScene,
      active,
      started: false,
      combatants: collection(combatants),
      getCombatantsByToken: (token) => {
         /** @type {string} The id of the token asked about. */
         const tokenId = typeof token === 'string' ? token : token.id;
         return combatants.filter((combatant) => combatant.tokenId === tokenId);
      },
      startCombat: vi.fn(),
      activate: vi.fn(),
      update: vi.fn(),
   };
}

beforeEach(() => {
   savedGame = globalThis.game;
   savedFoundry = globalThis.foundry;
   scene = {
      id: 'SCENE00000000001',
      uuid: 'Scene.SCENE00000000001',
      documentName: 'Scene',
   };
   otherScene = {
      id: 'SCENE00000000002',
      uuid: 'Scene.SCENE00000000002',
      documentName: 'Scene',
   };
   combats = [];
   Combat = {
      create: vi.fn(async (data) => makeCombat('COMBAT0000000NEW', scene, data.active)),
   };
   globalThis.game = {
      ...savedGame,
      combats: {
         find: (test) => combats.find(test),
         filter: (test) => combats.filter(test),
         some: (test) => combats.some(test),
         map: (change) => combats.map(change),
         get contents() {
            return [...combats];
         },
         [Symbol.iterator]: () => combats[Symbol.iterator](),
      },
   };
   globalThis.foundry = {
      ...savedFoundry,
      utils: {
         ...savedFoundry.utils,
         getDocumentClass: vi.fn((name) => (name === 'Combat' ? Combat : undefined)),
      },
   };
   globalThis.CONFIG = {
      Token: {
         documentClass: {
            createCombatants: vi.fn(async (tokens) => tokens.map((token, index) => makeCombatant(
               `COMBATANT000NEW${index}`,
               token.id,
               scene.id,
            ))),
         },
      },
   };
});

afterEach(() => {
   globalThis.game = savedGame;
   globalThis.foundry = savedFoundry;
   delete globalThis.CONFIG;
});

describe('sceneCombat', () => {
   it('uses the active combat of the scene', async () => {
      /** @type {object} A combat of the scene that is not active. */
      const inactiveOfScene = makeCombat('COMBAT0000000001', scene, false);
      /** @type {object} The active combat of the scene. */
      const activeOfScene = makeCombat('COMBAT0000000002', scene, true);
      combats = [
         makeCombat('COMBAT0000000000', otherScene, true),
         inactiveOfScene,
         activeOfScene,
      ];
      expect(await sceneCombat(scene, note)).toBe(activeOfScene);
      expect(Combat.create).not.toHaveBeenCalled();
   });

   it('else the first combat linked to the scene', async () => {
      /** @type {object} The first combat linked to the scene. */
      const firstOfScene = makeCombat('COMBAT0000000001', scene, false);
      combats = [
         makeCombat('COMBAT0000000000', otherScene, true),
         makeCombat('COMBAT000000NULL', null, true),
         firstOfScene,
         makeCombat('COMBAT0000000002', scene, false),
      ];
      expect(await sceneCombat(scene, note)).toBe(firstOfScene);
      expect(Combat.create).not.toHaveBeenCalled();
   });

   it('else creates one for the scene, not active', async () => {
      combats = [makeCombat('COMBAT0000000000', otherScene, true)];
      /** @type {object} The combat the call returns. */
      const combat = await sceneCombat(scene, note);
      expect(Combat.create).toHaveBeenCalledTimes(1);
      expect(Combat.create).toHaveBeenCalledWith({
         scene: scene.id,
         active: false,
      });
      expect(combat.id).toBe('COMBAT0000000NEW');
   });
});

describe('addToCombat', () => {
   it('adds only tokens not already in that combat, through createCombatants with the combat', async () => {
      /** @type {object} A token already in the combat. */
      const tokenA = { id: 'TOKEN0000000000A' };
      /** @type {object} A token not in the combat yet. */
      const tokenB = { id: 'TOKEN0000000000B' };
      /** @type {object} The active combat of the scene. */
      const combat = makeCombat('COMBAT0000000001', scene, true, [
         makeCombatant('COMBATANT0000001', tokenA.id, scene.id),
      ]);
      combats = [combat];
      /** @type {object[]} The tokens the call reports as not added. */
      const missed = await addToCombat(scene, [
         tokenA,
         tokenB,
      ], note);
      expect(missed).toEqual([]);
      expect(CONFIG.Token.documentClass.createCombatants).toHaveBeenCalledTimes(1);
      expect(CONFIG.Token.documentClass.createCombatants).toHaveBeenCalledWith([tokenB], { combat });
   });

   it('answers with the tokens Foundry made no combatant for', async () => {
      combats = [makeCombat('COMBAT0000000001', scene, true)];
      /** @type {object} A token Foundry adds. */
      const tokenA = { id: 'TOKEN0000000000A' };
      /** @type {object} A token whose combatant a hook stops. */
      const tokenB = { id: 'TOKEN0000000000B' };
      CONFIG.Token.documentClass.createCombatants.mockImplementationOnce(async () => [
         makeCombatant('COMBATANT0000001', tokenA.id, scene.id),
      ]);
      expect(await addToCombat(scene, [
         tokenA,
         tokenB,
      ], note)).toEqual([tokenB]);
   });

   it('answers with every token, and notes nothing, when a hook stops the new scene combat', async () => {
      Combat.create.mockImplementationOnce(async () => undefined);
      /** @type {object} A token that needs the new combat. */
      const token = { id: 'TOKEN0000000000A' };
      /** @type {string[]} The uuids the call notes as written. */
      const written = [];
      expect(await addToCombat(scene, [token], (uuids) => written.push(...uuids))).toEqual([token]);
      expect(written).toEqual([]);
      expect(CONFIG.Token.documentClass.createCombatants).not.toHaveBeenCalled();
   });

   it('never starts, activates or updates the combat', async () => {
      /** @type {object} The combat of the scene, not active. */
      const combat = makeCombat('COMBAT0000000001', scene, false);
      combats = [combat];
      await addToCombat(scene, [{ id: 'TOKEN0000000000A' }], note);
      expect(CONFIG.Token.documentClass.createCombatants).toHaveBeenCalledWith(
         [{ id: 'TOKEN0000000000A' }],
         { combat },
      );
      expect(combat.startCombat).not.toHaveBeenCalled();
      expect(combat.activate).not.toHaveBeenCalled();
      expect(combat.update).not.toHaveBeenCalled();
   });

   it('creates the scene combat not active when the scene has none, and never starts it', async () => {
      await addToCombat(scene, [{ id: 'TOKEN0000000000A' }], note);
      expect(Combat.create).toHaveBeenCalledWith({
         scene: scene.id,
         active: false,
      });
      /** @type {object} The combat `Combat.create` made. */
      const combat = await Combat.create.mock.results[0].value;
      expect(CONFIG.Token.documentClass.createCombatants).toHaveBeenCalledWith(
         [{ id: 'TOKEN0000000000A' }],
         { combat },
      );
      expect(combat.startCombat).not.toHaveBeenCalled();
      expect(combat.activate).not.toHaveBeenCalled();
      expect(combat.update).not.toHaveBeenCalled();
   });
});

describe('addToCombat written documents', () => {
   it('notes the combat it created and its combatants, and the combat alone when the combatants fail', async () => {
      /**
       * Create combatants as Foundry does, reduced to their uuids.
       * @param {Array<{ id: string }>} tokens - The tokens that get a combatant.
       * @returns {Promise<Array<{ uuid: string }>>} The new combatants.
       */
      const make = async (tokens) => tokens.map((token) => ({ uuid: `Combat.NEW.Combatant.${token.id}` }));
      CONFIG.Token.documentClass.createCombatants
         .mockImplementationOnce(make)
         .mockRejectedValueOnce(new Error('MOCK_x'));
      Combat.create.mockImplementation(async () => ({
         ...makeCombat('NEW', scene, false),
         uuid: 'Combat.NEW',
      }));
      /** @type {string[]} The uuids the first call notes as written. */
      const first = [];
      await addToCombat(scene, [{ id: 'TOKEN0000000000A' }], (uuids) => first.push(...uuids));
      expect(first).toEqual([
         'Combat.NEW',
         'Combat.NEW.Combatant.TOKEN0000000000A',
      ]);
      /** @type {string[]} The uuids the failing call notes as written. */
      const second = [];
      await expect(addToCombat(scene, [{ id: 'TOKEN0000000000A' }], (uuids) => second.push(...uuids)))
         .rejects.toThrow('MOCK_x');
      expect(second).toEqual(['Combat.NEW']);
   });
});

describe('combatantsOf', () => {
   it('lists the combatants of the given tokens in every combat of the scene', () => {
      /** @type {object} The combatant of token A in the first combat of the scene. */
      const firstA = makeCombatant('COMBATANT0000001', 'TOKEN0000000000A', scene.id);
      /** @type {object} The combatant of token B in the first combat of the scene. */
      const firstB = makeCombatant('COMBATANT0000002', 'TOKEN0000000000B', scene.id);
      /** @type {object} The combatant of token A in the second combat of the scene. */
      const secondA = makeCombatant('COMBATANT0000003', 'TOKEN0000000000A', scene.id);
      combats = [
         makeCombat('COMBAT0000000001', scene, true, [
            firstA,
            firstB,
            makeCombatant('COMBATANT0000004', 'TOKEN0000000000C', scene.id),
         ]),
         makeCombat('COMBAT0000000002', scene, false, [secondA]),
         makeCombat('COMBAT0000000003', otherScene, false, [
            makeCombatant('COMBATANT0000005', 'TOKEN0000000000A', otherScene.id),
         ]),
      ];
      /** @type {object[]} The combatants found. */
      const found = combatantsOf(scene, [
         'TOKEN0000000000A',
         'TOKEN0000000000B',
      ]);
      expect(found).toHaveLength(3);
      expect(found).toEqual(expect.arrayContaining([
         firstA,
         firstB,
         secondA,
      ]));
   });

   it('finds the tokens\' combatants in a combat with no scene by the combatant\'s scene id', () => {
      /** @type {object} The combatant of token A, on this scene, in a combat linked to no scene. */
      const unlinkedA = makeCombatant('COMBATANT0000001', 'TOKEN0000000000A', scene.id);
      /** @type {object} The combatant of token B in a combat linked to this scene. */
      const linkedB = makeCombatant('COMBATANT0000002', 'TOKEN0000000000B', scene.id);
      combats = [
         makeCombat('COMBAT000000NULL', null, true, [
            unlinkedA,
            makeCombatant('COMBATANT0000003', 'TOKEN0000000000A', otherScene.id),
            makeCombatant('COMBATANT0000004', 'TOKEN0000000000C', scene.id),
         ]),
         makeCombat('COMBAT0000000001', scene, false, [linkedB]),
      ];
      /** @type {object[]} The combatants found. */
      const found = combatantsOf(scene, [
         'TOKEN0000000000A',
         'TOKEN0000000000B',
      ]);
      expect(found).toHaveLength(2);
      expect(found).toEqual(expect.arrayContaining([
         unlinkedA,
         linkedB,
      ]));
   });
});
