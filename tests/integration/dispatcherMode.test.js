// @vitest-environment node
/**
 * Dispatcher sessions over real HTTP with the SDK client and fake v7 GM clients: the session's listing, dispatched
 * calls equal to direct ones (results, payloads, validation texts, listed schemas), the dispatch table kept in step
 * without `tools/list_changed`, a large `list_scripts` result behind a handle, the refused `tools` value and a normal
 * session left unchanged.
 */
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DISPATCHER_INSTRUCTIONS, SCRIPT_NOT_FOUND, WRONG_RUN_TOOL } from '../../server/dispatcher.ts';
import { closedGateState } from '../../shared/gates.js';
import { OP_RUN_AGENT_SCRIPT } from '../../shared/protocol.js';
import { DISPATCHER_TOOL_NAMES, RESERVED_SCRIPT_NAMES } from '../../shared/scripts.js';
import { createHarness, entry } from './mcpHarness.js';
import { INITIALIZE, raw } from './mcpHttp.js';

/** @typedef {import('@modelcontextprotocol/sdk/client/index.js').Client} Client */
/** @typedef {Awaited<ReturnType<ReturnType<typeof createHarness>['connectGm']>>} Gm */
/** @typedef {{ isError?: boolean, content: { type: string, text: string }[] }} ToolResult */

/** @type {string} The query that opens a dispatcher session. */
const D = '?tools=dispatcher';

/** @type {object} The read-only registry tool every test registers unless it says otherwise. */
const MOCK_READ = entry('mock_read');

/** @type {object} The changing registry tool. */
const MOCK_WRITE = entry('mock_write', { mutates: true });

/** @type {object} The changing registry tool that prompts the human before each call. */
const MOCK_PROMPT = entry('mock_prompt', {
   mutates: true,
   requiresUserInteraction: true,
});

/** @type {object} A read-only registry tool with one string argument that refuses undeclared arguments. */
const MOCK_STRICT = entry('mock_strict', {
   inputSchema: {
      type: 'object',
      properties: { text: { type: 'string' } },
      additionalProperties: false,
   },
});

/** @type {object} The registry tool a later registry push adds. */
const MOCK_LATE = entry('mock_late');

/** @type {object} Valid `save_script` arguments of a read-only saved tool `agent__mock_saved`. */
const SAVE_ARGS = {
   name: 'mock_saved',
   description: 'MOCK_SAVED',
   inputSchema: {
      type: 'object',
      properties: {},
   },
   code: 'return 1;',
   requires: 'api',
   mutates: false,
};

/**
 * Answer every invocation with the arguments it carried.
 * @param {{ params: { arguments?: object } }} request - The invocation.
 * @returns {{ ok: true, result: { echo: object | undefined } }} The ack.
 */
function echo(request) {
   return {
      ok: true,
      result: { echo: request.params.arguments },
   };
}

/**
 * Read the text of a tool result's first item.
 * @param {ToolResult} result - The tool result.
 * @returns {string} The first item's text.
 */
function text(result) {
   return result.content[0].text;
}

/**
 * Call a tool through an SDK client.
 * @param {Client} client - The SDK client.
 * @param {string} name - The tool name.
 * @param {object} [args] - The arguments; none when not given.
 * @returns {Promise<ToolResult>} The tool result.
 */
function call(client, name, args = {}) {
   return client.callTool({
      name,
      arguments: args,
   });
}

/**
 * Run a dispatched tool through a dispatcher run tool.
 * @param {Client} client - The SDK client of a dispatcher session.
 * @param {'run_script' | 'run_change_script'} runTool - The dispatcher tool that runs it.
 * @param {string} name - The dispatched tool name.
 * @param {object} [args] - The dispatched tool's arguments; left out when not given.
 * @returns {Promise<ToolResult>} The run tool's result.
 */
function run(client, runTool, name, args) {
   return call(client, runTool, args === undefined
      ? { name }
      : {
         name,
         args,
      });
}

