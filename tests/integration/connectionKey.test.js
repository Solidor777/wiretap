// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { BRIDGE_CANCEL, CONNECTION_KEY_PATTERN } from '../../shared/protocol.js';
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
