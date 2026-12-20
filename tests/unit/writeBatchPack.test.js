import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createCallApproval } from '~/bridge/approvals/callApproval.js';
import { batchDocuments } from '~/bridge/scripts/writeBatch.js';
import { incomplete } from '~/bridge/scripts/writeBatchSettle.js';
import { installWriteWorld } from './mockWriteWorld.js';
import { settingsGetter } from './writePermissionsFixture.js';

/** @type {string} The id of the unlocked world pack of Actors. */
const PACK = 'world.mock-pack';

/** @type {ReturnType<typeof installWriteWorld>} The mocked world. */
let world;

/** @type {import('./mockPacks.js').MockPack} The pack `game.packs.get(PACK)` returns. */
let pack;

/** @type {object} The first pack actor. */
let packA;

/** @type {object} The item of the first pack actor. */
let packAItem;

/** @type {object} The second pack actor. */
let packB;

/** @type {object} The item of the second pack actor. */
let packBItem;

/** @type {object} The first world actor. */
let worldA;

/** @type {object} The second world actor. */
let worldB;

/** @type {object} A world scene holding two tokens. */
let scene;

/** @type {object} The first token of the scene. */
let tokenA;

/** @type {object} The second token of the scene. */
let tokenB;

/** @type {Set<string>} The uuids the call under test recorded as written. */
let written;

/** @type {object} The call approval the batch receives. */
let approval;

/**
 * Build the source data of an actor, with a flag key and system data the tests compare.
 * @param {string} name - The name the actor is given.
 * @returns {Record<string, unknown>} The source data of the actor.
 */
function actorData(name) {
   return {
      name,
      type: 'npc',
      system: { hp: 1 },
      flags: { world: { mockKey: 'MOCK_value' } },
   };
}

/**
 * Install the mock world with the pack, two pack actors with one item each, two world actors and a scene with two
 * tokens, and a fresh call approval whose written set is `written`. The pack's spies start with no calls.
 * @returns {void}
 */
function setUp() {
   world = installWriteWorld(vi.fn, { packs: { [PACK]: { documentName: 'Actor' } } });
   globalThis.game.settings.get = (module, key) => settingsGetter({})(module, key);
   pack = world.packs[PACK];
   packA = world.add('Actor', actorData('MOCK_pack_a'), { pack: PACK });
   packAItem = world.addChild(packA, 'Item', {
      name: 'MOCK_pack_a_item',
      type: 'weapon',
   });
   packB = world.add('Actor', actorData('MOCK_pack_b'), { pack: PACK });
   packBItem = world.addChild(packB, 'Item', {
      name: 'MOCK_pack_b_item',
      type: 'weapon',
   });
   worldA = world.add('Actor', actorData('MOCK_world_a'));
   worldB = world.add('Actor', actorData('MOCK_world_b'));
   scene = world.add('Scene', { name: 'MOCK_scene' });
   tokenA = world.addChild(scene, 'Token', {
      name: 'MOCK_token_a',
      x: 100,
      y: 100,
      delta: { name: 'MOCK_delta_a' },
   });
   tokenB = world.addChild(scene, 'Token', {
      name: 'MOCK_token_b',
      x: 200,
      y: 200,
   });
   pack.indexDocument.mockClear();
   written = new Set();
   approval = createCallApproval({
      connection: undefined,
      signal: undefined,
      service: undefined,
      written,
   });
}

beforeEach(() => {
   setUp();
});

afterEach(() => {
   for (const name of [
      'CONST',
      'CONFIG',
      'fromUuid',
      'game',
      'canvas',
   ]) {
      delete globalThis[name];
   }
});

/**
 * Build an update entry that sets one path of a document.
 * @param {{ uuid: string }} document - The document to change.
 * @param {string} path - The path to set.
 * @param {unknown} value - The value to set.
 * @returns {{ uuid: string, patches: object[] }} The entry.
 */
function patch(document, path, value) {
   return {
      uuid: document.uuid,
      patches: [
         {
            path,
            value,
         },
      ],
   };
}

