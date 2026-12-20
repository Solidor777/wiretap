import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createGrantStore } from '~/bridge/approvals/grants.js';
import { createCallApproval } from '~/bridge/approvals/callApproval.js';
import { deletePackHandler } from '~/bridge/scripts/deletePack.js';
import { updateMatching } from '~/bridge/scripts/matching.js';
import { batchDocuments } from '~/bridge/scripts/writeBatch.js';
import { replaceDocument } from '~/bridge/scripts/writeReplace.js';
import { createDocuments, deleteDocuments, updateDocuments } from '~/bridge/scripts/writes.js';
import { installWriteWorld } from './mockWriteWorld.js';
import { settingsGetter } from './writePermissionsFixture.js';

/** @type {string} The id of the locked world pack of Actors. */
const LOCKED = 'world.locked-pack';

/** @type {string} The id of the unlocked world pack of Actors. */
const OPEN = 'world.open-pack';

/** @type {string} The id of a system pack of Actors given no lock, which Foundry then locks. */
const SYSTEM = 'mocksystem.system-pack';

/** @type {{ code: string, message: string }} The refusal every write into a locked pack gives. */
const REFUSAL = {
   code: 'PACK_LOCKED',
   message: 'The pack is locked; unlock it in Foundry first.',
};

/** @type {string[]} The Foundry write calls a refused write must never reach. */
const WRITE_CALLS = [
   'createDocuments',
   'update',
   'delete',
   'createEmbeddedDocuments',
   'updateEmbeddedDocuments',
   'deleteEmbeddedDocuments',
   'deleteDocuments',
   'modifyBatch',
   'deleteCompendium',
];

/** @type {ReturnType<typeof installWriteWorld>} The mocked world. */
let world;

/** @type {Record<string, unknown>} Stored setting values keyed by setting name; unnamed permissions answer allow. */
let stored;

/** @type {{ request: import('vitest').Mock, grants: object }} The fake approval service. */
let service;

/** @type {object} The call approval each tool receives. */
let approval;

/** @type {Record<string, { actor: object, item: object }>} An actor with one item in each pack, by pack id. */
let fixtures;

/**
 * Add an actor with one item to a pack, and give the pack a `getIndex` that answers its index entries, as the
 * compendium search reads them.
 * @param {string} packId - The pack to fill.
 * @returns {{ actor: object, item: object }} The pack actor and its item.
 */
function fillPack(packId) {
   /** @type {import('./mockPacks.js').MockPack} The pack `game.packs.get` returns. */
   const pack = world.packs[packId];
   /** @type {object} The pack actor. */
   const actor = world.add('Actor', {
      name: 'MOCK_pack_actor',
      type: 'npc',
   }, { pack: packId });
   /** @type {object} The item of the pack actor. */
   const item = world.addChild(actor, 'Item', {
      name: 'MOCK_pack_item',
      type: 'weapon',
   });
   pack.getIndex = vi.fn(async () => [...pack.index.values()]);
   pack.deleteCompendium = vi.fn(async () => {
      world.calls.push('deleteCompendium');
   });
   return {
      actor,
      item,
   };
}