/**
 * Read the `list_scripts` rows of a dispatcher session.
 * @param {Client} client - The SDK client of a dispatcher session.
 * @returns {Promise<[string, string, boolean][]>} The rows.
 */
async function listScripts(client) {
   return JSON.parse(text(await call(client, 'list_scripts'))).scripts;
}

/**
 * Read the `describe_script` answer for one tool.
 * @param {Client} client - The SDK client of a dispatcher session.
 * @param {string} name - The tool name as given.
 * @returns {Promise<object>} The parsed answer.
 */
async function describeScript(client, name) {
   return JSON.parse(text(await call(client, 'describe_script', { name })));
}

/**
 * Count the `tools/list_changed` notifications a client receives from now on.
 * @param {Client} client - The SDK client.
 * @returns {() => number} Reads the count.
 */
function countListChanged(client) {
   /** @type {number} The notifications received so far. */
   let count = 0;
   client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
      count += 1;
   });
   return () => count;
}

/**
 * Build the `SCRIPT_NOT_FOUND` text the dispatcher answers for a name.
 * @param {string} name - The name as given.
 * @returns {string} The error text.
 */
function notFoundText(name) {
   return `${SCRIPT_NOT_FOUND}: no tool named "${name}" runs through the dispatcher; call list_scripts to list them.`;
}

