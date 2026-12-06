import { test, expect } from '@playwright/test';
import { login } from './fixtures.js';
import { E2E_PREFIX, assertSettled, recordDocument, settleRegistry, teardownRecorded } from './registry.js';

/** @type {number} The longest wait inside an already-loaded page, in milliseconds. */
const POLL_MS = 1000;

/** @type {string} The `createdBy` value of every document this spec records. */
const CREATED_BY = 'gmOnlyTab.spec';

/** @type {string} The sidebar navigation button of the Wiretap tab. */
const TAB_BUTTON = '#sidebar nav.tabs [data-tab="wiretap"]';

/** @type {string} The sidebar navigation button of Foundry's own chat tab, present for every user. */
const CHAT_BUTTON = '#sidebar nav.tabs [data-tab="chat"]';

/** @type {import('@playwright/test').BrowserContext | undefined} The browser context the player logs in through. */
let playerContext;

test.describe('wiretap sidebar tab is GM-only', () => {
   test.beforeEach(async ({ page }) => {
      await login(page);
      // A run that died mid-test left its documents recorded; remove them before recording new ones.
      await teardownRecorded(page);
   });

   test.afterEach(async ({ page }) => {
      // The player's client closes before the teardown deletes its user.
      await playerContext?.close();
      playerContext = undefined;
      // Anything the flow created and did not record is swept and fails the test, as does any leftover.
      assertSettled(await settleRegistry(page));
   });

   test('a player sees no Wiretap tab and has no tab class', async ({ page, browser }) => {
      /** @type {string} The player's name, unique to this run. */
      const userName = `${E2E_PREFIX}Player ${Date.now()}`;
      /** @type {string} The created player's id. */
      const userId = await page.evaluate(
         async (name) => (await User.create({
            name,
            role: CONST.USER_ROLES.PLAYER,
         })).id,
         userName,
      );
      await recordDocument(page, {
         documentName: 'User',
         id: userId,
         uuid: `User.${userId}`,
         createdBy: CREATED_BY,
      });

      playerContext = await browser.newContext();
      /** @type {import('@playwright/test').Page} The player's Foundry page. */
      const playerPage = await playerContext.newPage();
      await login(playerPage, userName);

      // The sidebar has rendered its navigation, so a missing Wiretap button is not a page still loading.
      await expect(playerPage.locator(CHAT_BUTTON)).toHaveCount(1, { timeout: POLL_MS });
      await expect(playerPage.locator(TAB_BUTTON)).toHaveCount(0, { timeout: POLL_MS });
      // `typeof` because Playwright returns a class from the page as undefined, which would hide a registered tab.
      expect(await playerPage.evaluate(() => typeof CONFIG.ui.wiretap)).toBe('undefined');
   });

   test('the GM still sees the Wiretap tab', async ({ page }) => {
      await expect(page.locator(TAB_BUTTON)).toHaveCount(1, { timeout: POLL_MS });
      expect(await page.evaluate(() => typeof CONFIG.ui.wiretap)).toBe('function');
   });
});