/**
 * Build an update entry that renames a document to `MOCK_renamed`.
 * @param {{ uuid: string }} document - The document to rename.
 * @returns {{ uuid: string, patches: object[] }} The entry.
 */
function rename(document) {
   return patch(document, 'name', 'MOCK_renamed');
}

/**
 * Build a create entry for one document.
 * @param {string} documentName - The class of the document.
 * @param {string} name - The document name.
 * @param {{ pack?: string, parentUuid?: string, type?: string }} [where] - The pack or parent and the type.
 * @returns {object} The create entry.
 */
function make(documentName, name, where = {}) {
   /**
    * @type {{ type: string, target: { pack?: string, parentUuid?: string } }} The document type (`npc` when not
    * given) and the pack or parent (the where options without the type).
    */
   const { type = 'npc', ...target } = where;
   return {
      documentName,
      ...target,
      data: [
         {
            name,
            type,
         },
      ],
   };
}

/**
 * Run `batchDocuments` with the test's approval and return what it threw.
 * @param {object} params - The batch parameters, without the approval.
 * @returns {Promise<Error & { code?: string }>} The error.
 */
async function failure(params) {
   try {
      await batchDocuments({
         ...params,
         approval,
      });
   } catch (error) {
      return error;
   }
   throw new Error('batchDocuments did not throw');
}

/**
 * The server reads made so far, as `<Class>.get` in call order.
 * @returns {string[]} The class of each read, as `<Class>.get`.
 */
function reads() {
   return world.calls.filter((call) => call.endsWith('.get'));
}

/**
 * Make every server read of every class reject.
 * @returns {void}
 */
function breakReads() {
   for (const documentClass of Object.values(world.classes)) {
      documentClass.database.get.mockRejectedValue(new Error('MOCK_read_down'));
   }
}

/**
 * The names of the world documents of a class.
 * @param {string} documentName - The class whose world collection is read.
 * @returns {string[]} The name of each document in that collection.
 */
function worldNames(documentName) {
   return [...game.collections.get(documentName).values()].map((document) => document.name);
}

/**
 * Build settled operation states for `incomplete`: an applied state carries the document `Actor.MOCKA`, a partial
 * one `Actor.MOCKP`, the others none.
 * @param {string[]} names - The state of each operation.
 * @returns {{ state: string, documents: object[] }[]} One settled state per name, in the order given.
 */
function statesOf(names) {
   return names.map((state) => ({
      state,
      documents: state === 'applied'
         ? [{ uuid: 'Actor.MOCKA' }]
         : state === 'partial' ? [{ uuid: 'Actor.MOCKP' }] : [],
   }));
}

