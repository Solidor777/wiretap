// @vitest-environment node
import http from 'node:http';
import { describe, it, expect } from 'vitest';
import { makeReadHandleHandler, startMcpServer, toolAnnotations } from '../../server/mcp.ts';
import { createAgentScriptTools } from '../../server/agentScriptTools.ts';
import { createAgentScriptStore } from '../../server/agentScripts.ts';
import { createBackupTools } from '../../server/backupTools.ts';
import { createBackupStore } from '../../server/backups.ts';
import { createSkillTool } from '../../server/skillTool.ts';
import { createHandleStore } from '../../server/handles.ts';
import { getBudget } from '../../shared/budgets.js';
import { TEST_ALLOWED_ORIGINS, scratchRoot } from './backupTestHelpers.js';

/** @type {string} The answer for a handle that cannot be read, with the default store bounds. */
const HANDLE_NOT_FOUND_TEXT = 'HANDLE_NOT_FOUND: Handle not found: it may have expired (1800 s unread) or been evicted '
   + '(1024 handles and 64000000 bytes are kept).';

/**
 * Build a bridge that has no endpoint: no tools and no changes.
 * @returns {{ invokeTool: Function, tools: Function, subscribe: Function }} A bridge with no endpoint behind it.
 */
function idleBridge() {
   return {
      invokeTool: async () => undefined,
      tools: () => [],
      subscribe: () => () => undefined,
   };
}

describe('startMcpServer on an ephemeral port', () => {
   /**
    * Send a POST /mcp request with an explicit Host header.
    * @param {number} port - The port to connect to.
    * @param {string} host - The Host header value.
    * @returns {Promise<number>} The HTTP status code.
    */
   function post(port, host) {
      return new Promise((resolve, reject) => {
         /** @type {string} The JSON-RPC body. */
         const body = JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/list',
         });
         const req = http.request(
            {
               host: '127.0.0.1',
               port,
               path: '/mcp',
               method: 'POST',
               headers: {
                  Host: host,
                  'Content-Type': 'application/json',
                  Accept: 'application/json, text/event-stream',
                  'Content-Length': Buffer.byteLength(body),
               },
            },
            (res) => {
               res.resume();
               res.on('end', () => resolve(res.statusCode));
            },
         );
         req.on('error', reject);
         req.end(body);
      });
   }

   it('accepts the Host of the real bound port and refuses any other Host', async () => {
      const mcp = startMcpServer(idleBridge(), 0, {
         dataFolder: scratchRoot('mcp-unit'),
         allowedOrigins: TEST_ALLOWED_ORIGINS,
      });
      try {
         await mcp.ready;
         /** @type {number} The ephemeral port the OS assigned. */
         const port = mcp.port();
         expect(port).toBeGreaterThan(0);
         expect(await post(port, `127.0.0.1:${port}`)).not.toBe(403);
         expect(await post(port, `localhost:${port}`)).not.toBe(403);
         expect(await post(port, '127.0.0.1:0')).toBe(403);
         expect(await post(port, 'evil.example')).toBe(403);
      } finally {
         mcp.close();
      }
   });
});

