import { TEST_WORLD, assertTestWorld } from './registryShared.js';
import { RUN_GM } from './users.js';

/** @typedef {import('./registryShared.js').EvaluatePage} EvaluatePage */

/**
 * Create, in the page, the run's GM when no user has its name. Runs in the browser: it reads only its argument and the
 * Foundry globals.
 * @param {string} name - The name of the run's GM.
 * @returns {Promise<boolean>} True when the user is a Gamemaster now; false when a user of that name has another role.
 */
async function createOrCheckGm(name) {
   /** @type {{ role: number } | undefined} The user that already has the name. */
   const existing = [...game.users].find((user) => user.name === name);
   if (existing !== undefined) {
      return existing.role === CONST.USER_ROLES.GAMEMASTER;
   }
   await User.create({
      name,
      role: CONST.USER_ROLES.GAMEMASTER,
   });
   return true;
}

/**
 * Make sure the test world has the Gamemaster the e2e specs log in as, which no person and no other suite uses, so
 * what that user made is the run's. It has no password and is never deleted: its name does not start with the e2e
 * prefix.
 * @param {EvaluatePage} page - A logged-in GM page.
 * @param {{ world?: string }} [options] - The only world that may be touched; `TEST_WORLD` by default.
 * @returns {Promise<void>} Resolves once the user exists as a Gamemaster.
 * @throws {Error} When the page is not in the test world, or a user of that name is not a Gamemaster.
 */
export async function claimRunGm(page, { world = TEST_WORLD } = {}) {
   await assertTestWorld(page, world);
   if (!(await page.evaluate(createOrCheckGm, RUN_GM))) {
      throw new Error(`e2e refuses the user '${RUN_GM}': it exists without the Gamemaster role.`);
   }
}