describe('the outcome of a failed batch', () => {
   it('an answered operation after the failure gives the validation outcome with no server read', async () => {
      world.batch.failure = {
         index: 0,
         phase: 1,
      };
      const error = await failure({
         creates: [
            make('Actor', 'MOCK_failing'),
            make('Item', 'MOCK_ghost_item', { type: 'weapon' }),
         ],
      });
      expect(error.message).toBe('0 of 2 operations applied, 1 failed, 1 not written; the batch is not atomic.');
      expect(Object.values(world.classes).every((documentClass) => documentClass.database.get.mock.calls.length === 0))
         .toBe(true);
      expect(worldNames('Item')).not.toContain('MOCK_ghost_item');
   });

   it('a create the server lacks before the failure makes every earlier operation an echo', async () => {
      world.batch.failure = {
         index: 2,
         phase: 1,
      };
      const error = await failure({
         creates: [make('Actor', 'MOCK_ghost')],
         updates: [rename(worldA)],
         deletes: [worldB.uuid],
      });
      expect(error.message).toBe('0 of 3 operations applied, 1 failed, 2 not written; the batch is not atomic.');
      expect(worldNames('Actor')).not.toContain('MOCK_ghost');
      expect(worldA.name).toBe('MOCK_world_a');
   });

   it('a delete the server no longer holds before the failure keeps every earlier operation applied', async () => {
      const item = world.add('Item', {
         name: 'MOCK_world_item',
         type: 'weapon',
      });
      const journal = world.add('JournalEntry', { name: 'MOCK_journal' });
      world.batch.failure = {
         index: 2,
         phase: 2,
      };
      const error = await failure({
         deletes: [
            worldA.uuid,
            item.uuid,
            journal.uuid,
         ],
      });
      expect(error.message).toBe(
         `2 of 3 operations applied, 1 failed; the batch is not atomic: ${worldA.uuid}, ${item.uuid}.`,
      );
      expect(reads()).toEqual(['Actor.get']);
      expect([...written]).toEqual([
         worldA.uuid,
         item.uuid,
      ]);
   });

   it('the first check throwing and the second deciding still decides', async () => {
      world.classes.Actor.database.get.mockRejectedValueOnce(new Error('MOCK_read_down'));
      world.batch.failure = {
         index: 2,
         phase: 1,
      };
      const error = await failure({
         creates: [make('Actor', 'MOCK_ghost')],
         updates: [rename(worldA)],
         deletes: [worldB.uuid],
      });
      expect(world.classes.Actor.database.get.mock.settledResults[0].type).toBe('rejected');
      expect(error.message).toBe('0 of 3 operations applied, 1 failed, 2 not written; the batch is not atomic.');
      expect(worldNames('Actor')).not.toContain('MOCK_ghost');
      expect(worldA.name).toBe('MOCK_world_a');
   });

   it('every check throwing leaves the earlier operations unverified and repairs nothing', async () => {
      breakReads();
      world.batch.failure = {
         index: 2,
         phase: 1,
      };
      const error = await failure({
         creates: [make('Actor', 'MOCK_ghost')],
         updates: [rename(worldA)],
         deletes: [worldB.uuid],
      });
      expect(error.message).toContain('0 of 3 operations applied, 2 unverified, 1 failed');
      expect(worldNames('Actor')).toContain('MOCK_ghost');
      expect([...written]).toEqual([]);
   });

   it('an echoed update that left the client unchanged is not applied and the earlier delete is put back', async () => {
      const journal = world.add('JournalEntry', { name: 'MOCK_journal' });
      world.batch.echoUpdates = false;
      world.batch.failure = {
         index: 2,
         phase: 1,
      };
      const error = await failure({
         updates: [rename(worldA)],
         deletes: [
            journal.uuid,
            worldB.uuid,
         ],
      });
      expect(error.message).toBe('0 of 3 operations applied, 1 failed, 2 not written; the batch is not atomic.');
      expect(game.collections.get('JournalEntry').get(journal.id)?.name).toBe('MOCK_journal');
      expect(world.server.get(worldA.uuid).name).toBe('MOCK_world_a');
      expect([...written]).toEqual([]);
   });

   it('a written update before the failure is applied while echoes leave the client unchanged', async () => {
      const journal = world.add('JournalEntry', { name: 'MOCK_journal' });
      world.batch.echoUpdates = false;
      world.batch.failure = {
         index: 2,
         phase: 2,
      };
      const error = await failure({
         updates: [rename(worldA)],
         deletes: [
            journal.uuid,
            worldB.uuid,
         ],
      });
      expect(error.message).toBe(
         `2 of 3 operations applied, 1 failed; the batch is not atomic: ${worldA.uuid}, ${journal.uuid}.`,
      );
      expect(world.server.get(worldA.uuid).name).toBe('MOCK_renamed');
      expect([...written]).toEqual([
         worldA.uuid,
         journal.uuid,
      ]);
   });

   it('a written update carrying op replace is judged written', async () => {
      world.batch.failure = {
         index: 1,
         phase: 2,
      };
      const error = await failure({
         updates: [
            {
               uuid: worldA.uuid,
               patches: [
                  {
                     path: 'system',
                     value: { hp: 5 },
                     op: 'replace',
                  },
               ],
            },
         ],
         deletes: [worldB.uuid],
      });
      expect(error.message).toBe(`1 of 2 operations applied, 1 failed; the batch is not atomic: ${worldA.uuid}.`);
      expect(worldA._source.system).toEqual({ hp: 5 });
   });
});

