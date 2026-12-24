/** @type {string} The name prefix of every document an e2e flow creates; census, sweep and teardown key on it. */
export const E2E_PREFIX = 'Wiretap E2E ';

/** @type {string} The key prefix of every Setting document an e2e flow creates; a Setting has no name. */
export const E2E_SETTING_KEY_PREFIX = 'wiretap-e2e.';

/** @type {string} The world the census, sweep and teardown may touch; override with FOUNDRY_WORLD. */
export const TEST_WORLD = process.env.FOUNDRY_WORLD || 'test-titan';

/** @type {RegExp} A Foundry document id: 16 alphanumeric characters. */
export const ID_PATTERN = /^[A-Za-z0-9]{16}$/;

/** @type {number} The most leftovers or violations a failure message lists. */
const REPORT_MAX = 10;

/**
 * @typedef {{ evaluate: (fn: Function, arg?: unknown) => Promise<unknown> }} EvaluatePage
 * The part of a Playwright page the e2e registry modules use; unit tests pass a stand-in that runs the function in
 * place.
 */

/**
 * Throw unless the page is in the world the e2e suite may modify.
 * @param {EvaluatePage} page - The logged-in GM page.
 * @param {string} world - The only world that may be touched.
 * @returns {Promise<string>} The world id.
 */
export async function assertTestWorld(page, world = TEST_WORLD) {
   // The registry deletes by name prefix, so it only runs in a world that is marked as a test world by its id, or that
   // the environment names exactly. A human-made document named with the prefix in such a world is deleted.
   if (!world.startsWith('test-') && process.env.WIRETAP_E2E_ALLOW_WORLD !== world) {
      throw new Error(
         `e2e registry refuses world '${world}': its id must start with 'test-' ` +
            'or WIRETAP_E2E_ALLOW_WORLD must name it.',
      );
   }
   /** @type {string} The id of the world the page is in. */
   const actual = await page.evaluate(() => game.world.id);
   if (actual !== world) {
      throw new Error(`e2e registry refuses to run in world '${actual}'; it only runs in '${world}'.`);
   }
   return actual;
}

/**
 * Format a bounded list for a failure message.
 * @param {string[]} lines - The items.
 * @returns {string} The first items and the count of the rest.
 */
export function listed(lines) {
   /** @type {string} The shown items. */
   const shown = lines.slice(0, REPORT_MAX).join('; ');
   return lines.length > REPORT_MAX ? `${shown}; and ${lines.length - REPORT_MAX} more` : shown;
}
