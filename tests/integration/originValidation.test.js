// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest';
import http from 'node:http';
import net from 'node:net';
import { io as ioClient } from 'socket.io-client';
import { createWiretapServer } from '../../server/server.ts';
import { reservePort } from '../portPool.js';
import { TEST_ALLOWED_ORIGINS, scratchRoot } from '../unit/backupTestHelpers.js';

describe('origin validation', () => {
   /** @type {ReturnType<typeof createWiretapServer> | undefined} The server under test. */
   let server;
   /** @type {object[]} The clients opened by the test. */
   let clients = [];
   /** @type {number} The MCP port of the server under test. */
   let mcpPort;
   /** @type {number} The Socket.IO port of the server under test. */
   let socketPort;

   afterEach(() => {
      clients.forEach((client) => client.close());
      clients = [];
      server?.dispose();
      server = undefined;
   });

   /**
    * Start a server in mcp-only mode and record both ports.
    * @param {string[]} [allowedOrigins] - The page origins the server accepts.
    * @returns {Promise<void>} Resolves once both ports are bound.
    */
   async function start(allowedOrigins = TEST_ALLOWED_ORIGINS) {
      mcpPort = await reservePort();
      server = createWiretapServer(0, mcpPort, 'mcp-only', {
         dataFolder: scratchRoot('originValidation'),
         allowedOrigins,
      });
      await server.ready;
      socketPort = server.io.httpServer.address().port;
   }

   /**
    * Try to connect a Socket.IO client over the WebSocket transport with an optional Origin header.
    * @param {string | undefined} origin - The Origin header to send; undefined sends none.
    * @returns {Promise<{ connected: boolean, error?: string }>} Whether the handshake was accepted.
    */
   function tryConnect(origin) {
      return new Promise((resolve) => {
         /** @type {import('socket.io-client').Socket} The client under test. */
         const client = ioClient(`http://127.0.0.1:${socketPort}`, {
            transports: ['websocket'],
            reconnection: false,
            extraHeaders: origin === undefined ? {} : { Origin: origin },
         });
         clients.push(client);
         client.on('connect', () => resolve({ connected: true }));
         client.on('connect_error', (error) => resolve({ connected: false, error: error.message }));
      });
   }

   /**
    * Ask for a Socket.IO session with a raw HTTP polling request.
    * @param {object} request - What the request differs in from a local process's.
    * @param {Record<string, string>} [request.headers] - Headers taken verbatim.
    * @param {string} [request.hostName] - The name sent in the `Host` header, with the bound port.
    * @param {string} [request.query] - Text added to the query string.
    * @returns {Promise<{ status: number | undefined, body: string }>} The HTTP status and the response body.
    */
   function pollingHandshake({ headers = {}, hostName = '127.0.0.1', query = '' }) {
      return new Promise((resolve, reject) => {
         http
            .get(
               {
                  host: '127.0.0.1',
                  port: socketPort,
                  path: `/socket.io/?EIO=4&transport=polling${query}`,
                  headers: {
                     Host: `${hostName}:${socketPort}`,
                     ...headers,
                  },
               },
               (res) => {
                  /** @type {string} The accumulated response body. */
                  let body = '';
                  res.on('data', (chunk) => (body += chunk));
                  res.on('end', () => resolve({ status: res.statusCode, body }));
               },
            )
            .on('error', reject);
      });
   }

   /**
    * Send a raw JSON-RPC POST to the MCP endpoint with explicit headers.
    * @param {Record<string, string>} headers - Request headers; `Host` and `Origin` are taken verbatim.
    * @returns {Promise<number>} The HTTP status code.
    */
   function mcpPost(headers) {
      return new Promise((resolve, reject) => {
         /** @type {string} The JSON-RPC body. */
         const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
         const req = http.request(
            {
               host: '127.0.0.1',
               port: mcpPort,
               path: '/mcp',
               method: 'POST',
               headers: {
                  'Content-Type': 'application/json',
                  Accept: 'application/json, text/event-stream',
                  'Content-Length': Buffer.byteLength(body),
                  ...headers,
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

   it('accepts only the origins the server was given', async () => {
      await start(['http://localhost:31000']);
      expect((await tryConnect('http://localhost:31000')).connected).toBe(true);
      expect(await mcpPost({ Origin: 'http://localhost:31000' })).not.toBe(403);
      expect((await tryConnect('http://localhost:30000')).connected).toBe(false);
      expect(await mcpPost({ Origin: 'http://localhost:30000' })).toBe(403);
   });

   it('refuses a Socket.IO handshake carrying a hostile Origin', async () => {
      await start();
      expect((await tryConnect('http://evil.example')).connected).toBe(false);
   });

   it.each([
      [
         'a hostile Origin',
         { headers: { Origin: 'http://evil.example' } },
         'Origin not allowed',
      ],
      [
         'no Origin and the Host of a name pointed at 127.0.0.1',
         { hostName: 'evil.example' },
         'Host not allowed',
      ],
      [
         'no Origin and a JSONP query, as a script tag of any page sends it',
         { query: '&j=0' },
         'JSONP not allowed',
      ],
   ])('answers a polling handshake with %s with 403', async (label, request, message) => {
      await start();
      const response = await pollingHandshake(request);
      expect(response.status).toBe(403);
      expect(JSON.parse(response.body)).toEqual({
         code: 4,
         message,
      });
   });

   it('logs refused handshakes under a throttle of 10 per window, truncating the origin to 64 bytes', async () => {
      await start();
      /** @type {import('vitest').MockInstance} The console sink spy. */
      const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      try {
         const long = `http://${'a'.repeat(200)}.example`;
         for (let i = 0; i < 12; i++) {
            await tryConnect(i === 0 ? long : `http://evil${i}.example`);
         }
         const refusals = spy.mock.calls.map((call) => String(call[0])).filter((l) => l.includes('refused Origin'));
         expect(refusals).toHaveLength(10);
         expect(Buffer.byteLength(refusals[0].split('refused Origin ')[1], 'utf8')).toBeLessThanOrEqual(66);
         expect(refusals[0]).not.toContain('a'.repeat(100));
      } finally {
         spy.mockRestore();
      }
   });

   it('accepts a Socket.IO handshake with no Origin header', async () => {
      await start();
      expect((await tryConnect(undefined)).connected).toBe(true);
   });

   it('answers 403 to an /mcp request carrying a hostile Origin', async () => {
      await start();
      expect(await mcpPost({ Origin: 'http://evil.example' })).toBe(403);
   });

   it('answers 403 to an /mcp request whose Host is not loopback with the MCP port', async () => {
      await start();
      expect(await mcpPost({ Host: 'evil.example' })).toBe(403);
      expect(await mcpPost({ Host: '127.0.0.1:1' })).toBe(403);
   });

   it.each(['127.0.0.1', 'localhost'])('does not refuse an /mcp request with Host %s:<mcpPort>', async (host) => {
      await start();
      expect(await mcpPost({ Host: `${host}:${mcpPort}` })).not.toBe(403);
   });
});
