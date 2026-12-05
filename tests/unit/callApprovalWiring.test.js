import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { BRIDGE_CANCEL, BRIDGE_INVOKE, BRIDGE_REPLY_WAIT, OP_CALL_TOOL } from '$shared/protocol.js';
import { sha256Hex } from '$shared/skills.js';
import { createGrantStore } from '~/bridge/approvals/grants.js';
import { restoreBackup } from '~/bridge/backup/restoreBackup.js';
import { initFoundryBridge } from '~/bridge/foundryBridge.js';
import { createReplyHold } from '~/bridge/replyHold.js';
import { createRunAgentScript } from '~/bridge/scripts/agentScript.js';
import { createCallTool } from '~/bridge/scripts/callTool.js';
import { createScriptRegistry } from '~/bridge/scripts/registry.js';
import { installWriteWorld } from './mockWriteWorld.js';
import { script } from './scriptFixtures.js';
import { settingsGetter } from './writePermissionsFixture.js';

/**
 * The approval service every call reaches through the module singleton; each test fills it with a fake.
 * @type {{ service: { request?: Function, grants?: object } }}
 */
const shared = vi.hoisted(() => ({ service: {} }));

vi.mock('~/bridge/approvals/approvalService.js', () => ({
   approvalService: shared.service,
   setApprovalSocket: () => {},
}));

/** @type {string} A valid connection key: 22 base64url characters. */
const KEY = 'A'.repeat(22);

/** @type {ReturnType<typeof installWriteWorld>} The mocked world. */
let world;

/** @type {Record<string, unknown>} Stored setting values keyed by setting name. */
let stored;

/** @type {import('vitest').Mock} The fake approval service's request. */
let request;

/** @type {object[]} Three live actors the scripts write to. */
let actors;

/**
 * Install a fresh approval service whose request runs the given function.
 * @param {(asked: object) => Promise<object>} [answer] - Answers a request (default: approve this request).
 * @returns {void}
 */
function answerWith(answer = async () => ({ answer: 'once' })) {
   request = vi.fn(answer);
   shared.service.request = request;
   shared.service.grants = createGrantStore({ now: () => 1000 });
}

/**
 * Build a fake socket that records its emits, answers each wait request and fires its listeners.
 * @returns {object} The socket with `emitted` and `fire`.
 */
function makeSocket() {
   /** @type {Record<string, Function[]>} The listeners by event. */
   const handlers = {};
   /** @type {{ event: string, payload: object }[]} What the client emitted. */
   const emitted = [];
   return {
      connected: true,
      emitted,
      on(event, fn) {
         (handlers[event] ??= []).push(fn);
      },
      emit(event, payload, ack) {
         emitted.push({
            event,
            payload,
         });
         if (typeof ack === 'function') {
            ack({ ok: true });
         }
      },
      fire: (event, ...args) => Promise.all((handlers[event] ?? []).map((fn) => fn(...args))),
   };
}

/**
 * Build the rename of an actor.
 * @param {object} actor - The mock actor.
 * @returns {{ uuid: string, patches: object[] }} The update entry.
 */
function rename(actor) {
   return {
      uuid: actor.uuid,
      patches: [{
         path: 'name',
         value: 'MOCK_renamed',
      }],
   };
}

/**
 * Let the pending promise chains run.
 * @returns {Promise<void>} Resolves once the microtasks have run.
 */
async function settle() {
   await vi.advanceTimersByTimeAsync(0);
}

/**
 * Wire a bridge to a fake socket and a registry that holds the given script.
 * @param {string} name - The tool name the script registers under.
 * @param {Function} handler - The code the script runs, called with the arguments and the context.
 * @param {object} [socket] - The fake socket to wire (default: a fresh one that accepts every wait request).
 * @returns {object} The socket.
 */
function wireScript(name, handler, socket = makeSocket()) {
   const registry = createScriptRegistry({ log: () => undefined });
   registry.register(
      script(name, {
         mutates: true,
         inputSchema: {
            type: 'object',
            properties: {},
         },
      }),
      handler,
   );
   initFoundryBridge(
      { onSocket: (listener) => listener(socket) },
      { scripts: registry },
   );
   return socket;
}

/**
 * Build the invocation a bridge would give a handler.
 * @param {object} socket - The fake socket the hold emits on.
 * @param {string} [connection] - The agent connection key the invocation carries.
 * @returns {object} The invocation, with a fresh abort signal and a hold on the given socket.
 */
