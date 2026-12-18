import { randomUUID } from 'node:crypto';
import {
   ENDPOINT_GONE,
   ENDPOINT_KINDS,
   ENDPOINT_TIMEOUT,
   ENDPOINT_UNAVAILABLE,
   NOT_GM,
   NO_ENDPOINT,
   GATE_DENIED,
   OP_FAILED,
   PROTOCOL_MISMATCH,
   OP_CALL_TOOL,
   PROTOCOL_VERSION,
   TOOL_GONE,
   WRITE_LOG_UUIDS_MAX,
   WRITTEN_UUIDS_KEY,
} from '../shared/protocol.js';
import { closedGateState, gateDenial, sanitizeGateState, type GateState } from '../shared/gates.js';
import { sanitizeBridgeSettings, type BridgeSettings } from '../shared/bridgeSettings.js';
import { BACKUP_SIDECAR_CODES } from '../shared/backup.js';
import type { RegistryTool } from './toolRegistry.ts';
import type { RegistrySkill } from './skillRegistry.ts';
import { truncateUtf8 } from './utf8.ts';
import { createLogThrottle } from './logThrottle.ts';
import { readAckImages, type AckImage } from './resultContent.ts';
import type { ApprovalAsk } from './approvalElicit.ts';
import type { WrittenDocuments } from './writeLog.ts';

/** The kind of a bridge endpoint: a person's browser tab or an agent-runner browser. */
export type EndpointKind = 'human' | 'agent';

/** A single validation failure reported by a Foundry client. */
export interface BridgeFailure {
   path: string;
   message: string;
}

/** Whether an endpoint answered its latest liveness probe; unresponsive endpoints are skipped by routing. */
export type EndpointHealth = 'healthy' | 'unresponsive';

/** The identity an endpoint announced in a valid identify. */
export interface EndpointIdentity {
   userId: string;
   userName: string;
   kind: EndpointKind;
   dom: boolean;
   // The sanitized risk-gate snapshot; every gate closed when the identify carried none or an invalid one.
   gateState: GateState;
   // The sanitized bridge settings; the defaults when the identify carried none or an invalid one.
   settings: BridgeSettings;
}

/** A registered bridge endpoint. */
export interface Endpoint extends EndpointIdentity {
   socketId: string;
   health: EndpointHealth;
   registeredAt: number;
   // The tools the endpoint registered with `bridge:registry` (sanitized); empty until it registers any.
   tools: RegistryTool[];
   // The skills the endpoint registered with `bridge:registry` (sanitized); empty until it registers any.
   skills: RegistrySkill[];
   // Whether `skills` was stored from a `bridge:registry` push (an empty or refused one included); false until the
   // first one, so an endpoint that has identified but not pushed is told apart from one that lists no skills.
   skillsPushed: boolean;
}

/** The result of validating an identify payload. */
export type IdentifyResult =
   | { ok: true; identity: EndpointIdentity }
   | { ok: false; error: { code: string; message: string } };

/** A risk gate an invocation requires, judged against the snapshot of the endpoint that will run it. */
export interface RequiredGate {
   // The registry name of the gate (see `shared/gates.js`).
   gate: string;
   // The plugin module id, required for the `allowedPluginModules` gate.
   moduleId?: string;
}

/** Options of a single routed invocation. */
export interface InvokeOptions {
   endpoint?: EndpointKind;
   // When set, the picked endpoint's own gate snapshot must open this gate, else the call fails with GATE_DENIED
   // before anything is sent.
   requireGate?: RequiredGate;
   // How long to wait for the endpoint's reply, in milliseconds (default: `DEFAULT_REPLY_WAIT_MS`).
   replyWaitMs?: number;
   // When true, the call needs a DOM-capable endpoint: an agent one first, else a human one, unless `endpoint`
   // restricts the kind.
   dom?: boolean;
   // Runs synchronously after the pick and the `requireGate` check and before the send, with the picked endpoint and
   // the invocation's requestId. An object it returns replaces `params`; a throw aborts the call with that error and
   // sends nothing. The pick, the gate check, `prepare` and the send are one synchronous step on one endpoint, so what
   // `prepare` sets up for that endpoint and requestId is in place before the endpoint can see the invocation.
   prepare?: (endpoint: Endpoint, requestId: string) => object | undefined;
   // Called synchronously right after the payload is handed to the transport, before the reply is awaited.
   onSent?: () => void;
   // The key of the MCP session that made the call; sent with the invocation so the client can tell which agent
   // connection a request belongs to.
   connection?: string;
   // The MCP request's abort signal. The router tells the endpoint to cancel the call, once, when the signal is
   // aborted at the send or aborts before the reply settles.
   signal?: AbortSignal;
   // How to ask the person behind the call's MCP request to approve writes. When set, the router keeps a pending
   // approval for the call from the send until the reply settles (see `Router.pendingApproval`).
   ask?: ApprovalAsk;
}

/** What the router remembers about a sent call that may put an approval question to its MCP session. */
export interface PendingApproval {
   // The connection key the call was sent with; a question must carry the same key.
   connection?: string;
   // Puts the question to the person behind the call's MCP request.
   ask: ApprovalAsk;
   // Aborted when the reply settles (ok, error, timeout, gone), the call is cancelled or the router is disposed, so a
   // question still open ends with the call.
   signal: AbortSignal;
}

/** A copy of the routing state of one endpoint. */
export interface EndpointSnapshot {
   socketId: string;
   gateState: GateState;
   settings: BridgeSettings;
   // Whether the endpoint's skill list was stored from a `bridge:registry` push.
   skillsPushed: boolean;
}

/** Options of a routed call to a registry tool. */
export interface ToolInvokeOptions {
   // Restricts the choice to one endpoint kind, with no fallback.
   endpoint?: EndpointKind;
   // The definition the caller listed to its client; the picked endpoint's own declaration must match its gates.
   listed: RegistryTool;
   // The key of the MCP session that made the call (see `InvokeOptions.connection`).
   connection?: string;
   // The MCP request's abort signal (see `InvokeOptions.signal`).
   signal?: AbortSignal;
   // How to ask the person behind the call's MCP request (see `InvokeOptions.ask`).
   ask?: ApprovalAsk;
}

/** The registry of identified GM endpoints. */
export interface EndpointRegistry {
   // Adds a new socket's endpoint as healthy, or updates an already-registered socket's identity while keeping its
   // health; a new socket past the warning count is registered and logged.
   register: (socketId: string, identity: EndpointIdentity) => void;
   remove: (socketId: string) => void;
   // Lists every endpoint, unresponsive ones included, in registration order.
   list: () => Endpoint[];
   // Finds a socket's endpoint, or undefined when it is not registered.
   get: (socketId: string) => Endpoint | undefined;
   // Sets a registered socket's health; ignored for an unregistered socket.
   setHealth: (socketId: string, health: EndpointHealth) => void;
   // Replaces a registered socket's gate snapshot (already sanitized); ignored for an unregistered socket. Notifies the
   // subscribers when the `allowedPluginModules` list differs (other ids, or the same ids in another order).
   setGateState: (socketId: string, gateState: GateState) => void;
   // Replaces a registered socket's bridge settings (already sanitized); ignored for an unregistered socket. Notifies
   // the subscribers when the `skillDecisions` list differs; a change of `backupFolder` alone does not notify.
   setSettings: (socketId: string, settings: BridgeSettings) => void;
   // Finds the earliest-registered healthy endpoint of a kind; with `dom: true` only endpoints that identified as able
   // to run DOM scripts qualify.
   firstOfKind: (kind: EndpointKind, options?: { dom?: boolean }) => Endpoint | undefined;
   // Replaces a registered socket's tools (already sanitized); ignored for an unregistered socket.
   setTools: (socketId: string, tools: RegistryTool[]) => void;
   // Replaces a registered socket's skills (already sanitized) and notifies; ignored for an unregistered socket.
   setSkills: (socketId: string, skills: RegistrySkill[]) => void;
   // Calls the listener after every change that can alter which endpoint a call reaches or which tools or skills it
   // lists: a register, a remove, a health change, a tool or skill replacement, an `allowedPluginModules` change and a
   // `skillDecisions` change. A change of any other gate or of `backupFolder` does not notify. The listener runs
   // synchronously inside the change and must not throw. Returns the function that unsubscribes it.
   subscribe: (listener: () => void) => () => void;
}

