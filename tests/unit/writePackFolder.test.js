import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { batchDocuments } from '~/bridge/scripts/writeBatch.js';
import { createDocuments } from '~/bridge/scripts/writes.js';
import { installWriteWorld } from './mockWriteWorld.js';
import { settingsGetter } from './writePermissionsFixture.js';

/** @type {string} The id of the unlocked world pack of Actors. */
const OPEN = 'world.folder-pack';

/** @type {string} The id of the locked world pack of Actors. */
const LOCKED = 'world.locked-folder-pack';

/** @type {ReturnType<typeof installWriteWorld>} The mocked world. */
let world;

beforeEach(() => {
   world = installWriteWorld(vi.fn, {
      packs: {
         [OPEN]: { documentName: 'Actor' },
         [LOCKED]: {
            documentName: 'Actor',
            locked: true,
         },
      },
   });
   globalThis.game.settings.get = (module, key) => settingsGetter({})(module, key);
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
 * The two create routes under test, each given one create of one class into one pack.
 * @type {Record<string, (documentName: string, pack: string, data: object[]) => Promise<object>>}
 */
const ROUTES = {
   create_documents: (documentName, pack, data) => createDocuments({
      documentName,
      pack,
      data,
   }),
   batchDocuments: (documentName, pack, data) => batchDocuments({
      creates: [
         {
            documentName,
            pack,
            data,
         },
      ],
      approval: undefined,
   }),
};

/**
 * Run a create through a route and return what it threw.
 * @param {string} route - The key of the route in `ROUTES`.
 * @param {string} documentName - The class to create.
 * @param {string} pack - The pack to create in.
 * @param {object[]} data - The data of each document.
 * @returns {Promise<Error & { code?: string }>} The error.
 */
async function failure(route, documentName, pack, data) {
   try {
      await ROUTES[route](documentName, pack, data);
   } catch (error) {
      return error;
   }
   throw new Error(`${route} did not throw`);
}

/**
 * The Foundry create calls made so far, of any class.
 * @returns {number} How many `createDocuments` and `modifyBatch` calls reached the mocked Foundry.
 */
function writeCalls() {
   return world.calls.filter((call) => call.endsWith('createDocuments') || call.endsWith('modifyBatch')).length;
}

describe.each(Object.keys(ROUTES))('a Folder create into a compendium pack through %s', (route) => {
   it('creates a Folder whose type is the pack class, and the Folder lands in that pack', async () => {
      await ROUTES[route]('Folder', OPEN, [
         {
            name: 'MOCK_pack_folder',
            type: 'Actor',
         },
      ]);
      const folders = [...world.packs[OPEN].folders.values()];
      expect(folders.map((folder) => folder.name)).toEqual(['MOCK_pack_folder']);
      expect(folders[0].pack).toBe(OPEN);
      expect(folders[0].uuid).toBe(`Compendium.${OPEN}.Folder.${folders[0].id}`);   });

   it('refuses a Folder whose type is not the pack class, naming both types, before any write', async () => {
      const error = await failure(route, 'Folder', OPEN, [
         {
            name: 'MOCK_pack_folder',
            type: 'Item',
         },
      ]);
      expect(error.code).toBe('ARGS_INVALID');
      expect(error.message).toContain("'Item'");
      expect(error.message).toContain('Actor');
      expect(writeCalls()).toBe(0);
      expect(world.packs[OPEN].folders.size).toBe(0);
   });

   it('refuses a Folder of the pack class into a locked pack with PACK_LOCKED first', async () => {
      const error = await failure(route, 'Folder', LOCKED, [
         {
            name: 'MOCK_pack_folder',
            type: 'Actor',
         },
      ]);
      expect(error.code).toBe('PACK_LOCKED');
      expect(writeCalls()).toBe(0);
      expect(world.packs[LOCKED].folders.size).toBe(0);
   });

   it('still refuses a class other than Folder that the pack does not hold', async () => {
      const error = await failure(route, 'Item', OPEN, [{ name: 'MOCK_item' }]);
      expect(error.code).toBe('ARGS_INVALID');
      expect(error.message).toContain('holds another class');
      expect(writeCalls()).toBe(0);
   });
});
