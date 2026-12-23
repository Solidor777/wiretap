import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * Check that the installed packages are the ones this version of the module needs. npm writes its hidden lockfile
 * (`node_modules/.package-lock.json`) only at the end of a successful install, so a failed or interrupted install has
 * none and counts as not current.
 */

/**
 * Tell whether every package a user install needs is installed at the locked version. Development and optional
 * packages are not required: a user install leaves the first out, and npm skips the second on some platforms.
 * @param {{ packages: Record<string, { version?: string, dev?: boolean, optional?: boolean, devOptional?: boolean }> }}
 *    lock - The parsed package-lock.json.
 * @param {{ packages: Record<string, { version?: string }> } | null} hiddenLock - npm's parsed hidden lockfile, or null
 *    when there is none.
 * @returns {boolean} True when the install is current.
 */
export function installIsCurrent(lock, hiddenLock) {
   if (hiddenLock === null) {
      return false;
   }
   return Object.entries(lock.packages).every(([location, entry]) => {
      if (location === '' || entry.dev || entry.optional || entry.devOptional) {
         return true;
      }
      /** @type {{ version?: string } | undefined} The installed package at the same location. */
      const installed = hiddenLock.packages[location];
      return installed !== undefined && installed.version === entry.version;
   });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
   /** @type {string} The module root, derived from this file's location (scripts/check-install.mjs). */
   const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
   /** @type {string} The path of npm's hidden lockfile. */
   const hiddenPath = path.join(root, 'node_modules', '.package-lock.json');
   /** @type {object} The parsed package-lock.json. */
   const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
   /** @type {object | null} The parsed hidden lockfile, or null when no install has finished. */
   const hiddenLock = existsSync(hiddenPath) ? JSON.parse(readFileSync(hiddenPath, 'utf8')) : null;
   process.exit(installIsCurrent(lock, hiddenLock) ? 0 : 1);
}
