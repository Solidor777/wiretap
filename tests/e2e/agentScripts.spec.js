// The agent-saved script tools on the live world, through the gate sidecar (its store is a new scratch root under
// `test/tmp/` for each launch). One test covers these cases in order:
// - `save_script` is refused with `GATE_DENIED` while `allowAgentScripts` is off in the GM's world settings;
// - with the gate on, `save_script` is listed with the user-interaction `_meta`, saves `agent__e2e_echo` as version 1,
//   and the saved tool is listed and runs in the GM page, answering the page's own actor count;
// - with the gate off again, a call of the saved tool is refused with `GATE_DENIED`;
// - `disable_script` works with the gate off, and the saved tool is no longer listed.
// The saved script only reads the world, so the test records no document on the running list.
import { test, expect } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { login } from './fixtures.js';
import { E2E_MCP_PORT } from './ports.js';
import { startGateSidecar, stopSidecar } from './sidecar.js';
import { readSidecarGateState, recordGateSettings, restoreGateSettings } from './gates.js';
import { assertSettled, settleRegistry, teardownRecorded } from './registry.js';

/** @type {number} The longest wait inside an already-loaded page or on the loopback sidecar, in milliseconds. */
const POLL_MS = 1000;

/** @type {object} The `save_script` arguments of the saved tool `agent__e2e_echo`. */
const SAVE = {
   name: 'e2e_echo',
   description: 'Echo a text and count the actors.',
   inputSchema: {
      type: 'object',
      properties: {
         text: {
            type: 'string',
            maxLength: 64,
         },
      },
      required: ['text'],
      additionalProperties: false,
   },
   code: 'return { echo: args.text, actors: game.actors.size };',
   requires: 'api',
   mutates: false,
};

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
 * Set the `allowAgentScripts` world setting in the GM page and wait until the sidecar's gate snapshot holds it.
 * @param {import('@playwright/test').Page} page - The logged-in GM page.
 * @param {boolean} value - The gate value to set.
 * @returns {Promise<void>} Resolves once the sidecar reports the value.
 */
async function setAgentGate(page, value) {
   await page.evaluate((allowed) => game.settings.set('wiretap', 'allowAgentScripts', allowed), value);
   await expect
      .poll(async () => (await readSidecarGateState()).allowAgentScripts, { timeout: POLL_MS })
      .toBe(value);
}

test.describe('wiretap agent-saved scripts', () => {
   test.beforeEach(async ({ page }) => {
      await login(page);
      // A run that died mid-test may have left its prior values and documents recorded; restore them first.
      await restoreGateSettings(page);
      await teardownRecorded(page);
      await recordGateSettings(page);
      // The test starts from a closed gate whatever the GM stored; the record restores the GM's value afterwards.
      await setAgentGate(page, false);
      // The MCP session opens after the page registered its scripts, as a real client's does.
      client = new Client({
         name: 'wiretap-e2e',
         version: '0.0.0',
      });
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${E2E_MCP_PORT}/mcp`)));
   });

   test.afterEach(async ({ page }) => {
      await client?.close();
      client = undefined;
      await restoreGateSettings(page);
      // Anything the flow created and did not record is swept and fails the test, as does any leftover.
      assertSettled(await settleRegistry(page));
   });

   test('saves, calls and disables a script, behind the gate at both ends', async ({ page }) => {
      /** @type {{ isError: boolean, text: string }} The save refused while the gate is off. */
      const refused = await callText('save_script', SAVE);
      expect(refused.isError).toBe(true);
      expect(refused.text.startsWith('GATE_DENIED: '), refused.text).toBe(true);
      expect(refused.text).not.toContain(SAVE.code);

      await setAgentGate(page, true);
      /** @type {{ _meta?: object } | undefined} The listed `save_script` definition. */
      const listedSave = (await client.listTools()).tools.find((tool) => tool.name === 'save_script');
      expect(listedSave).toBeDefined();
      expect(listedSave._meta).toEqual({ 'anthropic/requiresUserInteraction': true });
      /** @type {{ isError: boolean, text: string }} The save made while the gate is on. */
      const saved = await callText('save_script', SAVE);
      expect(saved.isError, saved.text).toBe(false);
      expect(JSON.parse(saved.text)).toEqual({
         ok: true,
         name: 'agent__e2e_echo',
         version: 1,
      });
      await expect.poll(toolNames, { timeout: POLL_MS }).toContain('agent__e2e_echo');
      /** @type {number} The actor count the GM page holds. */
      const actors = await page.evaluate(() => game.actors.size);
      /** @type {{ isError: boolean, text: string }} The saved tool's call result. */
      const called = await callText('agent__e2e_echo', { text: 'hello' });
      expect(called.isError, called.text).toBe(false);
      expect(JSON.parse(called.text)).toEqual({
         echo: 'hello',
         actors,
      });

      await setAgentGate(page, false);
      /** @type {{ isError: boolean, text: string }} The saved tool's call while the gate is off. */
      const blocked = await callText('agent__e2e_echo', { text: 'hello' });
      expect(blocked.isError).toBe(true);
      expect(blocked.text.startsWith('GATE_DENIED: '), blocked.text).toBe(true);
      expect(blocked.text).not.toContain(SAVE.code);

      /** @type {{ isError: boolean, text: string }} The disable made while the gate is off. */
      const disabled = await callText('disable_script', { name: 'e2e_echo' });
      expect(disabled.isError, disabled.text).toBe(false);
      expect(JSON.parse(disabled.text)).toEqual({
         ok: true,
         name: 'agent__e2e_echo',
         disabled: 1,
      });
      await expect.poll(toolNames, { timeout: POLL_MS }).not.toContain('agent__e2e_echo');
   });
});