function invocationOn(socket, connection = KEY) {
   return {
      requestId: 'r1',
      pieces: {},
      connection,
      signal: new AbortController().signal,
      hold: createReplyHold(socket, 'r1'),
   };
}

beforeEach(() => {
   vi.useFakeTimers();
   world = installWriteWorld(vi.fn, {
      userId: 'MOCKGM0000000001',
      documentTypes: { Actor: ['npc'] },
   });
   stored = {
      worldChanges: 'ask',
      worldDeletes: 'ask',
      allowAgentScripts: true,
   };
   globalThis.game.settings.get = (module, key) => settingsGetter(stored)(module, key);
   globalThis.game.user = {
      id: 'MOCKGM0000000001',
      name: 'Gamemaster',
      isGM: true,
   };
   globalThis.foundry.utils.AsyncFunction = (async function () {}).constructor;
   answerWith();
   actors = [
      'one',
      'two',
      'three',
   ].map((name) => world.add('Actor', {
      name: `MOCK_${name}`,
      type: 'npc',
   }));
});

afterEach(() => {
   vi.useRealTimers();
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

describe('one approval state per call', () => {
   it('covers later writes of the same area and action in one call', async () => {
      const registry = createScriptRegistry({ log: () => undefined });
      registry.register(
         script('writer', {
            mutates: true,
            inputSchema: {
               type: 'object',
               properties: {},
            },
         }),
         async (args, ctx) => {
            await ctx.core.updateDocuments({ updates: [rename(actors[0])] });
            await ctx.core.updateDocuments({ updates: [rename(actors[1])] });
            await ctx.core.deleteDocuments({ uuids: [actors[2].uuid] });
            await ctx.core.deleteDocuments({ uuids: [actors[1].uuid] });
            return 'done';
         },
      );
      const callTool = createCallTool({ registry });
      await expect(callTool(
         {
            name: 'writer',
            arguments: {},
         },
         invocationOn(makeSocket()),
      )).resolves.toBe('done');
      expect(request.mock.calls.map((call) => call[0].keys)).toEqual([
         ['world.change'],
         ['world.delete'],
      ]);
   });

   it('keeps a plugin from passing its own approval', async () => {
      const ownApproval = {
         uncovered: vi.fn(() => []),
         ask: vi.fn(),
      };
      const socket = wireScript('writer', async (args, ctx) => {
         await ctx.core.updateDocuments({
            updates: [rename(actors[0])],
            approval: ownApproval,
         });
         return 'done';
      });
      const ack = vi.fn();
      await socket.fire(
         BRIDGE_INVOKE,
         {
            op: OP_CALL_TOOL,
            params: {
               name: 'writer',
               arguments: {},
            },
            requestId: 'r1',
         },
         ack,
      );
      expect(ack.mock.calls[0][0]).toEqual({
         ok: true,
         result: 'done',
      });
      expect(request).toHaveBeenCalledTimes(1);
      expect(ownApproval.uncovered).not.toHaveBeenCalled();
      expect(ownApproval.ask).not.toHaveBeenCalled();
   });
});

describe('the connection key', () => {
   it('passes a valid key to the approval service and drops a malformed one', async () => {
      const socket = wireScript('writer', async (args, ctx) => {
         await ctx.core.updateDocuments({ updates: [rename(actors[0])] });
         return 'done';
      });
      for (const [requestId, connection] of [
         [
            'r1',
            KEY,
         ],
         [
            'r2',
            'bad key',
         ],
         [
            'r3',
            undefined,
         ],
      ]) {
         await socket.fire(
            BRIDGE_INVOKE,
            {
               op: OP_CALL_TOOL,
               params: {
                  name: 'writer',
                  arguments: {},
               },
               requestId,
               connection,
            },
            vi.fn(),
         );
      }
      expect(request.mock.calls.map((call) => call[0].connection)).toEqual([
         KEY,
         undefined,
         undefined,
      ]);
      expect(request.mock.calls.map((call) => call[0].requestId)).toEqual([
         'r1',
         'r2',
         'r3',
      ]);
   });
});

describe('bridge:cancel', () => {
   /**
    * Start a call that waits for the GM and never gets an answer until its request signal aborts.
    * @returns {{ socket: object, ack: import('vitest').Mock, seen: { signal?: AbortSignal } }} The socket, the ack of
    * the call and what the handler saw.
    */
   function startWaiting() {
      answerWith((asked) => new Promise((resolve) => {
         asked.signal.addEventListener('abort', () => resolve({
            answer: 'deny',
            cause: 'cancelled',
            route: 'window',
         }));
      }));
      /** @type {{ signal?: AbortSignal }} What the handler saw. */
      const seen = {};
      const socket = wireScript('writer', async (args, ctx) => {
         seen.signal = ctx.signal;
         await ctx.core.updateDocuments({ updates: [rename(actors[0])] });
         return 'done';
      });
      const ack = vi.fn();
      void socket.fire(
         BRIDGE_INVOKE,
         {
            op: OP_CALL_TOOL,
            params: {
               name: 'writer',
               arguments: {},
            },
            requestId: 'r1',
         },
         ack,
      );
      return {
         socket,
         ack,
         seen,
      };
   }

   it('aborts the invocation signal, the handler signal and the open approval request', async () => {
      const { socket, ack, seen } = startWaiting();
      await settle();
      expect(request).toHaveBeenCalledTimes(1);
      expect(seen.signal.aborted).toBe(false);
      await socket.fire(BRIDGE_CANCEL, { requestId: 'r1' });
      await settle();
      expect(request.mock.calls[0][0].signal.aborted).toBe(true);
      expect(seen.signal.aborted).toBe(true);
      expect(ack.mock.calls[0][0].ok).toBe(false);
      expect(ack.mock.calls[0][0].error.code).toBe('APPROVAL_DENIED');
   });

   it('aborts every invocation of the socket when it disconnects', async () => {
      const { socket, ack, seen } = startWaiting();
      await settle();
      await socket.fire('disconnect');
      await settle();
      expect(seen.signal.aborted).toBe(true);
      expect(ack.mock.calls[0][0].error.code).toBe('APPROVAL_DENIED');
   });

   it('changes nothing for an unknown requestId or a payload of another shape', async () => {
      const { socket, seen } = startWaiting();
      await settle();
      for (const payload of [
         { requestId: 'nope' },
         { requestId: 5 },
         {},
         null,
         'r1',
         undefined,
      ]) {
         await socket.fire(BRIDGE_CANCEL, payload);
      }
      await settle();
      expect(seen.signal.aborted).toBe(false);
      expect(request.mock.calls[0][0].signal.aborted).toBe(false);
   });
});

describe('the reply hold', () => {
   it('holds the sidecar reply while the GM is asked and ends the hold after the answer', async () => {
      answerWith(() => new Promise((resolve) => {
         setTimeout(() => resolve({ answer: 'once' }), 20000);
      }));
      const socket = wireScript('writer', async (args, ctx) => {
         await ctx.core.updateDocuments({ updates: [rename(actors[0])] });
         return 'done';
      });
      const ack = vi.fn();
      void socket.fire(
         BRIDGE_INVOKE,
         {
            op: OP_CALL_TOOL,
            params: {
               name: 'writer',
               arguments: {},
            },
            requestId: 'r1',
         },
         ack,
      );
      await vi.advanceTimersByTimeAsync(20000);
      expect(ack).toHaveBeenCalledTimes(1);
      expect(ack.mock.calls[0][0]).toEqual({
         ok: true,
         result: 'done',
      });
      const waits = socket.emitted
         .filter((entry) => entry.event === BRIDGE_REPLY_WAIT)
         .map((entry) => entry.payload);
      expect(waits[0]).toEqual({
         requestId: 'r1',
         waitMs: 30000,
      });
      expect(waits.slice(0, -1).every((wait) => wait.waitMs === 30000)).toBe(true);
      expect(waits.length).toBeGreaterThanOrEqual(3);
      expect(waits.at(-1)).toEqual({
         requestId: 'r1',
         waitMs: 8000 + 2000,
      });
      const count = waits.length;
      await vi.advanceTimersByTimeAsync(60000);
      expect(socket.emitted.filter((entry) => entry.event === BRIDGE_REPLY_WAIT)).toHaveLength(count);
   });
});

describe('a call the agent no longer waits for', () => {
   /**
    * Fire one `callTool` invoke of the given tool on the socket.
    * @param {object} socket - The wired fake socket.
    * @param {string} name - The tool to call.
    * @param {import('vitest').Mock} ack - Receives the reply.
    * @returns {Promise<unknown>} Settles when the invoke listener has replied.
    */
   function invoke(socket, name, ack) {
      return socket.fire(
         BRIDGE_INVOKE,
         {
            op: OP_CALL_TOOL,
            params: {
               name,
               arguments: {},
            },
            requestId: 'r1',
         },
         ack,
      );
   }

   it('denies the open approval and writes nothing once the sidecar refuses a renewal', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      answerWith((asked) => new Promise((resolve) => {
         asked.signal.addEventListener('abort', () => resolve({
            answer: 'deny',
            cause: 'cancelled',
            route: 'window',
         }));
      }));
      const socket = makeSocket();
      /** @type {Function} The fake socket's own emit, which accepts every wait request. */
      const accept = socket.emit;
      /** @type {boolean} Whether the fake sidecar has stopped waiting for the call. */
      let gone = false;
      socket.emit = (event, payload, ack) => {
         if (gone && event === BRIDGE_REPLY_WAIT) {
            ack({
               ok: false,
               error: {
                  code: 'OP_FAILED',
                  message: 'No call of this endpoint waits under that requestId.',
               },
            });
            return;
         }
         accept(event, payload, ack);
      };
      wireScript(
         'writer',
         async (args, ctx) => {
            await ctx.core.updateDocuments({ updates: [rename(actors[0])] });
            return 'done';
         },
         socket,
      );
      const ack = vi.fn();
      void invoke(socket, 'writer', ack);
      await settle();
      expect(request).toHaveBeenCalledTimes(1);
      expect(ack).not.toHaveBeenCalled();
      gone = true;
      await vi.advanceTimersByTimeAsync(10000);
      expect(ack).toHaveBeenCalledTimes(1);
      expect(ack.mock.calls[0][0].error.code).toBe('APPROVAL_DENIED');
      expect(world.calls).not.toContain('Actor.update');
   });

   it('writes nothing when the call is cancelled after the GM approved', async () => {
      /** @type {object} The wired socket, read by the approval once it exists. */
      let socket;
      answerWith(async () => {
         await socket.fire(BRIDGE_CANCEL, { requestId: 'r1' });
         return { answer: 'once' };
      });
      socket = wireScript('writer', async (args, ctx) => {
         await ctx.core.updateDocuments({ updates: [rename(actors[0])] });
         return 'done';
      });
      const ack = vi.fn();
      await invoke(socket, 'writer', ack);
      expect(request).toHaveBeenCalledTimes(1);
      expect(ack.mock.calls[0][0].error.code).toBe('APPROVAL_DENIED');
      expect(world.calls).not.toContain('Actor.update');
   });

   it('stops a later write of the same call in an Always allow area after a cancel', async () => {
      stored.worldDeletes = 'allow';
      /** @type {object} The wired socket, read by the handler once it exists. */
      let socket;
      /** @type {string[]} The codes the writes after the cancel threw. */
      const codes = [];
      socket = wireScript('writer', async (args, ctx) => {
         await ctx.core.updateDocuments({ updates: [rename(actors[0])] });
         await socket.fire(BRIDGE_CANCEL, { requestId: 'r1' });
         for (const write of [
            () => ctx.core.deleteDocuments({ uuids: [actors[1].uuid] }),
            () => ctx.core.createDocuments({
               documentName: 'Actor',
               data: [{
                  name: 'MOCK_created',
                  type: 'npc',
               }],
            }),
            () => ctx.core.replaceDocument({
               uuid: actors[2].uuid,
               data: {
                  name: 'MOCK_replaced',
                  type: 'npc',
               },
            }),
            () => ctx.core.batchDocuments({ updates: [rename(actors[2])] }),
         ]) {
            try {
               await write();
            } catch (error) {
               codes.push(error.code);
            }
         }
         return 'done';
      });
      await invoke(socket, 'writer', vi.fn());
      expect(request).toHaveBeenCalledTimes(1);
      // The one update is the rename before the cancel; the replace after it writes nothing.
      expect(world.calls.filter((call) => call === 'Actor.update')).toHaveLength(1);
      expect(codes).toEqual([
         'APPROVAL_DENIED',
         'APPROVAL_DENIED',
         'APPROVAL_DENIED',
         'APPROVAL_DENIED',
      ]);
      expect(world.calls).not.toContain('Actor.deleteDocuments');
      expect(world.calls).not.toContain('Actor.createDocuments');
      expect(world.calls).not.toContain('modifyBatch');
   });
});

describe('an agent-saved script', () => {
   it('writes through the same approval and the same hold', async () => {
      const code = [
         'await ctx.core.updateDocuments({',
         '   updates: [{ uuid: "' + actors[0].uuid + '", patches: [{ path: "name", value: "MOCK_saved" }] }],',
         '});',
         'await ctx.core.updateDocuments({',
         '   updates: [{ uuid: "' + actors[1].uuid + '", patches: [{ path: "name", value: "MOCK_saved" }] }],',
         '});',
         'return "saved";',
      ].join('\n');
      const run = createRunAgentScript({
         log: () => undefined,
         slots: { running: 0 },
      });
      const socket = makeSocket();
      const result = await run(
         {
            name: 'agent__writer',
            version: 1,
            sha256: sha256Hex(code),
            code,
            definition: script('agent__writer', {
               mutates: true,
               inputSchema: {
                  type: 'object',
                  properties: {},
               },
            }),
            args: {},
         },
         invocationOn(socket),
      );
      expect(result).toBe('saved');
      expect(request).toHaveBeenCalledTimes(1);
      expect(request.mock.calls[0][0].keys).toEqual(['world.change']);
      expect(request.mock.calls[0][0].connection).toBe(KEY);
      expect(socket.emitted.filter((entry) => entry.event === BRIDGE_REPLY_WAIT).length).toBeGreaterThanOrEqual(2);
   });
});

describe('restoreBackup', () => {
   /** @type {TextEncoder} Encodes the piece text as UTF-8 bytes. */
   const encoder = new TextEncoder();

   /**
    * Build the backup line that restores one actor.
    * @param {object} actor - The live actor to restore.
    * @returns {Record<string, unknown>} The backup line.
    */
   function lineOf(actor) {
      return {
         uuid: actor.uuid,
         documentName: 'Actor',
         data: {
            _id: actor.id,
            name: 'MOCK_restored',
            type: 'npc',
         },
      };
   }

   it('moves the restore deadline by the time the GM took', async () => {
      answerWith(() => new Promise((resolve) => {
         setTimeout(() => resolve({ answer: 'once' }), 60000);
      }));
      /** @type {Uint8Array[]} The piece data, one line per piece. */
      const datas = [
         actors[0],
         actors[1],
      ].map((actor) => encoder.encode(`${JSON.stringify(lineOf(actor))}\n`));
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
      const socket = makeSocket();
      const invocation = {
         ...invocationOn(socket),
         pieces: { receive: vi.fn(() => receiver) },
      };
      const pending = restoreBackup(
         {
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
            timeoutMs: 5000,
         },
         invocation,
      );
      await vi.advanceTimersByTimeAsync(60000);
      const result = await pending;
      expect(result.replaced).toBe(2);
      expect(result.failed).toBe(0);
      expect(request).toHaveBeenCalledTimes(1);
      const waits = socket.emitted.filter((entry) => entry.event === BRIDGE_REPLY_WAIT);
      expect(waits.at(-1).payload.waitMs).toBeGreaterThan(2000);
      expect(waits.at(-1).payload.waitMs).toBeLessThanOrEqual(5000 + 2000);
   });
it('stops at a cancel and names the documents already written', async () => {
      stored.worldChanges = 'allow';
      /** @type {Uint8Array[]} The piece data, one line per piece. */
      const datas = actors.map((actor) => encoder.encode(`${JSON.stringify(lineOf(actor))}\n`));
      /** @type {AbortController} The invocation's cancel. */
      const controller = new AbortController();
      /** @type {number} The next piece to hand out. */
      let index = 0;
      /** @type {object} The fake receiver; it cancels the call when the second piece is asked for. */
      const receiver = {
         next: vi.fn(async () => {
            const seq = index;
            index += 1;
            if (seq === 1) {
               controller.abort();
            }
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
      const invocation = {
         ...invocationOn(makeSocket()),
         signal: controller.signal,
         pieces: { receive: vi.fn(() => receiver) },
      };
      /** @type {unknown} What the restore threw. */
      let thrown;
      try {
         await restoreBackup(
            {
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
               timeoutMs: 5000,
            },
            invocation,
         );
      } catch (error) {
         thrown = error;
      }
      expect(thrown.code).toBe('APPROVAL_DENIED');
      expect(thrown.message).toBe('The call was cancelled after 1 documents; the restore is partly applied.');
      expect(world.calls.filter((call) => call === 'Actor.update')).toHaveLength(1);
      expect(actors[1].name).toBe('MOCK_two');
      expect(actors[2].name).toBe('MOCK_three');
      expect(receiver.close).toHaveBeenCalledTimes(1);
   });
});
