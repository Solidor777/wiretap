import { restorePendingGateRecord } from './gates.js';
import { restorePendingFixtureRecord } from './pluginFixture.js';
import { finalizeRegistry, finishRun } from './registry.js';

/**
 * Playwright global teardown, returned by the global setup, so it runs only after a setup that finished: put back the
 * fixture plugin module's entry in the world's module configuration and restore any gate setting values a spec left
 * recorded as pending, so a failed or interrupted spec cannot leave the fixture enabled or a risk gate open in the test
 * world, then tear down the documents a spec left recorded, sweep the unrecorded e2e documents and census the world,
 * and last end the run, putting back every setting a run user changed or added and every removed one, and leaving a
 * setting anyone else changed. The run end follows the restores, so it sees only what they did not put back, and runs
 * even when the registry fails. The run fails when the sweep found anything unrecorded, when the run end restored or
 * left any setting, or when a step throws.
 * @returns {Promise<void>} Resolves once no fixture entry or gate value is pending, the world holds no e2e leftover and
 * the run file is cleared.
 * @throws {Error} The registry's or the run end's failure; when both fail, one error whose message is the registry's
 * message, a line break and the run end's message.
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
   if (failure !== null) {
      throw failure;
   }
}
