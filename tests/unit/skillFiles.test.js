import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fetchModuleText, readSkillFiles } from '~/bridge/skillFiles.js';
import { skillText } from './scriptFixtures.js';

/** @type {string} The reason every malformed file list gets. */
const SHAPE_REASON = 'files lists the skill\'s files relative to your module folder, SKILL.md first, for example '
   + '[\'skills/<name>/SKILL.md\', \'skills/<name>/references/fields.md\']';

/** @type {string[]} The paths given to the fake reader, in call order. */
let reads;

/**
 * A fake module reader: SKILL.md paths answer a valid SKILL.md, every other path answers a text naming it.
 * @param {string} path - The path below the Foundry data route.
 * @returns {Promise<string>} The file's text.
 */
async function readText(path) {
   reads.push(path);
   return path.endsWith('/SKILL.md') ? skillText('guide') : `text of ${path}`;
}

/** @type {((path: string) => string) | undefined} The setup file's route helper, put back after each test. */
let originalGetRoute;

beforeEach(() => {
   reads = [];
   originalGetRoute = globalThis.foundry.utils.getRoute;
});

afterEach(() => {
   globalThis.foundry.utils.getRoute = originalGetRoute;
   vi.unstubAllGlobals();
});

describe('readSkillFiles', () => {
   it('reads every file below the module folder and returns paths relative to the skill folder', async () => {
      await expect(readSkillFiles('my-mod', [
         'skills/guide/SKILL.md',
         'skills/guide/references/a.md',
      ], readText)).resolves.toEqual({
         ok: true,
         files: [
            {
               path: 'SKILL.md',
               text: skillText('guide'),
            },
            {
               path: 'references/a.md',
               text: 'text of modules/my-mod/skills/guide/references/a.md',
            },
         ],
      });
      expect(reads).toEqual([
         'modules/my-mod/skills/guide/SKILL.md',
         'modules/my-mod/skills/guide/references/a.md',
      ]);
   });

   it('reads a SKILL.md at the module root with every other file in any folder', async () => {
      await expect(readSkillFiles('my-mod', [
         'SKILL.md',
         'notes/a.md',
      ], readText)).resolves.toMatchObject({
         ok: true,
         files: [
            { path: 'SKILL.md' },
            { path: 'notes/a.md' },
         ],
      });
   });

   it.each([
      [['skills/guide/README.md']],
      [[]],
      ['x'],
      [['skills/../SKILL.md']],
      [Array.from({ length: 33 }, (_, index) => (index === 0 ? 'SKILL.md' : `f${index}.md`))],
   ])('refuses the file list %j with the shape reason', async (files) => {
      await expect(readSkillFiles('my-mod', files, readText)).resolves.toEqual({
         ok: false,
         reason: SHAPE_REASON,
      });
      expect(reads).toEqual([]);
   });

   it('refuses a file outside the skill folder', async () => {
      await expect(readSkillFiles('my-mod', [
         'skills/guide/SKILL.md',
         'skills/other/a.md',
      ], readText)).resolves.toEqual({
         ok: false,
         reason: 'file "skills/other/a.md" is outside the skill folder "skills/guide": list only files under the '
            + 'folder of SKILL.md',
      });
      expect(reads).toEqual([]);
   });

   it('names the file that could not be read', async () => {
      await expect(readSkillFiles('my-mod', ['skills/guide/SKILL.md'], async () => {
         throw new Error('HTTP 404');
      })).resolves.toEqual({
         ok: false,
         reason: 'file "skills/guide/SKILL.md" could not be read from modules/my-mod/skills/guide/SKILL.md: HTTP 404',
      });
   });
});

describe('fetchModuleText', () => {
   it('fetches the path through the Foundry route and returns the body', async () => {
      globalThis.foundry.utils.getRoute = (path) => `/${path}`;
      const fetch = vi.fn(async () => new Response('body text', { status: 200 }));
      vi.stubGlobal('fetch', fetch);
      await expect(fetchModuleText('modules/my-mod/a.md')).resolves.toBe('body text');
      expect(fetch).toHaveBeenCalledWith('/modules/my-mod/a.md');
   });

   it('rejects with the status of a response that is not ok', async () => {
      globalThis.foundry.utils.getRoute = (path) => `/${path}`;
      vi.stubGlobal('fetch', vi.fn(async () => new Response('missing', { status: 404 })));
      await expect(fetchModuleText('modules/my-mod/a.md')).rejects.toThrow('HTTP 404');
   });
});
