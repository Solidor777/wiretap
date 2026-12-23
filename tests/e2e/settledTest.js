import { expect, test as playwrightTest } from '@playwright/test';
import { login } from './fixtures.js';
import { assertSettled, settleRegistry } from './registry.js';
import { runGmId } from './runRecord.js';

export { expect };

/**
 * Settle the registry on a page, logging in as the run's GM first unless that user's world is ready on it.
 * @param {import('@playwright/test').Page} page - The page to settle on.
 * @returns {Promise<void>} Resolves when the settle found nothing.
 * @throws {Error} Listing what the settle deleted, emptied, found, restored and left.
 */
async function settleOn(page) {
   /** @type {string | null} The id of the user whose world is ready on the page; null when none is. */
   const userId = await page.evaluate(() => (globalThis.game?.ready === true ? game.user.id : null));
   if (userId === null || userId !== runGmId()) {
      await login(page);
   }
   assertSettled(await settleRegistry(page));
}

/**
 * Settle the registry after a test, so a leak fails the test that made it. It uses the test's own page, because Foundry
 * disables a logged-in user on the join form and a second login as the run's GM would hang; only a test that closed its
 * page gets a new one, in a context that is closed again.
 * @param {{ page: import('@playwright/test').Page, browser: import('@playwright/test').Browser }} fixtures - The
 * test's page and browser.
 * @returns {Promise<void>} Resolves when the settle found nothing.
 * @throws {Error} Listing what the settle deleted, emptied, found, restored and left.
 */
export async function settleAfterTest({ page, browser }) {
   if (!page.isClosed()) {
      await settleOn(page);
      return;
   }
   /** @type {import('@playwright/test').BrowserContext} The context of the page that stands in for the closed one. */
   const context = await browser.newContext();
   try {
      await settleOn(await context.newPage());
   } finally {
      await context.close();
   }
}

/**
 * The `test` every e2e spec uses. Its automatic fixture settles the registry after each test. A fixture ends after the
 * `afterEach` hooks, so the settings a spec restores there are compared too. A spec whose tests share recorded
 * documents sets `test.use({ settleScope: 'file' })` and settles in its `afterAll`, because a settle deletes those
 * documents.
 */
export const test = playwrightTest.extend({
   settleScope: [
      'test',
      { option: true },
   ],
   settle: [
      async ({ page, browser, settleScope }, use) => {
         await use();
         if (settleScope !== 'file') {
            await settleAfterTest({
               page,
               browser,
            });
         }
      },
      { auto: true },
   ],
});
