import { describe, it, expect } from 'vitest';
import { killAndAwaitTree, processTree, waitForProcessesGone } from '../e2e/sidecar.js';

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
   },
   {
      pid: 101,
      parentPid: 100,
      name: 'node.exe',
      started: '11',
   },
   {
      pid: 102,
      parentPid: 101,
      name: 'chrome.exe',
      started: '12',
   },
   {
      pid: 103,
      parentPid: 102,
      name: 'chrome.exe',
      started: '13',
   },
   {
      pid: 200,
      parentPid: 1,
      name: 'chrome.exe',
      started: '20',
   },
   {
      pid: 201,
      parentPid: 200,
      name: 'chrome.exe',
      started: '21',
   },
];

/** @type {{ limitMs: number, stepMs: number }} Short wait bounds for the tests. */
const BOUNDS = {
   limitMs: 50,
   stepMs: 1,
};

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
         },
      ];
      await expect(waitForProcessesGone(processTree(TABLE, 100), read, BOUNDS)).resolves.toBeUndefined();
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
});

describe('killAndAwaitTree', () => {
   /**
    * Record the calls of a fake process table reader and kill, in order.
    * @param {() => Promise<ProcessRow[]>} read - The reader whose calls are recorded.
    * @returns {{ calls: string[], read: () => Promise<ProcessRow[]>, kill: (pid: number) => void }} The call
    * record, the recording reader and the recording kill.
    */
   const fakes = (read) => {
      /** @type {string[]} The calls made, as `read` or `kill <pid>`. */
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
      await killAndAwaitTree({
         pid: 100,
         exitCode: null,
         signalCode: null,
      }, {
         ...fake,
         ...BOUNDS,
      });
      expect(fake.calls).toEqual([
         'read',
         'kill 100',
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
      const ending = killAndAwaitTree({
         pid: 100,
         exitCode: null,
         signalCode: null,
      }, {
         ...fake,
         ...BOUNDS,
      });
      await expect(ending).rejects.toThrow('e2e sidecar: process table read failed before taskkill of 100');
      await expect(ending).rejects.toHaveProperty('cause', readError);
      expect(fake.calls).toEqual([
         'read',
         'kill 100',
      ]);
   });
});
