/**
 * Installs the file fixture of the file tool e2e tests into the Foundry user-data folder: a small tree under
 * `Data/wiretap-e2e-files/` that `browse_files` and `find_files` list and find. Foundry serves user data as it is on
 * disk, so no restart is needed. Node `fs` only; it overwrites the fixture files and never deletes anything.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** @type {string} The directory of this file (tests/e2e). */
const here = path.dirname(fileURLToPath(import.meta.url));

/** @type {string} The module repository root (…/foundryuserdata/Data/modules/wiretap). */
const repoRoot = path.resolve(here, '..', '..');

/**
 * @type {string} The Foundry user-data directory by default: `FOUNDRY_DATA_PATH`, else three levels above the repo, the
 * same default as `tests/e2e/pluginFixtureInstall.js` and `scripts/e2e-foundry-server.mjs`.
 */
const DEFAULT_DATA_PATH = process.env.FOUNDRY_DATA_PATH ?? path.resolve(repoRoot, '..', '..', '..');

/** @type {string} The fixture folder, as a path relative to the user-data root (the form the file tools use). */
export const FILE_FIXTURE_FOLDER = 'wiretap-e2e-files';

/** @type {string} A fixed 1x1 PNG as base64, so the image files load as images. */
const PIXEL_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJ'
   + 'RU5ErkJggg==';

/** @type {Record<string, Buffer>} Each fixture file, as a path relative to the fixture folder, and its content. */
const FIXTURE_CONTENT = {
   'tokens/Wiretap E2E Goblin Art.png': Buffer.from(PIXEL_PNG_BASE64, 'base64'),
   'tokens/notes.txt': Buffer.from('Wiretap E2E file fixture: a text file that kind image leaves out.\n', 'utf8'),
   'maps/deep/Wiretap E2E Map.png': Buffer.from(PIXEL_PNG_BASE64, 'base64'),
};

/**
 * Write every fixture file under `<dataPath>/Data/wiretap-e2e-files/`, creating each file's parent folder when it is
 * missing. Files already there are overwritten; other files in the folder are left in place.
 * @param {string} [dataPath] - The Foundry user-data directory; `FOUNDRY_DATA_PATH`, else three levels above the
 * repo, when omitted.
 * @returns {string} The fixture folder on disk.
 */
export function installFileFixture(dataPath = DEFAULT_DATA_PATH) {
   /** @type {string} The folder the files are written to. */
   const dir = path.join(dataPath, 'Data', FILE_FIXTURE_FOLDER);
   for (const [name, content] of Object.entries(FIXTURE_CONTENT)) {
      /** @type {string} Where this file is written. */
      const target = path.join(dir, name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
   }
   return dir;
}
