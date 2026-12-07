import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { findFilesHandler } from '~/bridge/scripts/findFiles.js';
import { findFilesDefinition } from '~/bridge/scripts/fileDefinitions.js';
import { FIND_FOLDERS_MAX, FIND_TIME_MAX_MS } from '~/bridge/scripts/files.js';

/** @type {object} The call context; the file handlers use none of it. */
const ctx = {};

/** @type {object} The `foundry` global before the test replaced it. */
let savedFoundry;

/** @type {object} The `game` global before the test replaced it. */
let savedGame;

/** @type {object | undefined} The `CONST` global before the test replaced it. */
let savedConst;

/** @type {import('vitest').Mock} The mocked `FilePicker.implementation.browse`. */
let browse;

beforeEach(() => {
   savedFoundry = globalThis.foundry;
   savedGame = globalThis.game;
   savedConst = globalThis.CONST;
   browse = vi.fn();
   globalThis.foundry = {
      ...savedFoundry,
      applications: {
         ...savedFoundry.applications,
         apps: { FilePicker: { implementation: { browse } } },
      },
   };
   globalThis.game = {
      ...savedGame,
      user: { can: vi.fn(() => true) },
   };
   globalThis.CONST = {
      IMAGE_FILE_EXTENSIONS: {
         png: 'image/png',
         webp: 'image/webp',
      },
      AUDIO_FILE_EXTENSIONS: { ogg: 'audio/ogg' },
      VIDEO_FILE_EXTENSIONS: { webm: 'video/webm' },
   };
});

afterEach(() => {
   globalThis.foundry = savedFoundry;
   globalThis.game = savedGame;
   globalThis.CONST = savedConst;
});

/**
 * A pattern matcher made by the injected `createPatternMatcher`.
 * @typedef {object} FakeMatcher
 * @property {import('vitest').Mock} test - Resolves whether each name matches, or `null` when it did not finish.
 * @property {import('vitest').Mock} close - Records each time the handler stops the matcher.
 */

/** @type {FakeMatcher[]} Every matcher the injected factory made in the running test. */
let matchers;

/**
 * Make a matcher that answers on the main thread with the case-insensitive pattern, as the worker does.
 * @param {string} body - The text between the slashes of a `/pattern/` name.
 * @returns {FakeMatcher} A matcher whose test answers every name and never fails to finish.
 */
function answeringMatcher(body) {
   /** @type {RegExp} The compiled pattern. */
   const pattern = new RegExp(body, 'i');
   return {
      test: vi.fn(async (names) => names.map((name) => pattern.test(name))),
      close: vi.fn(),
   };
}

/**
 * @type {{ now: () => number, createPatternMatcher: import('vitest').Mock }} The injected clock, which stays at 0 unless
 * a test moves it, and the pattern matcher factory, which records each matcher it makes.
 */
let deps;

beforeEach(() => {
   matchers = [];
   deps = {
      now: () => 0,
      createPatternMatcher: vi.fn((body) => {
         /** @type {FakeMatcher} The new matcher. */
         const matcher = answeringMatcher(body);
         matchers.push(matcher);
         return matcher;
      }),
   };
});

/**
 * Make `browse` answer from a tree of folders, with full paths as Foundry returns them. A folder not in the tree is
 * refused as Foundry refuses it.
 * @param {Record<string, { dirs?: string[], files?: string[] }>} tree - Each folder path with its subfolder and
 * file names, in the order Foundry lists them.
 * @returns {void}
 */
function useTree(tree) {
   browse.mockImplementation(async (source, target) => {
      /** @type {{ dirs?: string[], files?: string[] } | undefined} The folder's entry. */
      const entry = tree[target];
      if (!entry) {
         throw new Error(`${target} does not exist`);
      }
      /** @type {string} The prefix of each child path. */
      const prefix = target === '' ? '' : `${target}/`;
      return {
         target,
         dirs: (entry.dirs ?? []).map((name) => `${prefix}${name}`),
         files: (entry.files ?? []).map((name) => `${prefix}${name}`),
      };
   });
}

/**
 * @type {Record<string, { dirs?: string[], files?: string[] }>} A small art tree with four goblin files. The match in
 * `art/maps/old` sorts after `art/tokens/Goblin.png` only in a breadth-first walk; a depth-first walk lists it first.
 */
