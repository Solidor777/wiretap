import { execFileSync } from 'node:child_process';
import { test, expect } from '@playwright/test';
import { openTab } from './fixtures.js';
import { GATE_OBSERVER_PORT } from './ports.js';
import { startWiringSidecar, stopSidecar } from './sidecar.js';

/** @type {string} The real Claude Code executable, looked up on the PATH. */
const CLAUDE_COMMAND = 'claude';

/**
 * @type {string} The command the Launch button runs, with no prompt typed. The settings file (relative to the repo root,
 * the sidecar's working directory) turns Remote Control off: a user setting that connects it at startup would leave an
 * offline session in the claude.ai session list after every run.
 */
const LAUNCH_COMMAND = `${CLAUDE_COMMAND} --settings tests/e2e/claudeSettings.json`;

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

/** @type {number} The limit of the test, in milliseconds: the world login plus `CONNECT_MS`, with time to report. */
const TEST_LIMIT_MS = 120_000;

/** @type {boolean} Whether the `claude` command is on the PATH; the test is skipped when it is not. */
const installed = claudeInstalled();

/** @type {import('node:child_process').ChildProcess | undefined} The wiring sidecar of this file. */
let sidecar;
test.beforeAll(async () => {
   if (installed) {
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
   test.skip(!installed, `the \`${CLAUDE_COMMAND}\` command is not on the PATH, so the wiring cannot be tested`);

   test('a claude launched from the tab initializes and asks for the tool list', async ({ page }) => {
      test.setTimeout(TEST_LIMIT_MS);
      await openTab(page, LAUNCH_COMMAND);
      /** @type {number} The requests seen before the launch; they belong to other clients on this machine. */
      const before = (await observedRequests()).length;
      try {
         await page.locator('#sidebar section.wiretap button.wiretap__toggle').click();
         try {
            await expect.poll(async () => {
               /** @type {Set<string>} The methods claude-code requests have called since the launch. */
               const methods = new Set();
               for (const request of (await observedRequests()).slice(before)) {
                  if (request.userAgent.startsWith('claude-code/')) {
                     request.methods.forEach((method) => methods.add(method));
                  }
               }
               return methods.has('initialize') && methods.has('tools/list');
            }, {
               timeout: CONNECT_MS,
               intervals: [250],
            }).toBe(true);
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
      }
   });
});
