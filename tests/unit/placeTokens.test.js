import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { placeTokens } from '~/bridge/scripts/tokens.js';
import { spreadPositions } from '~/bridge/scripts/placement.js';
import { addToCombat } from '~/bridge/scripts/combat.js';
import { viewNumbers } from '~/bridge/view/viewCore.js';
import { createCallApproval } from '~/bridge/approvals/callApproval.js';
import { installWriteWorld } from './mockWriteWorld.js';
import { WRITTEN_UUIDS_KEY } from '$shared/protocol.js';

vi.mock('~/bridge/scripts/placement.js', () => ({
   SPREAD_RINGS_MAX: 12,
   spreadPositions: vi.fn(),
}));

vi.mock('~/bridge/scripts/combat.js', () => ({
   sceneCombat: vi.fn(),
   addToCombat: vi.fn(async (scene, tokens, note) => {
      note([
         'Combat.MOCKCOMBAT000001',
         ...tokens.map((token) => `Combat.MOCKCOMBAT000001.Combatant.${token.id}`),
      ]);
      return [];
   }),
   combatantsOf: vi.fn(() => []),
}));

vi.mock('~/bridge/view/viewCore.js', () => ({
   viewNumbers: vi.fn(),
}));

/** @type {string} The module repository root, found as `scripts/e2e-foundry-server.mjs` finds it. */
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** @type {string} The Foundry user-data directory: three levels above the module folder unless overridden. */
const dataPath = process.env.FOUNDRY_DATA_PATH ?? path.resolve(repoRoot, '..', '..', '..');

/**
 * The installed Foundry application directory, the one the e2e server launches (`scripts/e2e-foundry-server.mjs`): a
 * sibling of the data directory unless overridden.
 * @type {string}
 */
const appDir = process.env.FOUNDRY_APP_DIR ?? path.resolve(dataPath, '..', 'foundry');

/**
 * Foundry's own `BaseToken` document class, loaded from the installed Foundry with Node's own module loader (the test
 * runner's loader does not resolve Foundry's ES modules by path), so a hex token's expected spaces come from Foundry's
 * real `_getHexagonalOffsets`.
 * @type {Function}
 */
const { default: FoundryBaseToken } = createRequire(import.meta.url)(
   path.join(appDir, 'common', 'documents', 'token.mjs'),
);

/** @type {object} Foundry's own utility functions, loaded from the installed Foundry for `FoundryBaseToken` to call. */
const foundryUtils = createRequire(import.meta.url)(path.join(appDir, 'common', 'utils', '_module.mjs'));

/** @type {number} Foundry's token shape `CONST.TOKEN_SHAPES.ELLIPSE_1` (`common/constants.mjs:1182`). */
const ELLIPSE_1 = 0;

/** @type {number} Foundry's token shape `CONST.TOKEN_SHAPES.RECTANGLE_1` (`common/constants.mjs:1202`). */
const RECTANGLE_1 = 4;

/** @type {string} The id of the mock world scene. */
const SCENE_ID = 'SCENE00000000001';

/** @type {string} The id of the scene's first level. */
const L1 = 'LEVEL00000000001';

/** @type {string} The id of the scene's second level. */
const L2 = 'LEVEL00000000002';

/** @type {string} The collection id of the mock actor compendium. */
const PACK_ID = 'world.mock-actors';

/** @type {string} The id of the actor in the mock compendium. */
const PACK_ACTOR_ID = 'ACTOR0000000PACK';

/** @type {string} The uuid of the actor in the mock compendium. */
const PACK_UUID = `Compendium.${PACK_ID}.Actor.${PACK_ACTOR_ID}`;

/** @type {object | undefined} The `game` global the setup file made, restored after each test. */
let savedGame;

/** @type {object | undefined} The `foundry` global the setup file made, restored after each test. */
let savedFoundry;

/** @type {object} The mock write world: the document classes and globals the write guard's create path reads. */
let world;

/** @type {object} The mock world scene. */
let scene;

/** @type {object[]} The token documents the mock scene created, in creation order. */
let created;

/** @type {Map<string, object>} The documents `fromUuid` resolves, by uuid. */
let byUuid;

/** @type {object} An unlinked world actor. */
let goblin;

/** @type {object} A linked world actor. */
let hero;

/** @type {object} The mock actor compendium. */
let pack;

/** @type {object} The actor of the mock compendium. */
let packActor;

/** @type {object} The world actor an import of the compendium actor creates. */
let imported;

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
 * Build a mock world or compendium actor whose `getTokenDocument` merges the given data over its prototype token and,
 * as Foundry does for data with no shape, gives the token an ellipse on a hex grid and a rectangle on any other
 * (`BaseToken#_initializeSource`, `common/documents/token.mjs:231-233`).
 * @param {string} id - The id the actor document carries; its name is `MOCK_` plus this id.
 * @param {{ linked?: boolean, uuid?: string, pack?: string | null, compendiumSource?: string | null }} [options] -
 * Whether the prototype token is linked, the uuid, the pack it lives in and the compendium entry it came from.
 * @returns {object} The actor stand-in.
 */
function makeActor(id, { linked = false, uuid = `Actor.${id}`, pack: packId = null, compendiumSource = null } = {}) {
   /**
    * @type {Record<string, unknown>} The actor's prototype token data. A new token has no delta source, so its
    * `toObject` gives `delta: null` (Foundry `common/documents/token.mjs:952`).
    */
   const prototype = {
      actorLink: linked,
      width: 1,
      height: 1,
      delta: null,
   };
   return {
      documentName: 'Actor',
      id,
      uuid,
      name: `MOCK_${id}`,
      pack: packId,
      prototypeToken: prototype,
      _stats: { compendiumSource },
      getTokenDocument: vi.fn(async (data, options) => {
         /** @type {Record<string, unknown>} The token's data: the prototype token with the given data over it. */
         const source = {
            ...prototype,
            ...data,
         };
         source.shape ??= options?.parent?.grid?.isHexagonal ? ELLIPSE_1 : RECTANGLE_1;
         return {
            shape: source.shape,
            toObject: () => structuredClone(source),
         };
      }),
   };
}

