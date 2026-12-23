import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from 'socket.io';
import { createTerminalManager } from './terminal.ts';
import { createFoundryBridge } from './foundryBridge.ts';
import { startMcpServer } from './mcp.ts';
import { createClaudeRequests, type ClaudeRequests } from './claudeRequests.ts';
import { truncateUtf8 } from './utf8.ts';
import { createLogThrottle } from './logThrottle.ts';
import { isMcpHostAllowed, isOriginAllowed } from './origins.ts';
import type { AgentScriptStoreOptions } from './agentScripts.ts';
import { startAgent, type AgentOptions } from './agentRunner.ts';
import type { BackupStoreOptions } from './backups.ts';
import {
   createSkillFolder,
   startSkillMirror,
   type SkillFolder,
   type SkillFolderOptions,
   type SkillMirror,
} from './skillFolder.ts';
import { describeCause } from './logText.ts';
import type { ServerMode } from './serverMode.ts';
import { createWriteLog, type WriteLog, type WriteLogOptions } from './writeLog.ts';

// Length in milliseconds of the window that bounds refused-handshake log lines.
const HANDSHAKE_REFUSAL_LOG_WINDOW_MS: number = 60_000;

// Maximum refused-handshake log lines inside one window.
const HANDSHAKE_REFUSAL_LOG_LIMIT: number = 10;

// Maximum UTF-8 bytes of a refused request value written to the log.
const MAX_LOGGED_VALUE_BYTES: number = 64;

/** Why a Socket.IO handshake is refused. */
interface HandshakeRefusal {
   /** What is wrong with the request, as the answer and the log line name it. */
   what: 'Origin' | 'Host' | 'JSONP';
   /** The request value that was refused; the log line shows its start. */
   value: string | undefined;
}

/**
 * Judge a Socket.IO handshake so that no page of another site gets a session. An `Origin` that is not allowed is
 * refused (cross-site WebSocket hijack). A browser sends no `Origin` in two cases, which are refused by what they do
 * send: a page whose name was pointed at 127.0.0.1 (DNS rebinding) sends that name as `Host`, and a script tag can
 * read an answer only as JSONP, which Engine.IO sends when the query has a `j`. Engine.IO asks once per session, so
 * the later requests of a session need its id, which only an accepted handshake gives.
 * @param {http.IncomingMessage} req - The handshake request.
 * @param {readonly string[]} allowedOrigins - The page origins the sidecar accepts.
 * @param {number} boundPort - The port the Socket.IO server is bound to.
 * @returns {HandshakeRefusal | null} Why the handshake is refused, or null when it is accepted.
 */
function handshakeRefusal(
   req: http.IncomingMessage,
   allowedOrigins: readonly string[],
   boundPort: number,
): HandshakeRefusal | null {
   if (!isOriginAllowed(req.headers.origin, allowedOrigins)) {
      return {
         what: 'Origin',
         value: req.headers.origin,
      };
   }
   if (!isMcpHostAllowed(req.headers.host, boundPort)) {
      return {
         what: 'Host',
         value: req.headers.host,
      };
   }
   if (new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.has('j')) {
      return {
         what: 'JSONP',
         value: req.url,
      };
   }
   return null;
}

/**
 * Create and start a Wiretap sidecar Socket.IO server with the MCP bridge attached and, in `full` mode, the terminal
 * relay and the skill folder. In `full` mode with a positive MCP port the skill folder is created before this function
 * returns (a failure is logged and the sidecar still starts), a mirror keeps it equal to the bridge's listed skills
 * (its start sync empties it and recycles what an earlier run left in its holding area; while no GM endpoint is
 * reachable, or the reachable one has not pushed its skills since it identified, it keeps the last set; an unwanted
 * skill moves at once to the holding area outside the add-dir path and is recycled in the background), and the terminal
 * manager wires the data folder's MCP config and skill folder into a launched `claude`. In `full` mode one store also
 * holds the questions and permission requests the answer hooks of that `claude` post to the MCP server's hook route;
 * every client is sent them and the first answer is returned to Claude, and the end of the terminal answers each with
 * no decision. In `mcp-only` mode no terminal manager, skill folder, mirror or request store is created, the hook route
 * answers 404 and terminal events are not handled. With `options.agent`, once both ports
 * are bound and unless `dispose` already ran, the agent file is read and the agent runner started (`startAgent`);
 * without it nothing reads the agent file.
 * @param {number} port - The TCP port the Socket.IO server listens on, on 127.0.0.1 only (0 selects an ephemeral port,
 *        used by tests).
 * @param {number} mcpPort - The TCP port the MCP HTTP server listens on.
 * @param {ServerMode} [mode] - `'full'` (terminal + MCP, default) or `'mcp-only'` (MCP and the Foundry bridge only).
 * @param {{ dataFolder: string; allowedOrigins: readonly string[]; backups?: Omit<BackupStoreOptions, 'dataFolder'>;
 *        skills?: Omit<SkillFolderOptions, 'dataFolder'>; agentScripts?: Omit<AgentScriptStoreOptions, 'dataFolder'>;
 *        agent?: Omit<AgentOptions, 'dataFolder' | 'allowedOrigins'>;
 *        writeLog?: Omit<WriteLogOptions, 'dataFolder'> }} options - The data folder, which every store, the skill
 *        folder, the agent file and the terminal use; the page origins the Socket.IO and MCP servers accept, one of
 *        which the agent file's Foundry address must be; and the optional injected settings of the backup store and
 *        the agent script store (passed to the MCP server), the skill folder, the agent (given only with `--agent`)
 *        and the write log (one write log, which the MCP server writes and the Foundry bridge reads). Only the backup
 *        store, the skill folder and the write log recycle files through the `trash` package; the agent script store
 *        removes no file.
 * @returns {{ io: Server; bridge: ReturnType<typeof createFoundryBridge>; ready: Promise<void>;
 *          dispose: () => Promise<void> }}
 *          The started server; the Foundry bridge (its `invoke` accepts the per-call `endpoint` option); a promise
 *          that resolves once both ports are bound (or rejects when either bind fails); and a dispose function that
 *          stops the agent runner, kills any PTY, stops the skill mirror, closes both servers and stops the endpoint
 *          health probes.
 */
