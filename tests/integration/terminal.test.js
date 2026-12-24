// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest';
import { io as ioClient } from 'socket.io-client';
import * as pty from 'node-pty';
import { createWiretapServer } from '../../server/server.ts';
import { createTerminalManager } from '../../server/terminal.ts';
import {
   TERMINAL_LAUNCH,
   TERMINAL_INPUT,
   TERMINAL_CLOSE,
   TERMINAL_DATA,
   TERMINAL_EXIT,
} from '../../shared/protocol.js';
import { TEST_ALLOWED_ORIGINS, scratchRoot } from '../unit/backupTestHelpers.js';

/**
 * Resolve once accumulated TERMINAL_DATA satisfies a predicate, or reject on timeout. The wait ends just before
 * vitest's test limit (`testTimeout` of `vitest.config.mjs`), so a busy machine gets nearly the whole limit to start
 * the process and a hang still reports the output so far.
 * @param {object} client - The socket.io client.
 * @param {(acc: string) => boolean} predicate - Resolves when true.
 * @param {number} [ms] - Timeout ms.
 * @returns {Promise<string>} Accumulated output.
 */
function waitForData(client, predicate, ms = 18_000) {
   return new Promise((resolve, reject) => {
      let acc = '';
      const timer = setTimeout(() => reject(new Error(`timeout; got: ${JSON.stringify(acc)}`)), ms);
      client.on(TERMINAL_DATA, ({ chunk }) => {
         acc += chunk;
         if (predicate(acc)) {
            clearTimeout(timer);
            resolve(acc);
         }
      });
   });
}

describe('Wiretap sidecar terminal manager', () => {
   /** @type {{ io: import('socket.io').Server, ready: Promise<void>, dispose: () => void } | undefined} */
   let server;

   afterEach(async () => {
      if (server) {
         await new Promise((resolve) => server.io.close(resolve));
         server = undefined;
      }
   });

   it('launches a command and streams output, then exits', async () => {
      server = createWiretapServer(0, 0, 'full', {
         dataFolder: scratchRoot('terminal'),
         allowedOrigins: TEST_ALLOWED_ORIGINS,
      });
      await server.ready;
      const port = server.io.httpServer.address().port;
      const client = ioClient(`http://127.0.0.1:${port}`);
      await new Promise((r) => client.on('connect', r));

      const exited = new Promise((resolve) => client.on(TERMINAL_EXIT, resolve));
      const dataP = waitForData(client, (acc) => /v\d+\.\d+\.\d+/.test(acc));
      client.emit(TERMINAL_LAUNCH, { command: 'node --version', cols: 80, rows: 24 });

      const out = await dataP;
      const exit = await exited;
      client.close();
      expect(out).toMatch(/v\d+\.\d+\.\d+/);
      expect(exit.code).toBe(0);
   });

   it('forwards input to the PTY and closes on demand', async () => {
      server = createWiretapServer(0, 0, 'full', {
         dataFolder: scratchRoot('terminal'),
         allowedOrigins: TEST_ALLOWED_ORIGINS,
      });
      await server.ready;
      const port = server.io.httpServer.address().port;
      const client = ioClient(`http://127.0.0.1:${port}`);
      await new Promise((r) => client.on('connect', r));

      client.emit(TERMINAL_LAUNCH, { command: 'node', cols: 80, rows: 24 });
      await waitForData(client, (acc) => acc.includes('>'));
      const pong = waitForData(client, (acc) => acc.includes('PONG'));
      client.emit(TERMINAL_INPUT, { data: 'console.log("PONG")\r' });
      await pong;

      const exited = new Promise((resolve) => client.on(TERMINAL_EXIT, resolve));
      client.emit(TERMINAL_CLOSE, {});
      const exit = await exited;
      client.close();
      expect(exit).toBeTruthy();
   });

   // Only Windows holds a kill back until the first output; elsewhere the kill signals at once and nothing waits. The
   // test limit is above the sum of the product's limit and the wait below, so a slow machine fails on a named step.
   it.runIf(process.platform === 'win32')('has ended a command disposed before its first output', async () => {
      /** @type {import('node-pty').IPty | undefined} The real PTY. */
      let child;
      const emit = vi.fn();
      const handlers = {};
      const manager = createTerminalManager(
         { emit },
         (...args) => {
            child = pty.spawn(...args);
            return child;
         },
         { dataFolder: scratchRoot('terminal') },
      );
      manager.handleConnection({
         emit: () => undefined,
         on: (event, fn) => {
            handlers[event] = fn;
         },
      });
      handlers[TERMINAL_LAUNCH]({ command: 'node', cols: 80, rows: 24 });
      await manager.dispose();
      expect(
         emit.mock.calls.map(([event]) => event),
         'the dispose ended without the exit of the terminal',
      ).toContain(TERMINAL_EXIT);
      // A busy machine can still list a process for seconds after Windows accepted its end.
      await vi.waitFor(
         () => expect(() => process.kill(child.pid, 0), 'Windows still lists the command').toThrow('ESRCH'),
         { timeout: 15_000 },
      );
   }, 60_000);
});
