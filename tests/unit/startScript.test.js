// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scratchRoot } from './backupTestHelpers.js';

/**
 * The start script for macOS and Linux.
 * @type {string}
 */
const START_SCRIPT = path.resolve(
   path.dirname(fileURLToPath(import.meta.url)),
   '..',
   '..',
   'scripts',
   'start-wiretap.sh',
);

/**
 * Whether this computer has a POSIX shell on its PATH; Windows need not have one.
 * @type {boolean}
 */
const HAS_SH = spawnSync('sh', [
   '-c',
   'exit 0',
]).status === 0;

/**
 * Run a copy of the start script in a scratch module with both macOS terminal helpers. Stand-ins on the PATH replace
 * the programs it calls: `uname` names the system, and `chmod` and `npm` only record their arguments.
 * @param {string} system - The name `uname` prints.
 * @returns {string[]} The recorded calls, in order.
 */
function recordedCalls(system) {
   /** @type {string} The scratch module root. */
   const root = scratchRoot('start-script');
   for (const folder of [
      'bin',
      'scripts',
      'node_modules/node-pty/prebuilds/darwin-arm64',
      'node_modules/node-pty/prebuilds/darwin-x64',
   ]) {
      fs.mkdirSync(path.join(root, folder), { recursive: true });
      if (folder.includes('darwin')) {
         fs.writeFileSync(path.join(root, folder, 'spawn-helper'), '');
      }
   }
   fs.copyFileSync(START_SCRIPT, path.join(root, 'scripts', 'start-wiretap.sh'));
   for (const [name, body] of [
      ['node', 'exit 0'],
      ['uname', `echo ${system}`],
      ['chmod', 'echo "chmod $*" >> calls.txt'],
      ['npm', 'echo "npm $*" >> calls.txt'],
   ]) {
      fs.writeFileSync(path.join(root, 'bin', name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
   }
   spawnSync('sh', ['scripts/start-wiretap.sh'], {
      cwd: root,
      env: {
         ...process.env,
         PATH: `${path.join(root, 'bin')}${path.delimiter}${process.env.PATH}`,
      },
   });
   return fs.readFileSync(path.join(root, 'calls.txt'), 'utf8').trim().split('\n');
}

describe.skipIf(!HAS_SH)('the start script', () => {
   it('makes the macOS terminal helpers executable before it starts the sidecar', () => {
      expect(recordedCalls('Darwin')).toEqual([
         'chmod +x node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper '
            + 'node_modules/node-pty/prebuilds/darwin-x64/spawn-helper',
         'npm run server:start',
      ]);
   });
});
