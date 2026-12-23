/**
 * Every built-in Wiretap MCP tool, called once on the live world through the hidden agent browser, with no human GM tab
 * open, so each call can only run in the agent browser. Each result is checked for success, for a field that shows the
 * tool did its job, and for its text size in UTF-8 bytes against a budget of `shared/budgets.js`; a call on one
 * document takes the one-document budget, which is tighter than the one its tool declares for a whole call. The
 * listed tool names must equal the matrix's names, so a tool added and left out fails the test and is named. Backups
 * go to a folder this spec owns under `test/tmp/`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from './settledTest.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { getBudget } from '../../shared/budgets.js';
import { GATES } from '../../shared/gates.js';
import { WRITE_PERMISSIONS } from '../../shared/writePermissions.js';
import { INSPECT_TEXT_MAX_BYTES } from '../../src/bridge/scripts/inspectDefinitions.js';
import { VIEW_TEXT_MAX_BYTES } from '../../src/bridge/scripts/viewDefinitions.js';
import { createAgentUser, readObservation, waitForAgentLogout } from './agentUser.js';
import { createBuildScene, GOBLIN_NAME } from './buildScenes.js';
import { FILE_FIXTURE_FOLDER, installFileFixture } from './fileFixture.js';
import { login } from './fixtures.js';
import { recordGateSettings, restoreGateSettings, setPermissions } from './gates.js';
import { e2eLog } from './log.js';
import { E2E_MCP_PORT } from './ports.js';
import { E2E_PREFIX, assertSettled, recordDocument, settleRegistry } from './registry.js';
import { startAgentSidecar, stopSidecar } from './sidecar.js';
import { createArguments, firstSubtype, idOf, patch } from './writeHelpers.js';

// The tests share documents made in `beforeAll`, which a settle after each test would delete.
test.use({ settleScope: 'file' });

/** @type {number} The longest wait inside an already-loaded page or on the loopback sidecar, in milliseconds. */
const POLL_MS = 1000;

/**
 * @type {number} The longest wait for the agent to become ready: a process start (the sidecar launches a browser that
 * logs in to Foundry and loads the world), exempt from the in-page wait rule.
 */
const AGENT_READY_MS = 90_000;

/** @type {number} The time between two looks at whether the agent is ready, in milliseconds. */
const AGENT_READY_STEP_MS = 1000;

/** @type {number} The limit of the setup and teardown hooks, which start processes and log in, in milliseconds. */
const HOOK_LIMIT_MS = 180_000;

/**
 * @type {number} The time between two looks at whether the GM's human endpoint is gone, in milliseconds. A closed
 * page's WebSocket closes with it, so the drop takes tens of milliseconds; one slower than `POLL_MS` is a defect.
 */
const DROP_STEP_MS = 100;

/** @type {string} The `createdBy` value of every document this spec records. */
const CREATED_BY = 'agentTools.spec';

/** @type {string} The image every placed tile uses: a 1 x 1 PNG written by `installFileFixture`. */
const TILE_SRC = FILE_FIXTURE_FOLDER + '/maps/deep/Wiretap E2E Map.png';

/** @type {string} The name the saved script takes (`agent__` plus this). */
const SCRIPT_NAME = 'e2e_matrix';

/** @type {{ x: number, y: number }} A point inside the build scene's walled room, where the goblins are spread. */
const ROOM_POINT = {
   x: 1050,
   y: 1050,
};

/** @type {string} The macro's return expression; the macro's value is its result. */
const MACRO_COMMAND = 'return 2 + 3;';

/**
 * @type {string} The scratch folder of the Backup folder setting, unique per run under the gitignored `test/tmp/`;
 * every backup file this spec makes is written here and moved to the recycle bin by `delete_backup`.
 */
const BACKUP_DIR = path.join(
   path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'),
   'test',
   'tmp',
   'e2e-agent-tools-' + Date.now() + '-' + process.pid,
);

