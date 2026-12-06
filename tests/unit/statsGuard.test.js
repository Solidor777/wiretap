import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createCallTool } from '~/bridge/scripts/callTool.js';
import { registerShippedScripts } from '~/bridge/scripts/index.js';
import { createScriptRegistry } from '~/bridge/scripts/registry.js';
import { batchDocuments } from '~/bridge/scripts/writeBatch.js';
import { prepareReplace, replaceDocument, runReplace } from '~/bridge/scripts/writeReplace.js';
import { createDocuments, prepareCreate, runCreate, updateDocuments } from '~/bridge/scripts/writes.js';
import { installWriteWorld } from './mockWriteWorld.js';
import { settingsGetter } from './writePermissionsFixture.js';

/** @type {string} The refusal text of a write that holds `_stats`. */
const STATS_MESSAGE = "_stats is Foundry's bookkeeping and cannot be written; remove _stats from the data.";

/** @type {string} The warning a replace carries when it drops `_stats` from the agent's data. */
const STATS_DROPPED_WARNING = '_stats is read-only: it was dropped from the replacement and not written';

/** @type {string} The id of the compendium pack that holds copy sources. */
const SOURCE_PACK_ID = 'world.mocksources';

/** @type {ReturnType<typeof installWriteWorld>} The mocked world. */
let world;

/** @type {Record<string, unknown>} Stored gate values keyed by gate name; a gate is closed unless a test opens it. */
let gates;

/** @type {object} A live actor with one item. */
let actor;

/** @type {object} The item of that actor. */
let sword;

beforeEach(() => {
   world = installWriteWorld(vi.fn, { userId: 'MOCKGM0000000001' });
   gates = {};
   globalThis.game.settings.get = (module, key) => settingsGetter(gates)(module, key);
   globalThis.game.version = '14.364';
   actor = world.add('Actor', {
      name: 'MOCK_actor',
      type: 'npc',
      sort: 5,
      folder: 'MOCKFOLDER000001',
      ownership: { default: 0 },
      _stats: {
         createdTime: 1,
         modifiedTime: 2,
      },
   });
   sword = world.addChild(actor, 'Item', {
      _id: 'MOCKSWORD0000001',
      name: 'MOCK_sword',
      type: 'weapon',
   });
});

afterEach(() => {
   for (const name of [
      'CONST',
      'CONFIG',
      'fromUuid',
      'game',
   ]) {
      delete globalThis[name];
   }
});

/**
 * Run a call that must fail and return what it threw.
 * @param {() => Promise<unknown>} call - The call to run.
 * @returns {Promise<Error & { code?: string }>} The error.
 */
async function failure(call) {
   try {
      await call();
   } catch (error) {
      return error;
   }
   throw new Error('the call did not throw');
}

/**
 * Expect a call to be refused as a `_stats` write, with nothing sent to Foundry.
 * @param {() => Promise<unknown>} call - The call to run.
 * @param {string} label - What the call writes, named in a failed expectation.
 * @returns {Promise<void>} Resolves once the refusal is checked.
 */
async function expectStatsRefused(call, label) {
   /** @type {Error & { code?: string }} The refusal. */
   const error = await failure(call);
   expect(error.code, label).toBe('STATS_READ_ONLY');
   expect(error.message, label).toBe(STATS_MESSAGE);
   expect(world.calls, label).toEqual([]);
}

/**
 * Build one patch of an update entry.
 * @param {string} path - The dotted document path the patch sets.
 * @param {unknown} value - The value set at that path.
 * @returns {{ path: string, value: unknown }} A patch that sets the value at the path.
 */
function patch(path, value) {
   return {
      path,
      value,
   };
}

