import { randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import type net from 'node:net';
import type { AddressInfo } from 'node:net';
import { McpServer, type RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest, type CallToolResult, type RequestId } from '@modelcontextprotocol/sdk/types.js';
import { z, type ZodRawShape } from 'zod';
import packageJson from '../package.json' with { type: 'json' };
import { getBudget } from '../shared/budgets.js';
import { ENDPOINT_KINDS, OP_FAILED } from '../shared/protocol.js';
import { RESERVED_SCRIPT_NAMES, USER_INTERACTION_META_KEY } from '../shared/scripts.js';
import { createApprovalAsk, type ApprovalAsk, type AskFor } from './approvalElicit.ts';
import { createAgentScriptStore, type AgentScriptStore, type AgentScriptStoreOptions } from './agentScripts.ts';
import { createAgentScriptTools, type AgentScriptTools } from './agentScriptTools.ts';
import { createBackupTools, type BackupBridge } from './backupTools.ts';
import { createBackupStore, type BackupStoreOptions } from './backups.ts';
import { BridgeError, type EndpointKind, type InvokeOptions, type Router } from './endpoints.ts';
import { createHandleStore, type HandleStore, type SliceResult } from './handles.ts';
import {
   LIST_CHANGED_MAX_WAIT_MS,
   LIST_CHANGED_QUIET_MS,
   createDebouncer,
   createSessionManager,
   type Debouncer,
   type ManagedSession,
   type SessionManager,
   type SessionTimers,
} from './mcpSessions.ts';
import { createLogThrottle } from './logThrottle.ts';
import { describeCause } from './logText.ts';
import { isMcpHostAllowed, isOriginAllowed } from './origins.ts';
import { CLAUDE_HOOK_PATH } from './mcpWiring.ts';
import type { ClaudeRequests } from './claudeRequests.ts';
import {
   failureResult,
   spillResultKey,
   withResultBudget,
   type ResultBudgetOptions,
   type ToolExtra,
   type ToolHandler,
} from './resultBudget.ts';
import { resolveHandleArgs, type HandleInputOutcome } from './handleInput.ts';
import { toolContent } from './resultContent.ts';
import {
   DISPATCHER_INSTRUCTIONS,
   DISPATCHER_MODE,
   DISPATCHER_QUERY_PARAM,
   DISPATCHER_TOOL_NAMES,
   createDispatcherTools,
   dispatchedFromRegistration,
   dispatchedFromRegistry,
   isListedInDispatcher,
   type DispatchTable,
} from './dispatcher.ts';
import { createSkillTool, type SkillBridge } from './skillTool.ts';
import { RESULT_SPILL_KEYS, argumentSchema, type RegistryTool } from './toolRegistry.ts';
import {
   entryOf,
   withoutWrittenUuids,
   type WriteLog,
   type WriteLogCall,
   type WriteLogOutcome,
} from './writeLog.ts';

/** The slice of the Foundry bridge the MCP layer needs, with the slices of the backup tools and the guide reader. */
interface FoundryBridge extends BackupBridge, SkillBridge {
   // Runs a registry tool on the picked endpoint, resolving it by name there (see `Router.invokeTool`).
   invokeTool: Router['invokeTool'];
   // Sends an op to the picked endpoint and answers the result with the images the client acked (see
   // `Router.invokeWithImages`).
   invokeWithImages: Router['invokeWithImages'];
   // The tools the endpoint a call with the same `endpoint` option would reach has registered.
   tools: (options?: InvokeOptions) => RegistryTool[];
   // Calls the listener after each endpoint-set, health, tool, skill, allowed-module or skill-decision change; returns
   // the unsubscribe function.
   subscribe: (listener: () => void) => () => void;
}

// The server `instructions` every session receives at initialize: a short orientation, not documentation. Constraint:
// at most `INSTRUCTIONS_MAX_CHARS` characters, and every `mcp__wiretap__<tool>` it names must be a tool the server
// lists (the context-budget test checks both), so it names only `read_handle`. It says the backup tools, the guide
// reader, `save_script` and `disable_script` run in the sidecar and that every other tool is a script the GM client
// registers or an agent saved, and it holds no "skill".
export const WIRETAP_INSTRUCTIONS: string =
   'Wiretap connects this session to the live Foundry VTT world through a GM browser. ' +
   'A result over the size cap comes back as a handle: page it with mcp__wiretap__read_handle (offset and length, ' +
   'or paths into the stored JSON). The backup tools, the guide reader, save_script and disable_script run in this ' +
   'sidecar; every other tool is a script the GM client registers or an agent saved, and those can appear or vanish ' +
   'while the session runs (the server sends tools/list_changed).';

/** A tool the server registers behind the result enforcer. */
export interface ToolRegistration {
   /** The MCP tool name. */
   name: string;
   /** The one-line description the client lists. */
   description: string;
   /**
    * The zod shape of the arguments. The SDK strips arguments the shape does not declare, so a tool opts in to the
    * per-call `maxBytes` result limit by declaring `maxBytes` here (which adds to the tool's definition size).
    */
   inputSchema: ZodRawShape;
   /** The callback that runs the tool; it receives the validated arguments. */
   handler: ToolHandler<never>;
   /** The tool's own result budget in bytes; the hard cap applies when it is larger or absent. */
   budgetBytes?: number;
   /** Set when the MCP client must ask the human before each call. */
   requiresUserInteraction?: true;
   /**
    * Whether a call changes the world or a file Wiretap keeps for the GM (backups, saved scripts); listed as the
    * inverse of `readOnlyHint`.
    */
   mutates: boolean;
   /** Set on a changing tool that never deletes or overwrites existing content; listed as `destructiveHint: false`. */
   destructive?: false;
   /**
    * Set when the handler's results already passed a result enforcer: a run tool calls another tool's enforced
    * handler, so a second enforcer would put a result inside its own budget behind a handle or cut an SDK-identical
    * validation text. The server registers such a handler as it is.
    */
   selfEnforced?: true;
}

/**
 * Build the MCP annotations a tool is listed with. A tool that does not mutate is read-only. A mutating tool is
 * destructive by the protocol default unless it declares `destructive: false` (it never deletes or overwrites
 * existing content), which is listed as `destructiveHint: false`. Serves both the built-ins and the registry tools.
 * @param {{ mutates: boolean, destructive?: boolean }} tool - The tool's change flags.
 * @returns {{ readOnlyHint: boolean, destructiveHint?: false }} The annotations the tool is listed with.
 */
export function toolAnnotations(tool: { mutates: boolean; destructive?: boolean }): {
   readOnlyHint: boolean;
   destructiveHint?: false;
} {
   if (tool.destructive === false) {
      return {
         readOnlyHint: !tool.mutates,
         destructiveHint: false,
      };
   }
   return { readOnlyHint: !tool.mutates };
}

/** A tool a session sync may list, marked with whether it is a saved tool of the agent script store. */
interface SyncedTool {
   /** The tool as the registry or the store lists it. */
   tool: RegistryTool;
   /** Whether the tool is a saved tool, which runs through the agent script route instead of `callTool`. */
   saved: boolean;
}

/** Injectable settings of the MCP sessions. */
export interface McpSessionSettings {
   /** Open sessions past which each new session logs one line (default: the `MCP_SESSIONS_MAX` budget). */
   warnSessions?: number;
   /** Idle milliseconds before a session expires (default 30 minutes). */
   idleMs?: number;
   /** Milliseconds between idle-expiry sweeps (default one minute). */
   sweepMs?: number;
   /** Quiet milliseconds before sessions are told the tool list changed (default 200). */
   listChangedQuietMs?: number;
   /** Longest milliseconds from the first change of a burst to that notification (default 1000). */
   listChangedMaxWaitMs?: number;
   /** Monotonic clock in milliseconds (default `performance.now()`). */
   now?: () => number;
   /** Timer functions (default: the global timers, looked up at call time). */
   timers?: SessionTimers;
   /** Receives one sidecar log line (default: `console.log`). */
   log?: (line: string) => void;
}

/** Injectable limits of the MCP HTTP server. */
export interface McpHttpLimits {
   /** Milliseconds a client has to send a complete request; a slower one gets 408 and is closed. */
   requestTimeoutMs?: number;
   /** Milliseconds a client has to send the request headers; must not exceed `requestTimeoutMs`. */
   headersTimeoutMs?: number;
   /** Milliseconds between the server's checks for requests past those timeouts. */
   timeoutCheckMs?: number;
   /** Most simultaneous connections; one beyond it is closed at once and logged. */
   maxConnections?: number;
   /** Milliseconds a connection may wait without sending any request before it is closed. */
   socketIdleMs?: number;
   /** Most request body bytes read; a larger body is refused with 413 (default: the `MCP_BODY_MAX_BYTES` budget). */
   bodyMaxBytes?: number;
}

/** Settings of the MCP server. */
export interface McpServerOptions {
   /** The data folder, which holds the default backup folder and the agent script store's file. */
   dataFolder: string;
   /** The page origins `/mcp` and the Claude hook route accept; a request of any other origin is refused with 403. */
   allowedOrigins: readonly string[];
   /** Tools registered after the built-in ones in every session; each is wrapped by the result enforcer. */
   tools?: ToolRegistration[];
   /**
    * The server `instructions` text a normal session receives at initialize (default `WIRETAP_INSTRUCTIONS`); a
    * dispatcher session receives `DISPATCHER_INSTRUCTIONS`.
    */
   instructions?: string;
   /** The store that holds the sessions' large results (default: a new store). */
   handleStore?: HandleStore;
   /** Session limits, clock, timers and logger. */
   sessions?: McpSessionSettings;
   /** Limits of the HTTP server (defaults: the `MCP_*` constants and the `MCP_BODY_MAX_BYTES` budget). */
   limits?: McpHttpLimits;
   /** The backup store behind the backup tools (default recycle bin: the `trash` package). */
   backups?: Omit<BackupStoreOptions, 'dataFolder'>;
   /** The agent script store behind `save_script`, `disable_script` and the saved tools. */
   agentScripts?: Omit<AgentScriptStoreOptions, 'dataFolder'>;
   /** The write log that receives one line per mutating call; absent, nothing is logged. */
   writeLog?: WriteLog;
   /** The store behind the Claude hook route; absent, that route is not served and answers 404. */
   claudeRequests?: ClaudeRequests;
}

/** The arguments of `read_handle`. */
interface ReadHandleArgs {
   /** The handle from an earlier large result. */
   handle: string;
   /** Document paths to resolve over the stored JSON. */
   paths?: string[];
   /** First UTF-16 unit of the viewed text to return. */
   offset?: number;
   /** Most UTF-16 units to return. */
   length?: number;
   /** Size limit in bytes for this call's whole result (window and footer), 1 to 16,000; default 8,000. */
   maxBytes?: number;
}

// Largest `maxBytes` a `read_handle` call may declare, in bytes.
const READ_HANDLE_MAX_BYTES: number = getBudget('RESULT_HARD_CAP_MAX_BYTES').value;

// Smallest `maxBytes` a `read_handle` call may declare: the footer reserve plus a window that holds any character, so
// the result is always a window and a footer and never itself over the limit.
const READ_HANDLE_MIN_BYTES: number = 128;

// Bytes reserved in a `read_handle` result for the footer item that follows the window text.
const READ_HANDLE_FOOTER_BYTES: number = 64;

// Milliseconds a client has to send a complete request (headers and body), so a stalled body cannot hold a socket.
const MCP_REQUEST_TIMEOUT_MS: number = 15_000;

// Milliseconds a client has to send the request headers.
const MCP_HEADERS_TIMEOUT_MS: number = 10_000;

// Milliseconds between the HTTP server's checks for requests past the timeouts (Node's own default is 30 s).
const MCP_TIMEOUT_CHECK_MS: number = 1_000;

// Most simultaneous connections, open event streams and in-flight requests together. It protects the sidecar's sockets
// and file handles from a flood of connections. Each session with an open event stream holds one, so this also bounds
// how many sessions can stream at once. A connection closed by it is logged through `logConnectionDrop`.
const MCP_CONNECTIONS_MAX: number = 128;

// Length in milliseconds of one window of the connection-drop log throttle.
const CONNECTION_DROP_LOG_WINDOW_MS: number = 60_000;

// Most connection-drop lines written per window; later drops in the window are counted in one summary line.
const CONNECTION_DROP_LOG_LIMIT: number = 10;

// Length in milliseconds of one window of the `read_handle` path-count log throttle.
const READ_HANDLE_PATHS_LOG_WINDOW_MS: number = 60_000;

// Most `read_handle` path-count lines written per window, over every session; later lines in the window are counted
// in one summary line.
const READ_HANDLE_PATHS_LOG_LIMIT: number = 10;

// Length in milliseconds of one window of the skipped-registry-tool log throttle.
const SYNC_SKIP_LOG_WINDOW_MS: number = 60_000;

// Most skipped-registry-tool lines written per window, over every session and sync; every sync of every session logs
// each skipped tool again, so later lines in the window are counted in one summary line.
const SYNC_SKIP_LOG_LIMIT: number = 10;

// Length in milliseconds of one window of the dropped-result-fields log throttle.
const DROPPED_FIELDS_LOG_WINDOW_MS: number = 60_000;

// Most dropped-result-fields lines written per window, over every session and tool; every result that loses a field
// writes one, so later lines in the window are counted in one summary line.
const DROPPED_FIELDS_LOG_LIMIT: number = 10;

// Milliseconds a connection may go without sending a request before it is closed. Node's own timeouts only start with
// the first byte of a request, so a socket that never sends one would otherwise hold a `maxConnections` slot. It does
// not apply while a request is in flight, so an open event stream is never closed by it.
const MCP_SOCKET_IDLE_MS: number = 30_000;

// Most bytes read and discarded from a refused request's body before its connection is closed. Reading the rest lets
// the client receive the refusal; closing with unread data would reset the connection and hide it.
const MCP_DRAIN_MAX_BYTES: number = 8 * 1024 * 1024;

/**
 * Build the `read_handle` tool handler: a window of a stored result, optionally after resolving document paths over
 * it.
 * The window text is the first content item and a footer `{offset, length, total}` (plus `truncated: true` when a
 * paths result was cut at the window size) the second; together they stay within the call's `maxBytes` (default: the
 * result hard cap). `paths` takes any number of paths; a call with more than `PATHS_PER_CALL_MAX` (the best-practice
 * size) logs one warning line.
 * @param {HandleStore} store - The store holding the results.
 * @param {string} ownerKey - The owner key whose handles may be read.
 * @param {(line: string) => void} log - The sink that receives the warning line; `startMcpServer` passes one
 *        throttle shared by every session.
 * @returns {ToolHandler<ReadHandleArgs>} An async handler mapping tool args to an MCP tool result.
 */
export function makeReadHandleHandler(
   store: HandleStore,
   ownerKey: string,
   log: (line: string) => void,
): ToolHandler<ReadHandleArgs> {
   // The result size limit when the call gives no `maxBytes`.
   const defaultBytes: number = getBudget('RESULT_HARD_CAP_DEFAULT_BYTES').value;
   // The path count a call is warned past.
   const pathsSize: number = getBudget('PATHS_PER_CALL_MAX').value;
   return async ({ handle, paths, offset, length, maxBytes }) => {
      if (paths !== undefined && paths.length > pathsSize) {
         log(
            `Wiretap sidecar | read_handle: ${paths.length} paths in one call, over the ${pathsSize} `
               + 'best-practice size',
         );
      }
      if (maxBytes !== undefined && maxBytes < READ_HANDLE_MIN_BYTES) {
         return {
            content: [
               {
                  type: 'text',
                  text: `HANDLE_WINDOW_TOO_SMALL: maxBytes must be at least ${READ_HANDLE_MIN_BYTES}.`,
               },
            ],
            isError: true,
         };
      }
      // The outcome of reading the window, bounded to the call's size limit less the footer.
      const slice: SliceResult = store.slice(ownerKey, handle, {
         paths,
         offset,
         length,
         maxBytes: (maxBytes ?? defaultBytes) - READ_HANDLE_FOOTER_BYTES,
      });
      if (!slice.ok) {
         return {
            content: [
               {
                  type: 'text',
                  text: `${slice.error.code}: ${slice.error.message}`,
               },
            ],
            isError: true,
         };
      }
      return {
         content: [
            {
               type: 'text',
               text: slice.text,
            },
            {
               type: 'text',
               text: JSON.stringify({
                  offset: slice.offset,
                  length: slice.length,
                  total: slice.total,
                  ...(slice.truncated ? { truncated: true } : {}),
               }),
            },
         ],
      };
   };
}

/** An MCP server whose own `list_changed` notification is withheld so the sidecar can debounce it. */
class SessionMcpServer extends McpServer {
   /**
    * Withheld: `registerTool`, `update` and `remove` call this on every change, which would notify once per tool.
    * The sidecar sends one notification per burst through `notifyToolListChanged`.
    * @returns {void}
    */
   override sendToolListChanged(): void {}

   /**
    * Tell the connected client that its tool list changed. A notification with no open event stream is dropped by the
    * transport; a send failure on a closing transport is ignored.
    * @returns {void}
    */
   notifyToolListChanged(): void {
      if (this.isConnected()) {
         this.server.sendToolListChanged().catch(() => undefined);
      }
   }
}

/**
 * Build the router options that restrict a call to a session's endpoint kind.
 * @param {EndpointKind | undefined} endpoint - The session's endpoint kind; none means the default route order.
 * @returns {InvokeOptions} The options: the kind, or nothing.
 */
function routeOptions(endpoint: EndpointKind | undefined): InvokeOptions {
   return endpoint === undefined ? {} : { endpoint };
}

/** A registry tool currently registered on a session's server. */
interface RegisteredRegistryTool {
   /** The tool's change signature when it was registered. */
   signature: string;
   /** The SDK handle used to remove it. */
   handle: RegisteredTool;
}

/** One MCP session: its server, its transport and the registry tools it lists. */
interface McpSession extends ManagedSession {
   server: SessionMcpServer;
   transport: StreamableHTTPServerTransport;
   /** The endpoint kind this session routes to; the router's default order when absent. */
   endpoint: EndpointKind | undefined;
   /** The registry tools registered on the server, keyed by name. */
   registered: Map<string, RegisteredRegistryTool>;
   /** The random key of this session, sent with every call it makes to a GM client (22 base64url characters). */
   connection: string;
   /** Builds the approval ask of one of this session's tool calls, bound to this session's server and that call. */
   askFor: AskFor;
   /** The tools this dispatcher session runs through the dispatcher; undefined for a normal session. */
   dispatched: DispatchTable | undefined;
}

// The sidecar's own tools that change something outside the sidecar's memory, each logged in the write log.
const LOGGED_SIDECAR_TOOLS: ReadonlySet<string> = new Set([
   'restore_backup',
   'delete_backup',
   'save_script',
]);

/**
 * Read what an error a call ended with says for the write log: a BridgeError's own code and the documents the call had
 * already written, else `OP_FAILED`.
 * @param {unknown} cause - The thrown value.
 * @returns {WriteLogOutcome} The code, and the written documents when the error names any.
 */
function causeOutcome(cause: unknown): WriteLogOutcome {
   if (!(cause instanceof BridgeError)) {
      return { code: OP_FAILED };
   }
   return {
      code: cause.code,
      written: cause.written,
   };
}

/**
 * Read what a finished tool result says for the write log: an error result's code from its `<code>: <message>` text
 * (`OP_FAILED` for a text without one), or `OK` with the result text parsed as JSON for its uuids and paths.
 * @param {CallToolResult} result - The tool result.
 * @returns {{ result?: unknown, code: string }} The ack, when its text is JSON, and the code.
 */
function resultOutcome(result: CallToolResult): { result?: unknown; code: string } {
   // The first text item's text.
   const text: string | undefined = result.content.find((item) => item.type === 'text')?.text;
   if (result.isError === true) {
      // The code at the start of the error text.
      const code: string | undefined = text?.match(/^([A-Z][A-Z0-9_]*): /)?.[1];
      return { code: code ?? OP_FAILED };
   }
   try {
      return {
         result: JSON.parse(text ?? ''),
         code: 'OK',
      };
   } catch {
      return { code: 'OK' };
   }
}

/**
 * Wrap a tool handler so each call it serves writes one write log line once it ends: the result's code and the uuids
 * and paths its ack names, or the code of what it threw (which is thrown on) and the documents that error says were
 * already written. The append is not awaited.
 * @param {ToolHandler<Args>} handler - The handler to wrap.
 * @param {string} tool - The tool name.
 * @param {WriteLog} writeLog - The write log.
 * @param {() => WriteLogCall} callOf - Reads the endpoint kind and session key the line names once the call ended.
 * @returns {ToolHandler<Args>} The logging handler.
 */
function loggedHandler<Args>(
   handler: ToolHandler<Args>,
   tool: string,
   writeLog: WriteLog,
   callOf: () => WriteLogCall,
): ToolHandler<Args> {
   return async (args: Args, extra: ToolExtra): Promise<CallToolResult> => {
      // Whether the call asked for a dry run.
      const dryRun: boolean = (args as { dryRun?: unknown }).dryRun === true;
      // What the handler returned.
      let result: CallToolResult;
      try {
         result = await handler(args, extra);
      } catch (cause) {
         void writeLog.append(entryOf(tool, {
            ...causeOutcome(cause),
            dryRun,
         }, callOf()));
         throw cause;
      }
      void writeLog.append(entryOf(tool, {
         ...resultOutcome(result),
         dryRun,
      }, callOf()));
      return result;
   };
}

/**
 * Wrap the handler of a sidecar tool that the write log records (`LOGGED_SIDECAR_TOOLS`); its lines name no endpoint.
 * Any other tool, or any tool while there is no write log, is returned as it is.
 * @param {ToolRegistration} registration - The tool.
 * @param {WriteLog | undefined} writeLog - The write log, when there is one.
 * @param {string} connection - The session's connection key.
 * @returns {ToolRegistration} The tool, its handler logging when it is recorded.
 */
function withWriteLog(
   registration: ToolRegistration,
   writeLog: WriteLog | undefined,
   connection: string,
): ToolRegistration {
   if (writeLog === undefined || !LOGGED_SIDECAR_TOOLS.has(registration.name)) {
      return registration;
   }
   return {
      ...registration,
      handler: loggedHandler(registration.handler, registration.name, writeLog, (): WriteLogCall => ({
         endpoint: null,
         session: connection,
      })),
   };
}

/**
 * Build the handler of a tool a Foundry client registered: it runs `callTool` through the bridge, which resolves the
 * tool by name on the endpoint it actually picks, so the gate and the result budget come from that endpoint's own
 * declaration and never from the definition that was listed. The result shown to the caller is text only and passes
 * the result enforcer with that budget. The ack's written-uuids list (`WRITTEN_UUIDS_KEY`) goes to the write log line
 * only and is removed before the agent sees the result, and the documents a failed call had already written go to that
 * line only too; for a tool `RESULT_SPILL_KEYS` names, an over-limit result then has only that key's array put behind
 * a handle (`spillResultKey`).
 * @param {FoundryBridge} bridge - The Foundry bridge.
 * @param {RegistryTool} tool - The tool as listed to the session.
 * @param {EndpointKind | undefined} endpoint - The endpoint kind the session routes to.
 * @param {ResultBudgetOptions} enforcer - The store, owner and liveness check of the session's result enforcer; its
 *        `budgetBytes` is replaced by the picked endpoint's.
 * @param {string} connection - The session's connection key, sent with each call.
 * @param {AskFor} askFor - Builds the approval ask of the call's own MCP request, sent with each call.
 * @param {WriteLog | undefined} writeLog - The write log; a call of a tool whose definition says `mutates: true`
 *        writes one line to it when it ends, `OK` with the ack or the code of the error that ended it.
 * @param {(line: string) => void} log - The sidecar log, which receives the warning of a call whose handle arguments
 *        pass the handle store size.
 * @returns {ToolHandler<Record<string, unknown>>} The enforcing handler; a BridgeError becomes an error result. The
 *          request's abort signal is passed on so a cancelled request cancels the call at the client.
 */
function makeRegistryToolHandler(
   bridge: FoundryBridge,
   tool: RegistryTool,
   endpoint: EndpointKind | undefined,
   enforcer: ResultBudgetOptions,
   connection: string,
   askFor: AskFor,
   writeLog: WriteLog | undefined,
   log: (line: string) => void,
): ToolHandler<Record<string, unknown>> {
   return async (args: Record<string, unknown>, extra: ToolExtra): Promise<CallToolResult> => {
      /**
       * Write the call's line when the tool mutates and there is a write log; the append is not awaited.
       * @param {WriteLogOutcome} outcome - The ack and `OK`, or the code of the error that ended the call and what the
       *        call had already written.
       * @param {EndpointKind} [kind] - The kind of the endpoint that ran the call; absent when none ran it.
       * @returns {void}
       */
      const record = (outcome: WriteLogOutcome, kind?: EndpointKind): void => {
         if (writeLog !== undefined && tool.mutates) {
            void writeLog.append(entryOf(tool.name, {
               ...outcome,
               dryRun: args.dryRun === true,
            }, {
               endpoint: kind ?? null,
               session: connection,
            }));
         }
      };
      // The arguments sent to the client: those given, with the handle references of the tool's text arguments
      // replaced by the stored texts. This runs before the call leaves the sidecar, so the client's gates, write guard
      // and validation judge the resolved content like inline content.
      let sent: Record<string, unknown> = args;
      if (tool.handleArgs.length > 0) {
         // The arguments with the references resolved, or the reason one cannot be.
         const resolved: HandleInputOutcome = resolveHandleArgs(
            enforcer.store,
            enforcer.ownerKey,
            args,
            tool.handleArgs,
            log,
         );
         if (!resolved.ok) {
            record({ code: resolved.error.code });
            return {
               content: [
                  {
                     type: 'text',
                     text: `${resolved.error.code}: ${resolved.error.message}`,
                  },
               ],
               isError: true,
            };
         }
         sent = resolved.args;
      }
      // The result and the picked endpoint's declaration of the tool.
      let outcome: Awaited<ReturnType<FoundryBridge['invokeTool']>>;
      try {
         outcome = await bridge.invokeTool(tool.name, sent, {
            ...routeOptions(endpoint),
            listed: tool,
            connection,
            signal: extra.signal,
            ask: askFor(extra),
         });
      } catch (cause) {
         record(causeOutcome(cause));
         return failureResult(cause);
      }
      record({
         result: outcome.result,
         code: 'OK',
      }, outcome.kind);
      // The enforcer options of this call, with the picked endpoint's budget.
      const budget: ResultBudgetOptions = {
         ...enforcer,
         budgetBytes: outcome.tool.budgetBytes,
      };
      // The key of the result whose array alone goes behind a handle when the result is over the limit, if any.
      const spillKey: string | undefined = RESULT_SPILL_KEYS.get(outcome.tool.name);
      // The ack without its written-uuids list, which only the write log line above reads.
      const visible: unknown = withoutWrittenUuids(outcome.result);
      // The result the agent is shown; the write log line above already holds the whole ack.
      const shown: unknown = spillKey === undefined
         ? visible
         : spillResultKey(visible, spillKey, args, budget);
      return withResultBudget(
         async () => ({ content: toolContent(shown, outcome.images) }),
         budget,
      )(args, extra);
   };
}

/**
 * Construct an MCP server for one session with the built-in tools and the given extra tools, each behind the result
 * enforcer (a `selfEnforced` handler as it is): `read_handle`, `read_skill`, then the session's backup tools, then
 * `save_script` and `disable_script`, then the extra tools. A normal session registers them all. A dispatcher session
 * registers `read_handle`, `read_skill`, the four dispatcher tools over its table, then every other tool for which
 * `isListedInDispatcher` is true; every remaining tool goes into the table with the same wrapped handler and is not
 * registered. Each registered tool is listed with the hints of `toolAnnotations`. A tool that sets
 * `requiresUserInteraction` is listed with the user-interaction meta entry; no other fixed tool has a `_meta`. The
 * enforcer and `read_handle` use the session id as the handle owner, so a session reads only the handles its own calls
 * stored.
 * @param {FoundryBridge} bridge - The Foundry bridge passed to the tool handler.
 * @param {HandleStore} store - The store receiving results over the limit.
 * @param {ToolRegistration} skillTool - The `read_skill` tool built for the session's endpoint kind.
 * @param {ToolRegistration[]} backupTools - The backup tools built for the session's endpoint kind.
 * @param {ToolRegistration[]} agentTools - `save_script` and `disable_script` built for the session's endpoint kind.
 * @param {ToolRegistration[]} extraTools - Tools registered after the built-in ones.
 * @param {DispatchTable | undefined} dispatched - The dispatch table of a dispatcher session, filled here with its
 *        fixed tools; undefined for a normal session.
 * @param {string} instructions - The server instructions text.
 * @param {string} ownerKey - The session id, the owner of the session's handles.
 * @param {() => boolean} ownerLive - Whether that session is still held; a result is not stored for an ended one.
 * @param {(line: string) => void} logDropped - The throttled sink the result enforcer writes its dropped-fields line
 *        to; one throttle serves every session.
 * @param {(line: string) => void} logPaths - The throttled sink `read_handle` writes its path-count line to; one
 *        throttle serves every session.
 * @returns {SessionMcpServer} A configured server, not yet connected.
 */
function buildServer(
   bridge: FoundryBridge,
   store: HandleStore,
   skillTool: ToolRegistration,
   backupTools: ToolRegistration[],
   agentTools: ToolRegistration[],
   extraTools: ToolRegistration[],
   dispatched: DispatchTable | undefined,
   instructions: string,
   ownerKey: string,
   ownerLive: () => boolean,
   logDropped: (line: string) => void,
   logPaths: (line: string) => void,
): SessionMcpServer {
   // The per-session MCP server.
   const server: SessionMcpServer = new SessionMcpServer(
      {
         name: 'wiretap',
         version: packageJson.version,
      },
      { instructions },
   );
   // The tool reading stored large results.
   const readHandle: ToolRegistration = {
      name: 'read_handle',
      description: 'Read a slice of a stored large result: optional document paths, then offset and length.',
      inputSchema: {
         handle: z.string().max(64).describe('Handle from an earlier large result.'),
         paths: z.array(z.string()).optional().describe('Document paths to read.'),
         offset: z.number().int().min(0).optional().describe('First UTF-16 unit to return.'),
         length: z.number().int().min(1).optional().describe('Most UTF-16 units to return.'),
         maxBytes: z
            .number()
            .int()
            .min(READ_HANDLE_MIN_BYTES)
            .max(READ_HANDLE_MAX_BYTES)
            .optional()
            .describe('Result size limit.'),
      },
      mutates: false,
      handler: makeReadHandleHandler(store, ownerKey, logPaths),
   };
   // The session's tools in registration order: `read_handle`, `read_skill`, the backup tools, the agent script tools,
   // then the caller's; a dispatcher session puts its four tools after `read_skill`.
   const tools: ToolRegistration[] = [
      readHandle,
      skillTool,
      ...(dispatched === undefined ? [] : createDispatcherTools(dispatched)),
      ...backupTools,
      ...agentTools,
      ...extraTools,
   ];
   for (const tool of tools) {
      // The registry erases each handler's argument type; the zod shape has validated the arguments.
      const handler: ToolHandler<Record<string, unknown>> = tool.handler as ToolHandler<Record<string, unknown>>;
      // The handler a direct registration gets: behind the result enforcer, unless its results already passed one.
      const wrapped: ToolHandler<Record<string, unknown>> = tool.selfEnforced
         ? handler
         : withResultBudget(handler, {
            store,
            ownerKey,
            ownerLive,
            toolName: tool.name,
            budgetBytes: tool.budgetBytes,
            log: logDropped,
         });
      // A dispatcher session's own four tools are always listed, as are the tools `isListedInDispatcher` names.
      if (dispatched !== undefined && !DISPATCHER_TOOL_NAMES.includes(tool.name) && !isListedInDispatcher(tool)) {
         dispatched.set(tool.name, dispatchedFromRegistration(tool, wrapped));
         continue;
      }
      server.registerTool(
         tool.name,
         {
            description: tool.description,
            inputSchema: tool.inputSchema,
            annotations: toolAnnotations(tool),
            ...(tool.requiresUserInteraction ? { _meta: { [USER_INTERACTION_META_KEY]: true } } : {}),
         },
         wrapped,
      );
   }
   return server;
}

/**
 * Run a callback once the rest of a request body has been read and discarded, so a refusal can be answered before the
 * connection closes without resetting it. More than `MCP_DRAIN_MAX_BYTES` is not read: the request is destroyed.
 * @param {http.IncomingMessage} req - The request.
 * @param {() => void} done - Called once, when the body ended, the stream failed or the request was destroyed.
 * @returns {void}
 */
function drainThen(req: http.IncomingMessage, done: () => void): void {
   if (req.readableEnded) {
      done();
      return;
   }
   // Bytes discarded so far.
   let total: number = 0;
   // Whether the callback ran.
   let finished: boolean = false;
   const finish = (): void => {
      if (!finished) {
         finished = true;
         done();
      }
   };
   req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MCP_DRAIN_MAX_BYTES) {
         req.destroy();
      }
   });
   req.once('end', finish);
   req.once('close', finish);
   req.once('error', finish);
   req.resume();
}

