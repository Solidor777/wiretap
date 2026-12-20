// The scene-building tools on the live world, through the gate sidecar with only the human GM tab connected:
// `place_tokens` spreads goblins around a point on a two-level scene whose Ground level has walls and a closed door,
// `edit_tokens` changes them under one Ask approval, and `place_tiles` places a prop, two edge-to-edge map sections
// and a roof that `view_scene` then draws. `edit_conditions` then turns a condition on and off for a separate world
// actor and a placed goblin's actor, once under Always allow, once under one Ask approval and once refused under Always
// deny. The tests run in order on one GM page and one scene: each builds on the documents the one before it placed.
import { test, expect } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { login } from './fixtures.js';
import { E2E_MCP_PORT } from './ports.js';
import { startGateSidecar, stopSidecar } from './sidecar.js';
import { WRITE_PERMISSIONS } from '../../shared/writePermissions.js';
import { recordGateSettings, restoreGateSettings, setPermissions } from './gates.js';
import { assertSettled, settleRegistry, teardownRecorded } from './registry.js';
import { readValidRecord, DEFAULT_RECORD_FILE, TEST_WORLD } from './registryCore.js';
import { createBuildScene, createConditionActor, CONDITION_TARGET_NAME, GOBLIN_NAME } from './buildScenes.js';
import { installFileFixture } from './fileFixture.js';

/** @type {number} The longest wait inside an already-loaded page or on the loopback sidecar, in milliseconds. */
const POLL_MS = 1000;

/** @type {string} The selector of the approval window's root element. */
const WINDOW = '.wiretap-write-approval';

/** @type {number} The index of the "Approve this request" button. */
const APPROVE_ONCE = 0;

/** @type {string} The fixture image every tile uses: a 1 x 1 PNG written by `installFileFixture`. */
const MAP_SRC = 'wiretap-e2e-files/maps/deep/Wiretap E2E Map.png';

/** @type {string} An image path under the fixture folder that no file has. */
const MISSING_SRC = 'wiretap-e2e-files/maps/deep/Wiretap E2E Missing.png';

/** @type {{ x: number, y: number }} The point the Ground goblins spread around, inside the walled room. */
const GROUND_POINT = {
   x: 1050,
   y: 1050,
};

/**
 * @type {{ x: number, y: number }} A point one space left of the solid Ground wall, where both levels spread tokens:
 * its space and its first ring of spaces hold nine spaces, three of them past x 1300.
 */
const WALL_POINT = {
   x: 1250,
   y: 1050,
};

/**
 * @type {{ x: number, y: number }} A point one space above the closed door: its space and its first ring of spaces
 * hold nine spaces, three of them below y 1300, two behind the door and one behind the wall beside it.
 */
const DOOR_POINT = {
   x: 1050,
   y: 1250,
};

/**
 * @type {number} The number of tokens spread next to a wall or the door: more than the six near-side spaces of the
 * point's first ring, so a spread that ignores walls fills that ring and puts tokens on the far side.
 */
const NEAR_WALL_COUNT = 12;

/** @type {{ x: number, y: number }} The point the edited goblins move to. */
const MOVE_POINT = {
   x: 600,
   y: 600,
};

/** @type {number} The x of the solid Ground wall; the Upper level has no wall there. */
const WALL_X = 1300;

/** @type {number} The y of the Ground wall that holds the closed door. */
const DOOR_Y = 1300;

/**
 * @type {number} The farthest a moved token's centre may be from the move point on either axis, in scene pixels: six
 * tokens of one space fill at most the nearest ring of spaces around the point.
 */
const MOVE_REACH_PX = 250;

/** @type {import('node:child_process').ChildProcess | undefined} The e2e sidecar of this spec file. */
let sidecar;

/** @type {import('@playwright/test').Page | undefined} The GM page every test of this file runs on. */
let page;

/** @type {Client | undefined} The fake MCP client every test of this file calls through. */
let client;

/** @type {import('./buildScenes.js').BuildScene | undefined} The scene, its levels and the goblin Actor. */
let made;

