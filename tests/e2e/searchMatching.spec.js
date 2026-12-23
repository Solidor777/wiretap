import { test, expect } from './settledTest.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { login } from './fixtures.js';
import { E2E_MCP_PORT } from './ports.js';
import { startGateSidecar, stopSidecar } from './sidecar.js';
import { WRITE_PERMISSIONS } from '../../shared/writePermissions.js';
import { recordGateSettings, restoreGateSettings, setPermissions } from './gates.js';
import { firstSubtype, idOf } from './writeHelpers.js';
import { E2E_PREFIX, assertSettled, recordDocument, settleRegistry, teardownRecorded } from './registry.js';

// The tests share documents made in `beforeAll`, which a settle after each test would delete.
test.use({ settleScope: 'file' });

/** @type {number} The longest wait inside an already-loaded page or on the loopback sidecar, in milliseconds. */
const POLL_MS = 1000;

/** @type {string} The selector of the approval window's root element. */
const WINDOW = '.wiretap-write-approval';

/** @type {number} The index of the "Approve this request" button. */
const APPROVE_ONCE = 0;

/** @type {string} The name shared by the five priced items; each name ends with its number. */
const PRICE_NAME = `${E2E_PREFIX}Price`;

/** @type {number[]} The `flags.world.price` of items 1 to 5, set before every test. */
const BASE_PRICES = [
   50,
   100,
   250,
   500,
   900,
];

/** @type {string[]} The two filters that keep the items priced 100 to 500. */
const RANGE_FILTERS = [
   'flags.world.price>=100',
   'flags.world.price<=500',
];

/** @type {{ documentName: string, query: string, filters: string[] }} The search arguments of the price range. */
const RANGE = {
   documentName: 'Item',
   query: PRICE_NAME,
   filters: RANGE_FILTERS,
};

/** @type {{ path: string, op: string, value: string }[]} The change that doubles each matched price. */
const DOUBLE_PRICE = [{
   path: 'flags.world.price',
   op: '*=',
   value: '2',
}];

/** @type {import('node:child_process').ChildProcess | undefined} The e2e sidecar of this spec file. */
let sidecar;

/** @type {import('@playwright/test').Page} The GM page every test of this file drives; opened once with the items. */
let page;

/** @type {string[]} The uuids of items 1 to 5, in that order. */
let itemUuids = [];

/** @type {Client | undefined} The fake MCP client of the running test. */
let client;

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
 * Call a tool, require success and parse its JSON.
 * @param {string} name - The tool name.
 * @param {object} args - The arguments.
 * @returns {Promise<any>} The parsed result.
 */
async function callJson(name, args) {
   /** @type {{ isError: boolean, text: string }} The call's result. */
   const call = await callText(name, args);
   expect(call.isError, `${name} ${JSON.stringify(args)}: ${call.text}`).toBe(false);
   return JSON.parse(call.text);
}

/**
 * Read the live `flags.world.price` of items 1 to 5.
 * @returns {Promise<(number | undefined)[]>} The prices, in item order.
 */
async function livePrices() {
   return page.evaluate(
      (uuids) => uuids.map((uuid) => fromUuidSync(uuid)?.getFlag('world', 'price')),
      itemUuids,
   );
}

/**
 * Wait for the approval window and return its detail line. Fails when it does not show within the poll limit.
 * @returns {Promise<string>} The trimmed text of the window's detail paragraph.
 */
async function windowDetail() {
   await expect(page.locator(WINDOW)).toHaveCount(1, { timeout: POLL_MS });
   /** @type {string} The detail paragraph's visible text. */
   const text = await page.locator(`${WINDOW} .wiretap-approval__detail`).innerText({ timeout: POLL_MS });
   return text.trim();
}

test.beforeAll(async ({ browser }) => {
   sidecar = await startGateSidecar();
   page = await (await browser.newContext()).newPage();
   await login(page);
   // A run that died mid-test left its prior values and documents recorded; restore them before recording new ones.
   await restoreGateSettings(page);
   await teardownRecorded(page);
   await recordGateSettings(page);
   /** @type {string} The first concrete Item subtype of the world's system. */
   const type = await firstSubtype(page, 'Item');
   itemUuids = await page.evaluate(
      ({ name, prices, itemType }) => CONFIG.Item.documentClass.createDocuments(prices.map((price, index) => ({
         name: `${name} ${index + 1}`,
         type: itemType,
         flags: {
            world: {
               price,
            },
         },
      }))).then((created) => {
         // Foundry answers a create in the order its writes finish, not the order sent, so each uuid is found by name.
         /** @type {Map<string, string>} The created items' uuids by name. */
         const byName = new Map(created.map((item) => [item.name, item.uuid]));
         return prices.map((price, index) => byName.get(`${name} ${index + 1}`));
      }),
      {
         name: PRICE_NAME,
         prices: BASE_PRICES,
         itemType: type,
      },
   );
   for (const uuid of itemUuids) {
      await recordDocument(page, {
         documentName: 'Item',
         id: idOf(uuid),
         uuid,
         createdBy: 'searchMatching.spec',
      });
   }
});

