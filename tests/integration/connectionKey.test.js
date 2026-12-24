// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import {
   BRIDGE_CANCEL,
   BRIDGE_RESTORE_PIECE,
   CONNECTION_KEY_PATTERN,
   OP_BACKUP_RESTORE,
} from '../../shared/protocol.js';
import { createBackupStore } from '../../server/backups.ts';
import { fakeTrash, scratchRoot } from '../unit/backupTestHelpers.js';
import { createHarness, entry } from './mcpHarness.js';

/** @type {object} The definition fields of the `echo` test tool: one required text argument. */
const echoSchema = {
   inputSchema: {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text'],
   },
};

describe('the connection key of an MCP session', () => {
   /** @type {ReturnType<typeof createHarness>} The harness of the running test. */
   let harness;

   afterEach(async () => {
      await harness.cleanup();
   });

   it('is one key for every call of a session and another key for another session', async () => {
      harness = createHarness();
      await harness.start();
      const gm = await harness.connectGm();
      await gm.register([entry('echo', echoSchema)]);
      const first = await harness.connectClient();
      const second = await harness.connectClient();
      await expect.poll(() => harness.toolNames(first.client), { timeout: 1000 }).toContain('echo');
      await expect.poll(() => harness.toolNames(second.client), { timeout: 1000 }).toContain('echo');
      await first.client.callTool({
         name: 'echo',
         arguments: { text: 'x' },
      });
      await first.client.callTool({
         name: 'echo',
         arguments: { text: 'x' },
      });
      await second.client.callTool({
         name: 'echo',
         arguments: { text: 'x' },
      });
      const keys = gm.invokes.map((request) => request.connection);
      expect(keys).toHaveLength(3);
      for (const key of keys) {
         expect(key).toMatch(CONNECTION_KEY_PATTERN);
      }
      expect(keys[0]).toBe(keys[1]);
      expect(keys[2]).not.toBe(keys[0]);
   });

   it('refuses a restore reason over 500 characters before any invoke reaches the GM client', async () => {
      harness = createHarness();
      await harness.start();
      const gm = await harness.connectGm();
      const { client } = await harness.connectClient();
      /** @type {{ isError?: boolean }} What the call returned. */
      const result = await client.callTool({
         name: 'restore_backup',
         arguments: {
            file: 'mock-backup.jsonl',
            reason: 'x'.repeat(501),
         },
      });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain('reason');
      expect(gm.invokes).toEqual([]);
   });

   it('carries a valid restore reason to the GM client with the restore', async () => {
      /** @type {string} The data folder, which also holds the recycle bin. */
      const dataFolder = scratchRoot('connectionKey-reason');
      /** @type {ReturnType<typeof fakeTrash>} The recycle bin stand-in of the sidecar and the test. */
      const trash = fakeTrash(path.join(dataFolder, 'bin'));
      const store = createBackupStore({
         dataFolder,
         trash,
      });
      /** @type {import('../../server/backups.ts').ResolvedFolder} The default folder. */
      const folder = {
         path: store.defaultFolder,
         kind: 'default',
      };
      store.checkFolder(folder, true);
      const writer = await store.createFile(folder);
      writer.append(Buffer.from('{"uuid":"Actor.MOCKACTOR0000001","documentName":"Actor","data":{"name":"MOCK_A"}}\n'));
      writer.finish({
         worldId: 'mock-world',
         foundryVersion: '14.364',
         systemId: 'mock-system',
         systemVersion: '1.0.0',
         note: '',
         documents: 1,
      });
      harness = createHarness();
      await harness.start({
         dataFolder,
         backups: { trash },
      });
      const gm = await harness.connectGm({
         answer: () => ({
            ok: true,
            result: {
               replaced: 1,
               created: 0,
               skipped: 0,
               failed: 0,
               rows: [],
               secretLost: 0,
            },
         }),
      });
      gm.socket.on(BRIDGE_RESTORE_PIECE, (_piece, reply) => {
         reply({ ok: true });
      });
      const { client } = await harness.connectClient();
      /** @type {{ isError?: boolean, content: Array<{ text: string }> }} What the call returned. */
      const result = await client.callTool({
         name: 'restore_backup',
         arguments: {
            file: writer.file,
            reason: 'MOCK_REASON put the actor back',
         },
      });
      expect(result.isError, result.content[0].text).toBeFalsy();
      expect(gm.invokes).toHaveLength(1);
      expect(gm.invokes[0].op).toBe(OP_BACKUP_RESTORE);
      expect(gm.invokes[0].params.reason).toBe('MOCK_REASON put the actor back');
   });

   it('tells the GM client to cancel a call whose reply wait ran out', async () => {
      harness = createHarness();
      await harness.start();
      /**
       * Lets the held invoke finish, so no call outlives the test.
       * @type {Function}
       */
      let release = () => undefined;
      const gm = await harness.connectGm({
         answer: () => new Promise((resolve) => {
            release = () => resolve({
               ok: true,
               result: 'late',
            });
         }),
      });
      /** @type {object[]} The cancels the GM client received. */
      const cancels = [];
      gm.socket.on(BRIDGE_CANCEL, (payload) => {
         cancels.push(payload);
      });
      await gm.register([entry('slow', {
         inputSchema: {
            type: 'object',
            properties: { timeoutMs: { type: 'integer', minimum: 1 } },
         },
      })]);
      const { client } = await harness.connectClient();
      await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('slow');
      // The sidecar waits the call's timeoutMs plus its 2,000 ms reply margin, then answers ENDPOINT_TIMEOUT.
      /** @type {{ isError?: boolean, content: Array<{ text: string }> }} What the call returned. */
      const result = await client.callTool({
         name: 'slow',
         arguments: { timeoutMs: 1 },
      });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('ENDPOINT_TIMEOUT');
      await expect.poll(() => cancels, { timeout: 1000 }).toEqual([{ requestId: gm.invokes[0].requestId }]);
      release();
   }, 15000);

   it('tells the GM client to cancel a call whose MCP request the agent cancelled', async () => {
      harness = createHarness();
      await harness.start();
      /**
       * Lets the held invoke finish, so no call outlives the test.
       * @type {Function}
       */
      let release = () => undefined;
      const gm = await harness.connectGm({
         answer: () => new Promise((resolve) => {
            release = () => resolve({
               ok: true,
               result: 'late',
            });
         }),
      });
      /** @type {object[]} The cancels the GM client received. */
      const cancels = [];
      gm.socket.on(BRIDGE_CANCEL, (payload) => {
         cancels.push(payload);
      });
      await gm.register([entry('echo', echoSchema)]);
      const { client } = await harness.connectClient();
      await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('echo');
      const controller = new AbortController();
      const call = client
         .callTool({
            name: 'echo',
            arguments: { text: 'x' },
         }, undefined, { signal: controller.signal })
         .catch((error) => error);
      await expect.poll(() => gm.invokes.length, { timeout: 1000 }).toBe(1);
      controller.abort();
      await call;
      await expect.poll(() => cancels, { timeout: 1000 }).toEqual([{ requestId: gm.invokes[0].requestId }]);
      release();
   });
});
