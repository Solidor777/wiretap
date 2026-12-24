// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
   WRITE_LOG_FILE_NAME,
   WRITE_LOG_PATHS_MAX,
   WRITE_LOG_READ_DEFAULT,
   WRITE_LOG_READ_MAX,
   WRITE_LOG_ROTATE_BYTES,
   createWriteLog,
   entryOf,
   withoutWrittenUuids,
} from '../../server/writeLog.ts';
import { WRITE_LOG_UUIDS_MAX, WRITTEN_UUIDS_KEY } from '../../shared/protocol.js';
import { scratchRoot } from './backupTestHelpers.js';

/**
 * The fixed clock value every write log under test reads, 2026-01-02T03:04:05.006Z.
 * @type {number}
 */
const NOW = Date.UTC(2026, 0, 2, 3, 4, 5, 6);

/**
 * The call context of the entries built here.
 * @type {{ endpoint: 'human', session: string }}
 */
const CALL = {
   endpoint: 'human',
   session: 'session-0001',
};

/**
 * The path of the log file in a data folder.
 * @param {string} dataFolder - The folder the log is written in.
 * @returns {string} The absolute path of `<dataFolder>/write-log.jsonl`.
 */
function logFile(dataFolder) {
   return path.join(dataFolder, WRITE_LOG_FILE_NAME);
}

/**
 * Read the lines of the log file in a data folder.
 * @param {string} dataFolder - The folder the log is written in.
 * @returns {string[]} The non-empty lines of the file.
 */
function fileLines(dataFolder) {
   return fs.readFileSync(logFile(dataFolder), 'utf8').split('\n').filter((line) => line !== '');
}

/**
 * Build an entry with one uuid for a tool.
 * @param {string} tool - The tool name.
 * @param {string} uuid - The uuid the ack names.
 * @returns {object} The entry, without its time.
 */
function entryWith(tool, uuid) {
   return entryOf(tool, {
      result: { created: [{ uuid }] },
      code: 'OK',
   }, CALL);
}

describe('write log constants', () => {
   it('names the file and its bounds', () => {
      expect(WRITE_LOG_FILE_NAME).toBe('write-log.jsonl');
      expect(WRITE_LOG_ROTATE_BYTES).toBe(5_000_000);
      expect(WRITE_LOG_UUIDS_MAX).toBe(20);
      expect(WRITE_LOG_PATHS_MAX).toBe(20);
      expect(WRITE_LOG_READ_DEFAULT).toBe(50);
      expect(WRITE_LOG_READ_MAX).toBe(200);
   });
});

describe('entryOf', () => {
   it('reads uuids from uuid keys and delete preview rows, paths from changed arrays', () => {
      /** @type {object} The entry of an ack holding every uuid and path source. */
      const entry = entryOf('batch', {
         result: {
            created: [{ uuid: 'Actor.A' }],
            nested: { deeper: { uuid: 'Item.B' } },
            rows: [
               [
                  'Actor.C',
                  'MOCK_NAME_C',
               ],
               [
                  'Actor.D',
                  'MOCK_NAME_D',
               ],
            ],
            updated: [
               {
                  uuid: 'Actor.E',
                  changed: [
                     'name',
                     'system.hp',
                  ],
               },
            ],
         },
         code: 'OK',
      }, CALL);
      expect([...entry.uuids].sort()).toEqual([
         'Actor.A',
         'Actor.C',
         'Actor.D',
         'Actor.E',
         'Item.B',
      ]);
      expect(entry.uuidCount).toBe(5);
      expect([...entry.paths].sort()).toEqual([
         'name',
         'system.hp',
      ]);
      expect(entry.pathCount).toBe(2);
      expect(entry).toMatchObject({
         tool: 'batch',
         endpoint: 'human',
         session: 'session-0001',
         code: 'OK',
      });
   });

   it('caps uuids and paths at 20 each and counts all', () => {
      /** @type {object} The entry of an ack naming 45 uuids and 30 paths. */
      const entry = entryOf('update_documents', {
         result: {
            updated: Array.from({ length: 45 }, (unused, index) => ({
               uuid: `Actor.MOCK${String(index).padStart(4, '0')}`,
               changed: index === 0 ? Array.from({ length: 30 }, (none, at) => `system.field${at}`) : [],
            })),
         },
         code: 'OK',
      }, CALL);
      expect(entry.uuids).toHaveLength(20);
      expect(entry.uuidCount).toBe(45);
      expect(entry.paths).toHaveLength(20);
      expect(entry.pathCount).toBe(30);
   });

   it('reads every uuid of the written-uuids list, capped at 20 and all counted', () => {
      /** @type {object} The entry of an ack that names its tokens by id and its written documents in the list. */
      const entry = entryOf('place_tokens', {
         result: {
            groups: [
               {
                  placed: 30,
                  tokens: [
                     {
                        id: 'TOKEN00000000001',
                        label: 't1',
                     },
                  ],
               },
            ],
            [WRITTEN_UUIDS_KEY]: Array.from({ length: 30 }, (unused, index) => {
               return `Scene.MOCKSCENE0000001.Token.MOCK${String(index).padStart(4, '0')}`;
            }),
         },
         code: 'OK',
      }, CALL);
      expect(entry.uuids).toHaveLength(20);
      expect(entry.uuids[0]).toBe('Scene.MOCKSCENE0000001.Token.MOCK0000');
      expect(entry.uuidCount).toBe(30);
   });

   it('names the documents a failed call wrote, with their full count', () => {
      /** @type {string[]} The uuids the failed call's error lists. */
      const uuids = Array.from({ length: WRITE_LOG_UUIDS_MAX }, (unused, index) => `Actor.MOCK${index}`);
      expect(entryOf('place_tokens', {
         code: 'SCRIPT_TIMEOUT',
         written: {
            uuids,
            count: 45,
         },
      }, CALL)).toMatchObject({
         uuids,
         uuidCount: 45,
         paths: [],
         code: 'SCRIPT_TIMEOUT',
      });
   });

   it('sets dryRun only for a dry run', () => {
      /** @type {object} The entry of a dry run. */
      const dry = entryOf('delete_documents', {
         result: { rows: [['Actor.A']] },
         code: 'OK',
         dryRun: true,
      }, CALL);
      /** @type {object} The entry of a real run. */
      const real = entryOf('delete_documents', {
         result: { deleted: [{ uuid: 'Actor.A' }] },
         code: 'OK',
         dryRun: false,
      }, CALL);
      /** @type {object} The entry of a call that names no dry run. */
      const unnamed = entryOf('delete_documents', {
         result: { deleted: [{ uuid: 'Actor.A' }] },
         code: 'OK',
      }, CALL);
      expect(dry.dryRun).toBe(true);
      expect(Object.hasOwn(real, 'dryRun')).toBe(false);
      expect(Object.hasOwn(unnamed, 'dryRun')).toBe(false);
   });
});

