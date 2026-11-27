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
   scrollbackChars,
} from '../shared/protocol.js';
import { resolvePtyOptions } from './ptyOptions.ts';
import { resolveSpawn } from './spawnCommand.ts';
import { isSafeConfigPath, planMcpWiring, wireMcpConfig, type McpWiringPlan } from './mcpWiring.ts';
import { writeMcpConfig } from './mcpConfigFile.ts';
import { ensureSkillsDir } from './skillFolder.ts';
import { createLogThrottle } from './logThrottle.ts';

// Largest accepted terminal dimension in columns or rows; bounds what an untrusted client can hand to node-pty.
const MAX_TERMINAL_DIMENSION: number = 1000;

// The output chunk sent only to a socket whose launch is ignored because a terminal already runs; the client shows
// terminal output as it arrives, so the GM sees why nothing new started.
const LAUNCH_IGNORED_NOTICE: string = '\r\n[Wiretap] A terminal is already running; the launch was ignored.\r\n';

// Length of one window of the ignored-launch log throttle, in milliseconds.
const LAUNCH_IGNORED_LOG_WINDOW_MS: number = 60_000;

// Most ignored-launch lines written per window; any socket can send launches in a loop.
const LAUNCH_IGNORED_LOG_LIMIT: number = 10;

interface LaunchPayload {
   command?: string;
   cols?: number;
   rows?: number;
   scrollback?: unknown;
}

/** Options for the terminal manager. */
export interface TerminalManagerOptions {
   /** The MCP port to auto-wire into a launched `claude`; when unset, commands are spawned unchanged. */
   mcpPort?: number;
   /** Writes the MCP config file for a port under a root and returns its path; defaults to `writeMcpConfig`. */
   writeConfig?: (mcpPort: number, root?: string) => string;
   /**
    * Creates the skill folder of a port under a root when missing and returns its `--add-dir` path; called on every
    * wired launch once the MCP config is written; defaults to `ensureSkillsDir` of `server/skillFolder.ts`.
    */
   ensureSkillsDir?: (mcpPort: number, root?: string) => string;
   /** The directory containing `.wiretap/`, for the MCP config and the skill folder; defaults to the module root. */
   configRoot?: string;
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
 * @param {TerminalManagerOptions} [options] - Optional MCP auto-wiring settings; a plain `claude` launch gets
 *        `--mcp-config` and `--add-dir` appended.
 * @returns {{ handleConnection: (socket: Socket) => void; dispose: () => void }} The manager with a per-socket
 *          connection handler and a dispose method.
 */
export function createTerminalManager(
   io: Server,
   spawn: typeof pty.spawn = pty.spawn,
   options: TerminalManagerOptions = {},
): { handleConnection: (socket: Socket) => void; dispose: () => void } {
   // The running PTY, or null when none is running.
   let term: pty.IPty | null = null;
   // Recent PTY output replayed to a reattaching client.
   let scrollback: string = '';
   // Characters of output kept in `scrollback`, set by each launch from the GM's scrollback setting.
   let scrollbackLimit: number = TERMINAL_SCROLLBACK_DEFAULT;
   // The last known terminal dimensions.
   let size: ResizePayload = { cols: 80, rows: 24 };
   // Writes an ignored-launch line subject to the per-window limit, with one summary line per window.
   const logLaunchIgnored: (line: string) => void = createLogThrottle({
      log: (line) => console.warn(line),
      now: Date.now,
      limit: LAUNCH_IGNORED_LOG_LIMIT,
      windowMs: LAUNCH_IGNORED_LOG_WINDOW_MS,
      noun: 'ignored terminal launch lines',
   });
   /**
    * Auto-wire the MCP endpoint and the skill folder into an allowlisted `claude` command. The config file is
    * (re)written and the skill folder ensured on every wired launch. Returns the command unchanged (and logs why when
    * the cause is a skipped command line, an unquotable config path or a failed config write) when no MCP port is
    * configured, the command is not `claude`, or the config file cannot be written or quoted; the skill folder is
    * then not touched. Once the config is wired, a skill folder that cannot be created or quoted is logged and only
    * `--mcp-config` is appended, so MCP wiring never depends on the skill folder.
    * @param {string} command - The command line requested for launch.
    * @returns {string} The command line to spawn.
    */
   function withMcpWiring(command: string): string {
      // The configured MCP port, if any.
      const mcpPort: number | undefined = options.mcpPort;
      if (mcpPort === undefined || mcpPort <= 0) {
         return command;
      }
      // The wiring decision for this command line.
      const plan: McpWiringPlan = planMcpWiring(command);
      if (plan.kind === 'not-claude') {
         return command;
      }
      if (plan.kind === 'skip') {
         console.warn(`Wiretap sidecar | MCP auto-wiring skipped: ${plan.reason}`);
         return command;
      }
      try {
         // The config writer; defaults to the module-local owner-only writer.
         const writeConfig: (port: number, root?: string) => string = options.writeConfig ?? writeMcpConfig;
         // The config file path, rewritten on every wired launch.
         const file: string = writeConfig(mcpPort, options.configRoot);
         if (!isSafeConfigPath(file)) {
            console.warn('Wiretap sidecar | MCP auto-wiring skipped: the config path cannot be safely quoted');
            return command;
         }
         return withSkillFolder(command, mcpPort, file);
      } catch (error) {
         console.error('Wiretap sidecar | could not write the MCP config file; launching claude without it:', error);
         return command;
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
      // The skill folder creator; defaults to the module-local one.
      const ensure: (port: number, root?: string) => string = options.ensureSkillsDir ?? ensureSkillsDir;
      // The `--add-dir` path of the skill folder.
      let addDir: string;
      try {
         addDir = ensure(mcpPort, options.configRoot);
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
    * Spawn the PTY if none is running; a launch while one runs is ignored with one throttled log line, and the
    * launching socket alone is sent `LAUNCH_IGNORED_NOTICE` as terminal output every time (it is not kept in the
    * scrollback). A payload that is not an object, whose `command` is neither absent nor a string, or whose `cols` or
    * `rows` is present but not an integer within 1..MAX_TERMINAL_DIMENSION, launches nothing: the payload comes from
    * an untrusted socket event. An absent `cols` or `rows` keeps the stored size. The
    * payload's `scrollback` sets the replay size for this PTY (any value that is not a positive integer gives the
    * default); a size past `TERMINAL_SCROLLBACK_WARN` is kept and logged once.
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
      if (
         (payload.cols !== undefined && !isValidDimension(payload.cols)) ||
         (payload.rows !== undefined && !isValidDimension(payload.rows))
      ) {
         console.warn('Wiretap sidecar | terminal launch ignored: the payload size is invalid');
         return;
      }
      // The command line to spawn, with the MCP config wired in when applicable.
      const command: string = withMcpWiring(payload.command ?? 'claude');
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
         cwd: process.cwd(),
         env: process.env as { [key: string]: string },
         ...resolvePtyOptions(process.platform, process.env),
      });
      term = child;
      child.onData((chunk) => {
         appendScrollback(chunk);
         io.emit(TERMINAL_DATA, { chunk });
      });
      child.onExit(({ exitCode, signal }) => {
         term = null;
         scrollback = '';
         io.emit(TERMINAL_EXIT, { code: exitCode, signal: signal ? String(signal) : undefined });
         io.emit(TERMINAL_STATE, { running: false });
      });
      io.emit(TERMINAL_STATE, { running: true, cols: size.cols, rows: size.rows });
   }