describe('the repair of the validation outcome', () => {
   it('removes a ghost pack create from the cache, the index and the search index', async () => {
      world.batch.failure = {
         index: 1,
         phase: 1,
      };
      const error = await failure({
         creates: [make('Actor', 'MOCK_pack_ghost', { pack: PACK })],
         updates: [rename(worldA)],
      });
      expect(error.message).toContain('0 of 2 operations applied');
      expect(world.documentIndex.removeDocument).toHaveBeenCalledTimes(1);
      const ghost = world.documentIndex.removeDocument.mock.calls[0][0];
      expect(ghost.name).toBe('MOCK_pack_ghost');
      expect(pack.get(ghost.id)).toBeUndefined();
      expect(pack.index.has(ghost.id)).toBe(false);
      expect(pack.render).toHaveBeenCalled();
   });

   it('puts back a phantom pack delete, pack-bound and indexed', async () => {
      const stored = structuredClone(world.server.get(packA.uuid));
      world.batch.failure = {
         index: 1,
         phase: 1,
      };
      const error = await failure({ deletes: [
         packA.uuid,
         worldA.uuid,
      ] });
      expect(error.message).toContain('0 of 2 operations applied');
      const restored = pack.get(packA.id);
      expect(restored.pack).toBe(PACK);
      expect(restored.uuid).toBe(packA.uuid);
      expect(pack.index.has(packA.id)).toBe(true);
      expect(world.documentIndex.addDocument).toHaveBeenCalledWith(restored);
      expect(world.server.has(packA.uuid)).toBe(true);
      expect(world.server.get(packA.uuid)).toEqual(stored);
   });

   it('reverts a phantom pack update and a phantom world update in place', async () => {
      packA.updateSource({ system: { hp: 9 } });
      world.batch.failure = {
         index: 2,
         phase: 1,
      };
      const error = await failure({
         updates: [
            {
               uuid: packA.uuid,
               patches: [
                  {
                     path: 'name',
                     value: 'MOCK_renamed',
                  },
                  {
                     path: 'flags.world.mockAdded',
                     value: 'MOCK_added',
                  },
               ],
            },
            rename(worldA),
         ],
         deletes: [worldB.uuid],
      });
      expect(error.message).toContain('0 of 3 operations applied');
      expect(pack.get(packA.id)).toBe(packA);
      expect(game.collections.get('Actor').get(worldA.id)).toBe(worldA);
      expect(packA.name).toBe(world.server.get(packA.uuid).name);
      expect(worldA.name).toBe(world.server.get(worldA.uuid).name);
      expect(packA._source.flags.world).toEqual({ mockKey: 'MOCK_value' });
      expect(packA._source.system).toEqual({ hp: 9 });
      expect(packA.render).toHaveBeenCalled();
      expect(worldA.render).toHaveBeenCalled();
      expect(pack.indexDocument).toHaveBeenCalledWith(packA);
      expect(pack.index.get(packA.id).name).toBe('MOCK_pack_a');
      expect(world.documentIndex.replaceDocument).toHaveBeenCalledWith(packA);
      expect(world.documentIndex.replaceDocument).toHaveBeenCalledWith(worldA);
   });

   it('an echoed op delete of a flag key is put back', async () => {
      world.batch.failure = {
         index: 1,
         phase: 1,
      };
      await failure({
         updates: [
            {
               uuid: worldA.uuid,
               patches: [
                  {
                     path: 'flags.world.mockKey',
                     op: 'delete',
                  },
               ],
            },
         ],
         deletes: [worldB.uuid],
      });
      expect(worldA._source.flags.world.mockKey).toBe(world.server.get(worldA.uuid).flags.world.mockKey);
      expect(worldA._source.flags.world.mockKey).toBe('MOCK_value');
   });

   it("never replaces a parent's embedded collection from its own revert", async () => {
      const sword = world.addChild(worldA, 'Item', {
         name: 'MOCK_sword',
         type: 'weapon',
      });
      const children = [...worldA.items.values()];
      world.batch.failure = {
         index: 2,
         phase: 1,
      };
      await failure({
         updates: [
            {
               uuid: worldA.uuid,
               patches: [
                  {
                     path: 'name',
                     value: 'MOCK_renamed',
                  },
                  {
                     path: `items.${sword.id}.name`,
                     value: 'MOCK_sword_renamed',
                  },
               ],
            },
         ],
         deletes: [worldB.uuid],
      });
      const after = [...worldA.items.values()];
      expect(after).toHaveLength(children.length);
      expect(after.every((child, index) => child === children[index])).toBe(true);
      expect(sword.name).toBe('MOCK_sword');
      expect(worldA.name).toBe('MOCK_world_a');
   });

   it('reverts the delta a token update wrote', async () => {
      world.batch.failure = {
         index: 1,
         phase: 1,
      };
      await failure({
         updates: [
            {
               uuid: scene.uuid,
               patches: [
                  {
                     path: `tokens.${tokenA.id}.x`,
                     value: 500,
                  },
                  {
                     path: `tokens.${tokenA.id}.delta.name`,
                     value: 'MOCK_delta_renamed',
                  },
               ],
            },
         ],
         deletes: [worldB.uuid],
      });
      expect(tokenA._source.x).toBe(100);
      expect(tokenA._source.delta).toEqual(world.server.get(tokenA.uuid).delta);
      expect(tokenA._source.delta.name).toBe('MOCK_delta_a');
   });

   it('repairs an embedded create, update and delete under a pack actor', async () => {
      world.batch.failure = {
         index: 3,
         phase: 1,
      };
      const error = await failure({
         creates: [make('Item', 'MOCK_pack_ghost_item', {
            parentUuid: packA.uuid,
            type: 'weapon',
         })],
         updates: [patch(packA, `items.${packAItem.id}.name`, 'MOCK_item_renamed')],
         deletes: [
            packBItem.uuid,
            worldB.uuid,
         ],
      });
      expect(error.message).toContain('0 of 4 operations applied');
      expect([...packA.items.values()].map((item) => item.name)).toEqual(['MOCK_pack_a_item']);
      expect(packAItem.name).toBe('MOCK_pack_a_item');
      const restored = packB.items.get(packBItem.id);
      expect(restored.pack).toBe(PACK);
      expect(restored.name).toBe('MOCK_pack_b_item');
      expect(pack.indexDocument).toHaveBeenCalledWith(packA);
      expect(pack.indexDocument).toHaveBeenCalledWith(packB);
   });

   it('repairs a Folder delete in a pack through pack.folders', async () => {
      const folder = world.add('Folder', {
         name: 'MOCK_pack_folder',
         type: 'Actor',
      }, { pack: PACK });
      pack.indexDocument.mockClear();
      world.batch.failure = {
         index: 1,
         phase: 1,
      };
      const error = await failure({ deletes: [
         folder.uuid,
         worldB.uuid,
      ] });
      expect(error.message).toContain('0 of 2 operations applied');
      expect([...pack.folders.values()].map((document) => document.name)).toEqual(['MOCK_pack_folder']);
      expect(pack.folders.get(folder.id).pack).toBe(PACK);
      expect(pack.folders.get(folder.id).uuid).toBe(folder.uuid);
      expect([...pack.values()].some((document) => document.documentName === 'Folder')).toBe(false);
      expect(pack.indexDocument).not.toHaveBeenCalled();
   });

   it('redraws the canvas once for any number of repaired documents on the viewed scene', async () => {
      world.canvas.scene = scene;
      world.canvas.level = { id: 'MOCKLEVEL' };
      world.batch.failure = {
         index: 2,
         phase: 1,
      };
      const error = await failure({
         updates: [patch(scene, `tokens.${tokenA.id}.x`, 500)],
         deletes: [
            tokenB.uuid,
            worldB.uuid,
         ],
      });
      expect(error.message).toContain('0 of 3 operations applied');
      expect(tokenA._source.x).toBe(100);
      expect(scene.tokens.get(tokenB.id).name).toBe('MOCK_token_b');
      expect(world.canvas.draw).toHaveBeenCalledTimes(1);
      expect(world.canvas.draw).toHaveBeenCalledWith(scene, { level: 'MOCKLEVEL' });
   });

   it('does not redraw when no repaired document is on the viewed scene', async () => {
      world.canvas.scene = scene;
      world.batch.failure = {
         index: 1,
         phase: 1,
      };
      await failure({
         updates: [rename(worldA)],
         deletes: [worldB.uuid],
      });
      expect(worldA.name).toBe('MOCK_world_a');
      expect(world.canvas.draw).not.toHaveBeenCalled();
   });
});