/**
 * Refuse a request: send the status with `Connection: close` at once and end the response once the rest of the request
 * body has been read and discarded, so the client sees the status instead of a reset connection. Nothing is sent when
 * the response already started.
 * @param {http.IncomingMessage} req - The request.
 * @param {http.ServerResponse} res - The response.
 * @param {number} status - The HTTP status.
 * @param {Record<string, string>} [headers] - Extra response headers.
 * @param {string} [payload] - The response body.
 * @returns {void}
 */
function rejectRequest(
   req: http.IncomingMessage,
   res: http.ServerResponse,
   status: number,
   headers: Record<string, string> = {},
   payload?: string,
): void {
   if (res.headersSent) {
      return;
   }
   res.setHeader('Connection', 'close');
   res.writeHead(status, {
      'Content-Length': String(Buffer.byteLength(payload ?? '')),
      ...headers,
   });
   // The status goes out at once; the body follows after the request body has been drained.
   res.flushHeaders();
   drainThen(req, () => res.end(payload));
}

/**
 * Refuse a request with a JSON-RPC error body.
 * @param {http.IncomingMessage} req - The request.
 * @param {http.ServerResponse} res - The response.
 * @param {number} status - The HTTP status.
 * @param {number} code - The JSON-RPC error code.
 * @param {string} message - The error message.
 * @returns {void}
 */