/**
 * Build the mock compendium actor as a document of the mock write world held by the mock pack, so the copy check
 * builds and judges its data as `create_documents` judges a `fromUuids` copy, and give it the token members of
 * `makeActor`.
 * @param {{ linked?: boolean, img?: string }} [options] - Whether the prototype token is linked, and the stored
 * actor image.
 * @returns {object} The compendium actor.
 */
function makePackActor({ linked = false, img } = {}) {
   /** @type {object} The pack document of the mock write world. */
   const document = world.add('Actor', {
      _id: PACK_ACTOR_ID,
      name: `MOCK_${PACK_ACTOR_ID}`,
      type: 'npc',
      ...(img === undefined ? {} : { img }),
   }, { pack: PACK_ID });
   Object.defineProperty(document, 'uuid', { value: PACK_UUID });
   /** @type {object} The token members of a stand-in actor with the same id. */
   const members = makeActor(PACK_ACTOR_ID, { linked });
   document.prototypeToken = members.prototypeToken;
   document.getTokenDocument = members.getTokenDocument;
   return document;
}

/**
 * Build a placed token of the mock scene.
 * @param {string} id - The document id the placed token carries.
 * @param {string} level - The level id the token is on.
 * @param {number} x - The token's left edge in scene pixels.
 * @param {number} y - The token's top edge in scene pixels.
 * @returns {object} The token stand-in.
 */
function sceneToken(id, level, x, y) {
   return {
      id,
      level,
      x,
      y,
      width: 1,
      height: 1,
      shape: 4,
   };
}

/**
 * Build a wall of the mock scene as Foundry stores it.
 * @param {string} id - The document id the wall carries.
 * @param {number[]} c - The wall's end points `[x1, y1, x2, y2]`.
 * @returns {object} The wall stand-in.
 */
function sceneWall(id, c) {
   return {
      id,
      c,
      move: 20,
      door: 0,
      ds: 0,
      dir: 0,
      levels: new Set(),
   };
}

/**
 * Build the mock scene with the given placed tokens and walls.
 * @param {object[]} [tokens] - The tokens already on the scene.
 * @param {object[]} [walls] - The wall documents the scene holds.
 * @returns {object} The scene stand-in.
 */
function makeScene(tokens = [], walls = []) {
   /** @type {object[]} The scene's levels. */
   const levels = [
      { id: L1 },
      { id: L2 },
   ];
   return {
      // The create path reads the embedded classes of the parent from its class metadata.
      constructor: world.classes.Scene,
      id: SCENE_ID,
      uuid: `Scene.${SCENE_ID}`,
      documentName: 'Scene',
      dimensions: {
         sceneX: 0,
         sceneY: 0,
         sceneWidth: 1000,
         sceneHeight: 1000,
         width: 1000,
         height: 1000,
         size: 100,
      },
      grid: {
         type: 1,
         size: 100,
         sizeX: 100,
         sizeY: 100,
      },
      levels: collection(levels),
      initialLevel: levels[0],
      walls: collection(walls),
      tokens: collection(tokens),
      createEmbeddedDocuments: vi.fn(async (name, data) => {
         /** @type {object[]} The documents this call creates. */
         const made = data.map((entry, index) => {
            /** @type {string} The id the created token carries. */
            const id = `TOKEN${String(created.length + index + 1).padStart(11, '0')}`;
            return {
               ...entry,
               id,
               uuid: `Scene.${SCENE_ID}.Token.${id}`,
               actor: {
                  effects: [],
                  items: [],
                  toggleStatusEffect: vi.fn(async () => true),
               },
            };
         });
         created.push(...made);
         return made;
      }),
   };
}

/**
 * Set a value at a dot path, creating each missing (undefined) object on the way and keeping a null one, as
 * `foundry.utils.setProperty` does (Foundry `common/utils/helpers.mjs:861-864`).
 * @param {object} object - The object to change.
 * @param {string} key - The dot path.
 * @param {unknown} value - The value to set.
 * @returns {boolean} Whether the value changed.
 */
function setProperty(object, key, value) {
   /** @type {string[]} The path parts. */
   const parts = key.split('.');
   /** @type {object} The object holding the last part. */
   let target = object;
   for (const part of parts.slice(0, -1)) {
      if (target[part] === undefined) {
         target[part] = {};
      }
      target = target[part];
   }
   target[parts.at(-1)] = value;
   return true;
}

/**
 * Get the value at a dot path, as `foundry.utils.getProperty` does.
 * @param {object} object - The object to read.
 * @param {string} key - The dot path.
 * @returns {unknown} The value, or undefined.
 */
function getProperty(object, key) {
   return key.split('.').reduce((value, part) => value?.[part], object);
}

/**
 * Build one group of an exact-position call.
 * @param {object} actor - The actor whose uuid the group places.
 * @param {number} count - How many tokens the group places.
 * @param {Record<string, unknown>} [more] - More group arguments.
 * @returns {Record<string, unknown>} The group argument.
 */
function exactGroup(actor, count, more = {}) {
   return {
      actor: actor.uuid,
      count,
      positions: Array.from({ length: count }, (unused, index) => ({
         x: 100 * index,
         y: 200,
      })),
      ...more,
   };
}