/** @type {string[]} The gates this spec opens; the gate record restores them. */
const OPEN_GATES = [
   'allowMacroExecution',
   'allowAgentScripts',
   'allowPackDeletion',
];

/**
 * @typedef {object} MatrixState
 * @property {string} actorType - The Actor subtype the created actor uses.
 * @property {string} actorName - The agent-created actor's current name.
 * @property {string} actorUuid - The uuid of the actor `create_documents` made.
 * @property {string} journalUuid - The uuid of the JournalEntry `batch` made.
 * @property {string} packId - The id of the pack `create_pack` made.
 * @property {string} tableUuid - The uuid of the RollTable the setup made.
 * @property {string} macroUuid - The uuid of the Macro the setup made.
 * @property {import('./buildScenes.js').BuildScene} scene - The build scene, its levels and its goblin Actor.
 * @property {string[]} tokenIds - The ids of the tokens `place_tokens` made.
 * @property {string} statusId - The id of the first status effect the world's system offers.
 * @property {string} backupFile - The name of the file `backup_documents` wrote.
 * @property {string} handle - The handle `read_handle` reads.
 */

/**
 * @callback CallRaw
 * @param {string} name - The tool name.
 * @param {object} args - The tool arguments.
 * @returns {Promise<{ isError: boolean, text: string, images: number }>} Whether the call failed, its first text item
 * and its number of PNG images.
 */

/**
 * @typedef {object} ToolCase
 * @property {string} name - The tool name.
 * @property {string} budget - The name of the `BUDGETS` entry that bounds the result's text, or `'VIEW'` or
 * `'INSPECT'` for the `view_scene` or `inspect_element` text bound its definition holds.
 * @property {(state: MatrixState, callRaw: CallRaw) => object | Promise<object>} args - Build the call's arguments.
 * @property {(text: string, state: MatrixState, images: number) => void} verify - Check that the result's text and
 * number of PNG images show the tool did its job.
 * @property {(text: string, state: MatrixState, record: RecordAfter) => Promise<void>} [after] - Run once the call
 * returned: keep what the call made in the state and record the documents it created.
 */

/**
 * @callback RecordAfter
 * @param {Array<{ documentName: string, id: string, uuid: string }>} entries - Documents to put on the running list.
 * @returns {Promise<void>} Resolves once a GM page recorded them and closed, and no human endpoint is registered.
 */

/** @type {import('node:child_process').ChildProcess | undefined} The e2e agent sidecar of this spec file. */
let sidecar;

/** @type {Client | undefined} The MCP session every test of this file calls through. */
let client;

/** @type {string} The id of the GM user the GM pages log in as. */
let gmUserId;

/** @type {string} The id of the Assistant user the agent browser logs in as. */
let agentUserId;

/** @type {MatrixState} What the calls share, filled by the setup and by earlier calls. */
const state = {};

/** @type {Array<{ name: string, bytes: number, limit: number }>} The measured size of each tool's result. */
const measured = [];

/**
 * Open a GM page in a context of its own and log in. While the e2e sidecar runs, the page's Wiretap client connects to
 * it and registers a human endpoint of the GM.
 * @param {import('@playwright/test').Browser} browser - The test browser.
 * @returns {Promise<import('@playwright/test').Page>} The logged-in GM page; closing its context closes it.
 */
async function openGmPage(browser) {
   /** @type {import('@playwright/test').BrowserContext} The GM page's own context. */
   const context = await browser.newContext();
   /** @type {import('@playwright/test').Page} The GM page. */
   const page = await context.newPage();
   await login(page);
   return page;
}

/**
 * Close a GM page and its context.
 * @param {import('@playwright/test').Page} page - A page opened by `openGmPage`; its context is closed with it.
 * @returns {Promise<void>} Resolves once the context is closed.
 */
async function closeGmPage(page) {
   await page.context().close();
}

/**
 * Wait until an open GM page has registered the GM's human endpoint, so the drop checked after its close is real.
 * @returns {Promise<void>} Resolves once the GM has a human endpoint; rejects after `POLL_MS`.
 */