function sendError(
   req: http.IncomingMessage,
   res: http.ServerResponse,
   status: number,
   code: number,
   message: string,
): void {
   rejectRequest(
      req,
      res,
      status,
      { 'Content-Type': 'application/json' },
      JSON.stringify({
         jsonrpc: '2.0',
         error: {
            code,
            message,
         },
         id: null,
      }),
   );
}

/** A JSON request body read successfully (`undefined` when empty). */
interface BodyRead {
   ok: true;
   body: unknown;
}

/** A request body that was not read. */
interface BodyFailure {
   ok: false;
   /** True when the body exceeded the byte limit; false for a malformed body or a stream error. */
   tooLarge: boolean;
}

/** The outcome of reading a request body. */
type BodyResult = BodyRead | BodyFailure;

/**
 * Read and parse a JSON request body, reading at most `maxBytes`. A declared `Content-Length` over the limit fails
 * without reading anything; otherwise reading stops (the stream is paused, nothing more is buffered) at the first
 * chunk that takes the total past the limit.
 * @param {http.IncomingMessage} req - The request.
 * @param {number} maxBytes - The most body bytes to read.
 * @returns {Promise<BodyResult>} The parsed body (undefined when empty), or a failure: too large, or malformed or a
 *          stream error mid-read (client abort or reset).
 */