/** @type {{ actorId: string, actorUuid: string } | undefined} The world actor the condition cases change. */
let target;

/** @type {string} The id of the first status effect the world's system offers; the goblins get it. */
let statusId;

/** @type {string[]} The view numbers of the six Ground goblins, as `place_tokens` returned them. */
let groundLabels = [];

/** @type {string[]} The ids of the six Ground goblins. */
let groundIds = [];

/**
 * @typedef {object} TokenState
 * @property {string} id - The token id.
 * @property {string} name - The token name.
 * @property {boolean} hidden - Whether the token is hidden.
 * @property {string | null} level - The token's level id.
 * @property {number} cx - The x of the token's centre in scene pixels.
 * @property {number} cy - The y of the token's centre in scene pixels.
 * @property {unknown} mark - The token's `delta.flags.world.e2eMark`.
 * @property {boolean} hasStatus - Whether the token's actor has the status `statusId`.
 * @property {boolean} crossesGroundWall - Whether the segment from the given point to the centre meets a Ground wall.
 */

/**
 * Call a tool and return its first text item.
 * @param {string} name - The tool name.
 * @param {object} args - The arguments.
 * @returns {Promise<{ isError: boolean, text: string }>} Whether the call failed, and its text.
 */
async function callText(name, args) {
   /** @type {{ isError?: boolean, content: object[] }} The call result. */
   const result = await client.callTool({
      name,
      arguments: args,
   });
   return {
      isError: result.isError === true,
      text: result.content.find((item) => item.type === 'text').text,
   };
}

/**
 * Call a tool and parse its JSON text, failing the test when the call fails.
 * @param {string} name - The tool name.
 * @param {object} args - The arguments.
 * @returns {Promise<any>} The parsed result.
 */
async function callJson(name, args) {
   /** @type {{ isError: boolean, text: string }} The call's text. */
   const call = await callText(name, args);
   expect(call.isError, call.text).toBe(false);
   return JSON.parse(call.text);
}

/**
 * Read, in the page, the state of some of the scene's tokens and whether each one's centre is reachable from a point
 * on the Ground level: the segment from the point to the centre meets no wall whose levels hold Ground (a wall with no
 * levels is on every level), doors included, since the only door is closed.
 * @param {string[]} ids - The token ids to read.
 * @param {{ x: number, y: number }} from - The point the reach is judged from.
 * @returns {Promise<TokenState[]>} The tokens' states, in the order of `ids`.
 */
async function readTokens(ids, from) {
   return page.evaluate(
      ({ sceneId, ground, tokenIds, point, status }) => {
         /** @type {Scene} The build scene. */
         const scene = game.scenes.get(sceneId);
         /** @type {number} The grid size in scene pixels. */
         const size = scene.grid.size;
         /** @type {WallDocument[]} The walls on the Ground level. */
         const walls = scene.walls.filter((wall) => wall.levels.size === 0 || wall.levels.has(ground));
         return tokenIds.map((id) => {
            /** @type {TokenDocument} The token with this id on the build scene. */
            const token = scene.tokens.get(id);
            /** @type {{ x: number, y: number }} The token's centre. */
            const centre = {
               x: token.x + (token.width * size) / 2,
               y: token.y + (token.height * size) / 2,
            };
            return {
               id,
               name: token.name,
               hidden: token.hidden,
               level: token.level ?? null,
               cx: centre.x,
               cy: centre.y,
               mark: token.delta?.flags?.world?.e2eMark,
               hasStatus: token.actor?.statuses.has(status) ?? false,
               crossesGroundWall: walls.some((wall) =>
                  foundry.utils.lineSegmentIntersects(
                     point,
                     centre,
                     {
                        x: wall.c[0],
                        y: wall.c[1],
                     },
                     {
                        x: wall.c[2],
                        y: wall.c[3],
                     },
                  ),
               ),
            };
         });
      },
      {
         sceneId: made.sceneId,
         ground: made.ground,
         tokenIds: ids,
         point: from,
         status: statusId,
      },
   );
}

/**
 * Read, in the page, the combats linked to the build scene.
 * @returns {Promise<Array<{ id: string, started: boolean, round: number, tokenIds: string[] }>>} Each combat with its
 * state and the token ids of its combatants, sorted.
 */
