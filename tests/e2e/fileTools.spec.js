import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { login } from './fixtures.js';
import { E2E_MCP_PORT } from './ports.js';
import { startGateSidecar, stopSidecar } from './sidecar.js';
import { assertSettled, settleRegistry, teardownRecorded } from './registry.js';
import { FILE_FIXTURE_FOLDER, installFileFixture } from './fileFixture.js';

/** @type {number} The longest wait inside an already-loaded page or on the loopback sidecar, in milliseconds. */
const POLL_MS = 1000;

/** @type {string} The test folder of the pattern test, as a path relative to the user-data root. */
const PATTERN_FOLDER = 'wiretap-e2e-pattern';

/**
 * @type {string} A name of 35 `a` characters and a `.txt` extension, so Foundry's folder listing returns it:
 * `/(a+)+b/` backtracks over it for far longer than the call's time limit, so only a matcher that can be stopped
 * returns.
 */
const SLOW_NAME = `${'a'.repeat(35)}.txt`;

/**
 * Write the pattern test's file into its own folder beside the file fixture, creating the folder when it is missing.
 * Like the file fixture, it overwrites and never deletes.
 * @param {string} fixtureDir - The file fixture folder on disk.
 * @returns {void}
 */
function installPatternFile(fixtureDir) {
   /** @type {string} The test folder on disk. */
   const dir = path.join(path.dirname(fixtureDir), PATTERN_FOLDER);
   fs.mkdirSync(dir, { recursive: true });
   fs.writeFileSync(path.join(dir, SLOW_NAME), 'Wiretap E2E pattern fixture.\n', 'utf8');
}

/** @type {import('node:child_process').ChildProcess | undefined} The e2e sidecar of this spec file. */
let sidecar;
test.beforeAll(async () => {
   installPatternFile(installFileFixture());
   sidecar = await startGateSidecar();
});
test.afterAll(async () => {
   await stopSidecar(sidecar);
});

/** @type {Client | undefined} The fake MCP client of the running test. */
let client;

/**
 * Call a tool and parse its JSON result, failing the test when the call fails.
 * @param {string} name - The tool name.
 * @param {object} args - The arguments.
 * @returns {Promise<any>} The parsed result.
 */
async function callJson(name, args) {
   const result = await client.callTool({
      name,
      arguments: args,
   });
   expect(result.isError === true, result.content[0].text).toBe(false);
   return JSON.parse(result.content[0].text);
}

