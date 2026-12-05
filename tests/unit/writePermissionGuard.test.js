import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GATE_DENIED } from '$shared/protocol.js';
import { WRITE_PERMISSIONS } from '$shared/writePermissions.js';
import { createGrantStore } from '~/bridge/approvals/grants.js';
import { createCallApproval } from '~/bridge/approvals/callApproval.js';
import { restoreBackup } from '~/bridge/backup/restoreBackup.js';
import { batchDocuments } from '~/bridge/scripts/writeBatch.js';
import { replaceDocument } from '~/bridge/scripts/writeReplace.js';
import { createDocuments, deleteDocuments, updateDocuments } from '~/bridge/scripts/writes.js';
import { installWriteWorld } from './mockWriteWorld.js';
import { settingsGetter } from './writePermissionsFixture.js';

/**
 * The approval service the restore reaches through the module singleton; the tests fill it with a fake.
 * @type {{ service: { request?: Function, grants?: object } }}
 */
const shared = vi.hoisted(() => ({ service: {} }));

vi.mock('~/bridge/approvals/approvalService.js', () => ({ approvalService: shared.service }));

/** @type {string} The connection key of the asking session. */
const CONNECTION = 'A'.repeat(22);

/** @type {string} The request id of the fake restore invocation. */
const REQUEST_ID = 'MOCKREQUEST00001';

/** @type {Record<string, string>} Every write permission set to deny. */
const DENY_ALL = Object.fromEntries(Object.keys(WRITE_PERMISSIONS).map((name) => [name, 'deny']));

/** @type {Record<string, string>} Every write permission set to ask. */
const ASK_ALL = Object.fromEntries(Object.keys(WRITE_PERMISSIONS).map((name) => [name, 'ask']));

/** @type {ReturnType<typeof installWriteWorld>} The mocked world. */
let world;

/** @type {Record<string, unknown>} Stored setting values keyed by setting name. */
let stored;

/** @type {import('vitest').Mock} The fake approval service's request; it records each request. */
let request;

/** @type {{ request: import('vitest').Mock, grants: object }} The fake approval service. */
let service;

/** @type {object} The call approval the write tools receive. */
let approval;

/** @type {object} A live actor with an item that holds an effect. */
let actor;

/** @type {object} The item of the actor. */
let sword;

/** @type {object} A live world scene. */
let scene;

/** @type {object} A token of the scene, the map child the map cases write. */
let token;

/**
 * Install a fresh approval service whose request answers with the given answer.
 * @param {import('~/bridge/approvals/callApproval.js').ApprovalAnswer | (() => Promise<object>)} answer - The answer
 * to give, or a function that runs when the GM is asked and then answers.
 * @returns {void}
 */
function answerWith(answer) {
   request = vi.fn(typeof answer === 'function' ? answer : async () => answer);
   service = {
      request,
      grants: createGrantStore({ now: () => 1000 }),
   };
   shared.service.request = request;
   shared.service.grants = service.grants;
   approval = createCallApproval({
      connection: CONNECTION,
      service,
   });
}

beforeEach(() => {
   world = installWriteWorld(vi.fn, {
      userId: 'MOCKGM0000000001',
      documentTypes: {
         Actor: [
            'npc',
            'character',
         ],
      },
   });
   stored = {};
   globalThis.game.settings.get = (module, key) => settingsGetter(stored)(module, key);
   answerWith({
      answer: 'once',
      route: 'window',
   });
   actor = world.add('Actor', {
      name: 'MOCK_actor',
      type: 'npc',
   });
   sword = world.addChild(actor, 'Item', {
      name: 'MOCK_sword',
      type: 'weapon',
   });
   world.addChild(sword, 'ActiveEffect', { name: 'MOCK_edge' });
   scene = world.add('Scene', { name: 'MOCK_scene' });
   token = world.addChild(scene, 'Token', { name: 'MOCK_token' });
});