const goblinTree = {
   'art': {
      dirs: [
         'maps',
         'tokens',
      ],
   },
   'art/maps': {
      dirs: ['old'],
      files: ['Goblin Lair.png'],
   },
   'art/maps/old': { files: ['goblin-old.png'] },
   'art/tokens': {
      dirs: ['deep'],
      files: [
         'Goblin.png',
         'orc.png',
      ],
   },
   'art/tokens/deep': { files: ['goblin-2.png'] },
};

describe('find_files', () => {
   it('finds by case-insensitive contains through subfolders, breadth first, as full paths', async () => {
      useTree(goblinTree);
      /** @type {object} The walk's result. */
      const result = await findFilesHandler({
         path: 'art',
         name: 'GOBLIN',
      }, ctx, deps);
      expect(result.files).toEqual([
         'art/maps/Goblin Lair.png',
         'art/tokens/Goblin.png',
         'art/maps/old/goblin-old.png',
         'art/tokens/deep/goblin-2.png',
      ]);
      expect(result.visited).toBe(5);
      expect(result.cut).toBeUndefined();
   });

   it('matches a /pattern/ as a case-insensitive regular expression', async () => {
      useTree(goblinTree);
      /** @type {object} The walk's result. */
      const result = await findFilesHandler({
         path: 'art',
         name: '/^GOBLIN-\\d/',
      }, ctx, deps);
      expect(result.files).toEqual(['art/tokens/deep/goblin-2.png']);
   });

   it('tests a /pattern/ through one pattern matcher made from its body and closes it on return', async () => {
      useTree(goblinTree);
      /** @type {object} The walk's result. */
      const result = await findFilesHandler({
         path: 'art',
         name: '/^GOBLIN-\\d/',
      }, ctx, deps);
      expect(result.files).toEqual(['art/tokens/deep/goblin-2.png']);
      expect(deps.createPatternMatcher).toHaveBeenCalledTimes(1);
      expect(deps.createPatternMatcher.mock.calls[0][0]).toBe('^GOBLIN-\\d');
      expect(matchers[0].test).toHaveBeenCalled();
      expect(matchers[0].close).toHaveBeenCalled();
   });

   it('keeps the contains test of a plain name on the main thread, with no pattern matcher', async () => {
      useTree(goblinTree);
      /** @type {object} The walk's result. */
      const result = await findFilesHandler({
         path: 'art',
         name: 'goblin',
      }, ctx, deps);
      expect(result.files).toHaveLength(4);
      expect(deps.createPatternMatcher).not.toHaveBeenCalled();
   });

   it('stops a pattern test that does not finish at 5,000 ms since the start, returning the matches so far',
      async () => {
         useTree(goblinTree);
         /** @type {number} The clock's reading; each pattern test moves it on by 1,200 ms. */
         let clock = 0;
         deps.now = () => clock;
         /** @type {number[]} The time limit each pattern test was given. */
         const limits = [];
         deps.createPatternMatcher.mockImplementation((body) => {
            /** @type {FakeMatcher} A matcher that answers the first folder and does not finish the second. */
            const matcher = answeringMatcher(body);
            /** @type {Function} The answering test. */
            const answer = matcher.test.getMockImplementation();
            matcher.test.mockImplementation(async (names, timeoutMs) => {
               limits.push(timeoutMs);
               clock += 1200;
               return limits.length === 1 ? answer(names, timeoutMs) : null;
            });
            matchers.push(matcher);
            return matcher;
         });
         /** @type {object} The walk's result. */
         const result = await findFilesHandler({
            path: 'art',
            name: '/goblin/',
         }, ctx, deps);
         expect(FIND_TIME_MAX_MS).toBe(5000);
         // The second pattern test does not finish, so the walk stops before every goblin is found.
         expect(result.cut).toBe(true);
         expect(result.files.length).toBeLessThan(4);
         expect(matchers[0].close).toHaveBeenCalled();
         // Each test is given what is left of the 5,000 ms since the start.
         limits.forEach((limit, index) => {
            expect(limit).toBe(FIND_TIME_MAX_MS - 1200 * index);
         });
      });

   it('returns the matches found before a pattern test that does not finish', async () => {
      useTree({
         'art': {
            dirs: ['more'],
            files: ['goblin-0.png'],
         },
         'art/more': { files: ['goblin-1.png'] },
      });
      deps.createPatternMatcher.mockImplementation((body) => {
         /** @type {FakeMatcher} A matcher that answers once and then does not finish. */
         const matcher = answeringMatcher(body);
         /** @type {Function} The answering test. */
         const answer = matcher.test.getMockImplementation();
         matcher.test.mockImplementationOnce(answer).mockImplementation(async () => null);
         matchers.push(matcher);
         return matcher;
      });
      /** @type {object} The walk's result. */
      const result = await findFilesHandler({
         path: 'art',
         name: '/goblin/',
      }, ctx, deps);
      expect(result.files).toEqual(['art/goblin-0.png']);
      expect(result.cut).toBe(true);
      expect(matchers[0].close).toHaveBeenCalled();
   });

   it('closes the pattern matcher when a folder is refused', async () => {
      useTree(goblinTree);
      await expect(findFilesHandler({
         path: 'no-such-folder',
         name: '/goblin/',
      }, ctx, deps)).rejects.toMatchObject({ code: 'PATH_NOT_FOUND' });
      expect(deps.createPatternMatcher).toHaveBeenCalledTimes(1);
      expect(matchers[0].close).toHaveBeenCalled();
   });

   it('closes the pattern matcher when the call is aborted', async () => {
      useTree(goblinTree);
      /** @type {AbortController} The call's abort control. */
      const controller = new AbortController();
      deps.createPatternMatcher.mockImplementation(() => {
         /** @type {FakeMatcher} A matcher whose test never settles. */
         const matcher = {
            test: vi.fn(() => new Promise(() => {})),
            close: vi.fn(),
         };
         matchers.push(matcher);
         return matcher;
      });
      /** @type {Promise<unknown>} The running call; how it settles after the abort is not pinned. */
      const running = findFilesHandler({
         path: 'art',
         name: '/goblin/',
      }, { signal: controller.signal }, deps);
      running.catch(() => undefined);
      await vi.waitFor(() => {
         expect(matchers[0]?.test).toHaveBeenCalled();
      });
      controller.abort();
      await vi.waitFor(() => {
         expect(matchers[0].close).toHaveBeenCalled();
      });
   });

   it('ends the walk with no further listing or pattern test when the call is aborted during a listing',
      async () => {
         useTree(goblinTree);
         /** @type {AbortController} The call's abort control. */
         const controller = new AbortController();
         /** @type {Function} The tree's browse answer. */
         const answer = browse.getMockImplementation();
         /** @type {(() => void) | undefined} Lets the first listing finish. */
         let release;
         browse.mockImplementationOnce(async (...args) => {
            await new Promise((resolve) => {
               release = resolve;
            });
            return answer(...args);
         });
         /** @type {Promise<unknown>} The running call. */
         const running = findFilesHandler({
            path: 'art',
            name: '/goblin/',
         }, { signal: controller.signal }, deps);
         await vi.waitFor(() => {
            expect(release).toBeDefined();
         });
         controller.abort();
         release();
         await running;
         expect(browse).toHaveBeenCalledTimes(1);
         expect(matchers[0].test).not.toHaveBeenCalled();
         expect(matchers[0].close).toHaveBeenCalled();
      });

   it('checks the time limit after each file, not only between folders', async () => {
      useTree({
         'art': {
            files: [
               'goblin-0.png',
               'goblin-1.png',
               'goblin-2.png',
            ],
         },
      });
      /** @type {number} How many times the clock was read. */
      let reads = 0;
      // The first reading is the start; every later reading is past the limit.
      deps.now = () => (reads++ === 0 ? 0 : FIND_TIME_MAX_MS + 1000);
      /** @type {object} The walk's result. */
      const result = await findFilesHandler({
         path: 'art',
         name: 'goblin',
      }, ctx, deps);
      expect(result.cut).toBe(true);
      expect(result.files.length).toBeLessThan(3);
   });

   it('refuses a pattern body over 100 characters and an invalid pattern with ARGS_INVALID', async () => {
      useTree(goblinTree);
      await expect(findFilesHandler({
         path: 'art',
         name: `/${'a'.repeat(101)}/`,
      }, ctx, deps)).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      await expect(findFilesHandler({
         path: 'art',
         name: '/[goblin/',
      }, ctx, deps)).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      // A body of exactly 100 characters is accepted.
      await expect(findFilesHandler({
         path: 'art',
         name: `/${'a'.repeat(100)}/`,
      }, ctx, deps)).resolves.toMatchObject({ files: [] });
   });

   it('stops at 200 folders with cut true and visited 200', async () => {
      /** @type {Record<string, { dirs?: string[], files?: string[] }>} A root of 299 empty folders: 300 in all. */
      const tree = {
         '': { dirs: Array.from({ length: 299 }, (unused, index) => `folder-${index}`) },
      };
      for (let index = 0; index < 299; index++) {
         tree[`folder-${index}`] = { files: ['readme.txt'] };
      }
      useTree(tree);
      /** @type {object} The walk's result. */
      const result = await findFilesHandler({
         path: '',
         name: 'goblin',
      }, ctx, deps);
      expect(FIND_FOLDERS_MAX).toBe(200);
      expect(result).toMatchObject({
         files: [],
         cut: true,
         visited: FIND_FOLDERS_MAX,
      });
      expect(browse).toHaveBeenCalledTimes(200);
   });

   it('stops at limit results with cut true', async () => {
      useTree({
         'art': {
            dirs: ['more'],
            files: Array.from({ length: 10 }, (unused, index) => `goblin-${index}.png`),
         },
         'art/more': { files: ['goblin-extra.png'] },
      });
      /** @type {object} The walk's result. */
      const result = await findFilesHandler({
         path: 'art',
         name: 'goblin',
         limit: 3,
      }, ctx, deps);
      expect(result.files).toEqual([
         'art/goblin-0.png',
         'art/goblin-1.png',
         'art/goblin-2.png',
      ]);
      expect(result.cut).toBe(true);
   });

   it('stops between folders once the injected clock passes 5,000 ms, with cut true', async () => {
      useTree(goblinTree);
      /** @type {number} The clock's reading: 0 until the first folder is browsed, then 6,000. */
      let clock = 0;
      deps = { now: () => clock };
      /** @type {Function} The tree's browse answer. */
      const answer = browse.getMockImplementation();
      browse.mockImplementation(async (...args) => {
         /** @type {object} The listing of the folder. */
         const result = await answer(...args);
         clock = 6000;
         return result;
      });
      /** @type {object} The walk's result. */
      const result = await findFilesHandler({
         path: 'art',
         name: 'goblin',
      }, ctx, deps);
      expect(result).toMatchObject({
         cut: true,
         visited: 1,
      });
      expect(browse).toHaveBeenCalledTimes(1);
   });

   it('matches the decoded name', async () => {
      useTree({ 'art': { files: ['Goblin%20Art%20%C3%A9.png'] } });
      /** @type {object} The walk's result. */
      const result = await findFilesHandler({
         path: 'art',
         name: 'goblin art é',
      }, ctx, deps);
      expect(result.files).toEqual(['art/Goblin%20Art%20%C3%A9.png']);
   });

   it('keeps a page within 4,000 bytes and reports cut when rows were left out', async () => {
      useTree({
         'art': {
            files: Array.from({ length: 100 }, (unused, index) => `goblin-${String(index).padStart(3, '0')}`
               .padEnd(196, 'n') + '.png'),
         },
      });
      /** @type {object} The walk's result. */
      const result = await findFilesHandler({
         path: 'art',
         name: 'goblin',
         limit: 100,
      }, ctx, deps);
      expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(4000);
      expect(result.files.length).toBeGreaterThan(0);
      expect(result.files.length).toBeLessThan(100);
      expect(result.cut).toBe(true);
   });

   it('declares find_files with mutates false and requires api', () => {
      expect(findFilesDefinition).toMatchObject({
         name: 'find_files',
         mutates: false,
         requires: 'api',
      });
      expect(findFilesDefinition.inputSchema.required).toEqual(['name']);
   });
});
