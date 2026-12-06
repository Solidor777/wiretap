/**
 * The shipped `view_scene` script: it draws one scene level as a PNG through the core scene renderer
 * (`ctx.core.viewScene`). The definition is in `viewDefinitions.js`.
 */

/**
 * Draw the scene view the arguments name.
 * @param {import('~/bridge/view/viewCore.js').ViewArgs} args - The validated arguments.
 * @param {import('~/bridge/scripts/ctx.js').ScriptContext} ctx - The call context; `ctx.core.viewScene` draws.
 * @returns {Promise<import('~/bridge/scripts/imageResult.js').ImageResult>} The view's text paired with one PNG.
 */
export function viewSceneHandler(args, ctx) {
   return ctx.core.viewScene(args);
}
