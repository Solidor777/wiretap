import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createPatternMatcher } from '~/bridge/scripts/patternMatcher.js';

/**
 * A stand-in for the browser `Worker` that never answers: every worker it makes is recorded, and its `terminate` is a
 * spy, so a test can see a stuck pattern stopped.
 */
class SilentWorker {
   /** @type {SilentWorker[]} Every worker made since the test began. */
   static made = [];

   /**
    * Record the new worker.
    * @param {...unknown} args - The constructor arguments, kept for inspection.
    */
   constructor(...args) {
      /** @type {unknown[]} The constructor arguments. */
      this.args = args;
      /** @type {import('vitest').Mock} The message sink; nothing is ever answered. */
      this.postMessage = vi.fn();
      /** @type {import('vitest').Mock} The stop spy. */
      this.terminate = vi.fn();
      /** @type {((event: MessageEvent) => void) | null} The answer handler the matcher sets. */
      this.onmessage = null;
      /** @type {((event: ErrorEvent) => void) | null} The error handler the matcher may set. */
      this.onerror = null;
      SilentWorker.made.push(this);
   }

   /**
    * Accept a listener the way a browser worker does; a silent worker never calls it.
    * @returns {void}
    */
   addEventListener() {}

   /**
    * Drop a listener the way a browser worker does.
    * @returns {void}
    */
   removeEventListener() {}
}

/**
 * The total `terminate` calls over every worker made.
 * @returns {number} How many times a worker was stopped.
 */
function terminations() {
   return SilentWorker.made.reduce((total, worker) => total + worker.terminate.mock.calls.length, 0);
}

beforeEach(() => {
   SilentWorker.made = [];
   vi.useFakeTimers();
});

afterEach(() => {
   vi.useRealTimers();
});

describe('createPatternMatcher', () => {
   it('resolves null when the worker has not answered within timeoutMs, and terminates the worker', async () => {
      /** @type {ReturnType<typeof createPatternMatcher>} The matcher over a silent worker. */
      const matcher = createPatternMatcher('(a+)+b', { Worker: SilentWorker });
      /** @type {boolean[] | null | undefined} The test's answer, once it settles. */
      let answer;
      /** @type {Promise<void>} The pending test. */
      const pending = matcher.test(['a'.repeat(35)], 100).then((value) => {
         answer = value;
      });
      await vi.advanceTimersByTimeAsync(99);
      expect(answer).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      await pending;
      expect(answer).toBeNull();
      expect(SilentWorker.made.length).toBeGreaterThan(0);
      expect(terminations()).toBe(1);
   });

   it('close after a timeout does not stop the worker a second time', async () => {
      /** @type {ReturnType<typeof createPatternMatcher>} The matcher over a silent worker. */
      const matcher = createPatternMatcher('(a+)+b', { Worker: SilentWorker });
      /** @type {Promise<boolean[] | null>} The pending test. */
      const pending = matcher.test(['a'.repeat(35)], 100);
      await vi.advanceTimersByTimeAsync(100);
      await expect(pending).resolves.toBeNull();
      expect(() => matcher.close()).not.toThrow();
      expect(() => matcher.close()).not.toThrow();
      expect(terminations()).toBe(1);
   });

   it('a test started after close resolves null at once', async () => {
      /** @type {ReturnType<typeof createPatternMatcher>} The matcher over a silent worker, closed before the test. */
      const matcher = createPatternMatcher('goblin', { Worker: SilentWorker });
      matcher.close();
      /** @type {boolean[] | null | undefined} The test's answer, once it settles. */
      let answer;
      matcher.test(['goblin.png'], 1000).then((value) => {
         answer = value;
      });
      // Only the promise queue runs; no timer is advanced.
      await vi.advanceTimersByTimeAsync(0);
      expect(answer).toBeNull();
      expect(terminations()).toBe(1);
   });

   it('close is idempotent', async () => {
      /** @type {ReturnType<typeof createPatternMatcher>} The matcher over a silent worker. */
      const matcher = createPatternMatcher('goblin', { Worker: SilentWorker });
      /** @type {Promise<boolean[] | null>} A test left pending when the matcher closes. */
      const pending = matcher.test(['goblin.png'], 1000);
      matcher.close();
      matcher.close();
      expect(terminations()).toBe(1);
      // What a test left pending at close settles to is not pinned; a rejection is not left unhandled.
      pending.catch(() => undefined);
      await vi.advanceTimersByTimeAsync(1000);
      expect(terminations()).toBe(1);
   });
});

/**
 * A stand-in for the browser `Worker` that runs the matcher's real worker code in-process: it decodes the `data:` URL
 * it is given, runs that code against a scope of its own, and records every message the matcher sends.
 */
class InProcessWorker {
   /** @type {InProcessWorker[]} Every worker made since the test began. */
   static made = [];

   /**
    * Run the worker code from the `data:` URL against a private scope.
    * @param {string} url - The `data:` URL the matcher loads.
    */
   constructor(url) {
      /** @type {unknown[]} Every message the matcher sent. */
      this.sent = [];
      /** @type {import('vitest').Mock} The stop spy. */
      this.terminate = vi.fn();
      /** @type {((event: { data: unknown }) => void) | null} The answer handler the matcher sets. */
      this.onmessage = null;
      /**
       * The worker's own global scope: the handler the worker code sets and the answer channel back to the matcher.
       * @type {{ onmessage: ((event: { data: unknown }) => void) | null, postMessage: (data: unknown) => void }}
       */
      this.scope = {
         onmessage: null,
         postMessage: (data) => {
            queueMicrotask(() => this.onmessage?.({ data }));
         },
      };
      /** @type {string} The worker code carried by the URL. */
      const code = decodeURIComponent(url.slice(url.indexOf(',') + 1));
      // The worker code reads and sets `globalThis`; the parameter of that name gives it this worker's scope instead.
      new Function('globalThis', code)(this.scope);
      InProcessWorker.made.push(this);
   }

   /**
    * Hand a message to the worker code.
    * @param {unknown} data - What the matcher sends: the pattern body, its flags and the values to test.
    * @returns {void}
    */
   postMessage(data) {
      this.sent.push(data);
      this.scope.onmessage({ data });
   }
}

describe('createPatternMatcher flags', () => {
   beforeEach(() => {
      InProcessWorker.made = [];
   });

   it('compiles with the flags given, i by default', async () => {
      /** @type {ReturnType<typeof createPatternMatcher>} A matcher with the default flags. */
      const ignoring = createPatternMatcher('gob', { Worker: InProcessWorker });
      await expect(ignoring.test([
         'Gob',
         'orc',
      ], 1000)).resolves.toEqual([
         true,
         false,
      ]);
      expect(InProcessWorker.made[0].sent[0]).toMatchObject({
         body: 'gob',
         flags: 'i',
      });
      ignoring.close();
      /** @type {ReturnType<typeof createPatternMatcher>} A case-sensitive matcher. */
      const exact = createPatternMatcher('gob', { Worker: InProcessWorker }, '');
      await expect(exact.test([
         'Gob',
         'gob',
      ], 1000)).resolves.toEqual([
         false,
         true,
      ]);
      expect(InProcessWorker.made[1].sent[0]).toMatchObject({
         body: 'gob',
         flags: '',
      });
      exact.close();
   });
});
