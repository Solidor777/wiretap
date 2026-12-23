// @vitest-environment node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { resolveDataFolder } from '../../server/dataFolder.ts';
import { scratchRoot } from './backupTestHelpers.js';

/** @type {string} The repository root, two levels above this test file. */
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** @type {path.PlatformPath} The Windows path rules. */
const W = path.win32;

/** @type {string} A synthetic Foundry user data folder. */
const USER_DATA = 'D:\\Games\\FoundryData';

/** @type {string} The module folder inside that user data folder. */
const MODULE = W.join(USER_DATA, 'Data', 'modules', 'wiretap');

/** @type {string} A module folder outside every Foundry user data folder. */
const OUTSIDE = 'D:\\Dev\\wiretap';

/** @type {string} The error for a module outside the layout when no folder is named. */
const NO_LAYOUT = 'the module is not inside a Foundry user data folder (<user data>/Data/modules/wiretap); set '
   + 'WIRETAP_DATA_DIR to an absolute folder for Wiretap\'s data';

/** @type {string} The error for a named folder inside Foundry's Data folder. */
const INSIDE_DATA = 'WIRETAP_DATA_DIR must not be inside Foundry\'s Data folder, which Foundry serves to every '
   + `visitor; choose a folder outside ${W.join(USER_DATA, 'Data')}`;

/**
 * Resolve the data folder of a module.
 * @param {string} moduleRoot - The module folder.
 * @param {string} [named] - The value of WIRETAP_DATA_DIR; unset when left out.
 * @param {NodeJS.Platform} [platform] - The platform whose path rules apply.
 * @returns {import('../../server/dataFolder.ts').DataFolder} The resolved data folder.
 */
function resolve(moduleRoot, named, platform = 'win32') {
   return resolveDataFolder({
      moduleRoot,
      env: named === undefined ? {} : { WIRETAP_DATA_DIR: named },
      platform,
   });
}

describe('resolveDataFolder', () => {
   it('resolves the layout on win32', () => {
      expect(resolve(MODULE)).toEqual({
         folder: W.join(USER_DATA, 'Wiretap'),
         source: 'layout',
         userData: USER_DATA,
      });
   });

   it('matches a lower-case data folder on win32', () => {
      expect(resolve('D:/Games/FoundryData/data/modules/wiretap').userData).toBe(W.resolve('D:/Games/FoundryData'));
   });

   it('matches a lower-case data folder on darwin', () => {
      expect(resolve('/Games/FoundryData/data/modules/wiretap', undefined, 'darwin').userData)
         .toBe('/Games/FoundryData');
   });

   it('needs the exact case on linux', () => {
      expect(() => resolve('/Games/FoundryData/data/modules/wiretap', undefined, 'linux'))
         .toThrow(new Error(NO_LAYOUT));
   });

   it('accepts an absolute WIRETAP_DATA_DIR', () => {
      expect(resolve(MODULE, 'E:\\WiretapData')).toEqual({
         folder: 'E:\\WiretapData',
         source: 'env',
         userData: USER_DATA,
      });
   });

   it('refuses a relative WIRETAP_DATA_DIR', () => {
      expect(() => resolve(MODULE, 'WiretapData'))
         .toThrow(new Error('WIRETAP_DATA_DIR must be an absolute path'));
   });

   it.each([
      [
         'a folder inside Data',
         W.join(USER_DATA, 'Data', 'x'),
      ],
      [
         'the Data folder itself',
         W.join(USER_DATA, 'Data'),
      ],
      [
         'a path that reaches Data through ..',
         `${W.join(USER_DATA, 'Wiretap')}\\..\\Data\\x`,
      ],
      [
         'Data in other case on win32',
         'd:\\games\\foundrydata\\data\\x',
      ],
   ])('refuses %s', (label, named) => {
      expect(() => resolve(MODULE, named)).toThrow(new Error(INSIDE_DATA));
   });

   it('refuses a folder that reaches Data through a linked parent folder', () => {
      const root = scratchRoot('dataFolder');
      const module = path.join(root, 'ud', 'Data', 'modules', 'wiretap');
      fs.mkdirSync(module, { recursive: true });
      fs.symlinkSync(path.join(root, 'ud'), path.join(root, 'link'), 'junction');
      expect(() => resolve(module, path.join(root, 'link', 'Data', 'x'), process.platform))
         .toThrow(/must not be inside Foundry's Data folder/);
   });

   it('accepts a folder inside Data when the layout does not match', () => {
      expect(resolve(OUTSIDE, W.join(USER_DATA, 'Data', 'x'))).toEqual({
         folder: W.join(USER_DATA, 'Data', 'x'),
         source: 'env',
         userData: null,
      });
   });

   it('refuses a module outside the layout with no override', () => {
      expect(() => resolve(OUTSIDE)).toThrow(new Error(NO_LAYOUT));
   });

   it('treats an empty WIRETAP_DATA_DIR as unset', () => {
      expect(resolve(MODULE, '').source).toBe('layout');
   });
});

// The texts below are built from joined strings so that this file's own lines never match them.

/** @type {string} The module's name. */
const NAME = 'wire' + 'tap';

/**
 * A folder named with a dot and the module's name, used as a path: before a slash, backslash or quote, or after a slash
 * or quote. Flags, CSS classes and escaped dots of regular expressions do not match. \x60 is a backtick.
 * @type {RegExp}
 */
const DOT_FOLDER = new RegExp(
   String.raw`(?<![\w\\-])\.${NAME}(?=[/\\'"\x60])|\\\.${NAME}\\|[/'"\x60]\.${NAME}(?![\w-])`,
);

/** @type {string} The one text allowed to match, in the gates test: a setting key that starts with a dot. */
const DOT_SETTING_KEY = `'.${NAME}']`;

describe('the module folder', () => {
   it('names .wiretap as a path in no tracked file outside docs/', () => {
      /** @type {string[]} Every matching line, as "file:line". */
      const offenders = [];
      const files = execFileSync('git', [
         'ls-files',
         '-z',
      ], {
         cwd: REPO_ROOT,
         encoding: 'utf8',
      }).split('\0').filter((file) => file !== '' && !file.startsWith('docs/'));
      expect(files).toContain('module.json');
      expect(DOT_FOLDER.test(`path.join(root, '.${NAME}')`)).toBe(true);
      for (const file of files) {
         const bytes = fs.readFileSync(path.join(REPO_ROOT, file));
         if (bytes.subarray(0, 8000).includes(0)) {
            continue;
         }
         bytes.toString('utf8').split('\n').forEach((line, index) => {
            const exempt = file === 'tests/unit/gates.test.js' && line.includes(DOT_SETTING_KEY);
            if (!exempt && DOT_FOLDER.test(line)) {
               offenders.push(`${file}:${index + 1}`);
            }
         });
      }
      expect(offenders).toEqual([]);
   });
});
