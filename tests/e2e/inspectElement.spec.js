/**
 * `inspect_element` on the live world, through the gate sidecar with only the human GM tab connected, so a pass also
 * proves that a `requires: 'dom'` tool falls back to a human GM tab. The target is the settings configuration window,
 * placed at a known size (Foundry titles it Game Settings), with a style rule pair the test adds to check the cascade
 * the tool reports.
 */
import { test, expect } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { INSPECT_TEXT_MAX_BYTES } from '../../src/bridge/scripts/inspectDefinitions.js';
import { login } from './fixtures.js';
import { E2E_MCP_PORT } from './ports.js';
import { startGateSidecar, stopSidecar } from './sidecar.js';

// Tab capture is refused by Playwright's default headless Chromium build (NotSupportedError); the Chromium channel
// accepts it together with the launch switch in playwright.config.mjs. Only this spec changes browser.
test.use({ channel: 'chromium' });

/** @type {number} The longest wait inside an already-loaded page or on the loopback sidecar, in milliseconds. */
const POLL_MS = 1000;

/** @type {string} The title of the window every test inspects. */
const WINDOW_TITLE = 'Game Settings';

/** @type {number} The width the window is given, in pixels. */
const WINDOW_WIDTH = 600;

/** @type {string} The style rules that set the window's background: a layered important one and a plain one. */
const CASCADE_CSS =
   '@layer wiretape2e { #settings-config { background-color: rgb(1, 2, 3) !important } } ' +
   '#settings-config { background-color: rgb(4, 5, 6) }';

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

/**
 * Call `inspect_element` and return the raw result.
 * @param {object} args - The tool arguments.
 * @returns {Promise<{ isError?: boolean, content: Array<{ type: string, text?: string, data?: string }> }>} The result.
 */
async function callInspect(args) {
   return client.callTool({
      name: 'inspect_element',
      arguments: args,
   });
}

/**
 * Call `inspect_element`, expect success, and split the result into the parsed text part and the images.
 * @param {object} args - The tool arguments.
 * @returns {Promise<{ text: Record<string, any>, images: Array<{ mimeType: string, data: string }> }>} The parts.
 */
async function inspectWithImages(args) {
   /** @type {{ isError?: boolean, content: object[] }} The call result. */
   const result = await callInspect(args);
   expect(result.isError === true, JSON.stringify(result.content).slice(0, 500)).toBe(false);
   return {
      text: JSON.parse(result.content.find((item) => item.type === 'text').text),
      images: result.content.filter((item) => item.type === 'image'),
   };
}

/**
 * Call `inspect_element` for its text part only.
 * @param {object} args - The tool arguments.
 * @returns {Promise<Record<string, any>>} The parsed text part.
 */
async function inspect(args) {
   return (await inspectWithImages(args)).text;
}

/**
 * Read the width of a PNG from its header: the big-endian integer at bytes 16 to 19.
 * @param {string} base64 - The PNG, base64 encoded.
 * @returns {number} The width in pixels.
 */
function pngWidth(base64) {
   /** @type {Buffer} The first bytes of the image. */
   const bytes = Buffer.from(base64, 'base64');
   return bytes.readUInt32BE(16);
}

test.describe('wiretap inspect_element', () => {
   test.beforeEach(async ({ page }) => {
      await login(page);
      // Foundry's permanent toast would cover part of the window; clear it and let clicks pass through, as openTab
      // does.
      await page.addStyleTag({ content: '#notifications, #notifications * { pointer-events: none !important; }' });
      await page.evaluate(() => globalThis.ui?.notifications?.clear?.());
      await page.evaluate(async (width) => {
         await game.settings.sheet.render({ force: true });
         game.settings.sheet.setPosition({
            left: 20,
            top: 20,
            width,
            height: 500,
         });
      }, WINDOW_WIDTH);
      await expect(page.locator('#settings-config')).toBeVisible({ timeout: POLL_MS });
      // The MCP session opens after the page registered its scripts, as a real client's does.
      client = new Client({
         name: 'wiretap-e2e',
         version: '0.0.0',
      });
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${E2E_MCP_PORT}/mcp`)));
      await expect.poll(toolNames, { timeout: POLL_MS }).toContain('inspect_element');
   });

   test.afterEach(async ({ page }) => {
      await client?.close();
      client = undefined;
      await page.evaluate(() => game.settings.sheet.close());
   });

   test('reports the numbers and the winning rule of a known window', async ({ page }) => {
      await page.addStyleTag({ content: CASCADE_CSS });
      /** @type {Record<string, any>} The inspection of the window. */
      const text = await inspect({ window: WINDOW_TITLE });
      expect(text.element.id).toBe('settings-config');
      expect(text.element.box[2]).toBe(WINDOW_WIDTH);
      expect(text.element.rules['background-color']).toEqual({
         value: 'rgb(1, 2, 3)',
         declared: 'rgb(1, 2, 3)',
         rule: '#settings-config',
         sheet: '<style>',
         layer: 'wiretape2e',
      });
      expect(text.children.length).toBeGreaterThan(0);
      expect(new TextEncoder().encode(JSON.stringify(text)).length).toBeLessThanOrEqual(INSPECT_TEXT_MAX_BYTES);
   });

   test('returns a redrawn picture on request', async () => {
      const { text, images } = await inspectWithImages({
         window: WINDOW_TITLE,
         picture: true,
         method: 'redrawn',
      });
      expect(text.picture.method).toBe('redrawn');
      expect(images).toHaveLength(1);
      expect(images[0].data.startsWith('iVBORw0KGgo')).toBe(true);
   });

   test('refuses exact before Allow capture', async () => {
      /** @type {{ isError?: boolean, content: Array<{ type: string, text?: string }> }} The refused call. */
      const result = await callInspect({
         window: WINDOW_TITLE,
         picture: true,
         method: 'exact',
      });
      /** @type {string} The error text. */
      const message = result.content.find((item) => item.type === 'text').text;
      expect(result.isError).toBe(true);
      expect(message).toContain('CAPTURE_NOT_ALLOWED');
      expect(message).toContain('Ask the GM to press Allow capture in the Wiretap tab.');
   });

   test('takes an exact picture after Allow capture', async ({ page }) => {
      await page.locator('#sidebar nav.tabs [data-tab="wiretap"]').click();
      /** @type {import('@playwright/test').Locator} The capture toggle button. */
      const toggle = page.locator('#sidebar section.wiretap .wiretap__capture-toggle');
      /** @type {import('@playwright/test').Locator} The capture status text. */
      const status = page.locator('#sidebar section.wiretap .wiretap__capture-status');
      await toggle.click();
      await expect(status).toHaveAttribute('data-status', 'on', { timeout: POLL_MS });
      const { text, images } = await inspectWithImages({
         window: WINDOW_TITLE,
         picture: true,
      });
      expect(text.picture.method).toBe('exact');
      expect(images).toHaveLength(1);
      expect(Math.abs(pngWidth(images[0].data) - Math.round(WINDOW_WIDTH / text.picture.scale))).toBeLessThanOrEqual(1);
      await toggle.click();
      await expect(status).toHaveAttribute('data-status', 'off', { timeout: POLL_MS });
   });

   test('refuses a picture of the board', async () => {
      /** @type {{ isError?: boolean, content: Array<{ type: string, text?: string }> }} The refused call. */
      const result = await callInspect({
         selector: '#board',
         picture: true,
      });
      expect(result.isError).toBe(true);
      expect(result.content.find((item) => item.type === 'text').text).toContain('CAPTURE_USE_VIEW_SCENE');
   });
});