describe('makeReadHandleHandler', () => {
   /** @type {string} The owner key of the synthetic session. */
   const OWNER = 'owner-a';

   /**
    * Store a text and build a handler for the owner.
    * @param {string} text - The text to store.
    * @returns {{ handle: string, handler: Function, store: ReturnType<typeof createHandleStore> }} The pieces.
    */
   function setup(text) {
      /** @type {ReturnType<typeof createHandleStore>} The empty store the handler reads. */
      const store = createHandleStore();
      /** @type {string[]} The sidecar log lines the handler wrote. */
      const logs = [];
      return {
         handle: store.put(OWNER, text).handle,
         handler: makeReadHandleHandler(store, OWNER, (line) => logs.push(line)),
         store,
         logs,
      };
   }

   it('returns the window text and a footer with offset, length and total', async () => {
      const { handle, handler } = setup('hello world');
      const result = await handler({
         handle,
         offset: 6,
         length: 5,
      });
      expect(result.isError).toBeFalsy();
      expect(result.content[0]).toEqual({
         type: 'text',
         text: 'world',
      });
      expect(JSON.parse(result.content[1].text)).toEqual({
         offset: 6,
         length: 5,
         total: 11,
      });
   });

   it('keeps window and footer together within the 8,000-byte hard cap for a 100 KB result', async () => {
      const { handle, handler } = setup('€'.repeat(40_000));
      const result = await handler({ handle });
      const bytes = result.content.reduce((sum, item) => sum + Buffer.byteLength(item.text, 'utf8'), 0);
      expect(bytes).toBeLessThanOrEqual(8000);
      expect(bytes).toBeGreaterThan(7800);
   });

   it('sizes the window from a requested maxBytes less the footer reserve', async () => {
      const { handle, handler } = setup('a'.repeat(30_000));
      const wide = await handler({
         handle,
         maxBytes: 12_000,
      });
      expect(wide.content[0].text).toHaveLength(12_000 - 64);
      const narrow = await handler({
         handle,
         maxBytes: 164,
      });
      expect(narrow.content[0].text).toHaveLength(100);
   });

   it.each([
      1,
      64,
      127,
   ])('answers maxBytes %i, below the 128-byte minimum, with a bounded error', async (maxBytes) => {
      const { handle, handler } = setup('a');
      const result = await handler({
         handle,
         maxBytes,
      });
      expect(result.isError).toBe(true);
      expect(result.content).toHaveLength(1);
      expect(result.content[0].text.startsWith('HANDLE_WINDOW_TOO_SMALL: ')).toBe(true);
      expect(Buffer.byteLength(result.content[0].text, 'utf8')).toBeLessThanOrEqual(128);
   });

   it('serves a 64-byte window with its footer inside maxBytes 128, even for a truncated paths result', async () => {
      const { handle, handler } = setup(JSON.stringify({ big: 'x'.repeat(30_000) }));
      const plain = await handler({
         handle,
         maxBytes: 128,
      });
      expect(plain.isError).toBeFalsy();
      expect(plain.content[0].text).toHaveLength(64);
      const cut = await handler({
         handle,
         paths: ['big'],
         maxBytes: 128,
      });
      expect(cut.isError).toBeFalsy();
      expect(cut.content.reduce((sum, item) => sum + Buffer.byteLength(item.text, 'utf8'), 0)).toBeLessThanOrEqual(128);
   });

   it('flags a paths result that was cut at the window size in the footer', async () => {
      const { handle, handler } = setup(JSON.stringify({ big: 'x'.repeat(30_000) }));
      const result = await handler({
         handle,
         paths: ['big'],
      });
      expect(JSON.parse(result.content[1].text)).toEqual({
         offset: 0,
         length: 7936,
         total: 7936,
         truncated: true,
      });
   });

   it('resolves paths over the stored JSON', async () => {
      const { handle, handler } = setup(JSON.stringify({ name: 'MOCK_ACTOR' }));
      const result = await handler({
         handle,
         paths: ['name'],
      });
      expect(JSON.parse(result.content[0].text)).toEqual({
         values: { name: 'MOCK_ACTOR' },
         missing: [],
      });
   });

   it('reads more paths than the best-practice size and logs one warning line for the call', async () => {
      const { handle, handler, logs } = setup(JSON.stringify({ name: 'MOCK_ACTOR' }));
      /** @type {number} The best-practice path count. */
      const size = getBudget('PATHS_PER_CALL_MAX').value;
      const atSize = await handler({
         handle,
         paths: Array.from({ length: size }, () => 'name'),
      });
      expect(atSize.isError).toBeFalsy();
      expect(logs).toEqual([]);
      /** @type {string[]} Five times the best-practice count, the last one a path that exists. */
      const many = [
         ...Array.from({ length: size * 5 - 1 }, (_, index) => `missing${index}`),
         'name',
      ];
      const result = await handler({
         handle,
         paths: many,
      });
      expect(result.isError).toBeFalsy();
      expect(JSON.parse(result.content[0].text).values).toEqual({ name: 'MOCK_ACTOR' });
      expect(logs).toEqual([
         `Wiretap sidecar | read_handle: ${size * 5} paths in one call, over the ${size} best-practice size`,
      ]);
   });

   it('maps a store failure to an isError result formatted <code>: <message>', async () => {
      const { handler } = setup('x');
      const result = await handler({ handle: 'AAAAAAAAAAAAAAAAAAAAAA' });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toBe(HANDLE_NOT_FOUND_TEXT);
   });

   it('refuses a handle that belongs to another owner', async () => {
      const { handle, store } = setup('secret');
      const result = await makeReadHandleHandler(store, 'owner-b', () => undefined)({ handle });
      expect(result.isError).toBe(true);
      expect(result.content[0].text.startsWith('HANDLE_NOT_FOUND')).toBe(true);
   });
});

describe('built-in tool hints', () => {
   it('lists read-only, changing and non-destructive changing tools with the matching hints', () => {
      expect(toolAnnotations({ mutates: false })).toEqual({ readOnlyHint: true });
      expect(toolAnnotations({ mutates: true })).toEqual({ readOnlyHint: false });
      expect(toolAnnotations({
         mutates: true,
         destructive: false,
      })).toEqual({
         readOnlyHint: false,
         destructiveHint: false,
      });
      expect(toolAnnotations({
         mutates: true,
         destructive: true,
      })).toEqual({ readOnlyHint: false });
   });

   it('gives the sidecar built-ins the hints of the dispatcher design table', () => {
      const skillTool = createSkillTool({ skills: () => [] })();
      const backupTools = createBackupTools({
         bridge: {},
         store: createBackupStore({ dataFolder: scratchRoot('mcp-hints-backups') }),
         log: () => undefined,
      })(undefined, 'abcdefghijklmnopqrstuv', () => async () => ({
         answer: 'deny',
         cause: 'cancelled',
      }));
      const agentTools = createAgentScriptTools({
         bridge: {},
         store: createAgentScriptStore({
            dataFolder: scratchRoot('mcp-hints-agent-scripts'),
            log: () => undefined,
         }),
         log: () => undefined,
      }).fixed();
      const hints = Object.fromEntries([
         skillTool,
         ...backupTools,
         ...agentTools,
      ].map((tool) => [
         tool.name,
         [
            tool.mutates,
            tool.destructive,
         ],
      ]));
      expect(hints).toEqual({
         read_skill: [
            false,
            undefined,
         ],
         backup_documents: [
            true,
            false,
         ],
         list_backups: [
            false,
            undefined,
         ],
         restore_backup: [
            true,
            undefined,
         ],
         delete_backup: [
            true,
            undefined,
         ],
         save_script: [
            true,
            undefined,
         ],
         disable_script: [
            true,
            undefined,
         ],
      });
   });
});
