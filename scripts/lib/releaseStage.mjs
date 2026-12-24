import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { findMissingBuildFiles } from './moduleBuildCheck.mjs';

/**
 * The parts of a release staging run. A release ships only the files of an allow-list, so a new file ships when someone
 * adds it to the list, never by default. Nothing here overwrites or deletes a file.
 */

/**
 * @typedef {object} ModuleManifest
 * @property {string} id - The module id.
 * @property {string} version - The module version.
 * @property {string} [manifest] - The address Foundry reads for updates.
 * @property {string} [download] - The address of the module zip.
 * @property {string[]} [esmodules] - The script files Foundry loads.
 * @property {string[]} [styles] - The style files Foundry loads.
 * @property {{ path: string }[]} [languages] - The language files Foundry loads.
 */

/**
 * @typedef {object} PackageLock
 * @property {string} version - The module version.
 * @property {Record<string, { version?: string }>} packages - The locked packages; the module itself is the entry `''`.
 */

/**
 * Read the release version and check that every place that states it agrees: the tag is `v` plus the manifest version,
 * and the package files, when given, hold the same version.
 * @param {object} input - The places that state the version.
 * @param {string} input.tag - The git tag that starts the release.
 * @param {ModuleManifest} input.manifest - The parsed module.json.
 * @param {{ version: string }} [input.packageJson] - The parsed package.json.
 * @param {PackageLock} [input.lock] - The parsed package-lock.json.
 * @returns {string} The version that every place states.
 * @throws {Error} When one place states another version.
 */
export function releaseVersion({ tag, manifest, packageJson, lock }) {
   /** @type {string} The version every other place must match. */
   const version = manifest.version;
   if (tag !== `v${version}`) {
      throw new Error(`the tag is ${tag} but the release version is ${version}`);
   }
   if (packageJson && packageJson.version !== version) {
      throw new Error(`package.json is ${packageJson.version} but the release version is ${version}`);
   }
   if (lock) {
      for (const value of [
         lock.version,
         lock.packages[''].version,
      ]) {
         if (value !== version) {
            throw new Error(`package-lock.json is ${value} but the release version is ${version}`);
         }
      }
   }
   return version;
}

/**
 * Build the manifest a release ships. `manifest` stays the address of the latest release, where Foundry looks for
 * updates; `download` names the zip of this exact version, so an older manifest keeps installing its own files.
 * @param {ModuleManifest} manifest - The parsed tracked module.json.
 * @param {object} release - What the addresses are built from.
 * @param {string} release.repoUrl - The repository address, with no trailing slash.
 * @param {string} release.id - The module id, which names the zip.
 * @param {string} release.version - The version the tag names.
 * @returns {ModuleManifest} A copy with the released addresses.
 * @throws {Error} When the tracked `manifest` is not the address of the latest release.
 */
export function releaseManifest(manifest, { repoUrl, id, version }) {
   /** @type {string} The address of the latest release's manifest. */
   const expected = `${repoUrl}/releases/latest/download/module.json`;
   if (manifest.manifest !== expected) {
      throw new Error(`module.json "manifest" must be ${expected}`);
   }
   return {
      ...manifest,
      manifest: expected,
      download: `${repoUrl}/releases/download/v${version}/${id}.zip`,
   };
}

/**
 * Read one version's section of the changelog, which becomes the release notes.
 * @param {string} text - The content of CHANGELOG.md.
 * @param {string} version - The version whose section is read.
 * @returns {string} The trimmed text between the heading `## <version>` and the next `## ` heading.
 * @throws {Error} When the section is missing or empty.
 */
export function changelogSection(text, version) {
   /** @type {string[]} The changelog lines. */
   const lines = text.split(/\r?\n/);
   /** @type {number} The index of the version's heading, or -1. */
   const start = lines.findIndex((line) => line.trimEnd() === `## ${version}`);
   /** @type {string[]} The lines after the heading; none when there is no heading. */
   const rest = start === -1 ? [] : lines.slice(start + 1);
   /** @type {number} The index in `rest` of the next version's heading, or -1. */
   const end = rest.findIndex((line) => line.startsWith('## '));
   /** @type {string} The section body. */
   const body = (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
   if (body === '') {
      throw new Error(`CHANGELOG.md has no section for ${version}`);
   }
   return body;
}

/**
 * Turn the allow-list into the files to ship. Only files git tracks count, so a stray local file in a listed folder
 * never ships; the build output is the exception, because it is not tracked.
 * @param {readonly string[]} entries - File paths, and folder paths ending in `/`, relative to the module root.
 * @param {(entry: string) => string[]} listTracked - Lists the tracked files at or under an entry.
 * @param {readonly string[]} buildOutputs - The listed files that a build writes and git does not track.
 * @returns {string[]} The file paths, sorted, without duplicates.
 * @throws {Error} When a folder holds no tracked file, or a file is neither tracked nor a build output.
 */
export function expandAllowList(entries, listTracked, buildOutputs) {
   /** @type {string[]} The files of every entry, in list order. */
   const files = entries.flatMap((entry) => {
      if (entry.endsWith('/')) {
         /** @type {string[]} The tracked files under the folder. */
         const tracked = listTracked(entry);
         if (tracked.length === 0) {
            throw new Error(`${entry} holds no tracked file`);
         }
         return tracked;
      }
      if (!buildOutputs.includes(entry) && !listTracked(entry).includes(entry)) {
         throw new Error(`${entry} is in the release list but not tracked by git`);
      }
      return [entry];
   });
   return [...new Set(files)].sort();
}

/**
 * Copy the files of a release into a new folder and write the released manifest there. Every check runs before the
 * first write, so a refused run leaves nothing behind.
 * @param {object} input - What to stage.
 * @param {string} input.root - The module root the files are read from.
 * @param {string} input.out - The folder to create.
 * @param {readonly string[]} input.files - The files to ship, relative to the module root.
 * @param {ModuleManifest} input.manifest - The released manifest, written as `module.json`.
 * @returns {void}
 * @throws {Error} When `out` exists, or a file the manifest names is not in `files` or does not exist.
 */
export function stageRelease({ root, out, files, manifest }) {
   if (existsSync(out)) {
      throw new Error(`${out} already exists`);
   }
   /** @type {string[]} The files the manifest makes Foundry load that the list leaves out. */
   const unlisted = [
      ...(manifest.esmodules ?? []),
      ...(manifest.styles ?? []),
      ...(manifest.languages ?? []).map((language) => language.path),
   ].filter((file) => !files.includes(file));
   if (unlisted.length > 0) {
      throw new Error(`module.json names files missing from the release list: ${unlisted.join(', ')}`);
   }
   /** @type {string[]} The build files the manifest names that no build has written. */
   const missing = findMissingBuildFiles(root);
   if (missing.length > 0) {
      throw new Error(`module.json names files that do not exist: ${missing.join(', ')}`);
   }
   mkdirSync(out, { recursive: true });
   for (const file of files) {
      /** @type {string} Where the file goes. */
      const target = path.join(out, file);
      mkdirSync(path.dirname(target), { recursive: true });
      copyFileSync(path.join(root, file), target);
   }
   writeFileSync(path.join(out, 'module.json'), `${JSON.stringify(manifest, null, 3)}\n`);
}
