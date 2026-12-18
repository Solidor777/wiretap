/**
 * @typedef {object} SpawnCall
 * @property {string} command - The executable the PTY runs.
 * @property {string | string[]} args - The arguments: one verbatim string on Windows, an array elsewhere.
 * @property {string} cwd - The folder the PTY starts in.
 * @property {number} cols - The PTY width in columns.
 * @property {number} rows - The PTY height in rows.
 */

/**
 * Map each call of a node-pty spawn mock to the fields the tests check. The spawn options also hold `env`, the whole
 * environment of the test process, so assertions read calls through this map and never receive the options object or
 * the mock itself: a failure message of the mock, or of a full comparison of the options object, prints every
 * environment variable.
 * @param {import('vitest').Mock} spawn - The spawn mock.
 * @returns {SpawnCall[]} One entry per call, in call order, without the environment.
 */
export function spawnCalls(spawn) {
   return spawn.mock.calls.map(([command, args, options]) => ({
      command,
      args,
      cwd: options.cwd,
      cols: options.cols,
      rows: options.rows,
   }));
}