beforeEach(() => {
   savedGame = globalThis.game;
   savedFoundry = globalThis.foundry;
   world = installWriteWorld(vi.fn);
   created = [];
   scene = makeScene();
   goblin = makeActor('MOCK_Goblin');
   hero = makeActor('MOCK_Hero', { linked: true });
   packActor = makePackActor();
   imported = makeActor('ACTOR00IMPORTED1', { compendiumSource: PACK_UUID });
   pack = {
      collection: PACK_ID,
      documentName: 'Actor',
   };
   byUuid = new Map([
      [
         goblin.uuid,
         goblin,
      ],
      [
         hero.uuid,
         hero,
      ],
      [
         PACK_UUID,
         packActor,
      ],
      [
         'Item.ITEM000000MOCK1',
         {
            documentName: 'Item',
            id: 'ITEM000000MOCK1',
            uuid: 'Item.ITEM000000MOCK1',
         },
      ],
   ]);
   /** @type {object} The world actors collection with its compendium import. */
   const actors = collection([
      goblin,
      hero,
   ]);
   actors.importFromCompendium = vi.fn(async () => imported);
   globalThis.game = {
      ...savedGame,
      scenes: { get: vi.fn((id) => (id === SCENE_ID ? scene : undefined)) },
      actors,
      packs: { get: vi.fn((id) => (id === PACK_ID ? pack : undefined)) },
   };
   globalThis.foundry = {
      ...globalThis.foundry,
      documents: {
         ...globalThis.foundry.documents,
         Actor: { prototype: {} },
      },
      utils: {
         ...globalThis.foundry.utils,
         setProperty,
         getProperty,
      },
   };
   globalThis.fromUuid = vi.fn(async (uuid) => (uuid === scene.uuid ? scene : (byUuid.get(uuid) ?? null)));
   globalThis.CONFIG = {
      ...globalThis.CONFIG,
      statusEffects: {
         poisoned: { id: 'poisoned' },
         prone: { id: 'prone' },
      },
   };
   vi.mocked(spreadPositions).mockReset();
   vi.mocked(addToCombat).mockClear();
   vi.mocked(viewNumbers).mockReset();
   vi.mocked(viewNumbers).mockImplementation(() => created.map((token, index) => ({
      label: `t${index + 1}`,
      id: token.id,
   })));
});

afterEach(() => {
   globalThis.game = savedGame;
   globalThis.foundry = savedFoundry;
   delete globalThis.fromUuid;
   delete globalThis.CONFIG;
   delete globalThis.CONST;
});

describe('placeTokens cancel', () => {
   it('creates nothing when the call is cancelled before the write', async () => {
      /** @type {{ stopIfCancelled: () => never }} The approval of a call that has been cancelled. */
      const approval = {
         stopIfCancelled: () => {
            throw Object.assign(new Error('The call was cancelled; nothing more was written.'), {
               code: 'APPROVAL_DENIED',
            });
         },
      };
      await expect(placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [exactGroup(goblin, 1)],
         approval,
      })).rejects.toMatchObject({ code: 'APPROVAL_DENIED' });
      expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
   });

   it('imports no compendium actor when the call is cancelled before the import', async () => {
      /** @type {{ stopIfCancelled: () => never }} The approval of a call that has been cancelled. */
      const approval = {
         stopIfCancelled: () => {
            throw Object.assign(new Error('The call was cancelled; nothing more was written.'), {
               code: 'APPROVAL_DENIED',
            });
         },
      };
      await expect(placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            {
               actor: PACK_UUID,
               positions: [
                  {
                     x: 100,
                     y: 200,
                  },
               ],
            },
         ],
         approval,
      })).rejects.toMatchObject({ code: 'APPROVAL_DENIED' });
      expect(game.actors.importFromCompendium).not.toHaveBeenCalled();
      expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
   });

   it('imports no compendium actor when the cancel lands after the actor is fetched for the import', async () => {
      /** @type {boolean} Whether a cancel check has passed, so the next fetch of the pack actor is the import's. */
      let checked = false;
      /** @type {boolean} Whether the call has been cancelled. */
      let cancelled = false;
      /** @type {(uuid: string) => Promise<object | null>} The fetch the setup installed. */
      const fetch = globalThis.fromUuid;
      // The cancel lands while the pack actor is fetched after the last check before the import, so only a check
      // between that fetch and the import can stop it.
      globalThis.fromUuid = vi.fn(async (uuid) => {
         /** @type {object | null} The fetched document. */
         const document = await fetch(uuid);
         if (uuid === PACK_UUID && checked) {
            cancelled = true;
         }
         return document;
      });
      /** @type {{ stopIfCancelled: () => void }} The approval of a call that is cancelled during the fetch. */
      const approval = {
         stopIfCancelled: () => {
            if (cancelled) {
               throw Object.assign(new Error('The call was cancelled; nothing more was written.'), {
                  code: 'APPROVAL_DENIED',
               });
            }
            checked = true;
         },
      };
      await expect(placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            {
               actor: PACK_UUID,
               positions: [
                  {
                     x: 100,
                     y: 200,
                  },
               ],
            },
         ],
         approval,
      })).rejects.toMatchObject({ code: 'APPROVAL_DENIED' });
      expect(cancelled).toBe(true);
      expect(game.actors.importFromCompendium).not.toHaveBeenCalled();
      expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
   });
});

