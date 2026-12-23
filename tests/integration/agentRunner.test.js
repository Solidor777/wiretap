// @vitest-environment node
/**
 * The agent runner inside the real sidecar: `createWiretapServer` with the agent option reads the agent file of its
 * data folder, starts the runner once both ports are bound and stops it first on `dispose()`. The fake launcher's
 * login connects a Socket.IO client to the address it is given and identifies as an agent endpoint.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { io as ioClient } from 'socket.io-client';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createWiretapServer } from '../../server/server.ts';
import { BRIDGE_IDENTIFY, PROTOCOL_VERSION } from '../../shared/protocol.js';
import { reservePort } from '../portPool.js';
import { TEST_ALLOWED_ORIGINS, scratchRoot } from '../unit/backupTestHelpers.js';

// The start of every runner log line.
const AGENT_PREFIX = 'Wiretap agent | ';

/**
 * Report whether something accepts TCP connections on a loopback port.
 * @param {number} port - The loopback port to probe.
 * @returns {Promise<boolean>} True when a connection was accepted.
 */
function isListening(port) {
   return new Promise((resolve) => {
      /** @type {import('node:net').Socket} The probing connection. */
      const probe = net.connect({
         port,
         host: '127.0.0.1',
      });
      probe.once('connect', () => {
         probe.destroy();
         resolve(true);
      });
      probe.once('error', () => resolve(false));
   });
}

/**
 * Create a data folder, with an agent file for user `MOCK_AGENT` when asked.
 * @param {boolean} withFile - Whether to write the agent file.
 * @returns {string} The absolute path of the new folder.
 */
function agentDataFolder(withFile) {
   /** @type {string} The new data folder. */
   const dataFolder = scratchRoot('agentRunner');
   if (withFile) {
      fs.writeFileSync(path.join(dataFolder, 'agent.json'), JSON.stringify({ user: 'MOCK_AGENT' }));
   }
   return dataFolder;
}

/**
 * Build a fake launcher. Its browser's login connects a Socket.IO client to the sidecar address it is given and
 * identifies as the agent endpoint of user `u-agent`; closing the browser closes that client, as a closed browser
 * drops its page's connection.
 * @returns {object} The launcher, the browser's `close` spy, the clients and the `close` call count each client had
 * seen when it saw its disconnect.
 */
function makeLauncher() {
   const fake = {
      clients: [],
      closesAtDisconnect: [],
      close: vi.fn(async () => {
         for (const client of fake.clients) {
            client.close();
         }
      }),
      launcher: {
         launch: vi.fn(async () => ({
            login: async (config, sidecarUrl) => {
               /** @type {ReturnType<typeof ioClient>} The agent page's connection. */
               const client = ioClient(sidecarUrl);
               fake.clients.push(client);
               client.on('disconnect', () => {
                  fake.closesAtDisconnect.push(fake.close.mock.calls.length);
               });
               await new Promise((resolve) => client.once('connect', resolve));
               await client.emitWithAck(BRIDGE_IDENTIFY, {
                  protocolVersion: PROTOCOL_VERSION,
                  userId: 'u-agent',
                  userName: 'MOCK_AGENT',
                  isGM: true,
                  kind: 'agent',
                  dom: true,
               });
               return {
                  ok: true,
                  session: {
                     userId: 'u-agent',
                     role: 3,
                     onLost: () => undefined,
                     close: async () => undefined,
                  },
               };
            },
            onDisconnected: () => undefined,
            close: fake.close,
         })),
      },
   };
   return fake;
}