function readJsonBody(req: http.IncomingMessage, maxBytes: number): Promise<BodyResult> {
   // The length the client declared; NaN when absent or malformed.
   const declared: number = Number(req.headers['content-length']);
   if (declared > maxBytes) {
      return Promise.resolve({
         ok: false,
         tooLarge: true,
      });
   }
   return new Promise((resolve) => {
      // The body chunks received so far.
      const chunks: Buffer[] = [];
      // Bytes received so far.
      let total: number = 0;
      // Whether the promise has settled; later events are ignored.
      let settled: boolean = false;
      // Settles the promise once; later events are ignored.
      const settle = (result: BodyResult): void => {
         if (!settled) {
            settled = true;
            resolve(result);
         }
      };
      req.on('data', (chunk: Buffer) => {
         if (settled) {
            return;
         }
         total += chunk.length;
         if (total > maxBytes) {
            req.pause();
            settle({
               ok: false,
               tooLarge: true,
            });
            return;
         }
         chunks.push(chunk);
      });
      req.on('end', () => {
         try {
            settle({
               ok: true,
               body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined,
            });
         } catch {
            settle({
               ok: false,
               tooLarge: false,
            });
         }
      });
      req.on('error', () => {
         settle({
            ok: false,
            tooLarge: false,
         });
      });
      req.on('close', () => {
         settle({
            ok: false,
            tooLarge: false,
         });
      });
   });
}

