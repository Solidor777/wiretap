import path from 'node:path';
import { test, expect } from './settledTest.js';
import { openTab } from './fixtures.js';
import { e2eDataFolder, startSidecar, stopSidecar } from './sidecar.js';

// A command with nested quotes. node-pty's Windows array-arg escaping used to mangle this (the setInterval
// keep-alive was dropped, so it printed once then exited). With resolveSpawn returning a verbatim string the
// command runs intact. It also prints the folder it runs in. This spec needs a live PTY runtime — see the note in
// toolbar.spec.js.
const QUOTED_CMD =
   'node -e "process.stdout.write(\'QUOTED-OK \' + process.cwd() + \';\\r\\n\'); '
   + 'setInterval(() => process.stdout.write(\'.\'), 300)"';

// Each spec file runs against its own fresh sidecar so cumulative PTY kill/respawn churn stays bounded.
let sidecar;
test.beforeAll(async () => {
   sidecar = await startSidecar();
});
test.afterAll(async () => {
   await stopSidecar(sidecar);
});

test.describe('wiretap command spawn', () => {
   test.afterEach(async ({ page }) => {
      await page.evaluate(() => game.modules.get('wiretap')?.api?._probe?.terminal?.close());
   });

   test('launches a command containing quotes whole, in the workspace when no folder is set', async ({ page }) => {
      await openTab(page, QUOTED_CMD, '');
      await page.locator('#sidebar section.wiretap button.wiretap__toggle').click();
      const rows = page.locator('#sidebar section.wiretap .xterm-rows');
      await expect(rows).toContainText('QUOTED-OK', { timeout: 15_000 });
      // The terminal is narrow, so the folder wraps over several rows; the comparison ignores white space.
      await expect
         .poll(async () => (await rows.textContent()).replace(/\s/g, ''), { timeout: 1000 })
         .toContain(`QUOTED-OK${path.join(e2eDataFolder(), 'workspace').replace(/\s/g, '')};`);
      // The keep-alive survived (the bug made it exit right after printing): still running a few seconds on.
      await page.waitForTimeout(3_000);
      const running = await page.evaluate(() => game.modules.get('wiretap').api._probe.terminal.running());
      expect(running).toBe(true);
   });
});
