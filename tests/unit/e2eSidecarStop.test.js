// @vitest-environment node
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { killAndAwaitTree, launch, processTree, stopSidecar, waitForProcessesGone } from '../e2e/sidecar.js';
import { reservePort } from '../portPool.js';
import { scratchRoot } from './backupTestHelpers.js';

/**
 * @typedef {import('../e2e/sidecar.js').ProcessRow} ProcessRow
 */

/** @type {ProcessRow[]} A synthetic process table: a sidecar tree under 100 and two unrelated processes. */
const TABLE = [
   {
      pid: 100,
      parentPid: 1,
      name: 'cmd.exe',
      started: '10',
      handles: 40,
      connections: 0,
   },
   {
      pid: 101,
      parentPid: 100,
      name: 'node.exe',
      started: '11',
      handles: 40,
      connections: 0,
   },
   {
      pid: 102,
      parentPid: 101,
      name: 'chrome.exe',
      started: '12',
      handles: 40,
      connections: 0,
   },
   {
      pid: 103,
      parentPid: 102,
      name: 'chrome.exe',
      started: '13',
      handles: 40,
      connections: 0,
   },
   {
      pid: 200,
      parentPid: 1,
      name: 'chrome.exe',
      started: '20',
      handles: 40,
      connections: 0,
   },
   {
      pid: 201,
      parentPid: 200,
      name: 'chrome.exe',
      started: '21',
      handles: 40,
      connections: 0,
   },
];

/** @type {{ limitMs: number, stepMs: number, readLimitMs: number }} Short wait bounds for the tests. */
const BOUNDS = {
   limitMs: 50,
   stepMs: 1,
   readLimitMs: 50,
};

/** @type {number} The limit of a test whose read never settles: a stop without a read bound runs into it. */
const STALLED_READ_TEST_LIMIT_MS = 2000;

/**
 * Read a process table that never arrives, as a stalled WMI query does.
 * @returns {Promise<ProcessRow[]>} A promise that never settles.
 */
function stalledRead() {
   return new Promise(() => {});
}

describe('processTree', () => {
   it('lists the root and every descendant, and no other process', () => {
      expect(processTree(TABLE, 100).map((row) => row.pid).sort()).toEqual([
         100,
         101,
         102,
         103,
      ]);
   });

   it('skips a child whose start is older than its parent, which is a reused parent id', () => {
      /** @type {ProcessRow[]} A table where pid 300 names a parent id now reused by a later process. */
      const table = [
         ...TABLE,
         {
            pid: 300,
            parentPid: 101,
            name: 'other.exe',
            started: '5',
            handles: 40,
            connections: 0,
         },
      ];
      expect(processTree(table, 100).map((row) => row.pid)).not.toContain(300);
   });

   it('is empty when the root is gone', () => {
      expect(processTree(TABLE, 999)).toEqual([]);
   });
});

