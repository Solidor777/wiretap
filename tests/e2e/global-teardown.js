import { DATA_LISTING_FILE, E2E_USER_DATA, checkDataFolderListing } from './dataFolderGuard.js';
import { restorePendingGateRecord } from './gates.js';
import { restorePendingFixtureRecord } from './pluginFixture.js';
import { finalizeRegistry, finishRun } from './registry.js';

/**
 * Playwright global teardown, returned by the global setup, so it runs only after a setup that finished: put back the
 * fixture plugin module's entry in the world's module configuration and restore any gate setting values a spec left
 * recorded as pending, so a failed or interrupted spec cannot leave the fixture enabled or a risk gate open in the test
 * world, then tear down the documents a spec left recorded, sweep the unrecorded e2e documents and census the world,
 * then end the run, putting back every setting a run user changed or added and every removed one, and leaving a setting
 * anyone else changed, and last check that the run left the owner's own data folder as it was. The run end follows the
 * restores, so it sees only what they did not put back, and it and the check run even when the registry fails. The run
 * fails when the sweep found anything unrecorded, when the run end restored or left any setting, when the owner's data
 * folder changed, or when a step throws.
 * @returns {Promise<void>} Resolves once no fixture entry or gate value is pending, the world holds no e2e leftover,
 * the run file is cleared and the owner's data folder is found unchanged.
 * @throws {Error} The failure of the registry, the run end or the check; when several fail, one error whose message
 * holds their messages in that order, separated by line breaks.
 */
export default async function globalTeardown() {
   await restorePendingFixtureRecord();
   await restorePendingGateRecord();
   /** @type {Error | null} What the registry threw, held until the run end has run. */
   let failure = null;
   try {
      await finalizeRegistry();
   } catch (registryError) {
      failure = registryError;
   } finally {
      try {
         await finishRun();
      } catch (settingsError) {
         failure = failure === null ? settingsError : new Error(`${failure.message}\n${settingsError.message}`);
      }
   }
   try {
      checkDataFolderListing(E2E_USER_DATA, DATA_LISTING_FILE);
   } catch (listingError) {
      failure = failure === null ? listingError : new Error(`${failure.message}\n${listingError.message}`);
   }
   if (failure !== null) {
      throw failure;
   }
}
