// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest';
import net from 'node:net';
import { io as ioClient } from 'socket.io-client';
import { createWiretapServer } from '../../server/server.ts';
import { TerminalConnection } from '~/bridge/TerminalConnection.svelte.js';
import { reservePort } from '../portPool.js';
import { TEST_ALLOWED_ORIGINS, scratchRoot } from '../unit/backupTestHelpers.js';

/**
 * @typedef {object} TcpRelay
 * @property {number} port - The loopback port the relay listens on.
 * @property {() => void} vanish - Cut the client off as a closing page does: refuse new connections, destroy all.
 */

/**
 * Start a TCP relay in front of the sidecar, so a test can cut every connection the client made at once without
 * knowing which Engine.IO transport each one carries. The first bytes of a connection hold its HTTP request, whose
 * `Host` is rewritten to the sidecar's port, because the sidecar refuses a handshake that names any other.
 * @param {number} targetPort - The sidecar's Socket.IO port.
 * @returns {Promise<TcpRelay>} The listening relay.
 */
async function startRelay(targetPort) {
   /** @type {Set<net.Socket>} Every open socket on either side of the relay. */
   const open = new Set();
   /** @type {net.Server} The relay server. */
   const relay = net.createServer((inbound) => {
      /** @type {net.Socket} The relayed connection to the sidecar. */
      const outbound = net.connect(targetPort, '127.0.0.1');
      for (const socket of [inbound, outbound]) {
         open.add(socket);
         socket.on('close', () => open.delete(socket));
         socket.on('error', () => undefined);
      }
      inbound.once('data', (head) => {
         outbound.write(head.toString('latin1').replace(/^Host: .*$/im, `Host: 127.0.0.1:${targetPort}`), 'latin1');
         inbound.pipe(outbound);
      });
      outbound.pipe(inbound);
   });
   /** @type {number} The relay's port. */
   const port = await reservePort();
   await new Promise((resolve) => relay.listen(port, '127.0.0.1', resolve));
   return {
      port,
      vanish() {
         relay.close();
         for (const socket of open) {
            socket.destroy();
         }
      },
   };
}

/**
 * Retry a check every 20 ms until it returns true, failing after 1000 ms.
 * @param {() => boolean} check - The condition to evaluate.
 * @param {string} what - A description used in the timeout error.
 * @returns {Promise<void>} Resolves once the check is true.
 */
async function poll(check, what) {
   /** @type {number} The epoch-millisecond time after which the poll fails. */
   const deadline = Date.now() + 1000;
   while (!check()) {
      if (Date.now() > deadline) {
         throw new Error(`Timed out after 1000 ms waiting for ${what}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
   }
}

/** @type {Array<() => void>} Cleanups of the current test, run after it. */
const cleanups = [];

afterEach(() => {
   for (const cleanup of cleanups.splice(0).reverse()) {
      cleanup();
   }
});

describe('TerminalConnection against the real sidecar', () => {
   it('is dropped by the sidecar at once when its page vanishes right after connecting', async () => {
      /** @type {number} The sidecar's Socket.IO port. */
      const port = await reservePort();
      /** @type {ReturnType<typeof createWiretapServer>} The sidecar under test. */
      const server = createWiretapServer(port, 0, 'mcp-only', {
         dataFolder: scratchRoot('terminalConnectionDrop'),
         allowedOrigins: TEST_ALLOWED_ORIGINS,
      });
      cleanups.push(() => server.dispose());
      await server.ready;
      /** @type {string[]} The disconnect reason of every socket the sidecar saw close. */
      const reasons = [];
      server.io.on('connection', (socket) => {
         socket.on('disconnect', (reason) => reasons.push(reason));
      });
      /** @type {TcpRelay} The relay the client connects through. */
      const relay = await startRelay(port);
      cleanups.push(() => relay.vanish());
      /** @type {TerminalConnection} The client under test. */
      const connection = new TerminalConnection();
      /** @type {import('socket.io-client').Socket | undefined} The client's socket. */
      let socket;
      connection.onSocket((created) => {
         socket = created;
      });
      connection.connect(`http://127.0.0.1:${relay.port}`, ioClient);
      cleanups.push(() => socket?.disconnect());
      await new Promise((resolve) => socket.once('connect', resolve));

      relay.vanish();

      await poll(() => reasons.length === 1, 'the sidecar to drop the vanished socket');
      expect(reasons).toEqual(['transport close']);
      expect(server.io.sockets.sockets.size).toBe(0);
   });
});