describe('waitForProcessesGone', () => {
   it('resolves once none of the processes is listed any more', async () => {
      /** @type {number} How many times the table was read. */
      let reads = 0;
      /**
       * Read a table that keeps the tree for two reads, then only the others.
       * @returns {Promise<ProcessRow[]>} The table of this read.
       */
      const read = async () => {
         reads++;
         return reads <= 2 ? TABLE : TABLE.filter((row) => row.pid >= 200);
      };
      await waitForProcessesGone(processTree(TABLE, 100), read, BOUNDS);
      expect(reads).toBe(3);
   });

   it('counts a listed id with another start time as a new process, not the awaited one', async () => {
      /**
       * Read a table where id 102 belongs to a later process.
       * @returns {Promise<ProcessRow[]>} The table of this read.
       */
      const read = async () => [
         {
            pid: 102,
            parentPid: 1,
            name: 'notepad.exe',
            started: '99',
            handles: 40,
            connections: 0,
         },
      ];
      await expect(waitForProcessesGone(processTree(TABLE, 100), read, BOUNDS)).resolves.toBeUndefined();
   });

   it('counts a listed process as ended only once it holds no handle and no connection', async () => {
      /** @type {number} How many times the table was read. */
      let reads = 0;
      /**
       * Read a table where the tree's terminated processes stay listed without handles, and one of them keeps a
       * connection open for the first read.
       * @returns {Promise<ProcessRow[]>} The table of this read.
       */
      const read = async () => {
         reads++;
         return TABLE.map((row) => ({
            ...row,
            handles: 0,
            connections: row.pid === 103 && reads === 1 ? 1 : 0,
         }));
      };
      await waitForProcessesGone(processTree(TABLE, 100), read, BOUNDS);
      expect(reads).toBe(2);
   });

   it('rejects naming each process still alive after the limit', async () => {
      /**
       * Read a table where the two Chrome processes of the tree stay.
       * @returns {Promise<ProcessRow[]>} The table of this read.
       */
      const read = async () => TABLE.filter((row) => row.pid === 102 || row.pid === 103);
      await expect(waitForProcessesGone(processTree(TABLE, 100), read, BOUNDS)).rejects.toThrow(
         'e2e sidecar: processes still alive 50 ms after taskkill: chrome.exe 102, chrome.exe 103',
      );
   });

   it('rejects when a table read does not finish within its limit', async () => {
      await expect(waitForProcessesGone(processTree(TABLE, 100), stalledRead, BOUNDS)).rejects.toThrow(
         'e2e sidecar: process table read took over 50 ms',
      );
   }, STALLED_READ_TEST_LIMIT_MS);
});

describe('killAndAwaitTree', () => {
   /**
    * Record the calls of a fake process table reader, tree kill and running child, in order.
    * @param {() => Promise<ProcessRow[]>} read - The reader whose calls are recorded.
    * @returns {{ calls: string[], read: () => Promise<ProcessRow[]>, kill: (pid: number) => void, child: object }} The
    * call record, the recording reader, the recording tree kill and a running child that records its own kill.
    */
   const fakes = (read) => {
      /** @type {string[]} The calls made, as `read`, `kill <pid>` or `end child`. */
      const calls = [];
      return {
         calls,
         read: async () => {
            calls.push('read');
            return read();
         },
         kill: (pid) => {
            calls.push(`kill ${pid}`);
         },
         child: {
            pid: 100,
            exitCode: null,
            signalCode: null,
            kill: () => {
               calls.push('end child');
               return true;
            },
         },
      };
   };

   it.each([
      [
         'an exit code',
         {
            pid: 100,
            exitCode: 0,
            signalCode: null,
         },
      ],
      [
         'a signal',
         {
            pid: 100,
            exitCode: null,
            signalCode: 'SIGTERM',
         },
      ],
   ])('neither kills nor waits when the child has already exited with %s', async (_label, child) => {
      /** @type {ReturnType<typeof fakes>} Fakes that would see the tree under 100 forever. */
      const fake = fakes(async () => TABLE);
      await killAndAwaitTree(child, {
         ...fake,
         ...BOUNDS,
      });
      expect(fake.calls).toEqual([]);
   });

   it('neither kills nor waits when the child exits while the table is read', async () => {
      /** @type {{ pid: number, exitCode: number | null, signalCode: string | null }} A child that exits mid-read. */
      const child = {
         pid: 100,
         exitCode: null,
         signalCode: null,
      };
      /** @type {ReturnType<typeof fakes>} Fakes whose read sees the child exit and the tree under 100 forever. */
      const fake = fakes(async () => {
         child.exitCode = 0;
         return TABLE;
      });
      await killAndAwaitTree(child, {
         ...fake,
         ...BOUNDS,
      });
      expect(fake.calls).toEqual(['read']);
   });

   it('reads the tree before the kill and waits until it has ended', async () => {
      /** @type {number} How many times the table was read. */
      let reads = 0;
      /** @type {ReturnType<typeof fakes>} Fakes whose tree is gone from the third read on. */
      const fake = fakes(async () => {
         reads++;
         return reads <= 2 ? TABLE : TABLE.filter((row) => row.pid >= 200);
      });
      await killAndAwaitTree(fake.child, {
         ...fake,
         ...BOUNDS,
      });
      expect(fake.calls).toEqual([
         'read',
         'kill 100',
         'end child',
         'read',
         'read',
      ]);
   });

   it('kills even when the table read fails, then reports the read error', async () => {
      /** @type {Error} The error of the failing read. */
      const readError = new Error('table unreadable');
      /** @type {ReturnType<typeof fakes>} Fakes whose every read fails. */
      const fake = fakes(async () => {
         throw readError;
      });
      /** @type {Promise<void>} The stop whose rejection is checked. */
      const ending = killAndAwaitTree(fake.child, {
         ...fake,
         ...BOUNDS,
      });
      await expect(ending).rejects.toThrow('e2e sidecar: process table read failed before taskkill of 100');
      await expect(ending).rejects.toHaveProperty('cause', readError);
      expect(fake.calls).toEqual([
         'read',
         'kill 100',
         'end child',
      ]);
   });

   it('kills when the table read before the kill stalls, then reports the overlong read', async () => {
      /** @type {ReturnType<typeof fakes>} Fakes whose every read never settles. */
      const fake = fakes(stalledRead);
      /** @type {Promise<void>} The stop whose rejection is checked. */
      const ending = killAndAwaitTree(fake.child, {
         ...fake,
         ...BOUNDS,
      });
      await expect(ending).rejects.toThrow('e2e sidecar: process table read failed before taskkill of 100');
      await expect(ending).rejects.toHaveProperty('cause.message', 'e2e sidecar: process table read took over 50 ms');
      expect(fake.calls).toEqual([
         'read',
         'kill 100',
         'end child',
      ]);
   }, STALLED_READ_TEST_LIMIT_MS);
});

