import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GATE_DENIED } from '$shared/protocol.js';
import { APPROVAL_DENIED, permissionDenial } from '$shared/writePermissions.js';
import { createGrantStore } from '~/bridge/approvals/grants.js';
import { createCallApproval, readPermission } from '~/bridge/approvals/callApproval.js';
import { needOf } from '~/bridge/approvals/needs.js';
import { ScriptError } from '~/bridge/scripts/registry.js';
import { prepareUpdates, runUpdates } from '~/bridge/scripts/writes.js';
import { spreadPositions } from '~/bridge/scripts/placement.js';
import { addToCombat, combatantsOf } from '~/bridge/scripts/combat.js';
import { viewNumbers } from '~/bridge/view/viewCore.js';
import { EDIT_KINDS, editTokens } from '~/bridge/scripts/tokenEdits.js';
import { WRITTEN_UUIDS_KEY } from '$shared/protocol.js';

vi.mock('~/bridge/scripts/writes.js', async (importOriginal) => ({
   ...(await importOriginal()),
   prepareUpdates: vi.fn(),
   runUpdates: vi.fn(),
}));

vi.mock('~/bridge/scripts/placement.js', () => ({
   SPREAD_RINGS_MAX: 12,
   spreadPositions: vi.fn(),
}));

vi.mock('~/bridge/scripts/combat.js', () => ({
   sceneCombat: vi.fn(),
   addToCombat: vi.fn(async (scene, tokens, note) => {
      note(tokens.map((token) => `Combat.COMBAT0000000001.Combatant.ADD${token.id.slice(5)}`));
      return [];
   }),
   combatantsOf: vi.fn(() => []),
}));

vi.mock('~/bridge/view/viewCore.js', () => ({
   viewNumbers: vi.fn(),
}));

// The pattern worker needs the browser's Worker, which the unit environment lacks, so a /pattern/ name runs in
// process here with the same flags rule.
vi.mock('~/bridge/scripts/patternMatcher.js', () => ({
   createPatternMatcher: vi.fn((body, deps, flags = 'i') => ({
      test: async (names) => names.map((name) => new RegExp(body, flags).test(name)),
      close: () => {},
   })),
}));

/** @type {string} The id of the mock world scene. */
const SCENE_ID = 'SCENE00000000001';

/** @type {string} The level every mock token stands on. */
const L1 = 'LEVEL00000000001';

/** @type {string} The scene's second level. */
const L2 = 'LEVEL00000000002';

/** @type {string} The world actor the unlinked tokens were made from. */
const BANDIT_ID = 'ACTOR00000000001';

/** @type {string} The world actor of the linked token. */
const CAPTAIN_ID = 'ACTOR00000000002';

/** @type {string} The connection key of the asking session. */
const CONNECTION = 'A'.repeat(22);

/**
 * A fake Foundry collection: a Map with the array helpers Foundry's `Collection` adds.
 * @extends {Map<string, object>}
 */
class MockCollection extends Map {
   /**
    * Make a collection keyed by each entry's id.
    * @param {object[]} entries - The documents, in collection order.
    */
   constructor(entries) {
      super(entries.map((entry) => [
         entry.id,
         entry,
      ]));
   }

   /**
    * The documents in collection order.
    * @returns {object[]} The values as an array.
    */
   get contents() {
      return [...this.values()];
   }

   /**
    * Keep the documents a test accepts.
    * @param {(entry: object) => boolean} test - Whether a document is kept.
    * @returns {object[]} The documents that pass.
    */
   filter(test) {
      return this.contents.filter(test);
   }

   /**
    * Find the first document a test accepts.
    * @param {(entry: object) => boolean} test - Whether a document is kept.
    * @returns {object | undefined} The document, if any.
    */
   find(test) {
      return this.contents.find(test);
   }

   /**
    * Map every document.
    * @param {(entry: object) => unknown} transform - The mapping.
    * @returns {unknown[]} The mapped values.
    */
   map(transform) {
      return this.contents.map(transform);
   }

   /**
    * Whether any document passes a test.
    * @param {(entry: object) => boolean} test - Whether a document is kept.
    * @returns {boolean} True when one passes.
    */
   some(test) {
      return this.contents.some(test);
   }

   /**
    * Iterate the documents, as Foundry's `Collection` does, rather than the key and value pairs of a Map.
    * @returns {IterableIterator<object>} The documents in collection order.
    */
   [Symbol.iterator]() {
      return this.values();
   }
}

/** @type {string} The status whose configuration has a fixed `_id` and an implied second status. */
const STUNNED = 'stunned';

/** @type {string} The fixed `_id` of the stunned status's effect. */
const STUNNED_EFFECT_ID = 'stunnedEffect000';

/**
 * Make the status configuration Foundry builds: an array whose entries are also keyed by status id
 * (`client/config.mjs:1690`, the `statusEffects` proxy).
 * @param {object[]} entries - The status configurations, each with an `id`.
 * @returns {object[]} The array, with each entry also under its id.
 */
function statusConfig(entries) {
   /** @type {object[]} The configuration array. */
   const list = [...entries];
   for (const entry of entries) {
      list[entry.id] = entry;
   }
   return list;
}

/**
 * Read the value at a dotted path of an object.
 * @param {object} source - The object read.
 * @param {string} path - The dotted path.
 * @returns {unknown} The value, or undefined when the path is not set.
 */
function valueAt(source, path) {
   return path.split('.').reduce((node, key) => node?.[key], source);
}

/**
 * Compute what a dry-run `updateSource` returns: the changes that differ from the source after cleaning. Foundry
 * cleans each change against its field (`client/data/client-backend.mjs:229-262`); the mock cleans the one case the
 * tests use, a numeric string written over a number, which a number field casts to a number.
 * @param {object} source - The document's source data.
 * @param {object} changes - The changes, nested or with dotted keys.
 * @param {string} [prefix] - The path of `changes` below the source.
 * @returns {object} The differences, nested; empty when nothing would change.
 */
function dryRunDiff(source, changes, prefix = '') {
   /** @type {object} The differences found so far. */
   const diff = {};
   for (const [key, value] of Object.entries(changes)) {
      /** @type {string} The full path of the change. */
      const path = prefix === '' ? key : `${prefix}.${key}`;
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
         /** @type {object} The differences below the key. */
         const inner = dryRunDiff(source, value, path);
         if (Object.keys(inner).length > 0) {
            diff[key] = inner;
         }
         continue;
      }
      /** @type {unknown} The stored value. */
      const current = valueAt(source, path);
      /** @type {unknown} The value after cleaning against the stored value's type. */
      const cleaned = typeof current === 'number' && typeof value === 'string' && value.trim() !== ''
         && Number.isFinite(Number(value))
         ? Number(value)
         : value;
      if (JSON.stringify(cleaned) !== JSON.stringify(current)) {
         diff[key] = cleaned;
      }
   }
   return diff;
}

/** @type {Record<string, unknown>} Stored setting values keyed by setting name. */
let stored;

/** @type {object} The mock world scene. */
let scene;

/** @type {object[]} The scene's tokens, in collection (and view number) order. */
let tokens;

/** @type {object} The linked world actor. */
let captain;

/** @type {import('vitest').Mock} The fake approval service's request; it records each question. */
let request;

