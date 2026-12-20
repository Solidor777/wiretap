import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createCallApproval } from '~/bridge/approvals/callApproval.js';
import { batchDocuments } from '~/bridge/scripts/writeBatch.js';
import { replaceDocument } from '~/bridge/scripts/writeReplace.js';
import { createDocuments, deleteDocuments, updateDocuments } from '~/bridge/scripts/writes.js';
import { installWriteWorld } from './mockWriteWorld.js';
import { settingsGetter } from './writePermissionsFixture.js';

/** @type {ReturnType<typeof installWriteWorld>} The mocked world. */
let world;

/** @type {object} A live world actor. */
let actor;

/** @type {object} An item embedded in the actor. */
let sword;

/** @type {Set<string>} The uuids the call under test recorded as written. */
let written;

/** @type {object} The call approval the write operations receive. */
let approval;

/**
 * Install the mock world with a live actor holding one item, and a fresh call approval.
 * @param {object} [options] - The options of `installWriteWorld`.
 * @returns {void}
 */
function setUp(options = {}) {
   world = installWriteWorld(vi.fn, options);
   globalThis.game.settings.get = (module, key) => settingsGetter({})(module, key);
   globalThis.CONST.PRIMARY_DOCUMENT_TYPES = [
      'Actor',
      'Item',
   ];
   actor = world.add('Actor', {
      name: 'MOCK_actor',
      type: 'npc',
   });
   sword = world.addChild(actor, 'Item', {
      name: 'MOCK_sword',
      type: 'weapon',
   });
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
 * Build an update entry that renames a document.
 * @param {{ uuid: string }} document - The actor or item that gets the name `MOCK_renamed`.
 * @returns {{ uuid: string, patches: object[] }} The entry.
 */
function rename(document) {
   return {
      uuid: document.uuid,
      patches: [
         {
            path: 'name',
            value: 'MOCK_renamed',
         },
      ],
   };
}

describe('the documents a failed write call records as written', () => {
   it('a create Foundry applied in part records the documents it created', async () => {
      world.cancel.createNames.add('MOCK_blocked');
      await expect(createDocuments({
         documentName: 'Actor',
         data: [
            { name: 'MOCK_made' },
            { name: 'MOCK_blocked' },
         ],
         approval,
      })).rejects.toMatchObject({ code: 'WRITE_NOT_APPLIED' });
      /** @type {object} The actor Foundry created. */
      const made = [...world.byUuid.values()].find((document) => document.name === 'MOCK_made');
      expect([...written]).toEqual([made.uuid]);
   });

   it('an update call records the document written before the one that fails', async () => {
      const other = world.add('Actor', {
         name: 'MOCK_other',
         type: 'npc',
      });
      other.update.mockRejectedValueOnce(new Error('MOCK_db_down'));
      await expect(updateDocuments({
         updates: [
            rename(actor),
            rename(other),
         ],
         approval,
      })).rejects.toMatchObject({ code: 'WRITE_NOT_APPLIED' });
      expect([...written]).toEqual([actor.uuid]);
   });

   it('an update call whose first write fails records nothing', async () => {
      actor.update.mockRejectedValueOnce(new Error('MOCK_db_down'));
      await expect(updateDocuments({
         updates: [rename(actor)],
         approval,
      })).rejects.toThrow('MOCK_db_down');
      expect([...written]).toEqual([]);
   });

   it('an embedded update records the document the call addressed, as a successful call names it', async () => {
      const shield = world.add('Item', {
         name: 'MOCK_shield',
         type: 'weapon',
      });
      shield.update.mockRejectedValueOnce(new Error('MOCK_db_down'));
      await expect(updateDocuments({
         updates: [
            {
               uuid: actor.uuid,
               patches: [
                  {
                     path: `items.${sword.id}.name`,
                     value: 'MOCK_renamed',
                  },
               ],
            },
            rename(shield),
         ],
         approval,
      })).rejects.toMatchObject({ code: 'WRITE_NOT_APPLIED' });
      expect([...written]).toEqual([actor.uuid]);
   });

   it('a delete call records the documents of the groups Foundry deleted', async () => {
      const item = world.add('Item', {
         name: 'MOCK_item',
         type: 'weapon',
      });
      world.classes.Item.deleteDocuments.mockResolvedValueOnce([]);
      await expect(deleteDocuments({
         uuids: [
            sword.uuid,
            item.uuid,
         ],
         approval,
      })).rejects.toMatchObject({ code: 'WRITE_NOT_APPLIED' });
      expect([...written]).toEqual([sword.uuid]);
   });

   it('a replace records the replaced document', async () => {
      await replaceDocument({
         uuid: actor.uuid,
         data: {
            name: 'MOCK_replaced',
            type: 'npc',
         },
         approval,
      });
      expect([...written]).toEqual([actor.uuid]);
   });

   it('a batch applied in part records the documents of the applied operations only', async () => {
      world.cancel.deleteIds.add(actor.id);
      const other = world.add('Actor', {
         name: 'MOCK_other',
         type: 'npc',
      });
      await expect(batchDocuments({
         updates: [rename(other)],
         deletes: [actor.uuid],
         approval,
      })).rejects.toMatchObject({ code: 'WRITE_NOT_APPLIED' });
      expect([...written]).toEqual([other.uuid]);
   });

   it('a failed batch records the document an embedded update addressed', async () => {
      world.cancel.deleteIds.add(actor.id);
      const other = world.add('Actor', {
         name: 'MOCK_other',
         type: 'npc',
      });
      const shield = world.addChild(other, 'Item', {
         name: 'MOCK_shield',
         type: 'weapon',
      });
      await expect(batchDocuments({
         updates: [
            {
               uuid: other.uuid,
               patches: [
                  {
                     path: `items.${shield.id}.name`,
                     value: 'MOCK_renamed',
                  },
               ],
            },
         ],
         deletes: [actor.uuid],
         approval,
      })).rejects.toMatchObject({ code: 'WRITE_NOT_APPLIED' });
      expect([...written]).toEqual([other.uuid]);
   });

   it('a failed batch counts an echoed compendium create as not written and records nothing', async () => {
      setUp({ packs: { 'world.mock-pack': { documentName: 'Actor' } } });
      world.batch.failure = {
         index: 1,
         phase: 1,
      };
      await expect(batchDocuments({
         creates: [
            {
               documentName: 'Actor',
               pack: 'world.mock-pack',
               data: [
                  {
                     name: 'MOCK_ghost',
                     type: 'npc',
                  },
               ],
            },
         ],
         updates: [rename(actor)],
         approval,
      })).rejects.toMatchObject({
         code: 'WRITE_NOT_APPLIED',
         message: expect.stringContaining('0 of 2 operations applied'),
      });
      expect([...written]).toEqual([]);
   });

   it('a batch the server refused before writing records nothing', async () => {
      world.batch.failure = {
         index: 1,
         phase: 1,
      };
      const other = world.add('Actor', {
         name: 'MOCK_other',
         type: 'npc',
      });
      await expect(batchDocuments({
         creates: [
            {
               documentName: 'Actor',
               data: [
                  {
                     name: 'MOCK_ghost',
                     type: 'npc',
                  },
               ],
            },
         ],
         updates: [rename(other)],
         approval,
      })).rejects.toMatchObject({ code: 'WRITE_NOT_APPLIED' });
      expect([...written]).toEqual([]);
   });
   it('a create under a parent the same batch deletes gives no verdict, so the parent stays deleted', async () => {
      const doomedItem = world.add('Item', {
         name: 'MOCK_doomed_item',
         type: 'weapon',
      });
      world.batch.failure = {
         index: 2,
         phase: 2,
      };
      await expect(batchDocuments({
         creates: [
            {
               documentName: 'Item',
               parentUuid: actor.uuid,
               data: [
                  {
                     name: 'MOCK_carried',
                     type: 'weapon',
                  },
               ],
            },
         ],
         deletes: [
            actor.uuid,
            doomedItem.uuid,
         ],
         approval,
      })).rejects.toMatchObject({
         code: 'WRITE_NOT_APPLIED',
         message: expect.stringContaining('2 of 3 operations applied'),
      });
      expect(game.collections.get('Actor').get(actor.id)).toBeUndefined();
      expect(written.has(actor.uuid)).toBe(true);
   });

   it('a create under a parent whose delete fails in the validation pass is repaired from a read', async () => {
      world.batch.failure = {
         index: 1,
         phase: 1,
      };
      await expect(batchDocuments({
         creates: [
            {
               documentName: 'Item',
               parentUuid: actor.uuid,
               data: [
                  {
                     name: 'MOCK_carried',
                     type: 'weapon',
                  },
               ],
            },
         ],
         deletes: [actor.uuid],
         approval,
      })).rejects.toMatchObject({ code: 'WRITE_NOT_APPLIED' });
      const live = game.collections.get('Actor').get(actor.id);
      expect(live).toBe(actor);
      expect([...live.items.values()].map((item) => item.name)).toEqual(['MOCK_sword']);
      expect([...written]).toEqual([]);
   });

   it('a repair that throws skips its operation alone; the other repairs and the redraw still run', async () => {
      const scene = world.add('Scene', { name: 'MOCK_scene' });
      const other = world.add('Actor', {
         name: 'MOCK_other',
         type: 'npc',
      });
      globalThis.canvas.scene = scene;
      world.documentIndex.replaceDocument.mockImplementationOnce(() => {
         throw new Error('MOCK_index_broken');
      });
      world.batch.failure = {
         index: 3,
         phase: 1,
      };
      await expect(batchDocuments({
         creates: [
            {
               documentName: 'Actor',
               data: [
                  {
                     name: 'MOCK_ghost',
                     type: 'npc',
                  },
               ],
            },
         ],
         updates: [
            rename(scene),
            rename(actor),
         ],
         deletes: [other.uuid],
         approval,
      })).rejects.toMatchObject({ code: 'WRITE_NOT_APPLIED' });
      const names = [...game.collections.get('Actor').values()].map((candidate) => candidate.name);
      expect(names).not.toContain('MOCK_ghost');
      expect(scene.name).toBe('MOCK_scene');
      expect(actor.name).toBe('MOCK_actor');
      expect(world.canvas.draw).toHaveBeenCalledTimes(1);
      expect([...written]).toEqual([]);
   });

   it('a repair skipped because its pack is gone adds no canvas redraw', async () => {
      setUp({ packs: { 'world.mock-scenes': { documentName: 'Scene' } } });
      const packScene = world.add('Scene', { name: 'MOCK_pack_scene' }, { pack: 'world.mock-scenes' });
      globalThis.canvas.scene = packScene;
      const send = globalThis.foundry.documents.modifyBatch.getMockImplementation();
      globalThis.foundry.documents.modifyBatch.mockImplementationOnce(async (operations) => {
         const results = await send(operations);
         delete world.packs['world.mock-scenes'];
         return results;
      });
      world.batch.failure = {
         index: 0,
         phase: 1,
      };
      await expect(batchDocuments({
         updates: [
            rename(actor),
            rename(packScene),
         ],
         approval,
      })).rejects.toMatchObject({ code: 'WRITE_NOT_APPLIED' });
      expect(world.canvas.draw).not.toHaveBeenCalled();
   });
});
