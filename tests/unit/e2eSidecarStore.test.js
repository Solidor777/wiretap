// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The module root, derived from this file's location (tests/unit/).
 * @type {string}
 */
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * The text of the e2e sidecar starters, whose `launch` calls name the script of each sidecar.
 * @type {string}
 */
const sidecarSource = fs.readFileSync(path.join(repoRoot, 'tests/e2e/sidecar.js'), 'utf8');

/**
 * Read the source of the file that holds a launcher's sidecar composition: the launcher itself, or the module it starts
 * through a dynamic `import('./x.mjs')` when it holds none.
 * @param {string} launcherPath - The launcher file path, from the repo root.
 * @returns {string} The launcher's source, or the source of the module it imports.
 */
function compositionSourceOf(launcherPath) {
   /** @type {string} The launcher source. */
   const launcher = fs.readFileSync(path.join(repoRoot, launcherPath), 'utf8');
   /** @type {RegExpMatchArray | null} The module the launcher imports in place of a composition. */
   const imported = launcher.includes('createWiretapServer(')
      ? null
      : launcher.match(/await import\('(\.\/\w+\.mjs)'\)/);
   return imported ? fs.readFileSync(path.join(repoRoot, path.dirname(launcherPath), imported[1]), 'utf8') : launcher;
}

/**
 * Read the script path each exported starter of `tests/e2e/sidecar.js` passes to `launch`.
 * @returns {Map<string, string>} The script path of each starter, by function name.
 */
function launchScripts() {
   /** @type {Map<string, string>} The script paths found, by starter name. */
   const scripts = new Map();
   for (const match of sidecarSource.matchAll(/export async function (\w+)\(\) \{\s*return launch\('([^']+)'/g)) {
      scripts.set(match[1], match[2]);
   }
   return scripts;
}

describe('the e2e sidecars use a scratch agent script store', () => {
   it('starts every e2e sidecar through e2e launchers, never through the shipping entry', () => {
      /** @type {Map<string, string>} The script path of each starter. */
      const scripts = launchScripts();
      expect([...scripts.keys()].sort()).toEqual([
         'startAgentSidecar',
         'startGateSidecar',
         'startSidecar',
         'startWiringSidecar',
      ]);
      for (const [starter, script] of scripts) {
         expect(script, starter).toMatch(/^tests\/e2e\/\w+\.mjs$/);
         expect(script, starter).not.toMatch(/server:start|server\/index\.ts/);
      }
   });

   it('gives every e2e launcher\'s sidecar a new scratch agent script root', () => {
      for (const [starter, script] of launchScripts()) {
         /** @type {string} The source that holds the launcher's composition. */
         const launcher = compositionSourceOf(script);
         /** @type {RegExpMatchArray[]} The sidecar compositions the launcher starts. */
         const compositions = [...launcher.matchAll(/createWiretapServer\(([^;]*?)\);/gs)];
         expect(compositions, starter).toHaveLength(1);
         expect(compositions[0][1], starter).toMatch(/agentScripts: \{ root: scratchRoot\('[\w-]+'\) \}/);
         expect(launcher, starter).toContain("import { scratchRoot } from '../unit/backupTestHelpers.js';");
      }
   });

   it('each e2e launcher passes writeLog with a scratch root', () => {
      for (const [starter, script] of launchScripts()) {
         /** @type {string} The source that holds the launcher's composition. */
         const launcher = compositionSourceOf(script);
         /** @type {RegExpMatchArray[]} The sidecar compositions the launcher starts. */
         const compositions = [...launcher.matchAll(/createWiretapServer\(([^;]*?)\);/gs)];
         expect(compositions, starter).toHaveLength(1);
         expect(compositions[0][1], starter).toMatch(/writeLog: \{ root: scratchRoot\('[\w-]+'\) \}/);
      }
   });
});
