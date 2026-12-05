/**
 * @typedef {object} DeadlineTimers
 * @property {(callback: () => void, delayMs: number) => unknown} setTimeout - Start a timer.
 * @property {(handle: unknown) => void} clearTimeout - Stop a timer.
 * @property {() => number} now - The clock in milliseconds.
 */

/**
 * @typedef {object} CallDeadline
 * @property {() => void} pause - Stop the clock while the call waits for a person; pauses nest.
 * @property {() => void} resume - End one pause; the clock runs again when the last pause ends.
 * @property {() => number} remaining - The time the call has left, in milliseconds, paused time excluded.
 * @property {() => void} clear - Stop the deadline for good; it never fires and a later resume starts nothing.
 */

/**
 * @typedef {object} CallDeadlineOptions
 * @property {number} limitMs - The time the call may run, in milliseconds, paused time excluded.
 * @property {() => void} onExpire - Called once when the time is used up.
 * @property {() => void} [onPause] - Called when the first pause starts (the pause depth goes from 0 to 1).
 * @property {(remainingMs: number) => void} [onResume] - Called with the time left when the last pause ends (the
 * pause depth goes from 1 to 0).
 * @property {DeadlineTimers} [timers] - The timer functions and clock (default: the global ones, read at call time).
 */

/**
 * The global timer functions and clock, looked up on each call so a test's fake timers apply.
 * @type {DeadlineTimers}
 */
const GLOBAL_TIMERS = Object.freeze({
   setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
   clearTimeout: (handle) => globalThis.clearTimeout(handle),
   now: () => Date.now(),
});

/**
 * Create the time limit of one tool call. It is a timer that can be paused: while a person (the GM, or the person in
 * the MCP client of an agent client) decides on a write approval the limit does not run, so the call is not timed out
 * for the person's time. Pauses nest (a depth count), because a handler may have several writes waiting at once; the
 * timer runs only at depth 0.
 * @param {CallDeadlineOptions} options - The limit, the expiry callback, the pause hooks and the timers.
 * @returns {CallDeadline} The deadline, already running.
 */
export function createCallDeadline({ limitMs, onExpire, onPause, onResume, timers = GLOBAL_TIMERS }) {
   /** @type {number} The time left as of `startedAt`; while paused, the time left. */
   let leftMs = limitMs;

   /** @type {number} When the timer last started. */
   let startedAt = timers.now();

   /** @type {number} How many pauses are open. */
   let depth = 0;

   /** @type {boolean} Whether the deadline expired or was cleared; neither can start the timer again. */
   let finished = false;

   /** @type {unknown} The handle of the running timer. */
   let handle;

   /**
    * Start the timer for the time left.
    * @returns {void}
    */
   function start() {
      startedAt = timers.now();
      handle = timers.setTimeout(() => {
         finished = true;
         leftMs = 0;
         onExpire();
      }, leftMs);
   }

   /**
    * The time left now.
    * @returns {number} Milliseconds, at least 0; the value at the pause while paused.
    */
   function remaining() {
      return depth > 0 || finished ? leftMs : Math.max(0, leftMs - (timers.now() - startedAt));
   }

   start();

   return {
      pause() {
         if (depth === 0 && !finished) {
            leftMs = remaining();
            timers.clearTimeout(handle);
         }
         depth += 1;
         if (depth === 1) {
            onPause?.();
         }
      },
      resume() {
         depth -= 1;
         if (depth !== 0) {
            return;
         }
         if (!finished) {
            start();
         }
         onResume?.(remaining());
      },
      remaining,
      clear() {
         leftMs = remaining();
         finished = true;
         timers.clearTimeout(handle);
      },
   };
}
