import { test, expect } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { login } from './fixtures.js';
import { E2E_MCP_PORT } from './ports.js';
import { startGateSidecar, stopSidecar } from './sidecar.js';
import { recordGateSettings, restoreGateSettings, setPermissions } from './gates.js';
import { createArguments, firstSubtype, idOf } from './writeHelpers.js';
import { E2E_PREFIX, assertSettled, recordDocument, settleRegistry, teardownRecorded } from './registry.js';

/**
 * The write log window on the live world: a write made through MCP shows in the window opened from the GM-only
 * settings menu, and its uuid opens the document's sheet.
 */

/** @type {number} The longest wait inside an already-loaded page or on the loopback sidecar, in milliseconds. */
const POLL_MS = 1000;

/** @type {string} The `createdBy` value of every document this spec records. */
const CREATED_BY = 'writeLog.spec';

/** @type {RegExp} A document uuid of the world: a document name and a 16-character id. */
const WORLD_UUID = /\b[A-Z][A-Za-z]+\.[A-Za-z0-9]{16}\b/;

/** @type {import('node:child_process').ChildProcess | undefined} The e2e sidecar of this spec file. */
let sidecar;
test.beforeAll(async () => {
   sidecar = await startGateSidecar();
});
test.afterAll(async () => {
   await stopSidecar(sidecar);
});

/** @type {Client | undefined} The fake MCP client of the running test. */
let client;

/**
 * List the tool names the MCP session offers now.
 * @returns {Promise<string[]>} Tool names in listing order.
 */
async function toolNames() {
   return (await client.listTools()).tools.map((tool) => tool.name);
}

test.describe('wiretap write log window', () => {
   test.beforeEach(async ({ page }) => {
      await login(page);
      // A run that died mid-test left its prior values and documents recorded; restore them before recording new ones.
      await restoreGateSettings(page);
      await teardownRecorded(page);
      await recordGateSettings(page);
      await setPermissions(page, ['worldChanges'], 'allow');

      await expect
         .poll(() => page.evaluate(() => game.modules.get('wiretap').api.bridge.identified), { timeout: POLL_MS })
         .toBe(true);
      // The MCP session opens after the page registered its scripts, as a real client's does.
      client = new Client({
         name: 'wiretap-e2e',
         version: '0.0.0',
      });
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${E2E_MCP_PORT}/mcp`)));
      await expect.poll(toolNames, { timeout: POLL_MS }).toContain('create_documents');
   });

   test.afterEach(async ({ page }) => {
      try {
         await client?.close();
         client = undefined;
      } finally {
         // Anything the flow created and did not record is swept and fails the test, as does any leftover.
         const settled = await settleRegistry(page);
         await restoreGateSettings(page);
         assertSettled(settled);
      }
   });

   test('the write log window lists a write and its uuid opens the document', async ({ page }) => {
      /** @type {string} The actor subtype of the live system. */
      const actorType = await firstSubtype(page, 'Actor');
      /** @type {{ isError?: boolean, content: Array<{ text: string }> }} The create reply. */
      const result = await client.callTool({
         name: 'create_documents',
         arguments: createArguments('Actor', [
            {
               name: `${E2E_PREFIX}Write Log Actor ${Date.now()}`,
               type: actorType,
            },
         ]),
      });
      expect(result.isError === true, result.content[0].text).toBe(false);
      /** @type {Array<{ uuid: string }>} The ack rows. */
      const rows = JSON.parse(result.content[0].text);
      expect(rows).toHaveLength(1);
      /** @type {string} The uuid of the new actor. */
      const uuid = rows[0].uuid;
      await recordDocument(page, {
         documentName: 'Actor',
         id: idOf(uuid),
         uuid,
         createdBy: CREATED_BY,
      });

      // The window is opened the way the settings menu button opens it: a new instance of the menu's type.
      /** @type {string} The id of the window's element. */
      const windowId = await page.evaluate(async () => {
         /** @type {foundry.applications.api.ApplicationV2} The write log window. */
         const app = new (game.settings.menus.get('wiretap.writeLog').type)();
         await app.render(true);
         return app.element.id;
      });
      try {
         /** @type {import('@playwright/test').Locator} The write log window. */
         const window = page.locator(`#${windowId}`);
         await expect(window.getByText(uuid, { exact: true }).first()).toBeVisible({ timeout: POLL_MS });
         await expect(window.getByText('create_documents').first()).toBeVisible({ timeout: POLL_MS });
         // Newest first: the first uuid the window shows is the one this test just wrote.
         expect((await window.textContent()).match(WORLD_UUID)?.[0]).toBe(uuid);

         await window.getByText(uuid, { exact: true }).first().click();
         await expect
            .poll(() => page.evaluate((target) => fromUuidSync(target)?.sheet?.rendered === true, uuid), {
               timeout: POLL_MS,
            })
            .toBe(true);
      } finally {
         await page.evaluate(async ({ id, target }) => {
            await foundry.applications.instances.get(id)?.close();
            await fromUuidSync(target)?.sheet?.close();
         }, {
            id: windowId,
            target: uuid,
         });
      }
   });
});
