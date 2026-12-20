import { execFileSync } from 'node:child_process';
import { expect } from '@playwright/test';
import { GATE_OBSERVER_PORT } from './ports.js';

/** @type {string} The real Claude Code executable, looked up on the PATH. */
export const CLAUDE_COMMAND = 'claude';

/**
 * @type {number} The longest wait for the launched claude to connect, in milliseconds: a process starting. MEASURED
 * (claude 2.1.353, 44 launches through the tab): click to `tools/list` took 4.9 s at least, 8.8 s at the median and
 * 42.9 s at most; claude draws its prompt before it starts its MCP connections. 60 s is about 1.4 times the slowest.
 */
export const CONNECT_MS = 60_000;

/**
 * Tell whether the `claude` command is on the PATH.
 * @returns {boolean} True when the shell finds it.
 */
export function claudeInstalled() {
   try {
      execFileSync(process.platform === 'win32' ? 'where' : 'which', [CLAUDE_COMMAND], { stdio: 'ignore' });
      return true;
   } catch {
      return false;
   }
}

/**
 * Read the MCP requests the wiring sidecar has seen.
 * @returns {Promise<{ userAgent: string, methods: string[] }[]>} One row per POST to /mcp, in arrival order.
 */
export async function observedRequests() {
   /** @type {Response} The observer's answer. */
   const response = await fetch(`http://127.0.0.1:${GATE_OBSERVER_PORT}/`);
   return (await response.json()).requests;
}

/**
 * Wait until a claude launched after `before` requests has initialized and asked for the tool list. A miss throws an
 * error that carries the requests seen and the text on the visible terminal, so a trust question can be read.
 * @param {import('@playwright/test').Page} page - The page showing the Wiretap tab.
 * @param {number} before - The requests seen before the launch; they belong to other clients on this machine.
 * @returns {Promise<void>} Resolves once both methods have been requested by a `claude-code/` client.
 * @throws {Error} When they were not requested within `CONNECT_MS`.
 */
export async function awaitClaudeConnected(page, before) {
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
}