describe('the sidecar with the agent option', () => {
   /** @type {ReturnType<typeof createWiretapServer> | undefined} The sidecar of the running test. */
   let server;
   /** @type {boolean} Whether the running test already disposed its sidecar. */
   let disposed;
   /** @type {ReturnType<typeof makeLauncher> | undefined} The launcher of the running test. */
   let fake;

   afterEach(() => {
      if (server !== undefined && !disposed) {
         server.dispose();
      }
      for (const client of fake?.clients ?? []) {
         client.close();
      }
      server = undefined;
      fake = undefined;
      vi.restoreAllMocks();
   });

   /**
    * Start a sidecar in MCP-only mode on a reserved MCP port.
    * @param {string} dataFolder - The data folder of the sidecar.
    * @param {object} [agent] - The agent option, or undefined for none.
    * @returns {Promise<{ socketPort: number, mcpPort: number }>} Both bound ports.
    */
   async function startServer(dataFolder, agent) {
      disposed = false;
      /** @type {number} The reserved MCP port. */
      const mcpPort = await reservePort();
      server = createWiretapServer(0, mcpPort, 'mcp-only', {
         dataFolder,
         allowedOrigins: TEST_ALLOWED_ORIGINS,
         ...(agent === undefined ? {} : { agent }),
      });
      await server.ready;
      return {
         socketPort: server.io.httpServer.address().port,
         mcpPort,
      };
   }

   it('starts the runner after both ports are bound and becomes ready', async () => {
      fake = makeLauncher();
      /** @type {string[]} The runner's log lines. */
      const lines = [];
      const { socketPort } = await startServer(agentDataFolder(true), {
         launcher: fake.launcher,
         log: (line) => lines.push(line),
      });
      await vi.waitFor(() => expect(lines).toContain(`${AGENT_PREFIX}ready`));
      expect(fake.clients[0].io.uri).toBe(`http://127.0.0.1:${socketPort}`);
      expect(server.bridge.hasEndpoint('agent', 'u-agent')).toBe(true);
   });

   it('dispose stops the runner before the servers close', async () => {
      fake = makeLauncher();
      /** @type {string[]} The runner's log lines. */
      const lines = [];
      const { socketPort, mcpPort } = await startServer(agentDataFolder(true), {
         launcher: fake.launcher,
         log: (line) => lines.push(line),
      });
      await vi.waitFor(() => expect(lines).toContain(`${AGENT_PREFIX}ready`));
      /** @type {import('vitest').MockInstance} The spy on the bridge step of `dispose()`. */
      const bridgeDispose = vi.spyOn(server.bridge, 'dispose');
      /** @type {Function} The fake browser close that drops the agent page's connection. */
      const closeBrowser = fake.close.getMockImplementation();
      // The bridge step runs before the Socket.IO step in `dispose()`, so a browser close that sees no bridge
      // disposal also ran before the servers closed. The http server's `listening` flag cannot show this: Socket.IO's
      // `close()` clears it only after the call returns.
      /** @type {number[]} The bridge disposal count each browser close saw. */
      const bridgeDisposalsAtClose = [];
      fake.close.mockImplementation(async () => {
         bridgeDisposalsAtClose.push(bridgeDispose.mock.calls.length);
         await closeBrowser();
      });

      server.dispose();
      disposed = true;
      expect(fake.close).toHaveBeenCalledTimes(1);
      expect(bridgeDisposalsAtClose).toEqual([0]);
      expect(lines).toContain(`${AGENT_PREFIX}stopped`);
      await vi.waitFor(() => expect(fake.closesAtDisconnect).toEqual([1]));
      await vi.waitFor(async () => expect(await isListening(socketPort)).toBe(false));
      await vi.waitFor(async () => expect(await isListening(mcpPort)).toBe(false));
   });

   it('runs without an agent when the file is missing', async () => {
      fake = makeLauncher();
      /** @type {string} A data folder with no agent file. */
      const dataFolder = agentDataFolder(false);
      /** @type {string[]} The runner's log lines. */
      const lines = [];
      const { mcpPort } = await startServer(dataFolder, {
         launcher: fake.launcher,
         log: (line) => lines.push(line),
      });
      await vi.waitFor(() => expect(lines).toEqual([
         `${AGENT_PREFIX}no agent file: create ${path.join(dataFolder, 'agent.json')} with { "user": `
            + '"<Foundry user name>" } to run the agent',
      ]));
      expect(fake.launcher.launch).not.toHaveBeenCalled();

      /** @type {Client} An MCP client whose connect sends an initialize. */
      const client = new Client({
         name: 'MOCK_CLIENT',
         version: '1.0.0',
      });
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${mcpPort}/mcp`)));
      expect(client.getServerVersion()).toBeDefined();
      await client.close();
   });

   it('reads nothing without the agent option', async () => {
      /** @type {import('vitest').MockInstance} The console spy that sees every sidecar line. */
      const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      await startServer(agentDataFolder(true));
      server.dispose();
      disposed = true;
      expect(consoleLog.mock.calls.filter(([line]) => String(line).startsWith(AGENT_PREFIX))).toEqual([]);
   });
});
