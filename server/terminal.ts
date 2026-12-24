import { execFile } from 'node:child_process';
import { statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import * as pty from 'node-pty';
import type { Server, Socket } from 'socket.io';
import {
   TERMINAL_LAUNCH,
   TERMINAL_INPUT,
   TERMINAL_RESIZE,
   TERMINAL_CLOSE,
   TERMINAL_DATA,
   TERMINAL_STATE,
   TERMINAL_EXIT,
   TERMINAL_SCROLLBACK_DEFAULT,
   TERMINAL_SCROLLBACK_WARN,
   TERMINAL_WARNINGS,
   scrollbackChars,
} from '../shared/protocol.js';
import { resolvePtyOptions } from './ptyOptions.ts';
import { resolveSpawn } from './spawnCommand.ts';
import {
   isClaudeCommand,
   isSafeConfigPath,
   passesSettings,
   planMcpWiring,
   wireClaudeSettings,
   wireMcpConfig,
   type McpWiringPlan,
} from './mcpWiring.ts';
import { ensureWorkspace, writeClaudeSettings, writeMcpConfig } from './mcpConfigFile.ts';
import { ensureSkillsDir } from './skillFolder.ts';
import { createLogThrottle } from './logThrottle.ts';
import { describeCause } from './logText.ts';

// Largest accepted terminal dimension in columns or rows; bounds what an untrusted client can hand to node-pty.
const MAX_TERMINAL_DIMENSION: number = 1000;

// Longest time the end of a terminal's command is waited for on Windows, in milliseconds. A busy machine can delay
// `taskkill` and the console's first output, both of which the end needs, by more than 10 s, and giving up before
// `taskkill` is done leaves a program that has a console of its own running.
export const TERMINAL_END_LIMIT_MS: number = 30_000;

// The output chunk sent only to a socket whose launch is ignored because a terminal already runs; the client shows
// terminal output as it arrives, so the GM sees why nothing new started.
const LAUNCH_IGNORED_NOTICE: string = '\r\n[Wiretap] A terminal is already running; the launch was ignored.\r\n';

// The output chunk that replaces the screen while a terminal is ending on Windows, which can take seconds: it resets the
// colours, clears the screen and homes the cursor, so a full-screen program leaves nothing behind it.
const CLOSING_NOTICE: string = '\x1b[0m\x1b[2J\x1b[H[Wiretap] Closing the terminal...\r\n';

// Length of one window of the ignored-launch log throttle, in milliseconds.
const LAUNCH_IGNORED_LOG_WINDOW_MS: number = 60_000;

// Most ignored-launch lines written per window; any socket can send launches in a loop.
const LAUNCH_IGNORED_LOG_LIMIT: number = 10;

interface LaunchPayload {
   command?: string;
   cols?: number;
   rows?: number;
   scrollback?: unknown;
   cwd?: unknown;
}

/** The folder a launch starts its PTY in, and whether the folder the launch named was found. */
interface StartFolder {
   /** The folder to start the PTY in. */
   folder: string;
   /** False when the launch named a folder that is not an absolute path to an existing directory. */
   found: boolean;
}

/**
 * Choose the folder a launch starts its PTY in. No `cwd` starts in the default folder; a string that is an absolute
 * path to an existing directory starts there; any other string (relative, empty, a file, a missing path, or one whose
 * check throws) starts in the default folder and is reported as not found.
 * @param {unknown} cwd - The launch payload's `cwd`, already known to be absent or a string.
 * @param {string} defaultFolder - The folder of a launch that names none, or none that is found.
 * @returns {StartFolder} The folder to start in and whether the named folder was found.
 */
function startFolder(cwd: unknown, defaultFolder: string): StartFolder {
   if (cwd === undefined) {
      return {
         folder: defaultFolder,
         found: true,
      };
   }
   if (typeof cwd === 'string' && isAbsolute(cwd)) {
      try {
         if (statSync(cwd).isDirectory()) {
            return {
               folder: cwd,
               found: true,
            };
         }
      } catch {
         // A path that cannot be read counts as not found.
      }
   }
   return {
      folder: defaultFolder,
      found: false,
   };
}

/**
 * End a Windows process and everything it started with `taskkill /T /F`. A failure is not reported: the usual one is a
 * process that has already ended.
 * @param {number} pid - The id of the root process.
 * @returns {Promise<void>} Resolves once `taskkill` has returned or was ended at the limit; never rejects.
 */
function endProcessTree(pid: number): Promise<void> {
   return new Promise((resolve) => {
      execFile(
         'taskkill',
         [
            '/PID',
            String(pid),
            '/T',
            '/F',
         ],
         {
            windowsHide: true,
            timeout: TERMINAL_END_LIMIT_MS,
         },
         () => resolve(),
      );
   });
}

/** Options for the terminal manager. */
export interface TerminalManagerOptions {
   /** The data folder, for the MCP config, the Claude settings file, the skill folder and the terminal's workspace. */
   dataFolder: string;
   /** The MCP port to auto-wire into a launched `claude`; when unset, commands are spawned unchanged. */
   mcpPort?: number;
   /** Writes the MCP config file for a port in the data folder and returns its path; defaults to `writeMcpConfig`. */
   writeConfig?: (mcpPort: number, dataFolder: string) => string;
   /**
    * Creates the skill folder of a port in the data folder when missing and returns its `--add-dir` path; called on
    * every wired launch once the MCP config is written; defaults to `ensureSkillsDir` of `server/skillFolder.ts`.
    */
   ensureSkillsDir?: (mcpPort: number, dataFolder: string) => string;
   /**
    * Writes the Claude settings file (the answer hooks) for a port in the data folder and returns its path; called on
    * every wired launch whose command passes no `--settings` of its own; defaults to `writeClaudeSettings`.
    */
   writeSettings?: (mcpPort: number, dataFolder: string) => string;
   /** Called first when the PTY exits, before the exit is broadcast; the sidecar answers its open requests here. */
   onEnd?: () => void;
   /**
    * Called with the data of each valid input right after it is written to a running PTY; not for an invalid payload
    * and not while no PTY runs. The sidecar hands it to the request store, which decides whether the key answered
    * Claude's permission dialog.
    */
   onInput?: (data: string) => void;
}

/** The command line to spawn and, when `claude` starts without the Wiretap tools, the code of the launch warning. */
interface WiredCommand {
   /** The command line to spawn. */
   command: string;
   /** A `TERMINAL_WARNINGS` code; set only when the MCP wiring of a `claude` command is skipped or fails. */
   warning?: string;
}

interface ResizePayload {
   cols: number;
   rows: number;
}

interface InputPayload {
   data: string;
}

/**
 * Create the single-PTY terminal manager bound to a Socket.IO server. Spawns at most one PTY, broadcasts
 * its output to all connected sockets, retains a scrollback buffer for reattach, and accepts input/resize/
 * close from any socket.
 * @param {Server} io - The Socket.IO server used to broadcast terminal events.
 * @param {typeof pty.spawn} [spawn] - The PTY spawner, injectable for testing; defaults to `pty.spawn`.
 * @param {TerminalManagerOptions} options - The data folder and the optional MCP auto-wiring settings; a plain
 *        `claude` launch gets `--mcp-config` and `--add-dir` appended.
 * @returns {{ handleConnection: (socket: Socket) => void; dispose: () => Promise<void> }} The manager with a per-socket
 *          connection handler and a dispose method.
 */
export function createTerminalManager(
   io: Server,
   spawn: typeof pty.spawn = pty.spawn,
   options: TerminalManagerOptions,
): { handleConnection: (socket: Socket) => void; dispose: () => Promise<void> } {
   // The running PTY, or null when none is running.
   let term: pty.IPty | null = null;
   // Resolves when the latest PTY reports its exit.
   let termExited: Promise<void> = Promise.resolve();
   // The end of the latest PTY on Windows, once it was asked for; null before that.
   let termEnding: Promise<void> | null = null;
   // Whether the running command is `claude`; judged on the command the client asked for, before wiring, and false
   // whenever no PTY runs.
   let claudeRunning: boolean = false;
   // Recent PTY output replayed to a reattaching client.
   let scrollback: string = '';
   // Characters of output kept in `scrollback`, set by each launch from the GM's scrollback setting.
   let scrollbackLimit: number = TERMINAL_SCROLLBACK_DEFAULT;
   // The last known terminal dimensions.
   let size: ResizePayload = { cols: 80, rows: 24 };
   // The launch warning codes of the running PTY, sent with every state of that run; empty when none runs.
   let warnings: string[] = [];
   // Writes an ignored-launch line subject to the per-window limit, with one summary line per window.
   const logLaunchIgnored: (line: string) => void = createLogThrottle({
      log: (line) => console.warn(line),
      now: Date.now,
      limit: LAUNCH_IGNORED_LOG_LIMIT,
      windowMs: LAUNCH_IGNORED_LOG_WINDOW_MS,
      noun: 'ignored terminal launch lines',
   });
   /**
    * Auto-wire the MCP endpoint, the skill folder and the answer hooks into an allowlisted `claude` command. The
    * config file is (re)written, the skill folder ensured and the Claude settings file (the answer hooks) written on
    * every wired launch. Returns the command unchanged when no MCP port is configured, the command is not `claude`, or
    * the command line is skipped or the config file cannot be written or quoted; the skill folder and the settings file
    * are then not touched. In the last three cases it logs why and also returns a warning code (`unwired-command`,
    * `unwired-path`, `unwired-write`) for the GM; the code carries no command text, path or error text. Once
    * the config is wired, a skill folder that cannot be created or quoted is logged and only `--mcp-config` is
    * appended, so MCP wiring never depends on the skill folder; `--settings` is appended last, and a settings file
    * that cannot be written or quoted, or a command that passes its own `--settings`, leaves it out; these partial
    * losses give no warning.
    * @param {string} command - The command line requested for launch.
    * @returns {WiredCommand} The command line to spawn and the launch warning code, when there is one.
    */
   function withMcpWiring(command: string): WiredCommand {
      // The configured MCP port, if any.
      const mcpPort: number | undefined = options.mcpPort;
      if (mcpPort === undefined || mcpPort <= 0) {
         return { command };
      }
      // The wiring decision for this command line.
      const plan: McpWiringPlan = planMcpWiring(command);
      if (plan.kind === 'not-claude') {
         return { command };
      }
      if (plan.kind === 'skip') {
         console.warn(`Wiretap sidecar | MCP auto-wiring skipped: ${plan.reason}`);
         return {
            command,
            warning: TERMINAL_WARNINGS.UNWIRED_COMMAND,
         };
      }
      try {
         // The config writer; defaults to the owner-only writer of the data folder.
         const writeConfig: (port: number, dataFolder: string) => string = options.writeConfig ?? writeMcpConfig;
         // The config file path, rewritten on every wired launch.
         const file: string = writeConfig(mcpPort, options.dataFolder);
         if (!isSafeConfigPath(file)) {
            console.warn('Wiretap sidecar | MCP auto-wiring skipped: the config path cannot be safely quoted');
            return {
               command,
               warning: TERMINAL_WARNINGS.UNWIRED_PATH,
            };
         }
         return { command: withClaudeSettings(withSkillFolder(command, mcpPort, file), command, mcpPort) };
      } catch (error) {
         console.error('Wiretap sidecar | could not write the MCP config file; launching claude without it:', error);
         return {
            command,
            warning: TERMINAL_WARNINGS.UNWIRED_WRITE,
         };
      }
   }

   /**
    * Wire the MCP config and, when the skill folder can be created and safely quoted, `--add-dir` of that folder.
    * @param {string} command - The allowlisted `claude` command line.
    * @param {number} mcpPort - The configured MCP port.
    * @param {string} configPath - The written, safely quotable MCP config path.
    * @returns {string} The command line to spawn.
    */
   function withSkillFolder(command: string, mcpPort: number, configPath: string): string {
      // The skill folder creator; defaults to the one of the data folder.
      const ensure: (port: number, dataFolder: string) => string = options.ensureSkillsDir ?? ensureSkillsDir;
      // The `--add-dir` path of the skill folder.
      let addDir: string;
      try {
         addDir = ensure(mcpPort, options.dataFolder);
      } catch (error) {
         console.error(
            'Wiretap sidecar | could not create the skill folder; launching claude without --add-dir:',
            error,
         );
         return wireMcpConfig(command, configPath);
      }
      if (!isSafeConfigPath(addDir)) {
         console.warn('Wiretap sidecar | --add-dir skipped: the skill folder path cannot be safely quoted');
         return wireMcpConfig(command, configPath);
      }
      return wireMcpConfig(command, configPath, addDir);
   }

   /**
    * Append `--settings` of the Claude settings file to a wired command. A command that already passes `--settings`
    * is left as it is and the file is not written; a settings file that cannot be written or safely quoted is logged
    * and the command is returned as it came, so the MCP wiring never depends on the answer hooks.
    * @param {string} wired - The command line with the MCP config (and skill folder) wired in.
    * @param {string} command - The command line the client asked for, judged for its own `--settings`.
    * @param {number} mcpPort - The configured MCP port.
    * @returns {string} The command line to spawn.
    */
   function withClaudeSettings(wired: string, command: string, mcpPort: number): string {
      if (passesSettings(command)) {
         console.warn('Wiretap sidecar | answer buttons off: the command already passes --settings');
         return wired;
      }
      // The settings writer; defaults to the owner-only writer of the data folder.
      const writeSettings: (port: number, dataFolder: string) => string = options.writeSettings ?? writeClaudeSettings;
      // The settings file path, rewritten on every wired launch.
      let settingsPath: string;
      try {
         settingsPath = writeSettings(mcpPort, options.dataFolder);
      } catch (error) {
         console.error(
            'Wiretap sidecar | could not write the Claude settings file; launching claude without answer buttons:',
            error,
         );
         return wired;
      }
      if (!isSafeConfigPath(settingsPath)) {
         console.warn('Wiretap sidecar | answer buttons off: the settings path cannot be safely quoted');
         return wired;
      }
      return wireClaudeSettings(wired, settingsPath);
   }

   /**
    * Add the launch warnings of the running PTY to a terminal state.
    * @param {T} state - The terminal state to send.
    * @returns {T & { warnings?: string[] }} The state unchanged when there are no warnings, else a copy carrying a
    *          copy of the warning codes.
    */
   function withWarnings<T extends object>(state: T): T & { warnings?: string[] } {
      if (warnings.length === 0) {
         return state;
      }
      return {
         ...state,
         warnings: [...warnings],
      };
   }

   /**
    * Report whether a value is a usable terminal dimension.
    * @param {unknown} value - The candidate columns or rows value from a socket payload.
    * @returns {boolean} True when the value is an integer within 1..MAX_TERMINAL_DIMENSION.
    */
   function isValidDimension(value: unknown): value is number {
      return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_TERMINAL_DIMENSION;
   }

   /**
    * Report whether a value is a non-null, non-array object.
    * @param {unknown} payload - The candidate socket payload.
    * @returns {boolean} True when the payload is a plain-shaped object.
    */
   function isObjectPayload(payload: unknown): payload is Record<string, unknown> {
      return typeof payload === 'object' && payload !== null && !Array.isArray(payload);
   }

   /**
    * Append a chunk to the scrollback buffer, keeping its last `scrollbackLimit` characters (UTF-16 code units).
    * @param {string} chunk - The output chunk to retain.
    */
   function appendScrollback(chunk: string): void {
      scrollback += chunk;
      if (scrollback.length > scrollbackLimit) {
         scrollback = scrollback.slice(scrollback.length - scrollbackLimit);
      }
   }

   /**
    * Create the terminal's workspace when missing and return it. When it cannot be created or is a symbolic link, log
    * why and return the sidecar's own folder.
    * @returns {string} The folder of a launch that names none, or none that is found.
    */
   function defaultStartFolder(): string {
      try {
         return ensureWorkspace(options.dataFolder);
      } catch (error) {
         console.log(`Wiretap sidecar | could not create the terminal workspace: ${describeCause(error)}`);
         return process.cwd();
      }
   }

   /**
    * Spawn the PTY if none is running; a launch while one runs is ignored with one throttled log line, and the
    * launching socket alone is sent `LAUNCH_IGNORED_NOTICE` as terminal output every time (it is not kept in the
    * scrollback). A payload that is not an object, whose `command` is neither absent nor a string, or whose `cols` or
    * `rows` is present but not an integer within 1..MAX_TERMINAL_DIMENSION, launches nothing: the payload comes from
    * an untrusted socket event. An absent `cols` or `rows` keeps the stored size. The
    * payload's `scrollback` sets the replay size for this PTY (any value that is not a positive integer gives the
    * default); a size past `TERMINAL_SCROLLBACK_WARN` is kept and logged once. The launch state, and every state
    * of this PTY run, carries the codes of its launch warnings (the wiring warning, then `cwd-missing`, when there are
    * any). A `cwd` that is neither absent nor a string launches nothing, before any file is written. The PTY starts in
    * `cwd` when it is an absolute path to an existing directory; any other string starts it in the workspace of the
    * data folder with the `cwd-missing` warning, whose code carries no path. Absent, it starts in the workspace. A
    * workspace that cannot be created is logged, and the sidecar's own folder takes its place for that launch. The
    * folder of the wired files does not depend on `cwd`.
    * @param {Socket} socket - The socket that asked for the launch.
    * @param {LaunchPayload} payload - The launch parameters.
    */
   function launch(socket: Socket, payload: LaunchPayload): void {
      if (term) {
         logLaunchIgnored('Wiretap sidecar | terminal launch ignored: a terminal is already running');
         socket.emit(TERMINAL_DATA, { chunk: LAUNCH_IGNORED_NOTICE });
         return;
      }
      if (
         !isObjectPayload(payload) ||
         (payload.command !== undefined && typeof payload.command !== 'string')
      ) {
         console.warn('Wiretap sidecar | terminal launch ignored: the payload command is not a string');
         return;
      }
      if (payload.cwd !== undefined && typeof payload.cwd !== 'string') {
         console.warn('Wiretap sidecar | terminal launch ignored: the payload cwd is not a string');
         return;
      }
      if (
         (payload.cols !== undefined && !isValidDimension(payload.cols)) ||
         (payload.rows !== undefined && !isValidDimension(payload.rows))
      ) {
         console.warn('Wiretap sidecar | terminal launch ignored: the payload size is invalid');
         return;
      }
      // The command line the client asked for.
      const requested: string = payload.command ?? 'claude';
      // The command line to spawn, with the MCP config wired in when applicable, and the wiring warning.
      const wired: WiredCommand = withMcpWiring(requested);
      // The command line to spawn.
      const command: string = wired.command;
      // The codes of this launch's warnings, in the order the GM is shown them.
      const launchWarnings: string[] = [];
      if (wired.warning !== undefined) {
         launchWarnings.push(wired.warning);
      }
      // The folder to start the PTY in.
      const start: StartFolder = startFolder(payload.cwd, defaultStartFolder());
      if (!start.found) {
         launchWarnings.push(TERMINAL_WARNINGS.CWD_MISSING);
      }
      size = { cols: payload.cols ?? size.cols, rows: payload.rows ?? size.rows };
      scrollback = '';
      scrollbackLimit = scrollbackChars(payload.scrollback);
      if (scrollbackLimit > TERMINAL_SCROLLBACK_WARN) {
         console.warn(
            `Wiretap sidecar | terminal scrollback of ${scrollbackLimit} characters is more than the ` +
               `${TERMINAL_SCROLLBACK_WARN} recommended; a reattach replays all of it in one message`,
         );
      }
      // The spawn executable and arguments for the host platform.
      const { file, args }: { file: string; args: string[] | string } = resolveSpawn(
         command,
         process.platform,
         process.env.ComSpec,
      );
      // The spawned PTY.
      const child: pty.IPty = spawn(file, args, {
         name: 'xterm-color',
         cols: size.cols,
         rows: size.rows,
         cwd: start.folder,
         env: process.env as { [key: string]: string },
         ...resolvePtyOptions(process.platform, process.env),
      });
      term = child;
      warnings = launchWarnings;
      claudeRunning = isClaudeCommand(requested);
      child.onData((chunk) => {
         // The closing notice stays on the screen while the terminal ends.
         if (termEnding !== null) {
            return;
         }
         appendScrollback(chunk);
         io.emit(TERMINAL_DATA, { chunk });
      });
      // Settles `termExited` of this PTY.
      let reportExit: () => void = () => undefined;
      termExited = new Promise((resolve) => {
         reportExit = resolve;
      });
      termEnding = null;
      child.onExit(({ exitCode, signal }) => {
         reportExit();
         options.onEnd?.();
         term = null;
         claudeRunning = false;
         scrollback = '';
         warnings = [];
         io.emit(TERMINAL_EXIT, { code: exitCode, signal: signal ? String(signal) : undefined });
         io.emit(TERMINAL_STATE, { running: false, claude: false });
      });
      io.emit(
         TERMINAL_STATE,
         withWarnings({
            running: true,
            claude: claudeRunning,
            cols: size.cols,
            rows: size.rows,
         }),
      );
   }

   /**
    * End a PTY's command on Windows. node-pty's `kill` alone is not enough: it waits for the console's first output,
    * runs in this process, and closes the console without ending a program the shell is just starting or one that runs
    * on a console of its own (what a program starts with a hidden window). Once the program that started it has ended,
    * nothing links such a program to the terminal any more, so `taskkill` cannot run beside or after `kill`. So the
    * process tree is ended first, and the console is closed after it, which reaches a program that `taskkill` did not
    * see yet.
    * @param {pty.IPty} child - The PTY to end.
    * @param {Promise<void>} exited - Resolves when that PTY reports its exit.
    * @returns {Promise<void>} Resolves at the exit, or after `TERMINAL_END_LIMIT_MS` with a log line that names the
    *          process that may still run; rejects with the kill error.
    */
   async function endOnWindows(child: pty.IPty, exited: Promise<void>): Promise<void> {
      // True once the PTY reported its exit; node-pty must not be asked to kill it then.
      let hasExited: boolean = false;
      void exited.then(() => {
         hasExited = true;
      });
      // The timer of the limit.
      let timer: NodeJS.Timeout | undefined;
      // Resolves at the limit, after the log line.
      const limit: Promise<void> = new Promise((resolve) => {
         timer = setTimeout(() => {
            console.error(
               `Wiretap sidecar | the terminal did not end within ${TERMINAL_END_LIMIT_MS} ms; ` +
                  `process ${child.pid} may still run`,
            );
            resolve();
         }, TERMINAL_END_LIMIT_MS);
      });
      try {
         await Promise.race([
            endProcessTree(child.pid),
            limit,
         ]);
         if (!hasExited) {
            child.kill();
         }
         await Promise.race([
            exited,
            limit,
         ]);
      } finally {
         clearTimeout(timer);
      }
   }

   /**
    * End the command of a PTY. On Windows the first call shows every client, and every client that connects before the
    * exit, `CLOSING_NOTICE` in place of the command's output, and a second call joins the end already under way;
    * elsewhere every call signals the command at once and nothing is waited for.
    * @param {pty.IPty} child - The running PTY.
    * @returns {Promise<void>} Resolves once the caller may exit; rejects with the kill error.
    */
   async function endTerminal(child: pty.IPty): Promise<void> {
      if (process.platform !== 'win32') {
         child.kill();
         return;
      }
      if (termEnding === null) {
         termEnding = endOnWindows(child, termExited);
         scrollback = CLOSING_NOTICE;
         io.emit(TERMINAL_DATA, { chunk: CLOSING_NOTICE });
      }
      await termEnding;
   }

   return {
      handleConnection(socket: Socket): void {
         // Report current state and replay scrollback so a fresh/reconnecting client reattaches.
         socket.emit(
            TERMINAL_STATE,
            withWarnings({
               running: term !== null,
               claude: claudeRunning,
               cols: size.cols,
               rows: size.rows,
            }),
         );
         if (term && scrollback) {
            socket.emit(TERMINAL_DATA, { chunk: scrollback });
         }
         socket.on(TERMINAL_LAUNCH, (payload: LaunchPayload) => launch(socket, payload));
         socket.on(TERMINAL_INPUT, (payload: InputPayload) => {
            if (!isObjectPayload(payload) || typeof payload.data !== 'string') {
               console.warn('Wiretap sidecar | terminal input ignored: the payload data is not a string');
               return;
            }
            if (term === null) {
               return;
            }
            term.write(payload.data);
            options.onInput?.(payload.data);
         });
         socket.on(TERMINAL_RESIZE, (payload: ResizePayload) => {
            if (!isObjectPayload(payload) || !isValidDimension(payload.cols) || !isValidDimension(payload.rows)) {
               console.warn('Wiretap sidecar | terminal resize ignored: the payload size is invalid');
               return;
            }
            size = { cols: payload.cols, rows: payload.rows };
            term?.resize(payload.cols, payload.rows);
         });
         socket.on(TERMINAL_CLOSE, () => {
            if (term !== null) {
               void endTerminal(term);
            }
         });
      },

      /**
       * Tear down the manager: end any running PTY and clear retained state. State is cleared before the end is waited
       * for, and even if the kill throws (the kill error then rejects). Safe to call multiple times; a second call is a
       * no-op. The MCP config file and the Claude settings file are left in place. A process that exits on Windows
       * before this resolves can leave the command running.
       * @returns {Promise<void>} Resolves once the caller may exit; rejects with the kill error.
       */
      async dispose(): Promise<void> {
         // The PTY to end, read before the state is cleared.
         const child: pty.IPty | null = term;
         term = null;
         claudeRunning = false;
         scrollback = '';
         warnings = [];
         if (child !== null) {
            await endTerminal(child);
         }
      },
   };
}