describe('the sequential outcome', () => {
   it('keeps the operations before the failure applied and touches nothing', async () => {
      const journal = world.add('JournalEntry', { name: 'MOCK_journal' });
      world.canvas.scene = scene;
      const sizes = () => [
         game.collections.get('Actor').size,
         game.collections.get('JournalEntry').size,
         pack.size,
         pack.index.size,
      ];
      const before = sizes();
      world.batch.failure = {
         index: 1,
         phase: 2,
      };
      const error = await failure({
         updates: [rename(worldA)],
         deletes: [
            worldB.uuid,
            journal.uuid,
         ],
      });
      expect(error.message).toBe(`1 of 3 operations applied, 2 failed; the batch is not atomic: ${worldA.uuid}.`);
      expect(worldA.name).toBe('MOCK_renamed');
      expect(game.collections.get('Actor').get(worldB.id)).toBe(worldB);
      expect(game.collections.get('JournalEntry').get(journal.id)).toBe(journal);
      expect(worldA.render).not.toHaveBeenCalled();
      expect(game.collections.get('Actor').render).not.toHaveBeenCalled();
      expect(world.documentIndex.addDocument).not.toHaveBeenCalled();
      expect(world.documentIndex.removeDocument).not.toHaveBeenCalled();
      expect(world.documentIndex.replaceDocument).not.toHaveBeenCalled();
      expect(world.canvas.draw).not.toHaveBeenCalled();
      expect(sizes()).toEqual(before);
      expect([...written]).toEqual([worldA.uuid]);
   });
});

