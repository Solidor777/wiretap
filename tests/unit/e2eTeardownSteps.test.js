// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { runEveryStep } from '../e2e/teardownSteps.js';

/**
 * Build a step that fails.
 * @param {Error} error - What the step throws.
 * @returns {() => Promise<void>} The step.
 */
function failing(error) {
   return async () => {
      throw error;
   };
}

describe('runEveryStep', () => {
   it('runs the steps after a failed one and throws a single error as it is', async () => {
      const only = new Error('MOCK only');
      const later = vi.fn();
      await expect(runEveryStep([
         failing(only),
         later,
      ], 'MOCK teardown')).rejects.toBe(only);
      expect(later).toHaveBeenCalledTimes(1);
   });

   it('throws several errors as one that names each', async () => {
      const errors = [
         new Error('MOCK first'),
         new Error('MOCK second'),
      ];
      const failure = await runEveryStep(errors.map(failing), 'MOCK teardown').catch((error) => error);
      expect(failure).toBeInstanceOf(AggregateError);
      expect(failure.errors).toEqual(errors);
      expect(failure.message).toBe('MOCK teardown: Error: MOCK first; Error: MOCK second');
   });
});
