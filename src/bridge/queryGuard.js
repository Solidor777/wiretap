/**
 * The one registration path for every Wiretap user query in `CONFIG.queries`: Wiretap's own and those add-ons register
 * through the plugin API. Foundry lets players query users by default (`QUERY_USER`), so every handler registered here
 * is wrapped in one GM check that refuses a sender who is not a GM before the handler runs. No other file assigns a
 * `CONFIG.queries` entry (`tests/unit/queryGuard.test.js` scans `src/` for it).
 */

/**
 * The code a guarded query answers to a sender who is not a GM.
 * @type {string}
 */
export const QUERY_DENIED = 'QUERY_DENIED';

/**
 * The prefix every query name registered here starts with.
 * @type {string}
 */
const QUERY_PREFIX = 'wiretap.';

/**
 * @typedef {object} QueryContext
 * @property {{ isGM?: boolean }} [user] - The sending user, set by the server from the authenticated socket.
 * @property {number} [timeout] - The timeout the sender set, in milliseconds.
 */

/**
 * @typedef {(data: unknown, context: QueryContext) => unknown} QueryHandler
 * A `CONFIG.queries` handler: Foundry calls it with the sender's data and the query context.
 */

/**
 * Wrap a query handler in the GM check. The refusal is an answer, not a throw: Foundry would pass a thrown error to
 * the sender as text only, losing the code.
 * @param {QueryHandler} handler - The handler a GM sender reaches.
 * @returns {(data: unknown, context: QueryContext) => Promise<unknown>} The guarded handler: `{ ok: false, code:
 * 'QUERY_DENIED', message }` when the sender is not a GM or there is no sender, else the handler's answer.
 */
export function guardQuery(handler) {
   return async (data, context) => {
      if (context?.user?.isGM !== true) {
         return {
            ok: false,
            code: QUERY_DENIED,
            message: 'Only a GM may send this request.',
         };
      }
      return handler(data, context);
   };
}

/**
 * Register one Wiretap query in `CONFIG.queries` behind the GM check.
 * @param {string} name - The query name; it must start with `wiretap.`.
 * @param {QueryHandler} handler - The handler a GM sender reaches.
 * @returns {void}
 * @throws {TypeError} When the name is outside the `wiretap.` namespace.
 */
export function registerQuery(name, handler) {
   if (typeof name !== 'string' || !name.startsWith(QUERY_PREFIX)) {
      throw new TypeError(`A Wiretap query name must start with "${QUERY_PREFIX}".`);
   }
   CONFIG.queries[name] = guardQuery(handler);
}
