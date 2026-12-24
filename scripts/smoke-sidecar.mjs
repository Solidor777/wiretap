import { spawn, spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';

/**
 * Prove that a staged release runs on its own files: `node scripts/smoke-sidecar.mjs <staged folder> <user data>`. It
 * installs the run-time packages in the staged folder, forks one terminal, then starts the sidecar and checks its start
 * lines. A missing run-time package, a file left out of the release or a broken data folder rule fails here.
 */

/** @type {number} The longest wait for the sidecar to start, and for it to exit once told to, in milliseconds. */
const PROCESS_WAIT_MS = 60_000;

/** @type {string} The start of the line the sidecar prints last, once both ports are bound. */
const READY_TEXT = 'Wiretap MCP | ready on';

/** @type {string} The start of the line that names the data folder. */
const DATA_FOLDER_TEXT = 'Wiretap sidecar | data folder: ';

/** @type {string} The line that names the allowed Foundry pages when the user data holds no Foundry options file. */
const FOUNDRY_PAGE_LINE = 'Wiretap sidecar | Foundry page: http://localhost:30000, http://127.0.0.1:30000, ' +
   'http://localhost:30001, http://127.0.0.1:30001 (from default)';

/**
 * @type {string} A script that forks a terminal through node-pty and prints what the terminal printed. It ends by
 * itself: node-pty's handles keep a finished process alive on Windows.
 */
const PTY_SCRIPT = `
   const pty = require('node-pty');
   const windows = process.platform === 'win32';
   const terminal = windows
      ? pty.spawn('cmd.exe', ['/c', 'echo ok'], {})
      : pty.spawn('sh', ['-c', 'echo ok'], {});
   let output = '';
   terminal.onData((data) => { output += data; });
   terminal.onExit(() => process.stdout.write(output, () => process.exit(0)));
`;

/**
 * Run a command to its end and return what it printed.
 * @param {string} name - What the command does, for the failure text.
 * @param {string} command - The executable, or a whole command line when `options.shell` is set.
 * @param {string[]} args - The arguments.
 * @param {import('node:child_process').SpawnSyncOptions} options - The spawn options.
 * @returns {string} The standard output and error text.
 * @throws {Error} When the command does not start or does not exit with 0; the text holds its output.
 */
function run(name, command, args, options) {
   /** @type {import('node:child_process').SpawnSyncReturns<string>} The finished command. */
   const result = spawnSync(command, args, {
      ...options,
      encoding: 'utf8',
   });
   /** @type {string} Everything the command printed. */
   const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
   if (result.error || result.status !== 0) {
      throw new Error(`${name} failed (${result.error?.message ?? `exit ${result.status}`})\n${output}`);
   }
   return output;
}

/**
 * Check the lines the sidecar printed up to its ready line.
 * @param {string[]} lines - The lines before the ready line.
 * @param {string} userData - The user data folder the staged module lies in.
 * @returns {void}
 * @throws {Error} When a line is missing, names another value or reports a failure.
 */
function checkStartLines(lines, userData) {
   /** @type {string | undefined} A line that reports something the sidecar failed to do. */
   const failure = lines.find((line) => line.includes('could not') || line.includes('cannot'));
   if (failure) {
      throw new Error(`a start line reports a failure: ${failure}`);
   }
   /** @type {string | undefined} The line that names the data folder. */
   const dataLine = lines.find((line) => line.startsWith(DATA_FOLDER_TEXT));
   if (!dataLine) {
      throw new Error('the sidecar printed no data folder line');
   }
   /** @type {string} The data folder the sidecar uses, in the file system's own spelling. */
   const actual = realpathSync.native(dataLine.slice(DATA_FOLDER_TEXT.length));
   /** @type {string} The data folder of the install layout, in the file system's own spelling. */
   const expected = realpathSync.native(path.join(userData, 'Wiretap'));
   if (actual !== expected) {
      throw new Error(`the data folder is ${actual}, expected ${expected}`);
   }
   if (!lines.includes(FOUNDRY_PAGE_LINE)) {
      throw new Error(`the sidecar did not print: ${FOUNDRY_PAGE_LINE}`);
   }
}

/**
 * Start the sidecar of the staged folder, check its start lines and stop it. The server runs without an npm wrapper, so
 * the stop signal reaches it.
 * @param {string} staged - The staged module folder.
 * @param {string} userData - The user data folder the staged module lies in.
 * @returns {Promise<void>} Resolves once the sidecar passed the checks and exited.
 * @throws {Error} When the sidecar exits early, is not ready in time or fails a check; the text holds its output.
 */
async function smokeSidecar(staged, userData) {
   /** @type {NodeJS.ProcessEnv} The environment without the overrides, so the rules of a normal install apply. */
   const env = { ...process.env };
   delete env.WIRETAP_DATA_DIR;
   delete env.WIRETAP_FOUNDRY_ORIGIN;
   /** @type {import('node:child_process').ChildProcess} The sidecar. */
   const child = spawn(process.execPath, ['server/index.ts'], {
      cwd: staged,
      env,
      stdio: [
         'ignore',
         'pipe',
         'pipe',
      ],
   });
   /** @type {string} Everything the sidecar printed so far. */
   let output = '';
   /** @type {Promise<string>} Resolves with how the sidecar ended, or why it did not start. */
   const ended = new Promise((resolve) => {
      child.once('error', (error) => resolve(error.message));
      child.once('close', (code, signal) => resolve(signal ?? `exit ${code}`));
   });
   /** @type {Promise<string[]>} Resolves with the lines before the ready line. */
   const ready = new Promise((resolve) => {
      /**
       * Add a chunk to the output and look for the finished ready line.
       * @param {string} chunk - The printed text.
       * @returns {void}
       */
      const collect = (chunk) => {
         output += chunk;
         /** @type {string[]} The finished lines; the last piece is still being printed. */
         const lines = output.split(/\r?\n/).slice(0, -1);
         /** @type {number} The index of the ready line, or -1. */
         const index = lines.findIndex((line) => line.startsWith(READY_TEXT));
         if (index !== -1) {
            resolve(lines.slice(0, index));
         }
      };
      child.stdout.setEncoding('utf8').on('data', collect);
      child.stderr.setEncoding('utf8').on('data', collect);
   });
   try {
      checkStartLines(await Promise.race([
         ready,
         ended.then((how) => Promise.reject(new Error(`the sidecar ended before it was ready (${how})`))),
         rejectLate('the sidecar was not ready in time'),
      ]), userData);
      child.kill('SIGTERM');
      await Promise.race([
         ended,
         rejectLate('the sidecar did not exit after SIGTERM'),
      ]);
   }
   catch (error) {
      child.kill('SIGKILL');
      throw new Error(`${error.message}\n${output}`, { cause: error });
   }
}

/**
 * Fail after the longest process wait. The timer does not keep this script alive.
 * @param {string} message - The failure text.
 * @returns {Promise<never>} Rejects after `PROCESS_WAIT_MS`.
 */
function rejectLate(message) {
   return new Promise((resolve, reject) => {
      setTimeout(() => reject(new Error(message)), PROCESS_WAIT_MS).unref();
   });
}

/**
 * Run the smoke test.
 * @param {string[]} argv - The staged module folder and the user data folder.
 * @returns {Promise<void>} Resolves once every step passed.
 * @throws {Error} When an argument is missing or a step fails.
 */
async function main(argv) {
   if (argv.length !== 2) {
      throw new Error('usage: node scripts/smoke-sidecar.mjs <staged folder> <user data>');
   }
   const [staged, userData] = argv.map((folder) => path.resolve(folder));
   // On Windows npm is a batch file, which runs only through a shell.
   run('npm ci', 'npm ci --omit=dev', [], {
      cwd: staged,
      shell: true,
   });
   /** @type {string} What the terminal printed. */
   const terminalOutput = run('the terminal check', process.execPath, [
      '--input-type=commonjs',
      '-e',
      PTY_SCRIPT,
   ], {
      cwd: staged,
      timeout: PROCESS_WAIT_MS,
   });
   if (!terminalOutput.includes('ok')) {
      throw new Error(`the terminal check printed no "ok"\n${terminalOutput}`);
   }
   await smokeSidecar(staged, userData);
}

try {
   await main(process.argv.slice(2));
   console.log('smoke test passed');
}
catch (error) {
   console.error(`Wiretap smoke test | ${error.message}`);
   process.exitCode = 1;
}