describe('the error text and the write log', () => {
   it.each([
      [
         [
            'applied',
            'unverified',
            'failed',
         ],
         '1 of 3 operations applied, 1 unverified, 1 failed; the batch is not atomic: Actor.MOCKA.',
      ],
      [
         [
            'unverified',
            'unverified',
            'failed',
         ],
         '0 of 3 operations applied, 2 unverified, 1 failed; the batch is not atomic.',
      ],
      [
         [
            'partial',
            'unverified',
            'cancelled',
            'failed',
         ],
         '0 of 4 operations applied, 1 partly cancelled by a hook, 1 unverified, 1 cancelled by a hook, 1 failed; ' +
            'the batch is not atomic: Actor.MOCKP.',
      ],
   ])('words %j', (names, text) => {
      const error = incomplete(statesOf(names));
      expect(error.code).toBe('WRITE_NOT_APPLIED');
      expect(error.message).toBe(text);
   });

   it('keeps the text within 256 bytes with long uuids and an unverified part', () => {
      const states = [
         ...[
            'A',
            'B',
            'C',
         ].map((letter) => ({
            state: 'applied',
            documents: [{ uuid: `Actor.${letter.repeat(114)}` }],
         })),
         {
            state: 'unverified',
            documents: [],
         },
         {
            state: 'failed',
            documents: [],
         },
      ];
      const error = incomplete(states);
      expect(error.message.startsWith('3 of 5 operations applied, 1 unverified, 1 failed')).toBe(true);
      expect(new TextEncoder().encode(error.message).length).toBeLessThanOrEqual(256);
   });

   it('leaves an unverified operation out of the write log and out of the named uuids', async () => {
      breakReads();
      world.batch.failure = {
         index: 1,
         phase: 2,
      };
      const error = await failure({
         updates: [rename(worldA)],
         deletes: [worldB.uuid],
      });
      expect(world.server.get(worldA.uuid).name).toBe('MOCK_renamed');
      expect(error.message).toBe('0 of 2 operations applied, 1 unverified, 1 failed; the batch is not atomic.');
      expect([...written]).toEqual([]);
   });

   it('reads the server once per operation', async () => {
      const worldC = world.add('Actor', actorData('MOCK_world_c'));
      const journal = world.add('JournalEntry', { name: 'MOCK_journal' });
      world.batch.failure = {
         index: 1,
         phase: 2,
      };
      await failure({ deletes: [
         worldA.uuid,
         worldB.uuid,
         worldC.uuid,
         journal.uuid,
      ] });
      expect(world.classes.Actor.database.get).toHaveBeenCalledTimes(1);
      expect(world.classes.Actor.database.get.mock.calls[0][1].query).toEqual({ _id__in: [
         worldA.id,
         worldB.id,
         worldC.id,
      ] });
      expect(reads()).toEqual(['Actor.get']);
   });
});

