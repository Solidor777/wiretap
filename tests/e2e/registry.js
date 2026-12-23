import { chromium } from '@playwright/test';
import config from '../../playwright.config.mjs';
import { login } from './fixtures.js';
import { e2eLog } from './log.js';
import { assertSettled, listChangedDocuments, settleRegistry } from './registryCore.js';
import { TEST_WORLD, listed } from './registryShared.js';
import { DEFAULT_RUN_FILE, endRun, readValidRunRecord, restoreCrashedRun, startRun } from './runRecord.js';

export {
   ALLOWED_DOCUMENT_NAMES,
   assertSettled,
   censusPrefixed,
   recordDocument,
   settleRegistry,
   sweepUnrecorded,
   teardownRecorded,
} from './registryCore.js';
export { E2E_PREFIX, E2E_SETTING_KEY_PREFIX } from './registryShared.js';

/**
 * Run a step from a headless browser of its own, logged in as the GM, for the global setup and the global teardown.
 * @template T
 * @param {(page: import('@playwright/test').Page) => Promise<T>} fn - The step, given the logged-in page.
 * @returns {Promise<T>} What the step returned.
 */
async function inOwnBrowser(fn) {
   /** @type {import('@playwright/test').Browser} A headless browser used only for this step. */
   const browser = await chromium.launch({ headless: true });
   try {
      /** @type {import('@playwright/test').Page} The page that logs in as the GM. */
      const page = await browser.newPage({ baseURL: config.use.baseURL });
      await login(page);
      return await fn(page);
   } finally {
      await browser.close();
   }
}

/**
 * Global setup step: tear down the documents a crashed earlier run left recorded, sweep the unrecorded ones and empty
 * the broken hotbar slots of its users, as a crashed-run settle, which leaves the settings to `restorePendingRun`. A
 * crashed run's leftovers are cleaned up and reported as a warning, not as a failure of this run.
 * @returns {Promise<void>} Resolves once the world holds no recorded or prefixed e2e document.
 * @throws {Error} When the census still finds a leftover.
 */
export async function restorePendingRegistry() {
   /** @type {import('./registryCore.js').SettleResult} What the settle did and found. */
   const { swept, hotbar, census } = await inOwnBrowser((page) => settleRegistry(page, { crashedRun: true }));
   if (swept.length > 0) {
      e2eLog(
         `removed ${swept.length} unrecorded e2e documents and chat messages left by an earlier run: ${listed(swept)}`,
      );
   }
   if (hotbar.length > 0) {
      e2eLog(`emptied ${hotbar.length} hotbar slots an earlier run left without their macro: ${listed(hotbar)}`);
   }
   if (census.length > 0) {
      assertSettled({
         swept: [],
         hotbar: [],
         census,
         settings: [],
         foreign: [],
      });
   }
}

/**
 * Global setup step: end a run a crash left pending. Restores the settings its users changed or added up to its last
 * settle and logs them, and logs the settings removed, changed after that or by anyone else, or with no modified time,
 * which are left as they are. A crashed run's settings are a warning, not a failure of this run. Launches nothing when
 * no run is pending.
 * @returns {Promise<void>} Resolves once no run is pending.
 * @throws {Error} When the run file is corrupt or belongs to another world.
 */
export async function restorePendingRun() {
   /** @type {import('./runRecord.js').RunRecord | null} The run file, validated. */
   const record = readValidRunRecord(DEFAULT_RUN_FILE, TEST_WORLD);
   if (record === null || !record.pending) {
      return;
   }
   /** @type {{ restored: string[], left: string[] }} The settings put back and those left as they are. */
   const { restored, left } = await inOwnBrowser((page) => restoreCrashedRun(page));
   if (restored.length > 0) {
      e2eLog(`restored ${restored.length} settings a crashed run changed: ${listed(restored)}`);
   }
   if (left.length > 0) {
      e2eLog(`left ${left.length} settings the crashed run may not have changed: ${listed(left)}`);
   }
}

/**
 * Global setup step, after every restore: start the run, stamping its start and snapshotting the clean world's
 * settings.
 * @returns {Promise<void>} Resolves once the pending run file is written.
 * @throws {Error} When the run file is corrupt or a run is still pending.
 */
export async function beginRun() {
   await inOwnBrowser((page) => startRun(page));
}

/**
 * Write one log line that names the world documents without the e2e prefix changed since the run started, which stay as
 * they are. Writes nothing when there are none.
 * @param {{ byRun: string[], byOthers: string[] }} changed - The documents, from `listChangedDocuments`.
 * @returns {void}
 */
function logChangedDocuments({ byRun, byOthers }) {
   if (byRun.length === 0 && byOthers.length === 0) {
      return;
   }
   e2eLog(
      'world documents changed since the run started, left as they are: ' +
         `${byRun.length} last changed by a run user (probable leaks): ${listed(byRun) || 'none'}; ` +
         `${byOthers.length} last changed by someone else: ${listed(byOthers) || 'none'}`,
   );
}

/**
 * Global teardown step: log the world documents changed since the run started, then end the run, putting back every
 * setting the run changed. The run fails when a setting was put back or when anyone else changed one, which is left.
 * @returns {Promise<void>} Resolves once the run file is cleared and no setting differed from its snapshot.
 * @throws {Error} When the run file is corrupt or belongs to another world, or listing the settings restored and left.
 */
export async function finishRun() {
   /** @type {{ restored: string[], foreign: string[] }} One line per setting restored and per setting left. */
   const { restored, foreign } = await inOwnBrowser(async (page) => {
      // The run file names the run's start and users only until the run ends.
      logChangedDocuments(await listChangedDocuments(page));
      return endRun(page);
   });
   /** @type {string[]} The problems found. */
   const problems = [];
   if (restored.length > 0) {
      problems.push(`${restored.length} settings changed by the run were restored: ${listed(restored)}`);
   }
   if (foreign.length > 0) {
      problems.push(`${foreign.length} settings no run user changed were left as they are: ${listed(foreign)}`);
   }
   if (problems.length > 0) {
      throw new Error(`e2e settings: ${problems.join('. ')}.`);
   }
}

/**
 * Global teardown step: settle the registry once more, as a spec does. The run fails when the settle found anything.
 * @returns {Promise<void>} Resolves when the world is clean and the settle found nothing.
 * @throws {Error} Listing what the settle deleted, emptied, found, restored and left.
 */
export async function finalizeRegistry() {
   assertSettled(await inOwnBrowser((page) => settleRegistry(page)));
}
