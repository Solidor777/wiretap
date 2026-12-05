import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPortInUse } from '../../scripts/lib/superviseServer.mjs';

/** @type {string} The module repository root, derived from this file's location (tests/e2e/foundryRestart.js). */
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** @type {number} The port the e2e Foundry listens on. */
const FOUNDRY_PORT = 30000;

/** @type {string} The Foundry user-data directory, found as the launcher finds it. */
const dataPath = process.env.FOUNDRY_DATA_PATH ?? path.resolve(repoRoot, '..', '..', '..');

/**
 * @type {string} The lock Foundry holds on its user data while it runs: a folder that `proper-lockfile` touches every
 * few seconds. A killed server leaves it behind, and a new server refuses to start ("already locked by another
 * process") until it is stale (READ: Foundry `dist/init.mjs` `acquireLockFile`; `proper-lockfile` `check`).
 */
const LOCK_DIR = path.join(dataPath, 'Config', 'options.json.lock');

/** @type {number} The age after which `proper-lockfile` counts the lock as stale (its `check` default), in ms. */
const LOCK_STALE_MS = 10_000;

/** @type {string} The e2e Foundry launcher, run again after the restart kills the old server. */
const LAUNCHER = path.join(repoRoot, 'scripts', 'e2e-foundry-server.mjs');

/**
 * @type {string} The marker the launcher writes when it starts a Foundry, naming that Foundry and the run it belongs
 * to. It lives under the gitignored `test/tmp/` folder and is overwritten by each launch.
 */
export const FOUNDRY_MARKER_FILE = path.join(repoRoot, 'test', 'tmp', 'e2e-foundry-server.json');

/**
 * @type {string} Why the restart test does not run: the Foundry on :30000 may belong to another project's e2e run or
 * to a person, so only a Foundry this run started is ever ended.
 */
export const RESTART_REFUSAL = 'Foundry on :30000 was not started by this run; stop it to run the restart test';

/** @type {number} The time between two looks at whether the old server's port is free, in milliseconds. */
const STEP_MS = 1000;

/** @type {number} The longest wait for the killed server's port to close: a process ending, in milliseconds. */
const PORT_FREE_MS = 30_000;

/** @type {number} The longest wait for the killed server's lock to go stale: a process ending, in milliseconds. */
const LOCK_STALE_WAIT_MS = 30_000;

/** @type {number} The longest wait for the new server to answer `/join`: a process start, in milliseconds. */
const JOIN_READY_MS = 120_000;

/** @type {number} The longest one `/join` request may take, in milliseconds. */
const JOIN_REQUEST_MS = 1000;

/**
 * @typedef {object} FoundryMarker
 * @property {number} foundryPid - The pid of the Foundry server the launcher started.
 * @property {number} runPid - The pid of the process the launcher watches: the Playwright runner of the run.
 */

/**
 * Record the Foundry a launcher started and the run it belongs to.
 * @param {number} foundryPid - The pid of the started Foundry server.
 * @param {number} runPid - The pid the launcher watches.
 * @returns {void}
 */
export function recordFoundryMarker(foundryPid, runPid) {
   mkdirSync(path.dirname(FOUNDRY_MARKER_FILE), { recursive: true });
   writeFileSync(FOUNDRY_MARKER_FILE, JSON.stringify({
      foundryPid,
      runPid,
   }));
}

/**
 * Read the marker of the last Foundry a launcher started.
 * @returns {FoundryMarker | null} The marker, or null when no launcher has written one.
 * @throws {Error} When the marker cannot be read for a reason other than its absence, or does not parse.
 */
export function readFoundryMarker() {
   try {
      return JSON.parse(readFileSync(FOUNDRY_MARKER_FILE, 'utf8'));
   } catch (error) {
      if (error.code === 'ENOENT') {
         return null;
      }
      throw error;
   }
}

/**
 * Decide whether the Foundry listening on :30000 may be ended: only when the marker names that listener and the
 * Playwright runner of this run.
 * @param {FoundryMarker | null} marker - The launcher's marker, or null when there is none.
 * @param {number | undefined} listenerPid - The pid listening on :30000, or undefined when nothing listens.
 * @param {number} runPid - The pid of this run's Playwright runner.
 * @returns {string | null} Null when the restart may run, else the reason it may not.
 */
export function restartRefusal(marker, listenerPid, runPid) {
   if (marker !== null && marker.runPid === runPid && marker.foundryPid === listenerPid) {
      return null;
   }
   return RESTART_REFUSAL;
}

/**
 * Find the process listening on the Foundry port.
 * @returns {number | undefined} Its pid, or undefined when nothing listens.
 */