describe('_stats in agent create data', () => {
   it('refuses create data with a top-level _stats, on a dry run too and before any gate', async () => {
      for (const [label, data, dryRun] of [
         [
            'object',
            {
               name: 'MOCK_new',
               type: 'npc',
               _stats: { createdTime: 5 },
            },
            false,
         ],
         [
            'dotted key',
            {
               name: 'MOCK_new',
               type: 'npc',
               '_stats.compendiumSource': 'Compendium.world.other.Actor.MOCKOLD000000001',
            },
            false,
         ],
         [
            'dry run',
            {
               name: 'MOCK_new',
               type: 'npc',
               _stats: { createdTime: 5 },
            },
            true,
         ],
         [
            'ownership with its gate closed',
            {
               name: 'MOCK_new',
               type: 'npc',
               ownership: { default: 3 },
               _stats: { createdTime: 5 },
            },
            false,
         ],
      ]) {
         await expectStatsRefused(() => createDocuments({
            documentName: 'Actor',
            data: [data],
            dryRun,
         }), label);
      }
   });

   it('refuses _stats inside embedded create data, at any depth', async () => {
      for (const [label, data] of [
         [
            'an embedded item',
            {
               name: 'MOCK_new',
               type: 'npc',
               items: [{
                  name: 'MOCK_item',
                  type: 'weapon',
                  _stats: { createdTime: 5 },
               }],
            },
         ],
         [
            'an effect of an embedded item',
            {
               name: 'MOCK_new',
               type: 'npc',
               items: [{
                  name: 'MOCK_item',
                  type: 'weapon',
                  effects: [{
                     name: 'MOCK_effect',
                     _stats: { modifiedTime: 5 },
                  }],
               }],
            },
         ],
         [
            'a dotted key in an embedded item',
            {
               name: 'MOCK_new',
               type: 'npc',
               items: [{
                  name: 'MOCK_item',
                  type: 'weapon',
                  '_stats.createdTime': 5,
               }],
            },
         ],
         [
            'a system value',
            {
               name: 'MOCK_new',
               type: 'npc',
               system: { notes: { _stats: 1 } },
            },
         ],
      ]) {
         await expectStatsRefused(() => createDocuments({
            documentName: 'Actor',
            data: [data],
         }), label);
      }
      await expectStatsRefused(() => createDocuments({
         documentName: 'Item',
         parentUuid: actor.uuid,
         data: [{
            name: 'MOCK_item',
            type: 'weapon',
            _stats: { createdTime: 5 },
         }],
      }), 'an embedded create under parentUuid');
   });
});

describe('_stats in agent update data', () => {
   it('refuses an update path starting _stats and an update value holding _stats at any depth', async () => {
      for (const [label, target, patches, dryRun] of [
         [
            'the _stats path',
            actor,
            [patch('_stats', { modifiedTime: 9 })],
            false,
         ],
         [
            'a path below _stats',
            actor,
            [patch('_stats.compendiumSource', 'Compendium.world.other.Actor.MOCKOLD000000001')],
            false,
         ],
         [
            'a path below _stats, on a dry run',
            actor,
            [patch('_stats.modifiedTime', 9)],
            true,
         ],
         [
            'an embedded path below _stats',
            actor,
            [patch(`items.${sword.id}._stats.createdTime`, 9)],
            false,
         ],
         [
            'a _stats segment deeper in the path',
            actor,
            [patch('system.notes._stats', 1)],
            false,
         ],
         [
            'a value holding _stats',
            actor,
            [patch('system', { notes: { _stats: { createdTime: 9 } } })],
            false,
         ],
         [
            'a value holding a dotted key through _stats',
            actor,
            [patch('system', { 'notes._stats.createdTime': 9 })],
            false,
         ],
         [
            'an embedded document by its own uuid',
            sword,
            [patch('_stats.modifiedTime', 9)],
            false,
         ],
         [
            'one bad patch beside a good one',
            actor,
            [
               patch('name', 'MOCK_renamed'),
               patch('_stats.modifiedTime', 9),
            ],
            false,
         ],
      ]) {
         await expectStatsRefused(() => updateDocuments({
            updates: [{
               uuid: target.uuid,
               patches,
            }],
            dryRun,
         }), label);
      }
      expect(actor.update).not.toHaveBeenCalled();
   });
});

describe('_stats in replace data', () => {
   it('drops _stats at every depth from replace data without writing it', async () => {
      /** @type {Record<string, unknown>} The stored stats before the replace. */
      const before = structuredClone(actor._source._stats);
      const row = await replaceDocument({
         uuid: actor.uuid,
         data: {
            name: 'MOCK_replaced',
            type: 'npc',
            _stats: {
               createdTime: 99,
               modifiedTime: 99,
               compendiumSource: 'Compendium.world.other.Actor.MOCKOLD000000001',
            },
            items: [{
               _id: sword.id,
               name: 'MOCK_sword',
               type: 'weapon',
               _stats: { createdTime: 99 },
            }],
         },
      });
      expect(row.uuid).toBe(actor.uuid);
      expect(actor.update).toHaveBeenCalledTimes(1);
      /** @type {Record<string, unknown>} The replacement data sent to Foundry. */
      const [sent] = actor.update.mock.calls[0];
      expect(Object.hasOwn(sent, '_stats'), 'top-level _stats reaches Foundry').toBe(false);
      expect(sent.items, 'the embedded item reaches Foundry').toHaveLength(1);
      expect(Object.hasOwn(sent.items[0], '_stats'), 'embedded _stats reaches Foundry').toBe(false);
      expect(actor._source._stats).toEqual(before);
      expect(row.warnings, 'the replace result warns that _stats was dropped').toContain(STATS_DROPPED_WARNING);
   });

   it('carries no _stats warning on a replace whose data holds no _stats', async () => {
      const row = await replaceDocument({
         uuid: actor.uuid,
         data: {
            name: 'MOCK_replaced',
            type: 'npc',
            items: [{
               _id: sword.id,
               name: 'MOCK_sword',
               type: 'weapon',
            }],
         },
      });
      expect(row.uuid).toBe(actor.uuid);
      expect(row.warnings ?? []).not.toContain(STATS_DROPPED_WARNING);
   });
});

