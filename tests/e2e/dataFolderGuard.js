import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * The guard of the owner's own Wiretap files: the e2e suite runs against a Foundry whose user data folder can hold the
 * owner's data folder (the agent file, backups, saved scripts), and every e2e sidecar must keep its files elsewhere. A
 * run records the folder's listing at its start and fails at its end when the listing differs.
 */

/** @type {string} The repo root, derived from this file's location. */
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** @type {string} The Foundry user data folder this checkout is installed in (<user data>/Data/modules/wiretap). */
export const E2E_USER_DATA = path.resolve(REPO_ROOT, '..', '..', '..');

/** @type {string} The file that holds the listing recorded at the start of the run; overwritten by each run. */
export const DATA_LISTING_FILE = path.join(REPO_ROOT, 'test', 'state', 'wiretap-data-listing.json');

/**
 * @typedef {object} ListedFile
 * @property {string} path - The file's path relative to the listed folder, with forward slashes.
 * @property {number} size - The file's size in bytes.
 * @property {number} mtimeMs - The file's modification time, in milliseconds since the epoch.
 */

/**
 * List every file below a folder, sorted by path.
 * @param {string} folder - The absolute path of the folder.
 * @returns {ListedFile[] | null} The files, or null when the folder is missing.
 */
export function listFolder(folder) {
   if (!fs.existsSync(folder)) {
      return null;
   }
   return fs.readdirSync(folder, {
      recursive: true,
      withFileTypes: true,
   })
      .filter((entry) => !entry.isDirectory())
      .map((entry) => {
         /** @type {string} The file's absolute path. */
         const full = path.join(entry.parentPath, entry.name);
         /** @type {fs.Stats} The file's own data; a symbolic link is not followed. */
         const stats = fs.lstatSync(full);
         return {
            path: path.relative(folder, full).split(path.sep).join('/'),
            size: stats.size,
            mtimeMs: stats.mtimeMs,
         };
      })
      .sort((a, b) => (a.path < b.path ? -1 : 1));
}

/**
 * Build the path of the data folder a sidecar uses by default.
 * @param {string} userData - The Foundry user data folder.
 * @returns {string} The absolute path of its Wiretap folder.
 */
function guardedFolder(userData) {
   return path.join(userData, 'Wiretap');
}

/**
 * Record the listing of the owner's data folder at the start of a run.
 * @param {string} userData - The Foundry user data folder.
 * @param {string} snapshotFile - The file the listing is written to.
 * @returns {void}
 */
export function recordDataFolderListing(userData, snapshotFile) {
   fs.mkdirSync(path.dirname(snapshotFile), { recursive: true });
   fs.writeFileSync(snapshotFile, JSON.stringify(listFolder(guardedFolder(userData))));
}

/**
 * Compare the owner's data folder with the listing recorded at the start of the run.
 * @param {string} userData - The Foundry user data folder.
 * @param {string} snapshotFile - The file the listing was written to.
 * @returns {void}
 * @throws {Error} Naming the folder and each added, removed or changed path; `.` stands for the folder itself, created
 * or removed with no file in it.
 */
export function checkDataFolderListing(userData, snapshotFile) {
   /** @type {string} The guarded folder. */
   const folder = guardedFolder(userData);
   /** @type {ListedFile[] | null} The listing at the start of the run. */
   const before = JSON.parse(fs.readFileSync(snapshotFile, 'utf8'));
   /** @type {ListedFile[] | null} The listing now. */
   const after = listFolder(folder);
   /** @type {Map<string, string>} Each recorded file's data by path. */
   const recorded = new Map((before ?? []).map((file) => [
      file.path,
      JSON.stringify(file),
   ]));
   /** @type {Map<string, string>} Each present file's data by path. */
   const present = new Map((after ?? []).map((file) => [
      file.path,
      JSON.stringify(file),
   ]));
   /** @type {string[]} The paths whose data differs, sorted. */
   const changed = [
      ...new Set([
         ...recorded.keys(),
         ...present.keys(),
      ]),
   ].filter((file) => recorded.get(file) !== present.get(file)).sort();
   if (changed.length === 0 && (before === null) !== (after === null)) {
      changed.push('.');
   }
   if (changed.length > 0) {
      throw new Error(`the e2e run changed ${folder}: ${changed.join(', ')}`);
   }
}