/**
 * Read the session id header of a request.
 * @param {http.IncomingMessage} req - The request.
 * @returns {string | undefined} The id; undefined when the header is absent or empty.
 */
function sessionIdOf(req: http.IncomingMessage): string | undefined {
   // The raw header: Node joins repeated headers with commas, so a hostile value is just an unknown id.
   const raw: string | string[] | undefined = req.headers['mcp-session-id'];
   if (raw === undefined || raw === '') {
      return undefined;
   }
   return Array.isArray(raw) ? raw.join(',') : raw;
}

/**
 * Start the MCP HTTP server (stateful Streamable HTTP) bound to localhost only. Each `initialize` POST opens a session
 * with its own server, transport, tool set and result-handle owner; GET opens the session's event stream, POST carries
 * requests and DELETE ends the session. The tool set of a session is the built-in tools, the caller's tools and the
 * tools registered by the Foundry endpoint it routes to; when those change, the session is sent one debounced
 * `notifications/tools/list_changed`. An initialize with `?tools=dispatcher` opens a dispatcher session, which lists
 * `read_handle`, `read_skill`, the four dispatcher tools and the tools that prompt the human before each call, and
 * runs every other tool of that set through the dispatcher; only a change of its listed tools sends
 * `notifications/tools/list_changed`. Another `tools` value is refused with 400. Sessions expire after an idle
 * period; their number is not capped, and a log line warns past `MCP_SESSIONS_MAX`. Besides `/mcp`, the server answers
 * POSTs to the Claude hook route (`CLAUDE_HOOK_PATH`) when `options.claudeRequests` is given; every other path gets
 * 404.
 * @param {FoundryBridge} bridge - The Foundry bridge the tools execute against.
 * @param {number} port - The TCP port to listen on.
 * @param {McpServerOptions} options - The data folder and the allowed page origins, and optionally extra tools, the
 *        server instructions, a handle store, session settings, HTTP limits and the options of the backup and agent
 *        script stores.
 * @returns {{ close: () => void; ready: Promise<void>; port: () => number; sessions: () => number }} A handle with a
 *          `close` method that ends every session and stops the HTTP server, a promise that resolves once the port is
 *          bound or rejects (for example EADDRINUSE) when binding fails, `port()`, the port actually bound (the
 *          requested port until `ready` resolves), and `sessions()`, the number of open sessions.
 */
