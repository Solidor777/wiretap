import { DEFAULT_RECORD_FILE, readValidRecord, recordDocument } from './registryCore.js';
import { TEST_WORLD } from './registryShared.js';
import { GATE_OBSERVER_PORT } from './ports.js';
import { AGENT_USER } from './users.js';

/** @type {number} The longest a request to the agent observer may take, in milliseconds. */
const OBSERVER_TIMEOUT_MS = 1000;

/**
 * @type {number} The longest in-page wait for Foundry to count the agent user inactive, in milliseconds. `stopSidecar`
 * has already waited until the agent's Chrome processes ended, so only Foundry's handling of the closed socket and its
 * `userActivity` broadcast to the GM page remain.
 */
const AGENT_LOGOUT_MS = 1000;

/** @type {number} The time between two looks at whether Foundry still counts the agent user active, in milliseconds. */
const AGENT_LOGOUT_STEP_MS = 100;

/**
 * @typedef {object} AgentObservation
 * @property {string[]} agent - The asked user ids that have an agent endpoint on the e2e sidecar.
 * @property {string[]} human - The asked user ids that have a human endpoint on the e2e sidecar.
 * @property {string[]} socketIds - The ids of the sockets connected to the e2e sidecar.
 */

/**
 * Read the ids of the User documents the running list holds as pending.
 * @returns {string[]} The recorded User ids; empty when no list is pending.
 * @throws {Error} When the running list is corrupt or belongs to another world (the registry's own refusal).
 */
function recordedUserIds() {
   /**
    * @type {import('./registryCore.js').RegistryRecord | null} The validated running list, or null when none exists.
    */
   const record = readValidRecord(DEFAULT_RECORD_FILE, TEST_WORLD);
   if (record === null || !record.pending) {
      return [];
   }
   return record.entries.filter((entry) => entry.documentName === 'User').map((entry) => entry.id);
}

/**
 * Create an Assistant user (by default the one the agent runner logs in as) and record it on the running list at once,
 * so the teardown or a later run's sweep removes it. Refuses when a user of that name exists that the running list does
 * not hold, because that account was not made by an e2e run.
 * @param {import('@playwright/test').Page} page - A logged-in GM page.
 * @param {string} [name] - The user's name; it must start with the e2e prefix. Defaults to `AGENT_USER`.
 * @param {string} [createdBy] - The spec named on the running list. Defaults to `agentRunner.spec`.
 * @returns {Promise<string>} The id of the created user.
 * @throws {Error} When an unrecorded user of that name exists.
 */
export async function createAgentUser(page, name = AGENT_USER, createdBy = 'agentRunner.spec') {
   /** @type {string | null} The id of an existing user of that name, or null. */
   const existing = await page.evaluate((userName) => game.users.getName(userName)?.id ?? null, name);
   if (existing !== null && !recordedUserIds().includes(existing)) {
      throw new Error(`e2e refuses to create the user: an unrecorded user named '${name}' exists.`);
   }
   /** @type {string} The id Foundry gave the new user. */
   const id = await page.evaluate(
      async (userName) => (await User.create({
         name: userName,
         role: CONST.USER_ROLES.ASSISTANT,
      })).id,
      name,
   );
   await recordDocument(page, {
      documentName: 'User',
      id,
      uuid: `User.${id}`,
      createdBy,
   });
   return id;
}

/**
 * Wait until the GM page's Foundry no longer counts an e2e user active (an agent user or a watcher user), so the
 * teardown deletes a user with no open connection. Call it after the user's browser has closed: after `stopSidecar`
 * has stopped the agent sidecar, or after the watcher page's context has closed.
 * Foundry keeps a user's activity until that user's last socket closes and sends the ids it holds to every join page
 * (`activeUsers` of `getJoinData`); a join page given the id of a deleted user throws in `Users#_initialize`
 * ("Cannot set properties of undefined (setting 'active')") and never draws its user list, so every login stalls until
 * the socket closes (READ: Foundry 14 `dist/server/views/join.mjs`, `dist/components/activity.mjs`,
 * `public/scripts/foundry.mjs` `Users#_initialize`).
 * @param {import('@playwright/test').Page} page - A logged-in GM page; its Foundry client tracks each user's `active`.
 * @param {string | undefined} userId - The user's id; undefined when the setup never created it.
 * @returns {Promise<void>} Resolves once the GM page sees the user inactive or absent.
 * @throws {Error} Naming the user when it is still active after `AGENT_LOGOUT_MS`.
 */
export async function waitForAgentLogout(page, userId) {
   try {
      await page.waitForFunction((id) => game.users.get(id)?.active !== true, userId, {
         timeout: AGENT_LOGOUT_MS,
         polling: AGENT_LOGOUT_STEP_MS,
      });
   } catch (error) {
      throw new Error(`e2e user ${userId} was still active in Foundry after ${AGENT_LOGOUT_MS} ms`, {
         cause: error,
      });
   }
}

/**
 * Ask the agent observer which of the given users have an agent or a human endpoint on the e2e agent sidecar.
 * @param {string[]} ids - The user ids to ask about.
 * @returns {Promise<AgentObservation>} The observer's answer.
 */
export async function readObservation(ids) {
   /** @type {string} The observer address with the asked ids. */
   const url = `http://127.0.0.1:${GATE_OBSERVER_PORT}/?ids=${ids.map(encodeURIComponent).join(',')}`;
   /** @type {Response} The observer's response. */
   const response = await fetch(url, { signal: AbortSignal.timeout(OBSERVER_TIMEOUT_MS) });
   return response.json();
}
