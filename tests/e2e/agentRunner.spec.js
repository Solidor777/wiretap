import { test, expect } from './settledTest.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { createAgentUser, readObservation, waitForAgentLogout } from './agentUser.js';
import { login } from './fixtures.js';
import { recordGateSettings, restoreGateSettings, setPermissions } from './gates.js';
import { E2E_MCP_PORT } from './ports.js';
import { E2E_PREFIX, assertSettled, recordDocument, settleRegistry } from './registry.js';
import { startAgentSidecar, stopSidecar } from './sidecar.js';
import { createArguments, firstSubtype, idOf, patch } from './writeHelpers.js';

// The tests share documents made in `beforeAll`, which a settle after each test would delete.
test.use({ settleScope: 'file' });

/** @type {number} The longest wait inside an already-loaded page or on the loopback sidecar, in milliseconds. */
const POLL_MS = 1000;

/**
 * @type {number} The longest wait for the agent to become ready: a process start (the sidecar launches a browser that
 * logs in to Foundry and loads the world), exempt from the in-page wait rule.
 */
const AGENT_READY_MS = 90_000;

/** @type {number} The time between two looks at whether the agent is ready, in milliseconds. */
const AGENT_READY_STEP_MS = 1000;

/** @type {number} The limit of the setup and teardown hooks, which start processes and log in, in milliseconds. */
const HOOK_LIMIT_MS = 180_000;

/**
 * @type {number} The time between two looks at whether the GM's human endpoint is gone, in milliseconds. A closed
 * page's WebSocket closes with it, so the drop takes tens of milliseconds; one slower than `POLL_MS` is a defect.
 */
const DROP_STEP_MS = 100;

/** @type {string} The reason the elicited update gives; the question must show it. */
const REASON = 'MOCK_REASON';

/** @type {string} The answer the elicitation handler gives. */
const APPROVE_ONCE = 'Approve this request';

/** @type {import('node:child_process').ChildProcess | undefined} The e2e agent sidecar of this spec file. */
let sidecar;

/** @type {string} The id of the GM user the GM pages log in as. */
let gmUserId;

/** @type {string} The id of the Assistant user the agent browser logs in as. */
let agentUserId;

/** @type {string} The Actor subtype the created actor uses. */
let actorType;

/** @type {string} The uuid of the actor the agent created. */
let actorUuid;

/** @type {string} The actor's name after the approved rename. */
let approvedName;

/**
 * Open a GM page in a context of its own and log in. While the e2e sidecar runs, the page's Wiretap client connects to
 * it and registers a human endpoint of the GM.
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
 * Wait until an open GM page has registered the GM's human endpoint, so the drop checked after its close is real.
 * @returns {Promise<void>} Resolves once the GM has a human endpoint; rejects after `POLL_MS`.
 */
async function expectHumanEndpoint() {
   await expect
      .poll(async () => (await readObservation([gmUserId])).human, { timeout: POLL_MS })
      .toEqual([gmUserId]);
}

/**
 * Wait until the sidecar has dropped every human endpoint of the GM, as it must once every GM page is closed.
 * @returns {Promise<void>} Resolves once the GM has no human endpoint; rejects after `POLL_MS`.
 */
async function expectNoHumanEndpoint() {
   await expect
      .poll(async () => (await readObservation([gmUserId])).human, {
         timeout: POLL_MS,
         intervals: [DROP_STEP_MS],
      })
      .toEqual([]);
}

/**
 * Build an MCP client for the e2e agent sidecar, not yet connected; `connectAndList` connects it.
 * @param {object} [capabilities] - The client capabilities to declare.
 * @returns {Client} A client that declares the given capabilities.
 */
function newClient(capabilities = {}) {
   /** @type {Client} The new session's client. */
   const client = new Client(
      {
         name: 'wiretap-e2e',
         version: '0.0.0',
      },
      { capabilities },
   );
   return client;
}

/**
 * Connect a client and wait until its session lists the write tools of the agent endpoint.
 * @param {Client} client - The client to connect.
 * @returns {Promise<void>} Resolves once `create_documents` and `update_documents` are listed.
 */
