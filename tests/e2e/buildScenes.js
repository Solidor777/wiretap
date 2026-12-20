/**
 * Page-side creation of the build e2e scene: a prefixed Actor whose prototype token is unlinked, and a prefixed Scene
 * of 2000 x 2000 px on a square grid of 100 px with no padding, so scene points are canvas points. The scene has two
 * levels, Ground (elevation 0 to 20) and Upper (20 to 40), both with Foundry's own `ui/denim075.png` as their
 * background so `view_scene` can draw them. Ground alone holds a solid wall at x 1300 and a wall at y 1300 split by a
 * closed door from x 900 to 1100, so the square from (0, 0) to (1300, 1300) is a room closed on Ground and open on
 * Upper. The Actor and the Scene are recorded on the e2e running list as soon as each exists; the walls go with the
 * Scene. A second prefixed Actor, which no token is made from, is the world actor the condition cases turn a condition
 * on and off for: an unlinked token's actor shows every effect of its base actor, so the goblin cannot be that actor.
 */

import { E2E_PREFIX, recordDocument } from './registry.js';
import { VIEW_IMAGE_SRC } from './viewScenes.js';
import { firstSubtype } from './writeHelpers.js';

/** @type {string} The spec name every recorded document carries. */
const CREATED_BY = 'buildScenes.spec.js';

/** @type {string} The name of the test Actor; placed tokens take it from the prototype token unless renamed. */
export const GOBLIN_NAME = `${E2E_PREFIX}Goblin`;

/** @type {string} The name of the world actor the condition cases change. */
export const CONDITION_TARGET_NAME = `${E2E_PREFIX}Condition Target`;

/**
 * @typedef {object} BuildScene
 * @property {string} sceneId - The id of the created Scene document.
 * @property {string} actorUuid - The uuid of the created Actor.
 * @property {string} ground - The id of the Ground level (the scene's initial level).
 * @property {string} upper - The id of the Upper level.
 */

/**
 * Create and record the build scene with its Ground walls, and the Actor the tokens are placed from.
 * @param {import('@playwright/test').Page} page - The logged-in GM page.
 * @returns {Promise<BuildScene>} The ids of the scene and its levels, and the Actor uuid.
 */
export async function createBuildScene(page) {
   /** @type {{ actorId: string, actorUuid: string }} The goblin Actor. */
   const actor = await createRecordedActor(page, {
      name: GOBLIN_NAME,
      prototypeToken: { actorLink: false },
   });
   /** @type {{ id: string, ground: string, upper: string }} The new scene and its level ids. */
   const scene = await page.evaluate(
      async ({ name, src }) => {
         // Created inactive: Foundry activates a created scene when no scene is active, and the GM page would then
         // draw it. The build tools and view_scene need no Foundry canvas.
         /** @type {Scene} The new scene. */
         const created = await Scene.implementation.create({
            name,
            active: false,
            width: 2000,
            height: 2000,
            padding: 0,
            grid: {
               type: CONST.GRID_TYPES.SQUARE,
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
            ground: created.levels.find((level) => level.name === 'Ground').id,
            upper: created.levels.find((level) => level.name === 'Upper').id,
         };
      },
      {
         name: `${E2E_PREFIX}Build`,
         src: VIEW_IMAGE_SRC,
      },
   );
   await recordDocument(page, {
      documentName: 'Scene',
      id: scene.id,
      uuid: `Scene.${scene.id}`,
      createdBy: CREATED_BY,
   });
   await page.evaluate(
      async ({ sceneId, ground }) => {
         /** @type {Scene} The scene the walls go on. */
         const target = game.scenes.get(sceneId);
         await target.createEmbeddedDocuments('Wall', [
            {
               c: [
                  1300,
                  0,
                  1300,
                  2000,
               ],
               levels: [ground],
            },
            {
               c: [
                  0,
                  1300,
                  900,
                  1300,
               ],
               levels: [ground],
            },
            {
               c: [
                  900,
                  1300,
                  1100,
                  1300,
               ],
               door: CONST.WALL_DOOR_TYPES.DOOR,
               ds: CONST.WALL_DOOR_STATES.CLOSED,
               levels: [ground],
            },
            {
               c: [
                  1100,
                  1300,
                  1300,
                  1300,
               ],
               levels: [ground],
            },
         ]);
      },
      {
         sceneId: scene.id,
         ground: scene.ground,
      },
   );
   return {
      sceneId: scene.id,
      actorUuid: actor.actorUuid,
      ground: scene.ground,
      upper: scene.upper,
   };
}

/**
 * Create an Actor of the first Actor subtype the world's system offers and record it on the e2e running list.
 * @param {import('@playwright/test').Page} page - The logged-in GM page.
 * @param {object} data - The Actor's create data without `type`.
 * @returns {Promise<{ actorId: string, actorUuid: string }>} The id and uuid of the created Actor.
 */
async function createRecordedActor(page, data) {
   /** @type {string} The Actor subtype the world's system offers first. */
   const actorType = await firstSubtype(page, 'Actor');
   /** @type {string} The id of the created Actor. */
   const actorId = await page.evaluate(
      async (createData) => (await Actor.implementation.create(createData)).id,
      {
         ...data,
         type: actorType,
      },
   );
   await recordDocument(page, {
      documentName: 'Actor',
      id: actorId,
      uuid: `Actor.${actorId}`,
      createdBy: CREATED_BY,
   });
   return {
      actorId,
      actorUuid: `Actor.${actorId}`,
   };
}

/**
 * Create and record the world actor the condition cases change.
 * @param {import('@playwright/test').Page} page - The logged-in GM page.
 * @returns {Promise<{ actorId: string, actorUuid: string }>} The id and uuid of the created Actor.
 */
export async function createConditionActor(page) {
   return createRecordedActor(page, { name: CONDITION_TARGET_NAME });
}
