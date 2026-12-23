// @vitest-environment node
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, entry } from './mcpHarness.js';
import { scratchRoot } from '../unit/backupTestHelpers.js';

/** @type {number} The result budget update_matching declares, `ACK_BATCH_MAX_BYTES`. */
const MATCH_BUDGET_BYTES = 4000;

/**
 * Build the rows of a real update_matching run: one row per changed document, in write order.
 * @param {number} count - How many documents changed.
 * @returns {Array<{ uuid: string, changed: string[] }>} One entry per document: its uuid and the path it changed.
 */
function rowsOf(count) {
   return Array.from({ length: count }, (_, index) => ({
      uuid: `Item.MOCKITEM${String(index).padStart(8, '0')}`,
      changed: ['system.price'],
   }));
}

/**
 * Build a real-run update_matching result with its failures.
 * @param {number} count - How many documents changed.
 * @returns {object} The result as the GM client acks it.
 */
function matchResult(count) {
   return {
      changed: count,
      rows: rowsOf(count),
      failed: 2,
      failures: [
         {
            target: 'Item.MOCKFAIL00000001',
            code: 'VALUE_NOT_NUMBER',
            message: 'system.price is missing or not a number, so += cannot change it.',
         },
         {
            target: 'Item.MOCKFAIL00000002',
            code: 'VALIDATION_FAILED',
            message: 'MOCK_VALIDATION',
         },
      ],
   };
}

describe('the update_matching rows spill', () => {
   /** @type {ReturnType<typeof createHarness>} The sidecar, fake GM clients and cleanup. */
   const harness = createHarness();
   /** @type {string} The scratch root of the sidecar's write log. */
   let root;
   /** @type {Client[]} The SDK clients connected to the sidecar's own MCP server. */
   let clients = [];

   beforeEach(async () => {
      root = scratchRoot('rows-spill');
      await harness.start({ serverOptions: { writeLog: { root } } });
   });

   afterEach(async () => {
      for (const client of clients) {
         await client.close().catch(() => undefined);
      }
      clients = [];
      await harness.cleanup();
   });

   /**
    * Connect a GM endpoint that answers each tool by its name and argument text, and an SDK client that lists both
    * tools.
    * @param {(name: string, text: string) => unknown} answer - The result of one call.
    * @returns {Promise<Client>} The connected client.
    */
   async function connect(answer) {
      /** @type {Awaited<ReturnType<typeof harness.connectGm>>} The GM endpoint. */
      const gm = await harness.connectGm({
         answer: (request) => ({
            ok: true,
            result: answer(request.params.name, request.params.arguments.text),
         }),
      });
      await gm.register([
         entry('update_matching', {
            mutates: true,
            result: { budgetBytes: MATCH_BUDGET_BYTES },
         }),
         entry('get_document', { result: { budgetBytes: MATCH_BUDGET_BYTES } }),
      ]);
      /** @type {Client} The agent session. */
      const client = new Client({
         name: 'test',
         version: '0.0.0',
      });
      clients.push(client);
      await client.connect(new StreamableHTTPClientTransport(
         new URL(`http://127.0.0.1:${harness.sidecarMcpPort()}/mcp`),
      ));
      await expect.poll(async () => (await client.listTools()).tools.map((tool) => tool.name), { timeout: 1000 })
         .toContain('update_matching');
      return client;
   }

   /**
    * Call a tool and parse its one text item as JSON.
    * @param {Client} client - The SDK client.
    * @param {string} name - The tool name.
    * @param {string} text - The `text` argument.
    * @returns {Promise<any>} The parsed result.
    */
   async function callJson(client, name, text) {
      /** @type {{ content: Array<{ type: string, text: string }>, isError?: boolean }} The tool result. */
      const result = await client.callTool({
         name,
         arguments: { text },
      });
      expect(result.isError ?? false).toBe(false);
      expect(result.content).toHaveLength(1);
      return JSON.parse(result.content[0].text);
   }

   /**
    * Wait for the first line of the write log file and read it. The call that logs does not wait for the append, and an
    * append creates the file before it writes the line, so the wait is for the line and not for the file.
    * @returns {Promise<{ tool: string, uuids: string[], uuidCount: number }>} The parsed line.
    */
   async function firstLogLine() {
      /** @type {string} The log file path. */
      const file = path.join(root, '.wiretap', 'write-log.jsonl');
      await expect.poll(() => fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('\n'), { timeout: 1000 })
         .toBe(true);
      return JSON.parse(fs.readFileSync(file, 'utf8').split('\n')[0]);
   }

   it('keeps the counts and failures of a large real run inline and puts only its rows behind a handle', async () => {
      /** @type {object} The client's whole result: 120 changed documents, well over the budget. */
      const full = matchResult(120);
      expect(Buffer.byteLength(JSON.stringify(full), 'utf8')).toBeGreaterThan(MATCH_BUDGET_BYTES);
      /** @type {Client} The agent session. */
      const client = await connect(() => full);
      /** @type {any} What the agent reads. */
      const shown = await callJson(client, 'update_matching', 'big');
      expect(Object.keys(shown)).toEqual([
         'changed',
         'rows',
         'failed',
         'failures',
      ]);
      expect(shown.changed).toBe(120);
      expect(shown.failed).toBe(2);
      expect(shown.failures).toEqual(full.failures);
      expect(shown.rows).toEqual({
         handle: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/),
         bytes: Buffer.byteLength(JSON.stringify(full.rows), 'utf8'),
         summary: {
            kind: 'array',
            n: 120,
         },
      });
      /** @type {{ content: Array<{ text: string }> }} The stored rows, read back. */
      const read = await client.callTool({
         name: 'read_handle',
         arguments: {
            handle: shown.rows.handle,
            maxBytes: 16000,
         },
      });
      expect(JSON.parse(read.content[0].text)).toEqual(full.rows);
   });

   it('names every changed document of a spilled run in the write log', async () => {
      /** @type {Client} The agent session. */
      const client = await connect(() => matchResult(120));
      await callJson(client, 'update_matching', 'big');
      /** @type {{ tool: string, uuids: string[], uuidCount: number }} The one line of the call. */
      const line = await firstLogLine();
      expect(line.tool).toBe('update_matching');
      expect(line.uuidCount).toBe(120);
      expect(line.uuids[0]).toBe('Item.MOCKITEM00000000');
   });

   it('passes a real run within its budget unchanged', async () => {
      /** @type {object} A result of three changed documents. */
      const small = matchResult(3);
      /** @type {Client} The agent session. */
      const client = await connect(() => small);
      expect(await callJson(client, 'update_matching', 'small')).toEqual(small);
   });

   it('still puts the whole over-budget result of another tool behind one handle', async () => {
      /** @type {object} A large result of another tool, with a rows key of its own. */
      const other = matchResult(120);
      /** @type {Client} The agent session. */
      const client = await connect(() => other);
      /** @type {any} What the agent reads. */
      const shown = await callJson(client, 'get_document', 'big');
      expect(Object.keys(shown)).toEqual([
         'handle',
         'bytes',
         'summary',
      ]);
      expect(shown.summary.keys).toEqual([
         'changed',
         'rows',
         'failed',
         'failures',
      ]);
   });
});
