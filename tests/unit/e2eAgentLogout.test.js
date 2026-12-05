import { afterEach, describe, it, expect, vi } from 'vitest';
import { waitForAgentLogout } from '../e2e/agentUser.js';

/** @type {string} The synthetic id of the agent test user. */
const AGENT_ID = 'MOCKAGENTUSER001';

/**
 * @typedef {object} FakeGmPage
 * @property {Function} waitForFunction - Runs the given predicate against a fake `game` once per look.
 * @property {object[]} options - The options of each `waitForFunction` call.
 */

/**
 * Build a fake GM page whose `waitForFunction` runs the predicate it is given, in the page's place, against a fake
 * Foundry `game` whose users change from look to look, as Playwright polls a page function.
 * @param {(look: number) => Map<string, { active: boolean }>} usersAt - The users Foundry holds at each look.
 * @returns {FakeGmPage} A page that records the options of each wait.
 */
function fakePage(usersAt) {
   /** @type {object[]} The options of each call. */
   const options = [];
   return {
      options,
      async waitForFunction(predicate, arg, callOptions) {
         options.push(callOptions);
         /** @type {number} How many looks fit in the wait. */
         const looks = Math.floor(callOptions.timeout / callOptions.polling) + 1;
         for (let look = 0; look < looks; look++) {
            /** @type {Map<string, { active: boolean }>} The users of this look. */
            const users = usersAt(look);
            vi.stubGlobal('game', { users: { get: (id) => users.get(id) } });
            if (predicate(arg)) {
               return true;
            }
         }
         throw new Error(`page.waitForFunction: Timeout ${callOptions.timeout}ms exceeded.`);
      },
   };
}

afterEach(() => {
   vi.unstubAllGlobals();
});

describe('waitForAgentLogout', () => {
   it('resolves once Foundry counts the agent user inactive', async () => {
      /** @type {FakeGmPage} A page that sees the agent active for three looks, then inactive. */
      const page = fakePage((look) => new Map([[AGENT_ID, { active: look < 3 }]]));
      await expect(waitForAgentLogout(page, AGENT_ID)).resolves.toBeUndefined();
   });

   it('resolves when Foundry holds no such user', async () => {
      /** @type {FakeGmPage} A page whose Foundry holds no users. */
      const page = fakePage(() => new Map());
      await expect(waitForAgentLogout(page, AGENT_ID)).resolves.toBeUndefined();
   });

   it('rejects naming the user when Foundry still counts it active', async () => {
      /** @type {FakeGmPage} A page that always sees the agent active. */
      const page = fakePage(() => new Map([[AGENT_ID, { active: true }]]));
      await expect(waitForAgentLogout(page, AGENT_ID)).rejects.toThrow(
         `e2e agent user ${AGENT_ID} was still active in Foundry after 1000 ms`,
      );
   });

   it('waits in the page for at most 1000 ms', async () => {
      /** @type {FakeGmPage} A page that sees the agent inactive. */
      const page = fakePage(() => new Map([[AGENT_ID, { active: false }]]));
      await waitForAgentLogout(page, AGENT_ID);
      expect(page.options).toHaveLength(1);
      expect(page.options[0].timeout).toBeLessThanOrEqual(1000);
   });
});