async function expectHumanEndpoint() {
   await expect
      .poll(async () => (await readObservation([gmUserId])).human, { timeout: POLL_MS })
      .toEqual([gmUserId]);
}

/**
 * Wait until the sidecar has dropped every human endpoint of the GM, as it must once every GM page is closed.
 * @returns {Promise<void>} Resolves once the GM has no human endpoint; rejects after `POLL_MS`.
 */
async function expectNoHumanEndpoint() {
   await expect
      .poll(async () => (await readObservation([gmUserId])).human, {
         timeout: POLL_MS,
         intervals: [DROP_STEP_MS],
      })
      .toEqual([]);
}

/**
 * Set gates on a GM page and wait until each reads open there; the gate record restores them.
 * @param {import('@playwright/test').Page} page - The logged-in GM page.
 * @param {string[]} names - The gate setting names, from `GATES`.
 * @returns {Promise<void>} Resolves once every gate reads open in the page.
 */
async function openGates(page, names) {
   for (const name of names) {
      expect(Object.hasOwn(GATES, name), name + ' is a gate').toBe(true);
      await page.evaluate((gate) => game.settings.set('wiretap', gate, true), name);
      await expect
         .poll(() => page.evaluate((gate) => game.settings.get('wiretap', gate), name), { timeout: POLL_MS })
         .toBe(true);
   }
}

/**
 * Create and record the documents the calls need that no tool of the matrix makes: the macro `execute_macro` runs and
 * the roll table `draw_table` draws from.
 * @param {import('@playwright/test').Page} page - The logged-in GM page.
 * @returns {Promise<void>} Resolves once both are created and recorded; their uuids are in the state.
 */
async function createFixtures(page) {
   /** @type {string} The id Foundry gave the new macro. */
   const macroId = await page.evaluate(
      async (data) => (await Macro.create(data)).id,
      {
         name: E2E_PREFIX + 'Agent Macro',
         type: 'script',
         command: MACRO_COMMAND,
      },
   );
   state.macroUuid = 'Macro.' + macroId;
   await recordDocument(page, {
      documentName: 'Macro',
      id: macroId,
      uuid: state.macroUuid,
      createdBy: CREATED_BY,
   });
   /** @type {string} The id Foundry gave the new roll table. */
   const tableId = await page.evaluate(
      async (name) => (await RollTable.create({
         name,
         formula: '1d2',
         replacement: true,
         results: [
            1,
            2,
         ].map((face) => ({
            type: CONST.TABLE_RESULT_TYPES.TEXT,
            name: 'Result ' + face,
            description: '<p>Text ' + face + '</p>',
            range: [
               face,
               face,
            ],
         })),
      })).id,
      E2E_PREFIX + 'Agent Table',
   );
   state.tableUuid = 'RollTable.' + tableId;
   await recordDocument(page, {
      documentName: 'RollTable',
      id: tableId,
      uuid: state.tableUuid,
      createdBy: CREATED_BY,
   });
}

/**
 * Call a tool and return its first text item and its number of PNG images.
 * @param {string} name - The tool name.
 * @param {object} args - The arguments.
 * @returns {Promise<{ isError: boolean, text: string, images: number }>} Whether the call failed, its text and its
 * number of PNG images.
 */
async function callRaw(name, args) {
   /**
    * @type {{ isError?: boolean, content: Array<{ type: string, text?: string, mimeType?: string }> }} What the MCP
    * session answered, its text and image items in order.
    */
   const result = await client.callTool({
      name,
      arguments: args,
   });
   return {
      isError: result.isError === true,
      text: result.content.find((item) => item.type === 'text').text,
      images: result.content.filter((item) => item.type === 'image' && item.mimeType === 'image/png').length,
   };
}

/**
 * Measure a text as the budgets count it.
 * @param {string} text - A tool result's text.
 * @returns {number} Its byte length.
 */
function bytesOf(text) {
   return new TextEncoder().encode(text).length;
}