function foundryListenerPid() {
   /** @type {string} The owning pid of each listening socket on the port, one per line. */
   const output = execFileSync('powershell', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `(Get-NetTCPConnection -LocalPort ${FOUNDRY_PORT} -State Listen -ErrorAction SilentlyContinue).OwningProcess`,
   ], {
      encoding: 'utf8',
      stdio: [
         'ignore',
         'pipe',
         'ignore',
      ],
   });
   /** @type {string | undefined} The first pid listed. */
   const first = output.split(/\r?\n/).find((line) => line.trim() !== '');
   return first === undefined ? undefined : Number(first);
}

/**
 * Decide whether this run may restart the Foundry on :30000. The Playwright worker's parent is the runner, which the
 * launcher watches.
 * @returns {string | null} Null when the restart may run, else the reason it may not.
 */
export function foundryRestartRefusal() {
   return restartRefusal(readFoundryMarker(), foundryListenerPid(), process.ppid);
}

/**
 * End a process and its whole tree with `taskkill /T /F`.
 * @param {number} pid - The pid at the root of the tree.
 * @param {typeof spawnSync} [run] - The synchronous process runner; `spawnSync` unless a test passes a fake.
 * @returns {void}
 * @throws {Error} Naming taskkill and the pid when taskkill exits with any status but 0, so a failed kill is reported
 * at once rather than as a port that stays busy.
 */
export function endProcessTree(pid, run = spawnSync) {
   /** @type {import('node:child_process').SpawnSyncReturns<Buffer>} The finished taskkill run. */
   const result = run('taskkill', [
      '/PID',
      String(pid),
      '/T',
      '/F',
   ], { stdio: 'ignore' });
   if (result.status !== 0) {
      throw new Error(`e2e restart: taskkill /PID ${pid} exited with ${result.status}`);
   }
}

/**
 * Poll a condition until it holds or a limit passes.
 * @param {() => Promise<boolean>} condition - The condition to look at.
 * @param {number} limitMs - The longest wait, in milliseconds.
 * @param {string} what - What is awaited, for the error text.
 * @returns {Promise<void>} Resolves once the condition holds; rejects after `limitMs`.
 */
async function waitUntil(condition, limitMs, what) {
   /** @type {number} The time after which the wait fails. */
   const deadline = Date.now() + limitMs;
   while (!(await condition())) {
      if (Date.now() > deadline) {
         throw new Error(`e2e restart: ${what} within ${limitMs} ms`);
      }
      await new Promise((resolve) => setTimeout(resolve, STEP_MS));
   }
}

/**
 * Whether the Foundry join page answers 200.
 * @returns {Promise<boolean>} True when `/join` answered 200.
 */
async function joinAnswers() {
   try {
      /** @type {Response} The join page's response. */
      const response = await fetch(`http://localhost:${FOUNDRY_PORT}/join`, {
         signal: AbortSignal.timeout(JOIN_REQUEST_MS),
      });
      return response.status === 200;
   } catch {
      return false;
   }
}

/**
 * Whether a new Foundry may take the user-data lock: the lock folder is gone or older than the stale age.
 * @returns {Promise<boolean>} True when no live lock remains.
 * @throws {Error} When the lock folder cannot be inspected for a reason other than its absence.
 */
async function lockReleased() {
   try {
      return statSync(LOCK_DIR).mtimeMs < Date.now() - LOCK_STALE_MS;
   } catch (error) {
      if (error.code === 'ENOENT') {
         return true;
      }
      throw error;
   }
}

/**
 * Restart the Foundry this run started: end the process tree listening on :30000, wait until the port is free and the
 * killed server's user-data lock is stale, launch the e2e launcher again tied to the Playwright runner (so the new
 * server ends with the run, not with a worker a failed test restarts), and wait until `/join` answers.
 * @returns {Promise<void>} Resolves once the new server answers `/join` with 200.
 * @throws {Error} With `RESTART_REFUSAL` when the Foundry on :30000 was not started by this run; nothing is ended.
 */
export async function restartFoundry() {
   /** @type {number | undefined} The pid listening on :30000. */
   const pid = foundryListenerPid();
   /** @type {string | null} Why the restart may not run, or null. */
   const refusal = restartRefusal(readFoundryMarker(), pid, process.ppid);
   if (refusal !== null) {
      throw new Error(refusal);
   }
   endProcessTree(pid);
   await waitUntil(async () => !(await isPortInUse('127.0.0.1', FOUNDRY_PORT)), PORT_FREE_MS, 'the port stayed busy');
   await waitUntil(lockReleased, LOCK_STALE_WAIT_MS, 'the user-data lock stayed live');
   // Detached, because a Windows child that is not detached sits in its parent's job object and is killed when the
   // worker exits; the launcher's own watch on the runner ends it with the run.
   spawn(process.execPath, [LAUNCHER], {
      cwd: repoRoot,
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
      env: {
         ...process.env,
         FOUNDRY_WATCH_PID: String(process.ppid),
      },
   }).unref();
   await waitUntil(joinAnswers, JOIN_READY_MS, '/join did not answer 200');
}