export function startMcpServer(
   bridge: FoundryBridge,
   port: number,
   options: McpServerOptions,
): { close: () => void; ready: Promise<void>; port: () => number; sessions: () => number } {
   // The settings of the sessions.
   const settings: McpSessionSettings = options.sessions ?? {};
   // The sidecar log sink.
   const log: (line: string) => void = settings.log ?? ((line) => console.log(line));
   // Writes a `read_handle` path-count line subject to the per-window limit, with one summary line per window. Each
   // throttle here reads `Date.now` at call time.
   const logReadHandlePaths: (line: string) => void = createLogThrottle({
      log,
      now: () => Date.now(),
      limit: READ_HANDLE_PATHS_LOG_LIMIT,
      windowMs: READ_HANDLE_PATHS_LOG_WINDOW_MS,
      noun: 'read_handle path-count warnings',
   });
   // Writes a skipped-registry-tool line subject to the per-window limit, with one summary line per window.
   const logSyncSkip: (line: string) => void = createLogThrottle({
      log,
      now: () => Date.now(),
      limit: SYNC_SKIP_LOG_LIMIT,
      windowMs: SYNC_SKIP_LOG_WINDOW_MS,
      noun: 'skipped registry tool lines',
   });
   // Writes a dropped-result-fields line of the result enforcer subject to the per-window limit, with one summary line
   // per window; the built-in, extra and registry tools of every session share it.
   const logDroppedFields: (line: string) => void = createLogThrottle({
      log,
      now: () => Date.now(),
      limit: DROPPED_FIELDS_LOG_LIMIT,
      windowMs: DROPPED_FIELDS_LOG_WINDOW_MS,
      noun: 'dropped-result-fields lines',
   });
   // The store behind every session's `read_handle`; it outlives the sessions, which own disjoint handles.
   const store: HandleStore = options.handleStore ?? createHandleStore({ log });
   // The caller's tools, registered on every session.
   const extraTools: ToolRegistration[] = options.tools ?? [];
   // The instructions text every session receives.
   const instructions: string = options.instructions ?? WIRETAP_INSTRUCTIONS;
   // Builds a session's backup tools for its endpoint kind, connection key and approval asks; one store and one busy
   // lock serve every session.
   const backupTools: (
      endpoint: EndpointKind | undefined,
      connection: string,
      askFor: AskFor,
   ) => ToolRegistration[] = createBackupTools({
      bridge,
      store: createBackupStore({
         log,
         ...options.backups,
         dataFolder: options.dataFolder,
      }),
      log,
   });
   // Builds a session's `read_skill` for its endpoint kind and mode; it reads the skills from the bridge at call time.
   const skillTool: (endpoint?: EndpointKind, dispatcher?: boolean) => ToolRegistration = createSkillTool(bridge);
   // The one agent script store every session's `save_script`, `disable_script` and saved tools share.
   const agentStore: AgentScriptStore = createAgentScriptStore({
      log,
      ...options.agentScripts,
      dataFolder: options.dataFolder,
   });
   // Builds a session's `save_script` and `disable_script`, lists its saved tools and runs their calls.
   const agentTools: AgentScriptTools = createAgentScriptTools({
      bridge,
      store: agentStore,
      log,
   });
   // The write log of the mutating calls; absent, nothing is logged.
   const writeLog: WriteLog | undefined = options.writeLog;
   // The store of Claude's hook requests; absent, the hook route is not served.
   const claudeRequests: ClaudeRequests | undefined = options.claudeRequests;

   /**
    * Build the call handler of a listed saved tool in a session: the agent script route, which writes one write log
    * line per call when the saved definition says `mutates: true` and there is a write log. The line names the kind
    * of the endpoint that answered the call with a result, or null for a call that ended in an error.
    * @param {RegistryTool} tool - The saved tool as listed.
    * @param {McpSession} session - The session.
    * @returns {ToolHandler<Record<string, unknown>>} The handler.
    */
   function savedHandler(tool: RegistryTool, session: McpSession): ToolHandler<Record<string, unknown>> {
      if (writeLog === undefined || !tool.mutates) {
         return agentTools.handler(tool, session.endpoint, session.connection, session.askFor);
      }
      // The write log, held for the calls.
      const log: WriteLog = writeLog;
      return (args: Record<string, unknown>, extra: ToolExtra): Promise<CallToolResult> => {
         // The kind of the endpoint that ran this call; null until one answers it with a result.
         let ranOn: EndpointKind | null = null;
         // This call's handler, which reports the kind that ran it.
         const handler: ToolHandler<Record<string, unknown>> = agentTools.handler(
            tool,
            session.endpoint,
            session.connection,
            session.askFor,
            (kind: EndpointKind): void => {
               ranOn = kind;
            },
         );
         return loggedHandler(handler, tool.name, log, (): WriteLogCall => ({
            endpoint: ranOn,
            session: session.connection,
         }))(args, extra);
      };
   }

   // The names of the tools every session has, which a registered tool may not reuse.
   const fixedNames: Set<string> = new Set([
      ...RESERVED_SCRIPT_NAMES,
      ...extraTools.map((tool) => tool.name),
   ]);
   // The limits of the HTTP server.
   const limits: McpHttpLimits = options.limits ?? {};
   // The most request body bytes read.
   const bodyMaxBytes: number = limits.bodyMaxBytes ?? getBudget('MCP_BODY_MAX_BYTES').value;
   // The port the server is bound to; differs from `port` when 0 requested an ephemeral port. The Host check reads it.
   let boundPort: number = port;

   // The open sessions; ending one releases the result handles it owns.
   const manager: SessionManager = createSessionManager({
      warnSessions: settings.warnSessions,
      idleMs: settings.idleMs,
      sweepMs: settings.sweepMs,
      now: settings.now,
      timers: settings.timers,
      log,
      onEnd: (id) => {
         store.releaseOwner(id);
      },
   });

   /**
    * Build the handler a synced tool gets in a session, behind its result enforcer: a saved tool runs through the agent
    * script route, a GM client's tool through `callTool`. A registered tool and a dispatched one get the same handler.
    * @param {SyncedTool} synced - The tool, marked with whether it is a saved tool.
    * @param {McpSession} session - The session.
    * @returns {ToolHandler<Record<string, unknown>>} The enforcing handler.
    */
   function syncedHandler(synced: SyncedTool, session: McpSession): ToolHandler<Record<string, unknown>> {
      // The tool the handler runs.
      const tool: RegistryTool = synced.tool;
      // The enforcer settings of the tool's handler.
      const enforcer: ResultBudgetOptions = {
         store,
         ownerKey: session.id,
         ownerLive: () => manager.get(session.id) !== undefined,
         toolName: tool.name,
         budgetBytes: tool.budgetBytes,
         log: logDroppedFields,
      };
      return synced.saved
         ? withResultBudget(savedHandler(tool, session), enforcer)
         : makeRegistryToolHandler(
            bridge,
            tool,
            session.endpoint,
            enforcer,
            session.connection,
            session.askFor,
            writeLog,
            log,
         );
   }

   /**
    * Make a session's dispatch table hold the dispatched tools: remove every synced entry (one with a `signature`)
    * that is gone or whose definition changed and add each missing one. The fixed entries, which have no signature, are
    * never touched.
    * @param {McpSession} session - The session.
    * @param {DispatchTable} table - The session's dispatch table.
    * @param {Map<string, SyncedTool>} behind - The synced tools that go behind the dispatcher, by name.
    * @returns {void}
    */
   function syncDispatchTable(session: McpSession, table: DispatchTable, behind: Map<string, SyncedTool>): void {
      for (const [name, entry] of [...table]) {
         if (entry.signature === undefined) {
            continue;
         }
         // The tool of that name the session should dispatch now, if any.
         const next: SyncedTool | undefined = behind.get(name);
         if (next === undefined || next.tool.signature !== entry.signature) {
            table.delete(name);
         }
      }
      for (const synced of behind.values()) {
         if (!table.has(synced.tool.name)) {
            table.set(synced.tool.name, dispatchedFromRegistry(synced.tool, syncedHandler(synced, session)));
         }
      }
   }

   /**
    * Make a session's registry tools equal to the wanted tools followed by the saved tools: remove the ones that are
    * gone, replace the ones whose definition changed and register the new ones. In a dispatcher session only the tools
    * `isListedInDispatcher` names take that path; the rest go to the session's dispatch table (`syncDispatchTable`),
    * and a table change alone reports no change, so it sends no `tools/list_changed`. A tool named like a fixed tool,
    * and a repeat of an earlier name, is skipped with one log line each on every sync (through `logSyncSkip`, at most
    * `SYNC_SKIP_LOG_LIMIT` per minute over every session); every other tool is listed or dispatched, however many
    * there are. A saved tool cannot repeat a GM client's tool, because the shared definition check refuses a client
    * tool whose name starts with `agent__`. The tools are looked up by name in maps, so one sync costs time linear in
    * the held and wanted tools; every session re-syncs on each change the bridge or the agent script store announces.
    * The server's own change notifications are withheld; the caller notifies once.
    * @param {McpSession} session - The session.
    * @param {RegistryTool[]} wanted - The tools of the endpoint the session routes to.
    * @param {RegistryTool[]} saved - The saved tools the session lists.
    * @returns {boolean} Whether the session's listed tools changed.
    */
   function syncRegistryTools(session: McpSession, wanted: RegistryTool[], saved: RegistryTool[]): boolean {
      // The tools that may be listed, by name, each marked with whether it is a saved tool; the first of a name wins.
      const listed: Map<string, SyncedTool> = new Map();
      for (const synced of [
         ...wanted.map((tool: RegistryTool): SyncedTool => ({
            tool,
            saved: false,
         })),
         ...saved.map((tool: RegistryTool): SyncedTool => ({
            tool,
            saved: true,
         })),
      ]) {
         // The tool to judge.
         const tool: RegistryTool = synced.tool;
         if (fixedNames.has(tool.name)) {
            logSyncSkip(
               `Wiretap sidecar | MCP session ${session.id} skipped registry tool ${tool.name}: the name belongs to `
                  + 'a fixed tool',
            );
         } else if (listed.has(tool.name)) {
            logSyncSkip(
               `Wiretap sidecar | MCP session ${session.id} skipped registry tool ${tool.name}: the name repeats `
                  + 'an earlier tool',
            );
         } else {
            listed.set(tool.name, synced);
         }
      }
      // The tools the session registers: all of them in a normal session, the directly listed ones in a dispatcher
      // session.
      const direct: Map<string, SyncedTool> = new Map();
      // The tools that go behind the dispatcher in a dispatcher session, by name; empty in a normal session.
      const behind: Map<string, SyncedTool> = new Map();
      for (const [name, synced] of listed) {
         if (session.dispatched !== undefined && !isListedInDispatcher(synced.tool)) {
            behind.set(name, synced);
         } else {
            direct.set(name, synced);
         }
      }
      if (session.dispatched !== undefined) {
         syncDispatchTable(session, session.dispatched, behind);
      }
      // Whether anything was added, replaced or removed.
      let changed: boolean = false;
      for (const [name, current] of [...session.registered]) {
         const next: SyncedTool | undefined = direct.get(name);
         if (next === undefined || next.tool.signature !== current.signature) {
            current.handle.remove();
            session.registered.delete(name);
            changed = true;
         }
      }
      for (const synced of direct.values()) {
         // The tool to register.
         const tool: RegistryTool = synced.tool;
         if (session.registered.has(tool.name)) {
            continue;
         }
         // The one tool-level meta entry the sidecar lists: built here, never taken from the client, and present only
         // on a tool that prompts the human before every call (never a saved tool, whose entry cannot ask for it).
         const meta: { _meta?: Record<string, unknown> } = tool.requiresUserInteraction
            ? { _meta: { [USER_INTERACTION_META_KEY]: true } }
            : {};
         session.registered.set(tool.name, {
            signature: tool.signature,
            handle: session.server.registerTool(
               tool.name,
               {
                  description: tool.description,
                  inputSchema: argumentSchema(tool),
                  // A script that does not mutate is read-only. A mutating script is destructive by the protocol
                  // default unless its definition declared `destructive: false` (it never deletes or overwrites
                  // existing content).
                  annotations: toolAnnotations(tool),
                  ...meta,
               },
               syncedHandler(synced, session),
            ),
         });
         changed = true;
      }
      return changed;
   }

   /**
    * Bring a held session's registry tools in line with its endpoint's and, when asked, tell its client. A failure
    * ends only this session (its tool set is then unknown) and is logged; nothing is thrown, because the callers are
    * timer and transport callbacks.
    * @param {McpSession} session - The session.
    * @param {boolean} notify - Whether to send `tools/list_changed` when the tool list changed.
    * @returns {void}
    */
   function syncOrEnd(session: McpSession, notify: boolean): void {
      try {
         // The tools of the endpoint this session routes to now.
         const wanted: RegistryTool[] = bridge.tools(routeOptions(session.endpoint));
         if (syncRegistryTools(session, wanted, agentTools.listed(session.endpoint)) && notify) {
            session.server.notifyToolListChanged();
         }
      } catch (cause) {
         log(`Wiretap sidecar | MCP session ${session.id} tool sync failed, ending it: ${describeCause(cause)}`);
         void manager.end(session.id);
      }
   }

   // Tells every session whose tool list changed, once per burst of registry or endpoint changes.
   const debouncer: Debouncer = createDebouncer({
      quietMs: settings.listChangedQuietMs ?? LIST_CHANGED_QUIET_MS,
      maxWaitMs: settings.listChangedMaxWaitMs ?? LIST_CHANGED_MAX_WAIT_MS,
      now: settings.now,
      timers: settings.timers,
      run: () => {
         try {
            for (const held of manager.list()) {
               syncOrEnd(held as McpSession, true);
            }
         } catch (cause) {
            // The timer callback must never throw: that would be an uncaught exception.
            log(`Wiretap sidecar | MCP tool list refresh failed: ${describeCause(cause)}`);
         }
      },
   });
   // Stops listening to registry and endpoint changes.
   const unsubscribe: () => void = bridge.subscribe(() => {
      if (manager.size() > 0) {
         debouncer.trigger();
      }
   });
   // Stops listening to saves and disables, which change the saved tools every session lists.
   const unsubscribeAgentScripts: () => void = agentStore.subscribe(() => {
      if (manager.size() > 0) {
         debouncer.trigger();
      }
   });

   /**
    * Create a session's server and transport. The session is not held by the manager until its initialize succeeds. A
    * dispatcher session gets an empty dispatch table, which `buildServer` fills with its fixed tools and each sync
    * with its registry and saved tools, its own `read_skill` and `DISPATCHER_INSTRUCTIONS`; a normal session gets no
    * table and the configured instructions.
    * @param {string} id - The new session id.
    * @param {EndpointKind | undefined} endpoint - The endpoint kind the session routes to.
    * @param {boolean} dispatcher - Whether the session is a dispatcher session.
    * @param {() => void} onInitialized - Called once the transport has accepted the initialize request.
    * @returns {McpSession} The session.
    */
   function createSession(
      id: string,
      endpoint: EndpointKind | undefined,
      dispatcher: boolean,
      onInitialized: () => void,
   ): McpSession {
      // Set while the session closes, so a transport close that the close itself causes does not close it again.
      let closing: boolean = false;
      // The key this session's calls carry to the GM client; 16 random bytes, so another session cannot guess it.
      const connection: string = randomBytes(16).toString('base64url');
      // Each tool call's question goes to this session's client on the response stream of that call's own request
      // (`extra.requestId` is the id of the `tools/call` being served).
      const askFor: AskFor = (extra: { requestId: RequestId }): ApprovalAsk =>
         createApprovalAsk(session.server.server, extra.requestId);
      // The tools this session runs through the dispatcher; none for a normal session.
      const dispatched: DispatchTable | undefined = dispatcher ? new Map() : undefined;
      const server: SessionMcpServer = buildServer(
         bridge,
         store,
         skillTool(endpoint, dispatcher),
         backupTools(endpoint, connection, askFor).map((tool) => withWriteLog(tool, writeLog, connection)),
         agentTools.fixed(endpoint).map((tool) => withWriteLog(tool, writeLog, connection)),
         extraTools,
         dispatched,
         dispatcher ? DISPATCHER_INSTRUCTIONS : instructions,
         id,
         () => manager.get(id) !== undefined,
         logDroppedFields,
         logReadHandlePaths,
      );
      const transport: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
         sessionIdGenerator: () => id,
         onsessioninitialized: onInitialized,
      });
      const session: McpSession = {
         id,
         server,
         transport,
         endpoint,
         registered: new Map(),
         connection,
         askFor,
         dispatched,
         close: async () => {
            if (closing) {
               return;
            }
            closing = true;
            await server.close();
         },
      };
      // A transport closed from outside (the client's DELETE, a dropped connection) ends the session.
      server.server.onclose = () => {
         void manager.end(id);
      };
      try {
         syncRegistryTools(session, bridge.tools(routeOptions(endpoint)), agentTools.listed(endpoint));
      } catch (cause) {
         // A half-built session is never held: the initialize fails and the session is dropped unreferenced.
         log(`Wiretap sidecar | MCP session ${id} could not start: ${describeCause(cause)}`);
         throw cause;
      }
      return session;
   }

   /**
    * Open a session for an initialize request and let its transport answer.
    * @param {http.IncomingMessage} req - The request.
    * @param {http.ServerResponse} res - The response.
    * @param {unknown} body - The parsed initialize body.
    * @param {EndpointKind | undefined} endpoint - The endpoint kind the session routes to.
    * @param {boolean} dispatcher - Whether the session is a dispatcher session.
    * @returns {Promise<void>} Resolves when the transport answered; rejects when the session could not be held, which
    *          makes the transport answer with an error status and no session id.
    */
   async function openSession(
      req: http.IncomingMessage,
      res: http.ServerResponse,
      body: unknown,
      endpoint: EndpointKind | undefined,
      dispatcher: boolean,
   ): Promise<void> {
      // Whether the transport accepted the initialize and assigned the id.
      let initialized: boolean = false;
      const session: McpSession = createSession(randomUUID(), endpoint, dispatcher, () => {
         initialized = true;
         // The manager holds every session except while the server closes, when it closes the session instead.
         if (!manager.add(session)) {
            throw new Error('the MCP server is closing');
         }
         // The registry may have changed between creating the session and holding it, when no change reached it. A
         // failure ends the session and fails the initialize, so the client never keeps an id the server dropped.
         try {
            syncRegistryTools(session, bridge.tools(routeOptions(endpoint)), agentTools.listed(endpoint));
         } catch (cause) {
            log(`Wiretap sidecar | MCP session ${session.id} tool sync failed, ending it: ${describeCause(cause)}`);
            void manager.end(session.id);
            throw cause;
         }
      });
      try {
         await session.server.connect(session.transport);
         await session.transport.handleRequest(req, res, body);
      } finally {
         if (!initialized) {
            await session.close();
         }
      }
   }

   /**
    * Route one request on `/mcp`.
    * @param {http.IncomingMessage} req - The request.
    * @param {http.ServerResponse} res - The response.
    * @param {URL} url - The parsed request URL.
    * @returns {Promise<void>} Resolves when the response was started or finished.
    */
   async function route(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<void> {
      // The session id the request names, if any.
      const id: string | undefined = sessionIdOf(req);
      if (id !== undefined) {
         // The session the id names; an unknown id is answered before any body is read.
         const session: McpSession | undefined = manager.get(id) as McpSession | undefined;
         if (session === undefined) {
            sendError(req, res, 404, -32001, 'Session not found');
            return;
         }
         manager.touch(id);
         // The parsed body of a POST.
         let body: unknown;
         if (req.method === 'POST') {
            const read: BodyResult = await readJsonBody(req, bodyMaxBytes);
            if (!read.ok) {
               refuseBody(req, res, read);
               return;
            }
            body = read.body;
         }
         await session.transport.handleRequest(req, res, body);
         return;
      }
      if (req.method !== 'POST') {
         sendError(req, res, 400, -32000, 'Bad Request: Mcp-Session-Id header is required');
         return;
      }
      // The endpoint kind the new session routes to, from the `endpoint` query parameter.
      const choice: string | null = url.searchParams.get('endpoint');
      if (choice !== null && !ENDPOINT_KINDS.includes(choice)) {
         sendError(req, res, 400, -32000, `Bad Request: endpoint must be one of ${ENDPOINT_KINDS.join(', ')}`);
         return;
      }
      // The tool list the new session asks for, from the `tools` query parameter; absent means the normal list.
      const toolsMode: string | null = url.searchParams.get(DISPATCHER_QUERY_PARAM);
      if (toolsMode !== null && toolsMode !== DISPATCHER_MODE) {
         sendError(req, res, 400, -32000, 'Bad Request: tools must be dispatcher');
         return;
      }
      // Without a session id only an initialize may follow, so its (bounded) body is read to tell.
      const read: BodyResult = await readJsonBody(req, bodyMaxBytes);
      if (!read.ok) {
         refuseBody(req, res, read);
         return;
      }
      if (!isInitializeRequest(read.body)) {
         sendError(req, res, 400, -32000, 'Bad Request: Mcp-Session-Id header is required');
         return;
      }
      await openSession(
         req,
         res,
         read.body,
         (choice ?? undefined) as EndpointKind | undefined,
         toolsMode === DISPATCHER_MODE,
      );
   }

   /**
    * Answer a request whose body could not be read: 413 for one over the limit (the rest of the body is read and
    * discarded, up to a bound, before the connection closes), 400 for one that does not parse.
    * @param {http.IncomingMessage} req - The request.
    * @param {http.ServerResponse} res - The response.
    * @param {BodyFailure} failure - The failed read.
    * @returns {void}
    */
   function refuseBody(req: http.IncomingMessage, res: http.ServerResponse, failure: BodyFailure): void {
      if (failure.tooLarge) {
         sendError(
            req,
            res,
            413,
            -32600,
            `Request body is over ${bodyMaxBytes} bytes, the most the Wiretap sidecar reads into memory for one ` +
               'request.',
         );
         return;
      }
      // A malformed body or a stream error mid-read becomes a clean 400.
      sendError(req, res, 400, -32700, 'Parse error');
   }

   /**
    * Serve one Claude hook post: the body goes to the request store, and the response is held until the store answers
    * (a client's answer, the end of the call, a sweep or the end of the terminal) or Claude hangs up. The response's
    * `close` event fires on both a hang-up and a normal answer and calls the store's drop, which finds nothing for an
    * entry the store already answered. A body over `bodyMaxBytes` is answered 200 `{}` (no decision) before the store
    * sees it, so Claude shows no hook error. An oversize permission request gets no panel and is answered in the
    * terminal. An oversize finish is not matched, so its held entry or tombstone stays until a hang-up, a sweep, the
    * tombstone bound or the end of the terminal. Past the drain bound the connection is destroyed, as for `/mcp`.
    * @param {ClaudeRequests} requests - The request store.
    * @param {http.IncomingMessage} req - The request.
    * @param {http.ServerResponse} res - The response.
    * @returns {Promise<void>} Resolves when the body was handed to the store or refused.
    */
   async function serveClaudeHook(
      requests: ClaudeRequests,
      req: http.IncomingMessage,
      res: http.ServerResponse,
   ): Promise<void> {
      if (req.method !== 'POST') {
         rejectRequest(req, res, 405, { Allow: 'POST' });
         return;
      }
      const read: BodyResult = await readJsonBody(req, bodyMaxBytes);
      if (!read.ok && read.tooLarge) {
         rejectRequest(req, res, 200, { 'Content-Type': 'application/json' }, '{}');
         return;
      }
      if (!read.ok) {
         refuseBody(req, res, read);
         return;
      }
      // Sends the hook's answer once; a response that was closed has nobody to read it.
      const respond = (answer: object): void => {
         if (res.headersSent || res.destroyed) {
            return;
         }
         res.writeHead(200, { 'Content-Type': 'application/json' });
         res.end(JSON.stringify(answer));
      };
      // Drops the request from the store when the response closes.
      const drop: () => void = requests.receive(read.body, respond);
      res.once('close', drop);
   }

   // The number of requests in flight on each connection.
   const inFlight: WeakMap<net.Socket, number> = new WeakMap();
   // The loopback HTTP server that receives MCP requests.
   const httpServer: http.Server = http.createServer(
      {
         requestTimeout: limits.requestTimeoutMs ?? MCP_REQUEST_TIMEOUT_MS,
         headersTimeout: limits.headersTimeoutMs ?? MCP_HEADERS_TIMEOUT_MS,
         connectionsCheckingInterval: limits.timeoutCheckMs ?? MCP_TIMEOUT_CHECK_MS,
      },
      async (req, res) => {
         // This request is in flight until its response closes; the socket idle timeout ignores such a socket.
         inFlight.set(req.socket, (inFlight.get(req.socket) ?? 0) + 1);
         res.once('close', () => {
            inFlight.set(req.socket, (inFlight.get(req.socket) ?? 1) - 1);
         });
         // Origin and Host are checked before the method and path so no response differs for a hostile caller: a
         // browser page of another origin, or a DNS-rebinding page addressing this port under another name, gets 403.
         if (
            !isOriginAllowed(req.headers.origin, options.allowedOrigins)
            || !isMcpHostAllowed(req.headers.host, boundPort)
         ) {
            rejectRequest(req, res, 403);
            return;
         }
         // The request URL; only `/mcp` is served, and the Claude hook route when a request store is given.
         let url: URL;
         try {
            url = new URL(req.url ?? '/', 'http://127.0.0.1');
         } catch {
            rejectRequest(req, res, 400);
            return;
         }
         if (claudeRequests !== undefined && url.pathname === CLAUDE_HOOK_PATH) {
            try {
               await serveClaudeHook(claudeRequests, req, res);
            } catch {
               sendError(req, res, 500, -32603, 'Internal error');
            }
            return;
         }
         if (url.pathname !== '/mcp') {
            rejectRequest(req, res, 404);
            return;
         }
         if (req.method !== 'GET' && req.method !== 'POST' && req.method !== 'DELETE') {
            rejectRequest(req, res, 405, { Allow: 'GET, POST, DELETE' });
            return;
         }
         try {
            await route(req, res, url);
         } catch {
            // Surface an unexpected dispatch failure as a JSON-RPC internal error rather than hanging the client.
            sendError(req, res, 500, -32603, 'Internal error');
         }
      },
   );
   // The most simultaneous connections; one beyond it is closed at once, so idle sockets cannot exhaust file handles.
   const connectionsMax: number = limits.maxConnections ?? MCP_CONNECTIONS_MAX;
   httpServer.maxConnections = connectionsMax;
   // Writes a connection-drop line subject to the per-window limit, with one summary line per window.
   const logConnectionDrop: (line: string) => void = createLogThrottle({
      log,
      now: () => Date.now(),
      limit: CONNECTION_DROP_LOG_LIMIT,
      windowMs: CONNECTION_DROP_LOG_WINDOW_MS,
      noun: 'MCP connection drops',
   });
   // Node emits 'drop' for each connection it closes because `maxConnections` is reached.
   httpServer.on('drop', () => {
      logConnectionDrop(
         `Wiretap sidecar | MCP connection limit of ${connectionsMax} reached; a new connection was closed`,
      );
   });
   // A connection that sends no request within the idle limit is closed; one with a request in flight is left alone.
   // Node destroys a timed-out socket unless the server has a `timeout` listener, so this listener decides.
   httpServer.on('connection', (socket) => {
      socket.setTimeout(limits.socketIdleMs ?? MCP_SOCKET_IDLE_MS);
   });
   httpServer.on('timeout', (socket: net.Socket) => {
      if ((inFlight.get(socket) ?? 0) === 0) {
         socket.destroy();
      }
   });
   // Bind to loopback only: this endpoint executes game mutations and must not be reachable off-host.
   // Resolves once the port is bound; rejects on a bind failure so it is not an uncaught 'error' event.
   const ready: Promise<void> = new Promise((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(port, '127.0.0.1', () => {
         httpServer.off('error', reject);
         boundPort = (httpServer.address() as AddressInfo).port;
         resolve();
      });
   });
   return {
      close: () => {
         debouncer.cancel();
         unsubscribe();
         unsubscribeAgentScripts();
         manager.dispose();
         httpServer.close();
         // Open event streams and idle keep-alive connections would hold the port after the sessions are gone.
         httpServer.closeAllConnections();
      },
      ready,
      port: () => boundPort,
      sessions: () => manager.size(),
   };
}