/**
 * Close the GM page that records documents after a call, and confirm no human endpoint of the GM is left, so the next
 * call can only run in the agent browser.
 * @param {import('@playwright/test').Browser} browser - The test browser.
 * @param {Array<{ documentName: string, id: string, uuid: string }>} entries - The documents to record.
 * @returns {Promise<void>} Resolves once the documents are recorded and the GM has no human endpoint.
 */
async function recordWithGmPage(browser, entries) {
   /** @type {import('@playwright/test').Page} The GM page that records the documents. */
   const page = await openGmPage(browser);
   try {
      await expectHumanEndpoint();
      for (const entry of entries) {
         await recordDocument(page, {
            ...entry,
            createdBy: CREATED_BY,
         });
      }
   } finally {
      await closeGmPage(page);
   }
   await expectNoHumanEndpoint();
}

/**
 * Build the tool names the matrix covers, in call order.
 * @param {ToolCase[]} cases - The matrix.
 * @returns {string[]} The tool names in call order.
 */
function namesOf(cases) {
   return cases.map((entry) => entry.name);
}

/**
 * The limit of a case's result text.
 * @param {ToolCase} entry - The matrix entry.
 * @returns {number} The bound in UTF-8 bytes, from `BUDGETS` or the `view_scene` definition.
 */
function limitOf(entry) {
   if (entry.budget === 'INSPECT') {
      return INSPECT_TEXT_MAX_BYTES;
   }
   return entry.budget === 'VIEW' ? VIEW_TEXT_MAX_BYTES : getBudget(entry.budget).value;
}

