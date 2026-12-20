/**
 * The shipped `edit_conditions` script: it turns conditions on or off for actors through the core op
 * (`ctx.core.editConditions`, `conditions.js`). The definition is in `conditionDefinitions.js`.
 */

/**
 * Turn the conditions the arguments name on or off.
 * @param {Parameters<typeof import('~/bridge/scripts/conditions.js').editConditions>[0]} args - The validated
 * arguments.
 * @param {import('~/bridge/scripts/ctx.js').ScriptContext} ctx - The call context; `ctx.core.editConditions` turns the
 * conditions on or off with the call's approval.
 * @returns {Promise<import('~/bridge/scripts/conditions.js').EditConditionsResult>} How many actors changed, and the
 * failures.
 */
export function editConditionsHandler(args, ctx) {
   return ctx.core.editConditions(args);
}
