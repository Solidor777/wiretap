import os from 'node:os';

/** @type {number} How long the processors are watched before a run, in milliseconds. */
const SAMPLE_MS = 1000;

/** @type {number} The share of the free processors a run takes; the rest stays with the machine's other programs. */
const FREE_SHARE = 1 / 2;

/** @type {number} The largest share of all processors a run takes, also on an idle machine. */
const TOTAL_SHARE = 1 / 3;

/** @type {number} The fewest workers a run takes, so a busy machine still runs two test files at a time. */
const WORKERS_MIN = 2;

/**
 * Work out how many processors were free between two readings of `os.cpus()`.
 * @param {Array<{ times: Record<string, number> }>} before - The earlier reading.
 * @param {Array<{ times: Record<string, number> }>} after - The later reading.
 * @returns {number} The sum of every processor's idle share, from 0 to the number of processors.
 */
export function freeProcessors(before, after) {
   return after.reduce((free, { times }, index) => {
      /** @type {Record<string, number>} The processor's earlier times. */
      const earlier = before[index].times;
      /** @type {number} The milliseconds the processor was watched. */
      const total = Object.keys(times).reduce((sum, key) => sum + times[key] - earlier[key], 0);
      return total > 0 ? free + (times.idle - earlier.idle) / total : free;
   }, 0);
}

/**
 * Choose how many test workers a run takes.
 * @param {number} free - The free processors.
 * @param {number} total - All processors.
 * @returns {number} Half of the free ones, at most a third of all, and at least two.
 */
export function workerCount(free, total) {
   return Math.max(WORKERS_MIN, Math.floor(Math.min(free * FREE_SHARE, total * TOTAL_SHARE)));
}

/**
 * Fit a test run to the machine's load. The worker count follows the processors that are free when the run starts;
 * vitest cannot change it later, so the run also drops to below-normal priority, which lets normal programs go first
 * when the machine gets busy. On Windows every process started from a below-normal one is below normal too, so the
 * workers and the servers the tests start follow.
 * @returns {Promise<number>} The worker count.
 */
export async function adaptToLoad() {
   os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
   /** @type {import('node:os').CpuInfo[]} The reading before the wait. */
   const before = os.cpus();
   await new Promise((resolve) => {
      setTimeout(resolve, SAMPLE_MS);
   });
   return workerCount(freeProcessors(before, os.cpus()), before.length);
}
