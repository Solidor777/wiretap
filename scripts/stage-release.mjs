import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
   changelogSection,
   expandAllowList,
   releaseManifest,
   releaseVersion,
   stageRelease,
} from './lib/releaseStage.mjs';

/**
 * Stage a Wiretap release: `node scripts/stage-release.mjs --tag <tag> --out <folder>`. It checks the version, copies
 * the allow-listed files into the new folder, writes the release notes to `<folder>-notes.md` and prints each staged
 * path.
 */

/**
 * @type {readonly string[]} The only files a release ships; an entry ending in `/` stands for the tracked files under
 * it. `NOTICE.md` holds the licences of the packages bundled in `dist/`, which must travel with them.
 * `dist/index.js.map` is left out because it carries the source text.
 */
export const RELEASE_FILES = [
   'module.json',
   'package.json',
   'package-lock.json',
   'LICENSE',
   'NOTICE.md',
   'README.md',
   'CHANGELOG.md',
   'dist/index.js',
   'dist/style.css',
   'lang/',
   'skills/',
   'server/',
   'shared/',
   'scripts/start-wiretap.cmd',
   'scripts/start-wiretap.sh',
   'scripts/check-node.mjs',
   'scripts/check-install.mjs',
];

/**
 * Read the command line.
 * @param {string[]} argv - The arguments after the script name.
 * @returns {{ tag: string, out: string }} The release tag and the absolute path of the folder to create.
 * @throws {Error} When an argument is missing or unknown.
 */
function readArguments(argv) {
   /** @type {{ tag?: string, out?: string }} The parsed options. */
   const { tag, out } = parseArgs({
      args: argv,
      options: {
         tag: { type: 'string' },
         out: { type: 'string' },
      },
   }).values;
   if (!tag) {
      throw new Error('--tag <tag> is required');
   }
   if (!out) {
      throw new Error('--out <folder> is required');
   }
   return {
      tag,
      out: path.resolve(out),
   };
}

/**
 * Stage the release the command line asks for.
 * @param {string[]} argv - The arguments after the script name.
 * @returns {void}
 * @throws {Error} When a check fails.
 */
function main(argv) {
   const { tag, out } = readArguments(argv);
   /** @type {string} The module root, derived from this file's location (scripts/stage-release.mjs). */
   const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
   /**
    * Read a text file of the module.
    * @param {string} file - The path relative to the module root.
    * @returns {string} The file's text.
    */
   const read = (file) => readFileSync(path.join(root, file), 'utf8');
   /** @type {import('./lib/releaseStage.mjs').ModuleManifest & { url: string }} The tracked manifest. */
   const manifest = JSON.parse(read('module.json'));
   /** @type {string} The version every version field agrees on. */
   const version = releaseVersion({
      tag,
      manifest,
      packageJson: JSON.parse(read('package.json')),
      lock: JSON.parse(read('package-lock.json')),
   });
   /** @type {import('./lib/releaseStage.mjs').ModuleManifest} The manifest the release ships. */
   const released = releaseManifest(manifest, {
      repoUrl: manifest.url,
      id: manifest.id,
      version,
   });
   /** @type {string} The release notes. */
   const notes = changelogSection(read('CHANGELOG.md'), version);
   /** @type {string[]} The files to ship. */
   const files = expandAllowList(
      RELEASE_FILES,
      // `-z` keeps git from quoting a path with special characters.
      (entry) => execFileSync('git', [
         'ls-files',
         '-z',
         '--',
         entry,
      ], {
         cwd: root,
         encoding: 'utf8',
      }).split('\0').filter((file) => file !== ''),
      [
         ...(manifest.esmodules ?? []),
         ...(manifest.styles ?? []),
      ],
   );
   stageRelease({
      root,
      out,
      files,
      manifest: released,
   });
   writeFileSync(`${out}-notes.md`, `${notes}\n`);
   console.log(files.join('\n'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
   try {
      main(process.argv.slice(2));
   }
   catch (error) {
      console.error(`Wiretap release stage | ${error.message}`);
      process.exit(1);
   }
}
