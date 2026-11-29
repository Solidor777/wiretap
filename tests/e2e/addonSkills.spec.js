import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { login } from './fixtures.js';
import { SIDECAR_MCP_PORT } from './ports.js';
import { startSidecar, stopSidecar } from './sidecar.js';
import { recordGateSettings, restoreGateSettings } from './gates.js';
import { assertSettled, settleRegistry, teardownRecorded } from './registry.js';
import { enableFixturePlugin, restoreFixturePlugin } from './pluginFixture.js';
import { FIXTURE_MODULE_ID, fixtureInstallDir, installFixturePlugin } from './pluginFixtureInstall.js';

// Add-on skills on the live world: the fixture module registers a plain and a risky skill, the real client reads them
// from Foundry's module route, and the full-mode sidecar writes the allowed ones to the skill folder and serves them
// through read_skill. The risky skill is held until the GM allows its exact version in the review window.

/** @type {number} The longest wait inside an already-loaded page or on the loopback sidecar, in milliseconds. */
const POLL_MS = 1000;

/** @type {string} The directory of this file (tests/e2e). */
const here = path.dirname(fileURLToPath(import.meta.url));

/** @type {string} The skills directory of the full-mode sidecar's skill folder. */
const skillsDir = path.resolve(here, '..', '..', '.wiretap', `skills-${SIDECAR_MCP_PORT}`, '.claude', 'skills');

/** @type {string} The registered name of the fixture's plain skill. */
const GUIDE_NAME = `${FIXTURE_MODULE_ID}__guide`;

/** @type {string} The registered name of the fixture's risky skill. */
const RISKY_NAME = `${FIXTURE_MODULE_ID}__risky`;

/** @type {import('node:child_process').ChildProcess | undefined} The full-mode sidecar of this spec file. */
let sidecar;
test.beforeAll(async () => {
   sidecar = await startSidecar();
});
test.afterAll(async () => {
   await stopSidecar(sidecar);
});

/** @type {Client | undefined} The fake MCP client of the running test. */
let client;

/**
 * Call `read_skill` and return its first text item.
 * @param {{ name?: string, file?: string }} args - The arguments.
 * @returns {Promise<string>} The text of the result.
 */
async function readSkill(args) {
   const result = await client.callTool({
      name: 'read_skill',
      arguments: args,
   });
   return result.content[0].text;
}

/**
 * List the skill names `read_skill` offers now.
 * @returns {Promise<string[]>} The names, in listing order.
 */
async function skillNames() {
   return JSON.parse(await readSkill({})).skills.map((row) => row[0]);
}

/**
 * Read a file in the skill folder when it exists.
 * @param {string} relative - The path below the skills directory.
 * @returns {string | null} The file's text, or null when it does not exist.
 */
function folderText(relative) {
   /** @type {string} The absolute path. */
   const target = path.join(skillsDir, relative);
   return fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
}

/**
 * Read the fixture module's skill registration outcomes in the page.
 * @param {import('@playwright/test').Page} page - The logged-in GM page.
 * @returns {Promise<{ outcome: object | null, riskyOutcome: object | null }>} The fixture's `skillState`.
 */
function skillState(page) {
   return page.evaluate((id) => game.modules.get(id).api.skillState, FIXTURE_MODULE_ID);
}

/**
 * Wait until the page's bridge has identified with the sidecar.
 * @param {import('@playwright/test').Page} page - The logged-in GM page.
 * @returns {Promise<void>} Resolves once the bridge is identified.
 */
async function waitIdentified(page) {
   await expect
      .poll(() => page.evaluate(() => game.modules.get('wiretap').api.bridge.identified), { timeout: POLL_MS })
      .toBe(true);
}