/** @type {ToolCase[]} The 33 built-in tools, in the order they are called; each is called once. */
const MATRIX = [
   {
      name: 'list_document_types',
      budget: 'DOCUMENT_TYPES_MAX_BYTES',
      args: () => ({}),
      verify: (text) => {
         expect(JSON.parse(text).world).toEqual(expect.arrayContaining([
            'Actor',
            'JournalEntry',
         ]));
      },
   },
   {
      name: 'describe_schema',
      budget: 'DESCRIBE_SCHEMA_MAX_BYTES',
      args: (s) => ({
         documentName: 'Actor',
         subtype: s.actorType,
      }),
      verify: (text, s) => {
         expect(JSON.parse(text)).toMatchObject({
            documentName: 'Actor',
            subtype: s.actorType,
         });
      },
   },
   {
      name: 'create_documents',
      budget: 'ACK_MAX_BYTES',
      args: (s) => createArguments('Actor', [{
         name: s.actorName,
         type: s.actorType,
      }]),
      verify: (text) => {
         expect(JSON.parse(text)[0].uuid).toMatch(/^Actor\./);
      },
      after: async (text, s, record) => {
         s.actorUuid = JSON.parse(text)[0].uuid;
         await record([{
            documentName: 'Actor',
            id: idOf(s.actorUuid),
            uuid: s.actorUuid,
         }]);
      },
   },
   {
      name: 'get_document',
      budget: 'COMPACT_VIEW_MAX_BYTES',
      args: (s) => ({ uuid: s.actorUuid }),
      verify: (text, s) => {
         expect(JSON.parse(text)).toMatchObject({
            uuid: s.actorUuid,
            name: s.actorName,
         });
      },
   },
   {
      name: 'search_documents',
      budget: 'SEARCH_PAGE_MAX_BYTES',
      args: (s) => ({
         documentName: 'Actor',
         query: s.actorName,
      }),
      verify: (text, s) => {
         expect(JSON.parse(text).rows.map((row) => row[0])).toContain(s.actorUuid);
      },
   },
   {
      name: 'update_documents',
      budget: 'ACK_MAX_BYTES',
      args: (s) => ({ updates: [patch(s.actorUuid, 'name', s.actorName + ' Updated')] }),
      verify: (text, s) => {
         expect(JSON.parse(text)).toEqual([
            {
               uuid: s.actorUuid,
               changed: ['name'],
            },
         ]);
      },
      after: async (text, s) => {
         s.actorName += ' Updated';
      },
   },
   {
      name: 'replace_document',
      budget: 'ACK_MAX_BYTES',
      args: (s) => ({
         uuid: s.actorUuid,
         data: JSON.stringify({
            name: s.actorName,
            type: s.actorType,
         }),
      }),
      verify: (text, s) => {
         expect(JSON.parse(text)).toMatchObject({ uuid: s.actorUuid });
      },
   },
   {
      name: 'batch',
      budget: 'ACK_BATCH_MAX_BYTES',
      args: (s) => ({
         creates: [{
            documentName: 'JournalEntry',
            data: JSON.stringify({ name: E2E_PREFIX + 'Agent Journal' }),
         }],
         updates: [patch(s.actorUuid, 'name', s.actorName)],
      }),
      verify: (text, s) => {
         expect(JSON.parse(text)).toMatchObject({
            created: [{ name: E2E_PREFIX + 'Agent Journal' }],
            updated: [{ uuid: s.actorUuid }],
         });
      },
      after: async (text, s, record) => {
         s.journalUuid = JSON.parse(text).created[0].uuid;
         await record([{
            documentName: 'JournalEntry',
            id: idOf(s.journalUuid),
            uuid: s.journalUuid,
         }]);
      },
   },
   {
      name: 'delete_documents',
      budget: 'ACK_MAX_BYTES',
      args: (s) => ({ uuids: [s.journalUuid] }),
      verify: (text, s) => {
         expect(JSON.parse(text)[0].uuid).toBe(s.journalUuid);
      },
   },
   {
      name: 'update_matching',
      budget: 'ACK_BATCH_MAX_BYTES',
      args: (s) => ({
         documentName: 'Actor',
         query: s.actorName,
         changes: [{
            path: 'flags.world.price',
            value: '5',
         }],
      }),
      verify: (text, s) => {
         expect(JSON.parse(text)).toMatchObject({
            changed: 1,
            failed: 0,
            rows: [{ uuid: s.actorUuid }],
         });
      },
   },
   {
      name: 'open_sheet',
      budget: 'SHEET_RESULT_MAX_BYTES',
      args: (s) => ({ uuid: s.actorUuid }),
      verify: (text) => {
         expect(JSON.parse(text).ok).toBe(true);
      },
   },
   {
      name: 'close_sheet',
      budget: 'SHEET_RESULT_MAX_BYTES',
      args: (s) => ({ uuid: s.actorUuid }),
      verify: (text) => {
         expect(JSON.parse(text)).toEqual({
            ok: true,
            closed: true,
         });
      },
   },
   {
      name: 'roll',
      budget: 'ROLL_RESULT_MAX_BYTES',
      args: () => ({ formula: '2d6+3' }),
      verify: (text) => {
         expect(JSON.parse(text)).toMatchObject({ formula: '2d6 + 3' });
         expect(JSON.parse(text).total).toBeGreaterThanOrEqual(5);
      },
   },
   {
      name: 'draw_table',
      budget: 'DRAW_RESULT_MAX_BYTES',
      args: (s) => ({ uuid: s.tableUuid }),
      verify: (text) => {
         expect(JSON.parse(text).count).toBe(1);
      },
   },
   {
      name: 'execute_macro',
      budget: 'RESULT_HARD_CAP_MAX_BYTES',
      args: (s) => ({ uuid: s.macroUuid }),
      verify: (text) => {
         expect(JSON.parse(text)).toEqual({
            type: 'script',
            value: 5,
         });
      },
   },
   {
      name: 'create_pack',
      budget: 'ACK_MAX_BYTES',
      args: () => ({
         label: E2E_PREFIX + 'Agent Pack ' + Date.now(),
         type: 'JournalEntry',
      }),
      verify: (text) => {
         expect(JSON.parse(text).id).toMatch(/^world\./);
      },
      after: async (text, s, record) => {
         s.packId = JSON.parse(text).id;
         await record([{
            documentName: 'Compendium',
            id: s.packId,
            uuid: 'Compendium.' + s.packId,
         }]);
      },
   },
   {
      name: 'delete_pack',
      budget: 'ACK_MAX_BYTES',
      args: (s) => ({ id: s.packId }),
      verify: (text, s) => {
         expect(JSON.parse(text)).toEqual({
            id: s.packId,
            deleted: true,
         });
      },
   },
   {
      name: 'browse_files',
      budget: 'SEARCH_PAGE_MAX_BYTES',
      args: () => ({ path: FILE_FIXTURE_FOLDER }),
      verify: (text) => {
         expect(JSON.parse(text).dirs).toEqual([
            'maps',
            'tokens',
         ]);
      },
   },
   {
      name: 'find_files',
      budget: 'SEARCH_PAGE_MAX_BYTES',
      args: () => ({
         path: FILE_FIXTURE_FOLDER,
         name: 'goblin art',
      }),
      verify: (text) => {
         expect(JSON.parse(text).files).toHaveLength(1);
      },
   },
   {
      name: 'view_scene',
      budget: 'VIEW',
      args: (s) => ({
         scene: s.scene.sceneId,
         level: s.scene.ground,
      }),
      verify: (text, s, images) => {
         expect(JSON.parse(text).scene).toBe(s.scene.sceneId);
         expect(images).toBe(1);
      },
   },
   {
      name: 'inspect_element',
      budget: 'INSPECT',
      args: () => ({
         selector: 'body',
         picture: true,
      }),
      verify: (text, s, images) => {
         expect(JSON.parse(text).picture.method).toBe('exact');
         expect(images).toBe(1);
      },
   },
   {
      name: 'reset_fog',
      budget: 'ACK_MAX_BYTES',
      args: (s) => ({ scene: s.scene.sceneId }),
      verify: (text, s) => {
         expect(JSON.parse(text)).toEqual({
            uuid: 'Scene.' + s.scene.sceneId,
            reset: true,
         });
      },
   },
   {
      name: 'place_tokens',
      budget: 'ACK_BATCH_MAX_BYTES',
      args: (s) => ({
         scene: s.scene.sceneId,
         level: s.scene.ground,
         groups: [{
            actor: s.scene.actorUuid,
            count: 2,
            at: ROOM_POINT,
            name: GOBLIN_NAME + ' {n}',
         }],
      }),
      verify: (text) => {
         expect(JSON.parse(text).groups[0].placed).toBe(2);
      },
      after: async (text, s) => {
         s.tokenIds = JSON.parse(text).groups[0].tokens.map((token) => token.id);
      },
   },
   {
      name: 'edit_tokens',
      budget: 'ACK_BATCH_MAX_BYTES',
      args: (s) => ({
         scene: s.scene.sceneId,
         level: s.scene.ground,
         tokens: s.tokenIds,
         hidden: true,
      }),
      verify: (text) => {
         expect(JSON.parse(text).changed).toBe(2);
      },
   },
   {
      name: 'edit_conditions',
      budget: 'ACK_BATCH_MAX_BYTES',
      args: (s) => ({
         actors: [`Scene.${s.scene.sceneId}.Token.${s.tokenIds[0]}`],
         conditions: { on: [s.statusId] },
      }),
      verify: (text) => {
         expect(JSON.parse(text).changed).toBe(1);
      },
   },
   {
      name: 'place_tiles',
      budget: 'ACK_BATCH_MAX_BYTES',
      args: (s) => ({
         scene: s.scene.sceneId,
         level: s.scene.ground,
         tiles: [{
            src: TILE_SRC,
            at: ROOM_POINT,
            spaces: 1,
         }],
      }),
      verify: (text) => {
         expect(JSON.parse(text).tiles).toHaveLength(1);
      },
   },
   {
      name: 'backup_documents',
      budget: 'BACKUP_RESULT_MAX_BYTES',
      args: (s) => ({ uuids: [s.actorUuid] }),
      verify: (text) => {
         expect(JSON.parse(text)).toMatchObject({
            folder: 'setting',
            documents: 1,
         });
      },
      after: async (text, s) => {
         s.backupFile = JSON.parse(text).file;
      },
   },
   {
      name: 'list_backups',
      budget: 'BACKUP_LIST_MAX_BYTES',
      args: () => ({}),
      verify: (text, s) => {
         expect(JSON.parse(text).rows[0][0]).toBe(s.backupFile);
      },
   },
   {
      name: 'restore_backup',
      budget: 'RESTORE_RESULT_MAX_BYTES',
      args: (s) => ({ file: s.backupFile }),
      verify: (text) => {
         expect(JSON.parse(text)).toMatchObject({
            replaced: 1,
            failed: 0,
         });
      },
   },
   {
      name: 'delete_backup',
      budget: 'BACKUP_DELETE_MAX_BYTES',
      args: (s) => ({ file: s.backupFile }),
      verify: (text, s) => {
         expect(JSON.parse(text)).toEqual({
            file: s.backupFile,
            trashed: true,
         });
      },
   },
   {
      name: 'save_script',
      budget: 'ACK_MAX_BYTES',
      args: () => ({
         name: SCRIPT_NAME,
         description: 'Echo a text.',
         inputSchema: {
            type: 'object',
            properties: {
               text: {
                  type: 'string',
                  maxLength: 64,
               },
            },
            required: ['text'],
            additionalProperties: false,
         },
         code: 'return { echo: args.text };',
         requires: 'api',
         mutates: false,
      }),
      verify: (text) => {
         expect(JSON.parse(text)).toEqual({
            ok: true,
            name: 'agent__' + SCRIPT_NAME,
            version: 1,
         });
      },
   },
   {
      name: 'disable_script',
      budget: 'ACK_MAX_BYTES',
      args: () => ({ name: SCRIPT_NAME }),
      verify: (text) => {
         expect(JSON.parse(text).ok).toBe(true);
      },
   },
   {
      name: 'read_handle',
      budget: 'RESULT_HARD_CAP_DEFAULT_BYTES',
      args: async (s, call) => {
         // A full export over the window is stored behind a handle; the call below only makes that handle.
         s.handle = JSON.parse((await call('get_document', {
            uuid: s.actorUuid,
            mode: 'full',
            maxBytes: 128,
         })).text).handle;
         return {
            handle: s.handle,
            paths: ['name'],
         };
      },
      verify: (text, s) => {
         expect(text).toContain(s.actorName);
      },
   },
   {
      name: 'read_skill',
      budget: 'RESULT_HARD_CAP_DEFAULT_BYTES',
      args: () => ({}),
      verify: (text) => {
         expect(JSON.parse(text).skills.map((row) => row[0])).toContain('wiretap');
      },
   },
];

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
   test.setTimeout(HOOK_LIMIT_MS);
   installFileFixture();
   fs.mkdirSync(BACKUP_DIR, { recursive: true });
   /** @type {import('@playwright/test').Page} The GM page that prepares the world; closed before the agent starts. */
   const page = await openGmPage(browser);
   try {
      // A run that died mid-spec left its prior values and documents recorded; restore them before recording new ones.
      await restoreGateSettings(page);
      assertSettled(await settleRegistry(page));
      await recordGateSettings(page);
      gmUserId = await page.evaluate(() => game.user.id);
      state.actorType = await firstSubtype(page, 'Actor');
      state.actorName = E2E_PREFIX + 'Agent Matrix Actor';
      agentUserId = await createAgentUser(page);
      // Every permission allows and the gates the calls need are open, so no call waits for an approval no one
      // answers; the Backup folder setting names the folder this spec owns.
      await setPermissions(page, Object.keys(WRITE_PERMISSIONS), 'allow');
      await openGates(page, OPEN_GATES);
      await page.evaluate((dir) => game.settings.set('wiretap', 'backupFolder', dir), BACKUP_DIR);
      state.scene = await createBuildScene(page);
      state.statusId = await page.evaluate(() => CONFIG.statusEffects[0].id);
      await createFixtures(page);
   } finally {
      await closeGmPage(page);
   }
   sidecar = await startAgentSidecar();
   await expect
      .poll(async () => (await readObservation([agentUserId])).agent, {
         timeout: AGENT_READY_MS,
         intervals: [AGENT_READY_STEP_MS],
      })
      .toEqual([agentUserId]);
   client = new Client(
      {
         name: 'wiretap-e2e',
         version: '0.0.0',
      },
      { capabilities: {} },
   );
   await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:' + E2E_MCP_PORT + '/mcp')));
   await expect
      .poll(async () => (await client.listTools()).tools.map((tool) => tool.name), { timeout: POLL_MS })
      .toEqual(expect.arrayContaining(namesOf(MATRIX)));
});

