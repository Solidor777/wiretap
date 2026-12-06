// `view_scene` on the live world, through the gate sidecar with only the human GM tab connected (no agent endpoint),
// so a pass also proves that a `requires: 'dom'` tool falls back to a human GM tab. The scene has two levels; level 1
// holds a token, a tile and a light, level 2 a wall of its own, and one wall is on every level.
import { test, expect } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { login } from './fixtures.js';
import { E2E_MCP_PORT } from './ports.js';
import { startGateSidecar, stopSidecar } from './sidecar.js';
import { assertSettled, settleRegistry, teardownRecorded } from './registry.js';
import { createViewScene } from './viewScenes.js';

/** @type {number} The longest wait inside an already-loaded page or on the loopback sidecar, in milliseconds. */
const POLL_MS = 1000;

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
 * Call `view_scene` and split its result into the parsed text part and the images.
 * @param {object} args - The tool arguments.
 * @returns {Promise<{ text: Record<string, unknown>, images: { mimeType: string, data: string }[] }>} The parts.
 */
async function viewScene(args) {
   /** @type {{ isError?: boolean, content: object[] }} The call result. */
   const result = await client.callTool({
      name: 'view_scene',
      arguments: args,
   });
   expect(result.isError === true, JSON.stringify(result.content).slice(0, 500)).toBe(false);
   return {
      text: JSON.parse(result.content.find((item) => item.type === 'text').text),
      images: result.content.filter((item) => item.type === 'image'),
   };
}

test.describe('wiretap view_scene', () => {
   test.beforeEach(async ({ page }) => {
      await login(page);
      // A run that died mid-test may have left documents recorded; tear them down first.
      await teardownRecorded(page);
      // The MCP session opens after the page registered its scripts, as a real client's does.
      client = new Client({
         name: 'wiretap-e2e',
         version: '0.0.0',
      });
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${E2E_MCP_PORT}/mcp`)));
      await expect.poll(toolNames, { timeout: POLL_MS }).toContain('view_scene');
   });

   test.afterEach(async ({ page }) => {
      await client?.close();
      client = undefined;
      // Anything the flow created and did not record is swept and fails the test, as does any leftover.
      assertSettled(await settleRegistry(page));
   });

   test('draws level 1 with every overlay and numbers each kind', async ({ page }) => {
      /** @type {import('./viewScenes.js').ViewScene} The scene and its placeables. */
      const made = await createViewScene(page);
      /** @type {{ text: Record<string, unknown>, images: object[] }} The view of level 1. */
      const { text, images } = await viewScene({
         scene: made.sceneId,
         level: made.level1,
         overlays: [
            'walls',
            'tokens',
            'tiles',
            'lights',
         ],
      });
      expect(images).toHaveLength(1);
      expect(images[0].mimeType).toBe('image/png');
      expect(images[0].data.startsWith('iVBORw0KGgo')).toBe(true);
      expect(text.scene).toBe(made.sceneId);
      expect(text.level).toBe(made.level1);
      expect(Object.keys(text.legend).sort()).toEqual([
         'i1',
         'l1',
         't1',
         'w1',
      ]);
      expect(text.legend).toEqual({
         w1: made.wallEvery,
         t1: made.token,
         i1: made.tile,
         l1: made.light,
      });
   });

   test('draws level 2 with the every-level wall and its own wall only', async ({ page }) => {
      /** @type {import('./viewScenes.js').ViewScene} The scene and its placeables. */
      const made = await createViewScene(page);
      /** @type {{ text: Record<string, unknown>, images: object[] }} The view of level 2 with the default overlays. */
      const { text, images } = await viewScene({
         scene: made.sceneId,
         level: made.level2,
      });
      expect(images).toHaveLength(1);
      expect(text.level).toBe(made.level2);
      expect(text.overlays).toEqual([
         'walls',
         'tokens',
      ]);
      expect(Object.keys(text.legend).sort()).toEqual([
         'w1',
         'w2',
      ]);
      expect(Object.values(text.legend).sort()).toEqual([
         made.wallEvery,
         made.wallUpper,
      ].sort());
   });
});
