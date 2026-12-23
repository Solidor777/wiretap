// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest';
import net from 'node:net';
import path from 'node:path';
import { reservePort } from '../portPool.js';
import { TEST_ALLOWED_ORIGINS, fakeTrash, scratchRoot } from '../unit/backupTestHelpers.js';

/** @type {{ terminalThrows: boolean, mcpCloseThrows: boolean }} Failure switches read by the mocked modules. */
const failures = vi.hoisted(() => ({ terminalThrows: false, mcpCloseThrows: false }));

vi.mock('../../server/terminal.ts', () => ({
   createTerminalManager: () => ({
      handleConnection: () => {},
      dispose: () => {
         if (failures.terminalThrows) {
            throw new Error('terminal dispose failed');
         }
      },
   }),
}));

// The real MCP server is started and really closed; the wrapper only throws afterwards, so no listener leaks.
vi.mock('../../server/mcp.ts', async (importOriginal) => {
   const actual = await importOriginal();
   return {
      ...actual,
      startMcpServer: (bridge, port, options) => {
         const handle = actual.startMcpServer(bridge, port, options);
         return {
            ready: handle.ready,
            close: () => {
               handle.close();
               if (failures.mcpCloseThrows) {
                  throw new Error('mcp close failed');
               }
            },
         };
      },
   };
});

const { createWiretapServer } = await import('../../server/server.ts');

/**
 * Report whether something accepts TCP connections on a loopback port.
 * @param {number} port - The loopback port to probe.
 * @returns {Promise<boolean>} True when a connection was accepted.
 */
function isListening(port) {
   return new Promise((resolve) => {
      /** @type {import('node:net').Socket} The probing connection. */
      const probe = net.connect({ port, host: '127.0.0.1' });
      probe.once('connect', () => {
         probe.destroy();
         resolve(true);
      });
      probe.once('error', () => resolve(false));
   });
}

/**
 * Retry an async check every 20 ms until it returns true, failing after 1000 ms.
 * @param {() => Promise<boolean>} check - The condition to evaluate.
 * @param {string} what - A description used in the timeout error.
 * @returns {Promise<void>} Resolves once the check returned true.
 */
async function poll(check, what) {
   /** @type {number} The epoch-millisecond time after which the poll fails. */
   const deadline = Date.now() + 1000;
   while (Date.now() < deadline) {
      if (await check()) {
         return;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
   }
   throw new Error(`Timed out after 1000 ms waiting for ${what}`);
}

/**
 * Build the file options of one test's sidecar: a new data folder and a skill folder recycle bin stand-in inside it, so
 * no test runs the real `trash`.
 * @returns {{ dataFolder: string, allowedOrigins: string[], skills: { trash: Function } }} The sidecar options.
 */
function scratchOptions() {
   /** @type {string} The new data folder. */
   const dataFolder = scratchRoot('serverDispose');
   return {
      dataFolder,
      allowedOrigins: TEST_ALLOWED_ORIGINS,
      skills: { trash: fakeTrash(path.join(dataFolder, 'bin')) },
   };
}

describe('createWiretapServer dispose ordering', () => {
   afterEach(() => {
      failures.terminalThrows = false;
      failures.mcpCloseThrows = false;
   });

   it('releases both ports when terminal.dispose throws', async () => {
      failures.terminalThrows = true;
      /** @type {number} The MCP port under test. */
      const mcpPort = await reservePort();
      const server = createWiretapServer(0, mcpPort, 'full', scratchOptions());
      await server.ready;
      /** @type {number} The Socket.IO port assigned to the server. */
      const socketPort = server.io.httpServer.address().port;
      await poll(() => isListening(mcpPort), 'the MCP port to accept connections');

      await expect(server.dispose()).rejects.toThrow('terminal dispose failed');
      await poll(async () => !(await isListening(mcpPort)), 'the MCP port to be released');
      await poll(async () => !(await isListening(socketPort)), 'the socket port to be released');
   });

   it('still closes the Socket.IO server when mcp.close throws', async () => {
      failures.mcpCloseThrows = true;
      /** @type {number} The MCP port under test. */
      const mcpPort = await reservePort();
      const server = createWiretapServer(0, mcpPort, 'full', scratchOptions());
      await server.ready;
      /** @type {number} The Socket.IO port assigned to the server. */
      const socketPort = server.io.httpServer.address().port;
      expect(await isListening(socketPort)).toBe(true);

      await expect(server.dispose()).rejects.toThrow('mcp close failed');
      await poll(async () => !(await isListening(socketPort)), 'the socket port to be released');
   });
});