test.afterAll(async ({ browser }) => {
   test.setTimeout(HOOK_LIMIT_MS);
   e2eLog('tool result bytes / limit');
   for (const row of measured) {
      e2eLog(row.name.padEnd(20) + String(row.bytes).padStart(6) + ' /' + String(row.limit).padStart(7));
   }
   /** @type {Awaited<ReturnType<typeof settleRegistry>> | undefined} What the registry settle found. */
   let settled;
   try {
      await client?.close();
      // The stop returns once the agent browser's processes have ended, so Foundry is closing the agent's connection.
      await stopSidecar(sidecar);
   } finally {
      /** @type {import('@playwright/test').Page} The GM page that restores the world. */
      const page = await openGmPage(browser);
      /** @type {unknown} The error of the settings restore; the logout check and the settle still run after it. */
      let restoreError = null;
      try {
         await restoreGateSettings(page);
      } catch (error) {
         restoreError = error;
      }
      try {
         // The settle deletes the agent user; Foundry must have closed that user's connection first.
         await waitForAgentLogout(page, agentUserId);
         settled = await settleRegistry(page);
      } catch (error) {
         if (restoreError !== null) {
            throw new AggregateError([
               restoreError,
               error,
            ], 'agent tools spec teardown: the settings restore and a later step failed');
         }
         throw error;
      } finally {
         await closeGmPage(page);
      }
      if (restoreError !== null) {
         throw restoreError;
      }
   }
   assertSettled(settled);
});