test.afterAll(async () => {
   /** @type {unknown[]} The errors of the steps that failed; every later step still runs. */
   const failures = [];
   for (const step of [
      () => restoreGateSettings(page),
      async () => assertSettled(await settleRegistry(page)),
      () => page.context().close(),
      () => stopSidecar(sidecar),
   ]) {
      try {
         await step();
      } catch (error) {
         failures.push(error);
      }
   }
   if (failures.length > 1) {
      throw new AggregateError(failures, `search matching spec teardown: ${failures.map(String).join('; ')}`);
   }
   if (failures.length === 1) {
      throw failures[0];
   }
});

test.describe('wiretap range search and update_matching', () => {
   test.beforeEach(async () => {
      // Each test starts from the base prices, whatever an earlier test wrote.
      await page.evaluate(
         ({ uuids, prices }) => CONFIG.Item.documentClass.updateDocuments(uuids.map((uuid, index) => ({
            _id: uuid.split('.').pop(),
            'flags.world.price': prices[index],
         }))),
         {
            uuids: itemUuids,
            prices: BASE_PRICES,
         },
      );
      await setPermissions(page, Object.keys(WRITE_PERMISSIONS), 'allow');
      await expect
         .poll(() => page.evaluate(() => game.modules.get('wiretap').api.bridge.identified), { timeout: POLL_MS })
         .toBe(true);
      client = await connectClient();
      await expect
         .poll(async () => (await client.listTools()).tools.map((tool) => tool.name), { timeout: POLL_MS })
         .toEqual(expect.arrayContaining(['search_documents']));
   });

   test.afterEach(async () => {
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
   });

   test('finds the items priced 100 to 500, sorted by price', async () => {
      /** @type {{ rows: unknown[][], total: number }} The search page. */
      const found = await callJson('search_documents', {
         ...RANGE,
         sort: {
            path: 'flags.world.price',
            direction: 'desc',
         },
      });
      expect(found.rows.map((row) => row[1])).toEqual([
         `${PRICE_NAME} 4`,
         `${PRICE_NAME} 3`,
         `${PRICE_NAME} 2`,
      ]);
      expect(found.total).toBe(3);
   });

   test('a pattern filter finds by name', async () => {
      /** @type {{ rows: unknown[][], total: number }} The search page. */
      const found = await callJson('search_documents', {
         documentName: 'Item',
         query: PRICE_NAME,
         filters: ['name~/price [24]$/i'],
      });
      expect(found.rows.map((row) => row[1])).toEqual([
         `${PRICE_NAME} 2`,
         `${PRICE_NAME} 4`,
      ]);
   });

   test('a dry run counts and names the matches and asks nothing', async () => {
      // Ask is set so that a dry run that asked would open the window.
      await setPermissions(page, ['worldChanges'], 'ask');
      /** @type {{ dryRun: boolean, count: number, names: string[] }} The dry run's result. */
      const result = await callJson('update_matching', {
         ...RANGE,
         changes: DOUBLE_PRICE,
         dryRun: true,
      });
      expect(result).toMatchObject({
         dryRun: true,
         count: 3,
      });
      expect([...result.names].sort()).toEqual([
         `${PRICE_NAME} 2`,
         `${PRICE_NAME} 3`,
         `${PRICE_NAME} 4`,
      ]);
      await expect(page.locator(WINDOW)).toHaveCount(0, { timeout: POLL_MS });
      expect(await livePrices()).toEqual(BASE_PRICES);
   });

   test('with Ask, one approval raises the prices', async () => {
      await setPermissions(page, ['worldChanges'], 'ask');
      /** @type {Promise<{ isError: boolean, text: string }>} The call, waiting on the GM's answer. */
      const pending = callText('update_matching', {
         ...RANGE,
         changes: DOUBLE_PRICE,
      });
      /** @type {string} The window's detail line. */
      const detail = await windowDetail();
      expect(detail.startsWith('update_matching: 3 Item documents'), detail).toBe(true);
      for (const filter of RANGE_FILTERS) {
         expect(detail).toContain(filter);
      }
      expect(await livePrices()).toEqual(BASE_PRICES);
      await page.locator(`${WINDOW} .wiretap-approval__buttons button`).nth(APPROVE_ONCE).click({ timeout: POLL_MS });
      await expect(page.locator(WINDOW)).toHaveCount(0, { timeout: POLL_MS });
      /** @type {{ isError: boolean, text: string }} The finished call. */
      const call = await pending;
      expect(call.isError, call.text).toBe(false);
      expect(JSON.parse(call.text)).toMatchObject({
         changed: 3,
         failed: 0,
      });
      expect(await livePrices()).toEqual([
         50,
         200,
         500,
         1000,
         900,
      ]);
   });

   test('Always deny refuses and changes nothing', async () => {
      await setPermissions(page, ['worldChanges'], 'deny');
      /** @type {{ isError: boolean, text: string }} The refused call. */
      const call = await callText('update_matching', {
         ...RANGE,
         changes: DOUBLE_PRICE,
      });
      expect(call.isError, call.text).toBe(true);
      expect(call.text).toContain('GATE_DENIED');
      expect(call.text).toContain('worldChanges');
      await expect(page.locator(WINDOW)).toHaveCount(0, { timeout: POLL_MS });
      expect(await livePrices()).toEqual(BASE_PRICES);
   });
});