/** @type {object} The fake approval service. */
let service;

/** @type {object} The call approval the tool receives. */
let approval;

/** @type {object} The mock combat of the scene. */
let combat;

/**
 * Name the id of the n-th mock token.
 * @param {number} n - The token's 1-based number.
 * @returns {string} A 16-character id.
 */
function tokenId(n) {
   return `TOKEN${String(n).padStart(11, '0')}`;
}

/**
 * Make a mock active effect that carries one status. Foundry's `Actor#statuses` holds the statuses of active effects
 * only, while `Actor#toggleStatusEffect(id, { active: false })` deletes, for a status with no fixed `_id`, every
 * effect whose statuses are exactly that id, enabled or not (`client/documents/actor.mjs:558-570`).
 * @param {string} status - The status id the effect carries.
 * @param {object} state - Whether the effect applies.
 * @param {boolean} [state.disabled] - Whether the effect is disabled.
 * @param {boolean} [state.isSuppressed] - Whether the effect is suppressed.
 * @returns {object} The mock effect.
 */
function makeEffect(status, { disabled = false, isSuppressed = false }) {
   return {
      id: `EFFECT${status.padStart(10, '0').slice(-10)}`,
      documentName: 'ActiveEffect',
      statuses: new Set([status]),
      disabled,
      isSuppressed,
      active: !disabled && !isSuppressed,
   };
}

/**
 * Make a mock token on level 1 of the scene, with its actor: a synthetic actor for an unlinked token, the world actor
 * for a linked one.
 * @param {object} spec - The token's fields.
 * @param {number} spec.n - The token's 1-based number.
 * @param {string} spec.name - The name the token shows on the map.
 * @param {boolean} spec.linked - Whether the token is linked to its world actor.
 * @param {boolean} spec.hidden - Whether the token is hidden.
 * @param {number} spec.x - The token's left edge.
 * @param {number} spec.y - The token's top edge.
 * @param {string[]} spec.statuses - The status ids its actor has.
 * @param {object[]} [spec.effects] - Its actor's effects; by default one enabled effect per status.
 * @param {object} [spec.delta] - The source of its actor delta; empty by default.
 * @returns {object} The mock token.
 */
function makeToken({ n, name, linked, hidden, x, y, statuses, effects, delta = {} }) {
   /** @type {string} The token id. */
   const id = tokenId(n);
   /** @type {object} The token document. */
   const token = {
      id,
      uuid: `Scene.${SCENE_ID}.Token.${id}`,
      documentName: 'Token',
      name,
      actorId: linked ? CAPTAIN_ID : BANDIT_ID,
      actorLink: linked,
      hidden,
      x,
      y,
      width: 1,
      height: 1,
      shape: 4,
      level: L1,
      parent: scene,
      pack: null,
   };
   token._source = {
      _id: id,
      name,
      actorId: token.actorId,
      actorLink: linked,
      hidden,
      x,
      y,
      width: 1,
      height: 1,
      level: L1,
      delta,
   };
   token.updateSource = vi.fn((changes) => dryRunDiff(token._source, changes));
   token.actor = linked ? captain : {
      id: BANDIT_ID,
      uuid: `${token.uuid}.Actor.${BANDIT_ID}`,
      documentName: 'Actor',
      name,
      isToken: true,
      parent: token,
      pack: null,
      statuses: new Set(statuses),
      effects: effects ?? statuses.map((status) => makeEffect(status, {})),
      items: [],
      toggleStatusEffect: vi.fn(async () => true),
   };
   return token;
}

/**
 * Give every actor in the scene Foundry's own toggle, as in a game system that does not replace it, so a call asks only
 * about the effects that toggle deletes.
 * @returns {void}
 */
function useCoreToggle() {
   /** @type {import('vitest').Mock} The one toggle the actors share, as they share Foundry's prototype method. */
   const toggle = vi.fn(async () => true);
   foundry.documents.Actor.prototype.toggleStatusEffect = toggle;
   for (const token of tokens) {
      token.actor.toggleStatusEffect = toggle;
   }
}

/**
 * Put the given tokens in the scene.
 * @param {object[]} list - The tokens, in collection order.
 * @returns {void}
 */
function setTokens(list) {
   tokens = list;
   scene.tokens = new MockCollection(list);
}

/**
 * Make a call approval whose service answers every question with the given answer.
 * @param {object} answer - The answer to give.
 * @returns {object} The call approval.
 */
function approvalAnswering(answer) {
   request = vi.fn(async () => answer);
   service = {
      request,
      grants: createGrantStore({ now: () => 1000 }),
   };
   return createCallApproval({
      connection: CONNECTION,
      service,
   });
}

/**
 * Every patch of the last call of `prepareUpdates`.
 * @returns {Array<{ path: string, value: unknown }>} The patches, in order.
 */
function lastPatches() {
   return vi.mocked(prepareUpdates).mock.calls.at(-1)[0].flatMap((entry) => entry.patches);
}

/**
 * The ids of the tokens the last call of `prepareUpdates` patches, in first-patch order.
 * @returns {string[]} The token ids.
 */
function patchedIds() {
   return [...new Set(lastPatches().map((patch) => patch.path.split('.')[1]))];
}

