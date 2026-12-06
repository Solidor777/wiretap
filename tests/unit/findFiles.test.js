import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { findFilesHandler } from '~/bridge/scripts/findFiles.js';
import { findFilesDefinition } from '~/bridge/scripts/fileDefinitions.js';
import { FIND_FOLDERS_MAX } from '~/bridge/scripts/files.js';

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

/** @type {{ now: () => number }} The injected clock; it stays at 0 unless a test moves it. */
let deps;

beforeEach(() => {
   deps = { now: () => 0 };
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
