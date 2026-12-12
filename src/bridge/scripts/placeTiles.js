/**
 * The shipped `place_tiles` script: it places tiles from images in the Foundry data or the world's S3 storage on a
 * scene level through the core op (`ctx.core.placeTiles`, `tiles.js`). The definition is in `buildDefinitions.js`.
 */

/**
 * Place the tiles the arguments name.
 * @param {Parameters<typeof import('~/bridge/scripts/tiles.js').placeTiles>[0]} args - The validated arguments.
 * @param {import('~/bridge/scripts/ctx.js').ScriptContext} ctx - The call context; `ctx.core.placeTiles` places.
 * @returns {Promise<{ tiles: Array<{ id: string, label: string }> }>} The created tiles' ids and view numbers.
 */
export function placeTilesHandler(args, ctx) {
   return ctx.core.placeTiles(args);
}
