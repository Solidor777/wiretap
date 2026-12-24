// @vitest-environment node
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RELEASE_FILES } from '../../scripts/stage-release.mjs';

/**
 * The module root, two levels above this test file.
 * @type {string}
 */
const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * List the npm packages whose code the build put in the module's script. A build must have run.
 * @returns {string[]} The package names in the script's source map, each once.
 */
function bundledPackages() {
   /** @type {{ sources: string[] }} The source map of the built script. */
   const { sources } = JSON.parse(fs.readFileSync(path.join(MODULE_ROOT, 'dist', 'index.js.map'), 'utf8'));
   return [...new Set(sources.flatMap((source) => source.match(/.*node_modules\/((?:@[^/]+\/)?[^/]+)/)?.[1] ?? []))];
}

describe('the release allow-list', () => {
   it('ships nothing from source, tests, docs or local files', () => {
      const banned = RELEASE_FILES.filter((entry) => /^(?:src|tests|docs|\.claude|node_modules)\/|\.bat$/.test(entry));
      expect(banned).toEqual([]);
   });

   it('lists every file the manifest names', () => {
      const manifest = JSON.parse(fs.readFileSync(path.join(MODULE_ROOT, 'module.json'), 'utf8'));
      const named = [
         ...manifest.esmodules,
         ...manifest.styles,
         ...manifest.languages.map((language) => language.path),
      ];
      const unlisted = named.filter((file) => !RELEASE_FILES.some((entry) => (
         entry.endsWith('/') ? file.startsWith(entry) : file === entry
      )));
      expect(named.length).toBeGreaterThan(0);
      expect(unlisted).toEqual([]);
   });

   it('ships a licence notice for every bundled package', () => {
      const headings = fs.readFileSync(path.join(MODULE_ROOT, 'NOTICE.md'), 'utf8').split(/\r?\n/);
      expect(RELEASE_FILES).toContain('NOTICE.md');
      expect(bundledPackages().filter((name) => !headings.includes(`## ${name}`))).toEqual([]);
   });
});
