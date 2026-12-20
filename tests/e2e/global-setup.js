import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { restorePendingGateRecord } from './gates.js';
import { restorePendingFixtureRecord } from './pluginFixture.js';
import { installFixturePlugin } from './pluginFixtureInstall.js';
import { beginRun, restorePendingRegistry, restorePendingRun } from './registry.js';

// The repo root, derived from this file's location (tests/e2e/global-setup.js).
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Playwright global setup: build the e2e bundle (probe-enabled) into dist/ once before the suite, check that the files
 * module.json names exist, install the fixture plugin module, restore the fixture's module configuration entry and any
 * gate setting values, delete any e2e documents a crashed earlier run left (recorded or not), end a run a crash left
 * pending, then start this run. Documents go before settings, so a crashed run's e2e packs are gone before
 * `core.compendiumConfiguration` is compared; the run starts last, so its settings snapshot holds the clean world.
 * Each spec file manages its own fresh sidecar (see tests/e2e/sidecar.js), so the sidecar is not started here.
 * @returns {Promise<void>} Resolves once the e2e bundle is built, the fixture plugin module is installed, its module
 * configuration entry and the recorded gate values are restored, no e2e document or run of an earlier run is left, and
 * the run file is pending with this run's snapshot.
 */
export default async function globalSetup() {
   execSync('npm run build:e2e', { cwd: repoRoot, stdio: 'inherit' });
   // The files module.json makes Foundry load must exist after the build, or the world loads without the module.
   execSync('npm run check:build', { cwd: repoRoot, stdio: 'inherit' });
   installFixturePlugin();
   await restorePendingFixtureRecord();
   await restorePendingGateRecord();
   await restorePendingRegistry();
   await restorePendingRun();
   await beginRun();
}