/** @type {number} The per-test limit of a test that starts and stops a real process: table reads and a kill. */
const PROCESS_TEST_LIMIT_MS = 60_000;

/**
 * Report whether a loopback port accepts a connection now.
 * @param {number} port - The port to try.
 * @returns {Promise<boolean>} True when a connection was accepted.
 */
function isListening(port) {
   return new Promise((resolve) => {
      /** @type {net.Socket} The probe connection. */
      const socket = net.connect(port, '127.0.0.1');
      socket.once('connect', () => {
         socket.destroy();
         resolve(true);
      });
      socket.once('error', () => {
         socket.destroy();
         resolve(false);
      });
   });
}

/**
 * Write the script of a stand-in sidecar that listens on one loopback port until it is ended. It sends its process id
 * to each connection, and exits when a connection sends it any byte, so a test whose stop failed can still end it
 * (`endStandIn`). Launched with a channel, it closes its server when the channel closes, and so exits with code 0.
 * @param {number} port - The port it listens on.
 * @returns {string} The path of the script, in a new scratch root, for `launch`.
 */
function standInScript(port) {
   /** @type {string} The scratch directory of the script. */
   const root = scratchRoot('e2e-sidecar-stop');
   /** @type {string} The script path. */
   const script = path.join(root, 'standIn.mjs');
   fs.mkdirSync(root, { recursive: true });
   fs.writeFileSync(script, [
      'import net from \'node:net\';',
      'const server = net.createServer((socket) => {',
      '   socket.on(\'error\', () => {});',
      '   socket.on(\'data\', () => process.exit());',
      '   socket.write(String(process.pid));',
      `}).listen(${port}, '127.0.0.1');`,
      'process.once(\'disconnect\', () => server.close());',
   ].join('\n'));
   return script;
}

/**
 * Read the process id a stand-in sidecar sends to a connection.
 * @param {number} port - The port the stand-in listens on.
 * @returns {Promise<number>} The id of the process that listens on the port.
 */
function standInPid(port) {
   return new Promise((resolve, reject) => {
      /** @type {net.Socket} The connection the id arrives on. */
      const socket = net.connect(port, '127.0.0.1');
      socket.once('data', (data) => {
         socket.destroy();
         resolve(Number(data));
      });
      socket.once('error', reject);
   });
}

/**
 * End a stand-in sidecar that still listens, by sending it one byte, and wait until its port no longer accepts.
 * @param {number} port - The port the stand-in listens on.
 * @returns {Promise<void>} Resolves once nothing listens on the port.
 */
