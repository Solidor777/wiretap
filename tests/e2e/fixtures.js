import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from '@playwright/test';
import { RUN_GM } from './users.js';

/** @type {string} The repo root, derived from this file's location. */
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Authenticate against the live Foundry v14 `/join` screen and wait for the world to become ready.
 * @param {import('@playwright/test').Page} page - The Playwright page to drive.
 * @param {string} [user] - Display name of the user to log in as. Defaults to FOUNDRY_USER or RUN_GM.
 * @returns {Promise<void>} Resolves once `game.ready === true`.
 */
export async function login(page, user = process.env.FOUNDRY_USER || RUN_GM) {
   // Navigate to the join screen and select the configured user.
   await page.goto('/join');
   await page.selectOption('select[name="userId"]', { label: user });

   // FOUNDRY_PASSWORD belongs to the user FOUNDRY_USER names; the users the suite makes itself have none.
   if (process.env.FOUNDRY_PASSWORD && user === process.env.FOUNDRY_USER) {
      await page.fill('input[name="password"]', process.env.FOUNDRY_PASSWORD);
   }

   // Submit the join form and wait for the world to load and become ready.
   await page.click('button[name="join"]');
   await page.waitForURL('**/game');
   await page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60_000 });
}

// A deterministic, long-lived command: prints a marker then ticks, so output persists for assertions. Runs a
// committed script (not inline `node -e "..."`) because node-pty's Windows arg-escaping mangles nested quotes. Its path
// is relative to the repo root, the terminal folder `openTab` sets.
export const MARKER_CMD = 'node tests/e2e/marker.js';

/**
 * Log in, set the terminal command and folder, open the Wiretap tab, and wait for the toggle to be enabled in a clean
 * (idle) state — closing any session a reused sidecar may have left running. Both settings are client-scope: they live
 * in the browser storage of the page's own context and end with it, so no spec restores them.
 * @param {import('@playwright/test').Page} page - The Playwright page.
 * @param {string} command - The deterministic command to launch.
 * @param {string} [folder] - The terminal folder setting. Defaults to the repo root, where a relative path in a command
 * finds the e2e files and claude asks no trust question; empty sets no folder.
 * @returns {Promise<void>} Resolves with the tab open and the toggle showing Launch.
 */
export async function openTab(page, command, folder = REPO_ROOT) {
   await login(page);
   // Foundry's permanent "no hardware acceleration" toast (headless Chromium has no GPU) overlays the sidebar
   // and intercepts pointer events; make the whole notifications layer non-interactive (the `*` is needed —
   // the `<li>` toasts carry their own pointer-events) and clear any already-shown toasts so clicks land.
   await page.addStyleTag({ content: '#notifications, #notifications * { pointer-events: none !important; }' });
   await page.evaluate(() => globalThis.ui?.notifications?.clear?.());
   await page.evaluate(async (values) => {
      await game.settings.set('wiretap', 'terminalCommand', values.command);
      await game.settings.set('wiretap', 'terminalCwd', values.folder);
   }, {
      command,
      folder,
   });
   await page.locator('#sidebar nav.tabs [data-tab="wiretap"]').click();
   const toggle = page.locator('#sidebar section.wiretap button.wiretap__toggle');
   await expect(toggle).toBeEnabled();
   await page.evaluate(() => {
      const probe = game.modules.get('wiretap')?.api?._probe;
      if (probe?.terminal?.running()) {
         probe.terminal.close();
      }
   });
   await expect(toggle).toHaveText(/Launch/, { timeout: 10_000 });
}
