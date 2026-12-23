import { test, expect } from './settledTest.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createAgentUser, readObservation, waitForAgentLogout } from './agentUser.js';
import { login } from './fixtures.js';
import { foundryRestartRefusal, restartFoundry } from './foundryRestart.js';
import { recordGateSettings, restoreGateSettings } from './gates.js';
import { E2E_MCP_PORT } from './ports.js';
import { assertSettled, settleRegistry } from './registry.js';
import { startAgentSidecar, stopSidecar } from './sidecar.js';

// The tests share documents made in `beforeAll`, which a settle after each test would delete.
test.use({ settleScope: 'file' });

/** @type {number} The longest wait inside an already-loaded page or on the loopback sidecar, in milliseconds. */
const POLL_MS = 1000;

/**
 * @type {number} The longest wait for the agent to become ready after the sidecar starts: a process start (the sidecar
 * launches a browser that logs in to Foundry and loads the world), exempt from the in-page wait rule.
 */
const AGENT_READY_MS = 90_000;

/**
 * @type {number} The longest wait for the agent to be ready again after Foundry restarts: a process start and a fresh
 * login, exempt from the in-page wait rule.
 */
const AGENT_RECOVERY_MS = 180_000;

/** @type {number} The time between two looks at whether the agent is ready, in milliseconds. */
const AGENT_READY_STEP_MS = 1000;

/** @type {number} The limit of the setup and teardown hooks, which start processes and log in, in milliseconds. */
const HOOK_LIMIT_MS = 180_000;

/** @type {number} The limit of the restart test, which ends and starts Foundry, in milliseconds. */
const RESTART_TEST_LIMIT_MS = 300_000;

/**
 * @type {string | null} Why this run may not restart Foundry (it did not start the Foundry on :30000), or null. Decided
 * before anything else runs, so a Foundry this run did not start is never ended.
 */
let refusal = null;

/** @type {import('node:child_process').ChildProcess | undefined} The e2e agent sidecar of this spec file. */
let sidecar;

/** @type {string} The id of the GM user the setup page logs in as. */
let gmUserId;

/** @type {string} The id of the Assistant user the agent browser logs in as. */
let agentUserId;

/**
 * Open a GM page in a context of its own and log in.
 * @param {import('@playwright/test').Browser} browser - The test browser.
 * @returns {Promise<import('@playwright/test').Page>} The logged-in GM page; closing its context closes it.
 */
async function openGmPage(browser) {
   /** @type {import('@playwright/test').BrowserContext} The GM page's own context. */
   const context = await browser.newContext();
   /** @type {import('@playwright/test').Page} The GM page. */
   const page = await context.newPage();
   await login(page);
   return page;
}

/**
 * Close a GM page and its context.
 * @param {import('@playwright/test').Page} page - A page opened by `openGmPage`; its context is closed with it.
 * @returns {Promise<void>} Resolves once the context is closed.
 */
async function closeGmPage(page) {
   await page.context().close();
}

/**
 * Wait until the agent user has an agent endpoint on a socket the given set does not hold.
 * @param {Set<string>} seen - Socket ids that do not count.
 * @param {number} limitMs - The longest wait, in milliseconds.
 * @returns {Promise<void>} Resolves once the agent is registered on a new socket; rejects after `limitMs`.
 */
async function expectAgentOnNewSocket(seen, limitMs) {
   await expect
      .poll(async () => {
         /** @type {import('./agentUser.js').AgentObservation} The observer's answer. */
         const observation = await readObservation([agentUserId]);
         return observation.agent.includes(agentUserId) && observation.socketIds.some((id) => !seen.has(id));
      }, {
         timeout: limitMs,
         intervals: [AGENT_READY_STEP_MS],
      })
      .toBe(true);
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
   test.setTimeout(HOOK_LIMIT_MS);
   refusal = foundryRestartRefusal();
   test.skip(refusal !== null, refusal ?? '');
   /** @type {import('@playwright/test').Page} The GM page that prepares the world; closed before the agent starts. */
   const page = await openGmPage(browser);
   try {
      // A run that died mid-spec left its prior values and documents recorded; restore them before recording new ones.
      await restoreGateSettings(page);
      assertSettled(await settleRegistry(page));
      await recordGateSettings(page);
      gmUserId = await page.evaluate(() => game.user.id);
      agentUserId = await createAgentUser(page);
   } finally {
      await closeGmPage(page);
   }
   sidecar = await startAgentSidecar();
   await expectAgentOnNewSocket(new Set(), AGENT_READY_MS);
});

test.afterAll(async ({ browser }) => {
   if (refusal !== null) {
      return;
   }
   test.setTimeout(HOOK_LIMIT_MS);
   /** @type {Awaited<ReturnType<typeof settleRegistry>> | undefined} What the registry settle found. */
   let settled;
   try {
      // The stop returns once the agent browser's processes have ended, so Foundry is closing the agent's connection.
      await stopSidecar(sidecar);
   } finally {
      /** @type {import('@playwright/test').Page} The GM page that restores the world. */
      const page = await openGmPage(browser);
      /** @type {unknown} The error of the settings restore; the logout check and the settle still run after it. */
      let restoreError = null;
      try {
         await restoreGateSettings(page);
      } catch (error) {
         restoreError = error;
      }
      try {
         // The settle deletes the agent user; Foundry must have closed that user's connection first.
         await waitForAgentLogout(page, agentUserId);
         settled = await settleRegistry(page);
      } catch (error) {
         if (restoreError !== null) {
            throw new AggregateError([
               restoreError,
               error,
            ], 'agent spec teardown: the settings restore and a later step failed');
         }
         throw error;
      } finally {
         await closeGmPage(page);
      }
      if (restoreError !== null) {
         throw restoreError;
      }
   }
   assertSettled(settled);
});

test.describe('wiretap agent runner restart', () => {
   test('is ready again after Foundry restarts, with no human', async () => {
      test.setTimeout(RESTART_TEST_LIMIT_MS);
      /** @type {import('./agentUser.js').AgentObservation} What the sidecar holds before the restart. */
      const before = await readObservation([
         agentUserId,
         gmUserId,
      ]);
      expect(before.agent).toEqual([agentUserId]);
      expect(before.human).toEqual([]);

      await restartFoundry();
      await expectAgentOnNewSocket(new Set(before.socketIds), AGENT_RECOVERY_MS);
      expect((await readObservation([gmUserId])).human).toEqual([]);

      /** @type {Client} The MCP session of this test. */
      const client = new Client({
         name: 'wiretap-e2e',
         version: '0.0.0',
      });
      /** @type {Awaited<ReturnType<Client['callTool']>>} The list_document_types result. */
      let result;
      try {
         await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${E2E_MCP_PORT}/mcp`)));
         await expect
            .poll(async () => (await client.listTools()).tools.map((tool) => tool.name), { timeout: POLL_MS })
            .toContain('list_document_types');
         result = await client.callTool({
            name: 'list_document_types',
            arguments: {},
         });
      } finally {
         await client.close();
      }
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
   });
});
