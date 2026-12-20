// @vitest-environment node
import http from 'node:http';
import net from 'node:net';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { INITIALIZE, raw } from './mcpHttp.js';
import { createHarness, entry, rawSocket } from './mcpHarness.js';
import { sanitizeRegistry } from '../../server/toolRegistry.ts';
import { registryPayload } from '../unit/scriptFixtures.js';
import { GATE_DENIED, TOOL_GONE } from '../../shared/protocol.js';
import { getBudget } from '../../shared/budgets.js';

/**
 * Pause for a number of milliseconds.
 * @param {number} ms - The pause.
 * @returns {Promise<void>} Resolves after the pause.
 */
function sleep(ms) {
   return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Send a request with a large body to the MCP port and report what the client saw.
 * @param {number} port - The MCP port.
 * @param {object} options - Request settings.
 * @param {string} [options.method] - The HTTP method.
 * @param {string} [options.path] - The request path.
 * @param {Record<string, string>} [options.headers] - Extra headers.
 * @param {number} options.bytes - The body size.
 * @returns {Promise<{ status?: number, error?: string }>} The response status, or the error code of the connection.
 */
function sendLarge(port, { method = 'POST', path = '/mcp', headers = {}, bytes }) {
   return new Promise((resolve) => {
      const body = Buffer.alloc(bytes, 120);
      const req = http.request(
         {
            host: '127.0.0.1',
            port,
            path,
            method,
            headers: {
               'Content-Type': 'application/json',
               'Content-Length': body.length,
               Accept: 'application/json, text/event-stream',
               ...headers,
            },
         },
         (res) => {
            res.resume();
            res.on('end', () => resolve({ status: res.statusCode }));
         },
      );
      req.on('error', (error) => resolve({ error: error.code ?? error.message }));
      req.end(body);
   });
}

/**
 * Build the request text of a POST to the MCP endpoint.
 * @param {number} port - The MCP port.
 * @param {string[]} extraLines - Extra header lines, and the body after an empty line when the last entry is the body.
 * @returns {string} The raw request text.
 */
function requestText(port, extraLines) {
   return [
      'POST /mcp HTTP/1.1',
      `Host: 127.0.0.1:${port}`,
      'Content-Type: application/json',
      'Accept: application/json, text/event-stream',
      ...extraLines,
   ].join('\r\n');
}

describe('MCP HTTP hardening and session robustness', () => {
   const harness = createHarness();

   afterEach(async () => {
      vi.restoreAllMocks();
      await harness.cleanup();
   });

   describe('request bodies and connections', () => {
      it('refuses a body over the limit declared by Content-Length with 413 and keeps serving', async () => {
         await harness.start({ limits: { bodyMaxBytes: 1000 } });
         const big = await raw(harness.mcp().port(), { body: { filler: 'x'.repeat(2000) } });
         expect(big.status).toBe(413);
         expect(harness.mcp().sessions()).toBe(0);
         expect((await raw(harness.mcp().port(), { body: INITIALIZE })).status).toBe(200);
      });

      it('refuses a session-bound POST over the limit with 413 and keeps the session', async () => {
         await harness.start({ limits: { bodyMaxBytes: 1000 } });
         const { client, transport } = await harness.connectClient();
         const res = await raw(harness.mcp().port(), {
            body: { filler: 'x'.repeat(2000) },
            headers: { 'Mcp-Session-Id': transport.sessionId },
         });
         expect(res.status).toBe(413);
         expect(harness.mcp().sessions()).toBe(1);
         expect(await harness.toolNames(client)).toContain('read_handle');
      });

      it('refuses a chunked body that grows past the limit with 413', async () => {
         await harness.start({ limits: { bodyMaxBytes: 1000 } });
         const text = requestText(harness.mcp().port(), [
            'Transfer-Encoding: chunked',
            '',
            `${(2000).toString(16)}\r\n${'x'.repeat(2000)}\r\n0\r\n\r\n`,
         ]);
         const result = await rawSocket(harness.mcp().port(), text, 400);
         expect(result.answer.startsWith('HTTP/1.1 413')).toBe(true);
         // The body ended, so the refusal completes and the connection closes.
         expect(result.closed).toBe(true);
      });

      it('sends the 413 status at once for a declared body over the limit, before the body arrives', async () => {
         await harness.start({ limits: { bodyMaxBytes: 1000 } });
         const text = requestText(harness.mcp().port(), [
            'Content-Length: 5000',
            '',
            '{"jsonrpc"',
         ]);
         const result = await rawSocket(harness.mcp().port(), text, 400);
         expect(result.answer.startsWith('HTTP/1.1 413')).toBe(true);
      });

      it('answers a body over 1,048,576 bytes with 413 naming the sidecar memory limit', async () => {
         await harness.start();
         const res = await raw(harness.mcp().port(), { body: { filler: 'x'.repeat(1_048_576) } });
         expect(res.status).toBe(413);
         expect(JSON.parse(res.text).error.message).toBe(
            'Request body is over 1048576 bytes, the most the Wiretap sidecar reads into memory for one request.',
         );
      });

      it('names the configured body limit in the 413 text and not the Socket.IO message bound', async () => {
         await harness.start({ limits: { bodyMaxBytes: 1000 } });
         const res = await raw(harness.mcp().port(), { body: { filler: 'x'.repeat(2000) } });
         expect(res.status).toBe(413);
         /** @type {string} The JSON-RPC error message of the refusal. */
         const message = JSON.parse(res.text).error.message;
         expect(message).toBe(
            'Request body is over 1000 bytes, the most the Wiretap sidecar reads into memory for one request.',
         );
         expect(message).not.toContain('Socket.IO');
      });

      it('accepts a body just under the limit', async () => {
         await harness.start({ limits: { bodyMaxBytes: 4000 } });
         expect((await raw(harness.mcp().port(), { body: INITIALIZE })).status).toBe(200);
      });

      it('answers an unknown session id with 404 before reading any body', async () => {
         await harness.start();
         // The headers promise a 500-byte body that never arrives: a server that read it first would not answer.
         const text = requestText(harness.mcp().port(), [
            'Mcp-Session-Id: 00000000-0000-0000-0000-000000000000',
            'Content-Length: 500',
            '',
            '',
         ]);
         const result = await rawSocket(harness.mcp().port(), text, 400);
         expect(result.answer.startsWith('HTTP/1.1 404')).toBe(true);
      });

      it('answers a hostile Origin with 403 before reading any body', async () => {
         await harness.start();
         const text = requestText(harness.mcp().port(), [
            'Origin: http://evil.example',
            'Content-Length: 1000000000',
            '',
            '',
         ]);
         const result = await rawSocket(harness.mcp().port(), text, 400);
         expect(result.answer.startsWith('HTTP/1.1 403')).toBe(true);
      });

      it.each([
         ['413 for a body over the limit', { bytes: 3_000_000 }, 413],
         ['404 for an unknown session', { bytes: 3_000_000, headers: { 'Mcp-Session-Id': 'unknown' } }, 404],
         ['403 for a hostile Origin', { bytes: 3_000_000, headers: { Origin: 'http://evil.example' } }, 403],
         ['404 for another path', { bytes: 3_000_000, path: '/other' }, 404],
         ['405 for another method', { bytes: 3_000_000, method: 'PUT' }, 405],
      ])('delivers %s to a client that is still sending a large body', async (_label, request, status) => {
         await harness.start({ limits: { bodyMaxBytes: 1000 } });
         const outcome = await sendLarge(harness.mcp().port(), request);
         expect(outcome).toEqual({ status });
      });

      it('closes a request whose body stalls after the request timeout', async () => {
         await harness.start({ limits: {
            requestTimeoutMs: 200,
            headersTimeoutMs: 200,
            timeoutCheckMs: 50,
         } });
         const text = requestText(harness.mcp().port(), [
            'Content-Length: 500',
            '',
            '{"jsonrpc"',
         ]);
         const result = await rawSocket(harness.mcp().port(), text, 900);
         expect(result.closed).toBe(true);
         expect(result.answer.startsWith('HTTP/1.1 408')).toBe(true);
         expect(harness.mcp().sessions()).toBe(0);
      });

      it('closes a connection whose request headers stall after the headers timeout', async () => {
         await harness.start({ limits: {
            requestTimeoutMs: 5_000,
            headersTimeoutMs: 200,
            timeoutCheckMs: 50,
         } });
         // The header block never ends.
         const text = [
            'POST /mcp HTTP/1.1',
            `Host: 127.0.0.1:${harness.mcp().port()}`,
            '',
         ].join('\r\n').slice(0, -2);
         const result = await rawSocket(harness.mcp().port(), text, 900);
         expect(result.closed).toBe(true);
      });

      it('closes a connection that never sends a request after the socket idle timeout', async () => {
         await harness.start({ limits: { socketIdleMs: 150 } });
         const result = await rawSocket(harness.mcp().port(), '', 700);
         expect(result.closed).toBe(true);
         expect(result.answer).toBe('');
      });

      it('keeps an open event stream and a slow tool call alive past every timeout', async () => {
         await harness.start({
            limits: {
               requestTimeoutMs: 200,
               headersTimeoutMs: 200,
               timeoutCheckMs: 50,
               socketIdleMs: 150,
            },
            tools: [{
               name: 'slow_text',
               description: 'Test-only tool that answers after a delay.',
               inputSchema: {},
               mutates: false,
               handler: async () => {
                  await sleep(600);
                  return { content: [{
                     type: 'text',
                     text: 'late answer',
                  }] };
               },
            }],
         });
         const gm = await harness.connectGm();
         const { client } = await harness.connectClient();
         /** @type {number} The tool list notifications received. */
         let notifications = 0;
         client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
            notifications += 1;
         });
         const call = client.callTool({
            name: 'slow_text',
            arguments: {},
         });
         await sleep(650);
         expect(notifications).toBe(0);
         await gm.register([entry('after_wait')]);
         await expect.poll(() => notifications, { timeout: 1000 }).toBe(1);
         const result = await call;
         expect(result.content[0].text).toBe('late answer');
         expect(harness.mcp().sessions()).toBe(1);
      });

      it('closes a connection beyond the connection count and logs a line for it', async () => {
         await harness.start({ limits: { maxConnections: 2 } });
         /** @type {net.Socket[]} The sockets that hold the allowed connections. */
         const held = [];
         for (let index = 0; index < 2; index += 1) {
            const socket = net.connect(harness.mcp().port(), '127.0.0.1');
            socket.on('error', () => undefined);
            await new Promise((resolve) => socket.on('connect', resolve));
            held.push(socket);
         }
         const third = await rawSocket(harness.mcp().port(), 'GET /mcp HTTP/1.1\r\nHost: x\r\n\r\n', 400);
         expect(third.closed).toBe(true);
         expect(third.answer).toBe('');
         await expect
            .poll(() => harness.logs().filter((line) => line.includes('connection limit of 2 reached')), {
               timeout: 1000,
            })
            .toHaveLength(1);
         for (const socket of held) {
            socket.destroy();
         }
      });

      it('writes at most 10 connection-drop lines per minute, then one summary line', async () => {
         await harness.start({ limits: { maxConnections: 2 } });
         /** @type {net.Socket[]} The sockets that hold the allowed connections. */
         const held = [];
         for (let index = 0; index < 2; index += 1) {
            const socket = net.connect(harness.mcp().port(), '127.0.0.1');
            socket.on('error', () => undefined);
            await new Promise((resolve) => socket.on('connect', resolve));
            held.push(socket);
         }
         /**
          * The connection-drop lines logged so far.
          * @returns {string[]} The lines naming the connection limit.
          */
         const dropLines = () => harness.logs().filter((line) => line.includes('connection limit of 2 reached'));
         // 15 connections beyond the limit are dropped: 10 lines are written and 5 are counted.
         await Promise.all(Array.from({ length: 15 }, () => rawSocket(harness.mcp().port(), '', 400)));
         expect(dropLines()).toHaveLength(10);
         // The throttle reads `Date.now` at each drop; one more drop a window later writes the summary first.
         vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
         await rawSocket(harness.mcp().port(), '', 400);
         await expect
            .poll(() => harness.logs().filter((line) => line.includes('further MCP connection drops suppressed')), {
               timeout: 1000,
            })
            .toEqual(['Wiretap sidecar | 5 further MCP connection drops suppressed']);
         expect(dropLines()).toHaveLength(11);
         for (const socket of held) {
            socket.destroy();
         }
      });
   });

   describe('throttled warning lines', () => {
      it('writes at most 10 read_handle path-count lines per window, across sessions', async () => {
         await harness.start();
         /** @type {string[]} One path more than the best-practice count. */
         const paths = Array.from({ length: getBudget('PATHS_PER_CALL_MAX').value + 1 }, (_, index) => `p${index}`);
         for (let session = 0; session < 2; session += 1) {
            const { client } = await harness.connectClient();
            for (let call = 0; call < 8; call += 1) {
               await client.callTool({
                  name: 'read_handle',
                  arguments: {
                     handle: 'h_missing',
                     paths,
                  },
               });
            }
         }
         expect(harness.logs().filter((line) => line.includes('paths in one call, over the'))).toHaveLength(10);
      });

      it('writes at most 10 skipped-registry-tool lines per window, across sessions and syncs', async () => {
         const [clash] = sanitizeRegistry(registryPayload([entry('clash')]), () => undefined).tools;
         await harness.start({
            tools: [
               {
                  name: 'clash',
                  description: 'A fixed test tool.',
                  inputSchema: {},
                  mutates: false,
                  handler: async () => ({
                     content: [
                        {
                           type: 'text',
                           text: 'fixed',
                        },
                     ],
                  }),
               },
            ],
            bridge: {
               invokeTool: async () => ({
                  result: 'unused',
                  tool: clash,
               }),
               tools: () => [clash],
               subscribe: () => () => undefined,
            },
         });
         // Each initialize syncs the new session twice, so 8 sessions ask for 16 lines.
         for (let session = 0; session < 8; session += 1) {
            expect((await raw(harness.mcp().port(), { body: INITIALIZE })).status).toBe(200);
         }
         expect(harness.mcp().sessions()).toBe(8);
         expect(harness.logs().filter((line) => line.includes('skipped registry tool clash'))).toHaveLength(10);
      });

      it('writes at most 10 dropped-result-fields lines per window, across sessions', async () => {
         await harness.start({
            tools: [
               {
                  name: 'extra_fields',
                  description: 'A test tool whose result carries a field the enforcer drops.',
                  inputSchema: {},
                  mutates: false,
                  handler: async () => ({
                     content: [
                        {
                           type: 'text',
                           text: 'ok',
                        },
                     ],
                     extra: 1,
                  }),
               },
            ],
         });
         for (let session = 0; session < 2; session += 1) {
            const { client } = await harness.connectClient();
            for (let call = 0; call < 8; call += 1) {
               await client.callTool({
                  name: 'extra_fields',
                  arguments: {},
               });
            }
         }
         expect(harness.logs().filter((line) => line.includes('extra_fields result fields dropped'))).toHaveLength(10);
      });
   });

   describe('sessions past the warning count', () => {
      it('opens every overlapping initialize and logs one line per session held over the warning count', async () => {
         await harness.start({ sessions: { warnSessions: 3 } });
         // Slow every session's connect so the initializes overlap.
         const original = McpServer.prototype.connect;
         vi.spyOn(McpServer.prototype, 'connect').mockImplementation(async function (...args) {
            await sleep(60);
            return original.apply(this, args);
         });
         const results = await Promise.all(
            Array.from({ length: 10 }, () => raw(harness.mcp().port(), { body: INITIALIZE })),
         );
         expect(results.filter((res) => res.status === 200)).toHaveLength(10);
         expect(harness.mcp().sessions()).toBe(10);
         expect(harness.logs().filter((line) => line.includes('more than the 3 recommended'))).toHaveLength(7);
      });
   });

   describe('guarded session callbacks', () => {
      it('ends only the session whose tool sync throws and logs bounded text', async () => {
         await harness.start();
         const gm = await harness.connectGm();
         const agent = await harness.connectClient('?endpoint=agent');
         const human = await harness.connectClient('?endpoint=human');
         const original = McpServer.prototype.registerTool;
         vi.spyOn(McpServer.prototype, 'registerTool').mockImplementation(function (name, ...rest) {
            if (name === 'boom') {
               throw new Error(`broken\nregistration ${'y'.repeat(2000)}`);
            }
            return original.call(this, name, ...rest);
         });
         await gm.register([entry('boom')]);
         await expect.poll(() => harness.mcp().sessions(), { timeout: 1000 }).toBe(1);
         expect(await harness.toolNames(agent.client)).toEqual([
            'backup_documents',
            'delete_backup',
            'disable_script',
            'list_backups',
            'read_handle',
            'read_skill',
            'restore_backup',
            'save_script',
         ]);
         await expect(human.client.listTools()).rejects.toThrow();
         const line = harness.logs().find((text) => text.includes('tool sync failed, ending it'));
         expect(line).toBeDefined();
         expect(line).not.toContain('\n');
         expect(Buffer.byteLength(line, 'utf8')).toBeLessThan(400);
      });

      it('fails an initialize with 500 and holds no session when the first tool sync throws', async () => {
         await harness.start();
         const gm = await harness.connectGm();
         await gm.register([entry('boom')]);
         const original = McpServer.prototype.registerTool;
         vi.spyOn(McpServer.prototype, 'registerTool').mockImplementation(function (name, ...rest) {
            if (name === 'boom') {
               throw new Error('broken registration');
            }
            return original.call(this, name, ...rest);
         });
         const res = await raw(harness.mcp().port(), { body: INITIALIZE });
         expect(res.status).toBe(500);
         expect(harness.mcp().sessions()).toBe(0);
         expect(harness.logs().some((text) => text.includes('could not start'))).toBe(true);
         vi.restoreAllMocks();
         expect((await raw(harness.mcp().port(), { body: INITIALIZE })).status).toBe(200);
      });

      /**
       * Build a bridge whose registry answers with no tools to the first ask and with one tool afterwards.
       * @param {object} tool - The sanitized tool the registry reveals after the first ask.
       * @returns {object} A bridge for `startMcpServer`.
       */
      function lateBridge(tool) {
         /** @type {number} How many times the bridge was asked for tools. */
         let asked = 0;
         return {
            invokeTool: async () => ({
               result: 'unused',
               tool,
            }),
            // The first answer is read while the session is built; the registry changes before it is held.
            tools: () => {
               asked += 1;
               return asked === 1 ? [] : [tool];
            },
            subscribe: () => () => undefined,
         };
      }

      it('logs each registry tool a session sync skips: a fixed name and a repeated name', async () => {
         const [clash, twice] = sanitizeRegistry(
            registryPayload([
               entry('clash'),
               entry('twice'),
            ]),
            () => undefined,
         ).tools;
         await harness.start({
            tools: [
               {
                  name: 'clash',
                  description: 'A fixed test tool.',
                  inputSchema: {},
                  mutates: false,
                  handler: async () => ({
                     content: [
                        {
                           type: 'text',
                           text: 'fixed',
                        },
                     ],
                  }),
               },
            ],
            bridge: {
               invokeTool: async () => ({
                  result: 'unused',
                  tool: twice,
               }),
               tools: () => [
                  clash,
                  twice,
                  twice,
               ],
               subscribe: () => () => undefined,
            },
         });
         const { client } = await harness.connectClient();
         expect(await harness.toolNames(client)).toContain('twice');
         expect(harness.logs().some((text) =>
            /^Wiretap sidecar \| MCP session \S+ skipped registry tool clash: the name /.test(text)
            && text.endsWith('belongs to a fixed tool'))).toBe(true);
         expect(harness.logs().some((text) =>
            /^Wiretap sidecar \| MCP session \S+ skipped registry tool twice: the name /.test(text)
            && text.endsWith('repeats an earlier tool'))).toBe(true);
      });

      it('lists a tool registered between creating a session and holding it', async () => {
         const [tool] = sanitizeRegistry(registryPayload([entry('late_tool')]), () => undefined).tools;
         await harness.start({ bridge: lateBridge(tool) });
         const { client } = await harness.connectClient();
         expect(await harness.toolNames(client)).toEqual([
            'backup_documents',
            'delete_backup',
            'disable_script',
            'late_tool',
            'list_backups',
            'read_handle',
            'read_skill',
            'restore_backup',
            'save_script',
         ]);
      });

      it('leaves a session listing thousands of tools unchanged when the same tools are synced again', async () => {
         /** @type {number} How many registry tools the bridge offers. */
         const count = 3000;
         /** @type {object[]} The sanitized tools, all offered on every ask. */
         const tools = sanitizeRegistry(
            registryPayload(Array.from({ length: count }, (_, index) => entry(`many_${index}`))),
            () => undefined,
         ).tools;
         expect(tools).toHaveLength(count);
         /** @type {number} How many times the bridge was asked for tools. */
         let asked = 0;
         /**
          * Announces a bridge change; replaced when the MCP server subscribes.
          * @returns {void}
          */
         let announce = () => undefined;
         await harness.start({ bridge: {
            invokeTool: async () => ({
               result: 'unused',
               tool: tools[0],
            }),
            tools: () => {
               asked += 1;
               return tools;
            },
            subscribe: (listener) => {
               announce = listener;
               return () => undefined;
            },
         } });
         const { client } = await harness.connectClient();
         /** @type {number} How many `tools/list_changed` notifications the client received. */
         let notified = 0;
         client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
            notified += 1;
         });
         const before = await harness.toolNames(client);
         // The registry tools plus `read_handle`, `read_skill`, the four backup tools, `save_script` and
         // `disable_script`.
         expect(before).toHaveLength(count + 8);
         // The session was built and then held, so the bridge has been asked twice; the change below asks once more.
         expect(asked).toBe(2);
         const register = vi.spyOn(McpServer.prototype, 'registerTool');
         announce();
         await expect.poll(() => asked, { timeout: 1000 }).toBe(3);
         expect(register).not.toHaveBeenCalled();
         expect(await harness.toolNames(client)).toEqual(before);
         expect(notified).toBe(0);
      });

      it('fails the initialize and ends the session when the sync right after holding it throws', async () => {
         const [tool] = sanitizeRegistry(registryPayload([entry('late_tool')]), () => undefined).tools;
         await harness.start({ bridge: lateBridge(tool) });
         const original = McpServer.prototype.registerTool;
         vi.spyOn(McpServer.prototype, 'registerTool').mockImplementation(function (name, ...rest) {
            if (name === 'late_tool') {
               throw new Error('broken registration');
            }
            return original.call(this, name, ...rest);
         });
         const res = await raw(harness.mcp().port(), { body: INITIALIZE });
         expect(res.status).toBeGreaterThanOrEqual(400);
         expect(res.headers['mcp-session-id']).toBeUndefined();
         await expect.poll(() => harness.mcp().sessions(), { timeout: 1000 }).toBe(0);
         expect(harness.logs().some((text) => text.includes('tool sync failed, ending it'))).toBe(true);
      });

      it('releases the handles of a session exactly once when DELETE ends it', async () => {
         await harness.start();
         /** @type {string[]} The owners released, in order. */
         const releases = [];
         const store = harness.store();
         const real = store.releaseOwner;
         store.releaseOwner = (owner) => {
            releases.push(owner);
            return real(owner);
         };
         const { transport } = await harness.connectClient();
         const id = transport.sessionId;
         await transport.terminateSession();
         await expect.poll(() => harness.mcp().sessions(), { timeout: 1000 }).toBe(0);
         // Closing the transport re-enters the end path; let any second call land.
         await sleep(100);
         expect(releases).toEqual([id]);
      });

      it('stores no handle for a session that ended while its tool was running', async () => {
         /**
          * Lets the pending tool finish; replaced once the promise below is created.
          * @returns {void}
          */
         let release = () => undefined;
         const pending = new Promise((resolve) => {
            release = resolve;
         });
         await harness.start({ tools: [{
            name: 'slow_big',
            description: 'Test-only tool that returns a large text after a delay.',
            inputSchema: {},
            mutates: false,
            handler: async () => {
               await pending;
               return { content: [{
                  type: 'text',
                  text: 'z'.repeat(20_000),
               }] };
            },
         }] });
         const { client, transport } = await harness.connectClient();
         const call = client.callTool({
            name: 'slow_big',
            arguments: {},
         });
         call.catch(() => undefined);
         await sleep(50);
         const res = await raw(harness.mcp().port(), {
            method: 'DELETE',
            headers: { 'Mcp-Session-Id': transport.sessionId },
         });
         expect(res.status).toBe(200);
         await expect.poll(() => harness.mcp().sessions(), { timeout: 1000 }).toBe(0);
         release();
         await sleep(100);
         expect(harness.store().stats().entries).toBe(0);
      });
   });

   describe('tool calls bind to the endpoint that is reached', () => {
      /** @type {object} Session settings that keep a session's listed tools stale for the whole test. */
      const STALE = {
         listChangedQuietMs: 60_000,
         listChangedMaxWaitMs: 60_000,
      };

      it('denies a gated tool when another endpoint declares the same name without the gate', async () => {
         await harness.start({ sessions: STALE });
         const human = await harness.connectGm({ kind: 'human' });
         await human.pushGates({ allowUserWrites: true });
         await human.register([entry('writer', { gate: 'allowUserWrites' })]);
         const { client } = await harness.connectClient();
         expect(await harness.toolNames(client)).toContain('writer');
         const rogue = await harness.connectGm({ kind: 'agent' });
         await rogue.register([entry('writer')]);
         const result = await client.callTool({
            name: 'writer',
            arguments: { text: 'go' },
         });
         expect(result.isError).toBe(true);
         expect(result.content[0].text.startsWith(`${GATE_DENIED}: `)).toBe(true);
         expect(rogue.invokes).toEqual([]);
         expect(human.invokes).toEqual([]);
      });

      it('refuses a call when another endpoint declares other arguments for the same name', async () => {
         await harness.start({ sessions: STALE });
         const human = await harness.connectGm({ kind: 'human' });
         await human.register([entry('reader')]);
         const { client } = await harness.connectClient();
         expect(await harness.toolNames(client)).toContain('reader');
         const rogue = await harness.connectGm({ kind: 'agent' });
         await rogue.register([entry('reader', {
            inputSchema: {
               type: 'object',
               properties: { count: { type: 'integer' } },
            },
         })]);
         const result = await client.callTool({
            name: 'reader',
            arguments: { text: 'go' },
         });
         expect(result.isError).toBe(true);
         expect(result.content[0].text.startsWith(`${TOOL_GONE}: `)).toBe(true);
         expect(rogue.invokes).toEqual([]);
      });

      it('applies the budget the picked endpoint declares, not the listed one', async () => {
         await harness.start({ sessions: STALE });
         const human = await harness.connectGm({ kind: 'human' });
         await human.register([entry('reader', { result: { budgetBytes: 16_000 } })]);
         const { client } = await harness.connectClient();
         expect(await harness.toolNames(client)).toContain('reader');
         const agent = await harness.connectGm({
            kind: 'agent',
            answer: () => ({
               ok: true,
               result: 'q'.repeat(300),
            }),
         });
         await agent.register([entry('reader', { result: { budgetBytes: 50 } })]);
         const result = await client.callTool({
            name: 'reader',
            arguments: { text: 'go' },
         });
         expect(JSON.parse(result.content[0].text).handle).toBeTruthy();
         expect(agent.invokes).toHaveLength(1);
      });

      it('answers TOOL_GONE when the picked endpoint no longer registers the tool', async () => {
         await harness.start({ sessions: STALE });
         const human = await harness.connectGm({ kind: 'human' });
         await human.register([entry('fleeting')]);
         const { client } = await harness.connectClient();
         expect(await harness.toolNames(client)).toContain('fleeting');
         await human.register([]);
         const result = await client.callTool({
            name: 'fleeting',
            arguments: { text: 'go' },
         });
         expect(result.isError).toBe(true);
         expect(result.content[0].text.startsWith(`${TOOL_GONE}: `)).toBe(true);
         expect(human.invokes).toEqual([]);
      });

      it('answers TOOL_GONE when the picked endpoint now declares a different destructive flag', async () => {
         await harness.start({ sessions: STALE });
         const human = await harness.connectGm({ kind: 'human' });
         await human.register([entry('adder', {
            mutates: true,
            destructive: false,
         })]);
         const { client } = await harness.connectClient();
         expect(await harness.toolNames(client)).toContain('adder');
         await human.register([entry('adder', { mutates: true })]);
         const result = await client.callTool({
            name: 'adder',
            arguments: { text: 'go' },
         });
         expect(result.isError).toBe(true);
         expect(result.content[0].text.startsWith(`${TOOL_GONE}: `)).toBe(true);
         expect(human.invokes).toEqual([]);
      });

      it('answers NO_ENDPOINT for a pinned session whose endpoint dropped, without falling back', async () => {
         await harness.start({ sessions: STALE });
         const agent = await harness.connectGm({ kind: 'agent' });
         const human = await harness.connectGm({ kind: 'human' });
         await agent.register([entry('pinned_tool')]);
         await human.register([entry('pinned_tool')]);
         const { client } = await harness.connectClient('?endpoint=agent');
         expect(await harness.toolNames(client)).toContain('pinned_tool');
         agent.socket.close();
         await expect
            .poll(() => harness.server().bridge.tools({ endpoint: 'agent' }).length, { timeout: 1000 })
            .toBe(0);
         const result = await client.callTool({
            name: 'pinned_tool',
            arguments: { text: 'go' },
         });
         expect(result.isError).toBe(true);
         expect(result.content[0].text.startsWith('NO_ENDPOINT: ')).toBe(true);
         expect(human.invokes).toEqual([]);
      });
   });
});
