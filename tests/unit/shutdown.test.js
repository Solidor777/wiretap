// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import { awaitStartup, shutdown } from '../../server/shutdown.ts';

describe('shutdown', () => {
   afterEach(() => {
      vi.restoreAllMocks();
   });

   it('exits with code 0 only once the asynchronous dispose has ended', async () => {
      /** @type {string[]} The order in which the steps ran. */
      const order = [];
      /** @type {() => void} Resolves the promise the teardown returned. */
      let endDispose;
      const stopping = shutdown(
         () => {
            order.push('dispose');
            return new Promise((resolve) => {
               endDispose = resolve;
            });
         },
         () => order.push('exit'),
      );
      await new Promise((resolve) => setImmediate(resolve));
      expect(order).toEqual(['dispose']);
      endDispose();
      await stopping;
      expect(order).toEqual(['dispose', 'exit']);
   });

   it('logs the error and still exits with code 0 when dispose rejects', async () => {
      /** @type {import('vitest').MockInstance} Silences and records console.error output. */
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      /** @type {import('vitest').Mock} The exit function. */
      const exit = vi.fn();
      await shutdown(async () => {
         throw new Error('dispose failed');
      }, exit);
      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(exit).toHaveBeenCalledWith(0);
   });

   it('logs a rejected dispose and exits with code 1 after a failed start', async () => {
      /** @type {import('vitest').MockInstance} Silences and records console.error output. */
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      /** @type {import('vitest').Mock} The exit function. */
      const exit = vi.fn();
      await awaitStartup(
         {
            ready: Promise.reject(new Error('bind failed')),
            dispose: async () => {
               throw new Error('dispose failed');
            },
         },
         vi.fn(),
         exit,
      );
      expect(errorSpy).toHaveBeenCalledTimes(2);
      expect(exit.mock.calls).toEqual([[1]]);
   });
});