async function readCombats() {
   return page.evaluate(
      (sceneId) =>
         game.combats
            .filter((combat) => combat.scene?.id === sceneId)
            .map((combat) => ({
               id: combat.id,
               started: combat.started,
               round: combat.round,
               tokenIds: combat.combatants.map((combatant) => combatant.tokenId).sort(),
            })),
      made.sceneId,
   );
}

/**
 * Delete, in the page, every combat linked to a scene the e2e running list records. A Combat has no name, so it cannot
 * be recorded itself, and the census counts every combat; the combats go before the recorded scenes are deleted.
 * @returns {Promise<void>} Resolves once those combats are deleted.
 */
async function deleteRecordedSceneCombats() {
   /** @type {{ entries: Array<{ documentName: string, id: string }> } | null} The running list, or null. */
   const record = readValidRecord(DEFAULT_RECORD_FILE, TEST_WORLD);
   /** @type {string[]} The ids of the recorded scenes. */
   const sceneIds = (record?.entries ?? [])
      .filter((entry) => entry.documentName === 'Scene')
      .map((entry) => entry.id);
   await page.evaluate(async (ids) => {
      for (const combat of game.combats.filter((entry) => ids.includes(entry.scene?.id))) {
         await combat.delete();
      }
   }, sceneIds);
}

/**
 * The uuid of the first Ground goblin token; its actor is the token's own unlinked actor.
 * @returns {string} The `Scene.<id>.Token.<id>` uuid of the goblin, whose unlinked actor the cases change.
 */
function tokenUuid() {
   return `Scene.${made.sceneId}.Token.${groundIds[0]}`;
}

/**
 * Read, in the page, whether each actor holds the status `statusId`; a token uuid reads the token's actor.
 * @param {string[]} uuids - The actor or token uuids to read.
 * @returns {Promise<boolean[]>} Whether each one holds the status, in the order of `uuids`.
 */
async function readStatuses(uuids) {
   return page.evaluate(
      async ({ list, status }) => {
         /** @type {boolean[]} Whether each actor holds the status. */
         const held = [];
         for (const uuid of list) {
            /** @type {foundry.abstract.Document} The actor or token the uuid names. */
            const document = await fromUuid(uuid);
            /** @type {Actor} The actor itself, or the token's actor. */
            const actor = document.documentName === 'Token' ? document.actor : document;
            held.push(actor.statuses.has(status));
         }
         return held;
      },
      {
         list: uuids,
         status: statusId,
      },
   );
}

/**
 * Turn `statusId` on for the condition target and the first goblin token's actor under Always allow, then set the
 * write permissions of the world and map changes to Ask, so the next off call asks.
 * @returns {Promise<void>} Resolves once both actors hold the status and the permissions ask.
 */
async function turnOnThenAsk() {
   /** @type {any} The on call's result. */
   const result = await callJson('edit_conditions', {
      actors: [
         target.actorUuid,
         tokenUuid(),
      ],
      conditions: { on: [statusId] },
   });
   expect(result.changed).toBe(2);
   expect(await readStatuses([
      target.actorUuid,
      tokenUuid(),
   ])).toEqual([
      true,
      true,
   ]);
   await setPermissions(page, [
      'worldChanges',
      'mapChanges',
   ], 'ask');
}

/**
 * Turn `statusId` off for the condition target and the first goblin token's actor under Always allow, so each condition
 * case leaves both actors as it found them.
 * @returns {Promise<void>} Resolves once the off call answers.
 */
async function turnOffUnderAllow() {
   await setPermissions(page, Object.keys(WRITE_PERMISSIONS), 'allow');
   await callJson('edit_conditions', {
      actors: [
         target.actorUuid,
         tokenUuid(),
      ],
      conditions: { off: [statusId] },
   });
}

/**
 * Close every open approval window; closing one answers Deny and frees the call waiting on it.
 * @returns {Promise<void>} Resolves once each open window was told to close.
 */
