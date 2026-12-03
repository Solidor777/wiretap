import { APPROVAL_WAIT_MS } from '$shared/writePermissions.js';
import { openWriteApproval } from '~/apps/WriteApprovalApp.js';
import { approvalGrants } from '~/bridge/approvals/grants.js';

/**
 * @typedef {import('~/bridge/approvals/callApproval.js').ApprovalRequest} ApprovalRequest
 */

/**
 * @typedef {import('~/bridge/approvals/callApproval.js').ApprovalAnswer} ApprovalAnswer
 */

/**
 * @typedef {import('~/bridge/approvals/callApproval.js').ApprovalService} ApprovalService
 */

/**
 * @typedef {object} QueueTimers
 * @property {(callback: () => void, delayMs: number) => unknown} setTimeout - Start a timer.
 * @property {(handle: unknown) => void} clearTimeout - Stop a timer.
 */

/**
 * @typedef {object} QueueEntry
 * @property {ApprovalRequest} request - The request waiting or shown.
 * @property {(answer: ApprovalAnswer) => void} resolve - Settles the promise `request` returned.
 * @property {(answer: ApprovalAnswer) => void} [finish] - Set while the window is shown: settles the entry and
 * closes the window.
 * @property {() => void} unlisten - Removes the abort listener of the request's signal.
 */

/**
 * @typedef {object} WindowHandle
 * @property {() => void} close - Close the window without answering.
 */

/**
 * @typedef {object} ApprovalQueueOptions
 * @property {(request: ApprovalRequest, onAnswer: (answer: 'once' | 'turn' | 'deny', cause?: 'closed') => void) =>
 * WindowHandle} open - Show the approval window.
 * @property {import('~/bridge/approvals/grants.js').GrantStore} grants - The turn grants, re-checked when a
 * request's turn comes.
 * @property {QueueTimers} [timers] - The timer functions (default: the global ones, read at call time).
 */

/**
 * The global timer functions, looked up on each call so a test's fake timers apply.
 * @type {QueueTimers}
 */
const GLOBAL_TIMERS = Object.freeze({
   setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
   clearTimeout: (handle) => globalThis.clearTimeout(handle),
});

/**
 * Make a queue that shows one approval window at a time, first come first served. A request is settled by the
 * first of: the window's answer, the window closed by the GM, `APPROVAL_WAIT_MS` elapsing after the window was
 * shown, or its signal aborting. A request whose keys a turn grant covers when its turn comes is settled without a
 * window, so grants made by an earlier window apply to the requests queued behind it.
 * @param {ApprovalQueueOptions} options - The window opener, the grant store and the timers.
 * @returns {{ request: (request: ApprovalRequest) => Promise<ApprovalAnswer> }} The queue; `request` resolves once
 * the request is settled.
 */
export function createApprovalQueue({ open, grants, timers = GLOBAL_TIMERS }) {
   /** @type {QueueEntry[]} The entries waiting for their turn, first in first out. */
   const waiting = [];

   /** @type {boolean} Whether an entry is being handled (its window shown or about to be). */
   let busy = false;

   /**
    * Handle one entry from the moment its turn comes until it is settled and its window is closed.
    * @param {QueueEntry} entry - The entry whose turn it is.
    * @returns {Promise<void>} Resolves once the entry is settled.
    */
   function run(entry) {
      return new Promise((done) => {
         const { request } = entry;

         /** @type {boolean} Whether the entry is already settled; later answers are ignored. */
         let settled = false;

         /** @type {WindowHandle | undefined} The shown window, once `open` returned. */
         let shown;

         /** @type {unknown} The handle of the wait timer. */
         let timer;

         /**
          * Settle the entry once.
          * @param {ApprovalAnswer} answer - The answer to resolve the request with.
          * @param {boolean} closeWindow - Whether the queue closes the window (false when the GM already did).
          * @returns {void}
          */
         const settle = (answer, closeWindow) => {
            if (settled) {
               return;
            }
            settled = true;
            timers.clearTimeout(timer);
            entry.unlisten();
            entry.finish = undefined;
            if (closeWindow) {
               shown?.close();
            }
            entry.resolve(answer);
            done();
         };

         if (request.signal?.aborted === true) {
            settle({ answer: 'deny', cause: 'cancelled' }, false);
            return;
         }
         if (grants.coversAll(request.connection, request.keys)) {
            settle({ answer: 'covered' }, false);
            return;
         }
         entry.finish = (answer) => settle(answer, true);
         shown = open(request, (answer, cause) => {
            settle(answer === 'deny' ? { answer, cause: cause === 'closed' ? 'closed' : 'denied' } : { answer }, false);
         });
         timer = timers.setTimeout(() => settle({ answer: 'deny', cause: 'timeout' }, true), APPROVAL_WAIT_MS);
      });
   }

   /**
    * Show the next waiting entry when none is being handled.
    * @returns {void}
    */
   function pump() {
      if (busy) {
         return;
      }
      const next = waiting.shift();
      if (next === undefined) {
         return;
      }
      busy = true;
      run(next).then(() => {
         busy = false;
         pump();
      });
   }

   return {
      request(request) {
         return new Promise((resolve) => {
            /** @type {QueueEntry} The new entry. */
            const entry = {
               request,
               resolve,
               unlisten: () => request.signal?.removeEventListener('abort', onAbort),
            };

            /**
             * Settle the entry as a cancelled deny: at once when it is shown, and without ever showing it when it
             * still waits.
             * @returns {void}
             */
            function onAbort() {
               if (entry.finish !== undefined) {
                  entry.finish({ answer: 'deny', cause: 'cancelled' });
                  return;
               }
               const index = waiting.indexOf(entry);
               if (index !== -1) {
                  waiting.splice(index, 1);
                  entry.unlisten();
                  resolve({ answer: 'deny', cause: 'cancelled' });
               }
            }

            request.signal?.addEventListener('abort', onAbort);
            waiting.push(entry);
            pump();
         });
      },
   };
}

/**
 * The queue of this GM client: it shows each approval in a `WriteApprovalApp` window.
 * @type {{ request: (request: ApprovalRequest) => Promise<ApprovalAnswer> }}
 */
const queue = createApprovalQueue({
   open: openWriteApproval,
   grants: approvalGrants,
});

/**
 * Asks the GM about writes and holds the turn grants of this client.
 * @type {ApprovalService}
 */
export const approvalService = {
   request: queue.request,
   grants: approvalGrants,
};