async function endStandIn(port) {
   if (!(await isListening(port))) {
      return;
   }
   await new Promise((resolve) => {
      /** @type {net.Socket} The connection that tells the stand-in to exit. */
      const socket = net.connect(port, '127.0.0.1', () => {
         socket.end('x');
      });
      socket.once('close', resolve);
      socket.once('error', resolve);
   });
   await expect.poll(() => isListening(port), {
      timeout: 10_000,
      interval: 50,
   }).toBe(false);
}

describe('a launched sidecar', () => {
   it('is the spawned child itself, and a stop whose table read and tree kill fail still ends it', async () => {
      /** @type {number} The port the stand-in sidecar binds. */
      const port = await reservePort();
      try {
         /** @type {import('node:child_process').ChildProcess} The launched stand-in. */
         const child = await launch(standInScript(port), [port]);
         expect(await standInPid(port)).toBe(child.pid);
         /** @type {Promise<void>} The stop whose outcome is checked. */
         const stopping = stopSidecar(child, {
            read: async () => {
               throw new Error('table unreadable');
            },
            kill: () => {},
         });
         if (process.platform === 'win32') {
            await expect(stopping).rejects.toThrow('e2e sidecar: process table read failed before taskkill of');
         } else {
            // Other systems signal the process group and read no process table.
            await stopping;
         }
         expect(await isListening(port)).toBe(false);
      } finally {
         await endStandIn(port);
      }
   }, PROCESS_TEST_LIMIT_MS);

   it('closes by itself when it was launched to, and is not killed then', async () => {
      /** @type {number} The port the stand-in sidecar binds. */
      const port = await reservePort();
      /** @type {number[]} The ids given to the tree kill. */
      const killed = [];
      try {
         /** @type {import('node:child_process').ChildProcess} The launched stand-in. */
         const child = await launch(standInScript(port), [port], true);
         await stopSidecar(child, {
            read: async () => [],
            kill: (pid) => {
               killed.push(pid);
            },
         });
         expect(child.exitCode).toBe(0);
         expect(killed).toEqual([]);
         expect(await isListening(port)).toBe(false);
      } finally {
         await endStandIn(port);
      }
   }, PROCESS_TEST_LIMIT_MS);
});

describe('stopSidecar while a launch is in progress', () => {
   it('stops a sidecar whose launch has not returned yet, so a timed-out start leaves nothing running', async () => {
      /** @type {number} The port the stand-in sidecar binds. */
      const bound = await reservePort();
      /** @type {number} A second awaited port that nothing binds, so the launch never returns by itself. */
      const unbound = await reservePort();
      /** @type {Promise<unknown>} The launch, still awaiting its second port when the stop runs. */
      const launching = launch(standInScript(bound), [
         bound,
         unbound,
      ]);
      launching.catch(() => {});
      try {
         await expect.poll(() => isListening(bound), {
            timeout: 10_000,
            interval: 50,
         }).toBe(true);
         await stopSidecar(undefined);
         expect(await isListening(bound)).toBe(false);
         await expect(launching).rejects.toThrow('e2e sidecar: stopped while starting');
      } finally {
         // A stop that failed leaves the stand-in running; ending it here keeps a failing run from orphaning it.
         await endStandIn(bound);
      }
   }, PROCESS_TEST_LIMIT_MS);

   it('never spawns a sidecar whose launch is stopped while it waits for a port to be freed', async () => {
      /** @type {number} The port the stand-in sidecar would bind; held by this test while the launch waits. */
      const port = await reservePort();
      /** @type {net.Server} The server holding the port. */
      const holder = net.createServer();
      await new Promise((resolve) => holder.listen(port, '127.0.0.1', resolve));
      try {
         /** @type {Promise<unknown>} The launch, waiting for the held port. */
         const launching = launch(standInScript(port), [port]);
         launching.catch(() => {});
         await stopSidecar(undefined);
         // The port is still held, so the rejection comes before any spawn could have happened.
         await expect(launching).rejects.toThrow('e2e sidecar: stopped while starting');
      } finally {
         await new Promise((resolve) => holder.close(resolve));
      }
      expect(await isListening(port)).toBe(false);
   }, PROCESS_TEST_LIMIT_MS);
});
