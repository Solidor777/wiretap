import { DEFAULT_RECORD_FILE, TEST_WORLD, readValidRecord, recordDocument } from './registryCore.js';
import { GATE_OBSERVER_PORT } from './ports.js';
import { AGENT_USER } from './users.js';

/** @type {number} The longest a request to the agent observer may take, in milliseconds. */
const OBSERVER_TIMEOUT_MS = 1000;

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
 * Create the Assistant user the agent runner logs in as and record it on the running list at once, so the teardown or
 * a later run's sweep removes it. Refuses when a user of that name exists that the running list does not hold, because
 * that account was not made by an e2e run.
 * @param {import('@playwright/test').Page} page - A logged-in GM page.
 * @returns {Promise<string>} The id of the created user.
 * @throws {Error} When an unrecorded user named `AGENT_USER` exists.
 */
export async function createAgentUser(page) {
   /** @type {string | null} The id of an existing user of that name, or null. */
   const existing = await page.evaluate((name) => game.users.getName(name)?.id ?? null, AGENT_USER);
   if (existing !== null && !recordedUserIds().includes(existing)) {
      throw new Error(`e2e refuses to create the agent user: an unrecorded user named '${AGENT_USER}' exists.`);
   }
   /** @type {string} The id Foundry gave the new user. */
   const id = await page.evaluate(
      async (name) => (await User.create({
         name,
         role: CONST.USER_ROLES.ASSISTANT,
      })).id,
      AGENT_USER,
   );
   await recordDocument(page, {
      documentName: 'User',
      id,
      uuid: `User.${id}`,
      createdBy: 'agentRunner.spec',
   });
   return id;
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
