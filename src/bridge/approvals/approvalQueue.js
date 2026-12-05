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
 * @typedef {object} QueueTimers
 * @property {(callback: () => void, delayMs: number) => unknown} setTimeout - Start a timer.
 * @property {(handle: unknown) => void} clearTimeout - Stop a timer.
 */

/**
 * @typedef {object} QueueEntry
 * @property {ApprovalRequest} request - The request waiting or shown.
 * @property {(answer: ApprovalAnswer) => void} resolve - Settles the promise `request` returned.
 * @property {(answer: ApprovalAnswer) => void} [finish] - Set while the question is shown: settles the entry
 * and closes the question.
 * @property {() => void} unlisten - Removes the abort listener of the request's signal.
 */

/**
 * @typedef {object} WindowHandle
 * @property {() => void} close - Close the window without answering.
 */

/**
 * @typedef {object} ApprovalQueueOptions
 * @property {(request: ApprovalRequest, onAnswer: (answer: 'once' | 'turn' | 'deny', cause?: ApprovalAnswer['cause'])
 * => void) => WindowHandle} open - Show the approval question; `onAnswer` takes the answer and, for a deny, its cause
 * (`denied` when none is given). It may answer before it returns.
 * @property {import('~/bridge/approvals/grants.js').GrantStore} grants - The turn grants, re-checked when a
 * request's turn comes.
 * @property {import('~/bridge/approvals/callApproval.js').ApprovalRoute} route - Who this queue asks; set on every
 * answer it gives, so a deny text names them.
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
 * @typedef {object} ApprovalQueue
 * @property {(request: ApprovalRequest) => Promise<ApprovalAnswer>} request - Queue a request; resolves once it is
 * settled.
 * @property {() => boolean} idle - True when no request waits and none is shown.
 */

/**
 * Make a queue that shows one approval question at a time, first come first served. A request is settled by the
 * first of: the opener's answer (a window's button or close, or the sidecar's answer), `APPROVAL_WAIT_MS` elapsing
 * after the question was shown, or its signal aborting. A request whose keys a turn grant covers when its turn comes
 * is settled without a question, so grants made by an earlier answer apply to the requests queued behind it. Every
 * answer carries the queue's `route`.
 * @param {ApprovalQueueOptions} options - The question opener, the grant store, the route and the timers.
 * @returns {ApprovalQueue} An empty queue whose `request` settles each request in turn.
 */
export function createApprovalQueue({ open, grants, route, timers = GLOBAL_TIMERS }) {
   /** @type {QueueEntry[]} The entries waiting for their turn, first in first out. */
   const waiting = [];

   /** @type {boolean} Whether an entry is being handled (its question shown or about to be); false once it settles. */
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
          * @param {boolean} closeWindow - Whether the queue closes the question (false when the answer came from it).
          * @returns {void}
          */
         const settle = (answer, closeWindow) => {
            if (settled) {
               return;
            }
            settled = true;
            busy = false;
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
            settle({
               answer: 'deny',
               cause: 'cancelled',
            }, false);
            return;
         }
         if (grants.coversAll(request.connection, request.keys)) {
            settle({ answer: 'covered' }, false);
            return;
         }
         entry.finish = (answer) => settle(answer, true);
         // The timer starts before the opener runs, so an opener that answers at once leaves no timer behind.
         timer = timers.setTimeout(() => settle({
            answer: 'deny',
            cause: 'timeout',
         }, true), APPROVAL_WAIT_MS);
         shown = open(request, (answer, cause) => {
            settle(answer === 'deny' ? {
               answer,
               cause: cause ?? 'denied',
            } : { answer }, false);
         });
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
      run(next).then(pump);
   }

   return {
      idle() {
         return !busy && waiting.length === 0;
      },
      request(request) {
         return new Promise((resolve) => {
            /** @type {QueueEntry} The new entry. */
            const entry = {
               request,
               // Adds the route without a promise step: the asker's continuation must still run before the next
               // question starts.
               resolve: (answer) => resolve({
                  ...answer,
                  route,
               }),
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
                  entry.resolve({
                     answer: 'deny',
                     cause: 'cancelled',
                  });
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
 * The window queue of this GM client: it shows each approval in a `WriteApprovalApp` window, one at a time.
 * @type {ApprovalQueue}
 */
const windowQueue = createApprovalQueue({
   open: openWriteApproval,
   grants: approvalGrants,
   route: 'window',
});

/**
 * Asks the GM in front of this client about writes, in the approval window.
 * @type {{ request: (request: ApprovalRequest) => Promise<ApprovalAnswer> }}
 */
export const windowApprovals = {
   request: windowQueue.request,
};
