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
 * The text of the e2e sidecar starters, whose `launch` calls name the command of each sidecar.
 * @type {string}
 */
const sidecarSource = fs.readFileSync(path.join(repoRoot, 'tests/e2e/sidecar.js'), 'utf8');

/**
 * Read the source of the file that holds a launcher's sidecar composition: the launcher itself, or the module it starts
 * through a dynamic `import('./x.mjs')` when it holds none.
 * @param {string} command - The launch command, `npx tsx <launcher>`.
 * @returns {string} The launcher's source, or the source of the module it imports.
 */
function compositionSourceOf(command) {
   /** @type {string} The launcher file path. */
   const launcherPath = command.replace('npx tsx ', '');
   /** @type {string} The launcher source. */
   const launcher = fs.readFileSync(path.join(repoRoot, launcherPath), 'utf8');
   /** @type {RegExpMatchArray | null} The module the launcher imports in place of a composition. */
   const imported = launcher.includes('createWiretapServer(')
      ? null
      : launcher.match(/await import\('(\.\/\w+\.mjs)'\)/);
   return imported ? fs.readFileSync(path.join(repoRoot, path.dirname(launcherPath), imported[1]), 'utf8') : launcher;
}

/**
 * Read the command each exported starter of `tests/e2e/sidecar.js` passes to `launch`.
 * @returns {Map<string, string>} The command of each starter, by function name.
 */
function launchCommands() {
   /** @type {Map<string, string>} The commands found, by starter name. */
   const commands = new Map();
   for (const match of sidecarSource.matchAll(/export async function (\w+)\(\) \{\s*return launch\('([^']+)'/g)) {
      commands.set(match[1], match[2]);
   }
   return commands;
}

describe('the e2e sidecars use a scratch agent script store', () => {
   it('starts every e2e sidecar through e2e launchers, never through the shipping entry', () => {
      /** @type {Map<string, string>} The command of each starter. */
      const commands = launchCommands();
      expect([...commands.keys()].sort()).toEqual([
         'startAgentSidecar',
         'startGateSidecar',
         'startSidecar',
         'startWiringSidecar',
      ]);
      for (const [starter, command] of commands) {
         expect(command, starter).toMatch(/^npx tsx tests\/e2e\/\w+\.mjs$/);
         expect(command, starter).not.toMatch(/server:start|server\/index\.ts/);
      }
   });

   it('gives every e2e launcher\'s sidecar a new scratch agent script root', () => {
      for (const [starter, command] of launchCommands()) {
         /** @type {string} The source that holds the launcher's composition. */
         const launcher = compositionSourceOf(command);
         /** @type {RegExpMatchArray[]} The sidecar compositions the launcher starts. */
         const compositions = [...launcher.matchAll(/createWiretapServer\(([^;]*?)\);/gs)];
         expect(compositions, starter).toHaveLength(1);
         expect(compositions[0][1], starter).toMatch(/agentScripts: \{ root: scratchRoot\('[\w-]+'\) \}/);
         expect(launcher, starter).toContain("import { scratchRoot } from '../unit/backupTestHelpers.js';");
      }
   });

   it('each e2e launcher passes writeLog with a scratch root', () => {
      for (const [starter, command] of launchCommands()) {
         /** @type {string} The source that holds the launcher's composition. */
         const launcher = compositionSourceOf(command);
         /** @type {RegExpMatchArray[]} The sidecar compositions the launcher starts. */
         const compositions = [...launcher.matchAll(/createWiretapServer\(([^;]*?)\);/gs)];
         expect(compositions, starter).toHaveLength(1);
         expect(compositions[0][1], starter).toMatch(/writeLog: \{ root: scratchRoot\('[\w-]+'\) \}/);
      }
   });
});
