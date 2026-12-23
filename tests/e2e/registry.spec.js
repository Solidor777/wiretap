import path from 'node:path';
import { test, expect } from '@playwright/test';
import { login } from './fixtures.js';
import {
   E2E_PREFIX,
   assertSettled,
   censusPrefixed,
   recordDocument,
   settleRegistry,
   sweepUnrecorded,
   teardownRecorded,
} from './registry.js';
import { compareSettings, endRun, readValidRunRecord, restoreSettings, startRun } from './runRecord.js';
import { DEFAULT_GM } from './users.js';

/** @type {number} The longest wait inside an already-loaded page, in milliseconds. */
const POLL_MS = 1000;

/**
 * Make sure the world stores a Setting for `wiretap.terminalScrollback`, creating one at the current value when it has
 * none, so a later change of it is a changed setting on every world and not an added one.
 * @param {import('@playwright/test').Page} page - The logged-in GM page.
 * @returns {Promise<{ value: number, created: boolean }>} The current value and whether the Setting was created here.
 */
async function storeScrollback(page) {
   return page.evaluate(async () => {
      /** @type {number} The value to keep. */
      const value = game.settings.get('wiretap', 'terminalScrollback');
      /** @type {boolean} True when the world stores no Setting for the key. */
      const created = game.settings.storage.get('world').getSetting('wiretap.terminalScrollback') === undefined;
      if (created) {
         await game.settings.set('wiretap', 'terminalScrollback', value);
      }
      return {
         value,
         created,
      };
   });
}

/**
 * Undo what a test did to `wiretap.terminalScrollback`: delete the stored Setting `storeScrollback` created, or write
 * the value it found when another one is live.
 * @param {import('@playwright/test').Page} page - The logged-in GM page.
 * @param {{ value: number, created: boolean }} stored - What `storeScrollback` returned.
 * @returns {Promise<void>} Resolves once the setting is as `storeScrollback` found it.
 */
async function putBackScrollback(page, stored) {
   await page.evaluate(async ({ value, created }) => {
      if (created) {
         await game.settings.storage.get('world').getSetting('wiretap.terminalScrollback')?.delete();
      } else if (game.settings.get('wiretap', 'terminalScrollback') !== value) {
         await game.settings.set('wiretap', 'terminalScrollback', value);
      }
   }, stored);
}