describe('withoutWrittenUuids', () => {
   it('removes the written-uuids list and keeps every other key in order', () => {
      expect(withoutWrittenUuids({
         tiles: [{ id: 'TILE000000000001' }],
         [WRITTEN_UUIDS_KEY]: ['Scene.MOCKSCENE0000001.Tile.TILE000000000001'],
         warnings: [],
      })).toEqual({
         tiles: [{ id: 'TILE000000000001' }],
         warnings: [],
      });
   });

   it('returns a result without the list as it is', () => {
      /** @type {object} A result that names no written uuids. */
      const result = { changed: 1 };
      expect(withoutWrittenUuids(result)).toBe(result);
      expect(withoutWrittenUuids('MOCK_TEXT')).toBe('MOCK_TEXT');
      expect(withoutWrittenUuids(null)).toBeNull();
   });
});

describe('createWriteLog', () => {
   it('appends one JSON line with exactly the entry fields', async () => {
      /** @type {string} The data folder of this log. */
      const dataFolder = scratchRoot('write-log-unit');
      /** @type {ReturnType<typeof createWriteLog>} The log under test. */
      const log = createWriteLog({
         dataFolder,
         now: () => NOW,
      });
      await log.append(entryWith('create_documents', 'Actor.A'));
      /** @type {string[]} The lines of the file. */
      const lines = fileLines(dataFolder);
      expect(lines).toHaveLength(1);
      /** @type {Record<string, unknown>} The parsed line. */
      const line = JSON.parse(lines[0]);
      expect(Object.keys(line).sort()).toEqual([
         'code',
         'endpoint',
         'pathCount',
         'paths',
         'session',
         'time',
         'tool',
         'uuidCount',
         'uuids',
      ]);
      expect(line).toEqual({
         time: new Date(NOW).toISOString(),
         tool: 'create_documents',
         endpoint: 'human',
         session: 'session-0001',
         uuids: ['Actor.A'],
         uuidCount: 1,
         paths: [],
         pathCount: 0,
         code: 'OK',
      });
   });

   it('never writes document values', async () => {
      /** @type {string} The data folder of this log. */
      const dataFolder = scratchRoot('write-log-unit');
      /** @type {ReturnType<typeof createWriteLog>} The log under test. */
      const log = createWriteLog({
         dataFolder,
         now: () => NOW,
      });
      await log.append(entryOf('create_documents', {
         result: {
            created: [
               {
                  uuid: 'Actor.A',
                  name: 'MOCK_NAME_A',
               },
            ],
         },
         code: 'OK',
      }, CALL));
      /** @type {string} The whole file text. */
      const text = fs.readFileSync(logFile(dataFolder), 'utf8');
      expect(text).toContain('Actor.A');
      expect(text).not.toContain('MOCK_NAME_A');
   });

   it('moves a full file to the recycle bin through trash and starts a new one', async () => {
      /** @type {string} The data folder of this log. */
      const dataFolder = scratchRoot('write-log-unit');
      /** @type {string} The directory the recycle bin stand-in moves files into. */
      const binDir = path.join(dataFolder, 'bin');
      /** @type {import('vitest').Mock} The recycle bin stand-in: it moves the file into the bin directory. */
      const trash = vi.fn(async (file) => {
         fs.mkdirSync(binDir, { recursive: true });
         fs.renameSync(file, path.join(binDir, 'old.jsonl'));
      });
      /** @type {ReturnType<typeof createWriteLog>} The log under test. */
      const log = createWriteLog({
         dataFolder,
         rotateBytes: 300,
         now: () => NOW,
         trash,
      });
      await log.append(entryWith('create_documents', 'Actor.FIRST'));
      /** @type {number} The size of the file after one entry. */
      const oneLine = fs.statSync(logFile(dataFolder)).size;
      expect(oneLine).toBeGreaterThan(150);
      expect(oneLine).toBeLessThan(300);
      expect(trash).not.toHaveBeenCalled();
      await log.append(entryWith('update_documents', 'Actor.SECOND'));
      expect(trash).toHaveBeenCalledTimes(1);
      expect(path.resolve(trash.mock.calls[0][0])).toBe(path.resolve(logFile(dataFolder)));
      /** @type {string[]} The lines of the new file. */
      const lines = fileLines(dataFolder);
      expect(lines).toHaveLength(1);
      expect(JSON.parse(lines[0]).uuids).toEqual(['Actor.SECOND']);
      expect(fs.readFileSync(path.join(binDir, 'old.jsonl'), 'utf8')).toContain('Actor.FIRST');
   });

   it('reads newest first, filters by tool and by uuid, and pages with a cursor', async () => {
      /** @type {string} The data folder of this log. */
      const dataFolder = scratchRoot('write-log-unit');
      /** @type {ReturnType<typeof createWriteLog>} The log under test. */
      const log = createWriteLog({
         dataFolder,
         now: () => NOW,
      });
      await log.append(entryWith('create_documents', 'Actor.A'));
      await log.append(entryWith('update_documents', 'Actor.B'));
      await log.append(entryWith('create_documents', 'Actor.C'));
      expect((await log.read({})).entries.map((entry) => entry.uuids[0])).toEqual([
         'Actor.C',
         'Actor.B',
         'Actor.A',
      ]);
      expect((await log.read({ tool: 'create_documents' })).entries.map((entry) => entry.uuids[0])).toEqual([
         'Actor.C',
         'Actor.A',
      ]);
      expect((await log.read({ uuid: 'Actor.B' })).entries.map((entry) => entry.tool)).toEqual(['update_documents']);
      expect((await log.read({ tool: 'delete_documents' })).entries).toEqual([]);
      /** @type {{ entries: object[], nextCursor?: string }} The first page of two. */
      const first = await log.read({ limit: 2 });
      expect(first.entries.map((entry) => entry.uuids[0])).toEqual([
         'Actor.C',
         'Actor.B',
      ]);
      expect(typeof first.nextCursor).toBe('string');
      /** @type {{ entries: object[], nextCursor?: string }} The second and last page. */
      const second = await log.read({
         limit: 2,
         cursor: first.nextCursor,
      });
      expect(second.entries.map((entry) => entry.uuids[0])).toEqual(['Actor.A']);
      expect(second.nextCursor).toBeUndefined();
   });

   it('reads 50 entries by default and at most 200', async () => {
      /** @type {string} The data folder of this log. */
      const dataFolder = scratchRoot('write-log-unit');
      /** @type {ReturnType<typeof createWriteLog>} The log under test. */
      const log = createWriteLog({
         dataFolder,
         now: () => NOW,
      });
      for (let index = 0; index < 250; index += 1) {
         await log.append(entryWith('create_documents', `Actor.MOCK${String(index).padStart(4, '0')}`));
      }
      /** @type {{ entries: object[], nextCursor?: string }} A page read with no limit. */
      const byDefault = await log.read({});
      expect(byDefault.entries).toHaveLength(50);
      expect(byDefault.entries[0].uuids).toEqual(['Actor.MOCK0249']);
      expect(typeof byDefault.nextCursor).toBe('string');
      expect((await log.read({ limit: 200 })).entries).toHaveLength(200);
      expect((await log.read({ limit: 250 })).entries).toHaveLength(200);
   });

   it('an unwritable log never fails the call and logs one warning', async () => {
      /** @type {string} The data folder of this log. */
      const dataFolder = path.join(scratchRoot('write-log-unit'), 'data');
      // A file where the data folder belongs makes every write fail.
      fs.writeFileSync(dataFolder, 'MOCK_NOT_A_DIRECTORY');
      /** @type {import('vitest').Mock} The log line sink. */
      const warn = vi.fn();
      /** @type {ReturnType<typeof createWriteLog>} The log under test. */
      const log = createWriteLog({
         dataFolder,
         now: () => NOW,
         log: warn,
      });
      await expect(log.append(entryWith('create_documents', 'Actor.A'))).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toMatch(/write log/);
   });
});
