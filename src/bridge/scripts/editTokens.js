/**
 * The shipped `edit_tokens` script: it changes tokens on a scene level through the core op (`ctx.core.editTokens`,
 * `tokenEdits.js`). The definition is in `buildDefinitions.js`.
 */

/**
 * Change the tokens the arguments choose.
 * @param {Parameters<typeof import('~/bridge/scripts/tokenEdits.js').editTokens>[0]} args - The validated arguments.
 * @param {import('~/bridge/scripts/ctx.js').ScriptContext} ctx - The call context; `ctx.core.editTokens` changes the
 * tokens with the call's approval.
 * @returns {Promise<import('~/bridge/scripts/tokenEdits.js').EditTokensResult>} How many tokens changed, and the
 * failures.
 */
export function editTokensHandler(args, ctx) {
   return ctx.core.editTokens(args);
}