describe('placeTokens token data', () => {
   it('builds each token from getTokenDocument with x, y, level, hidden and name, the scene as parent', async () => {
      await placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            {
               actor: goblin.uuid,
               positions: [
                  {
                     x: 100,
                     y: 200,
                  },
               ],
               hidden: true,
               name: 'MOCK_Goblin {n}',
            },
         ],
      });
      expect(goblin.getTokenDocument).toHaveBeenCalledWith(
         {
            x: 100,
            y: 200,
            level: L1,
            hidden: true,
            name: 'MOCK_Goblin 1',
         },
         { parent: scene },
      );
   });

   it('creates every token of the call in one createEmbeddedDocuments call', async () => {
      await placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            exactGroup(goblin, 3),
            exactGroup(hero, 2),
         ],
      });
      expect(scene.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
      expect(scene.createEmbeddedDocuments.mock.calls[0][0]).toBe('Token');
      expect(scene.createEmbeddedDocuments.mock.calls[0][1]).toHaveLength(5);
   });

   it('numbers names from the pattern within each group', async () => {
      await placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            exactGroup(goblin, 3, { name: 'MOCK_Goblin {n}' }),
            exactGroup(hero, 2, { name: 'MOCK_Hero {n}' }),
         ],
      });
      expect(scene.createEmbeddedDocuments.mock.calls[0][1].map((data) => data.name)).toEqual([
         'MOCK_Goblin 1',
         'MOCK_Goblin 2',
         'MOCK_Goblin 3',
         'MOCK_Hero 1',
         'MOCK_Hero 2',
      ]);
   });

   it('writes values into the delta of an unlinked token', async () => {
      await placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            exactGroup(goblin, 1, {
               values: [
                  {
                     path: 'system.hp.value',
                     value: '7',
                  },
               ],
            }),
         ],
      });
      /** @type {Record<string, unknown>} The data of the one created token. */
      const data = scene.createEmbeddedDocuments.mock.calls[0][1][0];
      expect(data.delta.system.hp.value).toBe(7);
   });

   it('writes a value into one entry of a list and keeps the other entries of the actor\'s list', async () => {
      goblin._source = { system: { attack: [{ damage: 1 }, { damage: 2 }] } };
      // The path names no embedded collection, so the document class finds no such field.
      goblin.constructor = { schema: { getField: () => undefined } };
      await placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            exactGroup(goblin, 1, {
               values: [
                  {
                     path: 'system.attack.1.damage',
                     value: '7',
                  },
               ],
            }),
         ],
      });
      /** @type {Record<string, unknown>} The data of the one created token. */
      const data = scene.createEmbeddedDocuments.mock.calls[0][1][0];
      expect(data.delta.system.attack).toEqual([{ damage: 1 }, { damage: 7 }]);
   });
});

