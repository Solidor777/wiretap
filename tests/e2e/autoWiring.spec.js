import { test } from './settledTest.js';
import { openTab } from './fixtures.js';
import {
   CLAUDE_COMMAND,
   awaitClaudeConnected,
   claudeInstalled,
   observedRequests,
} from './launchedClaude.js';
import { startWiringSidecar, stopSidecar } from './sidecar.js';

/**
 * @type {string} The command the Launch button runs, with no prompt typed. The settings file (relative to the repo root,
 * the terminal folder `openTab` sets) turns Remote Control off: a user setting that connects it at startup would leave
 * an offline session in the claude.ai session list after every run.
 */
const LAUNCH_COMMAND = `${CLAUDE_COMMAND} --settings tests/e2e/claudeSettings.json`;

/** @type {number} The limit of the test, in milliseconds: the world login plus the connect wait, and time to report. */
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

test.describe('auto wiring of a claude launched from the tab', () => {
   test.skip(!installed, `the \`${CLAUDE_COMMAND}\` command is not on the PATH, so the wiring cannot be tested`);

   test('a claude launched from the tab initializes and asks for the tool list', async ({ page }) => {
      test.setTimeout(TEST_LIMIT_MS);
      await openTab(page, LAUNCH_COMMAND);
      /** @type {number} The requests seen before the launch; they belong to other clients on this machine. */
      const before = (await observedRequests()).length;
      try {
         await page.locator('#sidebar section.wiretap button.wiretap__toggle').click();
         await awaitClaudeConnected(page, before);
      } finally {
         await page.evaluate(() => game.modules.get('wiretap')?.api?._probe?.terminal?.close());
      }
   });
});