afterEach(() => {
   vi.restoreAllMocks();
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
 * @param {() => Promise<unknown>} call - The call to run.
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

/**
 * Build the update of one document.
 * @param {object} document - The mock document to update.
 * @param {object[]} patches - The patches to apply.
 * @returns {{ uuid: string, patches: object[] }} The update entry.
 */
function update(document, patches) {
   return {
      uuid: document.uuid,
      patches,
   };
}

/**
 * Build the rename of a document, a plain change.
 * @param {object} document - The mock document to rename.
 * @returns {{ uuid: string, patches: object[] }} The update entry.
 */
function rename(document) {
   return update(document, [{
      path: 'name',
      value: 'MOCK_renamed',
   }]);
}

/**
 * Build the update that deletes the effects of the sword, which removes an embedded document.
 * @returns {{ uuid: string, patches: object[] }} The update entry.
 */
function removeEffects() {
   return update(actor, [{
      path: `items.${sword.id}.effects`,
      op: 'delete',
   }]);
}

describe('a write that needs the GM asks first and writes only after approve this request', () => {
   it('asks for a world change, passes the reason through and writes once approved', async () => {
      stored.worldChanges = 'ask';
      await updateDocuments({
         updates: [rename(actor)],
         reason: 'rename for the session',
         approval,
      });
      expect(request).toHaveBeenCalledTimes(1);
      const asked = request.mock.calls[0][0];
      expect(asked.keys).toEqual(['world.change']);
      expect(asked.reason).toBe('rename for the session');
      expect(asked.rows).toHaveLength(1);
      expect(asked.rows[0]).toMatchObject({
         area: 'world',
         action: 'change',
         count: 1,
         types: ['Actor'],
      });
      expect(actor.update).toHaveBeenCalledTimes(1);
   });

   it('writes nothing when the GM denies', async () => {
      stored.worldChanges = 'ask';
      answerWith({
         answer: 'deny',
         cause: 'denied',
         route: 'window',
      });
      const error = await outcome(() => updateDocuments({
         updates: [rename(actor)],
         approval,
      }));
      expect(error?.code).toBe('APPROVAL_DENIED');
      expect(actor.update).not.toHaveBeenCalled();
   });

   it('refuses an ask with no approval to ask through, and writes nothing', async () => {
      stored.worldChanges = 'ask';
      const error = await outcome(() => updateDocuments({ updates: [rename(actor)] }));
      expect(error?.code).toBe(GATE_DENIED);
      expect(error.message).toContain('cannot ask');
      expect(actor.update).not.toHaveBeenCalled();
   });

   it('refuses a change under deny naming the setting, without a request and without a change', async () => {
      stored.worldChanges = 'deny';
      const error = await outcome(() => updateDocuments({
         updates: [rename(actor)],
         approval,
      }));
      expect(error?.code).toBe(GATE_DENIED);
      expect(error.message).toContain('worldChanges');
      expect(request).not.toHaveBeenCalled();
      expect(actor.update).not.toHaveBeenCalled();
   });
});

describe('a dry run never asks and is never refused', () => {
   /**
    * The previews, one per tool.
    * @type {Array<[string, () => Promise<unknown>]>}
    */
   const PREVIEWS = [
      [
         'update_documents',
         () => updateDocuments({
            updates: [rename(actor)],
            dryRun: true,
            approval,
         }),
      ],
      [
         'delete_documents',
         () => deleteDocuments({
            uuids: [actor.uuid],
            dryRun: true,
            approval,
         }),
      ],
      [
         'replace_document',
         () => replaceDocument({
            uuid: actor.uuid,
            data: {
               name: 'MOCK_replaced',
               type: 'npc',
            },
            dryRun: true,
            approval,
         }),
      ],
      [
         'batch',
         () => batchDocuments({
            updates: [rename(actor)],
            deletes: [token.uuid],
            dryRun: true,
            approval,
         }),
      ],
   ];

   for (const [label, values] of [
      [
         'deny',
         DENY_ALL,
      ],
      [
         'ask',
         ASK_ALL,
      ],
   ]) {
      for (const [tool, preview] of PREVIEWS) {
         it(`${tool} previews with every permission at ${label}, with no request`, async () => {
            Object.assign(stored, values);
            expect(await outcome(preview)).toBeNull();
            expect(request).not.toHaveBeenCalled();
            expect(world.calls.filter((call) => /create|update|delete|modify/i.test(call))).toEqual([]);
         });
      }
   }
});

describe('what a write asks for', () => {
   it('asks for a change and a delete when an update removes embedded documents', async () => {
      Object.assign(stored, ASK_ALL);
      await updateDocuments({
         updates: [removeEffects()],
         approval,
      });
      expect(request.mock.calls[0][0].keys).toEqual([
         'world.change',
         'world.delete',
      ]);
   });

   it('asks for a change and a delete when a replace drops embedded documents', async () => {
      Object.assign(stored, ASK_ALL);
      await replaceDocument({
         uuid: actor.uuid,
         data: {
            name: 'MOCK_replaced',
            type: 'npc',
         },
         approval,
      });
      expect(request.mock.calls[0][0].keys).toEqual([
         'world.change',
         'world.delete',
      ]);
   });

   it('asks for a map delete naming the scene when a map child of a world scene is deleted', async () => {
      stored.mapDeletes = 'ask';
      await deleteDocuments({
         uuids: [token.uuid],
         approval,
      });
      const asked = request.mock.calls[0][0];
      expect(asked.keys).toEqual(['maps.delete']);
      expect(asked.rows[0].containers).toEqual(['MOCK_scene']);
   });

   it('asks for a compendium change when a document of a pack is updated', async () => {
      stored.compendiumChanges = 'ask';
      const packed = world.add('Actor', { name: 'MOCK_packed' }, { pack: 'world.actors' });
      await updateDocuments({
         updates: [rename(packed)],
         approval,
      });
      expect(request.mock.calls[0][0].keys).toEqual(['compendiums.change']);
   });

   it('never asks for a create, a scene parent or a pack included', async () => {
      world = installWriteWorld(vi.fn, { packs: { 'world.items': { documentName: 'Item' } } });
      globalThis.game.settings.get = (module, key) => settingsGetter(stored)(module, key);
      Object.assign(stored, ASK_ALL);
      const parent = world.add('Scene', { name: 'MOCK_parent_scene' });
      await createDocuments({
         documentName: 'Token',
         data: [{ name: 'MOCK_new_token' }],
         parentUuid: parent.uuid,
      });
      await createDocuments({
         documentName: 'Item',
         data: [{ name: 'MOCK_new_item' }],
         pack: 'world.items',
      });
      expect(request).not.toHaveBeenCalled();
   });

   it('asks once for a batch that updates and deletes in two areas', async () => {
      Object.assign(stored, ASK_ALL);
      await batchDocuments({
         updates: [rename(actor)],
         deletes: [token.uuid],
         approval,
      });
      expect(request).toHaveBeenCalledTimes(1);
      expect(request.mock.calls[0][0].keys).toEqual([
         'maps.delete',
         'world.change',
      ]);
   });
});

describe('the plan is checked again after the GM answers', () => {
   it('refuses a replace that starts dropping an embedded document added while the GM was asked', async () => {
      stored.worldChanges = 'ask';
      stored.worldDeletes = 'ask';
      /** @type {object} The actor this test replaces: it holds no embedded document when the GM is first asked. */
      const bare = world.add('Actor', {
         name: 'MOCK_bare',
         type: 'npc',
      });
      answerWith(async () => {
         world.addChild(bare, 'Item', {
            name: 'MOCK_late_item',
            type: 'weapon',
         });
         return {
            answer: 'once',
            route: 'window',
         };
      });
      // The first plan drops nothing, so it asks only for the change; the re-plan also drops the new item.
      const error = await outcome(() => replaceDocument({
         uuid: bare.uuid,
         data: {
            name: 'MOCK_replaced',
            type: 'npc',
         },
         approval,
      }));
      expect(error?.code).toBe('APPROVAL_STALE');
      expect(bare.update).not.toHaveBeenCalled();
   });

   it('refuses a delete whose target was deleted while the GM was asked, and keeps the other document', async () => {
      stored.worldDeletes = 'ask';
      const other = world.add('Actor', {
         name: 'MOCK_other',
         type: 'npc',
      });
      answerWith(async () => {
         world.byUuid.delete(other.uuid);
         return {
            answer: 'once',
            route: 'window',
         };
      });
      const error = await outcome(() => deleteDocuments({
         uuids: [
            actor.uuid,
            other.uuid,
         ],
         approval,
      }));
      expect(error?.code).toBe('DOC_NOT_FOUND');
      expect(world.byUuid.has(actor.uuid)).toBe(true);
      expect(world.classes.Actor.deleteDocuments).not.toHaveBeenCalled();
   });
});

describe('the reason', () => {
   it('is refused over 500 characters before anything resolves', async () => {
      const original = globalThis.fromUuid;
      globalThis.fromUuid = vi.fn(original);
      for (const call of [
         () => updateDocuments({
            updates: [rename(actor)],
            reason: 'x'.repeat(501),
         }),
         () => deleteDocuments({
            uuids: [actor.uuid],
            reason: 'x'.repeat(501),
         }),
         () => replaceDocument({
            uuid: actor.uuid,
            data: { name: 'MOCK_x' },
            reason: 'x'.repeat(501),
         }),
         () => batchDocuments({
            updates: [rename(actor)],
            reason: 'x'.repeat(501),
         }),
      ]) {
         expect((await outcome(call))?.code).toBe('ARGS_INVALID');
      }
      expect(globalThis.fromUuid).not.toHaveBeenCalled();
   });
});

describe('restoreBackup asks once per area and action', () => {
   /** @type {TextEncoder} Encodes the piece text as UTF-8 bytes. */
   const encoder = new TextEncoder();

   /**
    * Build the ownership a backup keeps on a document.
    * @returns {Record<string, number>} A fresh ownership object.
    */
   function ownershipOf() {
      return {
         default: 0,
         MOCKGM0000000001: 3,
      };
   }

   /**
    * Add a live actor with the ownership a backup of it would carry.
    * @param {string} id - The document id.
    * @returns {object} The live actor.
    */
   function addActor(id) {
      return world.add('Actor', {
         _id: id,
         name: `MOCK_live_${id}`,
         type: 'npc',
         ownership: ownershipOf(),
      });
   }

   /**
    * Build the backup line that restores one actor.
    * @param {string} id - The document id of the actor to restore.
    * @returns {Record<string, unknown>} The backup line.
    */
   function actorLine(id) {
      return {
         uuid: `Actor.${id}`,
         documentName: 'Actor',
         data: {
            _id: id,
            name: `MOCK_${id}`,
            type: 'npc',
            ownership: ownershipOf(),
         },
      };
   }

   /**
    * Restore the given lines through a fake invocation.
    * @param {Record<string, unknown>[]} lines - The backup lines.
    * @param {object} [params] - Parameters that replace the defaults.
    * @returns {Promise<import('~/bridge/backup/restoreBackup.js').RestoreResult>} The result.
    */
   function restoreLines(lines, params = {}) {
      /** @type {Uint8Array[]} The piece data, one line per piece. */
      const datas = lines.map((line) => encoder.encode(`${JSON.stringify(line)}\n`));
      /** @type {number} The next piece to hand out. */
      let index = 0;
      /** @type {object} The fake receiver. */
      const receiver = {
         next: vi.fn(async () => {
            const seq = index;
            index += 1;
            if (seq < datas.length) {
               return {
                  seq,
                  data: datas[seq],
                  ack: () => undefined,
               };
            }
            return {
               seq,
               end: true,
               pieces: datas.length,
               bytes: datas.reduce((total, data) => total + data.byteLength, 0),
               ack: () => undefined,
            };
         }),
         close: vi.fn(),
      };
      return restoreBackup({
         header: {
            wiretapBackup: 1,
            created: '2026-11-21T00:00:00.000Z',
            worldId: 'MOCKWORLD',
            foundryVersion: '14.364',
            systemId: 'mocksystem',
            systemVersion: '1.0.0',
            note: '',
            documents: 0,
            bytes: 2048,
         },
         timeoutMs: 120_000,
         ...params,
      }, {
         requestId: REQUEST_ID,
         pieces: { receive: vi.fn(() => receiver) },
         connection: CONNECTION,
         signal: new AbortController().signal,
         hold: {
            begin: vi.fn(),
            end: vi.fn(),
         },
      });
   }

   it('asks once for two replaced documents of one area and action, and replaces both', async () => {
      stored.worldChanges = 'ask';
      addActor('MOCKACTOR0000001');
      addActor('MOCKACTOR0000002');
      const result = await restoreLines(
         [
            actorLine('MOCKACTOR0000001'),
            actorLine('MOCKACTOR0000002'),
         ],
         { reason: 'put the party back' },
      );
      expect(result.replaced).toBe(2);
      expect(request).toHaveBeenCalledTimes(1);
      expect(request.mock.calls[0][0].keys).toEqual(['world.change']);
      expect(request.mock.calls[0][0].reason).toBe('put the party back');
      expect(world.calls.filter((call) => call === 'Actor.update')).toHaveLength(2);
   });

   it('never asks on a dry run', async () => {
      Object.assign(stored, ASK_ALL);
      addActor('MOCKACTOR0000001');
      const result = await restoreLines([actorLine('MOCKACTOR0000001')], { dryRun: true });
      expect(result.failed).toBe(0);
      expect(request).not.toHaveBeenCalled();
   });

   it('fails each line the GM denied, and asks only once', async () => {
      stored.worldChanges = 'ask';
      answerWith({
         answer: 'deny',
         cause: 'denied',
         route: 'window',
      });
      addActor('MOCKACTOR0000001');
      addActor('MOCKACTOR0000002');
      const result = await restoreLines([
         actorLine('MOCKACTOR0000001'),
         actorLine('MOCKACTOR0000002'),
      ]);
      expect(result.failed).toBe(2);
      expect(result.replaced).toBe(0);
      expect(result.rows.map((row) => row[2])).toEqual([
         'APPROVAL_DENIED: The GM denied this write; nothing was written.',
         'APPROVAL_DENIED: The GM denied this write; nothing was written.',
      ]);
      expect(request).toHaveBeenCalledTimes(1);
      expect(world.calls.filter((call) => call === 'Actor.update')).toEqual([]);
   });

   it('refuses a reason over 500 characters before any line is read', async () => {
      const error = await outcome(() => restoreLines([actorLine('MOCKACTOR0000001')], { reason: 'x'.repeat(501) }));
      expect(error?.code).toBe('ARGS_INVALID');
   });
});
