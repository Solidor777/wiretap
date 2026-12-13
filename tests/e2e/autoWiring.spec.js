import { execFileSync } from 'node:child_process';
import { test, expect } from '@playwright/test';
import { login, openTab } from './fixtures.js';
import { GATE_OBSERVER_PORT } from './ports.js';
import { startWiringSidecar, stopSidecar } from './sidecar.js';

/** @type {string} The command the Launch button runs: the real Claude Code, with no prompt typed. */
const CLAUDE_COMMAND = 'claude';

/** @type {number} The longest wait for the launched claude to connect, in milliseconds: a process starting. */
const CONNECT_MS = 30_000;

/**
 * Tell whether the `claude` command is on the PATH.
 * @returns {boolean} True when the shell finds it.
 */
function claudeInstalled() {
   try {
      execFileSync(process.platform === 'win32' ? 'where' : 'which', [CLAUDE_COMMAND], { stdio: 'ignore' });
      return true;
   } catch {
      return false;
   }
}

/** @type {import('node:child_process').ChildProcess | undefined} The wiring sidecar of this file. */
let sidecar;
test.beforeAll(async () => {
   if (claudeInstalled()) {
      sidecar = await startWiringSidecar();
   }
});
test.afterAll(async () => {
   await stopSidecar(sidecar);
});

/**
 * Read the MCP requests the wiring sidecar has seen.
 * @returns {Promise<{ userAgent: string, methods: string[] }[]>} One row per POST to /mcp, in arrival order.
 */
async function observedRequests() {
   /** @type {Response} The observer's answer. */
   const response = await fetch(`http://127.0.0.1:${GATE_OBSERVER_PORT}/`);
   return (await response.json()).requests;
}

test.describe('auto wiring of a claude launched from the tab', () => {
   test.skip(
      !claudeInstalled(),
      `the \`${CLAUDE_COMMAND}\` command is not on the PATH, so the wiring cannot be tested`,
   );

   test('a claude launched from the tab initializes and lists the Wiretap tools', async ({ page }) => {
      await login(page);
      /** @type {string} The terminalCommand setting before the test, restored at the end. */
      const previousCommand = await page.evaluate(() => game.settings.get('wiretap', 'terminalCommand'));
      try {
         await openTab(page, CLAUDE_COMMAND);
         await page.locator('#sidebar section.wiretap button.wiretap__toggle').click();
         try {
            await expect.poll(async () => {
               /** @type {Set<string>} The methods claude-code requests have called. */
               const methods = new Set();
               for (const request of await observedRequests()) {
                  if (request.userAgent.startsWith('claude-code/')) {
                     request.methods.forEach((method) => methods.add(method));
                  }
               }
               return methods.has('initialize') && methods.has('tools/list');
            }, { timeout: CONNECT_MS, intervals: [250] }).toBe(true);
         } catch (error) {
            /** @type {string} The text on the visible terminal, so a trust question can be read. */
            const terminalText = await page.locator('#sidebar section.wiretap .xterm-rows').innerText();
            throw new Error(
               `claude did not initialize and list tools within ${CONNECT_MS} ms.\n`
                  + `Received: ${JSON.stringify(await observedRequests())}\n`
                  + `Terminal text:\n${terminalText}`,
               { cause: error },
            );
         }
      } finally {
         await page.evaluate(() => game.modules.get('wiretap')?.api?._probe?.terminal?.close());
         await page.evaluate((command) => game.settings.set('wiretap', 'terminalCommand', command), previousCommand);
      }
   });
});
