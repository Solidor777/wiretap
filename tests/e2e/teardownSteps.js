/**
 * Run every step of a spec's teardown in order, so a step that fails does not keep the later ones from cleaning up.
 * @param {Array<() => unknown>} steps - The steps; each is awaited before the next starts.
 * @param {string} label - What the steps tear down, the start of the message when several fail.
 * @returns {Promise<void>} Resolves when every step passed.
 * @throws {unknown} The error of the only step that failed, or an `AggregateError` that names each one's.
 */
export async function runEveryStep(steps, label) {
   /** @type {unknown[]} The errors of the steps that failed. */
   const failures = [];
   for (const step of steps) {
      try {
         await step();
      } catch (error) {
         failures.push(error);
      }
   }
   if (failures.length > 1) {
      throw new AggregateError(failures, `${label}: ${failures.map(String).join('; ')}`);
   }
   if (failures.length === 1) {
      throw failures[0];
   }
}