test.describe('wiretap agent tools', () => {
   test('the session lists exactly the matrix tools', async () => {
      /** @type {string[]} The tool names the agent session lists. */
      const listed = (await client.listTools()).tools.map((tool) => tool.name);
      expect([...listed].sort()).toEqual([...namesOf(MATRIX)].sort());
      expect(new Set(namesOf(MATRIX)).size).toBe(MATRIX.length);
   });

   for (const entry of MATRIX) {
      test(entry.name + ' runs once in the agent browser within its size budget', async ({ browser }) => {
         // No human endpoint is registered, so the call can only reach the agent browser.
         expect((await readObservation([gmUserId])).human).toEqual([]);
         /** @type {{ isError: boolean, text: string, images: number }} The call's result. */
         const call = await callRaw(entry.name, await entry.args(state, callRaw));
         expect(call.isError, entry.name + ': ' + call.text).toBe(false);
         // Recorded before the checks below, so a document the call made is cleaned up when one of them fails.
         await entry.after?.(call.text, state, (entries) => recordWithGmPage(browser, entries));
         /** @type {number} The result text size in UTF-8 bytes. */
         const bytes = bytesOf(call.text);
         /** @type {number} The bound of this tool's result. */
         const limit = limitOf(entry);
         measured.push({
            name: entry.name,
            bytes,
            limit,
         });
         expect(bytes, entry.name + ' returned ' + bytes + ' bytes, over its ' + limit + '-byte limit')
            .toBeLessThanOrEqual(limit);
         entry.verify(call.text, state, call.images);
      });
   }
});
