import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scratchRoot } from '../unit/backupTestHelpers.js';
import { DATA_LISTING_FILE, E2E_USER_DATA, recordDataFolderListing } from './dataFolderGuard.js';
import { restorePendingGateRecord } from './gates.js';
import globalTeardown from './global-teardown.js';
import { restorePendingFixtureRecord } from './pluginFixture.js';
import { installFixturePlugin } from './pluginFixtureInstall.js';
import { beginRun, ensureRunGm, refuseLiveRun, restorePendingRegistry, restorePendingRun } from './registry.js';

// The repo root, derived from this file's location (tests/e2e/global-setup.js).
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Playwright global setup: create the data folder every sidecar of the run keeps its files in and name it in
 * `WIRETAP_E2E_DATA_FOLDER`, which the test workers and the sidecars they start inherit; then refuse more than one
 * worker and a second run beside a live one, record the listing of the owner's own data folder, which the teardown
 * compares, build the e2e bundle (probe-enabled) into dist/ once before the suite, check that the files module.json
 * names exist, install the fixture plugin module, make sure the run's GM exists, restore the fixture's module
 * configuration entry and any gate setting values, delete any e2e documents a crashed earlier run left (recorded or
 * not), end a run a crash left pending, then start this run and its heartbeat. A live run is refused before the listing
 * and the build, which would overwrite the live run's listing and dist/, and again before the first restore and before
 * the pending run is ended, because another run can begin meanwhile. The run's GM comes before the restores, which log
 * in as it. Documents go before settings, so a crashed run's e2e packs are gone before `core.compendiumConfiguration`
 * is compared; the run starts last, so its settings snapshot holds the clean world. Each spec file manages its own
 * fresh sidecar (see tests/e2e/sidecar.js), so the sidecar is not started here. The teardown is returned instead of
 * named in the Playwright config, because Playwright runs a configured teardown even when the setup threw, and the
 * teardown treats a crashed run's pending run file as this run's.
 * @param {import('@playwright/test').FullConfig} config - The resolved Playwright config; `workers` must be 1.
 * @returns {Promise<() => Promise<void>>} The teardown, which Playwright runs after the suite and which stops the
 * heartbeat last, once the e2e bundle is built, the fixture plugin module is installed, its module configuration entry
 * and the recorded gate values are restored, no e2e document or run of an earlier run is left, and the run file is
 * pending with this run's snapshot.
 * @throws {Error} When the run has more than one worker, before any step, when another run is alive, or when a step
 * fails.
 */
export default async function globalSetup(config) {
   process.env.WIRETAP_E2E_DATA_FOLDER = scratchRoot('e2e-data');
   if (config.workers !== 1) {
      throw new Error(`The e2e suite runs with one worker, not ${config.workers}: every spec shares one Foundry world `
         + 'and one set of ports. Run it without --workers.');
   }
   refuseLiveRun();
   recordDataFolderListing(E2E_USER_DATA, DATA_LISTING_FILE);
   execSync('npm run build:e2e', { cwd: repoRoot, stdio: 'inherit' });
   // The files module.json makes Foundry load must exist after the build, or the world loads without the module.
   execSync('npm run check:build', { cwd: repoRoot, stdio: 'inherit' });
   installFixturePlugin();
   await ensureRunGm();
   // Another run can have begun during the build and the login; the restores would clean it up as a crashed one.
   refuseLiveRun();
   await restorePendingFixtureRecord();
   await restorePendingGateRecord();
   await restorePendingRegistry();
   refuseLiveRun();
   await restorePendingRun();
   /** @type {() => void} Stops the heartbeat of this run. */
   const stopHeartbeat = await beginRun();
   return async () => {
      try {
         await globalTeardown();
      } finally {
         stopHeartbeat();
      }
   };
}