describe('dispatcher sessions over HTTP', () => {
   /** @type {ReturnType<typeof createHarness>} The sidecar, fake GM clients and cleanup. */
   let harness;

   beforeEach(async () => {
      harness = createHarness();
      await harness.start();
   });

   afterEach(async () => {
      await harness.cleanup();
   });

   /**
    * Connect a human GM that echoes every call's arguments and register tools on it.
    * @param {object[]} [scripts] - The definitions to register; default the read, write and prompting tools.
    * @param {(request: object) => object} [answer] - Builds each invocation's ack; default `echo`.
    * @returns {Promise<Gm>} The connected GM, its tools registered.
    */
   async function gmWith(scripts = [
      MOCK_READ,
      MOCK_WRITE,
      MOCK_PROMPT,
   ], answer = echo) {
      /** @type {Gm} The GM client. */
      const gm = await harness.connectGm({ answer });
      await gm.register(scripts);
      return gm;
   }

   /**
    * Connect a dispatcher session.
    * @returns {Promise<Client>} Its SDK client.
    */
   async function dispatcher() {
      return (await harness.connectClient(D)).client;
   }

   /**
    * Connect a normal session.
    * @returns {Promise<Client>} Its SDK client.
    */
   async function normal() {
      return (await harness.connectClient()).client;
   }

   it('lists the fixed tools and the tools that prompt the human, and nothing else', async () => {
      await gmWith();
      const client = await dispatcher();
      expect(await harness.toolNames(client)).toEqual([
         'describe_script',
         'list_scripts',
         'mock_prompt',
         'read_handle',
         'read_skill',
         'run_change_script',
         'run_script',
         'save_script',
      ]);
      const tools = new Map((await client.listTools()).tools.map((tool) => [
         tool.name,
         tool,
      ]));
      for (const name of [
         'list_scripts',
         'describe_script',
         'run_script',
      ]) {
         expect(tools.get(name).annotations, name).toEqual({ readOnlyHint: true });
      }
      expect(tools.get('run_change_script').annotations).toEqual({ readOnlyHint: false });
      expect(tools.get('mock_prompt')._meta).toEqual({ 'anthropic/requiresUserInteraction': true });
      expect(client.getInstructions()).toBe(DISPATCHER_INSTRUCTIONS);
   });

   it('lists every other tool through list_scripts with its mutates flag', async () => {
      await gmWith();
      const rows = await listScripts(await dispatcher());
      expect(rows.map((row) => row[0])).toEqual([
         'backup_documents',
         'delete_backup',
         'disable_script',
         'list_backups',
         'mock_read',
         'mock_write',
         'restore_backup',
      ]);
      expect(Object.fromEntries(rows.map((row) => [
         row[0],
         row[2],
      ]))).toEqual({
         backup_documents: true,
         delete_backup: true,
         disable_script: true,
         list_backups: false,
         mock_read: false,
         mock_write: true,
         restore_backup: true,
      });
   });

   it('describes a tool with the schema a normal session lists for it', async () => {
      await gmWith();
      const client = await dispatcher();
      const listed = new Map((await (await normal()).listTools()).tools.map((tool) => [
         tool.name,
         tool,
      ]));
      const write = await describeScript(client, 'mock_write');
      expect(write.inputSchema).toEqual(listed.get('mock_write').inputSchema);
      expect(write.version).toBe(MOCK_WRITE.version);
      const backups = await describeScript(client, 'list_backups');
      expect(backups.inputSchema).toEqual(listed.get('list_backups').inputSchema);
      expect(backups).not.toHaveProperty('version');
   });

   it('describes the tool named in the mcp__wiretap__ form', async () => {
      await gmWith();
      const client = await dispatcher();
      const listed = (await (await normal()).listTools()).tools.find((tool) => tool.name === 'mock_read');
      const described = await describeScript(client, 'mcp__wiretap__mock_read');
      expect(described.name).toBe('mock_read');
      expect(described.inputSchema).toEqual(listed.inputSchema);
   });

   it('runs a read-only registry tool through run_script with the same result and payload as a direct call',
      async () => {
         const gm = await gmWith();
         const dispatched = await run(await dispatcher(), 'run_script', 'mock_read', { text: 'x' });
         const direct = await call(await normal(), 'mock_read', { text: 'x' });
         expect(dispatched.isError).toBeFalsy();
         expect(dispatched).toEqual(direct);
         expect(gm.invokes).toHaveLength(2);
         expect(gm.invokes[0].params).toEqual(gm.invokes[1].params);
      });

   it('runs a changing tool through run_change_script with the same result as a direct call', async () => {
      const gm = await gmWith();
      const dispatched = await run(await dispatcher(), 'run_change_script', 'mock_write', { text: 'x' });
      const direct = await call(await normal(), 'mock_write', { text: 'x' });
      expect(dispatched.isError).toBeFalsy();
      expect(dispatched).toEqual(direct);
      expect(gm.invokes[0].params).toEqual(gm.invokes[1].params);
   });

   it('accepts the mcp__wiretap__ form of a tool name', async () => {
      await gmWith();
      const client = await dispatcher();
      const prefixed = await run(client, 'run_script', 'mcp__wiretap__mock_read', { text: 'x' });
      const plain = await run(client, 'run_script', 'mock_read', { text: 'x' });
      expect(prefixed.isError).toBeFalsy();
      expect(prefixed).toEqual(plain);
   });

   it('refuses the wrong run tool and an unknown name without sending anything', async () => {
      const gm = await gmWith();
      const client = await dispatcher();
      const wrongChange = await run(client, 'run_script', 'mock_write', { text: 'x' });
      expect(wrongChange.isError).toBe(true);
      expect(text(wrongChange)).toBe(`${WRONG_RUN_TOOL}: mock_write changes the world; run it with run_change_script.`);
      const wrongRead = await run(client, 'run_change_script', 'mock_read', { text: 'x' });
      expect(wrongRead.isError).toBe(true);
      expect(text(wrongRead)).toBe(`${WRONG_RUN_TOOL}: mock_read does not change the world; run it with run_script.`);
      const unknown = await run(client, 'run_script', 'no_such_tool', {});
      expect(unknown.isError).toBe(true);
      expect(text(unknown)).toBe(notFoundText('no_such_tool'));
      expect(gm.invokes).toHaveLength(0);
   });

   it('refuses a tool that prompts the human through the run tools', async () => {
      const gm = await gmWith();
      const client = await dispatcher();
      const prompt = await run(client, 'run_change_script', 'mock_prompt', { text: 'x' });
      expect(prompt.isError).toBe(true);
      expect(text(prompt)).toBe(notFoundText('mock_prompt'));
      const save = await run(client, 'run_change_script', 'save_script', SAVE_ARGS);
      expect(save.isError).toBe(true);
      expect(text(save)).toBe(notFoundText('save_script'));
      expect(gm.invokes).toHaveLength(0);
      expect((await listScripts(client)).filter((row) => row[0].startsWith('agent__'))).toEqual([]);
   });

   it('refuses bad arguments with the same text as a direct call before sending anything', async () => {
      const gm = await gmWith([MOCK_STRICT]);
      const client = await dispatcher();
      const direct = await normal();
      for (const args of [
         { text: 5 },
         {
            text: 'a',
            extra: 1,
         },
      ]) {
         const dispatched = await run(client, 'run_script', 'mock_strict', args);
         const refused = await call(direct, 'mock_strict', args);
         expect(refused.isError).toBe(true);
         expect(dispatched.isError).toBe(true);
         expect(text(dispatched)).toBe(text(refused));
      }
      expect(gm.invokes).toHaveLength(0);
   });

   it('puts a large dispatched result behind a handle that read_handle reads in the same session', async () => {
      await gmWith([MOCK_READ], () => ({
         ok: true,
         result: 'x'.repeat(20000),
      }));
      const client = await dispatcher();
      const result = await run(client, 'run_script', 'mock_read', { text: 'x' });
      expect(result.isError).toBeFalsy();
      const stored = JSON.parse(text(result));
      expect(typeof stored.handle).toBe('string');
      const page = await call(client, 'read_handle', { handle: stored.handle });
      expect(page.isError).toBeFalsy();
      expect(text(page).startsWith('xxxx')).toBe(true);
   });

   it('puts a list_scripts result over the default cap behind a handle that read_handle pages', async () => {
      const many = Array.from({ length: 64 }, (_, index) => entry(`mock_many_${String(index).padStart(2, '0')}`, {
         description: `MOCK_MANY_${index} ${'d'.repeat(140)}`,
      }));
      await gmWith(many);
      const client = await dispatcher();
      const listed = await call(client, 'list_scripts');
      expect(listed.isError).toBeFalsy();
      const stored = JSON.parse(text(listed));
      expect(typeof stored.handle).toBe('string');
      expect(stored.bytes).toBeGreaterThan(8000);
      let whole = '';
      let offset = 0;
      let pages = 0;
      for (;;) {
         const page = await call(client, 'read_handle', {
            handle: stored.handle,
            offset,
         });
         expect(page.isError, text(page)).toBeFalsy();
         const footer = JSON.parse(page.content[1].text);
         whole += text(page);
         pages += 1;
         offset = footer.offset + footer.length;
         if (offset >= footer.total) {
            break;
         }
      }
      expect(pages).toBeGreaterThan(1);
      const names = JSON.parse(whole).scripts.map((row) => row[0]);
      for (const tool of many) {
         expect(names).toContain(tool.name);
      }
   });

   it('changes list_scripts on a registry push without tools/list_changed', async () => {
      const gm = await gmWith();
      const client = await dispatcher();
      const dispatcherCount = countListChanged(client);
      const normalCount = countListChanged(await normal());
      await gm.register([
         MOCK_READ,
         MOCK_WRITE,
         MOCK_PROMPT,
         MOCK_LATE,
      ]);
      await expect.poll(normalCount, { timeout: 1000 }).toBe(1);
      expect((await listScripts(client)).map((row) => row[0])).toContain('mock_late');
      expect(dispatcherCount()).toBe(0);
      // A second round trip on the dispatcher session gives a notification sent late on its event stream time to land.
      await listScripts(client);
      expect(dispatcherCount()).toBe(0);
   });

   it('sends tools/list_changed when a tool that prompts the human appears', async () => {
      const gm = await gmWith([
         MOCK_READ,
         MOCK_WRITE,
      ]);
      const client = await dispatcher();
      const before = await harness.toolNames(client);
      expect(before).toContain('list_scripts');
      expect(before).not.toContain('mock_read');
      const count = countListChanged(client);
      await gm.register([
         MOCK_READ,
         MOCK_WRITE,
         MOCK_PROMPT,
      ]);
      await expect.poll(count, { timeout: 1000 }).toBe(1);
      expect(await harness.toolNames(client)).toContain('mock_prompt');
   });

   it('refuses a tool the GM removed mid-session', async () => {
      const gm = await gmWith([MOCK_READ]);
      const client = await dispatcher();
      expect((await run(client, 'run_script', 'mock_read', { text: 'x' })).isError).toBeFalsy();
      await gm.register([]);
      await expect.poll(async () => text(await run(client, 'run_script', 'mock_read', { text: 'x' })), {
         timeout: 1000,
      }).toBe(notFoundText('mock_read'));
   });

   it('runs a saved tool through the dispatcher', async () => {
      const gm = await gmWith([]);
      await gm.pushGates({
         ...closedGateState(),
         allowAgentScripts: true,
      });
      const client = await dispatcher();
      const saved = await call(client, 'save_script', SAVE_ARGS);
      expect(saved.isError, text(saved)).toBeFalsy();
      await expect.poll(async () => (await listScripts(client)).map((row) => row[0]), { timeout: 1000 })
         .toContain('agent__mock_saved');
      const result = await run(client, 'run_script', 'agent__mock_saved');
      expect(result.isError, text(result)).toBeFalsy();
      expect(gm.invokes.at(-1).op).toBe(OP_RUN_AGENT_SCRIPT);
   });

   it('routes a dispatcher session with ?endpoint=human to the human endpoint', async () => {
      const agent = await harness.connectGm({
         kind: 'agent',
         answer: () => ({
            ok: true,
            result: 'MOCK_AGENT',
         }),
      });
      await agent.register([MOCK_READ]);
      const human = await harness.connectGm({
         answer: () => ({
            ok: true,
            result: 'MOCK_HUMAN',
         }),
      });
      await human.register([MOCK_READ]);
      const { client } = await harness.connectClient('?endpoint=human&tools=dispatcher');
      expect(text(await run(client, 'run_script', 'mock_read', { text: 'x' }))).toBe('MOCK_HUMAN');
      expect(agent.invokes).toHaveLength(0);
   });

   it('refuses a tools value other than dispatcher with 400 before reading the body', async () => {
      const res = await raw(harness.mcp().port(), {
         path: '/mcp?tools=all',
         body: INITIALIZE,
      });
      expect(res.status).toBe(400);
      expect(JSON.parse(res.text).error.message).toBe('Bad Request: tools must be dispatcher');
      expect(harness.mcp().sessions()).toBe(0);
   });

   it('keeps a normal session list and lists the built-ins with their hints', async () => {
      await gmWith();
      const tools = new Map((await (await normal()).listTools()).tools.map((tool) => [
         tool.name,
         tool,
      ]));
      expect([...tools.keys()].sort()).toEqual([
         ...RESERVED_SCRIPT_NAMES,
         'mock_prompt',
         'mock_read',
         'mock_write',
      ].sort());
      for (const name of DISPATCHER_TOOL_NAMES) {
         expect(tools.has(name), name).toBe(false);
      }
      for (const name of [
         'read_handle',
         'read_skill',
         'list_backups',
      ]) {
         expect(tools.get(name).annotations, name).toEqual({ readOnlyHint: true });
      }
      expect(tools.get('backup_documents').annotations).toEqual({
         readOnlyHint: false,
         destructiveHint: false,
      });
      for (const name of [
         'restore_backup',
         'delete_backup',
         'save_script',
         'disable_script',
      ]) {
         expect(tools.get(name).annotations, name).toEqual({ readOnlyHint: false });
      }
   });
});
