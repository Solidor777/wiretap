import { test, expect } from '@playwright/test';
import { createAgentUser, waitForAgentLogout } from './agentUser.js';
import { login, openTab } from './fixtures.js';
import {
   CLAUDE_COMMAND,
   awaitClaudeConnected,
   claudeInstalled,
   observedRequests,
} from './launchedClaude.js';
import { E2E_PREFIX, assertSettled, settleRegistry } from './registry.js';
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

/**
 * @type {number} The limit of the three-page test, in milliseconds: four world logins, the user setup and teardown, the
 * launch and one model turn.
 */
const THREE_PAGE_LIMIT_MS = 300_000;

/**
 * @type {string} The prompt of the two-question test: it makes claude ask two questions in one AskUserQuestion call.
 */
const TWO_QUESTION_PROMPT = 'Use AskUserQuestion to ask me two questions in one call: "Which wall style?" with Stone, '
   + 'Wood and Cave, and "Which light?" with Torch and Lamp. Then reply only PICKED and my answers.';

/**
 * @type {string} The key that answers the first question of the two-question prompt in the terminal, as measured with
 * claude 2.1.353: 1 picks Stone. Two Enters follow, each sent once claude draws its screen: the first picks Torch, the
 * second submits.
 */
const TWO_QUESTION_FIRST_KEY = '1';

/**
 * @type {string} The prompt of the long-call test: a 30 s command that asks for permission. A bare `sleep 30` asks
 * for none under claude 2.1.353.
 */
const LONG_CALL_PROMPT = 'Run exactly this command with your Bash tool and do nothing else: '
   + 'node -e "setTimeout(() => console.log(\'SLEPT\'), 30000)"';

/** @type {string} The name of the Assistant user page B logs in as; Foundry lets one page in per user. */
const WATCHER_B = `${E2E_PREFIX}Watcher B`;

/** @type {string} The name of the Assistant user page C logs in as. */
const WATCHER_C = `${E2E_PREFIX}Watcher C`;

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

/**
 * Create the watcher users from a GM page of its own, which is closed again so the test page can log in as the GM.
 * Leftovers of a run that died are settled first.
 * @param {import('@playwright/test').Browser} browser - The test browser.
 * @returns {Promise<string[]>} The ids of the users named `WATCHER_B` and `WATCHER_C`, in that order.
 */
async function createWatchers(browser) {
   /** @type {import('@playwright/test').BrowserContext} The setup page's own context. */
   const context = await browser.newContext();
   try {
      /** @type {import('@playwright/test').Page} The GM page that creates the users. */
      const page = await context.newPage();
      await login(page);
      assertSettled(await settleRegistry(page));
      return [
         await createAgentUser(page, WATCHER_B, 'answerButtons.spec'),
         await createAgentUser(page, WATCHER_C, 'answerButtons.spec'),
      ];
   } finally {
      await context.close();
   }
}

/**
 * Open a page in a context of its own, log in as a watcher user and open the Wiretap tab without touching the
 * terminal, so a running claude keeps running.
 * @param {import('@playwright/test').Browser} browser - The test browser.
 * @param {string} name - The watcher user's name.
 * @returns {Promise<import('@playwright/test').Page>} The page showing the tab; closing its context closes it.
 */