test.describe('wiretap add-on skills', () => {
   test.beforeEach(async ({ page }) => {
      await login(page);
      // A run that died mid-test left its prior values, module entry and documents recorded; restore them first.
      await restoreGateSettings(page);
      await restoreFixturePlugin(page);
      await teardownRecorded(page);
      await recordGateSettings(page);
      // The test starts with the fixture not allowed and no stored decision, so the page load that enables the
      // fixture shows the startup notice; the record restores the GM's values after the test.
      await page.evaluate(async () => {
         await game.settings.set('wiretap', 'allowedPluginModules', '');
         await game.settings.set('wiretap', 'skillDecisions', []);
      });
      expect(
         await page.evaluate((id) => game.modules.get(id) !== undefined, FIXTURE_MODULE_ID),
         `the Foundry server started before the fixture module was installed at ${fixtureInstallDir()}; restart ` +
            'Foundry once so it finds the module',
      ).toBe(true);
      await enableFixturePlugin(page);
      await waitIdentified(page);
      // The MCP session opens after the page registered its scripts and skills, as a real client's does.
      client = new Client({
         name: 'wiretap-e2e',
         version: '0.0.0',
      });
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${SIDECAR_MCP_PORT}/mcp`)));
   });

   test.afterEach(async ({ page }) => {
      /** @type {Awaited<ReturnType<typeof settleRegistry>> | undefined} What the registry settle found. */
      let settled;
      try {
         await client?.close();
         client = undefined;
         settled = await settleRegistry(page);
         await restoreGateSettings(page);
      } finally {
         await restoreFixturePlugin(page);
      }
      assertSettled(settled);
   });

   test('registers the fixture skill on the GM and delivers only the shipped skill while the module is not allowed',
      async ({ page }) => {
         await expect.poll(() => skillState(page), { timeout: POLL_MS }).toEqual({
            outcome: {
               ok: true,
               name: GUIDE_NAME,
            },
            riskyOutcome: {
               ok: true,
               name: RISKY_NAME,
            },
         });
         await expect.poll(skillNames, { timeout: POLL_MS }).toContain('wiretap');
         await expect.poll(() => fs.existsSync(path.join(skillsDir, 'wiretap', 'SKILL.md')), { timeout: POLL_MS })
            .toBe(true);
         // The shipped skill in the listing does not prove the reloaded page's push has landed: the page's socket from
         // before the reload in `enableFixturePlugin` stays registered until the sidecar handles its disconnect, and
         // the sidecar routes to that endpoint (the first registered of its kind) until then, so an absence check here
         // passes either way. That old endpoint never holds the open module gate, so the guide is listed only once the
         // new endpoint, whose push carries it, is the one routed to with the gate open; closing the gate must then
         // take it out of the listing and the folder.
         await page.evaluate((id) => game.settings.set('wiretap', 'allowedPluginModules', id), FIXTURE_MODULE_ID);
         await expect.poll(skillNames, { timeout: POLL_MS }).toContain(GUIDE_NAME);
         await page.evaluate(() => game.settings.set('wiretap', 'allowedPluginModules', ''));
         await expect.poll(skillNames, { timeout: POLL_MS }).not.toContain(GUIDE_NAME);
         await expect.poll(() => fs.existsSync(path.join(skillsDir, GUIDE_NAME)), { timeout: POLL_MS }).toBe(false);
         expect(await skillNames()).toEqual(['wiretap']);
      });

   test('delivers the fixture skill once the GM allows the module, and recycles it when the GM removes it',
      async ({ page }) => {
         await page.evaluate((id) => game.settings.set('wiretap', 'allowedPluginModules', id), FIXTURE_MODULE_ID);
         await expect.poll(() => folderText(`${GUIDE_NAME}/SKILL.md`), { timeout: POLL_MS })
            .toContain(`name: ${GUIDE_NAME}`);
         expect(folderText(`${GUIDE_NAME}/SKILL.md`)).toContain('WIRETAP-E2E-GUIDE');
         expect(folderText(`${GUIDE_NAME}/references/note.md`)).toBe('WIRETAP-E2E-NOTE\n');
         expect(await readSkill({ name: GUIDE_NAME })).toContain('WIRETAP-E2E-GUIDE');
         expect(await readSkill({
            name: GUIDE_NAME,
            file: 'references/note.md',
         })).toBe('WIRETAP-E2E-NOTE\n');

         await page.evaluate(() => game.settings.set('wiretap', 'allowedPluginModules', ''));
         // The real trash moves the folder to the recycle bin.
         await expect.poll(() => fs.existsSync(path.join(skillsDir, GUIDE_NAME)), { timeout: POLL_MS }).toBe(false);
         await expect.poll(skillNames, { timeout: POLL_MS }).not.toContain(GUIDE_NAME);
      });

   test('holds the risky fixture skill until the GM allows it in the review window, and holds it again once it changes',
      async ({ page }) => {
         try {
            expect(await page.evaluate(() => game.settings.get('wiretap', 'skillDecisions'))).toEqual([]);
            expect(await page.evaluate(() => game.settings.menus.get('wiretap.skillReview')?.restricted)).toBe(true);
            /** @type {import('@playwright/test').Locator} The startup notice of the held skill. */
            const notice = page.locator('#notifications li.notification', {
               hasText: 'Click this notice to review it.',
            });
            await expect(notice).toBeVisible({ timeout: POLL_MS });

            await page.evaluate((id) => game.settings.set('wiretap', 'allowedPluginModules', id), FIXTURE_MODULE_ID);
            // Once the plain skill is on disk the folder has caught up with the gate; the risky one is still held.
            await expect.poll(() => fs.existsSync(path.join(skillsDir, GUIDE_NAME, 'SKILL.md')), { timeout: POLL_MS })
               .toBe(true);
            expect(fs.existsSync(path.join(skillsDir, RISKY_NAME))).toBe(false);
            expect(await skillNames()).not.toContain(RISKY_NAME);

            await notice.click();
            /** @type {import('@playwright/test').Locator} The review window's row of the risky skill. */
            const row = page.locator(`[data-skill="${RISKY_NAME}"]`);
            await expect(row).toBeVisible({ timeout: POLL_MS });
            await expect(row).toContainText('Pre-approves tools, so the agent can use them without asking', {
               timeout: POLL_MS,
            });
            await expect(row).toContainText('allowed-tools: Read', { timeout: POLL_MS });
            await row.getByRole('button', { name: 'Allow' }).click();

            await expect.poll(() => folderText(`${RISKY_NAME}/SKILL.md`), { timeout: POLL_MS })
               .toContain('WIRETAP-E2E-RISKY');
            await expect.poll(skillNames, { timeout: POLL_MS }).toContain(RISKY_NAME);
            /** @type {object[]} The decisions the review window stored. */
            const decisions = await page.evaluate(() => game.settings.get('wiretap', 'skillDecisions'));
            expect(decisions).toEqual([
               {
                  name: RISKY_NAME,
                  sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
                  decision: 'allow',
               },
            ]);

            fs.appendFileSync(
               path.join(fixtureInstallDir(), 'skills', 'risky', 'SKILL.md'),
               'WIRETAP-E2E-RISKY-CHANGED\n',
            );
            await page.reload();
            await page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60_000 });
            await waitIdentified(page);
            // The reloaded client counts the changed skill as waiting again and announces it.
            await expect(notice).toBeVisible({ timeout: POLL_MS });
            await expect.poll(async () => (await skillState(page)).riskyOutcome?.ok, { timeout: POLL_MS }).toBe(true);
            // Allowing the new version writes it, which shows the sidecar holds the changed skill's push.
            await notice.click();
            await expect(row).toContainText('Changed since your choice; waiting for your choice', { timeout: POLL_MS });
            await row.getByRole('button', { name: 'Allow' }).click();
            await expect.poll(() => folderText(`${RISKY_NAME}/SKILL.md`), { timeout: POLL_MS })
               .toContain('WIRETAP-E2E-RISKY-CHANGED');
            /** @type {object[]} The decisions stored once the GM allowed the changed version. */
            const changedDecisions = await page.evaluate(() => game.settings.get('wiretap', 'skillDecisions'));
            expect(changedDecisions).toEqual([
               {
                  name: RISKY_NAME,
                  sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
                  decision: 'allow',
               },
            ]);
            expect(changedDecisions[0].sha256).not.toBe(decisions[0].sha256);

            // Back to the allow of the earlier version: the sidecar holds the changed skill, so only a match on the
            // hash, not the name alone, recycles its folder and drops it from the listing.
            await page.evaluate((stored) => game.settings.set('wiretap', 'skillDecisions', stored), decisions);
            await expect.poll(() => fs.existsSync(path.join(skillsDir, RISKY_NAME)), { timeout: POLL_MS }).toBe(false);
            await expect.poll(skillNames, { timeout: POLL_MS }).not.toContain(RISKY_NAME);
            expect(fs.existsSync(path.join(skillsDir, GUIDE_NAME, 'SKILL.md'))).toBe(true);
         } finally {
            installFixturePlugin();
         }
      });
});
