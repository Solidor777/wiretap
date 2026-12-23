// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import { io as ioClient } from 'socket.io-client';
import { createWiretapServer } from '../../server/server.ts';
import { startMcpServer } from '../../server/mcp.ts';
import { createClaudeRequests } from '../../server/claudeRequests.ts';
import {
   TERMINAL_ANSWER,
   TERMINAL_CLOSE,
   TERMINAL_INPUT,
   TERMINAL_LAUNCH,
   TERMINAL_REQUESTS,
} from '../../shared/protocol.js';
import { SWEEP_EVENTS } from '../../server/mcpWiring.ts';
import { reservePort } from '../portPool.js';
import { TEST_ALLOWED_ORIGINS, fakeTrash, scratchRoot } from '../unit/backupTestHelpers.js';
import { raw } from './mcpHttp.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** @type {string} The repository root, the start folder of a command that names a file of the repository. */
const REPOSITORY_ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** @type {object} A permission request body of Claude's Bash tool. */
const BASH = {
   hook_event_name: 'PermissionRequest',
   session_id: 's1',
   tool_name: 'Bash',
   tool_input: { command: 'node a.js' },
};

/**
 * Build the hook answer that carries a decision.
 * @param {object} value - Either `{ behavior: 'allow' }` with an optional input, or a deny with a message.
 * @returns {object} The hook output.
 */
const decision = (value) => ({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: value } });

/**
 * Retry a check every 10 ms until it returns a truthy value, failing after 1000 ms.
 * @param {() => unknown} check - The condition to evaluate.
 * @param {string} what - A description used in the timeout error.
 * @returns {Promise<unknown>} The first truthy value the check returned.
 */
async function poll(check, what) {
   /** @type {number} The epoch-millisecond time after which the poll fails. */
   const deadline = Date.now() + 1000;
   while (Date.now() < deadline) {
      /** @type {unknown} The latest check result. */
      const value = check();
      if (value) {
         return value;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
   }
   throw new Error(`Timed out after 1000 ms waiting for ${what}`);
}

/**
 * Send one raw POST with an exact body text and headers.
 * @param {number} port - The MCP port.
 * @param {string} text - The request body text.
 * @param {Record<string, string>} [headers] - Extra headers.
 * @returns {Promise<{ status: number }>} The response status.
 */
function postText(port, text, headers = {}) {
   return new Promise((resolve, reject) => {
      const req = http.request(
         {
            host: '127.0.0.1',
            port,
            path: '/claude-hook',
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), ...headers },
         },
         (res) => {
            res.resume();
            res.on('end', () => resolve({ status: res.statusCode }));
         },
      );
      req.on('error', reject);
      req.end(text);
   });
}