/** The router that picks an endpoint for an invocation and runs it, and probes endpoints that stop answering. */
export interface Router {
   invoke: (op: string, params: object, options?: InvokeOptions) => Promise<unknown>;
   // Like `invoke`, and also answers the images the client acked beside the result (none when it acked none) and the
   // kind of the endpoint that ran the call.
   invokeWithImages: (
      op: string,
      params: object,
      options?: InvokeOptions,
   ) => Promise<{ result: unknown; images: AckImage[]; kind: EndpointKind }>;
   // Runs the `callTool` operation for a registry tool on the picked endpoint. The tool is resolved by name on that
   // endpoint: its own declaration (not the listed one) supplies the gates that are judged in order against that
   // endpoint's snapshot and is returned with the result. Fails with TOOL_GONE when the endpoint no longer registers
   // the name or declares other arguments for it, and with GATE_DENIED when its gates differ from the listed ones or
   // one of them is closed. A different description or result budget does not fail the call; the picked endpoint's
   // budget applies.
   invokeTool: (
      name: string,
      args: Record<string, unknown>,
      options: ToolInvokeOptions,
   ) => Promise<{ result: unknown; tool: RegistryTool; images: AckImage[]; kind: EndpointKind }>;
   // Display and diagnostic accessor only: copies the gate snapshot of the endpoint a call with the same `endpoint`
   // option would reach now, every gate closed when none is eligible. It is not a gate check, because a later `invoke`
   // may pick a different endpoint; enforcement uses the `requireGate` option of `invoke`.
   gateState: (options?: InvokeOptions) => GateState;
   // Copies the socket id, gate snapshot, settings and pushed-skills mark of the endpoint a plain `invoke` with the
   // same `endpoint` option would pick now; undefined when none is healthy. Like `gateState` it is not a gate check.
   snapshot: (options?: InvokeOptions) => EndpointSnapshot | undefined;
   // Copies the tool list of the endpoint a call with the same `endpoint` option would reach now, without the plugin
   // tools whose module that endpoint's snapshot does not allow; empty when none is eligible. Like `gateState` it is a
   // listing aid, not a guarantee that a later `invoke` reaches the same endpoint.
   tools: (options?: InvokeOptions) => RegistryTool[];
   // Copies the skill list of the endpoint a call with the same `endpoint` option would reach now, without the plugin
   // skills whose module that endpoint's snapshot does not allow and without the held ones: plugin skills with powers
   // whose exact version (name and sha256) that endpoint's skill decisions do not allow. A skill with no `moduleId` is
   // never held. Empty when none is eligible. A listing aid, like `tools`.
   skills: (options?: InvokeOptions) => RegistrySkill[];
   // Finds the pending approval of a call sent to a socket under a requestId with an `ask` option, from the send until
   // its reply settles; undefined for any other socket, requestId or call.
   pendingApproval: (socketId: string, requestId: string) => PendingApproval | undefined;
   // Stops probing a socket's endpoint; called when the socket disconnects.
   forget: (socketId: string) => void;
   // Stops every probe and aborts and drops every pending approval; the router starts no new probe afterwards.
   dispose: () => void;
}

/** The interval timer functions the router uses to schedule probes. */
export interface RouterTimers {
   setInterval: (callback: () => void, ms: number) => unknown;
   clearInterval: (handle: unknown) => void;
}

/** The injectable collaborators of a router. */
export interface RouterDeps {
   // Emits the invoke payload to a socket and resolves with the raw ack. Rejects with an EndpointTimeoutError when no
   // ack arrives within `timeoutMs`; any other rejection (EndpointGoneError included) means the endpoint is gone.
   send: (
      socketId: string,
      payload: { op: string; params: object; requestId: string; connection?: string },
      timeoutMs: number,
   ) => Promise<unknown>;
   // Tells a socket to stop working on an invocation (no reply expected). Called at most once per invocation, only
   // for a call whose MCP request was cancelled.
   cancel: (socketId: string, requestId: string) => void;
   // Sends a liveness probe to a socket and resolves when it acks; rejects when the ack does not arrive in time or the
   // socket cannot be written to.
   ping: (socketId: string) => Promise<void>;
   // Schedules the periodic probes of unresponsive endpoints (default: the global interval timers).
   timers?: RouterTimers;
   // Receives one sidecar log line.
   log: (line: string) => void;
   // Receives the endpoint-health log lines (failed pings, unresponsive and recovery transitions), which an endpoint
   // that never acks produces without bound; callers throttle it (default: `log`).
   logHealth?: (line: string) => void;
   // Produces the requestId of an invocation (default: a random UUID).
   newRequestId?: () => string;
}

// The default endpoint-kind preference: the first registered endpoint of the first kind that has one is chosen.
// An agent runner's own browser serves agent calls ahead of a person's tab, so an agent session never competes with
// the person for the tab they are using. This is the only place the order is defined; README.md documents it.
export const ROUTE_ORDER: readonly EndpointKind[] = ['agent', 'human'];

// The endpoint kinds a script that `requires` the DOM routes to by default, in order: an agent endpoint first, because
// a person's tab is where they are working and a DOM script (opening sheets, measuring layout) would disturb it, then a
// person's GM tab when no DOM-capable agent endpoint is connected. Either must have identified as DOM-capable. A
// session that restricts its endpoint kind (`?endpoint=human`) overrides this and is then routed to that kind alone.
export const DOM_ROUTE_ORDER: readonly EndpointKind[] = ['agent', 'human'];

// Milliseconds between probes of an unresponsive endpoint: restores a recovered tab within seconds while a stuck tab
// receives at most 12 pings a minute.
const PROBE_INTERVAL_MS: number = 5_000;

// Milliseconds the sidecar waits for a GM client's reply to an invocation that carries no `timeoutMs` and no
// `replyWaitMs`. The client's own script limit is 8 s, so the reply of a script that hit it still arrives inside this
// wait.
export const DEFAULT_REPLY_WAIT_MS: number = 10_000;

// The shared argument a tool opts into by declaring it in its input schema: the client's script limit for that call,
// in milliseconds. Its bounds come from the tool's listed schema, which the MCP layer validates before the call.
const TIMEOUT_ARG: string = 'timeoutMs';

// Milliseconds added to a call's `timeoutMs` for the sidecar's reply wait, so the client's own timeout reply (sent when
// its limit ends) arrives before the sidecar gives up.
const REPLY_WAIT_MARGIN_MS: number = 2_000;

// Maximum UTF-8 byte length of the ENDPOINT_UNAVAILABLE message.
const MAX_UNAVAILABLE_BYTES: number = 256;

