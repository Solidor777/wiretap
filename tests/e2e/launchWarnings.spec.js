import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from './settledTest.js';
import { MARKER_CMD, openTab } from './fixtures.js';
import { CLAUDE_COMMAND, claudeInstalled } from './launchedClaude.js';
import { startSidecar, startWiringSidecar, stopSidecar } from './sidecar.js';

/** @type {string} The repository root, derived from this file's location (tests/e2e/launchWarnings.spec.js). */
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** @type {Record<string, string>} The launch warning texts of the English lang file, by warning code. */
const WARNINGS = JSON.parse(readFileSync(path.join(repoRoot, 'lang', 'en.json'), 'utf8')).WIRETAP.Terminal.Warning;

/** @type {string} The popup text shown when claude starts without the Wiretap tools. */
const UNWIRED_TEXT = WARNINGS['unwired-command'];

/** @type {string} The popup text shown when the terminal folder setting names no existing folder. */
const CWD_MISSING_TEXT = WARNINGS['cwd-missing'];

/**
 * @type {string} A claude command line Wiretap does not add its tools to: the quote marks make the sidecar skip the
 * wiring. The settings file (relative to the repo root, the terminal folder `openTab` sets) turns Remote Control off,
 * so a run leaves no session in the claude.ai session list.
 */
const UNWIRED_COMMAND = `${CLAUDE_COMMAND} --settings tests/e2e/claudeSettings.json --model "sonnet"`;

/** @type {number} The longest wait inside an already-loaded page, in milliseconds. */
const POLL_MS = 1000;

/** @type {number} The longest wait for the launched marker command to print, in milliseconds: a process starting. */
const MARKER_MS = 15_000;

/** @type {number} The limit of a claude test, in milliseconds: two world logins, the claude start and its close. */
const CLAUDE_TEST_LIMIT_MS = 120_000;

/** @type {string} The Launch and Close button of the Wiretap tab. */
const TOGGLE = '#sidebar section.wiretap button.wiretap__toggle';

/** @type {string} The rows of the terminal in the Wiretap tab. */
const ROWS = '#sidebar section.wiretap .xterm-rows';

/** @type {boolean} Whether the `claude` command is on the PATH; the claude test is skipped when it is not. */
const installed = claudeInstalled();

/**
 * Find the Foundry popups that show a given text.
 * @param {import('@playwright/test').Page} page - The Foundry page.
 * @param {string} text - The popup text.
 * @returns {import('@playwright/test').Locator} The popups whose text contains `text`.
 */
function popups(page, text) {
   return page.locator('#notifications li.notification', { hasText: text });
}

/**
 * Close the terminal of the Wiretap tab, when one runs.
 * @param {import('@playwright/test').Page} page - The Foundry page.
 * @returns {Promise<void>} Resolves once the close is sent.
 */
async function closeTerminal(page) {
   await page.evaluate(() => game.modules.get('wiretap')?.api?._probe?.terminal?.close());
}

test.describe('launch warning of a claude Wiretap does not wire', () => {
   test.skip(!installed, `the \`${CLAUDE_COMMAND}\` command is not on the PATH, so the warning cannot be tested`);

   /** @type {import('node:child_process').ChildProcess | undefined} The wiring sidecar of this group. */
   let sidecar;
   test.beforeAll(async () => {
      sidecar = await startWiringSidecar();
   });
   test.afterAll(async () => {
      await stopSidecar(sidecar);
   });

   test('a claude launched with a quoted argument shows one warning, and once more after a reload', async ({
      page,
   }) => {
      test.setTimeout(CLAUDE_TEST_LIMIT_MS);
      await openTab(page, UNWIRED_COMMAND);
      try {
         await page.locator(TOGGLE).click();
         await expect(popups(page, UNWIRED_TEXT)).toBeVisible({ timeout: POLL_MS });
         await expect(popups(page, UNWIRED_TEXT)).toHaveCount(1, { timeout: POLL_MS });

         // A reloaded page reattaches to the running terminal and shows the warning of its state once more.
         await page.reload();
         await page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60_000 });
         await expect(popups(page, UNWIRED_TEXT)).toBeVisible({ timeout: POLL_MS });
         await expect(popups(page, UNWIRED_TEXT)).toHaveCount(1, { timeout: POLL_MS });
         await page.addStyleTag({ content: '#notifications, #notifications * { pointer-events: none !important; }' });
         await page.locator('#sidebar nav.tabs [data-tab="wiretap"]').click();
         await expect(page.locator(TOGGLE)).toHaveText(/Close/, { timeout: POLL_MS });
      } finally {
         await closeTerminal(page);
      }
   });
});

test.describe('launch warnings of a command that is not claude', () => {
   /** @type {import('node:child_process').ChildProcess | undefined} The full-mode sidecar of this group. */
   let sidecar;
   test.beforeAll(async () => {
      sidecar = await startSidecar();
   });
   test.afterAll(async () => {
      await stopSidecar(sidecar);
   });
   test.afterEach(async ({ page }) => {
      await closeTerminal(page);
   });

   test('a command that is not claude shows no warning', async ({ page }) => {
      await openTab(page, MARKER_CMD);
      await page.locator(TOGGLE).click();
      await expect(page.locator(ROWS)).toContainText('READY-MARK', { timeout: MARKER_MS });
      await expect(popups(page, UNWIRED_TEXT)).toHaveCount(0, { timeout: POLL_MS });
      await expect(popups(page, CWD_MISSING_TEXT)).toHaveCount(0, { timeout: POLL_MS });
   });

   test('a terminal folder that does not exist shows one warning and the terminal still runs', async ({ page }) => {
      const missing = path.join(repoRoot, 'test', 'tmp', `launchWarnings-missing-${Date.now()}-${process.pid}`);
      expect(existsSync(missing)).toBe(false);
      // The terminal starts in the workspace instead, so the marker script is named by its absolute path.
      await openTab(page, `node "${path.join(repoRoot, 'tests', 'e2e', 'marker.js')}"`, missing);
      try {
         await page.locator(TOGGLE).click();
         await expect(popups(page, CWD_MISSING_TEXT)).toBeVisible({ timeout: POLL_MS });
         await expect(popups(page, CWD_MISSING_TEXT)).toHaveCount(1, { timeout: POLL_MS });
         await expect(page.locator(ROWS)).toContainText('READY-MARK', { timeout: MARKER_MS });
      } finally {
         await page.evaluate(() => game.settings.set('wiretap', 'terminalCwd', ''));
      }
   });
});
