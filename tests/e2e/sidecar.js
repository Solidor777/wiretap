import { execFile, spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { E2E_MCP_PORT, GATE_OBSERVER_PORT, SIDECAR_MCP_PORT, SIDECAR_PORT } from './ports.js';

// The repo root, derived from this file's location (tests/e2e/sidecar.js).
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Read the data folder every sidecar of this e2e run keeps its files in. The global setup sets it, so a spec reads it
 * in a hook or a test, never while the file loads.
 * @returns {string} The absolute path of the folder.
 * @throws {Error} When the global setup did not run.
 */
export function e2eDataFolder() {
   /** @type {string | undefined} The folder the global setup created. */
   const folder = process.env.WIRETAP_E2E_DATA_FOLDER;
   if (!folder) {
      throw new Error('WIRETAP_E2E_DATA_FOLDER is not set: the e2e global setup creates the data folder');
   }
   return folder;
}

/**
 * The ports each launched sidecar listens on, so stopping it waits until every one is free and the next spec's sidecar
 * can bind them all. A sidecar launched to close by itself has a channel to this process (`child.connected`).
 * @type {WeakMap<import('node:child_process').ChildProcess, number[]>}
 */
const launchedPorts = new WeakMap();

/**
 * Poll a TCP port until it accepts a connection or the timeout elapses. Each attempt is itself capped so a
 * hung connect (no response) cannot stall past the deadline.
 * @param {number} port - The port to probe.
 * @param {number} timeoutMs - How long to keep retrying.
 * @returns {Promise<void>} Resolves once connectable; rejects on timeout.
 */
function probePort(port, timeoutMs) {
   return new Promise((resolve, reject) => {
      const deadline = Date.now() + timeoutMs;
      let settled = false;
      const attempt = () => {
         const socket = net.connect(port, '127.0.0.1');
         socket.setTimeout(1000);
         const retry = () => {
            socket.destroy();
            if (settled) {
               return;
            }
            if (Date.now() > deadline) {
               settled = true;
               reject(new Error(`port ${port} not reachable within ${timeoutMs}ms`));
            } else {
               setTimeout(attempt, 300);
            }
         };
         socket.on('connect', () => {
            socket.end();
            if (!settled) {
               settled = true;
               resolve();
            }
         });
         socket.on('timeout', retry);
         socket.on('error', retry);
      };
      attempt();
   });
}

/**
 * Poll a TCP port until it is free (refuses connections) or the timeout elapses. Each attempt is itself
 * capped so a hung connect cannot stall past the deadline.
 * @param {number} port - The port to probe.
 * @param {number} timeoutMs - How long to keep retrying.
 * @returns {Promise<void>} Resolves once the port is free; rejects on timeout.
 */
function waitForPortFree(port, timeoutMs) {
   return new Promise((resolve, reject) => {
      const deadline = Date.now() + timeoutMs;
      let settled = false;
      const attempt = () => {
         const socket = net.connect(port, '127.0.0.1');
         socket.setTimeout(1000);
         const retry = () => {
            socket.destroy();
            if (settled) {
               return;
            }
            if (Date.now() > deadline) {
               settled = true;
               reject(new Error(`port ${port} still occupied after ${timeoutMs}ms — stop any stray sidecar`));
            } else {
               setTimeout(attempt, 300);
            }
         };
         socket.on('connect', () => {
            socket.end();
            retry();
         });
         socket.on('timeout', retry);
         socket.on('error', () => {
            socket.destroy();
            if (!settled) {
               settled = true;
               resolve();
            }
         });
      };
      attempt();
   });
}

/**
 * @typedef {object} Launch
 * @property {import('node:child_process').ChildProcess | null} child - The spawned sidecar; null before the spawn.
 * @property {boolean} stopped - True once `stopSidecar` has taken the launch over.
 * @property {() => void} wake - Settles `stopping`, so a launch still waiting on a port gives up at once.
 * @property {Promise<never>} stopping - Rejects when `stopSidecar` takes the launch over.
 */

/**
 * Every launch whose sidecar `stopSidecar` has not stopped yet, the ones still starting included. A spec's
 * `beforeAll` that times out or throws while `startGateSidecar` (or another starter) is still waiting never assigns
 * the sidecar it started, and Playwright then runs the spec's `afterAll` in the same worker, where `stopSidecar`
 * finds and stops it through this set.
 * @type {Set<Launch>}
 */
const launches = new Set();

/**
 * Await a launch step unless `stopSidecar` takes the launch over first.
 * @template T
 * @param {Launch} entry - The launch.
 * @param {Promise<T>} step - The step awaited.
 * @returns {Promise<T>} The step's result.
 * @throws {Error} When the launch was stopped before or while the step ran.
 */
async function unlessStopped(entry, step) {
   /** @type {T} The step's result. */
   const result = await Promise.race([
      step,
      entry.stopping,
   ]);
   if (entry.stopped) {
      throw new Error('e2e sidecar: stopped while starting');
   }
   return result;
}

/**
 * Run a sidecar script with this Node and wait until its ports listen. The spawned child is the sidecar itself, with no
 * shell or package runner between them (Node runs the TypeScript sources), so ending the child frees the ports. Waits
 * for every port to be free first so a crashed prior run cannot block the spawn; kills a child that never binds so it
 * cannot orphan. The launch is recorded in `launches` from its start, so a `stopSidecar` that runs before it returns
 * stops its child, or prevents the spawn.
 * @param {string} script - The path of the sidecar script, absolute or from the repo root.
 * @param {number[]} ports - The ports that must accept connections before the sidecar counts as started.
 * @param {boolean} [closesItself] - True for a script that closes and exits when its channel to this process closes;
 * `stopSidecar` then closes the channel and waits for the exit before it kills anything. Defaults to false.
 * @returns {Promise<import('node:child_process').ChildProcess>} The spawned sidecar process.
 * @throws {Error} When a port stays occupied or unreachable, or when `stopSidecar` ran before the launch returned.
 */
export async function launch(script, ports, closesItself = false) {
   /** @type {() => void} Rejects `stopping`; the promise executor below assigns it synchronously. */
   let wake;
   /** @type {Promise<never>} Rejects when `stopSidecar` takes this launch over. */
   const stopping = new Promise((resolve, reject) => {
      wake = () => reject(new Error('e2e sidecar: stopped while starting'));
   });
   /** @type {Launch} This launch. */
   const entry = {
      child: null,
      stopped: false,
      wake,
      stopping,
   };
   // The race in unlessStopped observes the rejection; this handler keeps a launch that ends first from leaving it
   // unhandled.
   entry.stopping.catch(() => {});
   launches.add(entry);
   try {
      for (const port of ports) {
         await unlessStopped(entry, waitForPortFree(port, 10_000));
      }
      entry.child = spawn(process.execPath, [script], {
         cwd: repoRoot,
         stdio: closesItself
            ? [
               'ignore',
               'ignore',
               'ignore',
               'ipc',
            ]
            : 'ignore',
         detached: process.platform !== 'win32',
      });
      launchedPorts.set(entry.child, ports);
      for (const port of ports) {
         await unlessStopped(entry, probePort(port, 30_000));
      }
   } catch (error) {
      if (!entry.stopped) {
         launches.delete(entry);
         if (entry.child) {
            try {
               await stopChild(entry.child);
            } catch (stopError) {
               // The launch error stays the thrown error; the failed stop rides along as its cause.
               error.cause = stopError;
            }
         }
      }
      throw error;
   }
   return entry.child;
}

/**
 * Start a fresh full-mode Wiretap sidecar for one spec file and wait until its Socket.IO and MCP ports are listening.
 * It runs the shipping entry's composition through `tests/e2e/fullSidecar.mjs`, which keeps its files in the run's data
 * folder (`e2eDataFolder`).
 * @returns {Promise<import('node:child_process').ChildProcess>} The spawned sidecar process.
 */
export async function startSidecar() {
   return launch('tests/e2e/fullSidecar.mjs', [
      SIDECAR_PORT,
      SIDECAR_MCP_PORT,
   ]);
}

/**
 * Start the e2e gate sidecar: the real sidecar composition without the terminal relay, plus the loopback observer
 * on `GATE_OBSERVER_PORT` that reports the sidecar's risk-gate snapshot.
 * @returns {Promise<import('node:child_process').ChildProcess>} The spawned sidecar process.
 */
export async function startGateSidecar() {
   return launch('tests/e2e/gateSidecar.mjs', [
      SIDECAR_PORT,
      E2E_MCP_PORT,
      GATE_OBSERVER_PORT,
   ]);
}

/**
 * Start the e2e agent sidecar: the gate sidecar's composition and observer plus the agent runner, which logs a hidden
 * browser into Foundry as `AGENT_USER` (`tests/e2e/agentSidecar.mjs`). It closes itself when stopped, because a killed
 * Chrome can keep its connection to Foundry open for over a minute (`SELF_CLOSE_MS`).
 * @returns {Promise<import('node:child_process').ChildProcess>} The spawned sidecar process.
 */
export async function startAgentSidecar() {
   return launch('tests/e2e/agentSidecar.mjs', [
      SIDECAR_PORT,
      E2E_MCP_PORT,
      GATE_OBSERVER_PORT,
   ], true);
}

/**
 * Start the e2e wiring sidecar: the full-mode sidecar with the `CLAUDE*` environment removed and a loopback observer
 * on `GATE_OBSERVER_PORT` that reports the MCP requests it receives (`tests/e2e/wiringSidecar.mjs`).
 * @returns {Promise<import('node:child_process').ChildProcess>} The spawned sidecar process.
 */
export async function startWiringSidecar() {
   return launch('tests/e2e/wiringSidecar.mjs', [
      SIDECAR_PORT,
      SIDECAR_MCP_PORT,
      GATE_OBSERVER_PORT,
   ]);
}

/**
 * @typedef {object} ProcessRow
 * @property {number} pid - The process id.
 * @property {number} parentPid - The id of the process that started it; Windows may have given that id to a newer
 * process since.
 * @property {string} name - The executable name, such as `chrome.exe`.
 * @property {string} started - The creation time as a Windows file time (100 ns steps since 1601), in decimal digits;
 * a process id with another creation time is another process.
 * @property {number} handles - The number of handles (open files, sockets and the like) the process holds; 0 as soon
 * as Windows starts to close them all, which ends a process.
 * @property {number} connections - The number of TCP connections the process owns, those Windows has not closed yet for
 * an ended process included.
 */

/**
 * @type {number} The longest wait for a stopped sidecar's processes to end, in milliseconds: a process ending.
 * MEASURED on Chrome trees that `taskkill` had reported as terminated, on a loaded machine: Windows closed the last
 * connection 0.4 to 31 s after the kill with the run kept on the fast cores, and handles stayed open for 43 to 49 s at
 * worst on all cores. With a process table read before the kill and one after the limit, each bounded by
 * `PROCESS_READ_MS`, and the kill bounded by `KILL_MS`, a failed wait reports its error at most about 110 s after the
 * stop starts, inside the 120 s hook limit of the specs whose `afterAll` only stops the sidecar
 * (`playwright.config.mjs` `timeout`) and, after `SELF_CLOSE_MS`, the agent specs' 180 s. The port waits that follow an
 * ended tree return at once (MEASURED: 0 to 1 ms per port).
 */
const PROCESS_END_MS = 60_000;

/**
 * @type {number} The longest one process table read may take, in milliseconds; a read still running then fails, and
 * its PowerShell process is ended. MEASURED: a read takes 0.8 s on an idle machine and 3.4 to 12 s on a loaded one,
 * where an empty PowerShell start alone takes 5 to 17 s. A WMI query has no bound of its own, so without this one a
 * stalled read holds the stop past the hook limit.
 */
const PROCESS_READ_MS = 20_000;

/**
 * @type {number} The longest one `taskkill` may run, in milliseconds; it is ended then, the sidecar itself is ended
 * without it, and the wait that follows reports what still runs. MEASURED on a loaded machine: 0.4 to 3.5 s for trees
 * of 4 to 10 processes, and 26 s once; a longer limit would not fit the hook limit.
 */
const KILL_MS = 10_000;

/**
 * @type {number} The longest a sidecar launched to close by itself may take to exit, in milliseconds, before it is
 * killed. MEASURED on a loaded machine: `browser.close()` ended Chrome in 0.1 to 0.9 s and its connection to the server
 * closed 3 to 12 ms after the call, while the connection of a Chrome ended by `taskkill` closed after 0.3 to 31 s and
 * once was still open after 60 s, with Foundry counting its user active. The agent sidecar exited 0.4 to 1.5 s after
 * its channel closed, and once after 10 to 30 s with some 200 threads waiting for a processor.
 */
const SELF_CLOSE_MS = 30_000;

/** @type {number} The time between two reads of the process table while a stopped sidecar ends, in milliseconds. */
const PROCESS_END_STEP_MS = 250;

/**
 * @type {string} The PowerShell command that prints every process as JSON rows of `ProcessRow`, the creation time as
 * a string so no digit is lost to a JSON number. The connections are counted before the processes are listed, so a
 * connection closed in between only makes the wait read once more. Any error fails the read, because a missing
 * connection count would pass for an ended process.
 */
const PROCESS_TABLE_COMMAND = '$ErrorActionPreference = \'Stop\'; $connections = @{}; '
   + 'Get-CimInstance -Namespace root/StandardCimv2 MSFT_NetTCPConnection '
   + '| ForEach-Object { $connections[[int]$_.OwningProcess]++ }; '
   + 'Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ '
   + 'pid = [int]$_.ProcessId; parentPid = [int]$_.ParentProcessId; name = [string]$_.Name; '
   + 'started = if ($_.CreationDate) { [string]$_.CreationDate.ToFileTimeUtc() } else { \'0\' }; '
   + 'handles = [int]$_.HandleCount; connections = [int]$connections[[int]$_.ProcessId] } } '
   + '| ConvertTo-Json -Compress';

/**
 * Read every process on the machine.
 * @returns {Promise<ProcessRow[]>} One row per process.
 */
function readProcessTable() {
   return new Promise((resolve, reject) => {
      execFile('powershell', [
         '-NoProfile',
         '-NonInteractive',
         '-Command',
         PROCESS_TABLE_COMMAND,
      ], {
         encoding: 'utf8',
         maxBuffer: 16 * 1024 * 1024,
         timeout: PROCESS_READ_MS,
         windowsHide: true,
      }, (error, stdout) => {
         if (error) {
            reject(error);
         } else {
            resolve(JSON.parse(stdout));
         }
      });
   });
}

/**
 * List a process and every process it started, directly or through others. A row whose creation time is older than
 * its listed parent's is skipped: its parent ended and Windows gave the parent's id to a newer process.
 * @param {ProcessRow[]} table - Every process on the machine.
 * @param {number} rootPid - The id of the root process.
 * @returns {ProcessRow[]} The root and its descendants; empty when the root is not in the table.
 */
export function processTree(table, rootPid) {
   /** @type {ProcessRow[]} The rows found so far; the root first. */
   const tree = table.filter((row) => row.pid === rootPid);
   for (let index = 0; index < tree.length; index++) {
      /** @type {ProcessRow} The row whose children are looked up. */
      const parent = tree[index];
      for (const row of table) {
         if (row.parentPid === parent.pid && row.pid !== parent.pid && BigInt(row.started) >= BigInt(parent.started)) {
            tree.push(row);
         }
      }
   }
   return tree;
}

/**
 * Read the process table, failing when the read takes longer than its limit. A read that settles after the limit is
 * ignored.
 * @param {() => Promise<ProcessRow[]>} read - Reads the process table.
 * @param {number} limitMs - The longest the read may take, in milliseconds.
 * @returns {Promise<ProcessRow[]>} The table the read returned.
 * @throws {Error} The read's own error, or one naming the limit when the read took longer.
 */
async function readWithin(read, limitMs) {
   /** @type {ReturnType<typeof setTimeout> | undefined} The timer that fails the read at its limit. */
   let timer;
   /** @type {Promise<ProcessRow[]>} The read itself; a rejection after the limit is observed here and dropped. */
   const reading = read();
   reading.catch(() => {});
   try {
      return await Promise.race([
         reading,
         new Promise((resolve, reject) => {
            timer = setTimeout(() => reject(new Error(`e2e sidecar: process table read took over ${limitMs} ms`)),
               limitMs);
         }),
      ]);
   } finally {
      clearTimeout(timer);
   }
}

/**
 * Wait until none of the given processes runs any more. A process still runs while the table lists its id with the
 * same creation time and at least one handle or TCP connection. On a loaded machine Windows can keep listing a
 * terminated process for over a minute after it closed everything the process held (MEASURED: Chrome processes with one
 * thread left), so a row with neither counts as ended. The handle count alone does not show that: it reads 0 while
 * Windows still closes the handles (MEASURED: a Chrome process with 0 handles kept 12 connections open for 30 s).
 * @param {ProcessRow[]} processes - The processes awaited.
 * @param {() => Promise<ProcessRow[]>} read - Reads the process table.
 * @param {object} [options] - The wait bounds; a unit test passes short ones.
 * @param {number} [options.limitMs] - The longest wait, in milliseconds.
 * @param {number} [options.stepMs] - The time between two reads, in milliseconds.
 * @param {number} [options.readLimitMs] - The longest one table read may take, in milliseconds.
 * @returns {Promise<void>} Resolves once none of them is listed.
 * @throws {Error} Naming each process still listed after `limitMs`, or when a table read takes over `readLimitMs`.
 */
export async function waitForProcessesGone(
   processes,
   read,
   { limitMs = PROCESS_END_MS, stepMs = PROCESS_END_STEP_MS, readLimitMs = PROCESS_READ_MS } = {},
) {
   /** @type {number} The time after which the wait fails. */
   const deadline = Date.now() + limitMs;
   /** @type {Set<string>} The awaited processes, as `<pid>:<started>` keys. */
   const awaited = new Set(processes.map((row) => `${row.pid}:${row.started}`));
   for (;;) {
      /** @type {ProcessRow[]} The awaited processes the table still lists. */
      const alive = (await readWithin(read, readLimitMs))
         .filter((row) => awaited.has(`${row.pid}:${row.started}`) && (row.handles > 0 || row.connections > 0));
      if (alive.length === 0) {
         return;
      }
      if (Date.now() > deadline) {
         throw new Error(`e2e sidecar: processes still alive ${limitMs} ms after taskkill: ${
            alive.map((row) => `${row.name} ${row.pid}`).join(', ')}`);
      }
      await new Promise((resolve) => setTimeout(resolve, stepMs));
   }
}

/**
 * End a process and every process it started on Windows, then wait until each of them has ended. A child that has
 * already exited, before or during the table read, is left alone: Windows may have given its id to another program's
 * process, which `taskkill /T` would end with its whole tree. The tree is read before the kill, so only processes this
 * child started are awaited; a failed or overlong read does not stop the kill, only the wait, and is reported after the
 * kill. The child is then ended through its own process handle too, which starts no other process, so it ends even when
 * the tree kill failed or was cut off. A child that exits during the read is neither
 * killed nor awaited, and a failed read is then not reported.
 * @param {Pick<import('node:child_process').ChildProcess, 'pid' | 'exitCode' | 'signalCode' | 'kill'>} child - The
 * spawned process.
 * @param {object} [options] - The process table reader, the kill and the wait bounds; a unit test passes fakes.
 * @param {() => Promise<ProcessRow[]>} [options.read] - Reads the process table.
 * @param {(pid: number) => void | Promise<void>} [options.kill] - Ends a process and its tree.
 * @param {number} [options.limitMs] - The longest wait, in milliseconds.
 * @param {number} [options.stepMs] - The time between two reads, in milliseconds.
 * @param {number} [options.readLimitMs] - The longest one table read may take, in milliseconds.
 * @returns {Promise<void>} Resolves once every process of the tree has ended, or at once for an exited child.
 * @throws {Error} When the table could not be read before the kill (the read error as its cause), or naming each
 * process still alive after `limitMs`, or when a table read after the kill takes over `readLimitMs`.
 */
export async function killAndAwaitTree(
   child,
   { read = readProcessTable, kill = killTree, limitMs, stepMs, readLimitMs = PROCESS_READ_MS } = {},
) {
   if (child.exitCode !== null || child.signalCode !== null) {
      return;
   }
   /** @type {ProcessRow[] | null} The child's process tree before the kill; null when the table could not be read. */
   let tree = null;
   /** @type {unknown} The error of the process table read before the kill. */
   let readError = null;
   try {
      tree = processTree(await readWithin(read, readLimitMs), child.pid);
   } catch (error) {
      readError = error;
   }
   if (child.exitCode !== null || child.signalCode !== null) {
      return;
   }
   await kill(child.pid);
   child.kill();
   if (tree === null) {
      throw new Error(`e2e sidecar: process table read failed before taskkill of ${child.pid}; its processes were not `
         + 'awaited', { cause: readError });
   }
   await waitForProcessesGone(tree, read, {
      limitMs,
      stepMs,
      readLimitMs,
   });
}

/**
 * End a process and its tree with `taskkill /T /F`; a process already gone is not an error. `taskkill` is started
 * without a shell, so its time limit ends `taskkill` itself.
 * @param {number} pid - The id of the root process.
 * @returns {Promise<void>} Resolves once `taskkill` has returned or was ended at `KILL_MS`; never rejects, because the
 * wait that follows names any process left.
 */
function killTree(pid) {
   return new Promise((resolve) => {
      execFile('taskkill', [
         '/PID',
         String(pid),
         '/T',
         '/F',
      ], {
         timeout: KILL_MS,
         windowsHide: true,
      }, () => resolve());
   });
}

/**
 * Close the channel of a sidecar launched to close by itself and wait until it has exited. Does nothing for a sidecar
 * without a channel or one that has already exited.
 * @param {import('node:child_process').ChildProcess} child - The sidecar process.
 * @returns {Promise<void>} Resolves once the sidecar has exited, or after `SELF_CLOSE_MS` when it has not.
 */
async function awaitSelfClose(child) {
   if (!child.connected || child.exitCode !== null || child.signalCode !== null) {
      return;
   }
   /** @type {ReturnType<typeof setTimeout> | undefined} The timer that ends the wait at its limit. */
   let timer;
   /** @type {Promise<void>} Resolves when the sidecar exits. */
   const exited = new Promise((resolve) => {
      child.once('exit', () => resolve());
   });
   child.disconnect();
   await Promise.race([
      exited,
      new Promise((resolve) => {
         timer = setTimeout(resolve, SELF_CLOSE_MS);
      }),
   ]);
   clearTimeout(timer);
}

/**
 * Stop one sidecar process and wait until every port it listened on is released, also when the stop itself failed. A
 * sidecar launched to close by itself gets the time to do so first, and is killed only when it does not. On Windows it
 * also waits until every process of the sidecar's tree has ended: `taskkill /T /F` returns while processes it ended
 * still hold their handles, and Foundry closes the agent user's connection only when the agent's Chrome has ended
 * (`killAndAwaitTree`; a sidecar that has already exited is not killed).
 * @param {import('node:child_process').ChildProcess} child - The sidecar process.
 * @param {Parameters<typeof killAndAwaitTree>[1]} [options] - The options of `killAndAwaitTree`; a unit test passes
 * fakes.
 * @returns {Promise<void>} Resolves once the sidecar is gone and its ports are free.
 * @throws {Error} When a port stays occupied; else, on Windows and with the ports free, when the process table could
 * not be read before the kill, or naming each process of the sidecar's tree still alive `PROCESS_END_MS` after the
 * kill.
 */
async function stopChild(child, options) {
   /** @type {unknown} The error of the tree stop; thrown once the ports are free. */
   let stopError = null;
   await awaitSelfClose(child);
   if (process.platform === 'win32') {
      try {
         await killAndAwaitTree(child, options);
      } catch (error) {
         stopError = error;
      }
   } else {
      try {
         process.kill(-child.pid);
      } catch {
         // Already gone.
      }
   }
   for (const port of launchedPorts.get(child)) {
      await waitForPortFree(port, 10_000);
   }
   if (stopError !== null) {
      throw stopError;
   }
}

/**
 * Stop every sidecar started by `startSidecar`, `startGateSidecar` or `startAgentSidecar` and not stopped yet, so the
 * next file's sidecar can bind its ports. A launch that has not returned is stopped too: its child, when spawned, is
 * stopped, and it spawns none after this call; it then rejects. So a spec whose `beforeAll` timed out or threw while
 * its sidecar was starting, and which therefore holds no sidecar, still leaves none running.
 * @param {import('node:child_process').ChildProcess | null | undefined} child - The sidecar the spec holds, or nothing
 * when its start did not return; stopped as well when it is no longer among the launches (stopped once already).
 * @param {Parameters<typeof killAndAwaitTree>[1]} [options] - The options of `killAndAwaitTree`; a unit test passes
 * fakes.
 * @returns {Promise<void>} Resolves once every stopped sidecar is gone and its ports are free.
 * @throws {Error} The first stop error, after every sidecar has been stopped; on Windows, when a process table could
 * not be read before a kill, or naming each process of a sidecar's tree still alive `PROCESS_END_MS` after the kill.
 */
export async function stopSidecar(child, options) {
   /** @type {Set<import('node:child_process').ChildProcess>} The spawned sidecars to stop. */
   const children = new Set();
   for (const entry of launches) {
      launches.delete(entry);
      entry.stopped = true;
      entry.wake();
      if (entry.child) {
         children.add(entry.child);
      }
   }
   if (child) {
      children.add(child);
   }
   /** @type {unknown} The first stop error; thrown once every sidecar has been stopped. */
   let firstError = null;
   for (const spawned of children) {
      try {
         await stopChild(spawned, options);
      } catch (error) {
         firstError ??= error;
      }
   }
   if (firstError !== null) {
      throw firstError;
   }
}
