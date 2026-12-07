import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { browseFilesHandler } from '~/bridge/scripts/browseFiles.js';
import { browseFilesDefinition } from '~/bridge/scripts/fileDefinitions.js';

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
 * Make a folder listing as Foundry's `browse` returns it, with full paths.
 * @param {string} target - The folder path.
 * @param {string[]} dirs - Subfolder names.
 * @param {string[]} files - File names.
 * @returns {{ target: string, dirs: string[], files: string[] }} The folder and its children as full paths.
 */
function listing(target, dirs, files) {
   return {
      target,
      dirs: dirs.map((name) => `${target}/${name}`),
      files: files.map((name) => `${target}/${name}`),
   };
}

describe('browse_files', () => {
   it('lists one folder as names relative to the path, folders first', async () => {
      browse.mockResolvedValue({
         target: 'art',
         dirs: ['art/tokens'],
         files: [
            'art/a.png',
            'art/b.webp',
         ],
      });
      expect(await browseFilesHandler({ path: 'art' }, ctx)).toEqual({
         path: 'art',
         dirs: ['tokens'],
         files: [
            'a.png',
            'b.webp',
         ],
         total: 3,
      });
      expect(browse).toHaveBeenCalledWith('data', 'art', {});
   });

   it('passes the extensions of the kind with a leading dot', async () => {
      browse.mockResolvedValue(listing('', [], []));
      await browseFilesHandler({
         path: '',
         kind: 'image',
      }, ctx);
      expect(browse).toHaveBeenCalledWith('data', '', {
         extensions: [
            '.png',
            '.webp',
         ],
      });
   });

   it('pages folders then files with limit and an opaque cursor', async () => {
      /** @type {string[]} The 25 file names of the folder. */
      const names = Array.from({ length: 25 }, (unused, index) => `file-${String(index).padStart(2, '0')}.png`);
      browse.mockResolvedValue(listing('art', [], names));
      /** @type {object} The first page. */
      const first = await browseFilesHandler({
         path: 'art',
         limit: 10,
      }, ctx);
      expect(first.files).toHaveLength(10);
      expect(typeof first.nextCursor).toBe('string');
      /** @type {object} The second page. */
      const second = await browseFilesHandler({
         path: 'art',
         limit: 10,
         cursor: first.nextCursor,
      }, ctx);
      expect(second.files).toHaveLength(10);
      expect(typeof second.nextCursor).toBe('string');
      /** @type {object} The third and last page. */
      const third = await browseFilesHandler({
         path: 'art',
         limit: 10,
         cursor: second.nextCursor,
      }, ctx);
      expect(third.files).toHaveLength(5);
      expect(third.nextCursor).toBeUndefined();
      expect([
         ...first.files,
         ...second.files,
         ...third.files,
      ]).toEqual(names);
      expect(third.total).toBe(25);
   });

   it('keeps each page within 4,000 bytes and loses no name when the cursor is followed', async () => {
      /** @type {string[]} 100 file names of 200 characters each. */
      const names = Array.from({ length: 100 }, (unused, index) => String(index).padStart(3, '0').padEnd(196, 'n')
         + '.png');
      browse.mockResolvedValue(listing('art', [], names));
      /** @type {object} The first page. */
      const first = await browseFilesHandler({
         path: 'art',
         limit: 100,
      }, ctx);
      expect(Buffer.byteLength(JSON.stringify(first))).toBeLessThanOrEqual(4000);
      expect(first.nextCursor).toBeDefined();
      /** @type {string[]} Every name of every page, in page order. */
      const seen = [...first.files];
      /** @type {string | undefined} The cursor of the next page. */
      let cursor = first.nextCursor;
      // Each page holds at least one name, so 100 pages reach the end; the bound stops a cursor that never ends.
      for (let pages = 1; cursor !== undefined && pages < names.length; pages++) {
         /** @type {object} The page the cursor names. */
         const page = await browseFilesHandler({
            path: 'art',
            limit: 100,
            cursor,
         }, ctx);
         expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(4000);
         seen.push(...page.files);
         cursor = page.nextCursor;
      }
      expect(cursor).toBeUndefined();
      expect(seen).toEqual(names);
   });

   it('refuses a user without FILES_BROWSE and browses nothing', async () => {
      game.user.can.mockReturnValue(false);
      await expect(browseFilesHandler({}, ctx)).rejects.toMatchObject({ code: 'FILES_DENIED' });
      expect(game.user.can).toHaveBeenCalledWith('FILES_BROWSE');
      expect(browse).not.toHaveBeenCalled();
   });

   it('reports a folder Foundry refuses as PATH_NOT_FOUND', async () => {
      browse.mockRejectedValue(new Error('missing does not exist'));
      await expect(browseFilesHandler({ path: 'missing' }, ctx)).rejects.toMatchObject({ code: 'PATH_NOT_FOUND' });
   });

   it('refuses a cursor made for another folder with ARGS_INVALID', async () => {
      browse.mockImplementation(async (source, target) => listing(target, [], [
         'a.png',
         'b.png',
         'c.png',
      ]));
      /** @type {object} A first page of the folder `art`, which has a next page. */
      const first = await browseFilesHandler({
         path: 'art',
         limit: 1,
      }, ctx);
      expect(typeof first.nextCursor).toBe('string');
      await expect(browseFilesHandler({
         path: 'maps',
         limit: 1,
         cursor: first.nextCursor,
      }, ctx)).rejects.toMatchObject({ code: 'ARGS_INVALID' });
   });

   it('declares kind as image, audio, video or any, mutates false, requires api', () => {
      expect(browseFilesDefinition.inputSchema.properties.kind.enum).toEqual([
         'image',
         'audio',
         'video',
         'any',
      ]);
      expect(browseFilesDefinition).toMatchObject({
         name: 'browse_files',
         mutates: false,
         requires: 'api',
      });
   });
});