describe('placeTokens refusals', () => {
   it('refuses values on a linked actor, naming update_documents, and creates nothing', async () => {
      await expect(placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            exactGroup(hero, 1, {
               values: [
                  {
                     path: 'system.hp.value',
                     value: '7',
                  },
               ],
            }),
         ],
      })).rejects.toMatchObject({
         code: 'ARGS_INVALID',
         message: expect.stringContaining('update_documents'),
      });
      await expect(placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            exactGroup(hero, 1, {
               values: [
                  {
                     path: 'system.hp.value',
                     value: '7',
                  },
               ],
            }),
         ],
      })).rejects.toMatchObject({ message: expect.stringContaining(hero.uuid) });
      expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
   });

   it('refuses a value at a reserved path with the write guard\'s code and creates nothing', async () => {
      await expect(placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            exactGroup(goblin, 1, {
               values: [
                  {
                     path: 'flags.wiretap.x',
                     value: '1',
                  },
               ],
            }),
         ],
      })).rejects.toMatchObject({
         code: 'GATE_DENIED',
         message: expect.stringContaining('flags.wiretap'),
      });
      await expect(placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            exactGroup(goblin, 1, {
               values: [
                  {
                     path: '_id',
                     value: '"ACTOR0000FORGED1"',
                  },
               ],
            }),
         ],
      })).rejects.toMatchObject({ code: 'PATH_UNSAFE_SEGMENT' });
      expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
   });

   it('refuses a data URI behind a leading no-break space while allowFileUpload is closed, and creates nothing',
      async () => {
         /** @type {string} A base64 data URI after a blank that Foundry's string fields trim before storing. */
         const uri = String.fromCharCode(0xA0) + 'data:image/png;base64,iVBORw0KGgo=';
         await expect(placeTokens({
            scene: SCENE_ID,
            level: L1,
            groups: [
               exactGroup(goblin, 1, {
                  values: [
                     {
                        path: 'img',
                        value: JSON.stringify(uri),
                     },
                  ],
               }),
            ],
         })).rejects.toMatchObject({
            code: 'GATE_DENIED',
            message: expect.stringContaining('allowFileUpload'),
         });
         expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
      });

   it('refuses a call before importing the compendium actor it names', async () => {
      /** @type {object} A compendium actor whose prototype token is linked. */
      const linkedPackActor = makeActor(PACK_ACTOR_ID, {
         uuid: PACK_UUID,
         pack: PACK_ID,
         linked: true,
      });
      byUuid.set(PACK_UUID, linkedPackActor);
      await expect(placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            {
               actor: PACK_UUID,
               positions: [
                  {
                     x: 100,
                     y: 200,
                  },
               ],
               values: [
                  {
                     path: 'system.hp.value',
                     value: '7',
                  },
               ],
            },
         ],
      })).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      byUuid.set(PACK_UUID, packActor);
      await expect(placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            {
               actor: PACK_UUID,
               positions: [
                  {
                     x: 100,
                     y: 200,
                  },
               ],
               values: [
                  {
                     path: 'flags.wiretap.x',
                     value: '1',
                  },
               ],
            },
         ],
      })).rejects.toMatchObject({ code: 'GATE_DENIED' });
      expect(game.actors.importFromCompendium).not.toHaveBeenCalled();
      expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
   });

   it('refuses a compendium actor the fromUuids copy check refuses, importing and placing nothing', async () => {
      packActor = makePackActor({ img: 'data:image/png;base64,AAAA' });
      byUuid.set(PACK_UUID, packActor);
      /** @type {(module: string, key: string) => unknown} The setup's setting reader. */
      const read = globalThis.game.settings.get;
      globalThis.game = {
         ...globalThis.game,
         settings: {
            ...globalThis.game.settings,
            get: (module, key) => (key === 'allowFileUpload' ? false : read(module, key)),
         },
      };
      await expect(placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            {
               actor: PACK_UUID,
               positions: [
                  {
                     x: 100,
                     y: 200,
                  },
               ],
            },
         ],
      })).rejects.toMatchObject({
         code: 'GATE_DENIED',
         message: expect.stringContaining('allowFileUpload'),
      });
      expect(game.actors.importFromCompendium).not.toHaveBeenCalled();
      expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
   });

   it('imports no compendium actor of the call when a later group\'s compendium actor is refused', async () => {
      /** @type {string} The id of a second actor in the mock compendium. */
      const refusedId = 'ACTOR000000PACK2';
      /** @type {object} A second compendium actor, whose stored image is a data URI. */
      const refusedActor = world.add('Actor', {
         _id: refusedId,
         name: `MOCK_${refusedId}`,
         type: 'npc',
         img: 'data:image/png;base64,AAAA',
      }, { pack: PACK_ID });
      Object.defineProperty(refusedActor, 'uuid', { value: `Compendium.${PACK_ID}.Actor.${refusedId}` });
      /** @type {object} The token members of a stand-in actor with the same id. */
      const members = makeActor(refusedId);
      refusedActor.prototypeToken = members.prototypeToken;
      refusedActor.getTokenDocument = members.getTokenDocument;
      byUuid.set(refusedActor.uuid, refusedActor);
      /** @type {(module: string, key: string) => unknown} The setup's setting reader. */
      const read = globalThis.game.settings.get;
      globalThis.game = {
         ...globalThis.game,
         settings: {
            ...globalThis.game.settings,
            get: (module, key) => (key === 'allowFileUpload' ? false : read(module, key)),
         },
      };
      await expect(placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            {
               actor: PACK_UUID,
               positions: [
                  {
                     x: 100,
                     y: 200,
                  },
               ],
            },
            {
               actor: refusedActor.uuid,
               positions: [
                  {
                     x: 300,
                     y: 200,
                  },
               ],
            },
         ],
      })).rejects.toMatchObject({
         code: 'GATE_DENIED',
         message: expect.stringContaining('allowFileUpload'),
      });
      expect(game.actors.importFromCompendium).not.toHaveBeenCalled();
      expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
   });

   it('imports a compendium actor the copy check passes and places its token', async () => {
      /** @type {import('~/bridge/scripts/tokens.js').PlaceTokensResult} The call's result. */
      const result = await placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            {
               actor: PACK_UUID,
               positions: [
                  {
                     x: 100,
                     y: 200,
                  },
               ],
            },
         ],
      });
      expect(game.actors.importFromCompendium).toHaveBeenCalledTimes(1);
      expect(scene.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
      expect(result.groups[0].placed).toBe(1);
   });

   it('refuses a value that is not JSON with ARGS_INVALID', async () => {
      await expect(placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            exactGroup(goblin, 1, {
               values: [
                  {
                     path: 'system.hp.value',
                     value: 'seven',
                  },
               ],
            }),
         ],
      })).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
   });

   it('refuses at with positions', async () => {
      await expect(placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            exactGroup(goblin, 1, {
               at: {
                  x: 550,
                  y: 550,
               },
            }),
         ],
      })).rejects.toMatchObject({
         code: 'ARGS_INVALID',
         message: 'at and positions exclude each other.',
      });
      expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
   });

   it('refuses a group with neither at nor positions, and positions whose length is not count', async () => {
      await expect(placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            {
               actor: goblin.uuid,
               count: 2,
            },
         ],
      })).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      await expect(placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            {
               actor: goblin.uuid,
               count: 2,
               positions: [
                  {
                     x: 100,
                     y: 200,
                  },
               ],
            },
         ],
      })).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
   });

   it('refuses an unknown condition id before creating anything', async () => {
      await expect(placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            exactGroup(goblin, 1, {
               conditions: [
                  'poisoned',
                  'MOCK_unknown',
               ],
            }),
         ],
      })).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
   });

   it('refuses an unknown scene with SCENE_NOT_FOUND and an unknown level with LEVEL_NOT_FOUND', async () => {
      await expect(placeTokens({
         scene: 'SCENE0000000NONE',
         level: L1,
         groups: [exactGroup(goblin, 1)],
      })).rejects.toMatchObject({ code: 'SCENE_NOT_FOUND' });
      await expect(placeTokens({
         scene: SCENE_ID,
         level: 'LEVEL0000000NONE',
         groups: [exactGroup(goblin, 1)],
      })).rejects.toMatchObject({ code: 'LEVEL_NOT_FOUND' });
      expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
   });

   it('refuses an actor uuid that names no Actor with DOC_NOT_FOUND', async () => {
      await expect(placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            {
               actor: 'Actor.ACTOR000000NONE',
               positions: [
                  {
                     x: 100,
                     y: 200,
                  },
               ],
            },
         ],
      })).rejects.toMatchObject({ code: 'DOC_NOT_FOUND' });
      await expect(placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            {
               actor: 'Item.ITEM000000MOCK1',
               positions: [
                  {
                     x: 100,
                     y: 200,
                  },
               ],
            },
         ],
      })).rejects.toMatchObject({ code: 'DOC_NOT_FOUND' });
      expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
   });
});

