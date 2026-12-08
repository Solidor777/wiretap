// @vitest-environment node
/**
 * The approval question of an agent GM client through the real sidecar, Socket.IO and the MCP SDK client: every call
 * a session sends to a Foundry endpoint (a registry tool, a saved agent script, `restore_backup`) carries an ask bound
 * to that session and to the call's own MCP request, so a `bridge:approvalAsk` reaches the client that made the call.
 */
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HEADER_LINE_BYTES } from '../../shared/backup.js';
import { closedGateState } from '../../shared/gates.js';
import {
   BRIDGE_APPROVAL_ASK,
   BRIDGE_BACKUP_PIECE,
   BRIDGE_RESTORE_PIECE,
   OP_BACKUP_EXPORT,
   OP_BACKUP_RESTORE,
   OP_RUN_AGENT_SCRIPT,
} from '../../shared/protocol.js';
import { fakeTrash, scratchRoot } from '../unit/backupTestHelpers.js';
import { createHarness, entry } from './mcpHarness.js';

/** @typedef {Awaited<ReturnType<ReturnType<typeof createHarness>['connectGm']>>} Gm */

// One summary row of the shape the Wiretap client sends.
const ROW = {
   area: 'world',
   action: 'change',
   count: 1,
   types: ['Actor'],
   names: ['Wiretap E2E Actor'],
   more: 0,
   containers: [],
};

// The deny every refused question is answered with.
const REFUSED = {
   answer: 'deny',
   cause: 'cancelled',
};

// The form answer that approves this request only.
const APPROVE_ONCE = {
   action: 'accept',
   content: { choice: 'Approve this request' },
};

// The one document line of the backup the restore test reads back.
const LINE = Buffer.from('{"uuid":"Actor.MOCKACTOR0000000","documentName":"Actor","data":{"name":"MOCK_ACTOR"}}\n');

