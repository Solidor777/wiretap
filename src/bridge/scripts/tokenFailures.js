/**
 * The per-token failures of a scene building call: the first failure of each token, in the order they happened, and the
 * `failed` and `failures` fields a result carries when any token failed. The failures are keyed by `token`, not
 * `uuid`, so the write log does not list a failed token as written.
 */

import { cleanForLog } from '$shared/logText.js';
import { ScriptError } from '~/bridge/scripts/registry.js';

/**
 * The most failures a result lists; `failed` carries the true count.
 * @type {number}
 */
const FAILURES_MAX = 10;

/**
 * The longest failure message in a result, in UTF-8 bytes.
 * @type {number}
 */
const FAILURE_MESSAGE_MAX_BYTES = 120;

/**
 * The failure text of a token Foundry made no combatant for.
 * @type {string}
 */
export const NOT_IN_COMBAT = 'Foundry did not add the token to the scene combat.';

/**
 * @typedef {object} TokenFailure
 * @property {string} token - The id of the token whose write failed.
 * @property {string} code - The error code.
 * @property {string} message - The error text, at most `FAILURE_MESSAGE_MAX_BYTES` UTF-8 bytes.
 */

/**
 * @typedef {object} TokenFailures
 * @property {(token: string, error: unknown) => void} record - Records what a token's write threw, unless the token
 * already has a failure.
 * @property {(token: string, message: string) => void} notApplied - Records `WRITE_NOT_APPLIED` with a text, unless the
 * token already has a failure.
 * @property {() => number} count - How many tokens failed.
 * @property {() => { failed?: number, failures?: TokenFailure[] }} fields - The result fields: the count and the first
 * `FAILURES_MAX` failures, or no field when no token failed.
 */

/**
 * Make the failure record of one call.
 * @returns {TokenFailures} The empty record.
 */
export function createTokenFailures() {
   /** @type {Map<string, TokenFailure>} The first failure of each token, in the order they happened. */
   const failures = new Map();
   /**
    * Record what a token's write threw, unless the token already has a failure.
    * @param {string} token - The id of the token.
    * @param {unknown} error - What its write threw.
    * @returns {void}
    */
   const record = (token, error) => {
      if (!failures.has(token)) {
         failures.set(token, {
            token,
            code: error instanceof ScriptError ? error.code : 'OP_FAILED',
            message: cleanForLog(String(error?.message ?? error), FAILURE_MESSAGE_MAX_BYTES),
         });
      }
   };
   return {
      record,
      notApplied: (token, message) => record(token, new ScriptError('WRITE_NOT_APPLIED', message)),
      count: () => failures.size,
      fields: () => (failures.size === 0
         ? {}
         : {
            failed: failures.size,
            failures: [...failures.values()].slice(0, FAILURES_MAX),
         }),
   };
}