beforeEach(() => {
   stored = {
      worldChanges: 'ask',
      worldDeletes: 'ask',
      mapChanges: 'ask',
      mapDeletes: 'ask',
      compendiumChanges: 'ask',
      compendiumDeletes: 'ask',
   };
   captain = {
      id: CAPTAIN_ID,
      uuid: `Actor.${CAPTAIN_ID}`,
      documentName: 'Actor',
      name: 'MOCK_Captain',
      isToken: false,
      parent: null,
      pack: null,
      statuses: new Set(['poisoned']),
      effects: [makeEffect('poisoned', {})],
      items: [],
      toggleStatusEffect: vi.fn(async () => true),
   };
   scene = {
      id: SCENE_ID,
      uuid: `Scene.${SCENE_ID}`,
      name: 'MOCK Scene',
      documentName: 'Scene',
      parent: null,
      pack: null,
      grid: {
         type: 1,
         size: 100,
         sizeX: 100,
         sizeY: 100,
      },
      dimensions: {
         sceneX: 0,
         sceneY: 0,
         sceneWidth: 1000,
         sceneHeight: 1000,
         width: 1000,
         height: 1000,
         size: 100,
      },
      levels: new MockCollection([
         { id: L1 },
         { id: L2 },
      ]),
      walls: new MockCollection([]),
   };
   scene.initialLevel = scene.levels.get(L1);
   setTokens([
      makeToken({
         n: 1,
         name: 'MOCK_Bandit A',
         linked: false,
         hidden: false,
         x: 0,
         y: 0,
         statuses: ['poisoned'],
      }),
      makeToken({
         n: 2,
         name: 'MOCK_Bandit B',
         linked: false,
         hidden: true,
         x: 100,
         y: 0,
         statuses: [],
      }),
      makeToken({
         n: 3,
         name: 'MOCK_Captain',
         linked: true,
         hidden: false,
         x: 300,
         y: 300,
         statuses: [],
      }),
   ]);
   combat = {
      id: 'COMBAT0000000001',
      uuid: 'Combat.COMBAT0000000001',
      documentName: 'Combat',
      parent: null,
      pack: null,
      deleteEmbeddedDocuments: vi.fn(async (name, ids) => ids.map((id) => ({
         uuid: `Combat.COMBAT0000000001.Combatant.${id}`,
      }))),
   };
   globalThis.game = {
      settings: {
         get: vi.fn((module, key) => stored[key]),
      },
      scenes: {
         get: vi.fn((id) => (id === SCENE_ID ? scene : undefined)),
      },
      actors: {
         get: vi.fn((id) => (id === CAPTAIN_ID ? captain : undefined)),
      },
   };
   globalThis.CONFIG = {
      statusEffects: statusConfig([
         { id: 'poisoned' },
         { id: 'prone' },
         {
            id: STUNNED,
            _id: STUNNED_EFFECT_ID,
            statuses: ['incapacitated'],
         },
      ]),
   };
   // Each mock actor has its own toggle, so it reads as a game system's override unless a test makes it Foundry's own.
   globalThis.foundry = {
      ...globalThis.foundry,
      documents: { Actor: { prototype: {} } },
   };
   // The update_documents guard asks one maps change per token patched, or refuses under Always deny.
   vi.mocked(prepareUpdates).mockReset();
   vi.mocked(prepareUpdates).mockImplementation(async (updates, { needs } = {}) => {
      /** @type {string} The mapChanges permission as the guard reads it. */
      const permission = readPermission('maps', 'change');
      if (permission === 'deny') {
         throw new ScriptError(GATE_DENIED, permissionDenial('maps', 'change'));
      }
      for (const entry of updates) {
         for (const id of new Set(entry.patches.map((patch) => patch.path.split('.')[1]))) {
            if (permission === 'ask') {
               needs?.add(needOf(scene.tokens.get(id), 'maps', 'change'));
            }
         }
      }
      return updates.map((entry) => ({ entry }));
   });
   vi.mocked(runUpdates).mockReset();
   vi.mocked(runUpdates).mockImplementation(async (plans) => plans.map((plan) => ({
      uuid: plan.entry.uuid,
      changed: plan.entry.patches.map((patch) => patch.path),
   })));
   vi.mocked(spreadPositions).mockReset();
   vi.mocked(addToCombat).mockClear();
   vi.mocked(combatantsOf).mockReset();
   vi.mocked(combatantsOf).mockImplementation((unused, ids) => ids.map((id) => ({
      id: `CBT${id.slice(5)}`,
      uuid: `Combat.${combat.id}.Combatant.CBT${id.slice(5)}`,
      documentName: 'Combatant',
      name: scene.tokens.get(id).name,
      tokenId: id,
      parent: combat,
      pack: null,
   })));
   vi.mocked(viewNumbers).mockReset();
   vi.mocked(viewNumbers).mockImplementation(() => tokens
      .filter((token) => token.level === L1)
      .map((token, index) => ({
         label: `t${index + 1}`,
         id: token.id,
      })));
   approval = approvalAnswering({
      answer: 'once',
      route: 'window',
   });
});

afterEach(() => {
   delete globalThis.game;
   delete globalThis.CONFIG;
});

describe('editTokens selection', () => {
   it('selects tokens by id and by view number', async () => {
      await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            tokenId(1),
            't3',
         ],
         hidden: true,
         approval,
      });
      expect(patchedIds()).toEqual([
         tokenId(1),
         tokenId(3),
      ]);
   });

   it('selects tokens by filter: a name pattern, an actor uuid, hidden or visible', async () => {
      /** @type {Array<[object, string[]]>} Each filter and the tokens it selects. */
      const cases = [
         [
            { name: '/^mock_bandit/i' },
            [
               tokenId(1),
               tokenId(2),
            ],
         ],
         [
            { name: 'MOCK_Captain' },
            [tokenId(3)],
         ],
         [
            { actor: `Actor.${BANDIT_ID}` },
            [
               tokenId(1),
               tokenId(2),
            ],
         ],
         [
            { actor: `Actor.${CAPTAIN_ID}` },
            [tokenId(3)],
         ],
         [
            { hidden: true },
            [tokenId(2)],
         ],
         [
            { hidden: false },
            [
               tokenId(1),
               tokenId(3),
            ],
         ],
      ];
      for (const [filter, expected] of cases) {
         await editTokens({
            scene: SCENE_ID,
            level: L1,
            filter,
            name: 'MOCK_Renamed',
            approval,
         });
         expect(patchedIds()).toEqual(expected);
      }
   });

   it('refuses tokens with filter, and a call naming neither', async () => {
      await expect(editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: ['t1'],
         filter: { hidden: true },
         hidden: false,
         approval,
      })).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      await expect(editTokens({
         scene: SCENE_ID,
         level: L1,
         hidden: false,
         approval,
      })).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      expect(request).not.toHaveBeenCalled();
      expect(runUpdates).not.toHaveBeenCalled();
   });

   it('refuses a call with no change', async () => {
      await expect(editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: ['t1'],
         approval,
      })).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      expect(request).not.toHaveBeenCalled();
      expect(runUpdates).not.toHaveBeenCalled();
   });
});