async function openWatcher(browser, name) {
   /** @type {import('@playwright/test').BrowserContext} The watcher page's own context. */
   const context = await browser.newContext();
   /** @type {import('@playwright/test').Page} The watcher page. */
   const page = await context.newPage();
   await login(page, name);
   // Foundry's "no hardware acceleration" toast covers the sidebar in a headless browser; see `openTab`.
   await page.addStyleTag({ content: '#notifications, #notifications * { pointer-events: none !important; }' });
   await page.locator('#sidebar nav.tabs [data-tab="wiretap"]').click();
   return page;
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
      // Only a live claude that ran /clear draws its session header and an input prompt on a screen without the old
      // answer, so a dead or blank terminal cannot pass. One sample must show all three: before the clear the header
      // can sit above 777777, and the screen claude draws after the clear may or may not echo the typed command (it
      // does not when the command was typed while the turn was still finishing).
      await expect.poll(async () => {
         const screen = await tab.locator('.xterm-rows').textContent();
         return screen.includes('Claude Code') && screen.includes('❯') && !screen.includes('777777');
      }, { timeout: CLAUDE_TURN_MS }).toBe(true);
   });

   test('limit 1: a digit typed in the terminal keeps a two-question panel until the prompt is finished',
      async ({ page }) => {
         test.setTimeout(TEST_LIMIT_MS);
         await launchClaude(page);
         const tab = page.locator('#sidebar section.wiretap');
         const rows = tab.locator('.xterm-rows');
         await page.locator('#sidebar section.wiretap .xterm-helper-textarea').focus();
         await page.keyboard.type(TWO_QUESTION_PROMPT);
         await expect(rows).toContainText(/answers/, { timeout: CLAUDE_TURN_MS });
         await page.keyboard.press('Enter');

         const panel = tab.locator('.wiretap__panel');
         await expect(panel).toContainText('Which wall style?', { timeout: CLAUDE_TURN_MS });
         // Each key is sent once claude has drawn the screen it answers, so no key is lost to a screen not drawn yet.
         await expect(rows).toContainText(/\d\.\s*Stone/, { timeout: CLAUDE_TURN_MS });
         await page.keyboard.type(TWO_QUESTION_FIRST_KEY);
         // The observation window: a client that hides the panel on a terminal key hides it at once.
         await page.waitForTimeout(PAGE_MS);
         await expect(panel).toBeVisible({ timeout: PAGE_MS });

         await expect(rows).toContainText(/Torch\s*light/, { timeout: CLAUDE_TURN_MS });
         await page.keyboard.press('Enter');
         await expect(rows).toContainText(/Submit\s*answers/, { timeout: CLAUDE_TURN_MS });
         await page.keyboard.press('Enter');
         // The panel empties when claude posts the finish of the question.
         await expect(panel).toHaveCount(0, { timeout: CLAUDE_TURN_MS });
         await expect(rows).toContainText('PICKED', { timeout: CLAUDE_TURN_MS });
      });

   test('limit 3: a terminal Enter on a long call clears the panel in a second page, also after Esc and for a new page',
      async ({ page, browser }) => {
         test.setTimeout(THREE_PAGE_LIMIT_MS);
         const [watcherB, watcherC] = await createWatchers(browser);
         const pages = [];
         // The test's own error; a cleanup error is thrown with it, never in its place.
         let testError = null;
         try {
            // Page B opens first: page A's openTab closes a running terminal, page B's tab does not.
            const pageB = await openWatcher(browser, WATCHER_B);
            pages.push(pageB);
            await launchClaude(page);
            await expect(pageB.locator('#sidebar section.wiretap .wiretap__claude-toolbar'))
               .toBeVisible({ timeout: PAGE_MS });

            const tab = page.locator('#sidebar section.wiretap');
            const rows = tab.locator('.xterm-rows');
            const panelA = tab.locator('.wiretap__panel');
            const panelB = pageB.locator('#sidebar section.wiretap .wiretap__panel');
            await page.locator('#sidebar section.wiretap .xterm-helper-textarea').focus();
            await page.keyboard.type(LONG_CALL_PROMPT);
            await expect(rows).toContainText(/30000/, { timeout: CLAUDE_TURN_MS });
            await page.keyboard.press('Enter');
            await expect(panelB).toContainText('setTimeout', { timeout: CLAUDE_TURN_MS });
            await expect(panelA).toContainText('setTimeout', { timeout: PAGE_MS });
            await expect(rows).toContainText(/Do\s*you\s*want\s*to\s*proceed/, { timeout: CLAUDE_TURN_MS });

            // Enter takes the dialog's first answer, Yes: the command runs for 30 s, so no finish clears the panels.
            await page.keyboard.press('Enter');
            await expect(panelB).toHaveCount(0, { timeout: PAGE_MS });
            await expect(panelA).toHaveCount(0, { timeout: PAGE_MS });
            await page.keyboard.press('Escape');
            await pageB.waitForTimeout(PAGE_MS);
            await expect(panelB).toHaveCount(0, { timeout: PAGE_MS });

            // Page C opens the tab without openTab, which would close the running claude and empty the list for the
            // wrong reason.
            const pageC = await openWatcher(browser, WATCHER_C);
            pages.push(pageC);
            await expect(pageC.locator('#sidebar section.wiretap .wiretap__claude-toolbar'))
               .toBeVisible({ timeout: PAGE_MS });
            await expect(pageC.locator('#sidebar section.wiretap .wiretap__panel'))
               .toHaveCount(0, { timeout: PAGE_MS });
         } catch (error) {
            testError = error;
            throw error;
         } finally {
            try {
               for (const watcherPage of pages) {
                  await watcherPage.context().close();
               }
               // The settle deletes the watcher users; Foundry must have closed their connections first.
               await waitForAgentLogout(page, watcherB);
               await waitForAgentLogout(page, watcherC);
               assertSettled(await settleRegistry(page));
            } catch (error) {
               if (testError !== null) {
                  throw new AggregateError([
                     testError,
                     error,
                  ], 'limit 3: the test and its cleanup failed');
               }
               throw error;
            }
         }
      });
});
