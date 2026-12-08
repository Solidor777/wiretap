/**
 * The worker that tests texts against a regular expression pattern: `find_files` names against a `/pattern/` and
 * `search_documents` values against a `~` or `!~` filter pattern. A pattern can take exponential time on some
 * texts (catastrophic backtracking), so it runs in a dedicated worker off the GM tab's main thread, which the call
 * stops with `terminate` when the test does not finish in time. The worker's code is a function in this file, loaded
 * from a `data:` URL, so it ships inside `dist/index.js` with no extra file and no dynamic import.
 */

/**
 * A matcher over one dedicated worker.
 * @typedef {object} PatternMatcher
 * @property {(names: string[], timeoutMs: number) => Promise<boolean[] | null>} test - Whether each name matches,
 * in order, or `null` when the worker did not answer within `timeoutMs` (the worker is then terminated) or the
 * matcher was closed before or while the test ran.
 * @property {() => void} close - Terminates the worker; calling it again does nothing.
 */

/**
 * The worker's code: it compiles the pattern once with the flags sent and answers each list of names with a list of
 * results. It runs in the worker scope, so it must not reference anything outside its own body.
 * @returns {void}
 */
function patternWorker() {
   /** @type {RegExp | undefined} The compiled pattern, made from the first message. */
   let pattern;
   globalThis.onmessage = (event) => {
      pattern ??= new RegExp(event.data.body, event.data.flags);
      globalThis.postMessage(event.data.names.map((name) => pattern.test(name)));
   };
}

/**
 * The `data:` URL the workers load: the worker function, called at once.
 * @type {string}
 */
const WORKER_URL = `data:text/javascript;charset=utf-8,${encodeURIComponent(`(${patternWorker.toString()})();`)}`;

/**
 * Make a matcher for one pattern body. The body is compiled already on the main thread with the same flags, so it is a
 * valid pattern.
 * @param {string} body - The text between the slashes of a `/pattern/`.
 * @param {{ Worker: typeof Worker }} [deps] - The worker constructor; the browser's by default.
 * @param {string} [flags] - The regular expression flags; `i` (ignore case) by default, as `find_files` uses.
 * @returns {PatternMatcher} The matcher; its caller closes it when its work ends.
 */
export function createPatternMatcher(body, deps = { Worker: globalThis.Worker }, flags = 'i') {
   /** @type {Worker} The worker that runs the pattern. */
   const worker = new deps.Worker(WORKER_URL);
   /** @type {boolean} Whether the worker is terminated. */
   let closed = false;
   /** @type {((answer: boolean[] | null) => void) | undefined} Settles the running test. */
   let settle;
   /** @type {ReturnType<typeof setTimeout> | undefined} The running test's time limit. */
   let timer;

   /**
    * Settle the running test, if any, and clear its time limit.
    * @param {boolean[] | null} answer - The worker's answer, or `null` when it did not finish.
    * @returns {void}
    */
   function finish(answer) {
      clearTimeout(timer);
      /** @type {((answer: boolean[] | null) => void) | undefined} The running test's settle function. */
      const done = settle;
      settle = undefined;
      done?.(answer);
   }

   /**
    * Terminate the worker once and settle a running test with `null`.
    * @returns {void}
    */
   function close() {
      if (closed) {
         return;
      }
      closed = true;
      worker.terminate();
      finish(null);
   }

   worker.onmessage = (event) => {
      finish(event.data);
   };

   return {
      test(names, timeoutMs) {
         // A closed matcher has no worker to answer and no close left to settle a test, so it answers at once.
         if (closed) {
            return Promise.resolve(null);
         }
         return new Promise((resolve) => {
            settle = resolve;
            timer = setTimeout(close, timeoutMs);
            worker.postMessage({
               body,
               flags,
               names,
            });
         });
      },
      close,
   };
}
