/**
 * The shipped `place_tokens` script: it places groups of actor tokens on a scene level through the core op
 * (`ctx.core.placeTokens`, `tokens.js`). The definition is in `buildDefinitions.js`.
 */

/**
 * Place the token groups the arguments name.
 * @param {Parameters<typeof import('~/bridge/scripts/tokens.js').placeTokens>[0]} args - The validated arguments.
 * @param {import('~/bridge/scripts/ctx.js').ScriptContext} ctx - The call context; `ctx.core.placeTokens` places.
 * @returns {Promise<import('~/bridge/scripts/tokens.js').PlaceTokensResult>} Each group's placed tokens.
 */
export function placeTokensHandler(args, ctx) {
   return ctx.core.placeTokens(args);
}
