import { APPROVAL_ANSWERS, APPROVAL_ASK_CAUSES } from '$shared/approvalAsk.js';
import { BRIDGE_APPROVAL_ASK } from '$shared/protocol.js';
import { createApprovalQueue } from '~/bridge/approvals/approvalQueue.js';
import { approvalGrants } from '~/bridge/approvals/grants.js';

/**
 * @typedef {import('~/bridge/approvals/callApproval.js').ApprovalRequest} ApprovalRequest
 */

/**
 * @typedef {import('~/bridge/approvals/callApproval.js').ApprovalAnswer} ApprovalAnswer
 */

/**
 * The part of a Socket.IO client socket the sidecar approvals use.
 * @typedef {object} ApprovalSocket
 * @property {boolean} connected - Whether the socket is connected to the sidecar.
 * @property {(event: string, payload: import('$shared/protocol.js').BridgeApprovalAsk, ack: (value: unknown) => void)
 * => void} emit - Send an event with an ack callback.
 */

/**
 * @typedef {object} SidecarApprovalsOptions
 * @property {import('~/bridge/approvals/grants.js').GrantStore} grants - The turn grants, re-checked before each
 * question.
 * @property {import('~/bridge/approvals/approvalQueue.js').QueueTimers} [timers] - The timer functions of the queues.
 * @property {() => ApprovalSocket | undefined} getSocket - The socket to the sidecar, read when a question is asked.
 */

/**
 * Ask one approval question through the sidecar, which puts it to the person in the MCP session that made the call. The
 * sidecar's ack is the answer; an ack that is not `{ answer: 'once' | 'turn' | 'deny' }` is a cancelled deny, and so is
 * a socket that is not connected. The ack's cause is passed on only when it is one of `APPROVAL_ASK_CAUSES`; any other
 * cause is passed on as undefined, which the queue reads as a plain denial. The returned handle's `close` does nothing:
 * the sidecar ends its question when the call ends.
 * @param {() => ApprovalSocket | undefined} getSocket - The socket to the sidecar.
 * @param {ApprovalRequest} request - The request to ask about.
 * @param {(answer: 'once' | 'turn' | 'deny', cause?: ApprovalAnswer['cause']) => void} onAnswer - Takes the answer.
 * @returns {import('~/bridge/approvals/approvalQueue.js').WindowHandle} The question's handle.
 */
function askSidecar(getSocket, request, onAnswer) {
   /** @type {ApprovalSocket | undefined} The socket to the sidecar. */
   const socket = getSocket();
   if (socket?.connected !== true) {
      onAnswer('deny', 'cancelled');
   } else {
      /** @type {import('$shared/protocol.js').BridgeApprovalAsk} The ask, with a `detail` only when given. */
      const payload = {
         requestId: request.requestId,
         connection: request.connection,
         rows: request.rows,
         reason: request.reason,
      };
      if (request.detail !== undefined) {
         payload.detail = request.detail;
      }
      socket.emit(
         BRIDGE_APPROVAL_ASK,
         payload,
         (ack) => {
            if (APPROVAL_ANSWERS.includes(ack?.answer)) {
               onAnswer(ack.answer, APPROVAL_ASK_CAUSES.includes(ack.cause) ? ack.cause : undefined);
               return;
            }
            onAnswer('deny', 'cancelled');
         },
      );
   }
   return { close() {} };
}

/**
 * Make the approvals of an agent client: each question goes to the sidecar instead of a window. Each connection key
 * (MCP session) has its own queue, so one session asks one question at a time, first come first served, with its turn
 * grants re-checked before each, and two sessions never wait on each other. A queue is dropped once it is idle after
 * an answer; a request with no connection key is asked in a one-off queue of its own.
 * @param {SidecarApprovalsOptions} options - The grants, the timers and the socket source.
 * @returns {{ request: (request: ApprovalRequest) => Promise<ApprovalAnswer> }} An object whose `request` asks the
 * sidecar in the queue of the request's connection key.
 */
export function createSidecarApprovals({ grants, timers, getSocket }) {
   /** @type {Map<string, import('~/bridge/approvals/approvalQueue.js').ApprovalQueue>} The queue of each key. */
   const queues = new Map();

   /**
    * Make a queue whose questions go to the sidecar.
    * @returns {import('~/bridge/approvals/approvalQueue.js').ApprovalQueue} The new queue.
    */
   const createQueue = () => createApprovalQueue({
      open: (request, onAnswer) => askSidecar(getSocket, request, onAnswer),
      grants,
      route: 'client',
      timers,
   });

   return {
      // Returns the queue's own promise, never a wrapper: the asker's continuation (which stores a turn grant) must
      // run before the queue's next question starts, and each extra promise step would put it after that start.
      request(request) {
         if (request.connection === undefined) {
            return createQueue().request(request);
         }
         /** @type {string} The connection key of the asking MCP session. */
         const key = request.connection;
         /** @type {import('~/bridge/approvals/approvalQueue.js').ApprovalQueue} The queue of this key. */
         const queue = queues.get(key) ?? createQueue();
         queues.set(key, queue);
         /** @type {Promise<ApprovalAnswer>} The answer to the request, from the queue. */
         const answer = queue.request(request);
         answer.then(() => {
            if (queues.get(key) === queue && queue.idle()) {
               queues.delete(key);
            }
         });
         return answer;
      },
   };
}

/**
 * The socket to the sidecar the agent client's questions go on; set by the bridge on each wiring.
 * @type {ApprovalSocket | undefined}
 */
let approvalSocket;

/**
 * Hold the socket to the sidecar the approval questions of an agent client go on.
 * @param {ApprovalSocket} socket - The bridge's socket.
 * @returns {void}
 */
export function setApprovalSocket(socket) {
   approvalSocket = socket;
}

/**
 * The sidecar approvals of this client, over its turn grants and the socket held by `setApprovalSocket`.
 * @type {{ request: (request: ApprovalRequest) => Promise<ApprovalAnswer> }}
 */
export const sidecarApprovals = createSidecarApprovals({
   grants: approvalGrants,
   getSocket: () => approvalSocket,
});
