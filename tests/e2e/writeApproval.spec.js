import { test, expect } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { login } from './fixtures.js';
import { E2E_MCP_PORT } from './ports.js';
import { startGateSidecar, stopSidecar } from './sidecar.js';
import { WRITE_PERMISSIONS } from '../../shared/writePermissions.js';
import { recordGateSettings, restoreGateSettings, setPermissions } from './gates.js';
import { createArguments, firstSubtype, idOf, patch } from './writeHelpers.js';
import { E2E_PREFIX, assertSettled, recordDocument, settleRegistry, teardownRecorded } from './registry.js';

/** @type {number} The longest wait inside an already-loaded page or on the loopback sidecar, in milliseconds. */
const POLL_MS = 1000;

/**
 * @type {number} The longest wait for Foundry to draw a scene's canvas, in milliseconds. A draw takes from under 2 s to
 * about 12 s in the e2e client, most of it the software-rendered browser compiling the canvas shaders; the 1,000 ms
 * in-page wait rule exempts waits on a canvas draw, which wait on Foundry, not Wiretap.
 */
const CANVAS_DRAW_MS = 20000;

/** @type {string} The selector of the approval window's root element. */
const WINDOW = '.wiretap-write-approval';

/** @type {number} The index of the "Approve this request" button. */
const APPROVE_ONCE = 0;

/** @type {number} The index of the "Approve for this turn" button. */
const APPROVE_TURN = 1;

/** @type {number} The index of the "Deny" button. */
const DENY = 2;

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

/** @type {Client | undefined} The second MCP session, opened only by the test that needs another agent. */
let otherClient;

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
 * Call a tool on a session and return its first text item.
 * @param {Client} session - The MCP session to call on.
 * @param {string} name - The tool name.
 * @param {object} args - The arguments.
 * @returns {Promise<{ isError: boolean, text: string }>} Whether the call failed, and its text.
 */
async function callText(session, name, args) {
   const result = await session.callTool({
      name,
      arguments: args,
   });
   return {
      isError: result.isError === true,
      text: result.content[0].text,
   };
}

/**
 * Read the count cell of one approval row.
 * @param {import('@playwright/test').Page} page - The Foundry page.
 * @param {string} row - The row key, `<area>.<action>`.
 * @returns {Promise<string>} The trimmed text of the row's count cell.
 */
async function rowCount(page, row) {
   /** @type {string} The cell's visible text. */
   const text = await page.locator(`${WINDOW} [data-row="${row}"] .wiretap-approval__count`).innerText({
      timeout: POLL_MS,
   });
   return text.trim();
}

/**
 * Create an Actor through `create_documents` (creating never asks) and record it for the teardown.
 * @param {import('@playwright/test').Page} page - The Foundry page.
 * @param {string} label - A label put in the actor's name.
 * @returns {Promise<{ uuid: string, name: string }>} The created actor's uuid and name.
 */
async function createActor(page, label) {
   /** @type {string} The actor name. */
   const name = `${E2E_PREFIX}Approval ${label} ${Date.now()}`;
   /** @type {{ isError: boolean, text: string }} The create call's result. */
   const call = await callText(client, 'create_documents', createArguments('Actor', [{
      name,
      type: await firstSubtype(page, 'Actor'),
   }]));
   expect(call.isError, call.text).toBe(false);
   /** @type {string} The created actor's uuid. */
   const uuid = JSON.parse(call.text)[0].uuid;
   await recordDocument(page, {
      documentName: 'Actor',
      id: idOf(uuid),
      uuid,
      createdBy: 'writeApproval.spec',
   });
   return {
      uuid,
      name,
   };
}

/**
 * Read the live name of a document.
 * @param {import('@playwright/test').Page} page - The Foundry page.
 * @param {string} uuid - The document uuid.
 * @returns {Promise<string | undefined>} The name, or undefined when the document is gone.
 */