describe('the approval question of a call in an agent GM client', () => {
   /** @type {ReturnType<typeof createHarness>} The harness of the running test. */
   let harness;

   afterEach(async () => {
      await harness.cleanup();
   });

   /**
    * Connect a fake GM whose every invocation puts one approval question before it acks, and acks the sidecar's answer
    * as its result.
    * @param {object} [options] - Settings.
    * @param {'agent' | 'human'} [options.kind] - The endpoint kind.
    * @param {string} [options.connection] - The connection key to ask with; default the invocation's own.
    * @param {string} [options.detail] - The tool's detail line to ask with; the question has none when not given.
    * @returns {Promise<{ gm: Gm, replies: object[] }>} The GM and the answers it received, in order.
    */
   async function askingGm({ kind = 'agent', connection, detail } = {}) {
      /** @type {object[]} The answers to the GM's questions. */
      const replies = [];
      /** @type {Gm} The GM client, set once it is connected. */
      let gm;
      gm = await harness.connectGm({
         kind,
         answer: async (request) => {
            /** @type {object} The sidecar's answer to the question. */
            const reply = await gm.socket.emitWithAck(BRIDGE_APPROVAL_ASK, {
               requestId: request.requestId,
               connection: connection ?? request.connection,
               rows: [ROW],
               reason: 'MOCK_REASON',
               ...(detail === undefined ? {} : { detail }),
            });
            replies.push(reply);
            return {
               ok: true,
               result: reply,
            };
         },
      });
      await gm.register([entry('mock_write', { mutates: true })]);
      return {
         gm,
         replies,
      };
   }

   /**
    * Call `mock_write` and parse its JSON result.
    * @param {import('@modelcontextprotocol/sdk/client/index.js').Client} client - The SDK client.
    * @returns {Promise<object>} The parsed result, the answer the GM received.
    */
   async function callWrite(client) {
      /** @type {{ content: { text: string }[] }} The tool result. */
      const result = await client.callTool({
         name: 'mock_write',
         arguments: { text: 'MOCK_TEXT' },
      });
      return JSON.parse(result.content[0].text);
   }

   it('approves once through the session that made the call', async () => {
      harness = createHarness();
      await harness.start();
      await askingGm();
      /** @type {string[]} The messages of the questions the calling session received. */
      const asked = [];
      /** @type {string[]} The messages of the questions another session received. */
      const other = [];
      const { client } = await harness.connectClient('', {
         onElicit: (request) => {
            asked.push(request.params.message);
            return APPROVE_ONCE;
         },
      });
      await harness.connectClient('', {
         onElicit: (request) => {
            other.push(request.params.message);
            return APPROVE_ONCE;
         },
      });
      expect(await callWrite(client)).toEqual({ answer: 'once' });
      expect(asked).toHaveLength(1);
      expect(asked[0]).toContain('MOCK_REASON');
      expect(other).toHaveLength(0);
   });

   it('the detail reaches the question the MCP client is asked', async () => {
      harness = createHarness();
      await harness.start();
      await askingGm({ detail: 'update_matching: 3 Item documents' });
      /** @type {string[]} The messages of the questions the calling session received. */
      const asked = [];
      const { client } = await harness.connectClient('', {
         onElicit: (request) => {
            asked.push(request.params.message);
            return APPROVE_ONCE;
         },
      });
      expect(await callWrite(client)).toEqual({ answer: 'once' });
      expect(asked).toHaveLength(1);
      expect(asked[0]).toContain('update_matching: 3 Item documents');
      expect(asked[0].indexOf('MOCK_REASON')).toBeGreaterThan(asked[0].indexOf('update_matching: 3 Item documents'));
   });

   it('passes Approve for this turn back as turn', async () => {
      harness = createHarness();
      await harness.start();
      await askingGm();
      const { client } = await harness.connectClient('', {
         onElicit: () => ({
            action: 'accept',
            content: { choice: 'Approve for this turn' },
         }),
      });
      expect(await callWrite(client)).toEqual({ answer: 'turn' });
   });

   it('denies on Deny', async () => {
      harness = createHarness();
      await harness.start();
      await askingGm();
      const { client } = await harness.connectClient('', {
         onElicit: () => ({
            action: 'accept',
            content: { choice: 'Deny' },
         }),
      });
      expect(await callWrite(client)).toEqual({
         answer: 'deny',
         cause: 'denied',
      });
   });

   it('denies on decline and cancel', async () => {
      harness = createHarness();
      await harness.start();
      await askingGm();
      /** @type {string[]} The actions the client answers with, one per call. */
      const actions = [
         'decline',
         'cancel',
      ];
      const { client } = await harness.connectClient('', { onElicit: () => ({ action: actions.shift() }) });
      for (let call = 0; call < 2; call += 1) {
         expect(await callWrite(client)).toEqual({
            answer: 'deny',
            cause: 'denied',
         });
      }
      expect(actions).toEqual([]);
   });

   it('refuses at once when the client cannot answer', async () => {
      harness = createHarness();
      await harness.start();
      await askingGm();
      const { client } = await harness.connectClient('');
      expect(await callWrite(client)).toEqual({
         answer: 'deny',
         cause: 'unsupported',
      });
   });

   it('refuses a wrong connection key', async () => {
      harness = createHarness();
      await harness.start();
      await askingGm({ connection: 'B'.repeat(22) });
      /** @type {import('vitest').Mock} The client's answerer, which must never be asked. */
      const onElicit = vi.fn(() => APPROVE_ONCE);
      const { client } = await harness.connectClient('', { onElicit });
      expect(await callWrite(client)).toEqual(REFUSED);
      expect(onElicit).not.toHaveBeenCalled();
   });

   it('refuses a human endpoint sending the event', async () => {
      harness = createHarness();
      await harness.start();
      await askingGm({ kind: 'human' });
      /** @type {import('vitest').Mock} The client's answerer, which must never be asked. */
      const onElicit = vi.fn(() => APPROVE_ONCE);
      const { client } = await harness.connectClient('', { onElicit });
      expect(await callWrite(client)).toEqual(REFUSED);
      expect(onElicit).not.toHaveBeenCalled();
   });

   it('ends the question when the agent cancels the call', async () => {
      harness = createHarness();
      await harness.start();
      const { replies } = await askingGm();
      /** @type {(string | number)[]} The request id of each elicitation the client received. */
      const asked = [];
      const { client, transport } = await harness.connectClient('', {
         onElicit: (_request, extra) => {
            asked.push(extra.requestId);
            return new Promise(() => undefined);
         },
      });
      /** @type {(string | number)[]} The request ids the server's cancel notices name, in order. */
      const cancelled = [];
      /** @type {typeof transport.onmessage} The SDK client's own message handler. */
      const receive = transport.onmessage;
      transport.onmessage = (message, extra) => {
         if ('method' in message && message.method === 'notifications/cancelled') {
            cancelled.push(message.params.requestId);
         }
         receive?.(message, extra);
      };
      /** @type {AbortController} Cancels the agent's call. */
      const controller = new AbortController();
      /** @type {Promise<unknown>} The cancelled call; it rejects once aborted. */
      const calling = client.callTool(
         {
            name: 'mock_write',
            arguments: { text: 'MOCK_TEXT' },
         },
         undefined,
         { signal: controller.signal },
      ).catch((cause) => cause);
      await vi.waitFor(() => {
         expect(asked).toHaveLength(1);
      });
      controller.abort();
      await calling;
      await vi.waitFor(() => {
         expect(replies).toEqual([REFUSED]);
         // The client is sent a cancel notice naming the open question. The SDK client does not abort its handler for a
         // notice naming request id 0, the id of each session's first question, so its handler signal is not read.
         expect(cancelled).toEqual(asked);
      });
   });

   it('asks through a saved agent script call', async () => {
      harness = createHarness();
      await harness.start();
      /** @type {object[]} The answers to the GM's questions. */
      const replies = [];
      /** @type {Gm} The agent GM client, set once it is connected. */
      let gm;
      gm = await harness.connectGm({
         kind: 'agent',
         answer: async (request) => {
            if (request.op !== OP_RUN_AGENT_SCRIPT) {
               return {
                  ok: true,
                  result: 'done',
               };
            }
            replies.push(await gm.socket.emitWithAck(BRIDGE_APPROVAL_ASK, {
               requestId: request.requestId,
               connection: request.connection,
               rows: [ROW],
            }));
            return {
               ok: true,
               result: 'written',
            };
         },
      });
      await gm.register([]);
      await gm.pushGates({
         ...closedGateState(),
         allowAgentScripts: true,
      });
      const { client } = await harness.connectClient('', { onElicit: () => APPROVE_ONCE });
      await client.callTool({
         name: 'save_script',
         arguments: {
            name: 'mock_saved',
            description: 'A saved write.',
            inputSchema: {
               type: 'object',
               properties: {},
               additionalProperties: false,
            },
            code: 'return "written";',
            requires: 'api',
            mutates: true,
         },
      });
      await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('agent__mock_saved');
      /** @type {{ content: { text: string }[] }} The result of the saved tool. */
      const result = await client.callTool({
         name: 'agent__mock_saved',
         arguments: {},
      });
      expect(result.content[0].text).toBe('written');
      expect(replies).toEqual([{ answer: 'once' }]);
   });

   it('asks through restore_backup', async () => {
      /** @type {string} The scratch root holding `.wiretap/backups`. */
      const root = scratchRoot('approvalAsk-restore');
      harness = createHarness();
      await harness.start({
         backups: {
            root,
            trash: fakeTrash(path.join(root, 'bin')),
         },
      });
      /** @type {object[]} The answers to the GM's questions. */
      const replies = [];
      /** @type {Gm} The agent GM client, set once it is connected. */
      let gm;
      gm = await harness.connectGm({
         kind: 'agent',
         answer: async (request) => {
            if (request.op === OP_BACKUP_EXPORT) {
               await gm.socket.emitWithAck(BRIDGE_BACKUP_PIECE, {
                  requestId: request.requestId,
                  seq: 0,
                  data: LINE,
               });
               await gm.socket.emitWithAck(BRIDGE_BACKUP_PIECE, {
                  requestId: request.requestId,
                  seq: 1,
                  end: true,
                  pieces: 1,
                  bytes: LINE.length,
               });
               return {
                  ok: true,
                  result: {
                     documents: 1,
                     bytes: HEADER_LINE_BYTES + LINE.length,
                     unreadable: 0,
                     parents: 0,
                     world: {
                        worldId: 'mock-world',
                        foundryVersion: '14.365',
                        systemId: 'mock-system',
                        systemVersion: '1.0.0',
                     },
                  },
               };
            }
            if (request.op !== OP_BACKUP_RESTORE) {
               return {
                  ok: true,
                  result: 'done',
               };
            }
            /** @type {PromiseWithResolvers<void>} Settles once the end marker arrived. */
            const ended = Promise.withResolvers();
            /**
             * Ack each restore piece and note the end marker.
             * @param {{ requestId: string, end?: true }} piece - A data piece or the end marker.
             * @param {(ack: { ok: true }) => void} reply - Acks the piece.
             * @returns {void}
             */
            const onPiece = (piece, reply) => {
               reply({ ok: true });
               if (piece.requestId === request.requestId && piece.end === true) {
                  gm.socket.off(BRIDGE_RESTORE_PIECE, onPiece);
                  ended.resolve();
               }
            };
            gm.socket.on(BRIDGE_RESTORE_PIECE, onPiece);
            replies.push(await gm.socket.emitWithAck(BRIDGE_APPROVAL_ASK, {
               requestId: request.requestId,
               connection: request.connection,
               rows: [ROW],
            }));
            await ended.promise;
            return {
               ok: true,
               result: {
                  replaced: 1,
                  created: 0,
                  skipped: 0,
                  failed: 0,
                  secretLost: 0,
                  rows: [],
               },
            };
         },
      });
      await gm.register([]);
      const { client } = await harness.connectClient('', { onElicit: () => APPROVE_ONCE });
      /** @type {{ content: { text: string }[], isError?: boolean }} The backup to restore. */
      const made = await client.callTool({
         name: 'backup_documents',
         arguments: { uuids: ['Actor.MOCKACTOR0000000'] },
      });
      expect(made.isError, made.content[0].text).toBeFalsy();
      /** @type {{ content: { text: string }[], isError?: boolean }} The restore's result. */
      const restored = await client.callTool({
         name: 'restore_backup',
         arguments: { file: JSON.parse(made.content[0].text).file },
      });
      expect(restored.isError, restored.content[0].text).toBeFalsy();
      expect(replies).toEqual([{ answer: 'once' }]);
   });
});
