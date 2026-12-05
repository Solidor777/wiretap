import { describe, it, expect } from 'vitest';
import { waitForAgentLogout } from '../e2e/agentUser.js';

/** @type {string} The synthetic id of the agent test user. */
const AGENT_ID = 'MOCKAGENTUSER001';

/**
 * Build a fake GM page whose Foundry client reports the agent user active for a number of looks, then inactive.
 * @param {number} activeLooks - How many looks see the agent user still active.
 * @returns {{ page: { evaluate: Function }, looks: () => number, ids: () => string[] }} The page, the count of looks
 * and the user ids each look asked about.
 */
function fakePage(activeLooks) {
   /** @type {string[]} The user id each look asked about. */
   const asked = [];
   return {
      page: {
         evaluate: async (fn, id) => {
            asked.push(id);
            return asked.length <= activeLooks;
         },
      },
      looks: () => asked.length,
      ids: () => asked,
   };
}

describe('waitForAgentLogout', () => {
   it('resolves only once Foundry no longer counts the agent user active', async () => {
      /** @type {ReturnType<typeof fakePage>} A page that sees the agent active for three looks. */
      const fake = fakePage(3);
      await waitForAgentLogout(fake.page, AGENT_ID, { limitMs: 5000, stepMs: 1 });
      expect(fake.looks()).toBe(4);
      expect(new Set(fake.ids())).toEqual(new Set([AGENT_ID]));
   });

   it('rejects naming the user when the agent stays active past the limit', async () => {
      /** @type {ReturnType<typeof fakePage>} A page that always sees the agent active. */
      const fake = fakePage(Number.POSITIVE_INFINITY);
      await expect(waitForAgentLogout(fake.page, AGENT_ID, { limitMs: 20, stepMs: 1 })).rejects.toThrow(
         `e2e agent user ${AGENT_ID} was still active in Foundry after 20 ms`,
      );
   });
});
