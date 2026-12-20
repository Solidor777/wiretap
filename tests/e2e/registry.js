import { chromium } from '@playwright/test';
import config from '../../playwright.config.mjs';
import { login } from './fixtures.js';
import { e2eLog } from './log.js';
import { TEST_WORLD, assertSettled, settleRegistry } from './registryCore.js';
import { DEFAULT_RUN_FILE, endRun, readValidRunRecord, startRun } from './runRecord.js';

export {
   ALLOWED_DOCUMENT_NAMES,
   E2E_PREFIX,
   E2E_SETTING_KEY_PREFIX,
   assertSettled,
   censusPrefixed,
   recordDocument,
   settleRegistry,
   sweepUnrecorded,
   teardownRecorded,
} from './registryCore.js';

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
      });
   }
}

/**
 * Global setup step: end a run a crash left pending, logging each setting that differs from its snapshot. Launches
 * nothing when no run is pending.
 * @returns {Promise<void>} Resolves once no run is pending.
 * @throws {Error} When the run file is corrupt or belongs to another world.
 */
export async function restorePendingRun() {
   /** @type {import('./runRecord.js').RunRecord | null} The run file, validated. */
   const record = readValidRunRecord(DEFAULT_RUN_FILE, TEST_WORLD);
   if (record === null || !record.pending) {
      return;
   }
   /** @type {string[]} One line per setting that differs from the crashed run's snapshot. */
   const lines = await inOwnBrowser((page) => endRun(page));
   for (const line of lines) {
      e2eLog(`settings measurement (crashed run): ${line}`);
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
 * Global teardown step: end the run, logging each setting that differs from its snapshot.
 * @returns {Promise<void>} Resolves once the run file is cleared.
 * @throws {Error} When the run file is corrupt or belongs to another world.
 */
export async function finishRun() {
   /** @type {string[]} One line per setting that differs from the run's snapshot. */
   const lines = await inOwnBrowser((page) => endRun(page));
   for (const line of lines) {
      e2eLog(`settings measurement (run end): ${line}`);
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