describe('claude hook route', () => {
   /** @type {{ io: import('socket.io').Server, ready: Promise<void>, dispose: () => void } | undefined} */
   let server;
   /** @type {{ close: () => void }[]} Clients to close. */
   let clients = [];
   /** @type {{ close: () => void } | undefined} A bare MCP server to close. */
   let bare;

   // The dispose waits for the terminal's command to end, which may take as long as a hook's default limit.
   afterEach(async () => {
      for (const client of clients) {
         client.close();
      }
      clients = [];
      bare?.close();
      bare = undefined;
      await server?.dispose();
      server = undefined;
   }, 20_000);

   /**
    * Start a sidecar with a scratch data folder.
    * @param {'full' | 'mcp-only'} [mode] - The server mode.
    * @returns {Promise<number>} The MCP port.
    */
   async function start(mode = 'full') {
      /** @type {string} The data folder, which also holds the recycle bin. */
      const dataFolder = scratchRoot('claudeRequests');
      /** @type {number} The loopback port the MCP server listens on. */
      const mcpPort = await reservePort();
      server = createWiretapServer(0, mcpPort, mode, {
         dataFolder,
         allowedOrigins: TEST_ALLOWED_ORIGINS,
         skills: { trash: fakeTrash(path.join(dataFolder, 'bin')) },
      });
      await server.ready;
      return mcpPort;
   }

   /**
    * Connect a client that records every request list it receives.
    * @returns {Promise<{ socket: object, lists: object[][] }>} The client and its lists.
    */
   async function connect() {
      /** @type {object[][]} The request lists received, oldest first. */
      const lists = [];
      const socket = ioClient(`http://127.0.0.1:${server.io.httpServer.address().port}`);
      socket.on(TERMINAL_REQUESTS, (payload) => lists.push(payload.requests));
      clients.push(socket);
      await new Promise((resolve) => socket.on('connect', resolve));
      return { socket, lists };
   }

   it('holds a permission request until a client answers', async () => {
      const mcpPort = await start();
      const { socket, lists } = await connect();
      const posted = raw(mcpPort, { path: '/claude-hook', body: BASH });
      await poll(() => lists.at(-1)?.length === 1, 'the open request');
      socket.emit(TERMINAL_ANSWER, { id: lists.at(-1)[0].id, allow: true });
      const response = await posted;
      expect(response.status).toBe(200);
      expect(JSON.parse(response.text)).toEqual(decision({ behavior: 'allow' }));
      await poll(() => lists.at(-1)?.length === 0, 'the empty list');
   });

   it('the first of two clients answers and both lists empty', async () => {
      const mcpPort = await start();
      const a = await connect();
      const b = await connect();
      const posted = raw(mcpPort, { path: '/claude-hook', body: BASH });
      await poll(() => a.lists.at(-1)?.length === 1 && b.lists.at(-1)?.length === 1, 'the open request');
      const { id } = a.lists.at(-1)[0];
      // Two sockets give no order between their messages, so the second answer is sent once the first one has
      // been applied; it then names a request the store no longer holds and changes nothing.
      a.socket.emit(TERMINAL_ANSWER, { id, allow: true });
      expect(JSON.parse((await posted).text)).toEqual(decision({ behavior: 'allow' }));
      b.socket.emit(TERMINAL_ANSWER, { id, allow: false });
      await poll(() => a.lists.at(-1)?.length === 0 && b.lists.at(-1)?.length === 0, 'both lists empty');
   });

   it('a client that connects later gets the open request', async () => {
      const mcpPort = await start();
      const first = await connect();
      raw(mcpPort, { path: '/claude-hook', body: BASH }).catch(() => undefined);
      await poll(() => first.lists.at(-1)?.length === 1, 'the open request');
      const late = await connect();
      await poll(() => late.lists.length > 0, 'the first list of the late client');
      expect(late.lists[0]).toHaveLength(1);
      expect(late.lists[0][0]).toMatchObject({ kind: 'permission', toolName: 'Bash' });
   });

   it('a closed hook connection removes the request', async () => {
      const mcpPort = await start();
      const { lists } = await connect();
      const controller = new AbortController();
      const posted = fetch(`http://127.0.0.1:${mcpPort}/claude-hook`, {
         method: 'POST',
         headers: { 'Content-Type': 'application/json' },
         body: JSON.stringify(BASH),
         signal: controller.signal,
      }).catch(() => undefined);
      await poll(() => lists.at(-1)?.length === 1, 'the open request');
      controller.abort();
      await posted;
      await poll(() => lists.at(-1)?.length === 0, 'the empty list');
   });

   it('the end of the terminal answers the request with no decision', async () => {
      const mcpPort = await start();
      const { socket, lists } = await connect();
      const posted = raw(mcpPort, { path: '/claude-hook', body: BASH });
      await poll(() => lists.at(-1)?.length === 1, 'the open request');
      socket.emit(TERMINAL_LAUNCH, { command: 'node --version', cols: 80, rows: 24 });
      const response = await posted;
      expect(response.status).toBe(200);
      expect(JSON.parse(response.text)).toEqual({});
      await poll(() => lists.at(-1)?.length === 0, 'the empty list');
   });

   it(
      'refuses a hostile Origin, a foreign Host, a GET and a body that is not JSON, ' +
         'and answers a big body with no decision',
      async () => {
         const mcpPort = await start();
         const { lists } = await connect();
         await poll(() => lists.length === 1, 'the connect-time list');
         const hostile = await raw(mcpPort, {
            path: '/claude-hook',
            body: BASH,
            headers: { Origin: 'http://evil.example' },
         });
         const foreign = await raw(mcpPort, { path: '/claude-hook', body: BASH, headers: { Host: 'evil.example' } });
         const get = await raw(mcpPort, { method: 'GET', path: '/claude-hook' });
         const big = await raw(mcpPort, { path: '/claude-hook', body: { pad: 'x'.repeat(1_048_576) } });
         const bad = await postText(mcpPort, '{not json');
         expect([hostile.status, foreign.status, get.status, big.status, bad.status]).toEqual([
            403,
            403,
            405,
            200,
            400,
         ]);
         expect(get.headers.allow).toBe('POST');
         // Socket events are handled in order, so a round trip proves no list was sent for the refused posts.
         await connect();
         expect(lists).toHaveLength(1);
      },
   );

   it('a terminal Enter takes the permission request off every list and keeps its hook connection open', async () => {
      const mcpPort = await start();
      const a = await connect();
      const b = await connect();
      a.socket.emit(TERMINAL_LAUNCH, {
         command: 'node tests/e2e/marker.js',
         cols: 80,
         rows: 24,
         cwd: REPOSITORY_ROOT,
      });
      let settled = false;
      const posted = raw(mcpPort, { path: '/claude-hook', body: BASH }).then((response) => {
         settled = true;
         return response;
      });
      await poll(() => a.lists.at(-1)?.length === 1 && b.lists.at(-1)?.length === 1, 'the open request');
      a.socket.emit(TERMINAL_INPUT, { data: '\r' });
      await poll(() => a.lists.at(-1)?.length === 0 && b.lists.at(-1)?.length === 0, 'both lists empty');
      const c = await connect();
      await poll(() => c.lists.length === 1, 'the connect-time list');
      expect(c.lists[0]).toEqual([]);
      expect(settled).toBe(false);
      const finish = await raw(mcpPort, { path: '/claude-hook', body: { ...BASH, hook_event_name: 'PostToolUse' } });
      expect(finish.status).toBe(200);
      const response = await posted;
      expect(response.status).toBe(200);
      expect(JSON.parse(response.text)).toEqual({});
      a.socket.emit(TERMINAL_CLOSE);
   });

   it('answers an oversize finish with no decision', async () => {
      const mcpPort = await start();
      const response = await raw(mcpPort, {
         path: '/claude-hook',
         body: {
            ...BASH,
            hook_event_name: 'PostToolUse',
            tool_input: { command: 'x'.repeat(1_048_576) },
         },
      });
      expect(response.status).toBe(200);
      expect(JSON.parse(response.text)).toEqual({});
   });

   it('answers an oversize permission request with no decision and stores nothing', async () => {
      const mcpPort = await start();
      const { lists } = await connect();
      await poll(() => lists.length === 1, 'the connect-time list');
      const response = await raw(mcpPort, {
         path: '/claude-hook',
         body: {
            ...BASH,
            tool_input: { command: 'x'.repeat(1_048_576) },
         },
      });
      expect(response.status).toBe(200);
      expect(JSON.parse(response.text)).toEqual({});
      // Socket events are handled in order, so a round trip proves no list was sent for the oversize request.
      await connect();
      expect(lists).toHaveLength(1);
   });

   it('a sweep post empties its session', async () => {
      const mcpPort = await start();
      const { lists } = await connect();
      const posted = raw(mcpPort, { path: '/claude-hook', body: BASH });
      await poll(() => lists.at(-1)?.length === 1, 'the open request');
      const sweep = await raw(mcpPort, {
         path: '/claude-hook',
         body: {
            hook_event_name: SWEEP_EVENTS[0],
            session_id: 's1',
         },
      });
      expect(sweep.status).toBe(200);
      expect(JSON.parse(sweep.text)).toEqual({});
      expect(JSON.parse((await posted).text)).toEqual({});
      await poll(() => lists.at(-1)?.length === 0, 'the empty list');
   });

   it('is absent in mcp-only mode', async () => {
      const mcpPort = await start('mcp-only');
      const response = await raw(mcpPort, { path: '/claude-hook', body: BASH });
      expect(response.status).toBe(404);
   });

   it('a waiting request outlives the idle and request timeouts', async () => {
      /** @type {Function[]} The answer listeners registered by the store. */
      const handlers = {};
      const claudeRequests = createClaudeRequests({ emit: () => undefined });
      claudeRequests.handleConnection({
         emit: () => undefined,
         on: (event, fn) => {
            handlers[event] = fn;
         },
      });
      const mcpPort = await reservePort();
      bare = startMcpServer(
         {
            invokeTool: () => undefined,
            invokeWithImages: () => undefined,
            tools: () => [],
            subscribe: () => () => undefined,
         },
         mcpPort,
         {
            dataFolder: scratchRoot('claudeRequests-mcp'),
            allowedOrigins: TEST_ALLOWED_ORIGINS,
            claudeRequests,
            limits: { requestTimeoutMs: 100, headersTimeoutMs: 100, timeoutCheckMs: 20, socketIdleMs: 50 },
         },
      );
      await bare.ready;
      const posted = raw(mcpPort, { path: '/claude-hook', body: BASH });
      await new Promise((resolve) => setTimeout(resolve, 400));
      // The only open request has the first id the store handed out; read it from a fresh connection's list.
      /** @type {object[]} The open requests. */
      let open = [];
      claudeRequests.handleConnection({
         emit: (_event, payload) => {
            open = payload.requests;
         },
         on: () => undefined,
      });
      handlers[TERMINAL_ANSWER]({ id: open[0].id, allow: true });
      const response = await posted;
      expect(response.status).toBe(200);
      expect(JSON.parse(response.text)).toEqual(decision({ behavior: 'allow' }));
   });
});
