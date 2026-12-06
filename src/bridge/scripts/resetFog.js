/**
 * The shipped `reset_fog` script. The work is in `fog.js`, reached through `ctx.core` so the call's approval is bound;
 * the definition is in `fogDefinitions.js`.
 */

/**
 * Reset a scene's fog of war through the call's core.
 * @param {{ scene: string, reason?: string }} args - The validated arguments.
 * @param {import('~/bridge/scripts/ctx.js').ScriptContext} ctx - The call context.
 * @returns {Promise<{ uuid: string, reset: true }>} The ack.
 * @throws {import('~/bridge/scripts/registry.js').ScriptError} The codes of `resetFog` in `fog.js`.
 */
export function resetFogHandler(args, ctx) {
   return ctx.core.resetFog(args);
}