test.describe('wiretap file tools', () => {
   test.beforeEach(async ({ page }) => {
      await login(page);
      // A run that died mid-test left its documents recorded; remove them first.
      await teardownRecorded(page);
      await expect
         .poll(() => page.evaluate(() => game.modules.get('wiretap').api.bridge.identified), { timeout: POLL_MS })
         .toBe(true);
      // The MCP session opens after the page registered its scripts, as a real client's does.
      client = new Client({
         name: 'wiretap-e2e',
         version: '0.0.0',
      });
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${E2E_MCP_PORT}/mcp`)));
      await expect
         .poll(async () => (await client.listTools()).tools.map((tool) => tool.name), { timeout: POLL_MS })
         .toEqual(expect.arrayContaining([
            'browse_files',
            'find_files',
         ]));
   });

   test.afterEach(async ({ page }) => {
      await client?.close();
      client = undefined;
      // The file tools create no documents; anything left behind is swept and fails the test.
      assertSettled(await settleRegistry(page));
   });

   test('browse_files lists the fixture folder', async () => {
      /** @type {object} The listing of the fixture folder. */
      const result = await callJson('browse_files', { path: FILE_FIXTURE_FOLDER });
      expect(result).toMatchObject({
         path: FILE_FIXTURE_FOLDER,
         dirs: [
            'maps',
            'tokens',
         ],
         files: [],
      });
   });

   test('browse_files with kind image leaves out notes.txt', async () => {
      /** @type {string} The fixture's tokens folder. */
      const tokens = `${FILE_FIXTURE_FOLDER}/tokens`;
      /** @type {object} The listing of every file kind. */
      const every = await callJson('browse_files', { path: tokens });
      expect(every.files.map(decodeURIComponent).sort()).toEqual([
         'Wiretap E2E Goblin Art.png',
         'notes.txt',
      ]);
      /** @type {object} The listing of images only. */
      const images = await callJson('browse_files', {
         path: tokens,
         kind: 'image',
      });
      expect(images.files.map(decodeURIComponent)).toEqual(['Wiretap E2E Goblin Art.png']);
   });

   test('find_files finds the goblin art by plain name', async () => {
      /** @type {{ files: string[] }} The walk's result. */
      const { files } = await callJson('find_files', {
         path: FILE_FIXTURE_FOLDER,
         name: 'goblin art',
      });
      expect(files).toHaveLength(1);
      expect(decodeURIComponent(files[0])).toBe(`${FILE_FIXTURE_FOLDER}/tokens/Wiretap E2E Goblin Art.png`);
   });

   test('find_files finds the goblin art by /pattern/ through the pattern worker', async () => {
      /** @type {{ files: string[] }} The walk's result. */
      const { files } = await callJson('find_files', {
         path: FILE_FIXTURE_FOLDER,
         name: '/^wiretap e2e goblin art\\.png$/',
      });
      expect(files).toHaveLength(1);
      expect(decodeURIComponent(files[0])).toBe(`${FILE_FIXTURE_FOLDER}/tokens/Wiretap E2E Goblin Art.png`);
   });

   test('returns a path that loads as an image', async ({ page }) => {
      /** @type {{ files: string[] }} The walk's result. */
      const { files } = await callJson('find_files', {
         path: FILE_FIXTURE_FOLDER,
         name: 'goblin art',
      });
      expect(files).toHaveLength(1);
      // The name has spaces, so the path loads only when its encoding is right.
      expect(decodeURIComponent(files[0])).toBe(`${FILE_FIXTURE_FOLDER}/tokens/Wiretap E2E Goblin Art.png`);
      /** @type {{ status: number, type: string }} The page's fetch of the returned path. */
      const loaded = await page.evaluate(async (source) => {
         /** @type {Response} The response to the returned path, resolved as a document image path is. */
         const response = await fetch(source);
         return {
            status: response.status,
            type: response.headers.get('content-type') ?? '',
         };
      }, files[0]);
      expect(loaded.status).toBe(200);
      expect(loaded.type.startsWith('image/'), loaded.type).toBe(true);
   });

   test('find_files stops a slow /pattern/ with cut true while the page stays responsive', async ({ page }) => {
      // Record the folders this page browses, so the test can show that this page is the one that ran the call.
      await page.evaluate(() => {
         /** @type {typeof foundry.applications.apps.FilePicker} The FilePicker class the file tools browse with. */
         const picker = foundry.applications.apps.FilePicker.implementation;
         /** @type {Function} Foundry's browse, which the recorder calls through to. */
         const browse = picker.browse.bind(picker);
         globalThis.wiretapE2eBrowsed = [];
         picker.browse = (source, target, options) => {
            globalThis.wiretapE2eBrowsed.push(target);
            return browse(source, target, options);
         };
      });
      /** @type {boolean} Whether the call has settled. */
      let settled = false;
      /** @type {Promise<any>} The running call. */
      const call = callJson('find_files', {
         path: PATTERN_FOLDER,
         name: '/(a+)+b/',
      }).finally(() => {
         settled = true;
      });
      /** @type {number} How many times the page answered while the call ran. */
      let answers = 0;
      while (!settled) {
         // The GM page runs the call; while its main thread is busy with the pattern it cannot run this check within
         // the wait.
         await page.waitForFunction(() => true, undefined, { timeout: POLL_MS });
         answers += 1;
      }
      /** @type {{ files: string[], cut?: boolean }} The walk's result. */
      const result = await call;
      expect(answers).toBeGreaterThan(0);
      expect(await page.evaluate(() => globalThis.wiretapE2eBrowsed)).toEqual([PATTERN_FOLDER]);
      expect(result.cut).toBe(true);
      expect(result.files).toEqual([]);
   });

   test('measures a walk from the user-data root', async ({}, info) => {
      /** @type {number} When the call started, in milliseconds. */
      const started = performance.now();
      /** @type {{ files: string[], visited: number, cut?: boolean }} The walk's result. */
      const result = await callJson('find_files', {
         path: '',
         name: 'wiretap-no-such-file',
      });
      /** @type {number} How long the call took, in milliseconds; recorded, never asserted. */
      const elapsed = Math.round(performance.now() - started);
      info.annotations.push({
         type: 'find-files-walk',
         description: JSON.stringify({
            visited: result.visited,
            cut: result.cut === true,
            elapsedMs: elapsed,
         }),
      });
      expect(result.visited).toBeLessThanOrEqual(200);
   });
});
