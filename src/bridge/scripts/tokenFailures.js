/**
 * The per-subject failures of a call that writes for tokens or actors: the first failure of each subject, in the order
 * they happened, and the `failed` and `failures` fields a result carries when any subject failed. The failures are
 * keyed by `token` or `actor`, never `uuid`, so the write log does not list a failed subject as written.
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
 * @typedef {object} SubjectFailure
 * @property {string} [token] - The id of the token whose write failed; the key of a record made with `token`.
 * @property {string} [actor] - The uuid of the actor whose write failed; the key of a record made with `actor`.
 * @property {string} code - The error code.
 * @property {string} message - The error text, at most `FAILURE_MESSAGE_MAX_BYTES` UTF-8 bytes.
 */

/**
 * @typedef {object} SubjectFailures
 * @property {(subject: string, error: unknown) => void} record - Records what a subject's write threw, unless the
 * subject already has a failure.
 * @property {(subject: string, message: string) => void} notApplied - Records `WRITE_NOT_APPLIED` with a text, unless
 * the subject already has a failure.
 * @property {() => number} count - How many subjects failed.
 * @property {() => { failed?: number, failures?: SubjectFailure[] }} fields - The result fields: the count and the
 * first `FAILURES_MAX` failures, or no field when no subject failed.
 */

/**
 * Make the failure record of one call.
 * @param {'token' | 'actor'} [key] - The field that names the failed subject, first in each failure: `token` for a
 * token id, `actor` for an actor uuid.
 * @returns {SubjectFailures} The empty record.
 */
export function createSubjectFailures(key = 'token') {
   /** @type {Map<string, SubjectFailure>} The first failure of each subject, in the order they happened. */
   const failures = new Map();
   /**
    * Record what a subject's write threw, unless the subject already has a failure.
    * @param {string} subject - The token id or actor uuid of the subject.
    * @param {unknown} error - What its write threw.
    * @returns {void}
    */
   const record = (subject, error) => {
      if (!failures.has(subject)) {
         failures.set(subject, {
            [key]: subject,
            code: error instanceof ScriptError ? error.code : 'OP_FAILED',
            message: cleanForLog(String(error?.message ?? error), FAILURE_MESSAGE_MAX_BYTES),
         });
      }
   };
   return {
      record,
      notApplied: (subject, message) => record(subject, new ScriptError('WRITE_NOT_APPLIED', message)),
      count: () => failures.size,
      fields: () => (failures.size === 0
         ? {}
         : {
            failed: failures.size,
            failures: [...failures.values()].slice(0, FAILURES_MAX),
         }),
   };
}