   return {
      handleConnection(socket: Socket): void {
         // Report current state and replay scrollback so a fresh/reconnecting client reattaches.
         socket.emit(TERMINAL_STATE, { running: term !== null, cols: size.cols, rows: size.rows });
         if (term && scrollback) {
            socket.emit(TERMINAL_DATA, { chunk: scrollback });
         }
         socket.on(TERMINAL_LAUNCH, (payload: LaunchPayload) => launch(socket, payload));
         socket.on(TERMINAL_INPUT, (payload: InputPayload) => {
            if (!isObjectPayload(payload) || typeof payload.data !== 'string') {
               console.warn('Wiretap sidecar | terminal input ignored: the payload data is not a string');
               return;
            }
            term?.write(payload.data);
         });
         socket.on(TERMINAL_RESIZE, (payload: ResizePayload) => {
            if (!isObjectPayload(payload) || !isValidDimension(payload.cols) || !isValidDimension(payload.rows)) {
               console.warn('Wiretap sidecar | terminal resize ignored: the payload size is invalid');
               return;
            }
            size = { cols: payload.cols, rows: payload.rows };
            term?.resize(payload.cols, payload.rows);
         });
         socket.on(TERMINAL_CLOSE, () => term?.kill());
      },

      /**
       * Tear down the manager: kill any running PTY and clear retained state. State is cleared even if the kill
       * throws (the kill error then propagates). Safe to call multiple times; a second call is a no-op. The MCP
       * config file is left in place.
       * @returns {void}
       */
      dispose(): void {
         try {
            term?.kill();
         } finally {
            term = null;
            scrollback = '';
         }
      },
   };
}
