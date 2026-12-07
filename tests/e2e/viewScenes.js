/**
 * Page-side creation of the `view_scene` e2e scene: a prefixed Scene with two levels, both with Foundry's own
 * `ui/denim075.png` as their background (served from the page's origin, so the canvas can read its pixels), and on
 * it one wall on every level, one wall on level 2, a token of a prefixed Actor on level 1, a tile and a light on
 * level 1. The Actor and the Scene are recorded on the e2e running list as soon as each exists; the placeables go with
 * the Scene.
 */

import { E2E_PREFIX, recordDocument } from './registry.js';
import { firstSubtype } from './writeHelpers.js';

/** @type {string} The background of both levels and the tile's texture: an image Foundry itself serves. */
export const VIEW_IMAGE_SRC = 'ui/denim075.png';

/** @type {string} The spec name every recorded document carries. */
const CREATED_BY = 'viewScene.spec.js';

/**
 * @typedef {object} ViewScene
 * @property {string} sceneId - The id of the created Scene document.
 * @property {string} level1 - The id of the first level (the scene's initial level).
 * @property {string} level2 - The id of the second level.
 * @property {string} wallEvery - The id of the wall on every level.
 * @property {string} wallUpper - The id of the wall on level 2.
 * @property {string} token - The id of the token on level 1.
 * @property {string} tile - The id of the tile on level 1.
 * @property {string} light - The id of the light on level 1.
 */

/**
 * Create and record the view scene with its placeables.
 * @param {import('@playwright/test').Page} page - The logged-in GM page.
 * @returns {Promise<ViewScene>} The ids of the scene, its levels and its placeables.
 */
export async function createViewScene(page) {
   /** @type {string} The Actor subtype the world's system offers first. */
   const actorType = await firstSubtype(page, 'Actor');
   /** @type {string} The id of the token's Actor. */
   const actorId = await page.evaluate(
      async (data) => (await Actor.implementation.create(data)).id,
      {
         name: `${E2E_PREFIX}View Actor`,
         type: actorType,
      },
   );
   await recordDocument(page, {
      documentName: 'Actor',
      id: actorId,
      uuid: `Actor.${actorId}`,
      createdBy: CREATED_BY,
   });
   /** @type {{ id: string, level1: string, level2: string }} The new scene and its level ids. */
   const scene = await page.evaluate(
      async ({ name, src }) => {
         // Created inactive: Foundry activates a created scene when no scene is active, and the GM page would then
         // draw it. view_scene draws on its own canvas, so the scene needs no Foundry canvas.
         /** @type {Scene} The new scene. */
         const created = await Scene.implementation.create({
            name,
            active: false,
            width: 1000,
            height: 800,
            padding: 0.25,
            grid: {
               type: CONST.GRID_TYPES.GRIDLESS,
               size: 100,
               distance: 5,
               units: 'ft',
            },
            levels: [
               {
                  name: 'Ground',
                  elevation: {
                     bottom: 0,
                     top: 20,
                  },
                  background: { src },
               },
               {
                  name: 'Upper',
                  elevation: {
                     bottom: 20,
                     top: 40,
                  },
                  background: { src },
               },
            ],
         });
         return {
            id: created.id,
            level1: created.levels.find((level) => level.name === 'Ground').id,
            level2: created.levels.find((level) => level.name === 'Upper').id,
         };
      },
      {
         name: `${E2E_PREFIX}View Scene`,
         src: VIEW_IMAGE_SRC,
      },
   );
   await recordDocument(page, {
      documentName: 'Scene',
      id: scene.id,
      uuid: `Scene.${scene.id}`,
      createdBy: CREATED_BY,
   });
   /** @type {Omit<ViewScene, 'sceneId' | 'level1' | 'level2'>} The ids of the placeables. */
   const placed = await page.evaluate(
      async ({ sceneId, level1, level2, actor, tokenName, src }) => {
         /** @type {Scene} The scene the placeables go on. */
         const target = game.scenes.get(sceneId);
         /** @type {number} The canvas x of the scene rectangle. */
         const left = target.dimensions.sceneX;
         /** @type {number} The canvas y of the scene rectangle. */
         const top = target.dimensions.sceneY;
         /** @type {WallDocument[]} The wall on every level. */
         const [wallEvery] = await target.createEmbeddedDocuments('Wall', [
            {
               c: [
                  left + 100,
                  top + 100,
                  left + 900,
                  top + 100,
               ],
               levels: [],
            },
         ]);
         /** @type {WallDocument[]} The wall on level 2. */
         const [wallUpper] = await target.createEmbeddedDocuments('Wall', [
            {
               c: [
                  left + 100,
                  top + 700,
                  left + 900,
                  top + 700,
               ],
               levels: [level2],
            },
         ]);
         /** @type {TokenDocument[]} The token on level 1. */
         const [token] = await target.createEmbeddedDocuments('Token', [
            {
               name: tokenName,
               actorId: actor,
               x: left + 200,
               y: top + 300,
               level: level1,
            },
         ]);
         /** @type {TileDocument[]} The tile on level 1. */
         const [tile] = await target.createEmbeddedDocuments('Tile', [
            {
               texture: { src },
               x: left + 500,
               y: top + 300,
               width: 200,
               height: 200,
               elevation: 0,
               levels: [level1],
            },
         ]);
         /** @type {AmbientLightDocument[]} The light on level 1. */
         const [light] = await target.createEmbeddedDocuments('AmbientLight', [
            {
               x: left + 800,
               y: top + 500,
               config: {
                  bright: 2,
                  dim: 4,
               },
               levels: [level1],
            },
         ]);
         return {
            wallEvery: wallEvery.id,
            wallUpper: wallUpper.id,
            token: token.id,
            tile: tile.id,
            light: light.id,
         };
      },
      {
         sceneId: scene.id,
         level1: scene.level1,
         level2: scene.level2,
         actor: actorId,
         tokenName: `${E2E_PREFIX}View Token`,
         src: VIEW_IMAGE_SRC,
      },
   );
   return {
      sceneId: scene.id,
      level1: scene.level1,
      level2: scene.level2,
      ...placed,
   };
}
