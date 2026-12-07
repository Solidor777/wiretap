import { test, expect } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { login } from './fixtures.js';
import { E2E_MCP_PORT } from './ports.js';
import { startGateSidecar, stopSidecar } from './sidecar.js';
import { WRITE_PERMISSIONS } from '../../shared/writePermissions.js';
import { recordGateSettings, restoreGateSettings, setPermissions } from './gates.js';
import { createArguments, idOf } from './writeHelpers.js';
import { E2E_PREFIX, assertSettled, recordDocument, settleRegistry, teardownRecorded } from './registry.js';

/** @type {number} The longest wait inside an already-loaded page or on the loopback sidecar, in milliseconds. */
const POLL_MS = 1000;

/** @type {string} The selector of the approval window's root element. */
const WINDOW = '.wiretap-write-approval';

/** @type {number} The index of the "Approve this request" button. */
const APPROVE_ONCE = 0;

/** @type {string} A 1x1 PNG as a data URI, the explored image of the test's fog record. */
const PNG_1X1 = 'data:image/png;base64,'
   + 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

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

/** @type {string} The id of the running test's recorded scene. */
let sceneId;

/**
 * Open an MCP session on the e2e sidecar.
 * @returns {Promise<Client>} The connected client.
 */
async function connectClient() {
   /** @type {Client} The new session's client. */
   const connected = new Client({
      name: 'wiretap-e2e',
      version: '0.0.0',
   });
   await connected.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${E2E_MCP_PORT}/mcp`)));
   return connected;
}

/**
 * Call a tool and return its first text item.
 * @param {string} name - The tool name.
 * @param {object} args - The arguments.
 * @returns {Promise<{ isError: boolean, text: string }>} Whether the call failed, and its text.
 */
async function callText(name, args) {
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
 * Count the FogExploration documents of a scene in the page. The match reads the stored scene id from `_source`,
 * because the `scene` field resolves to the Scene document on the client.
 * @param {import('@playwright/test').Page} page - The Foundry page.
 * @param {string} id - The scene id.
 * @returns {Promise<number>} How many fog records the scene has.
 */
async function fogCount(page, id) {
   return page.evaluate(
      (scene) => game.collections.get('FogExploration').filter((fog) => fog._source.scene === scene).length,
      id,
   );
}

/**
 * Wait for the approval window and return its text. Fails when it does not show within the poll limit.
 * @param {import('@playwright/test').Page} page - The Foundry page.
 * @returns {Promise<string>} The window's visible text.
 */
async function windowText(page) {
   await expect(page.locator(WINDOW)).toHaveCount(1, { timeout: POLL_MS });
   return page.locator(WINDOW).innerText({ timeout: POLL_MS });
}

test.describe('wiretap reset_fog', () => {
   test.beforeEach(async ({ page }) => {
      await login(page);
      // A run that died mid-test left its prior values and documents recorded; restore them before recording new ones.
      await restoreGateSettings(page);
      await teardownRecorded(page);
      await recordGateSettings(page);
      await setPermissions(page, Object.keys(WRITE_PERMISSIONS), 'allow');
      await expect
         .poll(() => page.evaluate(() => game.modules.get('wiretap').api.bridge.identified), { timeout: POLL_MS })
         .toBe(true);
      client = await connectClient();
      await expect
         .poll(async () => (await client.listTools()).tools.map((tool) => tool.name), { timeout: POLL_MS })
         .toEqual(expect.arrayContaining(['create_documents', 'reset_fog']));
      // Foundry activates a created scene when no scene is active, and the GM page then draws it; the canvas render
      // loop holds the page's main thread past the 1,000 ms waits on the approval window, so the scene is created
      // inactive. reset_fog needs no canvas.
      /** @type {{ isError: boolean, text: string }} The scene create call. */
      const created = await callText('create_documents', createArguments('Scene', [{
         name: `${E2E_PREFIX}Fog ${Date.now()}`,
         active: false,
      }]));
      expect(created.isError, created.text).toBe(false);
      /** @type {string} The uuid Foundry gave the created scene. */
      const sceneUuid = JSON.parse(created.text)[0].uuid;
      sceneId = idOf(sceneUuid);
      await recordDocument(page, {
         documentName: 'Scene',
         id: sceneId,
         uuid: sceneUuid,
         createdBy: 'resetFog.spec',
      });
      await page.evaluate(
         ({ scene, explored }) => foundry.documents.FogExploration.create({
            scene,
            user: game.user.id,
            explored,
         }),
         {
            scene: sceneId,
            explored: PNG_1X1,
         },
      );
      await expect.poll(() => fogCount(page, sceneId), { timeout: POLL_MS }).toBe(1);
   });

   test.afterEach(async ({ page }) => {
      /** @type {Awaited<ReturnType<typeof settleRegistry>> | undefined} What the registry settle found. */
      let settled;
      try {
         // A failed test can leave a window open with its call waiting; closing it answers Deny and frees the call.
         await page.evaluate(() => {
            for (const app of Object.values(foundry.applications.instances)) {
               if (app.options.classes.includes('wiretap-write-approval')) {
                  void app.close();
               }
            }
         });
         await client?.close();
         client = undefined;
         settled = await settleRegistry(page);
      } finally {
         await restoreGateSettings(page);
      }
      assertSettled(settled);
   });

   test('Ask: the window lists Maps delete with the reason, Approve this request resets the fog', async ({ page }) => {
      try {
         await setPermissions(page, ['mapDeletes'], 'ask');
         /** @type {string} The reason shown in the window. */
         const reason = 'E2E fog reset reason';
         const pending = callText('reset_fog', {
            scene: sceneId,
            reason,
         });
         const text = await windowText(page);
         expect(text).toContain(reason);
         expect(text).toContain('Maps');
         expect(text).toContain('Delete');
         await expect(page.locator(`${WINDOW} [data-row="maps.delete"]`)).toHaveCount(1, { timeout: POLL_MS });
         expect(await fogCount(page, sceneId)).toBe(1);
         await page.locator(`${WINDOW} .wiretap-approval__buttons button`).nth(APPROVE_ONCE)
            .click({ timeout: POLL_MS });
         await expect(page.locator(WINDOW)).toHaveCount(0, { timeout: POLL_MS });
         const call = await pending;
         expect(call.isError, call.text).toBe(false);
         expect(JSON.parse(call.text)).toEqual({
            uuid: `Scene.${sceneId}`,
            reset: true,
         });
         await expect.poll(() => fogCount(page, sceneId), { timeout: POLL_MS }).toBe(0);
      } finally {
         await page.evaluate((id) => game.socket.emit('resetFog', id), sceneId);
      }
   });

   test('Always deny: GATE_DENIED naming mapDeletes, no window, the fog stays', async ({ page }) => {
      try {
         await setPermissions(page, ['mapDeletes'], 'deny');
         const call = await callText('reset_fog', { scene: sceneId });
         expect(call.isError).toBe(true);
         expect(call.text, call.text).toContain('GATE_DENIED');
         expect(call.text, call.text).toContain('mapDeletes');
         await expect(page.locator(WINDOW)).toHaveCount(0, { timeout: POLL_MS });
         expect(await fogCount(page, sceneId)).toBe(1);
      } finally {
         await page.evaluate((id) => game.socket.emit('resetFog', id), sceneId);
      }
   });
});