describe('placeTokens spread', () => {
   it('passes the spread inputs: the point, the count, the token size, the tokens already there and the level walls',
      async () => {
         scene = makeScene(
            [
               sceneToken('TOKEN0000000OLD1', L1, 0, 0),
               sceneToken('TOKEN0000000OLD2', L2, 300, 300),
            ],
            [sceneWall('WALL000000000001', [
               700,
               0,
               700,
               1000,
            ])],
         );
         vi.mocked(spreadPositions).mockReturnValue({
            positions: Array.from({ length: 6 }, (unused, index) => ({
               x: 100 * index,
               y: 500,
            })),
            skipped: 0,
         });
         await placeTokens({
            scene: SCENE_ID,
            level: L1,
            groups: [
               {
                  actor: goblin.uuid,
                  count: 6,
                  at: {
                     x: 550,
                     y: 550,
                  },
               },
            ],
         });
         expect(spreadPositions).toHaveBeenCalledWith(expect.objectContaining({
            grid: scene.grid,
            sceneRect: {
               x: 0,
               y: 0,
               width: 1000,
               height: 1000,
            },
            at: {
               x: 550,
               y: 550,
            },
            count: 6,
            size: {
               width: 1,
               height: 1,
               shape: 4,
            },
            levelId: L1,
         }));
         /** @type {Record<string, unknown>} The spread inputs of the one call. */
         const input = vi.mocked(spreadPositions).mock.calls[0][0];
         expect(input.occupied).toContainEqual({
            x: 0,
            y: 0,
            width: 1,
            height: 1,
            shape: 4,
         });
         expect(input.occupied).not.toContainEqual(expect.objectContaining({
            x: 300,
            y: 300,
         }));
         expect(input.walls).toContainEqual(expect.objectContaining({
            c: [
               700,
               0,
               700,
               1000,
            ],
         }));
      });

   it('counts the tokens an earlier group of the call placed as occupied for a later spread', async () => {
      vi.mocked(spreadPositions)
         .mockReturnValueOnce({
            positions: [
               {
                  x: 500,
                  y: 500,
               },
            ],
            skipped: 0,
         })
         .mockReturnValueOnce({
            positions: [
               {
                  x: 600,
                  y: 500,
               },
            ],
            skipped: 0,
         });
      await placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            {
               actor: goblin.uuid,
               at: {
                  x: 550,
                  y: 550,
               },
            },
            {
               actor: hero.uuid,
               at: {
                  x: 550,
                  y: 550,
               },
            },
         ],
      });
      expect(vi.mocked(spreadPositions).mock.calls[1][0].occupied).toContainEqual({
         x: 500,
         y: 500,
         width: 1,
         height: 1,
         shape: 4,
      });
   });

   it('reports tokens that found no space as skipped and places the rest', async () => {
      vi.mocked(spreadPositions).mockReturnValue({
         positions: [
            {
               x: 500,
               y: 500,
            },
            {
               x: 600,
               y: 500,
            },
            {
               x: 400,
               y: 500,
            },
         ],
         skipped: 2,
      });
      /** @type {{ groups: object[] }} The call's result. */
      const result = await placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            {
               actor: goblin.uuid,
               count: 5,
               at: {
                  x: 550,
                  y: 550,
               },
            },
         ],
      });
      expect(scene.createEmbeddedDocuments.mock.calls[0][1]).toHaveLength(3);
      expect(result.groups[0]).toMatchObject({
         placed: 3,
         skipped: 2,
         reason: expect.any(String),
      });
   });
});

