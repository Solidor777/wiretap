import { chromium } from '@playwright/test';
import config from '../../playwright.config.mjs';
import { login } from './fixtures.js';
import { e2eLog } from './log.js';
import { assertSettled, settleRegistry } from './registryCore.js';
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
 * Global setup step: tear down the documents a crashed earlier run left recorded and sweep the unrecorded ones, as a
 * crashed-run settle, which leaves the settings and the run file to `restorePendingRun`. A crashed run's leftovers are
 * deleted and reported as a warning, not as a failure of this run.
 * @returns {Promise<void>} Resolves once the world holds no recorded or prefixed e2e document.
 */
export async function restorePendingRegistry() {
   /** @type {{ swept: string[], census: string[] }} What the settle did and found. */
   const { swept, census } = await inOwnBrowser((page) => settleRegistry(page, { crashedRun: true }));
   if (swept.length > 0) {
      e2eLog(`removed ${swept.length} unrecorded e2e documents left by an earlier run.`);
   }
   if (census.length > 0) {
      assertSettled({
         swept: [],
         census,
         settings: [],
      });
   }
}

/**
 * Global setup step: end a run a crash left pending. Restores the settings it changed or added up to its last settle
 * and logs them, and logs the settings removed, changed after that or with no modified time, which are left as they
 * are. A crashed run's settings are a warning, not a failure of this run. Launches nothing when no run is pending.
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
 * Global teardown step: end the run, putting back every setting that differs from its snapshot. The run fails when any
 * did.
 * @returns {Promise<void>} Resolves once the run file is cleared and no setting needed restoring.
 * @throws {Error} When the run file is corrupt or belongs to another world, or listing the settings restored.
 */
export async function finishRun() {
   /** @type {string[]} One line per setting restored. */
   const lines = await inOwnBrowser((page) => endRun(page));
   if (lines.length > 0) {
      throw new Error(`e2e settings: ${lines.length} settings changed by the run were restored: ${listed(lines)}.`);
   }
}

/**
 * Global teardown step: tear down the documents a spec left recorded, sweep the unrecorded e2e documents and census
 * the world. The run fails when the sweep found anything the running list did not record or the census is not empty.
 * @returns {Promise<void>} Resolves when the world is clean and nothing unrecorded was found.
 * @throws {Error} Listing the unrecorded documents deleted and the leftovers.
 */
export async function finalizeRegistry() {
   assertSettled(await inOwnBrowser((page) => settleRegistry(page)));
}
