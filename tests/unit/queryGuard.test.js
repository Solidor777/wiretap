import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { QUERY_DENIED, guardQuery, registerQuery } from '~/bridge/queryGuard.js';
import { registerSheetQueries } from '~/bridge/sheetQuery.js';
import { pluginApi } from '~/bridge/pluginApi.js';

/**
 * The module root, two levels above this test file.
 * @type {string}
 */
const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * The client source file extensions scanned for query registrations.
 * @type {RegExp}
 */
const SOURCE_FILE = /\.(?:js|ts|svelte)$/;

/**
 * An assignment to an entry of `CONFIG.queries`: the bracketed key followed by `=` that is not a comparison.
 * @type {RegExp}
 */
const QUERY_ASSIGNMENT = /CONFIG\.queries\[[^\]]*\]\s*=(?!=)/;

/**
 * List every source file below a directory.
 * @param {string} directory - The absolute directory to walk.
 * @returns {string[]} The absolute paths of the source files below it.
 */
function sourceFiles(directory) {
   /** @type {string[]} The files found so far. */
   const found = [];
   for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      /** @type {string} The entry's absolute path. */
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
         found.push(...sourceFiles(full));
      } else if (SOURCE_FILE.test(entry.name)) {
         found.push(full);
      }
   }
   return found;
}

describe('the central query guard', () => {
   /** @type {object} The `game` global before the test replaced it. */
   let savedGame;
   /** @type {object} The `CONFIG` global before the test replaced it. */
   let savedConfig;

   beforeEach(() => {
      savedGame = globalThis.game;
      savedConfig = globalThis.CONFIG;
      globalThis.game = {
         user: { id: 'MOCKPLAYER000001' },
         modules: new Map([['mock-module', { active: true }]]),
      };
      globalThis.CONFIG = { queries: {} };
   });

   afterEach(() => {
      globalThis.game = savedGame;
      globalThis.CONFIG = savedConfig;
   });

   it('refuses a sender who is not a GM, or no sender, without running the handler', async () => {
      /** @type {import('vitest').Mock} The wrapped handler. */
      const handler = vi.fn();
      /** @type {Function} The guarded handler. */
      const guarded = guardQuery(handler);
      expect(QUERY_DENIED).toBe('QUERY_DENIED');
      expect(await guarded({}, { user: { isGM: false } })).toEqual({
         ok: false,
         code: 'QUERY_DENIED',
         message: 'Only a GM may send this request.',
      });
      expect(await guarded({}, {})).toMatchObject({ code: 'QUERY_DENIED' });
      expect(handler).not.toHaveBeenCalled();
   });

   it('runs the handler for a GM sender', async () => {
      /** @type {import('vitest').Mock} The wrapped handler, answering a fixed reply. */
      const handler = vi.fn(async () => ({ ok: true }));
      /** @type {{ uuid: string }} The query data the sender sent. */
      const data = { uuid: 'Actor.MOCKACTOR0000001' };
      /** @type {{ user: { isGM: boolean } }} A GM sender's query context. */
      const context = { user: { isGM: true } };
      expect(await guardQuery(handler)(data, context)).toEqual({ ok: true });
      expect(handler).toHaveBeenCalledWith(data, context);
   });

   it('refuses a name outside the wiretap namespace', () => {
      expect(() => registerQuery('other.q', vi.fn())).toThrow(TypeError);
      expect(CONFIG.queries['other.q']).toBeUndefined();
   });

   it('every wiretap query in CONFIG.queries refuses a non-GM', async () => {
      registerSheetQueries();
      expect(pluginApi.registerQuery({
         moduleId: 'mock-module',
         name: 'ping',
         handler: vi.fn(),
      }).ok).toBe(true);
      /** @type {string[]} The names of the wiretap queries registered. */
      const names = Object.keys(CONFIG.queries).filter((name) => name.startsWith('wiretap.'));
      expect(names.length).toBeGreaterThanOrEqual(3);
      for (const name of names) {
         expect(await CONFIG.queries[name]({}, { user: { isGM: false } })).toMatchObject({
            ok: false,
            code: 'QUERY_DENIED',
         });
      }
   });

   it('only queryGuard.js assigns CONFIG.queries in src', () => {
      /** @type {string[]} The module-relative paths of the source files that assign a query entry. */
      const assigning = sourceFiles(path.join(MODULE_ROOT, 'src'))
         .filter((full) => QUERY_ASSIGNMENT.test(fs.readFileSync(full, 'utf8')))
         .map((full) => path.relative(MODULE_ROOT, full).split(path.sep).join('/'));
      expect(assigning).toEqual(['src/bridge/queryGuard.js']);
   });
});