describe('placeTokens result, actors, conditions and combat', () => {
   it('lists token ids and view numbers', async () => {
      /** @type {{ groups: object[] }} The call's result. */
      const result = await placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [exactGroup(goblin, 1)],
      });
      expect(viewNumbers).toHaveBeenCalledWith(SCENE_ID, L1, 'tokens');
      expect(result.groups[0].placed).toBe(1);
      expect(result.groups[0].tokens).toEqual([
         {
            id: 'TOKEN00000000001',
            label: 't1',
         },
      ]);
      expect(result.groups[0]).not.toHaveProperty('skipped');
   });

   it('reuses a world actor imported from the same compendium entry', async () => {
      game.actors = collection([
         goblin,
         imported,
      ]);
      game.actors.importFromCompendium = vi.fn(async () => makeActor('ACTOR00IMPORTED2'));
      await placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            {
               actor: PACK_UUID,
               positions: [
                  {
                     x: 100,
                     y: 200,
                  },
               ],
            },
         ],
      });
      expect(game.actors.importFromCompendium).not.toHaveBeenCalled();
      expect(imported.getTokenDocument).toHaveBeenCalled();
      expect(packActor.getTokenDocument).not.toHaveBeenCalled();
   });

   it('reads the list of a value from the world copy of a compendium actor, whose data the token gets', async () => {
      game.actors = collection([
         goblin,
         imported,
      ]);
      imported._source = { system: { attack: [{ damage: 5 }, { damage: 6 }] } };
      imported.constructor = { schema: { getField: () => undefined } };
      await placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            {
               actor: PACK_UUID,
               positions: [
                  {
                     x: 100,
                     y: 200,
                  },
               ],
               values: [
                  {
                     path: 'system.attack.1.damage',
                     value: '7',
                  },
               ],
            },
         ],
      });
      expect(scene.createEmbeddedDocuments.mock.calls[0][1][0].delta.system.attack).toEqual([
         { damage: 5 },
         { damage: 7 },
      ]);
   });

   it('imports a compendium actor once, at the world root, for two groups of it', async () => {
      await placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            {
               actor: PACK_UUID,
               positions: [
                  {
                     x: 100,
                     y: 200,
                  },
               ],
            },
            {
               actor: PACK_UUID,
               positions: [
                  {
                     x: 300,
                     y: 200,
                  },
               ],
            },
         ],
      });
      expect(game.actors.importFromCompendium).toHaveBeenCalledTimes(1);
      expect(game.actors.importFromCompendium).toHaveBeenCalledWith(pack, PACK_ACTOR_ID, {}, { clearFolder: true });
      // One token document reads the shape Foundry gives the actor's tokens, and one is built per token.
      expect(imported.getTokenDocument).toHaveBeenCalledTimes(3);
      expect(packActor.getTokenDocument).not.toHaveBeenCalled();
   });

   it('turns each condition on for every placed token', async () => {
      await placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            exactGroup(goblin, 2, {
               conditions: [
                  'poisoned',
                  'prone',
               ],
            }),
         ],
      });
      expect(created).toHaveLength(2);
      for (const createdToken of created) {
         expect(createdToken.actor.toggleStatusEffect).toHaveBeenCalledWith('poisoned', { active: true });
         expect(createdToken.actor.toggleStatusEffect).toHaveBeenCalledWith('prone', { active: true });
      }
   });

   it('leaves a linked actor\'s condition off when turning it on may replace another one unasked', async () => {
      /** @type {boolean} Whether the toggle replaces the prone condition, as a game system's own toggle can. */
      let replaces = false;
      /** @type {Function} The mock scene's own create. */
      const make = scene.createEmbeddedDocuments.getMockImplementation();
      scene.createEmbeddedDocuments.mockImplementation(async (name, data) => {
         /** @type {object[]} The created tokens, whose actors already have the prone condition. */
         const made = await make(name, data);
         for (const token of made) {
            token.actor.documentName = 'Actor';
            token.actor.effects = [
               {
                  uuid: `${token.uuid}.ActiveEffect.PRONE`,
                  statuses: new Set(['prone']),
               },
            ];
            if (replaces) {
               token.actor.toggleStatusEffect = vi.fn(async () => {
                  token.actor.effects = [
                     {
                        uuid: `${token.uuid}.ActiveEffect.POISONED`,
                        statuses: new Set(['poisoned']),
                     },
                  ];
                  return token.actor.effects[0];
               });
            }
         }
         return made;
      });
      /** @type {Parameters<typeof placeTokens>[0]} The call's arguments: one linked and one unlinked token. */
      const params = {
         scene: SCENE_ID,
         level: L1,
         groups: [
            exactGroup(hero, 1, { conditions: ['poisoned'] }),
            exactGroup(goblin, 1, { conditions: ['poisoned'] }),
         ],
      };
      game.settings = { get: () => 'ask' };
      /** @type {Record<string, unknown>} The call's result under Ask. */
      const result = await placeTokens(params);
      expect(result).toMatchObject({
         failed: 1,
         failures: [
            {
               token: created[0].id,
               code: 'WRITE_NOT_APPLIED',
               message: 'Condition poisoned may replace another one: turn it on with edit_tokens.',
            },
         ],
      });
      expect(created[0].actor.toggleStatusEffect).not.toHaveBeenCalled();
      expect(created[1].actor.toggleStatusEffect).toHaveBeenCalledTimes(1);

      game.settings = { get: () => 'allow' };
      replaces = true;
      /** @type {Record<string, unknown>} The call's result under Always allow. */
      const allowed = await placeTokens(params);
      expect(allowed).not.toHaveProperty('failed');
      expect(allowed.writtenUuids).toContain(`${created[2].uuid}.ActiveEffect.PRONE`);
   });

   it('lists a placed token whose condition a later condition of the call replaced', async () => {
      /** @type {Function} The mock scene's own create. */
      const make = scene.createEmbeddedDocuments.getMockImplementation();
      scene.createEmbeddedDocuments.mockImplementationOnce(async (name, data) => {
         /** @type {object[]} The created tokens, whose actors can have one of the two conditions. */
         const made = await make(name, data);
         for (const token of made) {
            token.actor.toggleStatusEffect = vi.fn(async (id) => {
               token.actor.effects = [
                  {
                     uuid: `${token.uuid}.ActiveEffect.${id}`,
                     statuses: new Set([id]),
                  },
               ];
               token.actor.statuses = new Set([id]);
               return token.actor.effects[0];
            });
         }
         return made;
      });
      expect(await placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            exactGroup(goblin, 1, {
               conditions: [
                  'poisoned',
                  'prone',
               ],
            }),
         ],
      })).toMatchObject({
         groups: [{ placed: 1 }],
         failed: 1,
         failures: [
            {
               token: created[0].id,
               code: 'WRITE_NOT_APPLIED',
               message: 'Condition poisoned was replaced by another condition of this call.',
            },
         ],
      });
   });

   it('lists the uuid of every document it writes under the write log key', async () => {
      /** @type {Function} The mock scene's own create. */
      const make = scene.createEmbeddedDocuments.getMockImplementation();
      scene.createEmbeddedDocuments.mockImplementationOnce(async (name, data) => {
         /** @type {object[]} The created tokens, whose conditions answer with the effect Foundry creates. */
         const made = await make(name, data);
         for (const token of made) {
            token.actor.toggleStatusEffect = vi.fn(async (id) => ({
               uuid: `${token.uuid}.Actor.X.ActiveEffect.${id}`,
            }));
         }
         return made;
      });
      /** @type {Record<string, unknown>} The call's result. */
      const result = await placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            exactGroup(goblin, 2, {
               conditions: ['poisoned'],
               combat: true,
            }),
            {
               actor: PACK_UUID,
               positions: [
                  {
                     x: 500,
                     y: 200,
                  },
               ],
            },
         ],
      });
      /** @type {string[]} The uuids of the three created tokens. */
      const tokenUuids = created.map((token) => token.uuid);
      expect(result[WRITTEN_UUIDS_KEY]).toEqual([
         imported.uuid,
         ...tokenUuids,
         `${tokenUuids[0]}.Actor.X.ActiveEffect.poisoned`,
         `${tokenUuids[1]}.Actor.X.ActiveEffect.poisoned`,
         'Combat.MOCKCOMBAT000001',
         `Combat.MOCKCOMBAT000001.Combatant.${created[0].id}`,
         `Combat.MOCKCOMBAT000001.Combatant.${created[1].id}`,
      ]);
   });

   it('names no actor under the write log key when it reuses one already imported', async () => {
      game.actors = collection([
         goblin,
         imported,
      ]);
      /** @type {Record<string, unknown>} The call's result. */
      const result = await placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [exactGroup({ uuid: PACK_UUID }, 1)],
      });
      expect(result[WRITTEN_UUIDS_KEY]).toEqual([created[0].uuid]);
   });

   it('records the import, the tokens and the effects already written when a later condition fails', async () => {
      /** @type {Function} The mock scene's own create. */
      const make = scene.createEmbeddedDocuments.getMockImplementation();
      scene.createEmbeddedDocuments.mockImplementationOnce(async (name, data) => {
         /** @type {object[]} The created tokens; the second one's condition fails. */
         const made = await make(name, data);
         made[0].actor.toggleStatusEffect = vi.fn(async (id) => ({
            uuid: `${made[0].uuid}.Actor.X.ActiveEffect.${id}`,
         }));
         made[1].actor.toggleStatusEffect = vi.fn(async () => {
            throw new Error('MOCK_db_down');
         });
         return made;
      });
      /** @type {Set<string>} The uuids the call records as written. */
      const written = new Set();
      await expect(placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [exactGroup({ uuid: PACK_UUID }, 2, { conditions: ['poisoned'] })],
         approval: createCallApproval({ written }),
      })).rejects.toThrow('MOCK_db_down');
      expect([...written]).toEqual([
         imported.uuid,
         created[0].uuid,
         created[1].uuid,
         `${created[0].uuid}.Actor.X.ActiveEffect.poisoned`,
      ]);
   });

   it('adds the tokens of combat groups to the scene combat', async () => {
      await placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            exactGroup(goblin, 2, { combat: true }),
            exactGroup(hero, 1),
         ],
      });
      /** @type {object[]} The two tokens of the combat group. */
      const [createdA, createdB] = created;
      expect(addToCombat).toHaveBeenCalledTimes(1);
      expect(addToCombat).toHaveBeenCalledWith(scene, [
         createdA,
         createdB,
      ], expect.any(Function));
   });

   it('lists the placed tokens whose condition or combatant Foundry did not add, and no failures otherwise',
      async () => {
         /** @type {Function} The mock scene's own create. */
         const make = scene.createEmbeddedDocuments.getMockImplementation();
         scene.createEmbeddedDocuments.mockImplementationOnce(async (name, data) => {
            /** @type {object[]} The created tokens; the first one's toggle answers nothing, as when a hook stops it. */
            const made = await make(name, data);
            made[0].actor.toggleStatusEffect = vi.fn(async () => undefined);
            return made;
         });
         vi.mocked(addToCombat).mockImplementationOnce(async (unused, list) => [list[1]]);
         /** @type {Parameters<typeof placeTokens>[0]} The call's arguments. */
         const params = {
            scene: SCENE_ID,
            level: L1,
            groups: [
               exactGroup(goblin, 3, {
                  conditions: ['poisoned'],
                  combat: true,
               }),
            ],
         };
         /** @type {Record<string, unknown>} The call's result. */
         const result = await placeTokens(params);
         expect(result.groups[0].placed).toBe(3);
         expect(result).toMatchObject({
            failed: 2,
            failures: [
               {
                  token: created[0].id,
                  code: 'WRITE_NOT_APPLIED',
                  message: 'Foundry did not add condition poisoned.',
               },
               {
                  token: created[1].id,
                  code: 'WRITE_NOT_APPLIED',
                  message: 'Foundry did not add the token to the scene combat.',
               },
            ],
         });
         /** @type {Record<string, unknown>} The result of a call with nothing stopped. */
         const clean = await placeTokens(params);
         expect(clean).not.toHaveProperty('failed');
         expect(clean).not.toHaveProperty('failures');
      });
});