describe('editTokens approval and writes', () => {
   it('asks once for the whole call with the count and the change kinds', async () => {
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
               x: 500,
               y: 600,
            },
         ],
         skipped: 0,
      });
      await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            't1',
            't2',
            't3',
         ],
         move: {
            at: {
               x: 550,
               y: 550,
            },
         },
         hidden: true,
         conditions: { on: ['poisoned'] },
         combat: 'remove',
         approval,
      });
      expect(service.request).toHaveBeenCalledTimes(1);
      expect(service.request.mock.calls[0][0]).toMatchObject({
         keys: [
            'maps.change',
            'world.delete',
         ],
         detail: 'edit_tokens: 3 tokens; changes: move, hidden, conditions, combat',
      });
   });

   it('writes token changes as one update of the scene through prepareUpdates and runUpdates', async () => {
      /** @type {object} The tool's result. */
      const result = await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            't1',
            't2',
            't3',
         ],
         hidden: true,
         approval,
      });
      expect(prepareUpdates.mock.calls.at(-1)[0]).toEqual([
         {
            uuid: scene.uuid,
            patches: expect.arrayContaining([
               {
                  path: `tokens.${tokenId(1)}.hidden`,
                  value: true,
               },
               {
                  path: `tokens.${tokenId(2)}.hidden`,
                  value: true,
               },
               {
                  path: `tokens.${tokenId(3)}.hidden`,
                  value: true,
               },
            ]),
         },
      ]);
      expect(runUpdates).toHaveBeenCalledTimes(1);
      expect(runUpdates).toHaveBeenCalledWith(
         await vi.mocked(prepareUpdates).mock.results.at(-1).value,
         {
            approval,
            recordEmbedded: true,
         },
      );
      expect(result).toMatchObject({ changed: 3 });
      expect(result.failures).toBeUndefined();
   });

   it('moves by exact positions, or spreads with the reach rule leaving the moved tokens out of the occupied spaces',
      async () => {
         await editTokens({
            scene: SCENE_ID,
            level: L1,
            tokens: [
               't1',
               't2',
            ],
            move: {
               positions: [
                  {
                     x: 200,
                     y: 200,
                  },
                  {
                     x: 300,
                     y: 200,
                  },
               ],
            },
            approval,
         });
         expect(spreadPositions).not.toHaveBeenCalled();
         expect(lastPatches()).toEqual(expect.arrayContaining([
            {
               path: `tokens.${tokenId(1)}.x`,
               value: 200,
            },
            {
               path: `tokens.${tokenId(1)}.y`,
               value: 200,
            },
            {
               path: `tokens.${tokenId(2)}.x`,
               value: 300,
            },
            {
               path: `tokens.${tokenId(2)}.y`,
               value: 200,
            },
         ]));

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
            ],
            skipped: 0,
         });
         await editTokens({
            scene: SCENE_ID,
            level: L1,
            tokens: [
               't1',
               't2',
            ],
            move: {
               at: {
                  x: 550,
                  y: 550,
               },
            },
            approval,
         });
         expect(spreadPositions).toHaveBeenCalledTimes(1);
         /** @type {Record<string, unknown>} The spread inputs of the one call. */
         const input = vi.mocked(spreadPositions).mock.calls[0][0];
         expect(input).toMatchObject({
            grid: scene.grid,
            at: {
               x: 550,
               y: 550,
            },
            count: 2,
            size: {
               width: 1,
               height: 1,
               shape: 4,
            },
            levelId: L1,
         });
         expect(input.occupied).toContainEqual({
            x: 300,
            y: 300,
            width: 1,
            height: 1,
            shape: 4,
         });
         expect(input.occupied).not.toContainEqual(expect.objectContaining({
            x: 0,
            y: 0,
         }));
         expect(input.occupied).not.toContainEqual(expect.objectContaining({
            x: 100,
            y: 0,
         }));
         expect(lastPatches()).toEqual(expect.arrayContaining([
            {
               path: `tokens.${tokenId(1)}.x`,
               value: 500,
            },
            {
               path: `tokens.${tokenId(2)}.x`,
               value: 600,
            },
         ]));
      });

   it('moves to another level with move.level', async () => {
      await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: ['t1'],
         move: {
            positions: [
               {
                  x: 200,
                  y: 200,
               },
            ],
            level: L2,
         },
         approval,
      });
      expect(lastPatches()).toEqual(expect.arrayContaining([
         {
            path: `tokens.${tokenId(1)}.level`,
            value: L2,
         },
      ]));
   });

   it('renames with the name pattern', async () => {
      await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            't3',
            't1',
            't2',
         ],
         name: 'MOCK_Guard {n}',
         approval,
      });
      // The selection is in view number order whatever order the call names the tokens in.
      expect(lastPatches()).toEqual(expect.arrayContaining([
         {
            path: `tokens.${tokenId(1)}.name`,
            value: 'MOCK_Guard 1',
         },
         {
            path: `tokens.${tokenId(2)}.name`,
            value: 'MOCK_Guard 2',
         },
         {
            path: `tokens.${tokenId(3)}.name`,
            value: 'MOCK_Guard 3',
         },
      ]));
   });

   it('writes values on unlinked tokens as delta patches', async () => {
      await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            't1',
            't2',
         ],
         values: [
            {
               path: 'system.hp.value',
               value: '3',
            },
         ],
         approval,
      });
      expect(lastPatches()).toEqual(expect.arrayContaining([
         {
            path: `tokens.${tokenId(1)}.delta.system.hp.value`,
            value: 3,
         },
         {
            path: `tokens.${tokenId(2)}.delta.system.hp.value`,
            value: 3,
         },
      ]));
   });

   it('refuses values when a selected token is linked, naming update_documents, and asks nothing', async () => {
      /** @type {unknown} What the call threw. */
      const error = await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            't1',
            't3',
         ],
         values: [
            {
               path: 'system.hp.value',
               value: '3',
            },
         ],
         approval,
      }).catch((caught) => caught);
      expect(error).toMatchObject({ code: 'ARGS_INVALID' });
      expect(error.message).toContain('update_documents');
      expect(request).not.toHaveBeenCalled();
      expect(runUpdates).not.toHaveBeenCalled();
   });

   it('turning a condition on asks nothing and toggles it on', async () => {
      await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            't2',
            't3',
         ],
         conditions: { on: ['poisoned'] },
         approval,
      });
      expect(service.request).not.toHaveBeenCalled();
      expect(tokens[1].actor.toggleStatusEffect).toHaveBeenCalledWith('poisoned', { active: true });
      expect(captain.toggleStatusEffect).toHaveBeenCalledWith('poisoned', { active: true });
   });

   it('turning a condition off asks under worldChanges for a linked actor and mapChanges for an unlinked one',
      async () => {
         useCoreToggle();
         await editTokens({
            scene: SCENE_ID,
            level: L1,
            tokens: [
               't1',
               't3',
            ],
            conditions: { off: ['poisoned'] },
            approval,
         });
         expect(service.request).toHaveBeenCalledTimes(1);
         expect(service.request.mock.calls[0][0].keys).toEqual([
            'maps.change',
            'world.change',
         ]);
         expect(tokens[0].actor.toggleStatusEffect).toHaveBeenCalledWith('poisoned', { active: false });
         expect(captain.toggleStatusEffect).toHaveBeenCalledWith('poisoned', { active: false });
      });

   it('turning a condition off writes with every delete set to Always deny and changes allowed', async () => {
      for (const setting of [
         'worldDeletes',
         'mapDeletes',
         'compendiumDeletes',
      ]) {
         stored[setting] = 'deny';
      }
      for (const setting of [
         'worldChanges',
         'mapChanges',
      ]) {
         stored[setting] = 'allow';
      }
      await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            't1',
            't3',
         ],
         conditions: { off: ['poisoned'] },
         approval,
      });
      expect(service.request).not.toHaveBeenCalled();
      expect(tokens[0].actor.toggleStatusEffect).toHaveBeenCalledWith('poisoned', { active: false });
      expect(captain.toggleStatusEffect).toHaveBeenCalledWith('poisoned', { active: false });
   });

   it('with changes set to Ask, a condition off is asked once as a change; a combat removal is a world delete',
      async () => {
         for (const setting of [
            'worldDeletes',
            'mapDeletes',
         ]) {
            stored[setting] = 'deny';
         }
         useCoreToggle();
         await editTokens({
            scene: SCENE_ID,
            level: L1,
            tokens: [
               't1',
               't3',
            ],
            conditions: { off: ['poisoned'] },
            approval,
         });
         expect(service.request).toHaveBeenCalledTimes(1);
         expect(service.request.mock.calls[0][0].keys).toEqual([
            'maps.change',
            'world.change',
         ]);
         stored.worldDeletes = 'ask';
         service.request.mockClear();
         await editTokens({
            scene: SCENE_ID,
            level: L1,
            tokens: [
               't1',
               't2',
            ],
            combat: 'remove',
            approval,
         });
         expect(service.request).toHaveBeenCalledTimes(1);
         expect(service.request.mock.calls[0][0].keys).toEqual(['world.delete']);
      });

   it('lists the uuid of every token, effect and combatant it writes under the write log key', async () => {
      /** @type {string} The uuid of the effect the call deletes. */
      const poisoned = `${tokens[0].actor.uuid}.ActiveEffect.${tokens[0].actor.effects[0].id}`;
      tokens[0].actor.effects[0].uuid = poisoned;
      for (const token of tokens.slice(0, 2)) {
         token.actor.toggleStatusEffect = vi.fn(async (id, { active }) => {
            if (active) {
               return { uuid: `${token.actor.uuid}.ActiveEffect.ON${id}` };
            }
            token.actor.effects = [];
            return false;
         });
      }
      /** @type {Record<string, unknown>} The call's result. */
      const result = await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            tokenId(1),
            tokenId(2),
         ],
         hidden: true,
         conditions: {
            on: ['prone'],
            off: ['poisoned'],
         },
         combat: 'add',
         approval,
      });
      expect(result[WRITTEN_UUIDS_KEY]).toEqual([
         tokens[0].uuid,
         tokens[1].uuid,
         `${tokens[0].actor.uuid}.ActiveEffect.ONprone`,
         `${tokens[1].actor.uuid}.ActiveEffect.ONprone`,
         poisoned,
         `Combat.COMBAT0000000001.Combatant.ADD${tokenId(1).slice(5)}`,
         `Combat.COMBAT0000000001.Combatant.ADD${tokenId(2).slice(5)}`,
      ]);
   });

   it('lists the uuids of the combatants it removes under the write log key', async () => {
      /** @type {Record<string, unknown>} The call's result. */
      const result = await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [tokenId(1)],
         combat: 'remove',
         approval,
      });
      expect(result[WRITTEN_UUIDS_KEY]).toEqual([`Combat.${combat.id}.Combatant.CBT${tokenId(1).slice(5)}`]);
   });

   it('leaves out the effects and combatants whose deletion Foundry did not carry out', async () => {
      /** @type {object[]} Two effects that hold only the status; a hook keeps the second. */
      const effects = [
         'A',
         'B',
      ].map((id) => ({
         ...makeEffect('poisoned', {}),
         id,
         uuid: `${tokens[0].actor.uuid}.ActiveEffect.${id}`,
      }));
      tokens[0].actor.effects = effects;
      tokens[0].actor.toggleStatusEffect = vi.fn(async () => {
         tokens[0].actor.effects = [effects[1]];
         return false;
      });
      combat.deleteEmbeddedDocuments.mockImplementation(async (name, [id]) => [
         { uuid: `${combat.uuid}.Combatant.${id}` },
      ]);
      /** @type {Set<string>} The uuids the call records as written. */
      const written = new Set();
      /** @type {Record<string, unknown>} The call's result. */
      const result = await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            tokenId(1),
            tokenId(2),
         ],
         conditions: { off: ['poisoned'] },
         combat: 'remove',
         approval: createCallApproval({
            connection: CONNECTION,
            service,
            written,
         }),
      });
      expect(result[WRITTEN_UUIDS_KEY]).toEqual([
         effects[0].uuid,
         `${combat.uuid}.Combatant.CBT${tokenId(1).slice(5)}`,
      ]);
      expect([...written]).toEqual(result[WRITTEN_UUIDS_KEY]);
   });

   it('fails a token whose condition effect Foundry did not delete', async () => {
      // Token 1's toggle deletes nothing, as when a hook stops the deletion; token 2 never had the condition.
      tokens[0].actor.toggleStatusEffect = vi.fn(async () => false);
      /** @type {Record<string, unknown>} The call's result. */
      const result = await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            tokenId(1),
            tokenId(2),
         ],
         conditions: { off: ['poisoned'] },
         approval,
      });
      expect(result).toEqual({
         changed: 1,
         failed: 1,
         failures: [
            {
               token: tokenId(1),
               code: 'WRITE_NOT_APPLIED',
               message: 'Foundry did not delete the effect of condition poisoned.',
            },
         ],
         [WRITTEN_UUIDS_KEY]: [],
      });
   });

   it('fails a token whose combatant Foundry did not delete', async () => {
      combat.deleteEmbeddedDocuments.mockImplementation(async (name, [id]) => [
         { uuid: `${combat.uuid}.Combatant.${id}` },
      ]);
      /** @type {Record<string, unknown>} The call's result. */
      const result = await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            tokenId(1),
            tokenId(2),
         ],
         combat: 'remove',
         approval,
      });
      expect(result).toEqual({
         changed: 1,
         failed: 1,
         failures: [
            {
               token: tokenId(2),
               code: 'WRITE_NOT_APPLIED',
               message: 'Foundry did not remove the token from combat.',
            },
         ],
         [WRITTEN_UUIDS_KEY]: [`${combat.uuid}.Combatant.CBT${tokenId(1).slice(5)}`],
      });
   });

   it('fails a token whose condition effect or combatant Foundry did not add', async () => {
      // A hook stops token 1's condition, so the toggle answers nothing, and token 2's combatant.
      tokens[0].actor.toggleStatusEffect = vi.fn(async () => undefined);
      vi.mocked(addToCombat).mockImplementationOnce(async (unused, list) => [list[1]]);
      /** @type {Record<string, unknown>} The call's result. */
      const result = await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            tokenId(1),
            tokenId(2),
         ],
         conditions: { on: ['prone'] },
         combat: 'add',
         approval,
      });
      expect(result).toEqual({
         changed: 0,
         failed: 2,
         failures: [
            {
               token: tokenId(1),
               code: 'WRITE_NOT_APPLIED',
               message: 'Foundry did not add condition prone.',
            },
            {
               token: tokenId(2),
               code: 'WRITE_NOT_APPLIED',
               message: 'Foundry did not add the token to the scene combat.',
            },
         ],
         [WRITTEN_UUIDS_KEY]: [],
      });
   });

   it('lists a combat it created even when its combatants fail', async () => {
      vi.mocked(addToCombat).mockImplementationOnce(async (unused, list, note) => {
         note(['Combat.NEW']);
         throw new Error('MOCK_db_down');
      });
      /** @type {Record<string, unknown>} The call's result. */
      const result = await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [tokenId(1)],
         combat: 'add',
         approval,
      });
      expect(result).toMatchObject({
         failed: 1,
         [WRITTEN_UUIDS_KEY]: ['Combat.NEW'],
      });
   });

   it('records the tokens and effects already written when the call is cancelled midway', async () => {
      /** @type {AbortController} Cancels the call while the first condition is turned on. */
      const controller = new AbortController();
      tokens[0].actor.toggleStatusEffect = vi.fn(async (id) => {
         controller.abort();
         return { uuid: `${tokens[0].actor.uuid}.ActiveEffect.ON${id}` };
      });
      /** @type {Set<string>} The uuids the call records as written. */
      const written = new Set();
      await expect(editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            tokenId(1),
            tokenId(2),
         ],
         hidden: true,
         conditions: { on: ['prone'] },
         approval: createCallApproval({
            connection: CONNECTION,
            signal: controller.signal,
            service,
            written,
         }),
      })).rejects.toMatchObject({ code: APPROVAL_DENIED });
      expect([...written]).toEqual([
         tokens[0].uuid,
         tokens[1].uuid,
         `${tokens[0].actor.uuid}.ActiveEffect.ONprone`,
      ]);
   });

   it('adding to combat asks nothing and uses addToCombat', async () => {
      await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            't1',
            't2',
         ],
         combat: 'add',
         approval,
      });
      expect(service.request).not.toHaveBeenCalled();
      expect(addToCombat).toHaveBeenCalledTimes(1);
      expect(addToCombat).toHaveBeenCalledWith(scene, [
         tokens[0],
         tokens[1],
      ], expect.any(Function));
   });

   it('removing from combat asks under worldDeletes and deletes those combatants', async () => {
      await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            't1',
            't2',
         ],
         combat: 'remove',
         approval,
      });
      expect(combatantsOf).toHaveBeenCalledWith(scene, [
         tokenId(1),
         tokenId(2),
      ]);
      expect(service.request).toHaveBeenCalledTimes(1);
      expect(service.request.mock.calls[0][0].keys).toEqual(['world.delete']);
      expect(service.request.mock.calls[0][0].rows).toEqual([expect.objectContaining({
         area: 'world',
         action: 'delete',
         count: 2,
         types: ['Combatant'],
      })]);
      expect(combat.deleteEmbeddedDocuments).toHaveBeenCalledWith('Combatant', [
         'CBT00000000001',
         'CBT00000000002',
      ]);
   });

   it('Always deny refuses with GATE_DENIED before any ask or write', async () => {
      stored.mapChanges = 'deny';
      await expect(editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: ['t1'],
         hidden: true,
         conditions: { off: ['poisoned'] },
         approval,
      })).rejects.toMatchObject({
         code: GATE_DENIED,
         message: permissionDenial('maps', 'change'),
      });
      stored.mapChanges = 'ask';
      stored.worldDeletes = 'deny';
      await expect(editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            't1',
            't2',
         ],
         hidden: true,
         combat: 'remove',
         approval,
      })).rejects.toMatchObject({
         code: GATE_DENIED,
         message: permissionDenial('world', 'delete'),
      });
      stored.worldDeletes = 'ask';
      stored.mapChanges = 'deny';
      await expect(editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: ['t1'],
         conditions: { off: ['poisoned'] },
         approval,
      })).rejects.toMatchObject({
         code: GATE_DENIED,
         message: permissionDenial('maps', 'change'),
      });
      expect(service.request).not.toHaveBeenCalled();
      expect(runUpdates).not.toHaveBeenCalled();
      expect(tokens[0].actor.toggleStatusEffect).not.toHaveBeenCalled();
      expect(combat.deleteEmbeddedDocuments).not.toHaveBeenCalled();
   });

   it('a deny writes nothing', async () => {
      approval = approvalAnswering({
         answer: 'deny',
         cause: 'denied',
         route: 'window',
      });
      await expect(editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            't1',
            't3',
         ],
         hidden: true,
         conditions: { off: ['poisoned'] },
         combat: 'remove',
         approval,
      })).rejects.toMatchObject({ code: APPROVAL_DENIED });
      expect(request).toHaveBeenCalledTimes(1);
      expect(runUpdates).not.toHaveBeenCalled();
      expect(tokens[0].actor.toggleStatusEffect).not.toHaveBeenCalled();
      expect(captain.toggleStatusEffect).not.toHaveBeenCalled();
      expect(combat.deleteEmbeddedDocuments).not.toHaveBeenCalled();
   });

   it('reports failures capped at 10 with the true count, naming tokens under token', async () => {
      setTokens(Array.from({ length: 12 }, (unused, index) => makeToken({
         n: index + 1,
         name: `MOCK_Bandit ${index + 1}`,
         linked: false,
         hidden: false,
         x: 100 * (index % 10),
         y: 100 * Math.floor(index / 10),
         statuses: [],
      })));
      for (const token of tokens) {
         token.actor.toggleStatusEffect.mockRejectedValue(new Error('MOCK status failure'));
      }
      /** @type {object} The tool's result. */
      const result = await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: tokens.map((token) => token.id),
         conditions: { on: ['poisoned'] },
         approval,
      });
      expect(result).toMatchObject({
         changed: 0,
         failed: 12,
      });
      expect(result.failures).toHaveLength(10);
      expect(result.failures[0]).toEqual({
         token: tokenId(1),
         code: expect.any(String),
         message: expect.any(String),
      });
   });

   it('turning a condition off asks a change for a disabled or suppressed effect the toggle deletes', async () => {
      setTokens([
         tokens[0],
         makeToken({
            n: 2,
            name: 'MOCK_Bandit B',
            linked: false,
            hidden: true,
            x: 100,
            y: 0,
            statuses: [],
            effects: [makeEffect('poisoned', { disabled: true })],
         }),
         tokens[2],
      ]);
      captain.statuses = new Set();
      captain.effects = [makeEffect('poisoned', { isSuppressed: true })];
      useCoreToggle();
      await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            't2',
            't3',
         ],
         conditions: { off: ['poisoned'] },
         approval,
      });
      expect(service.request).toHaveBeenCalledTimes(1);
      expect(service.request.mock.calls[0][0].keys).toEqual([
         'maps.change',
         'world.change',
      ]);
      expect(tokens[1].actor.toggleStatusEffect).toHaveBeenCalledWith('poisoned', { active: false });
      expect(captain.toggleStatusEffect).toHaveBeenCalledWith('poisoned', { active: false });
   });

   it('Always deny refuses turning off a condition whose only effect is disabled, writing nothing', async () => {
      setTokens([
         tokens[0],
         makeToken({
            n: 2,
            name: 'MOCK_Bandit B',
            linked: false,
            hidden: true,
            x: 100,
            y: 0,
            statuses: [],
            effects: [makeEffect('poisoned', { disabled: true })],
         }),
         tokens[2],
      ]);
      stored.mapChanges = 'deny';
      useCoreToggle();
      await expect(editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: ['t2'],
         conditions: { off: ['poisoned'] },
         approval,
      })).rejects.toMatchObject({
         code: GATE_DENIED,
         message: permissionDenial('maps', 'change'),
      });
      expect(service.request).not.toHaveBeenCalled();
      expect(runUpdates).not.toHaveBeenCalled();
      expect(tokens[1].actor.toggleStatusEffect).not.toHaveBeenCalled();
   });

   it('an empty selection with combat add writes nothing and adds nothing to combat', async () => {
      /** @type {Array<object>} Each selection that chooses no token. */
      const empty = [
         { tokens: [] },
         { filter: { name: 'MOCK_Nobody' } },
      ];
      for (const selection of empty) {
         /** @type {object} The tool's result. */
         const result = await editTokens({
            scene: SCENE_ID,
            level: L1,
            ...selection,
            combat: 'add',
            approval,
         });
         expect(result).toEqual({
            changed: 0,
            [WRITTEN_UUIDS_KEY]: [],
         });
      }
      expect(addToCombat).not.toHaveBeenCalled();
      expect(service.request).not.toHaveBeenCalled();
      expect(runUpdates).not.toHaveBeenCalled();
   });

   it('a token the spread finds no space for gets no patch and fails with NO_SPACE', async () => {
      vi.mocked(spreadPositions).mockReturnValue({
         positions: [
            {
               x: 500,
               y: 500,
            },
         ],
         skipped: 1,
      });
      /** @type {object} The tool's result. */
      const result = await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            't1',
            't2',
         ],
         move: {
            at: {
               x: 550,
               y: 550,
            },
            level: L2,
         },
         hidden: false,
         name: 'MOCK_Guard {n}',
         values: [
            {
               path: 'system.hp.value',
               value: '3',
            },
         ],
         approval,
      });
      expect(patchedIds()).toEqual([tokenId(1)]);
      expect(lastPatches()).toEqual(expect.arrayContaining([
         {
            path: `tokens.${tokenId(1)}.level`,
            value: L2,
         },
         {
            path: `tokens.${tokenId(1)}.x`,
            value: 500,
         },
      ]));
      expect(result).toMatchObject({
         changed: 1,
         failed: 1,
      });
      expect(result.failures).toEqual([
         {
            token: tokenId(2),
            code: 'NO_SPACE',
            message: expect.any(String),
         },
      ]);
   });

   it('a patched token Foundry did not update fails with WRITE_NOT_APPLIED; applied condition and combat adds do not',
      async () => {
         vi.mocked(runUpdates).mockImplementation(async (plans) => plans.map((plan) => ({
            uuid: plan.entry.uuid,
            changed: plan.entry.patches
               .map((patch) => patch.path)
               .filter((path) => !path.startsWith(`tokens.${tokenId(2)}.`)),
         })));
         /** @type {object} The result of the call whose update left token 2 out, though its name differs. */
         const result = await editTokens({
            scene: SCENE_ID,
            level: L1,
            tokens: [
               't1',
               't2',
            ],
            name: 'MOCK_Guard {n}',
            approval,
         });
         expect(result).toMatchObject({
            changed: 1,
            failed: 1,
         });
         expect(result.failures).toEqual([
            {
               token: tokenId(2),
               code: 'WRITE_NOT_APPLIED',
               message: expect.any(String),
            },
         ]);

         vi.mocked(runUpdates).mockReset();
         vi.mocked(runUpdates).mockImplementation(async () => []);
         // The level patch holds the level both tokens already stand on, so Foundry applies nothing and no token fails
         // for it; the condition and combat changes add no failure either.
         /** @type {object} The result of a call whose only token patch changes nothing. */
         const unpatched = await editTokens({
            scene: SCENE_ID,
            level: L1,
            tokens: [
               't1',
               't2',
            ],
            move: { level: L1 },
            conditions: { on: ['prone'] },
            combat: 'add',
            approval,
         });
         expect(runUpdates).toHaveBeenCalledTimes(1);
         expect(unpatched).toEqual({
            changed: 2,
            [WRITTEN_UUIDS_KEY]: [
               `Combat.COMBAT0000000001.Combatant.ADD${tokenId(1).slice(5)}`,
               `Combat.COMBAT0000000001.Combatant.ADD${tokenId(2).slice(5)}`,
            ],
         });
      });

   it('a token Foundry leaves out because it already holds the patched value is not a failure', async () => {
      // Foundry skips a document whose cleaned diff is empty (client/data/client-backend.mjs:246-262), so its rows
      // leave token 2, already hidden, out.
      vi.mocked(runUpdates).mockImplementation(async (plans) => plans.map((plan) => ({
         uuid: plan.entry.uuid,
         changed: plan.entry.patches
            .map((patch) => patch.path)
            .filter((path) => !path.startsWith(`tokens.${tokenId(2)}.`)),
      })));
      /** @type {object} The tool's result. */
      const result = await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            't1',
            't2',
         ],
         hidden: true,
         approval,
      });
      expect(runUpdates).toHaveBeenCalledTimes(1);
      expect(result).toEqual({
         changed: 2,
         [WRITTEN_UUIDS_KEY]: [tokens[0].uuid],
      });
   });

   it('a token Foundry leaves out whose dry-run updateSource throws fails with WRITE_NOT_APPLIED', async () => {
      // Token 2 already holds the patched hidden value, but Foundry's dry run cannot clean the patch, so its absence
      // from the rows cannot be proved to be an empty diff.
      tokens[1].updateSource.mockImplementation(() => {
         throw new Error('MOCK clean failure');
      });
      vi.mocked(runUpdates).mockImplementation(async (plans) => plans.map((plan) => ({
         uuid: plan.entry.uuid,
         changed: plan.entry.patches
            .map((patch) => patch.path)
            .filter((path) => !path.startsWith(`tokens.${tokenId(2)}.`)),
      })));
      /** @type {object} The tool's result. */
      const result = await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            't1',
            't2',
         ],
         hidden: true,
         approval,
      });
      expect(tokens[1].updateSource).toHaveBeenCalled();
      expect(result).toMatchObject({
         changed: 1,
         failed: 1,
      });
      expect(result.failures).toEqual([
         {
            token: tokenId(2),
            code: 'WRITE_NOT_APPLIED',
            message: expect.any(String),
         },
      ]);
   });

   it('a token whose patch Foundry cleans to the stored value is not a failure', async () => {
      setTokens([
         makeToken({
            n: 1,
            name: 'MOCK_Bandit A',
            linked: false,
            hidden: false,
            x: 0,
            y: 0,
            statuses: [],
            delta: { system: { hp: { value: 5 } } },
         }),
         makeToken({
            n: 2,
            name: 'MOCK_Bandit B',
            linked: false,
            hidden: true,
            x: 100,
            y: 0,
            statuses: [],
            delta: { system: { hp: { value: 3 } } },
         }),
      ]);
      // A number field casts the string "3" to 3, which token 2 already holds, so Foundry's rows leave it out.
      vi.mocked(runUpdates).mockImplementation(async (plans) => plans.map((plan) => ({
         uuid: plan.entry.uuid,
         changed: plan.entry.patches
            .map((patch) => patch.path)
            .filter((path) => !path.startsWith(`tokens.${tokenId(2)}.`)),
      })));
      /** @type {object} The tool's result. */
      const result = await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            't1',
            't2',
         ],
         values: [
            {
               path: 'system.hp.value',
               value: '"3"',
            },
         ],
         approval,
      });
      expect(runUpdates).toHaveBeenCalledTimes(1);
      expect(result).toEqual({
         changed: 2,
         [WRITTEN_UUIDS_KEY]: [tokens[0].uuid],
      });
   });

   it('turning off a status with a fixed _id asks a change for the effect at that id, whatever statuses it holds',
      async () => {
         /** @type {object} The effect Foundry makes for the stunned status: its fixed id and two statuses. */
         const stunnedEffect = {
            id: STUNNED_EFFECT_ID,
            documentName: 'ActiveEffect',
            statuses: new Set([
               STUNNED,
               'incapacitated',
            ]),
            disabled: false,
            isSuppressed: false,
            active: true,
         };
         setTokens([
            makeToken({
               n: 1,
               name: 'MOCK_Bandit A',
               linked: false,
               hidden: false,
               x: 0,
               y: 0,
               statuses: [
                  STUNNED,
                  'incapacitated',
               ],
               effects: new MockCollection([stunnedEffect]),
            }),
         ]);
         useCoreToggle();
         await editTokens({
            scene: SCENE_ID,
            level: L1,
            tokens: ['t1'],
            conditions: { off: [STUNNED] },
            approval,
         });
         expect(service.request).toHaveBeenCalledTimes(1);
         expect(service.request.mock.calls[0][0].keys).toEqual(['maps.change']);
         expect(tokens[0].actor.toggleStatusEffect).toHaveBeenCalledWith(STUNNED, { active: false });

         tokens[0].actor.toggleStatusEffect.mockClear();
         stored.mapChanges = 'deny';
         await expect(editTokens({
            scene: SCENE_ID,
            level: L1,
            tokens: ['t1'],
            conditions: { off: [STUNNED] },
            approval,
         })).rejects.toMatchObject({
            code: GATE_DENIED,
            message: permissionDenial('maps', 'change'),
         });
         expect(service.request).toHaveBeenCalledTimes(1);
         expect(runUpdates).not.toHaveBeenCalled();
         expect(tokens[0].actor.toggleStatusEffect).not.toHaveBeenCalled();
      });

   it('turning off a status with a fixed _id asks nothing when no effect has that id, even a one-status one',
      async () => {
         setTokens([
            makeToken({
               n: 1,
               name: 'MOCK_Bandit A',
               linked: false,
               hidden: false,
               x: 0,
               y: 0,
               statuses: [STUNNED],
               effects: new MockCollection([makeEffect(STUNNED, {})]),
            }),
         ]);
         useCoreToggle();
         const result = await editTokens({
            scene: SCENE_ID,
            level: L1,
            tokens: ['t1'],
            conditions: { off: [STUNNED] },
            approval,
         });
         expect(service.request).not.toHaveBeenCalled();
         expect(tokens[0].actor.toggleStatusEffect).toHaveBeenCalledWith(STUNNED, { active: false });
         expect(result).toMatchObject({
            changed: 0,
            failures: [{ message: `Foundry did not delete the effect of condition ${STUNNED}.` }],
         });
      });

   it('turning off a condition a game system keeps as an item asks a change and lists the deleted item', async () => {
      /** @type {{ uuid: string }} The item that holds the condition; the actor has no effect for it. */
      const condition = { uuid: `${tokens[1].actor.uuid}.Item.MOCKPRONE` };
      tokens[1].actor.items = [condition];
      tokens[1].actor.toggleStatusEffect = vi.fn(async () => {
         if (tokens[1].actor.items.length === 0) {
            return undefined;
         }
         tokens[1].actor.items = [];
         return false;
      });
      /** @type {object} The call's arguments. */
      const call = {
         scene: SCENE_ID,
         level: L1,
         tokens: ['t2'],
         conditions: { off: ['prone'] },
         approval,
      };
      stored.mapChanges = 'deny';
      await expect(editTokens(call)).rejects.toMatchObject({ code: GATE_DENIED });
      expect(tokens[1].actor.toggleStatusEffect).not.toHaveBeenCalled();

      stored.mapChanges = 'ask';
      expect(await editTokens(call)).toEqual({
         changed: 1,
         [WRITTEN_UUIDS_KEY]: [condition.uuid],
      });
      expect(service.request).toHaveBeenCalledTimes(1);
      expect(service.request.mock.calls[0][0].keys).toEqual(['maps.change']);
   });

   it('fails a token whose condition a later condition of the call replaced', async () => {
      // The game system lets the actor have one of the two conditions, so each toggle takes the other away.
      tokens[1].actor.toggleStatusEffect = vi.fn(async (id) => {
         /** @type {object} The effect the toggle creates. */
         const effect = {
            ...makeEffect(id, {}),
            uuid: `${tokens[1].actor.uuid}.ActiveEffect.${id}`,
         };
         tokens[1].actor.effects = [effect];
         tokens[1].actor.statuses = new Set([id]);
         return effect;
      });
      expect(await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: ['t2'],
         conditions: {
            on: [
               'poisoned',
               'prone',
            ],
         },
         approval,
      })).toEqual({
         changed: 0,
         failed: 1,
         failures: [
            {
               token: tokenId(2),
               code: 'WRITE_NOT_APPLIED',
               message: 'Condition poisoned was replaced by another condition of this call.',
            },
         ],
         [WRITTEN_UUIDS_KEY]: [
            `${tokens[1].actor.uuid}.ActiveEffect.poisoned`,
            `${tokens[1].actor.uuid}.ActiveEffect.prone`,
            `${tokens[1].actor.uuid}.ActiveEffect.poisoned`,
         ],
      });
   });

   it('turning a condition on that may replace another asks a change, and lists the replaced effect', async () => {
      /** @type {object} Token 1's poisoned effect, which the game system deletes when it adds prone. */
      const old = {
         ...makeEffect('poisoned', {}),
         uuid: `${tokens[0].actor.uuid}.ActiveEffect.OLD`,
      };
      /** @type {object} The prone effect the game system adds. */
      const added = {
         ...makeEffect('prone', {}),
         uuid: `${tokens[0].actor.uuid}.ActiveEffect.NEW`,
      };
      tokens[0].actor.effects = [old];
      tokens[0].actor.toggleStatusEffect = vi.fn(async () => {
         tokens[0].actor.effects = [added];
         return added;
      });
      /** @type {object} The call's arguments. */
      const call = {
         scene: SCENE_ID,
         level: L1,
         tokens: ['t1'],
         conditions: { on: ['prone'] },
         approval,
      };
      stored.mapChanges = 'deny';
      await expect(editTokens(call)).rejects.toMatchObject({ code: GATE_DENIED });
      expect(tokens[0].actor.toggleStatusEffect).not.toHaveBeenCalled();

      stored.mapChanges = 'ask';
      expect(await editTokens(call)).toEqual({
         changed: 1,
         [WRITTEN_UUIDS_KEY]: [
            added.uuid,
            old.uuid,
         ],
      });
      expect(service.request.mock.calls[0][0].keys).toEqual(['maps.change']);
   });

   it('lists the change kinds in a fixed order', () => {
      expect(EDIT_KINDS).toEqual([
         'move',
         'hidden',
         'conditions',
         'values',
         'name',
         'combat',
      ]);
   });

   it('a selected token with no actor adds no need under Ask and fails, and the others are written', async () => {
      const effect = {
         ...makeEffect('poisoned', {}),
         uuid: `${tokens[0].actor.uuid}.ActiveEffect.POISONED00000001`,
      };
      tokens[0].actor.effects = [effect];
      tokens[0].actor.toggleStatusEffect = vi.fn(async () => {
         tokens[0].actor.effects = [];
         tokens[0].actor.statuses = new Set();
         return undefined;
      });
      tokens[1].actor = null;
      const result = await editTokens({
         scene: SCENE_ID,
         level: L1,
         tokens: [
            't1',
            't2',
         ],
         conditions: { off: ['poisoned'] },
         approval,
      });
      expect(service.request).toHaveBeenCalledTimes(1);
      expect(service.request.mock.calls[0][0].rows).toEqual([
         expect.objectContaining({
            area: 'maps',
            action: 'change',
            count: 1,
         }),
      ]);
      expect(result).toEqual({
         changed: 1,
         failed: 1,
         failures: [
            {
               token: tokenId(2),
               code: 'OP_FAILED',
               message: expect.stringMatching(/Cannot read properties of null \(reading 'effects'\)/),
            },
         ],
         [WRITTEN_UUIDS_KEY]: [effect.uuid],
      });
   });
});
