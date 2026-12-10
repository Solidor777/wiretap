/**
 * The shipped `update_matching` script: it changes every document a search matches through the core op
 * (`ctx.core.updateMatching`, `matching.js`). The definition is in `matchDefinitions.js`.
 */

/**
 * Change every document the arguments' search matches.
 * @param {Omit<Parameters<typeof import('~/bridge/scripts/matching.js').updateMatching>[0], 'signal'>} args - The
 * validated arguments.
 * @param {import('~/bridge/scripts/ctx.js').ScriptContext} ctx - The call context; `ctx.core.updateMatching` changes
 * the documents with the call's approval, and `ctx.signal` stops the search when the call ends.
 * @returns {Promise<import('~/bridge/scripts/matching.js').UpdateMatchingResult>} The dry-run count and names, or how
 * many documents changed and the failures.
 */
export function updateMatchingHandler(args, ctx) {
   return ctx.core.updateMatching({
      ...args,
      signal: ctx.signal,
   });
}