// The global interval timers; looked up at call time so test fake timers installed later are honoured.
const DEFAULT_TIMERS: RouterTimers = {
   setInterval: (callback, ms) => setInterval(callback, ms),
   clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

// Best-practice number of registered endpoints; every identify that passes validation registers, and each new socket
// that takes the count past it logs one line.
export const ENDPOINTS_WARN: number = 64;

// Length in milliseconds of one window of the endpoint-count log throttle.
const ENDPOINT_COUNT_LOG_WINDOW_MS: number = 60_000;

// Most endpoint-count lines written per window; `isGM` in the identify is self-declared, so any local process can
// register sockets, and later lines in the window are counted in one summary line.
const ENDPOINT_COUNT_LOG_LIMIT: number = 10;

// Maximum UTF-8 byte length of an identify `userId`.
const MAX_USER_ID_BYTES: number = 64;

// Maximum UTF-8 byte length of an identify `userName`.
const MAX_USER_NAME_BYTES: number = 128;

// Maximum UTF-8 byte length of an error message (and of each failure path and message).
const MAX_MESSAGE_BYTES: number = 512;

// Maximum UTF-8 byte length of the whole error text returned to an MCP caller.
const MAX_ERROR_TEXT_BYTES: number = 512;

// Maximum UTF-8 byte length of a GATE_DENIED message.
const MAX_GATE_DENIAL_BYTES: number = 256;

// Maximum UTF-8 byte length of the NO_ENDPOINT message.
const MAX_NO_ENDPOINT_BYTES: number = 256;

// Maximum number of failures carried by a BridgeError.
const MAX_FAILURES: number = 10;

// Accepted shape of a client-supplied error code; bounds the code's size and charset.
export const CLIENT_CODE_PATTERN: RegExp = /^[A-Z][A-Z0-9_]{0,63}$/;

// Protocol codes only the sidecar may produce; a client claiming one is reported as OP_FAILED so a client cannot
// impersonate a routing, registration or backup-file outcome.
const RESERVED_CODES: ReadonlySet<string> = new Set([
   NO_ENDPOINT,
   ENDPOINT_TIMEOUT,
   ENDPOINT_GONE,
   ENDPOINT_UNAVAILABLE,
   PROTOCOL_MISMATCH,
   NOT_GM,
   TOOL_GONE,
   ...BACKUP_SIDECAR_CODES,
]);

/**
 * Build the ENDPOINT_TIMEOUT message, which names the reply wait the call actually had.
 * @param {number} waitMs - The reply wait of the call, in milliseconds.
 * @returns {string} The message.
 */
function timeoutMessage(waitMs: number): string {
   return (
      `Foundry did not respond in ${waitMs / 1000} s; ` + 'the operation may still have applied. Check before retrying.'
   );
}

/**
 * Choose the reply wait of a registry tool call: `timeoutMs` + 2,000 ms when the listed tool declares `timeoutMs` and
 * the arguments carry it, else the default wait.
 * @param {RegistryTool} listed - The listed tool the arguments were validated against.
 * @param {Record<string, unknown>} args - The validated tool arguments.
 * @returns {number} The reply wait in milliseconds.
 */
export function toolReplyWaitMs(listed: RegistryTool, args: Record<string, unknown>): number {
   // The call's own script limit, present only when the caller set it.
   const timeoutMs: unknown = args[TIMEOUT_ARG];
   if (Object.hasOwn(listed.shape, TIMEOUT_ARG) && typeof timeoutMs === 'number') {
      return timeoutMs + REPLY_WAIT_MARGIN_MS;
   }
   return DEFAULT_REPLY_WAIT_MS;
}

/**
 * Compare two gate lists.
 * @param {RequiredGate[]} a - The first list.
 * @param {RequiredGate[]} b - The second list.
 * @returns {boolean} Whether both have the same length and the same gate and module id at each index.
 */
function sameGates(a: RequiredGate[], b: RequiredGate[]): boolean {
   return (
      a.length === b.length &&
      a.every((entry, index) => entry.gate === b[index].gate && entry.moduleId === b[index].moduleId)
   );
}

/**
 * Compare two sanitized module lists.
 * @param {readonly string[]} a - The first list.
 * @param {readonly string[]} b - The second list.
 * @returns {boolean} Whether both hold the same ids in the same order.
 */
function sameModules(a: readonly string[], b: readonly string[]): boolean {
   return a.length === b.length && a.every((id, index) => id === b[index]);
}

/** The structured error every bridge failure is thrown as. */
export class BridgeError extends Error {
   code: string;
   failures?: BridgeFailure[];
   failureCount?: number;
   // What the call had already written when it failed, for the write log only: `formatBridgeError`, which builds the
   // agent's text, never prints it.
   written?: WrittenDocuments;

   /**
    * Create a bridge error.
    * @param {string} code - The error code (one of the protocol error constants or a client code).
    * @param {string} message - The message, already within the byte limit.
    * @param {BridgeFailure[]} [failures] - Up to 10 validation failures.
    * @param {number} [failureCount] - The true failure total when `failures` is given.
    */
   constructor(code: string, message: string, failures?: BridgeFailure[], failureCount?: number) {
      super(message);
      this.name = 'BridgeError';
      this.code = code;
      if (failures !== undefined) {
         this.failures = failures;
         this.failureCount = failureCount ?? failures.length;
      }
   }
}

/** Thrown by a transport when the chosen endpoint disconnected or could not be written to before it acked. */
export class EndpointGoneError extends Error {
   /**
    * Create the error.
    * @param {string} cause - Why the endpoint is gone; written to the sidecar log, never returned to a caller.
    */
   constructor(cause: string) {
      super(cause);
      this.name = 'EndpointGoneError';
   }
}

/** Thrown by a transport when the chosen endpoint did not ack within the ack window. */
export class EndpointTimeoutError extends Error {
   /**
    * Create the error.
    * @param {string} cause - The transport's timeout description; written to the sidecar log, never returned.
    */
   constructor(cause: string) {
      super(cause);
      this.name = 'EndpointTimeoutError';
   }
}

/**
 * Create the endpoint registry. Entries keep insertion order, which is the tiebreak between endpoints of one kind.
 * @param {() => number} [now] - The clock used for `registeredAt` and the endpoint-count log throttle (default:
 *        `Date.now`).
 * @param {(line: string) => void} [log] - Receives one sidecar log line (default: `console.log`).
 * @returns {EndpointRegistry} An empty registry.
 */
export function createEndpointRegistry(
   now: () => number = Date.now,
   log: (line: string) => void = (line) => console.log(line),
): EndpointRegistry {
   // Endpoints keyed by socket id; Map iteration order is insertion order and re-setting a key keeps its position.
   const endpoints: Map<string, Endpoint> = new Map();
   // Listeners told about changes, in subscription order.
   const listeners: Set<() => void> = new Set();
   // Writes an endpoint-count line subject to the per-window limit, with one summary line per window.
   const logEndpointCount: (line: string) => void = createLogThrottle({
      log,
      now,
      limit: ENDPOINT_COUNT_LOG_LIMIT,
      windowMs: ENDPOINT_COUNT_LOG_WINDOW_MS,
      noun: 'endpoint count warnings',
   });

   /**
    * Tell every listener that the endpoint set, an endpoint's health, its tools or skills, its allowed plugin modules
    * or its skill decisions changed.
    * @returns {void}
    */
   function notify(): void {
      for (const listener of [...listeners]) {
         listener();
      }
   }

   return {
      /**
       * Add an endpoint, or update the identity of the socket's existing entry (its registration time, position and
       * health are kept, so a client cannot clear an unresponsive state by identifying again; only a ping ack, through
       * `setHealth`, restores it). A new socket starts healthy; the number of endpoints is the GM's choice, and a new
       * socket that takes the count past `ENDPOINTS_WARN` logs one line (at most `ENDPOINT_COUNT_LOG_LIMIT` per minute,
       * then one summary line).
       * @param {string} socketId - The socket id.
       * @param {EndpointIdentity} identity - The validated identity.
       * @returns {void}
       */
      register(socketId: string, identity: EndpointIdentity): void {
         const existing: Endpoint | undefined = endpoints.get(socketId);
         endpoints.set(socketId, {
            ...identity,
            socketId,
            tools: existing?.tools ?? [],
            skills: existing?.skills ?? [],
            skillsPushed: existing?.skillsPushed ?? false,
            health: existing?.health ?? 'healthy',
            registeredAt: existing?.registeredAt ?? now(),
         });
         if (!existing && endpoints.size > ENDPOINTS_WARN) {
            logEndpointCount(
               `Wiretap sidecar | Foundry endpoint ${socketId} registered: ${endpoints.size} endpoints are ` +
                  `registered, more than the ${ENDPOINTS_WARN} recommended`,
            );
         }
         notify();
      },

      /**
       * Remove a socket's endpoint, if any.
       * @param {string} socketId - The socket id.
       * @returns {void}
       */
      remove(socketId: string): void {
         if (endpoints.delete(socketId)) {
            notify();
         }
      },

      /**
       * List the endpoints in registration order.
       * @returns {Endpoint[]} A copy of the registered endpoints.
       */
      list(): Endpoint[] {
         return [...endpoints.values()];
      },

      /**
       * Find a socket's endpoint.
       * @param {string} socketId - The socket id.
       * @returns {Endpoint | undefined} The endpoint, or undefined when the socket is not registered.
       */
      get(socketId: string): Endpoint | undefined {
         return endpoints.get(socketId);
      },

      /**
       * Set a registered endpoint's health.
       * @param {string} socketId - The socket id; an unregistered socket is ignored.
       * @param {EndpointHealth} health - The new health.
       * @returns {void}
       */
      setHealth(socketId: string, health: EndpointHealth): void {
         const existing: Endpoint | undefined = endpoints.get(socketId);
         if (existing && existing.health !== health) {
            existing.health = health;
            notify();
         }
      },

      /**
       * Replace a registered endpoint's gate snapshot, and notify when its `allowedPluginModules` list changed, since
       * that list decides which plugin tools the endpoint's sessions list.
       * @param {string} socketId - The socket id; an unregistered socket is ignored.
       * @param {GateState} gateState - The new snapshot, already sanitized.
       * @returns {void}
       */
      setGateState(socketId: string, gateState: GateState): void {
         const existing: Endpoint | undefined = endpoints.get(socketId);
         if (existing) {
            // Whether the plugin modules the endpoint allows differ from the stored ones.
            const modulesChanged: boolean = !sameModules(
               existing.gateState.allowedPluginModules,
               gateState.allowedPluginModules,
            );
            existing.gateState = gateState;
            if (modulesChanged) {
               notify();
            }
         }
      },

      /**
       * Replace a registered endpoint's bridge settings, and notify when its `skillDecisions` list changed, since
       * those decisions decide which held skills the endpoint's skill listing releases.
       * @param {string} socketId - The socket id; an unregistered socket is ignored.
       * @param {BridgeSettings} settings - The new settings, already sanitized.
       * @returns {void}
       */
      setSettings(socketId: string, settings: BridgeSettings): void {
         const existing: Endpoint | undefined = endpoints.get(socketId);
         if (existing) {
            // Whether the skill decisions differ from the stored ones; both lists are sanitized, so their JSON
            // texts compare them entry by entry and in order.
            const decisionsChanged: boolean =
               JSON.stringify(existing.settings.skillDecisions) !== JSON.stringify(settings.skillDecisions);
            existing.settings = settings;
            if (decisionsChanged) {
               notify();
            }
         }
      },

      /**
       * Find the earliest-registered healthy endpoint of a kind.
       * @param {EndpointKind} kind - The endpoint kind.
       * @param {{ dom?: boolean }} [options] - `dom: true` skips endpoints that cannot run DOM scripts.
       * @returns {Endpoint | undefined} The endpoint, or undefined when no healthy matching endpoint is registered.
       */
      firstOfKind(kind: EndpointKind, options: { dom?: boolean } = {}): Endpoint | undefined {
         return [...endpoints.values()].find(
            (endpoint) =>
               endpoint.kind === kind && endpoint.health === 'healthy' && (options.dom !== true || endpoint.dom),
         );
      },

      /**
       * Replace a registered endpoint's tools.
       * @param {string} socketId - The socket id; an unregistered socket is ignored.
       * @param {RegistryTool[]} tools - The new tools, already sanitized.
       * @returns {void}
       */
      setTools(socketId: string, tools: RegistryTool[]): void {
         const existing: Endpoint | undefined = endpoints.get(socketId);
         if (existing) {
            existing.tools = tools;
            notify();
         }
      },

      /**
       * Replace a registered endpoint's skills and mark them pushed.
       * @param {string} socketId - The socket id; an unregistered socket is ignored.
       * @param {RegistrySkill[]} skills - The new skills, already sanitized.
       * @returns {void}
       */
      setSkills(socketId: string, skills: RegistrySkill[]): void {
         const existing: Endpoint | undefined = endpoints.get(socketId);
         if (existing) {
            existing.skills = skills;
            existing.skillsPushed = true;
            notify();
         }
      },

      /**
       * Subscribe to endpoint-set, health, tool, skill, `allowedPluginModules` and `skillDecisions` changes.
       * @param {() => void} listener - Called synchronously after each change; must not throw.
       * @returns {() => void} The function that removes the listener.
       */
      subscribe(listener: () => void): () => void {
         listeners.add(listener);
         return () => {
            listeners.delete(listener);
         };
      },
   };
}

/**
 * Validate a `bridge:identify` payload: the current protocol version, well-formed fields within the size limits
 * (`userId` at most 64 bytes, `userName` at most 128 bytes), and a GM user. The optional `gateState` and `settings`
 * are sanitized, never refused: an absent or invalid value yields the all-closed snapshot or the default settings.
 * @param {unknown} payload - The payload received from the socket.
 * @returns {IdentifyResult} The identity to register, or the refusal (PROTOCOL_MISMATCH for a wrong version, a
 *          malformed field or an over-long field, NOT_GM for a non-GM user).
 */
export function validateIdentify(payload: unknown): IdentifyResult {
   const mismatch: IdentifyResult = {
      ok: false,
      error: {
         code: PROTOCOL_MISMATCH,
         message:
            `Wiretap bridge protocol ${PROTOCOL_VERSION} required: ` +
            'reload Foundry to load the current Wiretap client.',
      },
   };
   if (typeof payload !== 'object' || payload === null) {
      return mismatch;
   }
   // The untrusted payload viewed as a field map; each field is type-checked before use.
   const fields: Record<string, unknown> = payload as Record<string, unknown>;
   if (
      fields.protocolVersion !== PROTOCOL_VERSION ||
      typeof fields.userId !== 'string' ||
      typeof fields.userName !== 'string' ||
      typeof fields.isGM !== 'boolean' ||
      typeof fields.kind !== 'string' ||
      !ENDPOINT_KINDS.includes(fields.kind) ||
      typeof fields.dom !== 'boolean'
   ) {
      return mismatch;
   }
   if (
      Buffer.byteLength(fields.userId, 'utf8') > MAX_USER_ID_BYTES ||
      Buffer.byteLength(fields.userName, 'utf8') > MAX_USER_NAME_BYTES
   ) {
      return {
         ok: false,
         error: {
            code: PROTOCOL_MISMATCH,
            message:
               `Identify userId is limited to ${MAX_USER_ID_BYTES} bytes ` +
               `and userName to ${MAX_USER_NAME_BYTES}.`,
         },
      };
   }
   if (!fields.isGM) {
      return {
         ok: false,
         error: {
            code: NOT_GM,
            message: 'Only a GM client may register as a bridge endpoint.',
         },
      };
   }
   return {
      ok: true,
      identity: {
         userId: fields.userId,
         userName: fields.userName,
         kind: fields.kind as EndpointKind,
         dom: fields.dom,
         gateState: sanitizeGateState(fields.gateState),
         settings: sanitizeBridgeSettings(fields.settings),
      },
   };
}

/**
 * Normalize a client op ack that did not succeed into a BridgeError: `OP_FAILED` when the client gave no valid code or
 * a reserved protocol code, the message bounded to 512 bytes, at most 10 failures (each path and message bounded),
 * `failureCount` carrying the true total, and `written` naming the documents the call had already written.
 * @param {unknown} ack - The raw ack from the client.
 * @returns {BridgeError} The normalized error.
 */
export function normalizeAckError(ack: unknown): BridgeError {
   const raw: unknown = (ack as { error?: unknown } | undefined)?.error;
   const error: Record<string, unknown> =
      typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : { message: raw };
   // The error without the written documents.
   const normalized: BridgeError = normalizeFailure(error);
   // The documents the client says were written.
   const written: WrittenDocuments | undefined = readWritten(error);
   if (written !== undefined) {
      normalized.written = written;
   }
   return normalized;
}

/**
 * Read the documents an ack error says the call had already written: the strings of its list, at most
 * `WRITE_LOG_UUIDS_MAX`, and the reported count when it is an integer larger than the list.
 * @param {Record<string, unknown>} error - The error object of the ack.
 * @returns {WrittenDocuments | undefined} The documents, or undefined when the error names none.
 */
function readWritten(error: Record<string, unknown>): WrittenDocuments | undefined {
   const sent: unknown = error[WRITTEN_UUIDS_KEY];
   if (!Array.isArray(sent)) {
      return undefined;
   }
   const uuids: string[] = sent
      .filter((entry): entry is string => typeof entry === 'string')
      .slice(0, WRITE_LOG_UUIDS_MAX);
   const reported: unknown = error.writtenCount;
   return {
      uuids,
      count:
         typeof reported === 'number' && Number.isInteger(reported) && reported > uuids.length
            ? reported
            : uuids.length,
   };
}

/**
 * Normalize the code, message and failures of an ack error (see `normalizeAckError`).
 * @param {Record<string, unknown>} error - The error object of the ack.
 * @returns {BridgeError} The normalized error, without the written documents.
 */
function normalizeFailure(error: Record<string, unknown>): BridgeError {
   const code: string =
      typeof error.code === 'string' && CLIENT_CODE_PATTERN.test(error.code) && !RESERVED_CODES.has(error.code)
         ? error.code
         : OP_FAILED;
   const text: string =
      typeof error.message === 'string' && error.message.length > 0 ? error.message : 'Foundry operation failed.';
   const message: string = truncateUtf8(text, MAX_MESSAGE_BYTES);
   if (!Array.isArray(error.failures)) {
      return new BridgeError(code, message);
   }
   const sent: unknown[] = error.failures;
   const failures: BridgeFailure[] = sent
      .filter(
         (entry): entry is BridgeFailure =>
            typeof entry === 'object' &&
            entry !== null &&
            typeof (entry as BridgeFailure).path === 'string' &&
            typeof (entry as BridgeFailure).message === 'string',
      )
      .slice(0, MAX_FAILURES)
      .map((entry) => ({
         path: truncateUtf8(entry.path, MAX_MESSAGE_BYTES),
         message: truncateUtf8(entry.message, MAX_MESSAGE_BYTES),
      }));
   const reported: unknown = error.failureCount;
   const failureCount: number =
      typeof reported === 'number' && Number.isInteger(reported) && reported > sent.length ? reported : sent.length;
   return new BridgeError(code, message, failures, failureCount);
}

/**
 * Format a BridgeError as MCP tool-result text within 512 bytes: `<code>: <message>`, then as many `path: message`
 * failure lines (one per line) as fit, then ` (+N more)` counting every failure not shown.
 * @param {BridgeError} error - The error.
 * @returns {string} The text, at most 512 bytes of UTF-8.
 */
export function formatBridgeError(error: BridgeError): string {
   const failures: BridgeFailure[] = error.failures ?? [];
   // The true failure total, including failures the client reported but the error does not carry.
   const total: number = Math.max(error.failureCount ?? 0, failures.length);
   // Builds the ` (+N more)` suffix for `hidden` failures that are not shown (empty when none).
   const suffixFor = (hidden: number): string => (hidden > 0 ? ` (+${hidden} more)` : '');
   // The mandatory first line.
   const base: string = `${error.code}: ${error.message}`;
   // The text built so far.
   let text: string = base;
   // The number of failure lines already added.
   let shown: number = 0;
   for (const failure of failures) {
      const candidate: string = `${text}\n${failure.path}: ${failure.message}`;
      if (Buffer.byteLength(candidate + suffixFor(total - shown - 1), 'utf8') > MAX_ERROR_TEXT_BYTES) {
         break;
      }
      text = candidate;
      shown++;
   }
   const suffix: string = suffixFor(total - shown);
   if (Buffer.byteLength(text + suffix, 'utf8') > MAX_ERROR_TEXT_BYTES) {
      // Only reachable when no failure line was added and the message itself overflows the budget.
      return truncateUtf8(base, MAX_ERROR_TEXT_BYTES - Buffer.byteLength(suffix, 'utf8')) + suffix;
   }
   return text + suffix;
}

/**
 * Build the NO_ENDPOINT error for a request.
 * @param {EndpointKind} [kind] - The restricted kind when the call carried an `endpoint` override.
 * @param {boolean} [dom] - Whether the call needs a DOM-capable endpoint; the message then names the DOM requirement
 *        and either both kinds (an unrestricted call) or the restricted kind.
 * @returns {BridgeError} The error, its message bounded to 256 bytes.
 */
export function noEndpoint(kind?: EndpointKind, dom: boolean = false): BridgeError {
   if (dom) {
      if (kind === undefined) {
         return new BridgeError(
            NO_ENDPOINT,
            truncateUtf8(
               'No DOM-capable GM endpoint is connected: enable an agent, or open a GM tab in Foundry with Wiretap '
                  + 'enabled.',
               MAX_NO_ENDPOINT_BYTES,
            ),
         );
      }
      return new BridgeError(
         NO_ENDPOINT,
         truncateUtf8(
            `No DOM-capable '${kind}' GM endpoint is connected: ${
               kind === 'agent'
                  ? 'enable an agent, or restrict this session to a human tab with ?endpoint=human'
                  : 'open a GM tab in Foundry with Wiretap enabled'
            }.`,
            MAX_NO_ENDPOINT_BYTES,
         ),
      );
   }
   const message: string =
      kind === undefined
         ? 'No Foundry GM endpoint is connected: open a GM tab in Foundry with Wiretap enabled, or enable an agent.'
         : `No '${kind}' GM endpoint is connected: ${
              kind === 'agent' ? 'enable an agent' : 'open a GM tab in Foundry with Wiretap enabled'
           }.`;
   return new BridgeError(NO_ENDPOINT, truncateUtf8(message, MAX_NO_ENDPOINT_BYTES));
}

/**
 * Build the ENDPOINT_UNAVAILABLE error for a request whose eligible endpoints are all unresponsive.
 * @param {EndpointKind} [kind] - The restricted kind when the call carried an `endpoint` override.
 * @returns {BridgeError} The error, its message bounded to 256 bytes.
 */
function endpointUnavailable(kind?: EndpointKind): BridgeError {
   const message: string = `Every ${
      kind === undefined ? 'connected' : `'${kind}'`
   } Foundry endpoint is unresponsive: reload the stuck Foundry tab or connect another endpoint.`;
   return new BridgeError(ENDPOINT_UNAVAILABLE, truncateUtf8(message, MAX_UNAVAILABLE_BYTES));
}

/**
 * Build the key of a pending approval. A NUL separates the parts: neither a Socket.IO id nor a router requestId holds
 * one, so two different pairs never share a key.
 * @param {string} socketId - The socket the call was sent to.
 * @param {string} requestId - The call's requestId.
 * @returns {string} The key.
 */
function approvalKey(socketId: string, requestId: string): string {
   return `${socketId}\u0000${requestId}`;
}

/**
 * Create the router over a registry. It picks the endpoint (default: `ROUTE_ORDER`; an `endpoint` option restricts
 * the choice to that kind with no fallback), sends the invocation through the injected transport and converts the
 * outcome into a result or a BridgeError. An ack timeout makes the router ping that endpoint: an acked ping leaves it
 * healthy (the operation was slow); a failed ping marks it unresponsive, so routing skips it, and probes it every
 * `PROBE_INTERVAL_MS` until a ping is acked. A call is sent once and never retried on another endpoint.
 * @param {EndpointRegistry} registry - The endpoint registry.
 * @param {RouterDeps} deps - The transport, ping, timers, logger and request-id source.
 * @returns {Router} The router.
 */
export function createRouter(registry: EndpointRegistry, deps: RouterDeps): Router {
   const newRequestId: () => string = deps.newRequestId ?? randomUUID;
   // The timers that schedule probes.
   const timers: RouterTimers = deps.timers ?? DEFAULT_TIMERS;
   // The sink of endpoint-health log lines.
   const logHealth: (line: string) => void = deps.logHealth ?? deps.log;
   // Interval handles of the running probes, keyed by socket id (at most one per endpoint).
   const probes: Map<string, unknown> = new Map();
   // Timeout checks in flight, keyed by socket id, so concurrent timeouts on one endpoint share one ping.
   const checks: Map<string, Promise<void>> = new Map();
   // Socket ids with a probe ping in flight; a tick skips an endpoint that is in this set.
   const probing: Set<string> = new Set();
   // Set by `dispose`; no probe starts afterwards.
   let disposed: boolean = false;
   // The pending approvals of the sent calls that carry an `ask`, keyed by `approvalKey`, each with the controller
   // that aborts its signal.
   const approvals: Map<string, { pending: PendingApproval; controller: AbortController }> = new Map();

   /**
    * Ping an endpoint.
    * @param {string} socketId - The endpoint's socket id.
    * @returns {Promise<boolean>} True when the ping was acked, false on any ping failure (logged).
    */
   async function ping(socketId: string): Promise<boolean> {
      try {
         await deps.ping(socketId);
         return true;
      } catch (cause) {
         logHealth(
            `Wiretap sidecar | ping to ${socketId} failed: ${cause instanceof Error ? cause.message : String(cause)}`,
         );
         return false;
      }
   }

   /**
    * Stop an endpoint's probe, if it has one.
    * @param {string} socketId - The endpoint's socket id.
    * @returns {void}
    */
   function stopProbe(socketId: string): void {
      if (probes.has(socketId)) {
         timers.clearInterval(probes.get(socketId));
         probes.delete(socketId);
      }
   }

   /**
    * Run one probe tick: ping an unresponsive endpoint and restore it when the ping is acked. A tick for an endpoint
    * that is gone or healthy again stops the probe; a tick while the previous ping is in flight does nothing.
    * @param {string} socketId - The endpoint's socket id.
    * @returns {Promise<void>} Resolves when the tick finished.
    */
   async function tick(socketId: string): Promise<void> {
      if (probing.has(socketId)) {
         return;
      }
      if (registry.get(socketId)?.health !== 'unresponsive') {
         stopProbe(socketId);
         return;
      }
      probing.add(socketId);
      try {
         if ((await ping(socketId)) && registry.get(socketId)) {
            registry.setHealth(socketId, 'healthy');
            stopProbe(socketId);
            logHealth(`Wiretap sidecar | endpoint ${socketId} responded to a probe and is healthy again`);
         }
      } finally {
         probing.delete(socketId);
      }
   }

   /**
    * Ping an endpoint whose invocation timed out: mark it unresponsive and start its probe when the ping fails.
    * @param {string} socketId - The endpoint's socket id.
    * @returns {Promise<void>} Resolves when the check finished; never rejects.
    */
   async function checkAfterTimeout(socketId: string): Promise<void> {
      if (disposed || registry.get(socketId)?.health !== 'healthy') {
         return;
      }
      if (await ping(socketId)) {
         logHealth(`Wiretap sidecar | endpoint ${socketId} answered a ping after a timeout: the operation was slow`);
         return;
      }
      if (disposed || !registry.get(socketId)) {
         return;
      }
      registry.setHealth(socketId, 'unresponsive');
      if (!probes.has(socketId)) {
         probes.set(
            socketId,
            timers.setInterval(() => {
               void tick(socketId);
            }, PROBE_INTERVAL_MS),
         );
      }
      logHealth(`Wiretap sidecar | endpoint ${socketId} is unresponsive; probing every ${PROBE_INTERVAL_MS} ms`);
   }

   /**
    * Run the timeout check of an endpoint, sharing one in-flight check between concurrent timeouts.
    * @param {string} socketId - The endpoint's socket id.
    * @returns {Promise<void>} Resolves when the check finished.
    */
   function check(socketId: string): Promise<void> {
      let running: Promise<void> | undefined = checks.get(socketId);
      if (!running) {
         running = checkAfterTimeout(socketId).finally(() => {
            checks.delete(socketId);
         });
         checks.set(socketId, running);
      }
      return running;
   }

   // Single-pick design: `invoke` picks exactly one endpoint here and uses that same object for the gate check,
   // `prepare` and the send, with no await in between, so no endpoint change can split them. `gateState` and
   // `snapshot` reuse the pick for display and preparation only.
   /**
    * Choose the endpoint a call with these options would reach: the first healthy endpoint of the first eligible
    * kind. A call that needs the DOM considers only DOM-capable endpoints, in `DOM_ROUTE_ORDER` unless restricted.
    * @param {InvokeOptions} options - `endpoint` restricts the choice to one kind with no fallback.
    * @param {boolean} [dom] - Whether the call needs a DOM-capable endpoint (default: `options.dom === true`).
    * @returns {{ endpoint: Endpoint | undefined, kinds: readonly EndpointKind[] }} The endpoint (undefined when none
    *          is healthy) and the eligible kinds.
    */
   function pick(
      options: InvokeOptions,
      dom: boolean = options.dom === true,
   ): { endpoint: Endpoint | undefined; kinds: readonly EndpointKind[] } {
      // The kinds to try: the restricted kind alone, else the route order of this kind of call.
      const kinds: readonly EndpointKind[] =
         options.endpoint === undefined ? (dom ? DOM_ROUTE_ORDER : ROUTE_ORDER) : [options.endpoint];
      let endpoint: Endpoint | undefined;
      for (const kind of kinds) {
         endpoint = registry.firstOfKind(kind, { dom });
         if (endpoint) {
            break;
         }
      }
      return { endpoint, kinds };
   }

   /**
    * Pick one endpoint, judge the gates on it and run an operation there. With `listed`, the operation is a registry
    * tool call: the tool is looked up by `listed.name` on the picked endpoint and that endpoint's own declaration
    * supplies the gates (a plugin tool's module gate, then its declared gate), so a tool listed from one endpoint never
    * borrows the declaration of another.
    * @param {string} op - The operation name.
    * @param {object} params - The operation parameters.
    * @param {InvokeOptions} options - `endpoint` restricts the kind; `requireGate` is the gate of a plain call;
    *        `prepare` and `onSent` run around the send; `connection` is sent with the call; `signal` cancels it.
    * @param {number} waitMs - How long to wait for the endpoint's reply, in milliseconds.
    * @param {RegistryTool} [listed] - The listed tool of a registry tool call.
    * @returns {Promise<{ result: unknown, tool?: RegistryTool, images: AckImage[], kind: EndpointKind }>} The
    *          result, the picked endpoint's declaration of the tool for a registry tool call, the images the client
    *          acked and the kind of the endpoint that ran the call.
    */
   async function dispatch(
      op: string,
      params: object,
      options: InvokeOptions,
      waitMs: number,
      listed?: RegistryTool,
   ): Promise<{ result: unknown; tool?: RegistryTool; images: AckImage[]; kind: EndpointKind }> {
      // Whether the call needs the DOM: a registry tool call for a script that requires it, or a plain call that sets
      // `dom`.
      const dom: boolean = listed?.requires === 'dom' || options.dom === true;
      const { endpoint, kinds } = pick(options, dom);
      if (!endpoint) {
         // No healthy matching endpoint of an eligible kind: unresponsive ones that are still connected and could have
         // served the call make it UNAVAILABLE.
         const stuck: boolean = registry
            .list()
            .some((candidate) => kinds.includes(candidate.kind) && (!dom || candidate.dom));
         throw stuck ? endpointUnavailable(options.endpoint) : noEndpoint(options.endpoint, dom);
      }
      // The gates to judge, in order: the picked endpoint's own declaration of the tool for a registry tool call, else
      // the plain call's `requireGate`.
      let requiredGates: RequiredGate[] = options.requireGate === undefined ? [] : [options.requireGate];
      // The picked endpoint's declaration of the listed tool.
      let declared: RegistryTool | undefined;
      if (listed) {
         declared = endpoint.tools.find((tool) => tool.name === listed.name);
         if (!declared) {
            throw new BridgeError(TOOL_GONE, 'The Foundry endpoint no longer registers this tool.');
         }
         if (!sameGates(declared.gates, listed.gates)) {
            deps.log(`Wiretap sidecar | invoke ${op} denied: the endpoint declares different gates for the tool`);
            throw new BridgeError(
               GATE_DENIED,
               'The endpoint declares different gates for this tool than the ones listed; list the tools again.',
            );
         }
         if (
            declared.requires !== listed.requires ||
            declared.mutates !== listed.mutates ||
            declared.destructive !== listed.destructive
         ) {
            // The caller routed on the listed requirements and told the client the listed read-only and destructive
            // hints.
            throw new BridgeError(
               TOOL_GONE,
               'The endpoint now declares different requirements for this tool; list the tools again.',
            );
         }
         if (declared.schemaSignature !== listed.schemaSignature) {
            // The caller validated the arguments against the listed schema, which this endpoint no longer declares.
            throw new BridgeError(
               TOOL_GONE,
               'The endpoint now declares different arguments for this tool; list the tools again.',
            );
         }
         requiredGates = declared.gates;
      }
      for (const required of requiredGates) {
         // Each gate is judged on the snapshot of the endpoint picked above; the first denial is thrown before any
         // send.
         // The denial of the gate on the picked endpoint's snapshot, or null when it is open.
         const denial: ReturnType<typeof gateDenial> = gateDenial(endpoint.gateState, required.gate, required.moduleId);
         if (denial) {
            deps.log(`Wiretap sidecar | invoke ${op} denied by gate ${denial.code}`);
            throw new BridgeError(GATE_DENIED, truncateUtf8(denial.message, MAX_GATE_DENIAL_BYTES));
         }
      }
      if (options.signal?.aborted === true) {
         // A call the agent cancelled before the send is never sent, so it cannot write anything at the client.
         deps.log(`Wiretap sidecar | invoke ${op} not sent: its MCP request was already cancelled`);
         throw new BridgeError(OP_FAILED, 'The MCP request was cancelled before the call was sent; nothing was sent.');
      }
      const requestId: string = newRequestId();
      // The parameters sent: the object `prepare` returned, else the caller's own.
      const sentParams: object = options.prepare?.(endpoint, requestId) ?? params;
      deps.log(
         `Wiretap sidecar | invoke ${op} requestId=${requestId} -> ${endpoint.kind} endpoint ${endpoint.socketId}`,
      );
      let ack: unknown;
      // Whether the endpoint was already told to cancel this invocation.
      let cancelled: boolean = false;
      // Aborts the signal of this call's pending approval; undefined for a call without `ask`.
      let approvalController: AbortController | undefined;
      // The key of this call's pending approval.
      const pendingKey: string = approvalKey(endpoint.socketId, requestId);
      /**
       * Tell the endpoint to cancel the invocation, once, and end any approval question it has open.
       * @returns {void}
       */
      const cancelOnce = (): void => {
         approvalController?.abort();
         if (!cancelled) {
            cancelled = true;
            deps.cancel(endpoint.socketId, requestId);
         }
      };
      try {
         if (options.ask !== undefined) {
            // Made here, inside the try whose finally drops it, so no failure before the send can leave it behind.
            approvalController = new AbortController();
            approvals.set(pendingKey, {
               pending: {
                  connection: options.connection,
                  ask: options.ask,
                  signal: approvalController.signal,
               },
               controller: approvalController,
            });
         }
         // The pending reply, awaited only after `onSent` ran.
         const replied: Promise<unknown> = deps.send(
            endpoint.socketId,
            {
               op,
               params: sentParams,
               requestId,
               ...(options.connection === undefined ? {} : { connection: options.connection }),
            },
            waitMs,
         );
         options.onSent?.();
         // The signal was checked before the send and nothing between can abort it, so a listener covers every
         // later cancel.
         options.signal?.addEventListener('abort', cancelOnce, { once: true });
         ack = await replied;
      } catch (cause) {
         if (cause instanceof EndpointTimeoutError) {
            deps.log(`Wiretap sidecar | invoke ${op} requestId=${requestId} timed out`);
            // The agent is told the call failed, so the client must stop it: a write approved later would land after
            // that answer.
            cancelOnce();
            // The health check finishes before the error is thrown, so the next call already sees its outcome.
            await check(endpoint.socketId);
            throw new BridgeError(ENDPOINT_TIMEOUT, timeoutMessage(waitMs));
         }
         // Every non-timeout transport failure (a disconnect, a missing socket, a failed write) is a gone endpoint.
         deps.log(
            `Wiretap sidecar | invoke ${op} requestId=${requestId} endpoint gone: ${
               cause instanceof Error ? cause.message : String(cause)
            }`,
         );
         throw new BridgeError(ENDPOINT_GONE, 'The Foundry endpoint disconnected before it answered.');
      } finally {
         options.signal?.removeEventListener('abort', cancelOnce);
         if (approvalController !== undefined) {
            // The reply settled: a question still open for this call can no longer change its outcome.
            approvals.delete(pendingKey);
            approvalController.abort();
         }
      }
      if ((ack as { ok?: unknown } | undefined)?.ok === true) {
         // The images beside the result, or the refusal of a malformed field.
         const read: ReturnType<typeof readAckImages> = readAckImages((ack as { images?: unknown }).images);
         if (!read.ok) {
            deps.log(`Wiretap sidecar | invoke ${op} requestId=${requestId} failed: malformed images`);
            throw new BridgeError(OP_FAILED, read.message);
         }
         return {
            result: (ack as { result?: unknown }).result,
            tool: declared,
            images: read.images,
            kind: endpoint.kind,
         };
      }
      const error: BridgeError = normalizeAckError(ack);
      deps.log(`Wiretap sidecar | invoke ${op} requestId=${requestId} failed: ${error.code}`);
      throw error;
   }

   return {
      /**
       * Copy the gate snapshot of the endpoint a call with the same options would reach now. For display and
       * diagnostics only: it is not an enforcement point, since a later `invoke` picks its endpoint again. Use
       * `requireGate`.
       * @param {InvokeOptions} [options] - `endpoint` restricts the choice to one kind with no fallback.
       * @returns {GateState} A fresh copy of the snapshot; every gate closed when no healthy endpoint is eligible.
       */
      gateState(options: InvokeOptions = {}): GateState {
         const { endpoint } = pick(options);
         return endpoint ? sanitizeGateState(endpoint.gateState) : closedGateState();
      },

      /**
       * Copy the routing state of the endpoint a plain `invoke` with the same options would pick now. Not a gate
       * check: a later `invoke` picks its endpoint again.
       * @param {InvokeOptions} [options] - `endpoint` restricts the choice to one kind with no fallback; `dom` asks for
       *        a DOM-capable endpoint.
       * @returns {EndpointSnapshot | undefined} Copies of the endpoint's socket id, gate snapshot, settings and
       *          pushed-skills mark; undefined when no healthy endpoint is eligible.
       */
      snapshot(options: InvokeOptions = {}): EndpointSnapshot | undefined {
         const { endpoint } = pick(options);
         if (!endpoint) {
            return undefined;
         }
         return {
            socketId: endpoint.socketId,
            gateState: sanitizeGateState(endpoint.gateState),
            settings: { ...endpoint.settings },
            skillsPushed: endpoint.skillsPushed,
         };
      },

      /**
       * Copy the tool list of the endpoint a call with the same options would reach now, leaving out every plugin tool
       * whose module that endpoint's snapshot does not allow. A listing aid only: a later `invoke` picks its endpoint
       * again and judges the gates there. The snapshot is sanitized once and its module list put in a Set, so a listing
       * costs time linear in the tools plus the list length.
       * @param {InvokeOptions} [options] - `endpoint` restricts the choice to one kind with no fallback.
       * @returns {RegistryTool[]} A copy of the endpoint's listable tools; empty when no healthy endpoint is eligible.
       */
      tools(options: InvokeOptions = {}): RegistryTool[] {
         const { endpoint } = pick(options);
         if (!endpoint) {
            return [];
         }
         // The module ids the endpoint's sanitized snapshot allows, matched exactly.
         const allowed: Set<string> = new Set(sanitizeGateState(endpoint.gateState).allowedPluginModules);
         return endpoint.tools.filter((tool) => {
            return tool.gates.every((required) => {
               return required.gate !== 'allowedPluginModules' || allowed.has(required.moduleId as string);
            });
         });
      },

      /**
       * Copy the skill list of the endpoint a call with the same options would reach now, leaving out every plugin
       * skill whose module that endpoint's snapshot does not allow, and every held skill: a plugin skill with powers
       * whose name and sha256 that endpoint's skill decisions do not hold with `allow` (a block, an allow for another
       * hash and no entry all hold it). A skill with no `moduleId` is shipped and never held. A listing aid only: the
       * readers list again at their own time. The allowed modules and the allowed versions are each put in a Set, so a
       * listing costs time linear in the skills plus the two list lengths.
       * @param {InvokeOptions} [options] - `endpoint` restricts the choice to one kind with no fallback.
       * @returns {RegistrySkill[]} A copy of the endpoint's listable skills; empty when no healthy endpoint is
       *          eligible.
       */
      skills(options: InvokeOptions = {}): RegistrySkill[] {
         const { endpoint } = pick(options);
         if (!endpoint) {
            return [];
         }
         // The module ids the endpoint's sanitized snapshot allows, matched exactly.
         const allowed: Set<string> = new Set(sanitizeGateState(endpoint.gateState).allowedPluginModules);
         // The allowed skill versions, each the skill name and its sha256 joined by a NUL character, which neither
         // holds.
         const allowedVersions: Set<string> = new Set(
            endpoint.settings.skillDecisions
               .filter((entry) => entry.decision === 'allow')
               .map((entry) => `${entry.name}\u0000${entry.sha256}`),
         );
         return endpoint.skills.filter((skill) => {
            if (skill.moduleId === undefined) {
               return true;
            }
            if (!allowed.has(skill.moduleId)) {
               return false;
            }
            return skill.powers.length === 0 || allowedVersions.has(`${skill.name}\u0000${skill.sha256}`);
         });
      },

      /**
       * Run an operation on a chosen endpoint.
       * @param {string} op - The operation name.
       * @param {object} params - The operation parameters.
       * @param {InvokeOptions} [options] - `endpoint` restricts the choice to one kind with no fallback; `requireGate`
       *        makes the picked endpoint's own snapshot decide whether the call is sent at all; `replyWaitMs` sets the
       *        reply wait; `prepare` may replace the params and `onSent` runs once they are handed to the transport;
       *        `connection` is sent with the call and `signal` cancels it at the endpoint.
       * @returns {Promise<unknown>} The operation result; rejects with a BridgeError (NO_ENDPOINT,
       *          ENDPOINT_UNAVAILABLE, GATE_DENIED, ENDPOINT_GONE, ENDPOINT_TIMEOUT, or the normalized client
       *          failure), or with the error a `prepare` threw.
       */
      async invoke(op: string, params: object, options: InvokeOptions = {}): Promise<unknown> {
         return (await dispatch(op, params, options, options.replyWaitMs ?? DEFAULT_REPLY_WAIT_MS)).result;
      },

      /**
       * Send an operation to the endpoint it routes to, as `invoke` does, keeping the images the client acked.
       * @param {string} op - The operation name.
       * @param {object} params - The operation parameters.
       * @param {InvokeOptions} [options] - The same options as `invoke`.
       * @returns {Promise<{ result: unknown, images: AckImage[], kind: EndpointKind }>} The operation result, the
       *          acked images (none when the client acked none) and the kind of the endpoint that ran it; rejects as
       *          `invoke` does, and with OP_FAILED for a malformed images ack.
       */
      async invokeWithImages(
         op: string,
         params: object,
         options: InvokeOptions = {},
      ): Promise<{ result: unknown; images: AckImage[]; kind: EndpointKind }> {
         // The outcome of the dispatch.
         const outcome: Awaited<ReturnType<typeof dispatch>> = await dispatch(
            op,
            params,
            options,
            options.replyWaitMs ?? DEFAULT_REPLY_WAIT_MS,
         );
         return {
            result: outcome.result,
            images: outcome.images,
            kind: outcome.kind,
         };
      },

      /**
       * Run a registry tool on the picked endpoint, resolving the tool by name on that endpoint.
       * @param {string} name - The tool name.
       * @param {Record<string, unknown>} args - The validated tool arguments.
       * @param {ToolInvokeOptions} options - `endpoint` restricts the kind; `listed` is the listed definition;
       *        `connection` and `signal` are the MCP session key and the request's abort signal.
       * @returns {Promise<{ result: unknown, tool: RegistryTool, images: AckImage[], kind: EndpointKind }>} The
       *          result, the picked endpoint's declaration of the tool, the images the client acked and the kind of
       *          the endpoint that ran it; rejects as `invoke` does, plus TOOL_GONE and the GATE_DENIED of a changed
       *          declaration.
       */
      async invokeTool(
         name: string,
         args: Record<string, unknown>,
         options: ToolInvokeOptions,
      ): Promise<{ result: unknown; tool: RegistryTool; images: AckImage[]; kind: EndpointKind }> {
         // The result, the declaration of the tool on the endpoint that ran it and that endpoint's kind.
         const outcome: Awaited<ReturnType<typeof dispatch>> = await dispatch(
            OP_CALL_TOOL,
            {
               name,
               arguments: args,
            },
            {
               endpoint: options.endpoint,
               connection: options.connection,
               signal: options.signal,
               ask: options.ask,
            },
            toolReplyWaitMs(options.listed, args),
            options.listed,
         );
         return {
            result: outcome.result,
            tool: outcome.tool as RegistryTool,
            images: outcome.images,
            kind: outcome.kind,
         };
      },

      /**
       * Stop probing a socket's endpoint (its socket disconnected).
       * @param {string} socketId - The socket id.
       * @returns {void}
       */
      forget(socketId: string): void {
         stopProbe(socketId);
      },

      /**
       * Find the pending approval of a call sent to a socket.
       * @param {string} socketId - The socket the call was sent to.
       * @param {string} requestId - The call's requestId.
       * @returns {PendingApproval | undefined} The pending approval, or undefined when that socket has no call under
       *          that requestId that carries an `ask` and still awaits its reply.
       */
      pendingApproval(socketId: string, requestId: string): PendingApproval | undefined {
         return approvals.get(approvalKey(socketId, requestId))?.pending;
      },

      /**
       * Stop every probe and abort and drop every pending approval; no probe starts afterwards.
       * @returns {void}
       */
      dispose(): void {
         disposed = true;
         for (const socketId of [...probes.keys()]) {
            stopProbe(socketId);
         }
         for (const { controller } of approvals.values()) {
            controller.abort();
         }
         approvals.clear();
      },
   };
}
