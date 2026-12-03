import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GATES } from '$shared/gates.js';
import { GATE_DENIED } from '$shared/protocol.js';
import { WRITE_PERMISSIONS } from '$shared/writePermissions.js';
import { createCallTool } from '~/bridge/scripts/callTool.js';
import { deletePackHandler } from '~/bridge/scripts/deletePack.js';
import { createScriptRegistry } from '~/bridge/scripts/registry.js';
import { executeMacroDefinition } from '~/bridge/scripts/macroDefinitions.js';
import { batchDocuments } from '~/bridge/scripts/writeBatch.js';
import { replaceDocument } from '~/bridge/scripts/writeReplace.js';
import { deleteDocuments, updateDocuments } from '~/bridge/scripts/writes.js';
import { script, shippedScripts } from './scriptFixtures.js';
import { installWriteWorld } from './mockWriteWorld.js';
import { settingsGetter } from './writePermissionsFixture.js';

/** @type {ReturnType<typeof installWriteWorld>} The mocked world. */
let world;

/** @type {Record<string, unknown>} Stored gate values keyed by gate name. */
let gates;

/** @type {object} A live actor the calls address. */
let actor;

/** @type {object} An unlocked world compendium pack the pack calls address. */
let pack;

beforeEach(() => {
   world = installWriteWorld(vi.fn, {
      users: [
         {
            id: 'MOCKGM0000000001',
            role: 4,
            name: 'MOCK_gm',
         },
         {
            id: 'MOCKGM0000000002',
            role: 4,
            name: 'MOCK_gm_two',
         },
      ],
      userId: 'MOCKGM0000000001',
   });
   gates = {};
   globalThis.game.settings.get = (module, key) => settingsGetter(gates)(module, key);
   actor = world.add('Actor', {
      name: 'MOCK_actor',
      type: 'npc',
   });
   pack = {
      collection: 'world.mock-pack',
      title: 'MOCK_pack',
      documentName: 'Actor',
      metadata: { packageType: 'world' },
      locked: false,
      index: { size: 0 },
      deleteCompendium: vi.fn(async () => {}),
   };
   globalThis.game.packs = { get: (id) => (id === 'world.mock-pack' ? pack : undefined) };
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
 * Run a call and return what it threw.
 * @param {() => Promise<unknown>} call - The operation to attempt.
 * @returns {Promise<Error | null>} The rejection, or null when the call resolved.
 */
async function outcome(call) {
   try {
      await call();
   } catch (error) {
      return error;
   }
   return null;
}

/** @type {Record<string, string>} Every write permission set to deny. */
const DENY_ALL = Object.fromEntries(Object.keys(WRITE_PERMISSIONS).map((name) => [name, 'deny']));

/**
 * How each risky script is run, and what judges it: a write permission setting (`permission`) or a boolean gate
 * (`gate`).
 * @type {Record<string, { permission?: string, gate?: string, run: (dryRun: boolean) => Promise<unknown> }>}
 */
const RISKY = {
   delete_documents: {
      permission: 'worldDeletes',
      run: (dryRun) => deleteDocuments({
         uuids: [actor.uuid],
         dryRun,
      }),
   },
   replace_document: {
      permission: 'worldChanges',
      run: (dryRun) => replaceDocument({
         uuid: actor.uuid,
         data: {
            name: 'MOCK_replaced',
            type: 'npc',
         },
         dryRun,
      }),
   },
   batch: {
      permission: 'worldDeletes',
      run: (dryRun) => batchDocuments({
         deletes: [actor.uuid],
         dryRun,
      }),
   },
   delete_pack: {
      gate: 'allowPackDeletion',
      run: (dryRun) => deletePackHandler({
         id: 'world.mock-pack',
         dryRun,
      }, {}),
   },
};

/**
 * The settings that close a risky script.
 * @param {{ permission?: string, gate?: string }} risky - The risky script.
 * @returns {Record<string, unknown>} The stored values that deny it.
 */
function closed(risky) {
   return risky.permission === undefined ? {} : { [risky.permission]: 'deny' };
}

/**
 * The settings that open a risky script.
 * @param {{ permission?: string, gate?: string }} risky - The risky script.
 * @returns {Record<string, unknown>} The stored values that let it through.
 */
function opened(risky) {
   return risky.permission === undefined ? { [risky.gate]: true } : {};
}

describe('the delete and replace permissions', () => {
   it('are three-way world settings that default to ask, and the pack gate stays a closed boolean', () => {
      for (const name of [
         'worldChanges',
         'worldDeletes',
      ]) {
         expect(WRITE_PERMISSIONS[name], name).toBeDefined();
      }
      expect(GATES.allowPackDeletion.type).toBe('boolean');
      expect(GATES.allowPackDeletion.default).toBe(false);
   });

   for (const [name, risky] of Object.entries(RISKY)) {
      const needed = risky.permission ?? risky.gate;
      it(`${name} is denied naming ${needed} while it is closed, and changes nothing`, async () => {
         gates = closed(risky);
         const error = await outcome(() => risky.run(false));
         expect(error?.code).toBe(GATE_DENIED);
         expect(error.message).toContain(needed);
         expect(world.byUuid.has(actor.uuid)).toBe(true);
         expect(actor.update).not.toHaveBeenCalled();
         expect(foundry.documents.modifyBatch).not.toHaveBeenCalled();
         expect(pack.deleteCompendium).not.toHaveBeenCalled();
      });

      it(`${name} previews with a dry run while it is closed, calling no write API`, async () => {
         gates = risky.permission === undefined ? {} : { ...DENY_ALL };
         expect(await outcome(() => risky.run(true))).toBeNull();
         expect(world.byUuid.has(actor.uuid)).toBe(true);
         expect(actor.update).not.toHaveBeenCalled();
         expect(actor.delete).not.toHaveBeenCalled();
         expect(world.classes.Actor.deleteDocuments).not.toHaveBeenCalled();
         expect(foundry.documents.modifyBatch).not.toHaveBeenCalled();
         expect(world.calls.filter((call) => /create|update|delete|modify/i.test(call))).toEqual([]);
         expect(pack.deleteCompendium).not.toHaveBeenCalled();
      });

      it(`${name} runs once ${needed} is open`, async () => {
         gates = opened(risky);
         expect(await outcome(() => risky.run(false))).toBeNull();
      });

      if (risky.permission !== undefined) {
         it(`${name} is refused while ${needed} is ask and the caller has no approval to ask with`, async () => {
            gates = { [risky.permission]: 'ask' };
            const error = await outcome(() => risky.run(false));
            expect(error?.code).toBe(GATE_DENIED);
            expect(error.message).toContain('cannot ask');
            expect(world.byUuid.has(actor.uuid)).toBe(true);
            expect(actor.update).not.toHaveBeenCalled();
         });
      }
   }

   it('keeps the delete permission and the change permission apart', async () => {
      gates = { worldDeletes: 'deny' };
      expect(await outcome(() => RISKY.replace_document.run(false))).toBeNull();
      gates = {
         worldDeletes: 'allow',
         worldChanges: 'deny',
      };
      expect((await outcome(() => RISKY.replace_document.run(false)))?.code).toBe(GATE_DENIED);
      expect(await outcome(() => RISKY.delete_documents.run(false))).toBeNull();
   });

   it(
      'a plugin tool whose handler deletes is denied naming worldDeletes while it is deny, though its module is ' +
         'listed',
      async () => {
         gates.allowedPluginModules = 'mock-plugin';
         gates.worldDeletes = 'deny';
         /** @type {ReturnType<typeof createScriptRegistry>} A registry holding only the plugin tool. */
         const registry = createScriptRegistry({ log: () => undefined });
         expect(
            registry.register(
               script('mock-plugin__wipe', {
                  moduleId: 'mock-plugin',
                  mutates: true,
                  inputSchema: {
                     type: 'object',
                     properties: {},
                  },
               }),
               (args, ctx) => ctx.core.deleteDocuments({ uuids: [actor.uuid] }),
               'plugin',
            ).ok,
         ).toBe(true);
         const error = await outcome(() => createCallTool({ registry })({ name: 'mock-plugin__wipe' }));
         expect(error?.code).toBe(GATE_DENIED);
         expect(error.message).toContain('worldDeletes');
         expect(world.byUuid.has(actor.uuid)).toBe(true);
         expect(actor.update).not.toHaveBeenCalled();
         expect(foundry.documents.modifyBatch).not.toHaveBeenCalled();
      },
   );

   it('does not gate a batch that deletes nothing', async () => {
      expect(
         await outcome(() => batchDocuments({
            updates: [{
               uuid: actor.uuid,
               patches: [{
                  path: 'name',
                  value: 'MOCK_x',
               }],
            }],
         })),
      ).toBeNull();
   });
});

describe('every risky script is gated', () => {
   /** @type {RegExp} Verbs that name an irreversible operation or the running of arbitrary code. */
   const RISKY_VERB = /delete|replace|remove|destroy|purge|wipe|execute/;

   it('has an enforcement check or a declared gate for each mutating script with a risky verb', () => {
      /** @type {object[]} Scripts that mutate and carry a risky verb, or may delete as one of several operations. */
      const needed = shippedScripts().filter(
         (definition) =>
            definition.mutates === true && (RISKY_VERB.test(definition.name) || definition.name === 'batch'),
      );
      expect(needed.length).toBeGreaterThan(0);
      for (const definition of needed) {
         if (Object.hasOwn(RISKY, definition.name)) {
            const risky = RISKY[definition.name];
            if (risky.permission === undefined) {
               expect(GATES, definition.name).toHaveProperty(risky.gate);
            } else {
               expect(WRITE_PERMISSIONS, definition.name).toHaveProperty(risky.permission);
            }
         } else {
            expect(
               Object.hasOwn(GATES, definition.gate ?? ''),
               `${definition.name} needs a closed-gate denial test in RISKY or a declared gate`,
            ).toBe(true);
         }
      }
   });

   it('gates execute_macro behind allowMacroExecution', () => {
      expect(executeMacroDefinition.gate).toBe('allowMacroExecution');
   });
});

describe('op replace and op delete on embedded collections are changes and deletes', () => {
   /** @type {object} An item of the actor. */
   let sword;

   /**
    * Add an item and an effect to the actor, and an effect to the item.
    * @returns {void}
    */
   function fill() {
      sword = world.addChild(actor, 'Item', {
         name: 'MOCK_sword',
         type: 'weapon',
      });
      world.addChild(actor, 'ActiveEffect', { name: 'MOCK_glow' });
      world.addChild(sword, 'ActiveEffect', { name: 'MOCK_edge' });
   }

   /**
    * The patches that remove or replace an embedded collection of an item, with the permissions each needs.
    * @returns {Array<{ patch: object, needs: string[] }>} A patch for each form, with the permissions it needs.
    */
   function cases() {
      /** @type {Array<{ patch: object, needs: string[] }>} The cases built so far. */
      const built = [];
      for (const collection of Object.values(world.classes.Item.metadata.embedded)) {
         built.push(
            {
               patch: {
                  path: `items.${sword.id}.${collection}`,
                  op: 'replace',
                  value: [],
               },
               needs: [
                  'worldChanges',
                  'worldDeletes',
               ],
            },
            {
               patch: {
                  path: `items.${sword.id}.${collection}`,
                  op: 'delete',
               },
               needs: [
                  'worldChanges',
                  'worldDeletes',
               ],
            },
         );
      }
      return built;
   }

   /**
    * The tools that take patches, each as a name and a runner.
    * @type {Array<[string, (patch: object, dryRun: boolean) => Promise<unknown>]>}
    */
   const TOOLS = [
      [
         'update_documents',
         (patch, dryRun) => updateDocuments({
            updates: [{
               uuid: actor.uuid,
               patches: [patch],
            }],
            dryRun,
         }),
      ],
      [
         'batch',
         (patch, dryRun) => batchDocuments({
            updates: [{
               uuid: actor.uuid,
               patches: [patch],
            }],
            dryRun,
         }),
      ],
   ];

   /**
    * Assert that no write API was called.
    * @returns {void}
    */
   function expectNoWrites() {
      expect(actor.update).not.toHaveBeenCalled();
      expect(actor.updateEmbeddedDocuments).not.toHaveBeenCalled();
      expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
      expect(foundry.documents.modifyBatch).not.toHaveBeenCalled();
   }

   it('covers every embedded collection of the item', () => {
      fill();
      expect(cases().length).toBe(2);
   });

   for (const [tool, run] of TOOLS) {
      it(`${tool} denies each form while the delete permission is deny, and writes nothing`, async () => {
         fill();
         gates = { worldDeletes: 'deny' };
         for (const { patch } of cases()) {
            const error = await outcome(() => run(patch, false));
            expect(error?.code, `${tool} ${patch.path}`).toBe(GATE_DENIED);
            expectNoWrites();
         }
      });

      it(`${tool} denies a form while any one of its permissions is deny or ask`, async () => {
         fill();
         for (const { patch, needs } of cases()) {
            for (const limited of needs) {
               for (const [value, text] of [
                  [
                     'deny',
                     limited,
                  ],
                  [
                     'ask',
                     'cannot ask',
                  ],
               ]) {
                  gates = { [limited]: value };
                  const error = await outcome(() => run(patch, false));
                  expect(error?.code, `${tool} ${patch.path} with ${limited} ${value}`).toBe(GATE_DENIED);
                  expect(error.message).toContain(text);
                  expectNoWrites();
               }
            }
         }
      });

      it(`${tool} previews each form with every permission deny, and writes nothing`, async () => {
         fill();
         gates = { ...DENY_ALL };
         for (const { patch } of cases()) {
            expect(await outcome(() => run(patch, true)), `${tool} ${patch.path}`).toBeNull();
            expectNoWrites();
         }
      });

      it(`${tool} runs each form once its permissions are allow`, async () => {
         fill();
         for (const { patch, needs } of cases()) {
            gates = Object.fromEntries(needs.map((name) => [name, 'allow']));
            expect(await outcome(() => run(patch, false)), `${tool} ${patch.path}`).toBeNull();
         }
      });
   }

   it('refuses every operator-prefixed collection key as an operator, with every permission allow', async () => {
      fill();
      gates = {};
      for (const collection of Object.values(world.classes.Actor.metadata.embedded)) {
         for (const patch of [
            {
               path: `==${collection}`,
               value: [],
            },
            {
               path: `-=${collection}`,
               value: null,
            },
            {
               path: `-=${collection}.${sword.id}`,
               value: null,
            },
         ]) {
            for (const [, run] of TOOLS) {
               const error = await outcome(() => run(patch, false));
               expect(error?.code, patch.path).toBe('PATH_OPERATOR');
               expectNoWrites();
            }
         }
      }
   });

   it('leaves plain field ops ungated and refuses an op on a collection or an embedded document', async () => {
      fill();
      for (const patch of [
         {
            path: 'system.hp',
            op: 'delete',
         },
         {
            path: 'system.attributes',
            op: 'replace',
            value: { a: 1 },
         },
         {
            path: `items.${sword.id}.system.damage`,
            op: 'delete',
         },
      ]) {
         expect(await outcome(() => TOOLS[0][1](patch, false)), patch.path).toBeNull();
      }
      for (const patch of [
         {
            path: 'items',
            op: 'delete',
         },
         {
            path: 'items',
            op: 'replace',
            value: [],
         },
         {
            path: `items.${sword.id}`,
            op: 'delete',
         },
         {
            path: `items.${sword.id}`,
            op: 'replace',
            value: {},
         },
      ]) {
         const error = await outcome(() => TOOLS[0][1](patch, false));
         expect(error?.code, patch.path).toBe('PATH_INVALID');
      }
   });
});

describe('a replace that drops embedded documents is also a delete', () => {
   /** @type {object} An item of the actor, with an effect of its own. */
   let sword;

   beforeEach(() => {
      sword = world.addChild(actor, 'Item', {
         name: 'MOCK_sword',
         type: 'weapon',
      });
      world.addChild(actor, 'ActiveEffect', { name: 'MOCK_glow' });
      world.addChild(sword, 'ActiveEffect', { name: 'MOCK_edge' });
   });

   /**
    * Replace the actor with data that omits the embedded collections.
    * @param {boolean} [dryRun] - Whether to only preview.
    * @returns {Promise<object>} The acknowledgement.
    */
   function replaceWithoutChildren(dryRun = false) {
      return replaceDocument({
         uuid: actor.uuid,
         data: {
            name: 'MOCK_replaced',
            type: 'npc',
         },
         dryRun,
      });
   }

   it('needs worldDeletes as well as worldChanges, and writes nothing without it', async () => {
      gates = { worldDeletes: 'deny' };
      const error = await outcome(() => replaceWithoutChildren());
      expect(error?.code).toBe(GATE_DENIED);
      expect(error.message).toContain('worldDeletes');
      expect(actor.update).not.toHaveBeenCalled();
   });

   it('needs worldChanges as well as worldDeletes', async () => {
      gates = { worldChanges: 'deny' };
      const error = await outcome(() => replaceWithoutChildren());
      expect(error?.code).toBe(GATE_DENIED);
      expect(error.message).toContain('worldChanges');
      expect(actor.update).not.toHaveBeenCalled();
   });

   it('runs once both permissions are allow', async () => {
      gates = {};
      await replaceWithoutChildren();
      expect(actor.update).toHaveBeenCalledTimes(1);
   });

   it('reports the dropped documents on a dry run, nested ones included, with every permission deny', async () => {
      gates = { ...DENY_ALL };
      const row = await replaceWithoutChildren(true);
      expect(row).toMatchObject({
         dryRun: true,
         dropped: 3,
      });
      expect(actor.update).not.toHaveBeenCalled();
      expect(foundry.documents.modifyBatch).not.toHaveBeenCalled();
   });

   it('needs no delete permission when every embedded document is kept', async () => {
      gates = { worldDeletes: 'deny' };
      const row = await replaceDocument({
         uuid: actor.uuid,
         data: {
            name: 'MOCK_replaced',
            type: 'npc',
            items: [{
               _id: sword.id,
               name: 'MOCK_sword',
               type: 'weapon',
               effects: [{
                  _id: [...sword.getEmbeddedCollection('ActiveEffect').values()][0].id,
                  name: 'MOCK_edge',
               }],
            }],
            effects: [{
               _id: [...actor.getEmbeddedCollection('ActiveEffect').values()][0].id,
               name: 'MOCK_glow',
            }],
         },
      });
      expect(row.dropped).toBeUndefined();
      expect(actor.update).toHaveBeenCalledTimes(1);
   });

   it('counts a dropped effect of a kept item', async () => {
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
            effects: [{
               _id: [...actor.getEmbeddedCollection('ActiveEffect').values()][0].id,
               name: 'MOCK_glow',
            }],
         },
         dryRun: true,
      });
      expect(row.dropped).toBe(1);
   });
});
