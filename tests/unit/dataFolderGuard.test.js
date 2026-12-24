// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { checkDataFolderListing, listFolder, recordDataFolderListing } from '../e2e/dataFolderGuard.js';
import { scratchRoot } from './backupTestHelpers.js';

/**
 * Make a synthetic Foundry user data folder whose Wiretap folder holds two files, and record its listing.
 * @returns {{ userData: string, folder: string, snapshot: string }} The user data folder, its Wiretap folder and the
 * snapshot file.
 */
function recorded() {
   /** @type {string} The scratch folder of the test. */
   const root = scratchRoot('data-folder-guard');
   /** @type {string} The user data folder. */
   const userData = path.join(root, 'ud');
   /** @type {string} The guarded folder. */
   const folder = path.join(userData, 'Wiretap');
   fs.mkdirSync(path.join(folder, 'backups'), { recursive: true });
   fs.writeFileSync(path.join(folder, 'backups', 'b.txt'), 'MOCK_B');
   fs.writeFileSync(path.join(folder, 'backups', 'a.txt'), 'MOCK');
   /** @type {string} The snapshot file, in a folder that does not exist yet. */
   const snapshot = path.join(root, 'state', 'listing.json');
   recordDataFolderListing(userData, snapshot);
   return {
      userData,
      folder,
      snapshot,
   };
}

describe('the e2e data folder guard', () => {
   it('lists a missing folder as null', () => {
      expect(listFolder(path.join(scratchRoot('data-folder-guard'), 'missing'))).toBeNull();
   });

   it('lists files with relative paths, sizes and times, sorted', () => {
      const { folder } = recorded();
      expect(listFolder(folder)).toEqual([
         {
            path: 'backups/a.txt',
            size: 4,
            mtimeMs: fs.statSync(path.join(folder, 'backups', 'a.txt')).mtimeMs,
         },
         {
            path: 'backups/b.txt',
            size: 6,
            mtimeMs: fs.statSync(path.join(folder, 'backups', 'b.txt')).mtimeMs,
         },
      ]);
   });

   it('passes when nothing changed', () => {
      const { userData, snapshot } = recorded();
      expect(() => checkDataFolderListing(userData, snapshot)).not.toThrow();
   });

   it('names an added, a removed and a changed file', () => {
      const { userData, folder, snapshot } = recorded();
      fs.writeFileSync(path.join(folder, 'added.txt'), 'MOCK');
      fs.renameSync(path.join(folder, 'backups', 'a.txt'), path.join(userData, 'moved.txt'));
      fs.writeFileSync(path.join(folder, 'backups', 'b.txt'), 'MOCK_LONGER');
      expect(() => checkDataFolderListing(userData, snapshot)).toThrow(new Error(
         `the e2e run changed ${folder}: added.txt, backups/a.txt, backups/b.txt`,
      ));
   });

   it('names a folder the run created without a file in it', () => {
      const root = scratchRoot('data-folder-guard');
      const snapshot = path.join(root, 'listing.json');
      recordDataFolderListing(root, snapshot);
      fs.mkdirSync(path.join(root, 'Wiretap', 'workspace'), { recursive: true });
      expect(() => checkDataFolderListing(root, snapshot)).toThrow(new Error(
         `the e2e run changed ${path.join(root, 'Wiretap')}: .`,
      ));
   });
});
