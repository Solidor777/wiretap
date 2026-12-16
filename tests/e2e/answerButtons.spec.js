import { test, expect } from '@playwright/test';
import { openTab } from './fixtures.js';
import {
   CLAUDE_COMMAND,
   awaitClaudeConnected,
   claudeInstalled,
   observedRequests,
} from './launchedClaude.js';
import { startWiringSidecar, stopSidecar } from './sidecar.js';

/**
 * @type {string} The command the Launch button runs. Haiku is the cheapest model. Permission mode `default` and no
 * user settings make the permission question certain, because the user's own settings may allow the tool or switch
 * the mode to `auto`. It has no `--settings` of its own: that would turn off the hooks the sidecar adds, which are
 * the feature under test.
 */
const LAUNCH_COMMAND = `${CLAUDE_COMMAND} --model haiku --permission-mode default --setting-sources project`;

/**
 * @type {number} The longest wait for something the launched claude does, in milliseconds. It waits on another
 * program (a model answering), not on the page.
 */
const CLAUDE_TURN_MS = 60_000;

/** @type {number} The longest wait for the page or the sidecar to react, in milliseconds. */
const PAGE_MS = 1000;

/** @type {number} The limit of each test, in milliseconds: the world login, the launch and two model turns. */
const TEST_LIMIT_MS = 180_000;

/** @type {string} The saved prompt of the question test: it makes claude ask a one-answer question. */
const QUESTION_PROMPT = 'Use AskUserQuestion to ask me "Which wall style?" with Stone, Wood and Cave. '
   + 'Then reply only PICKED and my answer.';

/** @type {string} The prompt of the permission test: it makes claude ask to run one shell command. */
const PERMISSION_PROMPT = 'Run exactly this command with your Bash tool and do nothing else: node -p 123456+654321';

/** @type {boolean} Whether the `claude` command is on the PATH; the tests are skipped when it is not. */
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
 * Launch claude from the tab and wait until it has connected to the sidecar's MCP server.
 * @param {import('@playwright/test').Page} page - The page showing the Wiretap tab.
 * @returns {Promise<void>} Resolves once claude is connected and the second row of buttons shows.
 */
async function launchClaude(page) {
   await openTab(page, LAUNCH_COMMAND);
   /** @type {number} The requests seen before the launch; they belong to other clients on this machine. */
   const before = (await observedRequests()).length;
   await page.locator('#sidebar section.wiretap button.wiretap__toggle').click();
   await awaitClaudeConnected(page, before);
   await expect(page.locator('#sidebar section.wiretap .wiretap__claude-toolbar')).toBeVisible({ timeout: PAGE_MS });
}

test.describe('answering claude with buttons', () => {
   test.skip(!installed, `the \`${CLAUDE_COMMAND}\` command is not on the PATH, so the buttons cannot be tested`);

   test.afterEach(async ({ page }) => {
      await page.evaluate(() => game.modules.get('wiretap')?.api?._probe?.terminal?.close());
   });

   test('a question from claude, asked through a saved prompt, is answered with one click', async ({ page }) => {
      test.setTimeout(TEST_LIMIT_MS);
      await launchClaude(page);
      /** @type {import('@playwright/test').Locator} The docked Wiretap tab. */
      const tab = page.locator('#sidebar section.wiretap');
      await tab.getByRole('button', { name: 'Edit saved prompts' }).click();
      /** @type {import('@playwright/test').Locator} The window where the saved prompts are edited. */
      const editWindow = page.locator('#wiretap-saved-prompts');
      await expect(editWindow).toBeVisible({ timeout: PAGE_MS });
      await editWindow.getByRole('button', { name: 'Add a prompt' }).click();
      await editWindow.locator('textarea').fill(QUESTION_PROMPT);
      await editWindow.getByRole('button', { name: 'Save' }).click();
      await expect(editWindow).toHaveCount(0, { timeout: PAGE_MS });

      await tab.locator('select.wiretap__prompts').selectOption({ index: 1 });
      // claude draws the pasted text itself, and is slow to while it starts.
      await expect(tab.locator('.xterm-rows')).toContainText('PICKED', { timeout: CLAUDE_TURN_MS });
      await page.locator('#sidebar section.wiretap .xterm-helper-textarea').focus();
      await page.keyboard.press('Enter');

      /** @type {import('@playwright/test').Locator} The panel of open requests. */
      const panel = tab.locator('.wiretap__panel');
      await expect(panel.getByRole('button', { name: 'Wood' })).toBeVisible({ timeout: CLAUDE_TURN_MS });
      await expect(tab.locator('.xterm-rows')).toContainText(/\d\.\s*Wood/, { timeout: CLAUDE_TURN_MS });
      await panel.getByRole('button', { name: 'Wood' }).click();
      await expect(panel).toHaveCount(0, { timeout: PAGE_MS });
      await expect(tab.locator('.xterm-rows')).toContainText(/PICKED\W+Wood/, { timeout: CLAUDE_TURN_MS });
   });

   test('a permission request is answered with Allow, and New session clears the chat', async ({ page }) => {
      test.setTimeout(TEST_LIMIT_MS);
      await launchClaude(page);
      /** @type {import('@playwright/test').Locator} The docked Wiretap tab. */
      const tab = page.locator('#sidebar section.wiretap');
      await page.locator('#sidebar section.wiretap .xterm-helper-textarea').focus();
      await page.keyboard.type(PERMISSION_PROMPT);
      // Enter is pressed only once claude's own input box shows the last word of the prompt, so no key is lost to a
      // box that is not ready yet. The check does not match all of the prompt: the terminal is narrow, so the prompt
      // wraps over several rows.
      await expect(tab.locator('.xterm-rows')).toContainText(/123456\+654321/, { timeout: CLAUDE_TURN_MS });
      await page.keyboard.press('Enter');

      /** @type {import('@playwright/test').Locator} The panel of open requests. */
      const panel = tab.locator('.wiretap__panel');
      await expect(panel).toContainText('node -p 123456+654321', { timeout: CLAUDE_TURN_MS });
      await expect(panel.getByRole('button', { name: 'Allow' })).toBeVisible({ timeout: PAGE_MS });
      await expect(panel.getByRole('button', { name: 'Deny' })).toBeVisible({ timeout: PAGE_MS });
      await expect(tab.getByRole('button', { name: 'Compact' })).toBeDisabled({ timeout: PAGE_MS });
      await panel.getByRole('button', { name: 'Allow' }).click();
      await expect(panel).toHaveCount(0, { timeout: PAGE_MS });
      await expect(tab.locator('.xterm-rows')).toContainText('777777', { timeout: CLAUDE_TURN_MS });

      await tab.getByRole('button', { name: 'New session' }).click();
      await page.locator('button[data-action="yes"]').click();
      // Only a live claude echoes the typed command at its prompt, so a dead or blank terminal cannot pass the next
      // check.
      await expect(tab.locator('.xterm-rows')).toContainText(/❯\s*\/clear/, { timeout: CLAUDE_TURN_MS });
      await expect(tab.locator('.xterm-rows')).not.toContainText('777777', { timeout: CLAUDE_TURN_MS });
   });
});