async function closeApprovalWindows() {
   await page.evaluate(() => {
      for (const app of Object.values(foundry.applications.instances)) {
         if (app.options.classes.includes('wiretap-write-approval')) {
            void app.close();
         }
      }
   });
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
   installFileFixture();
   sidecar = await startGateSidecar();
   page = await (await browser.newContext()).newPage();
   await login(page);
   // A run that died mid-spec left its prior values and documents recorded; restore them before recording new ones.
   await restoreGateSettings(page);
   await teardownRecorded(page);
   await recordGateSettings(page);
   await setPermissions(page, Object.keys(WRITE_PERMISSIONS), 'allow');
   await expect
      .poll(() => page.evaluate(() => game.modules.get('wiretap').api.bridge.identified), { timeout: POLL_MS })
      .toBe(true);
   // The scene and actor come before the tool-list check, so a run without the tools still exercises this setup.
   made = await createBuildScene(page);
   target = await createConditionActor(page);
   statusId = await page.evaluate(() => CONFIG.statusEffects[0].id);
   client = new Client({
      name: 'wiretap-e2e',
      version: '0.0.0',
   });
   await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${E2E_MCP_PORT}/mcp`)));
   await expect
      .poll(async () => (await client.listTools()).tools.map((tool) => tool.name), { timeout: POLL_MS })
      .toEqual(expect.arrayContaining([
         'place_tokens',
         'edit_tokens',
         'edit_conditions',
         'place_tiles',
         'view_scene',
      ]));
});

test.afterAll(async () => {
   /** @type {Awaited<ReturnType<typeof settleRegistry>> | undefined} What the registry settle found. */
   let settled;
   try {
      // A failed test can leave a window open with its call waiting.
      await closeApprovalWindows();
      await client?.close();
      client = undefined;
      await deleteRecordedSceneCombats();
      settled = await settleRegistry(page);
   } finally {
      try {
         await restoreGateSettings(page);
         await page.context().close();
      } finally {
         await stopSidecar(sidecar);
      }
   }
   assertSettled(settled);
});

test('places six hidden goblins reachable from the point on the ground level', async () => {
   /** @type {any} The place_tokens result. */
   const result = await callJson('place_tokens', {
      scene: made.sceneId,
      level: made.ground,
      groups: [
         {
            actor: made.actorUuid,
            count: 6,
            at: GROUND_POINT,
            hidden: true,
            name: `${GOBLIN_NAME} {n}`,
            conditions: [statusId],
            values: [
               {
                  path: 'flags.world.e2eMark',
                  value: '1',
               },
            ],
            combat: true,
         },
      ],
   });
   expect(result.groups[0].placed).toBe(6);
   expect(result.groups[0].tokens).toHaveLength(6);
   groundIds = result.groups[0].tokens.map((token) => token.id);
   groundLabels = result.groups[0].tokens.map((token) => token.label);

   /** @type {TokenState[]} The placed goblins. */
   const tokens = await readTokens(groundIds, GROUND_POINT);
   /** @type {string[]} The names the pattern gives the six goblins. */
   const names = Array.from({ length: 6 }, (_, index) => `${GOBLIN_NAME} ${index + 1}`);
   expect(tokens.map((token) => token.name).sort()).toEqual(names.sort());
   for (const token of tokens) {
      expect(token.hidden, token.name).toBe(true);
      expect(token.level, token.name).toBe(made.ground);
      expect(token.mark, token.name).toBe(1);
      expect(token.hasStatus, token.name).toBe(true);
      expect(token.crossesGroundWall, `${token.name} at ${token.cx}, ${token.cy}`).toBe(false);
   }

   /** @type {Array<{ id: string, started: boolean, round: number, tokenIds: string[] }>} The scene's combats. */
   const combats = await readCombats();
   expect(combats).toHaveLength(1);
   expect(combats[0].tokenIds).toEqual([...groundIds].sort());
   expect(combats[0].started).toBe(false);
   expect(combats[0].round).toBe(0);
});

test('spreads next to the ground wall and the closed door stay on the near side', async () => {
   /** @type {Array<{ at: { x: number, y: number }, near: (token: TokenState) => boolean }>} Each point and its side. */
   const spreads = [
      {
         at: WALL_POINT,
         near: (token) => token.cx < WALL_X,
      },
      {
         at: DOOR_POINT,
         near: (token) => token.cy < DOOR_Y,
      },
   ];
   for (const spread of spreads) {
      /** @type {any} The place_tokens result. */
      const result = await callJson('place_tokens', {
         scene: made.sceneId,
         level: made.ground,
         groups: [
            {
               actor: made.actorUuid,
               count: NEAR_WALL_COUNT,
               at: spread.at,
            },
         ],
      });
      expect(result.groups[0].placed).toBe(NEAR_WALL_COUNT);
      /** @type {TokenState[]} The placed tokens. */
      const tokens = await readTokens(result.groups[0].tokens.map((token) => token.id), spread.at);
      for (const token of tokens) {
         /** @type {string} The point and the token's centre, for a failure message. */
         const where = `from ${spread.at.x}, ${spread.at.y} to ${token.cx}, ${token.cy}`;
         expect(token.level, where).toBe(made.ground);
         expect(spread.near(token), where).toBe(true);
         expect(token.crossesGroundWall, where).toBe(false);
      }
   }
});

test('a ground-level wall does not stop tokens on the upper level', async () => {
   /** @type {any} The place_tokens result. */
   const result = await callJson('place_tokens', {
      scene: made.sceneId,
      level: made.upper,
      groups: [
         {
            actor: made.actorUuid,
            count: NEAR_WALL_COUNT,
            at: WALL_POINT,
         },
      ],
   });
   expect(result.groups[0].placed).toBe(NEAR_WALL_COUNT);
   /** @type {TokenState[]} The placed tokens. */
   const tokens = await readTokens(result.groups[0].tokens.map((token) => token.id), WALL_POINT);
   for (const token of tokens) {
      expect(token.level).toBe(made.upper);
   }
   expect(tokens.some((token) => token.cx > WALL_X), JSON.stringify(tokens.map((token) => [token.cx, token.cy])))
      .toBe(true);
});

test('edits the goblins with one Ask approval: move, hide, conditions and combat', async () => {
   await setPermissions(page, [
      'mapChanges',
      'mapDeletes',
      'worldDeletes',
   ], 'ask');
   /** @type {Promise<{ isError: boolean, text: string }>} The edit call, waiting on the approval window. */
   const pending = callText('edit_tokens', {
      scene: made.sceneId,
      level: made.ground,
      tokens: groundLabels,
      move: { at: MOVE_POINT },
      hidden: false,
      conditions: { off: [statusId] },
      combat: 'remove',
   });
   await expect(page.locator(WINDOW)).toHaveCount(1, { timeout: POLL_MS });
   /** @type {string} The detail line of the question. */
   const detail = await page.locator(`${WINDOW} .wiretap-approval__detail`).innerText({ timeout: POLL_MS });
   expect(detail.trim()).toBe('edit_tokens: 6 tokens; changes: move, hidden, conditions, combat');
   await page.locator(`${WINDOW} .wiretap-approval__buttons button`).nth(APPROVE_ONCE).click({ timeout: POLL_MS });
   await expect(page.locator(WINDOW)).toHaveCount(0, { timeout: POLL_MS });

   /** @type {{ isError: boolean, text: string }} The edit call's text. */
   const call = await pending;
   expect(call.isError, call.text).toBe(false);
   expect(JSON.parse(call.text).changed).toBe(6);
   // One approval covers the whole call: no second window opened while it wrote.
   await expect(page.locator(WINDOW)).toHaveCount(0, { timeout: POLL_MS });

   /** @type {TokenState[]} The edited goblins. */
   const tokens = await readTokens(groundIds, MOVE_POINT);
   for (const token of tokens) {
      expect(Math.abs(token.cx - MOVE_POINT.x), token.name).toBeLessThanOrEqual(MOVE_REACH_PX);
      expect(Math.abs(token.cy - MOVE_POINT.y), token.name).toBeLessThanOrEqual(MOVE_REACH_PX);
      expect(token.crossesGroundWall, token.name).toBe(false);
      expect(token.hidden, token.name).toBe(false);
      expect(token.hasStatus, token.name).toBe(false);
   }
   for (const combat of await readCombats()) {
      expect(combat.tokenIds.filter((id) => groundIds.includes(id))).toEqual([]);
   }
});

test('places a prop, two edge-to-edge map sections and a roof, and view_scene shows them', async () => {
   /** @type {any} The first place_tiles result: the prop, section A and the roof. */
   const first = await callJson('place_tiles', {
      scene: made.sceneId,
      level: made.ground,
      tiles: [
         {
            src: MAP_SRC,
            at: {
               x: 500,
               y: 500,
            },
            spaces: 1,
         },
         {
            src: MAP_SRC,
            at: {
               x: 0,
               y: 0,
            },
            anchor: 'topLeft',
            pixelsPerSpace: 1,
         },
         {
            src: MAP_SRC,
            at: {
               x: 1000,
               y: 1000,
            },
            spaces: 4,
            layer: 'overhead',
         },
      ],
   });
   expect(first.tiles).toHaveLength(3);
   /** @type {Array<{ id: string, label: string }>} The prop, section A and the roof. */
   const [prop, sectionA, roof] = first.tiles;
   /** @type {any} The second place_tiles result: section B, right of section A. */
   const second = await callJson('place_tiles', {
      scene: made.sceneId,
      level: made.ground,
      tiles: [
         {
            src: MAP_SRC,
            next: {
               tile: sectionA.label,
               side: 'right',
            },
            pixelsPerSpace: 1,
         },
      ],
   });
   expect(second.tiles).toHaveLength(1);
   /** @type {{ id: string, label: string }} Section B, placed against the right edge of section A. */
   const sectionB = second.tiles[0];

   /** @type {Record<string, { x: number, y: number, elevation: number, modes: number[] }>} The tiles by id. */
   const tiles = await page.evaluate(
      ({ sceneId, ids }) =>
         Object.fromEntries(ids.map((id) => {
            /** @type {TileDocument} The placed tile with this id. */
            const tile = game.scenes.get(sceneId).tiles.get(id);
            return [
               id,
               {
                  x: tile.x,
                  y: tile.y,
                  elevation: tile.elevation,
                  modes: [...tile._source.occlusion.modes],
               },
            ];
         })),
      {
         sceneId: made.sceneId,
         ids: [
            prop.id,
            sectionA.id,
            roof.id,
            sectionB.id,
         ],
      },
   );
   expect(tiles[sectionB.id]).toMatchObject({
      x: 100,
      y: 0,
   });
   expect(tiles[roof.id].elevation).toBe(20);
   expect(tiles[roof.id].modes).toEqual([1]);

   /** @type {{ isError?: boolean, content: object[] }} The view of the Ground level with the tile overlay. */
   const view = await client.callTool({
      name: 'view_scene',
      arguments: {
         scene: made.sceneId,
         level: made.ground,
         overlays: [
            'walls',
            'tokens',
            'tiles',
         ],
      },
   });
   expect(view.isError === true, JSON.stringify(view.content).slice(0, 500)).toBe(false);
   expect(view.content.filter((item) => item.type === 'image')).toHaveLength(1);
   /** @type {string} The view's text part. */
   const text = view.content.find((item) => item.type === 'text').text;
   for (const tile of [
      prop,
      sectionA,
      roof,
      sectionB,
   ]) {
      expect(text).toContain(`"${tile.label}"`);
   }
});

test('a missing image is FILE_NOT_FOUND', async () => {
   /** @type {number} The number of tiles on the scene before the call. */
   const before = await page.evaluate((sceneId) => game.scenes.get(sceneId).tiles.size, made.sceneId);
   /** @type {{ isError: boolean, text: string }} The call's text. */
   const call = await callText('place_tiles', {
      scene: made.sceneId,
      level: made.ground,
      tiles: [
         {
            src: MISSING_SRC,
            at: {
               x: 500,
               y: 500,
            },
         },
      ],
   });
   expect(call.isError).toBe(true);
   expect(call.text.startsWith('FILE_NOT_FOUND'), call.text).toBe(true);
   expect(await page.evaluate((sceneId) => game.scenes.get(sceneId).tiles.size, made.sceneId)).toBe(before);
});

test('turns a condition on and off for a world actor and a token\'s actor', async () => {
   await setPermissions(page, Object.keys(WRITE_PERMISSIONS), 'allow');
   try {
      const both = [
         target.actorUuid,
         tokenUuid(),
      ];
      const on = await callJson('edit_conditions', {
         actors: both,
         conditions: { on: [statusId] },
      });
      expect(on.changed).toBe(2);
      expect(await readStatuses(both)).toEqual([
         true,
         true,
      ]);
      const off = await callJson('edit_conditions', {
         actors: both,
         conditions: { off: [statusId] },
      });
      expect(off.changed).toBe(2);
      expect(await readStatuses(both)).toEqual([
         false,
         false,
      ]);
      const actorId = await page.evaluate(async (uuid) => (await fromUuid(uuid)).actor.id, tokenUuid());
      const own = await callJson('edit_conditions', {
         actors: [`${tokenUuid()}.Actor.${actorId}`],
         conditions: { on: [statusId] },
      });
      expect(own.changed).toBe(1);
      expect(await readStatuses([tokenUuid()])).toEqual([true]);
   } finally {
      await turnOffUnderAllow();
   }
});

test('asks once for a world actor and a token\'s actor turning a condition off', async () => {
   await setPermissions(page, Object.keys(WRITE_PERMISSIONS), 'allow');
   let pending;
   try {
      await turnOnThenAsk();
      pending = callText('edit_conditions', {
         actors: [
            target.actorUuid,
            tokenUuid(),
         ],
         conditions: { off: [statusId] },
      });
      await expect(page.locator(WINDOW)).toHaveCount(1, { timeout: POLL_MS });
      const rows = await page.locator(`${WINDOW} .wiretap-approval__row`).allInnerTexts();
      expect(rows).toHaveLength(2);
      expect(rows[0].startsWith('World'), rows[0]).toBe(true);
      expect(rows[0]).toContain(CONDITION_TARGET_NAME);
      expect(rows[1].startsWith('Maps'), rows[1]).toBe(true);
      expect(rows[1]).toContain(GOBLIN_NAME);
      const detail = await page.locator(`${WINDOW} .wiretap-approval__detail`).innerText({ timeout: POLL_MS });
      expect(detail.trim()).toBe(`edit_conditions: 2 actors; off: ${statusId}`);
      await page.locator(`${WINDOW} .wiretap-approval__buttons button`).nth(APPROVE_ONCE).click({ timeout: POLL_MS });
      const call = await pending;
      expect(call.isError, call.text).toBe(false);
      expect(JSON.parse(call.text).changed).toBe(2);
      await expect(page.locator(WINDOW)).toHaveCount(0, { timeout: POLL_MS });
      expect(await readStatuses([
         target.actorUuid,
         tokenUuid(),
      ])).toEqual([
         false,
         false,
      ]);
   } finally {
      // A failed step can leave the window open with the call waiting; the off call below needs it answered.
      await closeApprovalWindows();
      await pending?.catch(() => undefined);
      await turnOffUnderAllow();
   }
});

test('refuses the off under Always deny of world changes', async () => {
   await setPermissions(page, Object.keys(WRITE_PERMISSIONS), 'allow');
   try {
      await turnOnThenAsk();
      await setPermissions(page, ['worldChanges'], 'deny');
      const call = await callText('edit_conditions', {
         actors: [
            target.actorUuid,
            tokenUuid(),
         ],
         conditions: { off: [statusId] },
      });
      expect(call.isError).toBe(true);
      expect(call.text).toContain('GATE_DENIED');
      await expect(page.locator(WINDOW)).toHaveCount(0, { timeout: POLL_MS });
      expect(await readStatuses([
         target.actorUuid,
         tokenUuid(),
      ])).toEqual([
         true,
         true,
      ]);
   } finally {
      await turnOffUnderAllow();
   }
});