async function connectAndList(client) {
   await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${E2E_MCP_PORT}/mcp`)));
   await expect
      .poll(async () => (await client.listTools()).tools.map((tool) => tool.name), { timeout: POLL_MS })
      .toEqual(expect.arrayContaining([
         'create_documents',
         'update_documents',
      ]));
}

/**
 * Call a tool and return its first text item.
 * @param {Client} client - The MCP session to call on.
 * @param {string} name - The tool name.
 * @param {object} args - The arguments.
 * @returns {Promise<{ isError: boolean, text: string }>} Whether the call failed, and its text.
 */
async function callText(client, name, args) {
   /** @type {Awaited<ReturnType<Client['callTool']>>} The tool result. */
   const result = await client.callTool({
      name,
      arguments: args,
   });
   return {
      isError: result.isError === true,
      text: result.content[0].text,
   };
}

/**
 * Read the live name of a document on a GM page.
 * @param {import('@playwright/test').Page} page - The GM page.
 * @param {string} uuid - The document uuid.
 * @returns {Promise<string | undefined>} The name, or undefined when the document is gone.
 */
async function liveName(page, uuid) {
   return page.evaluate((id) => fromUuid(id).then((live) => live?.name), uuid);
}

/**
 * Build the arguments of a one-patch `update_documents` call that renames a document.
 * @param {string} uuid - The document uuid.
 * @param {string} name - The new name.
 * @returns {object} The tool arguments.
 */
function renameArguments(uuid, name) {
   return {
      updates: [patch(uuid, 'name', name)],
      reason: REASON,
   };
}

/**
 * Set the world change permission to Ask on a GM page, close the page, and wait until the GM has no human endpoint, so
 * the next call runs in the agent browser.
 * @param {import('@playwright/test').Browser} browser - The test browser.
 * @returns {Promise<void>} Resolves once the GM page is closed and no human endpoint of the GM is registered.
 */
async function askForWorldChanges(browser) {
   /** @type {import('@playwright/test').Page} The GM page that sets the permission. */
   const page = await openGmPage(browser);
   try {
      await setPermissions(page, ['worldChanges'], 'ask');
      await expectHumanEndpoint();
   } finally {
      await closeGmPage(page);
   }
   await expectNoHumanEndpoint();
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
   test.setTimeout(HOOK_LIMIT_MS);
   /** @type {import('@playwright/test').Page} The GM page that prepares the world; closed before the agent starts. */
   const page = await openGmPage(browser);
   try {
      // A run that died mid-spec left its prior values and documents recorded; restore them before recording new ones.
      await restoreGateSettings(page);
      assertSettled(await settleRegistry(page));
      await recordGateSettings(page);
      gmUserId = await page.evaluate(() => game.user.id);
      actorType = await firstSubtype(page, 'Actor');
      agentUserId = await createAgentUser(page);
   } finally {
      await closeGmPage(page);
   }
   sidecar = await startAgentSidecar();
   await expect
      .poll(async () => (await readObservation([agentUserId])).agent, {
         timeout: AGENT_READY_MS,
         intervals: [AGENT_READY_STEP_MS],
      })
      .toEqual([agentUserId]);
});

test.afterAll(async ({ browser }) => {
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

test.describe('wiretap agent runner', () => {
   test('serves create_documents with no human tab open', async ({ browser }) => {
      /** @type {import('@playwright/test').Page} A GM page, open while the sidecar runs, then closed. */
      const gmPage = await openGmPage(browser);
      try {
         await expectHumanEndpoint();
      } finally {
         await closeGmPage(gmPage);
      }
      await expectNoHumanEndpoint();
      expect((await readObservation([agentUserId])).agent).toEqual([agentUserId]);

      /** @type {string} The actor name. */
      const name = `${E2E_PREFIX}Agent Actor`;
      /** @type {Client} The MCP session of this test. */
      const client = newClient();
      /** @type {{ isError: boolean, text: string }} The create call's result. */
      let call;
      try {
         await connectAndList(client);
         call = await callText(client, 'create_documents', createArguments('Actor', [{
            name,
            type: actorType,
         }]));
      } finally {
         await client.close();
      }
      expect(call.isError, call.text).toBe(false);
      actorUuid = JSON.parse(call.text)[0].uuid;

      /** @type {import('@playwright/test').Page} The GM page that records and reads the actor. */
      const page = await openGmPage(browser);
      try {
         await recordDocument(page, {
            documentName: 'Actor',
            id: idOf(actorUuid),
            uuid: actorUuid,
            createdBy: 'agentRunner.spec',
         });
         expect(await liveName(page, actorUuid)).toBe(name);
      } finally {
         await closeGmPage(page);
      }
   });

   test('asks an update set to Ask through the MCP client and writes after Approve this request', async ({
      browser,
   }) => {
      await askForWorldChanges(browser);
      /** @type {string[]} The message of each question the client was asked. */
      const questions = [];
      /** @type {Client} The MCP session of this test; it answers form elicitations. */
      const client = newClient({ elicitation: { form: {} } });
      client.setRequestHandler(ElicitRequestSchema, async (request) => {
         questions.push(request.params.message);
         return {
            action: 'accept',
            content: { choice: APPROVE_ONCE },
         };
      });
      approvedName = `${E2E_PREFIX}Agent Approved`;
      /** @type {{ isError: boolean, text: string }} The update call's result. */
      let call;
      try {
         await connectAndList(client);
         call = await callText(client, 'update_documents', renameArguments(actorUuid, approvedName));
      } finally {
         await client.close();
      }
      expect(call.isError, call.text).toBe(false);
      expect(questions).toHaveLength(1);
      expect(questions[0]).toContain(REASON);
      expect(questions[0]).toContain('World changes');

      /** @type {import('@playwright/test').Page} The GM page that reads the new name. */
      const page = await openGmPage(browser);
      try {
         expect(await liveName(page, actorUuid)).toBe(approvedName);
      } finally {
         await closeGmPage(page);
      }
   });

   test('refuses an Ask at once for a client without elicitation', async ({ browser }) => {
      await askForWorldChanges(browser);
      /** @type {Client} The MCP session of this test; it declares no capability. */
      const client = newClient();
      /** @type {{ isError: boolean, text: string }} The update call's result. */
      let call;
      try {
         await connectAndList(client);
         call = await callText(client, 'update_documents', renameArguments(actorUuid, `${E2E_PREFIX}Agent Refused`));
      } finally {
         await client.close();
      }
      expect(call.isError).toBe(true);
      expect(call.text.startsWith('APPROVAL_DENIED'), call.text).toBe(true);
      expect(call.text).toContain('worldChanges');

      /** @type {import('@playwright/test').Page} The GM page that reads the name. */
      const page = await openGmPage(browser);
      try {
         expect(await liveName(page, actorUuid)).toBe(approvedName);
      } finally {
         await closeGmPage(page);
      }
   });
});
