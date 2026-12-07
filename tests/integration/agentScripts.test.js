// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closedGateState } from '../../shared/gates.js';
import { OP_CALL_TOOL, OP_RUN_AGENT_SCRIPT } from '../../shared/protocol.js';
import { sha256Hex } from '../../shared/skills.js';
import { createRunAgentScript } from '../../src/bridge/scripts/agentScript.js';
import { script } from '../unit/scriptFixtures.js';
import { createHarness } from './mcpHarness.js';

/**
 * The `save_script` arguments of the saved tool `agent__double`; its code carries a marker no other text holds.
 * @type {{ name: string, description: string, inputSchema: Record<string, unknown>, code: string,
 * requires: 'api' | 'dom', mutates: boolean }}
 */
const SAVE = {
   name: 'double',
   description: 'Double a number.',
   inputSchema: {
      type: 'object',
      properties: { n: { type: 'number' } },
      required: ['n'],
      additionalProperties: false,
   },
   code: 'return { doubled: args.n * 2 }; // MARKER_CODE_TEXT',
   requires: 'api',
   mutates: false,
};

/**
 * A promise and the function that resolves it.
 * @typedef {{ promise: Promise<void>, resolve: () => void }} Deferred
 */

/**
 * An SDK client connected to the harness's MCP server, with its transport.
 * @typedef {Awaited<ReturnType<ReturnType<typeof createHarness>['connectClient']>>} Connected
 */

/**
 * The result of one `tools/call` as the SDK client returns it.
 * @typedef {Awaited<ReturnType<Connected['client']['callTool']>>} ToolResult
 */

/**
 * Create a promise that resolves only when its `resolve` is called.
 * @returns {Deferred} The promise and its resolver.
 */
function deferred() {
   /** @type {() => void} The resolver of the promise, set by its executor. */
   let resolve;
   /** @type {Promise<void>} The promise the held invocations wait for. */
   const promise = new Promise((done) => {
      resolve = done;
   });
   return {
      promise,
      resolve,
   };
}

