import { BRIDGE_REPLY_WAIT, REPLY_HOLD_MS, REPLY_HOLD_RENEW_MS } from '$shared/protocol.js';
import { cleanForLog } from '$shared/logText.js';

/**
 * The extra time, in milliseconds, the closing hold asks for beyond the call's remaining time. It matches the sidecar's
 * reply margin, so a reply sent as the call's own limit passes still arrives before the sidecar stops waiting for it.
 * @type {number}
 */
export const HOLD_END_MARGIN_MS = 2000;

/**
 * Longest refusal code echoed in the refusal warning, in UTF-8 bytes.
 * @type {number}
 */
const CODE_ECHO_MAX_BYTES = 64;

/**
 * @typedef {object} HoldTimers
 * @property {(callback: () => void, delayMs: number) => unknown} setInterval - Start a repeating timer.
 * @property {(handle: unknown) => void} clearInterval - Stop a repeating timer.
 */

/**
 * @typedef {object} HoldSocket
 * @property {boolean} connected - Whether the socket is connected now.
 * @property {(event: string, payload: object, ack: (answer: unknown) => void) => unknown} emit - Send an event with an
 * ack callback.
 */

/**
 * @typedef {object} ReplyHold
 * @property {() => void} begin - Ask the sidecar to keep waiting for this call's reply now and every
 * `REPLY_HOLD_RENEW_MS` until `end`.
 * @property {(remainingMs: number) => void} end - Stop renewing and tell the sidecar how long the call still has.
 */

/**
 * The global timer functions, looked up on each call so a test's fake timers apply.
 * @type {HoldTimers}
 */
const GLOBAL_TIMERS = Object.freeze({
   setInterval: (callback, delayMs) => globalThis.setInterval(callback, delayMs),
   clearInterval: (handle) => globalThis.clearInterval(handle),
});

/**
 * Create the reply hold of one invocation. While a call waits for a person (the GM's approval window, or the question
 * in the MCP client of an agent client) the sidecar's reply wait would run out, so the hold sends `BRIDGE_REPLY_WAIT`
 * requests that move the sidecar's timers for this request. Each request asks for `REPLY_HOLD_MS`, renewed every
 * `REPLY_HOLD_RENEW_MS`, so one missed renewal still leaves time. The closing request asks for the call's remaining
 * time plus `HOLD_END_MARGIN_MS`: it can only move the sidecar's timers to a moment after the call's own limit, never
 * before it. Nothing is sent while the socket is disconnected, because Socket.IO would buffer the event and deliver it
 * to the next connection. A refused request means the sidecar no longer waits for this call (it already answered the
 * agent, or this socket is no longer a registered GM endpoint), so the first refusal calls `onRefused`, which cancels
 * the call: a write after it would be a write the agent was told failed.
 * @param {HoldSocket} socket - The socket the invocation arrived on.
 * @param {string} requestId - The invocation's id, which the sidecar keys its timers by.
 * @param {object} [options] - How the hold reports and times.
 * @param {() => void} [options.onRefused] - Called once, at the first refused request.
 * @param {HoldTimers} [options.timers] - The timer functions (default: the global ones, read at call time).
 * @returns {ReplyHold} The hold; `begin` and `end` are plain functions that need no receiver.
 */
export function createReplyHold(socket, requestId, { onRefused, timers = GLOBAL_TIMERS } = {}) {
   /** @type {unknown} The handle of the renewal timer; undefined while no hold runs. */
   let renewal;

   /** @type {boolean} Whether a refusal was already logged and reported for this hold. */
   let warned = false;

   /**
    * Send one wait request.
    * @param {number} waitMs - How long, from now, the sidecar should keep waiting.
    * @returns {void}
    */
   function send(waitMs) {
      if (!socket.connected) {
         return;
      }
      socket.emit(BRIDGE_REPLY_WAIT, { requestId, waitMs }, (answer) => {
         if (answer?.ok === true || warned) {
            return;
         }
         warned = true;
         /** @type {string} The refusal code, cleaned and bounded. */
         const code = cleanForLog(answer?.error?.code ?? 'UNKNOWN', CODE_ECHO_MAX_BYTES);
         console.warn(`Wiretap | reply hold refused (${code})`);
         onRefused?.();
      });
   }

   return {
      begin() {
         send(REPLY_HOLD_MS);
         renewal = timers.setInterval(() => send(REPLY_HOLD_MS), REPLY_HOLD_RENEW_MS);
      },
      end(remainingMs) {
         timers.clearInterval(renewal);
         renewal = undefined;
         send(Math.max(1, Math.ceil(remainingMs)) + HOLD_END_MARGIN_MS);
      },
   };
}
