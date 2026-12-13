import { describe, expect, it } from 'vitest';
import { freeProcessors, workerCount } from '../../scripts/lib/testWorkers.mjs';

/**
 * Make one processor's times as `os.cpus()` reports them.
 * @param {number} busy - Milliseconds spent working.
 * @param {number} idle - Milliseconds spent idle.
 * @returns {{ times: Record<string, number> }} The processor entry.
 */
function processor(busy, idle) {
   return {
      times: {
         user: busy,
         nice: 0,
         sys: 0,
         irq: 0,
         idle,
      },
   };
}

describe('freeProcessors', () => {
   it('adds up the idle share of every processor between two readings', () => {
      const before = [
         processor(1000, 1000),
         processor(1000, 1000),
         processor(1000, 1000),
      ];
      const after = [
         processor(1000, 1500),
         processor(1250, 1250),
         processor(1500, 1000),
      ];
      expect(freeProcessors(before, after)).toBeCloseTo(1.5);
   });

   it('counts a processor whose times did not move as busy', () => {
      const still = [processor(1000, 1000)];
      expect(freeProcessors(still, still)).toBe(0);
   });
});

describe('workerCount', () => {
   it('takes half of the free processors', () => {
      expect(workerCount(11.3, 24)).toBe(5);
   });

   it('takes at most a third of all processors, however many are free', () => {
      expect(workerCount(24, 24)).toBe(8);
   });

   it('never goes below two workers', () => {
      expect(workerCount(0, 24)).toBe(2);
      expect(workerCount(4, 4)).toBe(2);
   });
});