describe('inputs the design implies', () => {
   it('a pack gone before the repair decides nothing and throws nothing', async () => {
      const send = globalThis.foundry.documents.modifyBatch.getMockImplementation();
      globalThis.foundry.documents.modifyBatch.mockImplementationOnce(async (operations) => {
         const results = await send(operations);
         delete world.packs[PACK];
         return results;
      });
      world.batch.failure = {
         index: 1,
         phase: 1,
      };
      const error = await failure({
         updates: [rename(packA)],
         deletes: [worldB.uuid],
      });
      expect(error.code).toBe('WRITE_NOT_APPLIED');
      expect(error.message).toBe('0 of 2 operations applied, 1 unverified, 1 failed; the batch is not atomic.');
      expect(reads()).toEqual([]);
      expect(pack.render).not.toHaveBeenCalled();
   });

   it('an update with no touched keys gives no verdict', async () => {
      world.batch.failure = {
         index: 1,
         phase: 1,
      };
      const error = await failure({
         updates: [patch(scene, `tokens.${tokenA.id}.delta.name`, 'MOCK_delta_renamed')],
         deletes: [worldB.uuid],
      });
      expect(error.message).toBe('0 of 2 operations applied, 1 unverified, 1 failed; the batch is not atomic.');
      expect([...written]).toEqual([]);
   });

   it('no viewed scene draws nothing', async () => {
      world.batch.failure = {
         index: 1,
         phase: 1,
      };
      const params = {
         updates: [rename(scene)],
         deletes: [worldB.uuid],
      };
      expect((await failure(params)).code).toBe('WRITE_NOT_APPLIED');
      expect(scene.name).toBe('MOCK_scene');
      expect(world.canvas.draw).not.toHaveBeenCalled();
      delete globalThis.canvas;
      expect((await failure(params)).code).toBe('WRITE_NOT_APPLIED');
      expect(scene.name).toBe('MOCK_scene');
   });

   it('a mixed batch with the failure in the middle repairs every kind', async () => {
      const journal = world.add('JournalEntry', { name: 'MOCK_journal' });
      world.batch.failure = {
         index: 3,
         phase: 1,
      };
      const error = await failure({
         creates: [make('Actor', 'MOCK_mixed_ghost')],
         updates: [
            rename(packA),
            patch(packB, `items.${packBItem.id}.name`, 'MOCK_item_renamed'),
         ],
         deletes: [
            journal.uuid,
            worldB.uuid,
         ],
      });
      expect(error.message).toBe('0 of 5 operations applied, 1 failed, 4 not written; the batch is not atomic.');
      expect(worldNames('Actor')).not.toContain('MOCK_mixed_ghost');
      expect(packA.name).toBe('MOCK_pack_a');
      expect(packBItem.name).toBe('MOCK_pack_b_item');
      expect(game.collections.get('Actor').get(worldB.id)).toBeDefined();
      expect(world.documentIndex.addDocument).toHaveBeenCalledWith(game.collections.get('Actor').get(worldB.id));
      expect(game.collections.get('JournalEntry').get(journal.id)).toBe(journal);
      expect([...written]).toEqual([]);
   });
});
