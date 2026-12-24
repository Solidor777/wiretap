import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from './settledTest.js';
import { login } from './fixtures.js';
import { startGateSidecar, stopSidecar } from './sidecar.js';
import {
   readGateSettings,
   readSidecarGateState,
   readSidecarObservation,
   recordGateSettings,
   restoreGateSettings,
} from './gates.js';

/** @type {number} The longest wait inside an already-loaded page, in milliseconds. */
const POLL_MS = 1000;

/** @type {string} A scratch Backup folder value under the gitignored `test/tmp/`; the folder itself is never made. */
const scratchFolder = path.join(
   path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'),
   'test',
   'tmp',
   `e2e-gates-${Date.now()}-${process.pid}`,
);

/** @type {import('node:child_process').ChildProcess | undefined} The e2e gate sidecar of this spec file. */
let sidecar;
test.beforeAll(async () => {
   sidecar = await startGateSidecar();
});
test.afterAll(async () => {
   await stopSidecar(sidecar);
});

/**
 * Wait until this page's bridge endpoint is identified.
 * @param {import('@playwright/test').Page} page - The logged-in GM page.
 * @returns {Promise<void>} Resolves once the sidecar acked the identify.
 */
async function expectIdentified(page) {
   await expect
      .poll(() => page.evaluate(() => game.modules.get('wiretap').api.bridge.identified), { timeout: POLL_MS })
      .toBe(true);
}

test.describe('wiretap risk gates', () => {
   test.beforeEach(async ({ page }) => {
      await login(page);
      // A run that died mid-test left its prior values recorded; restore them before recording new ones.
      await restoreGateSettings(page);
      await recordGateSettings(page);
      await expectIdentified(page);
   });

   test.afterEach(async ({ page }) => {
      await restoreGateSettings(page);
   });

   test('toggling a gate as GM updates the sidecar snapshot, and the setting is restored', async ({ page }) => {
      const prior = await readGateSettings(page);
      expect(prior.allowUserWrites, 'the e2e world must start with the gate closed').toBe(false);
      await expect.poll(readSidecarGateState, { timeout: POLL_MS }).toMatchObject({ allowUserWrites: false });

      await page.evaluate(() => game.settings.set('wiretap', 'allowUserWrites', true));
      await expect.poll(readSidecarGateState, { timeout: POLL_MS }).toMatchObject({ allowUserWrites: true });

      await page.evaluate(() => game.settings.set('wiretap', 'allowedPluginModules', 'wiretap-e2e-mod, Bad Id'));
      await expect.poll(readSidecarGateState, { timeout: POLL_MS }).toMatchObject({
         allowUserWrites: true,
         allowedPluginModules: ['wiretap-e2e-mod'],
      });

      await restoreGateSettings(page);
      await expect.poll(readSidecarGateState, { timeout: POLL_MS }).toMatchObject({
         allowUserWrites: false,
         allowedPluginModules: [],
      });
      expect(await readGateSettings(page)).toEqual(prior);
   });

   test('a run killed after changing the Backup folder setting leaves it for the next run to restore', async ({
      page,
   }) => {
      /** @type {string} The Backup folder setting's value before the test. */
      const prior = await page.evaluate(() => game.settings.get('wiretap', 'backupFolder'));
      try {
         await page.evaluate((dir) => game.settings.set('wiretap', 'backupFolder', dir), scratchFolder);
         // A killed run never reaches its afterEach; the next run's beforeEach restores the pending record.
         await restoreGateSettings(page);
         expect(await page.evaluate(() => game.settings.get('wiretap', 'backupFolder'))).toBe(prior);
      } finally {
         if (await page.evaluate(() => game.settings.get('wiretap', 'backupFolder')) !== prior) {
            await page.evaluate((value) => game.settings.set('wiretap', 'backupFolder', value), prior);
         }
      }
   });

   test('resetting a gate to its default deletes the Setting document and closes the sidecar snapshot', async ({
      page,
   }) => {
      // The gate record restores values, not documents: the stored document this test deletes is put back here, so the
      // world's setting collection is as the test found it.
      /** @type {string | null} The stored JSON of the gate's Setting document before the test; null when none. */
      const prior = await page.evaluate(
         () => game.settings.storage.get('world').getSetting('wiretap.allowPackDeletion')?._source.value ?? null,
      );
      try {
         await page.evaluate(() => game.settings.set('wiretap', 'allowPackDeletion', true));
         await expect.poll(readSidecarGateState, { timeout: POLL_MS }).toMatchObject({ allowPackDeletion: true });

         // Deleting the world Setting document is how Foundry resets a setting to its registered default.
         await page.evaluate(async () => {
            await game.settings.storage.get('world').getSetting('wiretap.allowPackDeletion').delete();
         });
         expect(await page.evaluate(() => game.settings.get('wiretap', 'allowPackDeletion'))).toBe(false);
         await expect.poll(readSidecarGateState, { timeout: POLL_MS }).toMatchObject({ allowPackDeletion: false });
      } finally {
         await page.evaluate(async (stored) => {
            /** @type {Setting | undefined} The gate's Setting document now. */
            const setting = game.settings.storage.get('world').getSetting('wiretap.allowPackDeletion');
            if (stored === null) {
               await setting?.delete();
            } else if (setting?._source.value !== stored) {
               await game.settings.set('wiretap', 'allowPackDeletion', JSON.parse(stored));
            }
         }, prior);
      }
   });

   test('the identify after a reload carries the stored gate state', async ({ page }) => {
      await page.evaluate(() => game.settings.set('wiretap', 'allowFileUpload', true));
      await expect.poll(readSidecarGateState, { timeout: POLL_MS }).toMatchObject({ allowFileUpload: true });
      /** @type {string[]} The sockets connected before the reload; the old endpoint is among them. */
      const oldSocketIds = (await readSidecarObservation()).socketIds;
      expect(oldSocketIds).toHaveLength(1);

      await page.reload();
      await page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60_000 });
      await expectIdentified(page);

      // The old endpoint must be gone, so the snapshot below can only come from the new endpoint's identify; no setting
      // changes after the reload, so no push exists either.
      await expect
         .poll(async () => (await readSidecarObservation()).socketIds, { timeout: POLL_MS })
         .toHaveLength(1);
      const { socketIds, gateState } = await readSidecarObservation();
      expect(socketIds).not.toContain(oldSocketIds[0]);
      expect(gateState.allowFileUpload).toBe(true);
   });
});
