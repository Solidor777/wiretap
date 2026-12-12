import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createCallTool } from '~/bridge/scripts/callTool.js';
import { registerShippedScripts } from '~/bridge/scripts/index.js';
import { bindCore } from '~/bridge/scripts/core.js';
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

/** @type {string} The warning a create or batch result carries when it drops `_stats` from the agent's data. */
const STATS_CREATE_WARNING = '_stats is read-only: it was dropped from the created data and not written';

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
 * List the keys of a data object that write `_stats`: the key itself and any dotted key into it.
 * @param {Record<string, unknown>} data - The data of one document.
 * @returns {string[]} The keys whose first dotted segment is `_stats`.
 */
function statsKeys(data) {
   return Object.keys(data).filter((key) => key.split('.')[0] === '_stats');
}

/**
 * Build the callTool handler over a registry that holds the shipped scripts.
 * @returns {(params: unknown) => Promise<any>} The handler.
 */
function shippedCallTool() {
   /** @type {ReturnType<typeof createScriptRegistry>} A registry holding the shipped scripts. */
   const registry = createScriptRegistry({ log: () => {} });
   registerShippedScripts(registry);
   return createCallTool({ registry });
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
   it('drops a top-level _stats from create data and creates the document without it', async () => {
      for (const [label, data] of [
         [
            'object',
            {
               name: 'MOCK_new',
               type: 'npc',
               _stats: { createdTime: 5 },
            },
         ],
         [
            'dotted key',
            {
               name: 'MOCK_new',
               type: 'npc',
               '_stats.compendiumSource': 'Compendium.world.other.Actor.MOCKOLD000000001',
            },
         ],
      ]) {
         world.classes.Actor.createDocuments.mockClear();
         const rows = await createDocuments({
            documentName: 'Actor',
            data: [data],
         });
         expect(rows, label).toHaveLength(1);
         expect(world.classes.Actor.createDocuments, label).toHaveBeenCalledTimes(1);
         /** @type {Record<string, unknown>[]} The create data sent to Foundry. */
         const [sent] = world.classes.Actor.createDocuments.mock.calls[0];
         expect(sent[0].name, label).toBe('MOCK_new');
         expect(statsKeys(sent[0]), `${label}: _stats reaches Foundry`).toEqual([]);
      }
   });

   it('drops a top-level _stats on a dry run too, writing nothing', async () => {
      const rows = await createDocuments({
         documentName: 'Actor',
         data: [{
            name: 'MOCK_new',
            type: 'npc',
            _stats: { createdTime: 5 },
         }],
         dryRun: true,
      });
      expect(rows).toEqual([
         expect.objectContaining({
            uuid: null,
            name: 'MOCK_new',
            dryRun: true,
         }),
      ]);
      expect(world.calls).toEqual([]);
   });

   it('drops _stats from every embedded document in create data, at any depth', async () => {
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
      ]) {
         world.classes.Actor.createDocuments.mockClear();
         await createDocuments({
            documentName: 'Actor',
            data: [data],
         });
         expect(world.classes.Actor.createDocuments, label).toHaveBeenCalledTimes(1);
         /** @type {Record<string, unknown>[]} The create data sent to Foundry. */
         const [sent] = world.classes.Actor.createDocuments.mock.calls[0];
         /** @type {Record<string, unknown>} The embedded item as sent. */
         const item = sent[0].items[0];
         expect(item.name, label).toBe('MOCK_item');
         expect(statsKeys(item), `${label}: embedded _stats reaches Foundry`).toEqual([]);
         for (const effect of item.effects ?? []) {
            expect(statsKeys(effect), `${label}: _stats of an effect reaches Foundry`).toEqual([]);
         }
      }
   });

   it('drops _stats from an embedded create under parentUuid', async () => {
      await createDocuments({
         documentName: 'Item',
         parentUuid: actor.uuid,
         data: [{
            name: 'MOCK_item',
            type: 'weapon',
            _stats: { createdTime: 5 },
         }],
      });
      expect(actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
      /** @type {Record<string, unknown>[]} The create data sent to Foundry. */
      const [, sent] = actor.createEmbeddedDocuments.mock.calls[0];
      expect(sent[0].name).toBe('MOCK_item');
      expect(statsKeys(sent[0]), 'embedded _stats reaches Foundry').toEqual([]);
   });

   it('still refuses a _stats key inside a system value, which is not a document\'s _stats', async () => {
      await expectStatsRefused(() => createDocuments({
         documentName: 'Actor',
         data: [{
            name: 'MOCK_new',
            type: 'npc',
            system: { notes: { _stats: 1 } },
         }],
      }), 'a system value');
   });

   it('still runs the ownership gate on the data left once _stats is dropped', async () => {
      /** @type {Error & { code?: string }} The refusal. */
      const error = await failure(() => createDocuments({
         documentName: 'Actor',
         data: [{
            name: 'MOCK_new',
            type: 'npc',
            ownership: { default: 3 },
            _stats: { createdTime: 5 },
         }],
      }));
      expect(error.code).toBe('GATE_DENIED');
      expect(error.message).toContain('allowOwnershipWrites');
      expect(world.calls).toEqual([]);
   });

   it('returns the _stats warning once in the create_documents tool result, on a real run and a dry run', async () => {
      /** @type {(params: unknown) => Promise<unknown>} The callTool handler over the shipped scripts. */
      const callTool = shippedCallTool();
      /** @type {string[]} Two data texts that both hold `_stats`, at the top level and in an embedded item. */
      const data = [
         JSON.stringify({
            name: 'MOCK_first',
            type: 'npc',
            _stats: { createdTime: 5 },
         }),
         JSON.stringify({
            name: 'MOCK_second',
            type: 'npc',
            items: [{
               name: 'MOCK_item',
               type: 'weapon',
               _stats: { createdTime: 5 },
            }],
         }),
      ];
      for (const dryRun of [
         false,
         true,
      ]) {
         /** @type {Record<string, unknown>[]} The tool result: one row per document, then the warning row. */
         const rows = await callTool({
            name: 'create_documents',
            arguments: {
               documentName: 'Actor',
               data,
               dryRun,
            },
         });
         expect(rows, `dryRun ${dryRun}`).toHaveLength(3);
         expect(rows.slice(0, 2).map((row) => row.name), `dryRun ${dryRun}`).toEqual([
            'MOCK_first',
            'MOCK_second',
         ]);
         expect(rows[2], `the result warns once, dryRun ${dryRun}`).toEqual({ warnings: [STATS_CREATE_WARNING] });
      }
   });

   it('drops _stats from a script\'s ctx.core.createDocuments call that sets requestData, with the warning',
      async () => {
      /** @type {ReturnType<typeof bindCore>} The core table a script of one call receives as `ctx.core`. */
      const core = bindCore({
         uncovered: () => [],
         ask: async () => undefined,
         stopIfCancelled: () => undefined,
         recordWritten: () => undefined,
      });
      /** @type {string[]} The warnings the create reports. */
      const warnings = [];
      await core.createDocuments({
         documentName: 'Actor',
         data: [{
            name: 'MOCK_new',
            type: 'npc',
            _stats: { createdTime: 5 },
         }],
         requestData: { fromUuids: [actor.uuid] },
         warnings,
      });
      expect(world.classes.Actor.createDocuments).toHaveBeenCalledTimes(1);
      /** @type {Record<string, unknown>[]} The create data sent to Foundry. */
      const [sent] = world.classes.Actor.createDocuments.mock.calls[0];
      expect(statsKeys(sent[0]), 'a script\'s requestData lets _stats reach Foundry').toEqual([]);
      expect(warnings).toEqual([STATS_CREATE_WARNING]);
   });

   it('carries no _stats warning on a create whose data holds no _stats', async () => {
      /** @type {(params: unknown) => Promise<unknown>} The callTool handler over the shipped scripts. */
      const callTool = shippedCallTool();
      /** @type {Record<string, unknown>[]} The tool result. */
      const rows = await callTool({
         name: 'create_documents',
         arguments: {
            documentName: 'Actor',
            data: [
               JSON.stringify({
                  name: 'MOCK_plain',
                  type: 'npc',
               }),
            ],
         },
      });
      expect(rows).toHaveLength(1);
      expect(Object.hasOwn(rows[0], 'warnings'), 'a create with no _stats carries no warnings').toBe(false);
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

   it('returns the _stats warning in the replace_document tool result, on a real run and a dry run', async () => {
      /** @type {ReturnType<typeof createScriptRegistry>} A registry holding the shipped scripts. */
      const registry = createScriptRegistry({ log: () => {} });
      registerShippedScripts(registry);
      /** @type {(params: unknown) => Promise<Record<string, unknown>>} The callTool handler over the scripts. */
      const callTool = createCallTool({ registry });
      /** @type {Record<string, unknown>} Replace data that holds `_stats`. */
      const withStats = {
         name: 'MOCK_replaced',
         type: 'npc',
         _stats: { createdTime: 99 },
      };
      for (const dryRun of [
         false,
         true,
      ]) {
         const result = await callTool({
            name: 'replace_document',
            arguments: {
               uuid: actor.uuid,
               data: JSON.stringify(withStats),
               dryRun,
            },
         });
         expect(result.warnings, `the tool result warns, dryRun ${dryRun}`).toEqual([STATS_DROPPED_WARNING]);
      }
      const plain = await callTool({
         name: 'replace_document',
         arguments: {
            uuid: actor.uuid,
            data: JSON.stringify({
               name: 'MOCK_replaced',
               type: 'npc',
            }),
         },
      });
      expect(Object.hasOwn(plain, 'warnings'), 'a replace with no _stats carries no warnings').toBe(false);
   });

   it('keeps the live _stats of each embedded document the replacement keeps by _id', async () => {
      /** @type {Record<string, unknown>} The stored stats of the live embedded document. */
      const liveStats = {
         createdTime: 7,
         modifiedTime: 8,
         compendiumSource: 'Compendium.world.other.Item.MOCKSRC000000001',
         duplicateSource: 'Item.MOCKDUP000000001',
      };
      /** @type {object} A live item whose `_stats` must survive the replace. */
      const shield = world.addChild(actor, 'Item', {
         _id: 'MOCKSHIELD000001',
         name: 'MOCK_shield',
         type: 'weapon',
         _stats: liveStats,
      });
      for (const [label, given] of [
         [
            'data with no _stats',
            {
               _id: shield.id,
               name: 'MOCK_shield',
               type: 'weapon',
            },
         ],
         [
            "data with the agent's own _stats",
            {
               _id: shield.id,
               name: 'MOCK_shield',
               type: 'weapon',
               _stats: { createdTime: 99 },
            },
         ],
      ]) {
         actor.update.mockClear();
         await replaceDocument({
            uuid: actor.uuid,
            data: {
               name: 'MOCK_replaced',
               type: 'npc',
               items: [
                  given,
                  {
                     name: 'MOCK_new',
                     type: 'weapon',
                  },
               ],
            },
         });
         /** @type {Record<string, unknown>} The replacement data sent to Foundry. */
         const [sent] = actor.update.mock.calls[0];
         /** @type {Record<string, unknown> | undefined} The kept item as sent. */
         const kept = sent.items.find((item) => item._id === shield.id);
         expect(kept?._stats, label).toEqual(liveStats);
         /** @type {Record<string, unknown> | undefined} The new item as sent. */
         const added = sent.items.find((item) => item._id !== shield.id);
         expect(Object.hasOwn(added, '_stats'), `${label}: a new item gets no _stats`).toBe(false);
      }
   });
});

describe('_stats in batch data', () => {
   it('drops _stats from batch creates, on a dry run too', async () => {
      for (const dryRun of [
         false,
         true,
      ]) {
         foundry.documents.modifyBatch.mockClear();
         const result = await batchDocuments({
            creates: [{
               documentName: 'Actor',
               data: [
                  {
                     name: 'MOCK_new',
                     type: 'npc',
                     _stats: { createdTime: 5 },
                  },
                  {
                     name: 'MOCK_other',
                     type: 'npc',
                     items: [{
                        name: 'MOCK_item',
                        type: 'weapon',
                        _stats: { createdTime: 5 },
                     }],
                  },
               ],
            }],
            dryRun,
         });
         expect(result.created, `dryRun ${dryRun}`).toHaveLength(2);
         if (dryRun) {
            expect(foundry.documents.modifyBatch, 'a dry run sends nothing').not.toHaveBeenCalled();
            continue;
         }
         expect(foundry.documents.modifyBatch).toHaveBeenCalledTimes(1);
         /** @type {Array<{ action: string, data?: Record<string, unknown>[] }>} The operations sent to Foundry. */
         const [operations] = foundry.documents.modifyBatch.mock.calls[0];
         /** @type {Record<string, unknown>[]} The create data sent. */
         const sent = operations.find((operation) => operation.action === 'create').data;
         expect(statsKeys(sent[0]), 'top-level _stats reaches Foundry').toEqual([]);
         expect(statsKeys(sent[1].items[0]), 'embedded _stats reaches Foundry').toEqual([]);
      }
   });

   it('returns the _stats warning once in the batch tool result, on a real run and a dry run', async () => {
      /** @type {(params: unknown) => Promise<Record<string, unknown>>} The callTool handler over the scripts. */
      const callTool = shippedCallTool();
      for (const dryRun of [
         false,
         true,
      ]) {
         const result = await callTool({
            name: 'batch',
            arguments: {
               creates: [
                  {
                     documentName: 'Actor',
                     data: JSON.stringify({
                        name: 'MOCK_first',
                        type: 'npc',
                        _stats: { createdTime: 5 },
                     }),
                  },
                  {
                     documentName: 'Actor',
                     data: JSON.stringify({
                        name: 'MOCK_second',
                        type: 'npc',
                        _stats: { createdTime: 5 },
                     }),
                  },
               ],
               dryRun,
            },
         });
         expect(result.created, `dryRun ${dryRun}`).toHaveLength(2);
         expect(result.warnings, `the batch result warns once, dryRun ${dryRun}`).toEqual([STATS_CREATE_WARNING]);
      }
      const plain = await callTool({
         name: 'batch',
         arguments: {
            creates: [{
               documentName: 'Actor',
               data: JSON.stringify({
                  name: 'MOCK_plain',
                  type: 'npc',
               }),
            }],
         },
      });
      expect(Object.hasOwn(plain, 'warnings'), 'a batch with no _stats carries no warnings').toBe(false);
   });

   it('still refuses _stats in batch updates, on a dry run too', async () => {
      for (const dryRun of [
         false,
         true,
      ]) {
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
      /** @type {Record<string, unknown>} The restored data sent to Foundry. */
      const [restored] = actor.update.mock.calls[0];
      expect(restored.items[0]._stats, 'the restore writes the backed-up embedded _stats').toEqual(stats);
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