export function createWiretapServer(
   port: number,
   mcpPort: number,
   mode: ServerMode = 'full',
   options: {
      dataFolder: string;
      allowedOrigins: readonly string[];
      backups?: Omit<BackupStoreOptions, 'dataFolder'>;
      skills?: Omit<SkillFolderOptions, 'dataFolder'>;
      agentScripts?: Omit<AgentScriptStoreOptions, 'dataFolder'>;
      agent?: Omit<AgentOptions, 'dataFolder' | 'allowedOrigins'>;
      writeLog?: Omit<WriteLogOptions, 'dataFolder'>;
   },
): {
   io: Server;
   bridge: ReturnType<typeof createFoundryBridge>;
   ready: Promise<void>;
   dispose: () => Promise<void>;
} {
   // The HTTP server Socket.IO attaches to; bound to loopback only, because the terminal launch and GM-bridge
   // identify events are unauthenticated and the `cors` option constrains browsers, not other network hosts.
   const httpServer: http.Server = http.createServer();
   // The port the server is bound to; differs from `port` when 0 requested an ephemeral port. The Host check reads it.
   let boundPort: number = port;
   // Resolves once the HTTP server is bound (`address()` is null before that); rejects when the bind fails.
   const socketReady: Promise<void> = new Promise((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(port, '127.0.0.1', () => {
         httpServer.off('error', reject);
         boundPort = (httpServer.address() as AddressInfo).port;
         resolve();
      });
   });
   // Writes a refused-handshake log line subject to the per-window limit, with one summary line per window.
   const logRefusal: (line: string) => void = createLogThrottle({
      log: (line) => console.log(line),
      now: Date.now,
      limit: HANDSHAKE_REFUSAL_LOG_LIMIT,
      windowMs: HANDSHAKE_REFUSAL_LOG_WINDOW_MS,
      noun: 'handshake refusals',
   });
   // The Socket.IO server carrying terminal and bridge events; `io.close()` also closes `httpServer`.
   const io: Server = new Server(httpServer, {
      cors: {
         origin: [...options.allowedOrigins],
      },
      // `cors` only shapes browser responses; this refuses the WebSocket or polling handshake of a page of any other
      // site. A handshake with no Origin (a local non-browser process) is allowed. A refusal is logged through a
      // throttle with the refused value bounded to 64 bytes: an unauthenticated page could otherwise write unbounded
      // log output.
      allowRequest: (req, callback) => {
         // Why the handshake is refused, if it is.
         const refusal: HandshakeRefusal | null = handshakeRefusal(req, options.allowedOrigins, boundPort);
         if (refusal === null) {
            callback(null, true);
         } else {
            logRefusal(
               `Wiretap sidecar | refused ${refusal.what} ${JSON.stringify(
                  truncateUtf8(String(refusal.value), MAX_LOGGED_VALUE_BYTES),
               )}`,
            );
            callback(`${refusal.what} not allowed`, false);
         }
      },
   });

   // The questions and permission requests of the running claude, offered to every client; absent in `mcp-only` mode.
   const claudeRequests: ClaudeRequests | undefined = mode === 'full' ? createClaudeRequests(io) : undefined;
   // The terminal relay; absent in `mcp-only` mode. It keeps its files in the data folder and hands every input
   // to the request store, which decides whether a key answered Claude's permission dialog; the end of the terminal
   // answers every open and held request with no decision.
   const terminal: ReturnType<typeof createTerminalManager> | undefined =
      mode === 'full'
         ? createTerminalManager(io, undefined, {
            mcpPort,
            dataFolder: options.dataFolder,
            onEnd: (): void => claudeRequests?.clear(),
            onInput: (data: string): void => claudeRequests?.terminalKey(data),
         })
         : undefined;
   // The write log of mutating calls: the MCP server appends to it and the bridge answers the GM window's reads.
   const writeLog: WriteLog = createWriteLog({
      ...options.writeLog,
      dataFolder: options.dataFolder,
   });
   // The Foundry bridge that routes MCP operations to an identified GM client.
   const bridge: ReturnType<typeof createFoundryBridge> = createFoundryBridge({ writeLog });
   // The mirror keeping the skill folder equal to the bridge's listed skills, kept as it is while no endpoint is
   // reachable or the reachable one has not pushed its skills; absent in `mcp-only` mode or on port 0.
   let mirror: SkillMirror | undefined;
   if (mode === 'full' && mcpPort > 0) {
      // The skill folder a terminal-launched `claude` receives with `--add-dir`.
      const folder: SkillFolder = createSkillFolder(mcpPort, {
         ...options.skills,
         dataFolder: options.dataFolder,
      });
      try {
         folder.ensure();
      } catch (error) {
         console.log(`Wiretap sidecar | could not create the skill folder: ${describeCause(error)}`);
      }
      mirror = startSkillMirror(bridge, folder);
   }
   // The MCP HTTP server.
   const mcp: ReturnType<typeof startMcpServer> = startMcpServer(bridge, mcpPort, {
      dataFolder: options.dataFolder,
      allowedOrigins: options.allowedOrigins,
      backups: options.backups,
      agentScripts: options.agentScripts,
      writeLog,
      claudeRequests,
   });
   // Resolves once both the Socket.IO and MCP ports are bound; rejects with the first bind failure.
   const ready: Promise<void> = Promise.all([socketReady, mcp.ready]).then(() => undefined);
   // True once `dispose` ran; an agent runner is not started after that.
   let disposed: boolean = false;
   // The agent runner, once started.
   let agent: { stop(): void } | undefined;
   // The agent options, read into a constant so the start callback sees the same value.
   const agentOptions: Omit<AgentOptions, 'dataFolder' | 'allowedOrigins'> | undefined = options.agent;
   if (agentOptions !== undefined) {
      // The runner needs the bound Socket.IO port for its sidecar address. A bind failure is reported through `ready`
      // itself, so this chain drops it rather than raising a second, unhandled rejection.
      ready.then(
         (): void => {
            if (!disposed) {
               agent = startAgent({
                  ...agentOptions,
                  dataFolder: options.dataFolder,
                  allowedOrigins: options.allowedOrigins,
                  sidecarPort: (httpServer.address() as AddressInfo).port,
                  bridge,
               });
            }
         },
         (): void => undefined,
      );
   }

   io.on('connection', (socket) => {
      console.log(`Wiretap sidecar | client connected: ${socket.id}`);
      terminal?.handleConnection(socket);
      claudeRequests?.handleConnection(socket);
      bridge.handleConnection(socket);
      socket.on('disconnect', (reason) => {
         console.log(`Wiretap sidecar | client disconnected: ${socket.id} (${reason})`);
      });
   });

   /**
    * Tear down the sidecar: stop the agent runner (which starts its browser close without waiting; `playwright-core`
    * also kills a launched browser when the process exits), kill any running PTY (full mode), stop the skill mirror,
    * stop the MCP server, stop the endpoint health probes, then close the Socket.IO server. These steps run before the
    * first wait, and each runs even when an earlier one throws, so both ports are always released and no probe timer is
    * left. Last, wait for the end of the terminal's command, which on Windows a process that exits earlier would leave
    * running.
    * @returns {Promise<void>} Resolves once the caller may exit; rejects when a step failed.
    */
   async function dispose(): Promise<void> {
      disposed = true;
      // The end of the terminal's command, once its kill was asked for.
      let terminalEnded: Promise<void> | undefined;
      try {
         agent?.stop();
      } finally {
         try {
            terminalEnded = terminal?.dispose();
         } finally {
            try {
               mirror?.dispose();
            } finally {
               try {
                  mcp.close();
               } finally {
                  try {
                     bridge.dispose();
                  } finally {
                     try {
                        io.close();
                     } finally {
                        await terminalEnded;
                     }
                  }
               }
            }
         }
      }
   }

   return { io, bridge, ready, dispose };
}