describe('placeTokens on a hex scene', () => {
   it('plans a new 3x3 token with the ellipse shape Foundry gives it, for its spread and later groups', async () => {
      scene.grid = {
         type: 2,
         size: 100,
         sizeX: 100,
         sizeY: 100,
         isHexagonal: true,
         columns: false,
      };
      goblin.prototypeToken.width = 3;
      goblin.prototypeToken.height = 3;
      globalThis.foundry.utils = {
         ...foundryUtils,
         ...globalThis.foundry.utils,
      };
      vi.mocked(spreadPositions)
         .mockReturnValueOnce({
            positions: [
               {
                  x: 500,
                  y: 500,
               },
            ],
            skipped: 0,
         })
         .mockReturnValueOnce({
            positions: [
               {
                  x: 200,
                  y: 200,
               },
            ],
            skipped: 0,
         });
      await placeTokens({
         scene: SCENE_ID,
         level: L1,
         groups: [
            {
               actor: goblin.uuid,
               at: {
                  x: 550,
                  y: 550,
               },
            },
            {
               actor: goblin.uuid,
               at: {
                  x: 250,
                  y: 250,
               },
            },
         ],
      });
      /** @type {{ width: number, height: number, shape: number }} The size the first spread planned with. */
      const size = vi.mocked(spreadPositions).mock.calls[0][0].size;
      // A 3x3 ellipse covers other spaces than a 3x3 rectangle on a row grid (a 2x2 covers the same ones), so a wrong
      // shape shows here.
      expect(FoundryBaseToken._getHexagonalOffsets(3, 3, ELLIPSE_1, false))
         .not.toEqual(FoundryBaseToken._getHexagonalOffsets(3, 3, RECTANGLE_1, false));
      expect(FoundryBaseToken._getHexagonalOffsets(size.width, size.height, size.shape, false))
         .toEqual(FoundryBaseToken._getHexagonalOffsets(3, 3, ELLIPSE_1, false));
      expect(vi.mocked(spreadPositions).mock.calls[1][0].occupied).toContainEqual({
         x: 500,
         y: 500,
         width: 3,
         height: 3,
         shape: ELLIPSE_1,
      });
      expect(created[0].shape).toBe(ELLIPSE_1);
   });
});