describe('agent-saved scripts through the sidecar, the bridge and the SDK client', () => {
   /** @type {ReturnType<typeof createHarness>} The harness of the running test. */
   let harness;

   /** @type {Awaited<ReturnType<ReturnType<typeof createHarness>['connectGm']>>} The human GM client of the test. */
   let gm;

   /** @type {string[]} Every sidecar log line of the running test. */
   let logLines;

   /** @type {Record<string, unknown>} The gate settings the GM client's own `game.settings.get` reads. */
   let clientGates;

   /** @type {Deferred | undefined} When set, every invocation waits for it before it runs. */
   let hold;

   /** @type {(params: unknown) => Promise<unknown>} The real client runner of saved scripts. */
   let runner;

   /**
    * Answer one invocation as the GM client does: a `runAgentScript` runs the real runner, any other op answers
    * `done`. Every answer waits for `hold` first when it is set.
    * @param {{ op: string, params: unknown }} request - The invocation the sidecar sent.
    * @returns {Promise<object>} The ack.
    */
   async function answer(request) {
      await hold?.promise;
      if (request.op !== OP_RUN_AGENT_SCRIPT) {
         return {
            ok: true,
            result: 'done',
         };
      }
      try {
         return {
            ok: true,
            result: await runner(request.params),
         };
      } catch (cause) {
         return {
            ok: false,
            error: {
               code: cause.code ?? 'OP_FAILED',
               message: cause.message,
            },
         };
      }
   }

   /**
    * Connect an SDK client whose transport records every message it receives before the client handles it.
    * @returns {Promise<{ client: import('@modelcontextprotocol/sdk/client/index.js').Client, received: object[] }>}
    * The client and the messages it received from the moment it connected.
    */
   async function recordedClient() {
      const { client, transport } = await harness.connectClient();
      /** @type {object[]} The messages the transport received. */
      const received = [];
      /** @type {(message: object, extra?: object) => void} The SDK client's receiver. */
      const receive = transport.onmessage;
      transport.onmessage = (message, extra) => {
         received.push(message);
         receive(message, extra);
      };
      return {
         client,
         received,
      };
   }

   beforeEach(async () => {
      logLines = [];
      clientGates = { allowAgentScripts: true };
      hold = undefined;
      runner = createRunAgentScript({
         log: () => {},
         slots: { running: 0 },
      });
      globalThis.game = { settings: { get: (namespace, key) => clientGates[key] } };
      globalThis.foundry = { utils: { AsyncFunction: (async function() {}).constructor } };
      harness = createHarness();
      await harness.start({
         sessions: {
            log: (line) => {
               harness.logs().push(line);
               logLines.push(line);
            },
         },
      });
      gm = await harness.connectGm({ answer });
      await gm.register([]);
      await gm.pushGates({
         ...closedGateState(),
         allowAgentScripts: true,
      });
   });

   afterEach(async () => {
      await harness.cleanup();
      delete globalThis.game;
      delete globalThis.foundry;
   });

   it('lists a saved script in every session through list_changed and runs it on the GM client', async () => {
      /** @type {Connected} The session that saves the script. */
      const a = await harness.connectClient();
      /** @type {Connected} A second session that only sees the change. */
      const b = await harness.connectClient();
      /** @type {ToolResult} The ack of the save. */
      const saved = await a.client.callTool({
         name: 'save_script',
         arguments: SAVE,
      });
      expect(JSON.parse(saved.content[0].text)).toEqual({
         ok: true,
         name: 'agent__double',
         version: 1,
      });
      for (const { client } of [
         a,
         b,
      ]) {
         await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('agent__double');
      }
      /** @type {ToolResult} The result of the saved tool run from the second session. */
      const result = await b.client.callTool({
         name: 'agent__double',
         arguments: { n: 2 },
      });
      expect(result.content[0].text).toBe('{"doubled":4}');
      /** @type {object[]} The run requests the GM client received. */
      const sent = gm.invokes.filter((request) => request.op === OP_RUN_AGENT_SCRIPT);
      expect(sent).toHaveLength(1);
      expect(sent[0].params).toMatchObject({
         name: 'agent__double',
         version: 1,
         sha256: sha256Hex(SAVE.code),
         code: SAVE.code,
         args: { n: 2 },
      });
      expect(sent[0].params.definition).toMatchObject({
         name: 'agent__double',
         version: '1.0.0',
      });
      expect(JSON.stringify(sent[0].params.definition)).not.toContain('MARKER_CODE_TEXT');
   });

   it('refuses save_script while the GM reports allowAgentScripts closed, in at most 256 bytes, and writes nothing',
      async () => {
         await gm.pushGates(closedGateState());
         /** @type {Connected} The session that tries the save. */
         const { client } = await harness.connectClient();
         /** @type {ToolResult} The refusal of the save. */
         const refused = await client.callTool({
            name: 'save_script',
            arguments: SAVE,
         });
         expect(refused.isError).toBe(true);
         expect(refused.content[0].text.startsWith('GATE_DENIED: ')).toBe(true);
         expect(Buffer.byteLength(refused.content[0].text)).toBeLessThanOrEqual(256);
         expect(fs.existsSync(path.join(harness.agentScriptsRoot(), '.wiretap', 'agent-scripts.json'))).toBe(false);
      });

   it('disables with every gate closed and the tool leaves every session', async () => {
      /** @type {Connected} The session that saves and disables the script. */
      const a = await harness.connectClient();
      /** @type {Connected} A second session that only sees the changes. */
      const b = await harness.connectClient();
      await a.client.callTool({
         name: 'save_script',
         arguments: SAVE,
      });
      await expect.poll(() => harness.toolNames(b.client), { timeout: 1000 }).toContain('agent__double');
      await gm.pushGates(closedGateState());
      /** @type {ToolResult} The ack of the disable. */
      const disabled = await a.client.callTool({
         name: 'disable_script',
         arguments: { name: 'double' },
      });
      expect(JSON.parse(disabled.content[0].text)).toEqual({
         ok: true,
         name: 'agent__double',
         disabled: 1,
      });
      for (const { client } of [
         a,
         b,
      ]) {
         await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).not.toContain('agent__double');
      }
   });

   it('refuses a saved call in the GM client while allowAgentScripts is off there', async () => {
      /** @type {Connected} The session of the test. */
      const { client } = await harness.connectClient();
      await client.callTool({
         name: 'save_script',
         arguments: SAVE,
      });
      await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('agent__double');
      clientGates.allowAgentScripts = false;
      /** @type {ToolResult} The GM client's refusal of the saved call. */
      const refused = await client.callTool({
         name: 'agent__double',
         arguments: { n: 2 },
      });
      expect(refused.isError).toBe(true);
      expect(refused.content[0].text.startsWith('GATE_DENIED: ')).toBe(true);
      expect(gm.invokes.filter((request) => request.op === OP_RUN_AGENT_SCRIPT)).toHaveLength(1);
   });

   it('refuses arguments that do not match the saved schema before anything is sent', async () => {
      /** @type {Connected} The session of the test. */
      const { client } = await harness.connectClient();
      await client.callTool({
         name: 'save_script',
         arguments: SAVE,
      });
      await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('agent__double');
      /** @type {ToolResult} The SDK server's refusal of the arguments. */
      const refused = await client.callTool({
         name: 'agent__double',
         arguments: { n: 'two' },
      });
      expect(refused.isError).toBe(true);
      expect(refused.content[0].text.startsWith(
         'MCP error -32602: Input validation error: Invalid arguments for tool agent__double: ',
      )).toBe(true);
      expect(refused.content[0].text).toContain('expected number, received string');
      expect(gm.invokes.some((request) => request.op === OP_RUN_AGENT_SCRIPT)).toBe(false);
   });

   it('never sends the saved code to an MCP client', async () => {
      /** @type {{ client: Connected['client'], received: object[] }} The recorded session and what it received. */
      const { client, received } = await recordedClient();
      await client.callTool({
         name: 'save_script',
         arguments: SAVE,
      });
      await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('agent__double');
      await client.callTool({
         name: 'agent__double',
         arguments: { n: 2 },
      });
      await client.callTool({
         name: 'save_script',
         arguments: {
            ...SAVE,
            name: 'Bad',
         },
      });
      await client.callTool({
         name: 'disable_script',
         arguments: { name: 'double' },
      });
      expect(received.length).toBeGreaterThan(0);
      for (const message of received) {
         expect(JSON.stringify(message)).not.toContain('MARKER_CODE_TEXT');
      }
   });

   it('lists a dom script while a DOM-capable human tab is connected, and not once no endpoint can run DOM scripts',
      async () => {
         /** @type {Connected} The session of the test. */
         const { client } = await harness.connectClient();
         await client.callTool({
            name: 'save_script',
            arguments: {
               ...SAVE,
               name: 'on_dom',
               requires: 'dom',
            },
         });
         await client.callTool({
            name: 'save_script',
            arguments: {
               ...SAVE,
               name: 'on_api',
            },
         });
         await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('agent__on_api');
         expect(await harness.toolNames(client)).toContain('agent__on_dom');
         /**
          * @type {Awaited<ReturnType<ReturnType<typeof createHarness>['connectGm']>>} A human tab that cannot run
          * DOM scripts.
          */
         const plain = await harness.connectGm({
            dom: false,
            answer,
         });
         await plain.register([]);
         await plain.pushGates({
            ...closedGateState(),
            allowAgentScripts: true,
         });
         gm.socket.disconnect();
         await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).not.toContain('agent__on_dom');
         expect(await harness.toolNames(client)).toContain('agent__on_api');
      });

   it('replaces the old version with a new one in every session', async () => {
      /** @type {Connected} The session of the test. */
      const { client } = await harness.connectClient();
      await client.callTool({
         name: 'save_script',
         arguments: SAVE,
      });
      /** @type {ToolResult} The ack of the second save. */
      const second = await client.callTool({
         name: 'save_script',
         arguments: {
            ...SAVE,
            code: 'return { tripled: args.n * 3 };',
         },
      });
      expect(JSON.parse(second.content[0].text)).toEqual({
         ok: true,
         name: 'agent__double',
         version: 2,
      });
      await expect.poll(async () => (await client.callTool({
         name: 'agent__double',
         arguments: { n: 2 },
      })).content[0].text, { timeout: 1000 }).toBe('{"tripled":6}');
      expect((await harness.toolNames(client)).filter((name) => name === 'agent__double')).toHaveLength(1);
   });

   it('finishes a call already sent after a disable', async () => {
      /** @type {Connected} The session of the test. */
      const { client } = await harness.connectClient();
      await client.callTool({
         name: 'save_script',
         arguments: SAVE,
      });
      await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('agent__double');
      hold = deferred();
      /** @type {Promise<object>} The call sent before the disable, held in the GM client. */
      const pending = client.callTool({
         name: 'agent__double',
         arguments: { n: 2 },
      });
      await expect.poll(() => gm.invokes.some((request) => request.op === OP_RUN_AGENT_SCRIPT), { timeout: 1000 })
         .toBe(true);
      /** @type {ToolResult} The ack of the disable sent while the call is held. */
      const disabled = await client.callTool({
         name: 'disable_script',
         arguments: { name: 'double' },
      });
      expect(JSON.parse(disabled.content[0].text)).toEqual({
         ok: true,
         name: 'agent__double',
         disabled: 1,
      });
      hold.resolve();
      expect((await pending).content[0].text).toBe('{"doubled":4}');
   });

   it('refuses a plugin tool pushed with the agent__ prefix and lists the saved tool of that name', async () => {
      await gm.pushGates({
         ...closedGateState(),
         allowAgentScripts: true,
         allowedPluginModules: ['agent'],
      });
      /** @type {{ accepted: number, refused: number }} The sidecar's ack of the pushed registry. */
      const ack = await gm.register([script('agent__x', { moduleId: 'agent' })]);
      expect(ack).toMatchObject({
         accepted: 0,
         refused: 1,
      });
      /** @type {Connected} The session that saves the script of that name. */
      const { client } = await harness.connectClient();
      expect(await harness.toolNames(client)).not.toContain('agent__x');
      /** @type {ToolResult} The ack of the save. */
      const saved = await client.callTool({
         name: 'save_script',
         arguments: {
            ...SAVE,
            name: 'x',
         },
      });
      expect(JSON.parse(saved.content[0].text)).toEqual({
         ok: true,
         name: 'agent__x',
         version: 1,
      });
      await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('agent__x');
      /** @type {ToolResult} The result of the saved tool. */
      const called = await client.callTool({
         name: 'agent__x',
         arguments: { n: 2 },
      });
      expect(called.content[0].text).toBe('{"doubled":4}');
      expect(gm.invokes.at(-1).op).toBe(OP_RUN_AGENT_SCRIPT);
      expect(gm.invokes.some((request) => request.op === OP_CALL_TOOL)).toBe(false);
      expect(logLines.some((line) => line.includes('skipped registry tool agent__x'))).toBe(false);
   });
});