test.describe('e2e document registry safety nets', () => {
   test.beforeEach(async ({ page }) => {
      await login(page);
      await teardownRecorded(page);
   });

   test.afterEach(async ({ page }) => {
      assertSettled(await settleRegistry(page));
   });

   test('sweeps an e2e document that no running list recorded and reports it', async ({ page }) => {
      const name = `${E2E_PREFIX}Unrecorded ${Date.now()}`;
      await page.evaluate((actorName) => Actor.create({
         name: actorName,
         type: game.documentTypes.Actor.find((type) => type !== CONST.BASE_DOCUMENT_TYPE),
      }), name);
      await expect.poll(() => censusPrefixed(page), { timeout: POLL_MS }).toContain(`Actor ${name}`);
      expect(await sweepUnrecorded(page)).toEqual([`Actor ${name}`]);
      expect(await page.evaluate((actorName) => game.actors.some((actor) => actor.name === actorName), name)).toBe(
         false,
      );
      expect(await censusPrefixed(page)).toEqual([]);
   });

   test('refuses to delete a recorded document that is not named with the e2e prefix', async ({ page }) => {
      const name = `Not an e2e name ${Date.now()}`;
      const uuid = await page.evaluate(async (actorName) => {
         const actor = await Actor.create({
            name: actorName,
            type: game.documentTypes.Actor.find((type) => type !== CONST.BASE_DOCUMENT_TYPE),
         });
         return actor.uuid;
      }, name);
      try {
         await recordDocument(page, {
            documentName: 'Actor',
            id: uuid.split('.').pop(),
            uuid,
            createdBy: 'registry.spec',
         });
         await expect(teardownRecorded(page)).rejects.toThrow(/not named with the e2e prefix/);
         expect(await page.evaluate((target) => fromUuid(target).then((actor) => actor !== null), uuid)).toBe(true);
      } finally {
         // The spec made this document itself, so it removes it itself, then lets the teardown clear the record.
         await page.evaluate(async (target) => (await fromUuid(target))?.delete(), uuid);
         await teardownRecorded(page);
      }
   });

   test('tears down a recorded embedded document and leaves its parent', async ({ page }) => {
      const parentName = `${E2E_PREFIX}Embedded Parent ${Date.now()}`;
      let swept = [];
      try {
         const made = await page.evaluate(async ({ prefix, actorName }) => {
            const actor = await Actor.create({
               name: actorName,
               type: game.documentTypes.Actor.find((type) => type !== CONST.BASE_DOCUMENT_TYPE),
            });
            const [item] = await actor.createEmbeddedDocuments('Item', [
               {
                  name: `${prefix}Embedded Item`,
                  type: game.documentTypes.Item.find((type) => type !== CONST.BASE_DOCUMENT_TYPE),
               },
            ]);
            return {
               actorUuid: actor.uuid,
               itemUuid: item.uuid,
               itemId: item.id,
            };
         }, {
            prefix: E2E_PREFIX,
            actorName: parentName,
         });
         await recordDocument(page, {
            documentName: 'Item',
            id: made.itemId,
            uuid: made.itemUuid,
            createdBy: 'registry.spec',
         });
         await teardownRecorded(page);
         expect(await page.evaluate((uuid) => fromUuid(uuid).then((item) => item === null), made.itemUuid)).toBe(true);
         expect(await page.evaluate((uuid) => fromUuid(uuid).then((actor) => actor !== null), made.actorUuid)).toBe(
            true,
         );
      } finally {
         // The spec made the unrecorded parent itself, so it sweeps it before the settle.
         swept = await sweepUnrecorded(page);
      }
      // Anything else the sweep found was left by an earlier spec, so it is reported here, not removed in silence.
      expect(swept).toEqual([`Actor ${parentName}`]);
   });

   test('tears down a recorded document in a locked world pack and leaves the pack locked', async ({ page }) => {
      const packLabel = `${E2E_PREFIX}Locked Pack ${Date.now()}`;
      let swept = [];
      try {
         const made = await page.evaluate(async ({ prefix, label }) => {
            const pack = await foundry.documents.collections.CompendiumCollection.createCompendium({
               label,
               type: 'Item',
            });
            const item = await Item.create({
               name: `${prefix}Pack Item`,
               type: game.documentTypes.Item.find((type) => type !== CONST.BASE_DOCUMENT_TYPE),
            }, { pack: pack.collection });
            await pack.configure({ locked: true });
            return {
               packId: pack.collection,
               itemUuid: item.uuid,
               itemId: item.id,
            };
         }, {
            prefix: E2E_PREFIX,
            label: packLabel,
         });
         await recordDocument(page, {
            documentName: 'Item',
            id: made.itemId,
            uuid: made.itemUuid,
            createdBy: 'registry.spec',
         });
         await teardownRecorded(page);
         expect(await page.evaluate(async ({ packId, itemId }) => {
            const pack = game.packs.get(packId);
            return {
               itemGone: (await pack.getDocument(itemId)) === null,
               packPresent: game.packs.has(pack.collection),
               packLocked: pack.locked,
            };
         }, made)).toEqual({
            itemGone: true,
            packPresent: true,
            packLocked: true,
         });
      } finally {
         // The spec made the unrecorded pack itself, so it sweeps it before the settle.
         swept = await sweepUnrecorded(page);
      }
      // Anything else the sweep found was left by an earlier spec, so it is reported here, not removed in silence.
      expect(swept).toEqual([`Compendium ${packLabel}`]);
   });

   test('deleting a recorded scene deletes its combat', async ({ page }) => {
      const made = await page.evaluate(async (prefix) => {
         const scene = await Scene.create({ name: `${prefix}Combat Scene ${Date.now()}` });
         await Combat.create({ scene: scene.id });
         return {
            sceneUuid: scene.uuid,
            sceneId: scene.id,
         };
      }, E2E_PREFIX);
      await recordDocument(page, {
         documentName: 'Scene',
         id: made.sceneId,
         uuid: made.sceneUuid,
         createdBy: 'registry.spec',
      });
      expect(await page.evaluate((id) => game.combats.some((combat) => combat.scene?.id === id), made.sceneId)).toBe(
         true,
      );
      await teardownRecorded(page);
      await expect
         .poll(
            () => page.evaluate((id) => game.combats.some((combat) => combat.scene?.id === id), made.sceneId),
            { timeout: POLL_MS },
         )
         .toBe(false);
   });

   test('sweeps and reports a chat message without the e2e flavor', async ({ page }) => {
      const id = await page.evaluate(async () => (await ChatMessage.create({ content: 'MOCK chat line' })).id);
      try {
         const line = `ChatMessage ${id} (since run start)`;
         expect(await censusPrefixed(page)).toContain(line);
         // The settle runs against the run's real snapshot, so it must find this message and nothing else.
         expect(await settleRegistry(page)).toEqual({
            swept: [line],
            hotbar: [],
            census: [],
            settings: [],
            foreign: [],
         });
         expect(await page.evaluate((messageId) => game.messages.has(messageId), id)).toBe(false);
      } finally {
         // The spec made this message itself, so it removes it itself when the settle did not.
         await page.evaluate((messageId) => game.messages.get(messageId)?.delete(), id);
      }
   });

   test('leaves a chat message of a user outside the run, and reports it once', async ({ page }) => {
      const id = await page.evaluate(async (prefix) => {
         const other = game.users.find((user) => user.id !== game.user.id && !user.name.startsWith(prefix));
         return (await ChatMessage.create({
            content: 'MOCK foreign line',
            author: other.id,
         })).id;
      }, E2E_PREFIX);
      try {
         const first = await settleRegistry(page);
         expect(first.foreign).toHaveLength(1);
         expect(first.foreign[0]).toContain(id);
         expect(first.swept).toEqual([]);
         expect((await settleRegistry(page)).foreign).toEqual([]);
         expect(await page.evaluate((messageId) => game.messages.has(messageId), id)).toBe(true);
      } finally {
         // The spec made this message itself, so it removes it itself.
         await page.evaluate((messageId) => game.messages.get(messageId)?.delete(), id);
      }
   });

   test('restores a world setting changed against its own snapshot', async ({ page }) => {
      // A run file of this test's own, so the suite's real run file is neither read nor written.
      const file = path.resolve('test', 'tmp', `e2e-run-spec-${Date.now()}.json`);
      const stored = await storeScrollback(page);
      const old = stored.value;
      try {
         expect(await page.evaluate(
            () => game.settings.storage.get('world').getSetting('wiretap.terminalScrollback') !== undefined,
         )).toBe(true);
         await startRun(page, { file });
         await page.evaluate((value) => game.settings.set('wiretap', 'terminalScrollback', value), old + 1);
         const record = readValidRunRecord(file, (await page.evaluate(() => game.world.id)));
         const differences = (await compareSettings(page, record.settings, new Set()))
            .filter((difference) => difference.key === 'wiretap.terminalScrollback');
         expect(differences).toHaveLength(1);
         expect(differences[0].kind).toBe('changed');
         await restoreSettings(page, differences);
         expect(await page.evaluate(() => game.settings.get('wiretap', 'terminalScrollback'))).toBe(old);
         expect(await endRun(page, { file })).toEqual({
            restored: [],
            foreign: [],
         });
      } finally {
         // The test changed this setting itself, so it puts it back itself when the restore did not.
         await putBackScrollback(page, stored);
      }
   });

   test('leaves a setting another GM changed, and reports it once', async ({ page, browser }) => {
      // This test logs in twice, which can take longer than the default limit on a busy machine.
      test.setTimeout(120_000);
      // A run file of this test's own, so the suite's real run file does not accept the change.
      const ownRun = path.resolve('test', 'tmp', `e2e-run-spec-foreign-${Date.now()}.json`);
      const stored = await storeScrollback(page);
      const old = stored.value;
      const otherContext = await browser.newContext();
      try {
         await startRun(page, { file: ownRun });
         const otherPage = await otherContext.newPage();
         await login(otherPage, DEFAULT_GM);
         await otherPage.evaluate((value) => game.settings.set('wiretap', 'terminalScrollback', value), old + 1);
         await expect
            .poll(() => page.evaluate(() => game.settings.get('wiretap', 'terminalScrollback')), { timeout: POLL_MS })
            .toBe(old + 1);
         const first = await settleRegistry(page, { runFile: ownRun });
         expect(first.foreign).toEqual([expect.stringContaining('wiretap.terminalScrollback left as it is')]);
         expect(first.settings).toEqual([]);
         expect((await settleRegistry(page, { runFile: ownRun })).foreign).toEqual([]);
         expect(await page.evaluate(() => game.settings.get('wiretap', 'terminalScrollback'))).toBe(old + 1);
      } finally {
         // The run's own GM puts the setting back, so the suite's settle finds no change of anyone else.
         await putBackScrollback(page, stored);
         await otherContext.close();
      }
   });

   test('clears a hotbar slot whose macro was deleted', async ({ page }) => {
      try {
         const userName = await page.evaluate(async (prefix) => {
            const macro = await Macro.create({
               name: `${prefix}Hotbar Macro ${Date.now()}`,
               type: 'script',
               command: '',
            });
            await game.user.assignHotbarMacro(macro, 10);
            await macro.delete();
            return game.user.name;
         }, E2E_PREFIX);
         const line = `Hotbar ${userName} slot 10`;
         expect(await censusPrefixed(page)).toContain(line);
         // The settle runs against the run's real snapshot, so it must find this slot and nothing else.
         expect(await settleRegistry(page)).toEqual({
            swept: [],
            hotbar: [line],
            census: [],
            settings: [],
            foreign: [],
         });
         expect(await page.evaluate(() => game.user.hotbar[10])).toBeUndefined();
      } finally {
         // The spec filled slot 10 itself, so it empties it itself when the settle did not.
         await page.evaluate(async () => {
            if (10 in game.user.hotbar) {
               await game.user.assignHotbarMacro(null, 10);
            }
         });
      }
   });
});