async function liveName(page, uuid) {
   return page.evaluate((id) => fromUuid(id).then((live) => live?.name), uuid);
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

/**
 * Click one of the window's three buttons.
 * @param {import('@playwright/test').Page} page - The Foundry page.
 * @param {number} index - `APPROVE_ONCE`, `APPROVE_TURN` or `DENY`.
 * @returns {Promise<void>} Resolves once the window is gone.
 */
async function clickButton(page, index) {
   await page.locator(`${WINDOW} .wiretap-approval__buttons button`).nth(index).click({ timeout: POLL_MS });
   await expect(page.locator(WINDOW)).toHaveCount(0, { timeout: POLL_MS });
}

/**
 * Build the arguments of a one-patch `update_documents` call that renames an actor.
 * @param {string} uuid - The actor uuid.
 * @param {string} name - The new name.
 * @param {string} [reason] - The reason shown in the window.
 * @returns {object} The tool arguments.
 */
function renameArguments(uuid, name, reason) {
   return {
      updates: [patch(uuid, 'name', name)],
      ...(reason === undefined ? {} : { reason }),
   };
}

test.describe('wiretap write approval window', () => {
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
         .toEqual(expect.arrayContaining(['create_documents', 'delete_documents', 'update_documents']));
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
         await otherClient?.close();
         otherClient = undefined;
         await client?.close();
         client = undefined;
         settled = await settleRegistry(page);
      } finally {
         await restoreGateSettings(page);
      }
      assertSettled(settled);
   });

   test('asks the GM for a world change, shows the reason, and writes after approve this request', async ({
      page,
   }) => {
      const actor = await createActor(page, 'once');
      await setPermissions(page, ['worldChanges'], 'ask');
      const renamed = `${E2E_PREFIX}Approved ${Date.now()}`;
      const reason = 'E2E reason <b>x</b>';

      const pending = callText(client, 'update_documents', renameArguments(actor.uuid, renamed, reason));
      const text = await windowText(page);
      expect(text).toContain(reason);
      expect(text).toContain('World');
      expect(text).toContain('Change');
      // The reason is plain text, so its markup does not become an element.
      await expect(page.locator(`${WINDOW} .wiretap-approval__reason b`)).toHaveCount(0, { timeout: POLL_MS });
      expect(await liveName(page, actor.uuid)).toBe(actor.name);

      await clickButton(page, APPROVE_ONCE);
      const call = await pending;
      expect(call.isError, call.text).toBe(false);
      expect(await liveName(page, actor.uuid)).toBe(renamed);
   });

   test('writes nothing after deny and tells the agent the GM denied it', async ({ page }) => {
      const actor = await createActor(page, 'deny');
      await setPermissions(page, ['worldChanges'], 'ask');

      const pending = callText(client, 'update_documents', renameArguments(actor.uuid, `${E2E_PREFIX}Denied`));
      await windowText(page);
      await clickButton(page, DENY);
      const call = await pending;
      expect(call.isError).toBe(true);
      expect(call.text.startsWith('APPROVAL_DENIED: The GM denied this write'), call.text).toBe(true);
      expect(await liveName(page, actor.uuid)).toBe(actor.name);
   });

   test('counts closing the window as a deny', async ({ page }) => {
      const actor = await createActor(page, 'close');
      await setPermissions(page, ['worldChanges'], 'ask');

      const pending = callText(client, 'update_documents', renameArguments(actor.uuid, `${E2E_PREFIX}Closed`));
      await windowText(page);
      await page.locator(`${WINDOW} [data-action="close"]`).click({ timeout: POLL_MS });
      await expect(page.locator(WINDOW)).toHaveCount(0, { timeout: POLL_MS });
      const call = await pending;
      expect(call.isError).toBe(true);
      expect(call.text, call.text).toContain('APPROVAL_DENIED');
      expect(call.text, call.text).toContain('closed the approval window');
      expect(await liveName(page, actor.uuid)).toBe(actor.name);
   });

   test('a turn grant covers the same MCP session but not another MCP session', async ({ page }) => {
      const first = await createActor(page, 'turn one');
      const second = await createActor(page, 'turn two');
      const other = await createActor(page, 'turn other');
      await setPermissions(page, ['worldChanges'], 'ask');

      const turnName = `${E2E_PREFIX}Turn ${Date.now()}`;
      const pending = callText(client, 'update_documents', renameArguments(first.uuid, turnName));
      await windowText(page);
      await clickButton(page, APPROVE_TURN);
      expect((await pending).isError).toBe(false);
      expect(await liveName(page, first.uuid)).toBe(turnName);

      // The same session's next change needs no window.
      const secondName = `${E2E_PREFIX}Turn again ${Date.now()}`;
      const again = await callText(client, 'update_documents', renameArguments(second.uuid, secondName));
      expect(again.isError, again.text).toBe(false);
      expect(await liveName(page, second.uuid)).toBe(secondName);

      // Another session has no grant: its change opens a window, and denying it writes nothing.
      otherClient = await connectClient();
      const otherPending = callText(
         otherClient,
         'update_documents',
         renameArguments(other.uuid, `${E2E_PREFIX}Other session`),
      );
      await windowText(page);
      await clickButton(page, DENY);
      const denied = await otherPending;
      expect(denied.isError).toBe(true);
      expect(denied.text, denied.text).toContain('APPROVAL_DENIED');
      expect(await liveName(page, other.uuid)).toBe(other.name);
   });

   test('lists a scene wall delete under Maps with the scene name, once for the whole list', async ({ page }) => {
      /** @type {string} The throwaway scene's name. */
      const sceneName = `${E2E_PREFIX}Scene ${Date.now()}`;
      // Foundry activates a created scene when no scene is active, and the GM page then draws it; the canvas render
      // loop holds the page's main thread past the 1,000 ms waits on the window, so the scene is created inactive.
      /** @type {{ isError: boolean, text: string }} The scene create call. */
      const sceneCall = await callText(client, 'create_documents', createArguments('Scene', [{
         name: sceneName,
         active: false,
      }]));
      expect(sceneCall.isError, sceneCall.text).toBe(false);
      /** @type {string} The uuid Foundry gave the created scene. */
      const sceneUuid = JSON.parse(sceneCall.text)[0].uuid;
      await recordDocument(page, {
         documentName: 'Scene',
         id: idOf(sceneUuid),
         uuid: sceneUuid,
         createdBy: 'writeApproval.spec',
      });
      /** @type {{ isError: boolean, text: string }} The wall create call. */
      const wallCall = await callText(client, 'create_documents', createArguments(
         'Wall',
         [0, 1, 2].map((row) => ({ c: [0, row * 100, 100, row * 100] })),
         { parentUuid: sceneUuid },
      ));
      expect(wallCall.isError, wallCall.text).toBe(false);
      /** @type {string[]} The three wall uuids. */
      const wallUuids = JSON.parse(wallCall.text).map((row) => row.uuid);
      expect(wallUuids).toHaveLength(3);
      await setPermissions(page, ['mapDeletes'], 'ask');
      const pending = callText(client, 'delete_documents', { uuids: wallUuids });
      const text = await windowText(page);
      expect(text).toContain('Maps');
      expect(text).toContain('Delete');
      expect(text).toContain(sceneName);
      await expect(page.locator(`${WINDOW} [data-row="maps.delete"]`)).toHaveCount(1, { timeout: POLL_MS });
      expect(await rowCount(page, 'maps.delete')).toBe('3');
      await clickButton(page, DENY);
      const denied = await pending;
      expect(denied.isError).toBe(true);
      expect(denied.text, denied.text).toContain('APPROVAL_DENIED');
      expect(await page.evaluate((uuid) => fromUuid(uuid).then((scene) => scene.walls.size), sceneUuid)).toBe(3);
   });

   test('deletes the walls of a viewed scene after approve this request and lists them in the ack', async ({
      page,
   }) => {
      /** @type {string} The throwaway scene's name. */
      const sceneName = `${E2E_PREFIX}Wall approve ${Date.now()}`;
      /** @type {{ isError: boolean, text: string }} The scene create call. */
      const sceneCall = await callText(client, 'create_documents', createArguments('Scene', [{ name: sceneName }]));
      expect(sceneCall.isError, sceneCall.text).toBe(false);
      /** @type {string} The uuid Foundry gave the created scene. */
      const sceneUuid = JSON.parse(sceneCall.text)[0].uuid;
      /** @type {string} The created scene's id. */
      const sceneId = idOf(sceneUuid);
      await recordDocument(page, {
         documentName: 'Scene',
         id: sceneId,
         uuid: sceneUuid,
         createdBy: 'writeApproval.spec',
      });
      /** @type {string | null} The scene the GM page viewed before; Scene#view changes only this client's view. */
      const viewedBefore = await page.evaluate(() => game.scenes.viewed?.id ?? null);
      try {
         // Deleting placeables needs the scene drawn on the canvas, so the page views it first.
         await page.evaluate((id) => {
            void game.scenes.get(id).view();
         }, sceneId);
         // Canvas-draw exemption: this waits on Foundry drawing the scene, so it may exceed the 1,000 ms limit.
         await expect
            .poll(() => page.evaluate((id) => canvas.ready && canvas.scene?.id === id, sceneId), {
               timeout: CANVAS_DRAW_MS,
            })
            .toBe(true);
         // A drawn canvas renders about ten frames a second in the software-rendered e2e browser, each one holding
         // the page's main thread, so a click on the approval window takes over 1,000 ms. The window and the wall
         // deletion do not use the render loop, so it is paused while the test runs and restarted in the finally.
         await page.evaluate(() => canvas.app.ticker.stop());
         /** @type {{ isError: boolean, text: string }} The wall create call. */
         const wallCall = await callText(client, 'create_documents', createArguments(
            'Wall',
            [0, 1].map((row) => ({ c: [0, row * 100, 100, row * 100] })),
            { parentUuid: sceneUuid },
         ));
         expect(wallCall.isError, wallCall.text).toBe(false);
         /** @type {string[]} The two wall uuids. */
         const wallUuids = JSON.parse(wallCall.text).map((row) => row.uuid);
         expect(wallUuids).toHaveLength(2);
         await setPermissions(page, ['mapDeletes'], 'ask');
         /** @type {string} The reason shown in the window. */
         const reason = 'E2E wall delete reason';

         const pending = callText(client, 'delete_documents', {
            uuids: wallUuids,
            reason,
         });
         const text = await windowText(page);
         expect(text).toContain(reason);
         expect(text).toContain('Maps');
         expect(text).toContain(sceneName);
         expect(await rowCount(page, 'maps.delete')).toBe('2');
         expect(await page.evaluate((uuid) => fromUuid(uuid).then((scene) => scene.walls.size), sceneUuid)).toBe(2);
         await clickButton(page, APPROVE_ONCE);
         const call = await pending;
         expect(call.isError, call.text).toBe(false);
         expect(JSON.parse(call.text).map((row) => row.uuid)).toEqual(wallUuids);
         expect(await page.evaluate((uuid) => fromUuid(uuid).then((scene) => scene.walls.size), sceneUuid)).toBe(0);
      } finally {
         // With no scene viewed before, unviewing the recorded scene returns the client to its blank canvas; the
         // afterEach teardown then deletes the recorded scene. The render loop runs again before the view changes.
         await page.evaluate(
            ({ before, recorded }) => {
               canvas.app.ticker.start();
               return before === null
                  ? game.scenes.get(recorded).unview()
                  : game.scenes.get(before).view();
            },
            {
               before: viewedBefore,
               recorded: sceneId,
            },
         );
      }
   });

   test('asks once for a bulk delete of scenes and deletes them all after approve this request', async ({ page }) => {
      /** @type {string[]} The names of the two throwaway scenes. */
      const names = [
         `${E2E_PREFIX}Bulk A ${Date.now()}`,
         `${E2E_PREFIX}Bulk B ${Date.now()}`,
      ];
      // Created inactive, so the GM page draws no canvas while the window is open (see the wall delete test).
      /** @type {{ isError: boolean, text: string }} The scene create call. */
      const created = await callText(client, 'create_documents', createArguments(
         'Scene',
         names.map((name) => ({
            name,
            active: false,
         })),
      ));
      expect(created.isError, created.text).toBe(false);
      /** @type {string[]} The scene uuids. */
      const uuids = JSON.parse(created.text).map((row) => row.uuid);
      for (const uuid of uuids) {
         await recordDocument(page, {
            documentName: 'Scene',
            id: idOf(uuid),
            uuid,
            createdBy: 'writeApproval.spec',
         });
      }
      await setPermissions(page, ['mapDeletes'], 'ask');

      const pending = callText(client, 'delete_documents', { uuids });
      const text = await windowText(page);
      expect(text).toContain('Maps');
      expect(text).toContain('Delete');
      expect(await rowCount(page, 'maps.delete')).toBe('2');
      for (const name of names) {
         expect(text).toContain(name);
      }
      expect(await Promise.all(uuids.map((uuid) => liveName(page, uuid)))).toEqual(names);
      await clickButton(page, APPROVE_ONCE);
      const call = await pending;
      expect(call.isError, call.text).toBe(false);
      expect(await Promise.all(uuids.map((uuid) => liveName(page, uuid)))).toEqual([undefined, undefined]);
   });

   test('refuses without a window while the permission is always deny', async ({ page }) => {
      const actor = await createActor(page, 'always deny');
      await setPermissions(page, ['worldDeletes'], 'deny');

      const call = await callText(client, 'delete_documents', { uuids: [actor.uuid] });
      expect(call.isError).toBe(true);
      expect(call.text, call.text).toContain('GATE_DENIED');
      expect(call.text, call.text).toContain('worldDeletes');
      await expect(page.locator(WINDOW)).toHaveCount(0, { timeout: POLL_MS });
      expect(await liveName(page, actor.uuid)).toBe(actor.name);
   });
});
