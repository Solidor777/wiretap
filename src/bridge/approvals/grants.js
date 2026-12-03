/**
 * @typedef {object} GrantStore
 * @property {(connection: string | undefined, keys: string[], untilMs: number) => void} grant - Cover the keys for a
 * connection until the time.
 * @property {(connection: string | undefined, key: string) => boolean} covers - Whether a live grant covers the key.
 * @property {(connection: string | undefined, keys: string[]) => boolean} coversAll - Whether live grants cover every
 * key; false for an empty list.
 */

/**
 * Make a store of "Approve for this turn" grants. A grant belongs to one MCP session's connection key and lapses at
 * its end time; grants live in this client's memory only. A call with no connection key can neither hold nor use one.
 * @param {object} [options] - Store settings; the clock is injected so tests control when a grant lapses.
 * @param {() => number} [options.now] - The time source in milliseconds (default `Date.now`).
 * @returns {GrantStore} An empty store that holds grants per connection key.
 */
export function createGrantStore({ now = Date.now } = {}) {
   /** @type {Map<string, Map<string, number>>} The end time of each covered key, per connection key. */
   const grants = new Map();

   /**
    * Whether a live grant covers the key.
    * @param {string | undefined} connection - The connection key of the asking MCP session.
    * @param {string} key - The need key, `<area>.<action>`.
    * @returns {boolean} True while the clock is before the grant's end.
    */
   function covers(connection, key) {
      if (connection === undefined) {
         return false;
      }
      const until = grants.get(connection)?.get(key);
      return until !== undefined && now() < until;
   }

   return {
      grant(connection, keys, untilMs) {
         if (connection === undefined) {
            return;
         }
         const held = grants.get(connection) ?? new Map();
         for (const key of keys) {
            held.set(key, untilMs);
         }
         grants.set(connection, held);
      },
      covers,
      coversAll(connection, keys) {
         return keys.length > 0 && keys.every((key) => covers(connection, key));
      },
   };
}

/**
 * The grants of this GM client.
 * @type {GrantStore}
 */
export const approvalGrants = createGrantStore();