beforeEach(() => {
   world = installWriteWorld(vi.fn, {
      packs: {
         [LOCKED]: {
            documentName: 'Actor',
            locked: true,
         },
         [OPEN]: { documentName: 'Actor' },
         [SYSTEM]: {
            documentName: 'Actor',
            packageType: 'system',
         },
      },
   });
   stored = {
      compendiumChanges: 'ask',
      compendiumDeletes: 'ask',
      allowPackDeletion: true,
   };
   globalThis.game.settings.get = (module, key) => settingsGetter(stored)(module, key);
   service = {
      request: vi.fn(async () => ({ answer: 'once' })),
      grants: createGrantStore({ now: () => 1000 }),
   };
   approval = createCallApproval({
      connection: 'A'.repeat(22),
      signal: undefined,
      service,
      written: new Set(),
   });
   fixtures = {
      [LOCKED]: fillPack(LOCKED),
      [OPEN]: fillPack(OPEN),
   };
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
 * @param {{ uuid: string }} document - The document to rename.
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

/**
 * Check that a call was refused with the lock text, that nothing reached Foundry's write calls and that the GM was
 * never asked.
 * @param {Promise<unknown>} call - The call under test.
 * @returns {Promise<void>} Resolves once every check passed.
 */
async function expectRefused(call) {
   await expect(call).rejects.toMatchObject(REFUSAL);
   expect(world.calls.filter((entry) => WRITE_CALLS.some((name) => entry.endsWith(name)))).toEqual([]);
   expect(service.request).not.toHaveBeenCalled();
}

describe('the locked-pack refusal', () => {
   it.each([
      false,
      true,
   ])('refuses create_documents with pack into a locked pack (dryRun %s)', async (dryRun) => {
      await expectRefused(createDocuments({
         documentName: 'Actor',
         pack: LOCKED,
         data: [
            {
               name: 'MOCK_new',
               type: 'npc',
            },
         ],
         dryRun,
         approval,
      }));
   });

   it.each([
      false,
      true,
   ])('refuses update_documents of a locked pack document and of an item under it (dryRun %s)', async (dryRun) => {
      const { actor, item } = fixtures[LOCKED];
      await expectRefused(updateDocuments({
         updates: [rename(actor)],
         dryRun,
         approval,
      }));
      await expectRefused(updateDocuments({
         updates: [rename(item)],
         dryRun,
         approval,
      }));
      expect(actor.name).toBe('MOCK_pack_actor');
      expect(item.name).toBe('MOCK_pack_item');
   });

   it.each([
      false,
      true,
   ])('refuses delete_documents of a locked pack document (dryRun %s)', async (dryRun) => {
      const { actor } = fixtures[LOCKED];
      await expectRefused(deleteDocuments({
         uuids: [actor.uuid],
         dryRun,
         approval,
      }));
      expect(world.packs[LOCKED].get(actor.id)).toBe(actor);
   });

   it.each([
      false,
      true,
   ])('refuses replace_document of a locked pack document (dryRun %s)', async (dryRun) => {
      const { actor } = fixtures[LOCKED];
      await expectRefused(replaceDocument({
         uuid: actor.uuid,
         data: {
            name: 'MOCK_replaced',
            type: 'npc',
         },
         dryRun,
         approval,
      }));
      expect(actor.name).toBe('MOCK_pack_actor');
   });

   it.each([
      'create',
      'update',
      'delete',
   ])('refuses a batch %s into a locked pack, embedded under a pack document too', async (kind) => {
      const { actor, item } = fixtures[LOCKED];
      /** @type {Record<string, object[]>} The batch params of each kind, each list touching the locked pack. */
      const params = {
         create: [
            {
               creates: [
                  {
                     documentName: 'Actor',
                     pack: LOCKED,
                     data: [
                        {
                           name: 'MOCK_new_actor',
                           type: 'npc',
                        },
                     ],
                  },
               ],
            },
            {
               creates: [
                  {
                     documentName: 'Item',
                     parentUuid: actor.uuid,
                     data: [
                        {
                           name: 'MOCK_new_item',
                           type: 'weapon',
                        },
                     ],
                  },
               ],
            },
         ],
         update: [
            { updates: [rename(actor)] },
            { updates: [rename(item)] },
         ],
         delete: [
            { deletes: [actor.uuid] },
            { deletes: [item.uuid] },
         ],
      };
      for (const dryRun of [
         false,
         true,
      ]) {
         for (const batch of params[kind]) {
            await expectRefused(batchDocuments({
               ...batch,
               dryRun,
               approval,
            }));
         }
      }
      expect(actor.name).toBe('MOCK_pack_actor');
      expect(actor.items.get(item.id)).toBe(item);
   });

   it('refuses a write into a system pack given no lock, as Foundry locks a pack outside the world', async () => {
      const { actor } = fillPack(SYSTEM);
      await expectRefused(updateDocuments({
         updates: [rename(actor)],
         approval,
      }));
      expect(actor.name).toBe('MOCK_pack_actor');
   });

   it('refuses update_matching on a match in a locked pack', async () => {
      for (const dryRun of [
         false,
         true,
      ]) {
         await expectRefused(updateMatching({
            documentName: 'Actor',
            pack: LOCKED,
            changes: [
               {
                  path: 'name',
                  value: JSON.stringify('MOCK_renamed'),
               },
            ],
            dryRun,
            approval,
         }));
      }
      expect(world.packs[LOCKED].getIndex).toHaveBeenCalled();
      expect(fixtures[LOCKED].actor.name).toBe('MOCK_pack_actor');
   });

   it('refuses delete_pack of a locked world pack on a real run and a dry run', async () => {
      for (const dryRun of [
         false,
         true,
      ]) {
         await expectRefused(deletePackHandler({
            id: LOCKED,
            dryRun,
         }, {}));
      }
      expect(world.packs[LOCKED].deleteCompendium).not.toHaveBeenCalled();
      expect(world.packs[LOCKED].locked).toBe(true);
   });

   it('passes every tool on an unlocked world pack', async () => {
      const { actor, item } = fixtures[OPEN];
      await expect(createDocuments({
         documentName: 'Actor',
         pack: OPEN,
         data: [
            {
               name: 'MOCK_new',
               type: 'npc',
            },
         ],
         dryRun: true,
         approval,
      })).resolves.toBeDefined();
      await expect(updateDocuments({
         updates: [
            rename(actor),
            rename(item),
         ],
         dryRun: true,
         approval,
      })).resolves.toBeDefined();
      await expect(deleteDocuments({
         uuids: [actor.uuid],
         dryRun: true,
         approval,
      })).resolves.toBeDefined();
      await expect(replaceDocument({
         uuid: actor.uuid,
         data: {
            name: 'MOCK_replaced',
            type: 'npc',
         },
         dryRun: true,
         approval,
      })).resolves.toBeDefined();
      await expect(batchDocuments({
         creates: [
            {
               documentName: 'Item',
               parentUuid: actor.uuid,
               data: [
                  {
                     name: 'MOCK_new_item',
                     type: 'weapon',
                  },
               ],
            },
         ],
         updates: [rename(actor)],
         deletes: [item.uuid],
         dryRun: true,
         approval,
      })).resolves.toBeDefined();
      await expect(updateMatching({
         documentName: 'Actor',
         pack: OPEN,
         changes: [
            {
               path: 'name',
               value: JSON.stringify('MOCK_renamed'),
            },
         ],
         dryRun: true,
         approval,
      })).resolves.toBeDefined();
      await expect(deletePackHandler({
         id: OPEN,
         dryRun: true,
      }, {})).resolves.toBeDefined();
      expect(world.calls.filter((entry) => WRITE_CALLS.some((name) => entry.endsWith(name)))).toEqual([]);
      expect(actor.name).toBe('MOCK_pack_actor');
   });

   it('refuses before the write guard and the approval', async () => {
      stored.allowOwnershipWrites = false;
      const { actor } = fixtures[LOCKED];
      await expectRefused(updateDocuments({
         updates: [
            {
               uuid: actor.uuid,
               patches: [
                  {
                     path: 'ownership.default',
                     value: 3,
                  },
               ],
            },
         ],
         approval,
      }));
      await expectRefused(createDocuments({
         documentName: 'Actor',
         pack: LOCKED,
         data: [
            {
               name: 'MOCK_new',
               type: 'npc',
               ownership: { default: 3 },
            },
         ],
         approval,
      }));
      const { actor: openActor } = fixtures[OPEN];
      await expect(updateDocuments({
         updates: [
            {
               uuid: openActor.uuid,
               patches: [
                  {
                     path: 'ownership.default',
                     value: 3,
                  },
               ],
            },
         ],
         approval,
      })).rejects.toMatchObject({ code: 'GATE_DENIED' });
      await expect(createDocuments({
         documentName: 'Actor',
         pack: OPEN,
         data: [
            {
               name: 'MOCK_new',
               type: 'npc',
               ownership: { default: 3 },
            },
         ],
         approval,
      })).rejects.toMatchObject({ code: 'GATE_DENIED' });
   });
});