describe('_stats in batch data', () => {
   it('refuses _stats in batch creates and updates, on a dry run too', async () => {
      for (const dryRun of [
         false,
         true,
      ]) {
         await expectStatsRefused(() => batchDocuments({
            creates: [{
               documentName: 'Actor',
               data: [{
                  name: 'MOCK_new',
                  type: 'npc',
                  _stats: { createdTime: 5 },
               }],
            }],
            dryRun,
         }), `a batch create, dryRun ${dryRun}`);
         await expectStatsRefused(() => batchDocuments({
            creates: [{
               documentName: 'Actor',
               data: [{
                  name: 'MOCK_new',
                  type: 'npc',
                  items: [{
                     name: 'MOCK_item',
                     type: 'weapon',
                     _stats: { createdTime: 5 },
                  }],
               }],
            }],
            dryRun,
         }), `a batch create with embedded _stats, dryRun ${dryRun}`);
         await expectStatsRefused(() => batchDocuments({
            updates: [{
               uuid: actor.uuid,
               patches: [patch('_stats.modifiedTime', 9)],
            }],
            dryRun,
         }), `a batch update path, dryRun ${dryRun}`);
         await expectStatsRefused(() => batchDocuments({
            updates: [{
               uuid: actor.uuid,
               patches: [patch('system', { notes: { _stats: 1 } })],
            }],
            dryRun,
         }), `a batch update value, dryRun ${dryRun}`);
      }
   });
});

describe('_stats that Wiretap builds itself', () => {
   it('lets a fromUuids copy carry _stats.compendiumSource', async () => {
      /** @type {ReturnType<typeof createScriptRegistry>} A registry holding the shipped scripts. */
      const registry = createScriptRegistry({ log: () => {} });
      registerShippedScripts(registry);
      /** @type {(params: unknown) => Promise<unknown>} The callTool handler over the shipped scripts. */
      const callTool = createCallTool({ registry });
      /** @type {object} The pack source. */
      const packed = world.add('Actor', {
         name: 'MOCK_packed',
         type: 'npc',
      }, { pack: SOURCE_PACK_ID });
      /** @type {string} The uuid of the source inside its compendium pack. */
      const uuid = `Compendium.${SOURCE_PACK_ID}.Actor.${packed.id}`;
      Object.defineProperty(packed, 'uuid', { value: uuid });
      world.byUuid.set(uuid, packed);
      const rows = await callTool({
         name: 'create_documents',
         arguments: {
            documentName: 'Actor',
            fromUuids: [uuid],
         },
      });
      expect(rows).toHaveLength(1);
      const [[sent]] = world.classes.Actor.createDocuments.mock.calls;
      expect(sent[0]._stats.compendiumSource).toBe(uuid);
   });

   it('lets a backup restore carry _stats', async () => {
      /** @type {Record<string, unknown>} The backed-up stats of a document. */
      const stats = {
         createdTime: 1,
         modifiedTime: 3,
         compendiumSource: 'Compendium.world.other.Actor.MOCKOLD000000001',
      };
      const plan = await prepareReplace({
         uuid: actor.uuid,
         data: {
            _id: actor.id,
            name: 'MOCK_restored',
            type: 'npc',
            sort: 9,
            folder: 'MOCKFOLDER000002',
            ownership: { default: 0 },
            _stats: stats,
            items: [{
               _id: sword.id,
               name: 'MOCK_sword',
               type: 'weapon',
               _stats: stats,
            }],
         },
         restore: true,
      });
      const row = await runReplace(plan);
      expect(row.uuid).toBe(actor.uuid);
      expect(row.warnings ?? [], 'a restore writes _stats without the drop warning')
         .not.toContain(STATS_DROPPED_WARNING);
      const created = await prepareCreate({
         documentName: 'Actor',
         data: [{
            _id: 'MOCKRESTORE00001',
            name: 'MOCK_deleted',
            type: 'npc',
            _stats: stats,
            items: [{
               _id: 'MOCKRESTITEM0001',
               name: 'MOCK_item',
               type: 'weapon',
               _stats: stats,
            }],
         }],
         keepId: true,
      });
      const rows = await runCreate(created);
      expect(rows).toHaveLength(1);
      const [[sent]] = world.classes.Actor.createDocuments.mock.calls;
      expect(sent[0]._stats).toEqual(stats);
      expect(sent[0].items[0]._stats).toEqual(stats);
   });
});
