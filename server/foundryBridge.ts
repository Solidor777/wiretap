import type { Socket } from 'socket.io';
import {
   BRIDGE_APPROVAL_ASK,
   BRIDGE_BACKUP_PIECE,
   BRIDGE_CANCEL,
   BRIDGE_GATE_STATE,
   BRIDGE_IDENTIFY,
   BRIDGE_INVOKE,
   BRIDGE_PING,
   BRIDGE_REGISTRY,
   BRIDGE_REPLY_WAIT,
   BRIDGE_RESTORE_PIECE,
   BRIDGE_WRITE_LOG,
   NOT_GM,
   OP_FAILED,
   PIECE_REFUSED,
   REPLY_HOLD_MS,
   type BridgeApprovalAskAck,
} from '../shared/protocol.js';
import { sanitizeApprovalAsk, type ApprovalAskOutcome } from '../shared/approvalAsk.js';
import { getBudget } from '../shared/budgets.js';
import { BACKUP_PIECE_MAX_BYTES } from '../shared/backup.js';
import { defaultBridgeSettings, sanitizeBridgeSettings, type BridgeSettings } from '../shared/bridgeSettings.js';
import { closedGateState, sanitizeGateState, type GateState } from '../shared/gates.js';
import {
   BridgeError,
   CLIENT_CODE_PATTERN,
   EndpointGoneError,
   EndpointTimeoutError,
   createEndpointRegistry,
   createRouter,
   validateIdentify,
   type EndpointKind,
   type EndpointRegistry,
   type IdentifyResult,
   type InvokeOptions,
   type PendingApproval,
   type Router,
} from './endpoints.ts';
import { createLogThrottle } from './logThrottle.ts';
import { describeCause } from './logText.ts';
import type { ApprovalQuestion } from './approvalElicit.ts';
import { sanitizeRegistry, type RegistryOutcome, type RegistryTool } from './toolRegistry.ts';
import type { RegistrySkill } from './skillRegistry.ts';
import type { WriteLog, WriteLogQuery } from './writeLog.ts';

// Longest identify `userId`, in characters, that an identify refusal passes on to its listeners.
const REFUSAL_USER_ID_MAX_CHARS: number = 64;

/** One refused identify, as told to the `onIdentifyRefused` listeners. */
export interface IdentifyRefusal {
   // The payload's `userId` when it is a string of at most 64 characters.
   userId?: string;
   // The refusal code acked to the client.
   code: string;
}

// Milliseconds to wait for a Foundry client to ack a liveness ping before the endpoint counts as unresponsive: a 1 s
// ping on loopback is far above normal event-loop latency yet keeps a timed-out caller's wait to at most the call's
// reply wait (chosen by the router: 10 s, the call's `timeoutMs` + 2 s, or its `replyWaitMs`) + 1 s.
const PING_TIMEOUT_MS: number = 1_000;

// Length in milliseconds of the window that bounds refused-identify log lines.
const REFUSAL_LOG_WINDOW_MS: number = 60_000;

// Maximum refused-identify log lines inside one window, across all sockets.
const REFUSAL_LOG_LIMIT: number = 10;

// Length in milliseconds of the window that bounds refused-gate-state log lines.
const GATE_REFUSAL_LOG_WINDOW_MS: number = 60_000;

// Maximum refused-gate-state log lines inside one window, across all sockets.
const GATE_REFUSAL_LOG_LIMIT: number = 10;

// Length in milliseconds of the window that bounds refused-reply-wait log lines.
const REPLY_WAIT_REFUSAL_LOG_WINDOW_MS: number = 60_000;

// Maximum refused-reply-wait log lines inside one window, across all sockets.
const REPLY_WAIT_REFUSAL_LOG_LIMIT: number = 10;

// Length in milliseconds of the window that bounds refused-registry-socket log lines.
const REGISTRY_REFUSAL_LOG_WINDOW_MS: number = 60_000;

// Maximum refused-registry-socket log lines inside one window, across all sockets.
const REGISTRY_REFUSAL_LOG_LIMIT: number = 10;

// Length in milliseconds of the window that bounds registry tool-refusal log lines.
const REGISTRY_LINE_LOG_WINDOW_MS: number = 60_000;

// Maximum registry tool-refusal log lines inside one window, across all endpoints.
const REGISTRY_LINE_LOG_LIMIT: number = 10;

// Length in milliseconds of the window that bounds endpoint-health log lines.
const HEALTH_LOG_WINDOW_MS: number = 60_000;

// Maximum endpoint-health log lines inside one window, across all endpoints.
const HEALTH_LOG_LIMIT: number = 10;

// Length in milliseconds of the window that bounds backup-piece refusal log lines.
const PIECE_REFUSAL_LOG_WINDOW_MS: number = 60_000;

// Maximum backup-piece refusal log lines inside one window, across all sockets.
const PIECE_REFUSAL_LOG_LIMIT: number = 10;

// Length in milliseconds of the window that bounds refused-approval-question log lines.
const APPROVAL_REFUSAL_LOG_WINDOW_MS: number = 60_000;

// Maximum refused-approval-question log lines inside one window, across all sockets.
const APPROVAL_REFUSAL_LOG_LIMIT: number = 10;

// The answer to every approval question the sidecar does not put to a person.
const REFUSED_QUESTION: Readonly<BridgeApprovalAskAck> = Object.freeze({
   answer: 'deny',
   cause: 'cancelled',
});

// Longest piece `requestId`, in UTF-8 bytes; the router's requestIds are 36-character UUIDs.
const PIECE_REQUEST_ID_MAX_BYTES: number = 64;

// Largest piece `seq`, the largest 32-bit signed integer.
const PIECE_SEQ_MAX: number = 2 ** 31 - 1;

// Length of the window in which one socket may push at most `REGISTRY_PUSHES_PER_SECOND_MAX` registries, in ms.
const REGISTRY_PUSH_WINDOW_MS: number = 1000;

/** A validated backup piece handed to a sink: a data piece or the end marker of the stream. */
export interface IncomingPiece {
   seq: number;
   // The piece's bytes; present on a data piece only.
   data?: Buffer;
   // Present on the end marker only.
   end?: true;
   // The sender's piece count; present on the end marker only.
   pieces?: number;
   // The sender's byte total; present on the end marker only.
   bytes?: number;
}

/** The receiver of one invocation's backup pieces. */
export interface PieceSink {
   // Handles one piece; the bridge acks the piece when this settles, and a BridgeError it throws reaches the sender.
   piece(piece: IncomingPiece): void | Promise<void>;
   // Called once when the sending socket disconnects; the sink is then removed.
   gone(): void;
}

/** One restore piece sent to a GM client: a data piece or the end marker. */
export type OutgoingPiece =
   | { requestId: string; seq: number; data: Buffer }
   | { requestId: string; seq: number; end: true; pieces: number; bytes: number };

/** The reply timer of one emit that awaits an ack. */
interface ReplyTimer {
   // The reply wait the emit was made with, in milliseconds; a hold may reach the larger of this and `REPLY_HOLD_MS`.
   baseMs: number;
   // The pending timer, undefined only while the emit is being set up.
   handle: ReturnType<typeof setTimeout> | undefined;
   // Fails the emit with an EndpointTimeoutError and releases it.
   expire: () => void;
}

/** A registered sink and whether it is handling a piece. */
interface SinkEntry {
   sink: PieceSink;
   // True while `sink.piece` has not settled; a piece arriving then is refused.
   busy: boolean;
}

/**
 * Validate an untrusted `bridge:backupPiece` payload.
 * @param {unknown} payload - The payload received from the socket.
 * @returns {{ requestId: string, piece: IncomingPiece } | undefined} The requestId and the piece, or undefined when
 *          the payload is not a well-formed data piece or end marker.
 */
function readPiece(payload: unknown): { requestId: string; piece: IncomingPiece } | undefined {
   if (typeof payload !== 'object' || payload === null) {
      return undefined;
   }
   // The untrusted payload viewed as a field map; each field is type-checked before use.
   const fields: Record<string, unknown> = payload as Record<string, unknown>;
   // The fields of a piece, each still untrusted.
   const { requestId, seq, data, end, pieces, bytes }: Record<string, unknown> = fields;
   if (
      typeof requestId !== 'string' ||
      requestId.length === 0 ||
      Buffer.byteLength(requestId, 'utf8') > PIECE_REQUEST_ID_MAX_BYTES ||
      typeof seq !== 'number' ||
      !Number.isInteger(seq) ||
      seq < 0 ||
      seq > PIECE_SEQ_MAX
   ) {
      return undefined;
   }
   if (end === undefined) {
      if (!(data instanceof Uint8Array) || data.byteLength === 0 || data.byteLength > BACKUP_PIECE_MAX_BYTES) {
         return undefined;
      }
      return {
         requestId,
         piece: {
            seq,
            data: Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength),
         },
      };
   }
   if (
      end !== true ||
      data !== undefined ||
      typeof pieces !== 'number' ||
      !Number.isInteger(pieces) ||
      pieces < 0 ||
      typeof bytes !== 'number' ||
      !Number.isInteger(bytes) ||
      bytes < 0
   ) {
      return undefined;
   }
   return {
      requestId,
      piece: {
         seq,
         end: true,
         pieces,
         bytes,
      },
   };
}

/** The push-rate state of one socket's `bridge:registry` events. */
interface RegistryPushState {
   // When the current window began, in the bridge clock's milliseconds.
   windowStart: number;
   // Registries applied in the current window.
   applied: number;
   // The latest registry received past the limit, applied when the window ends.
   deferred?: { payload: unknown; ack: unknown };
   // The timer that applies the deferred registry.
   timer?: ReturnType<typeof setTimeout>;
}

/**
 * Read a `bridge:writeLog` payload as a write log query: an object whose `tool`, `uuid` and `cursor` are strings
 * and whose `limit` is a positive integer, each when present; other fields are left out.
 * @param {unknown} payload - The untrusted payload.
 * @returns {WriteLogQuery | null} The query, or null when the payload is not an object or a field has the wrong type.
 */
function parseWriteLogQuery(payload: unknown): WriteLogQuery | null {
   if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
      return null;
   }
   // The payload viewed as its fields.
   const fields: Record<string, unknown> = payload as Record<string, unknown>;
   // The query being built.
   const query: WriteLogQuery = {};
   for (const key of [
      'tool',
      'uuid',
      'cursor',
   ] as const) {
      if (fields[key] !== undefined) {
         if (typeof fields[key] !== 'string') {
            return null;
         }
         query[key] = fields[key];
      }
   }
   if (fields.limit !== undefined) {
      if (!Number.isInteger(fields.limit) || (fields.limit as number) < 1) {
         return null;
      }
      query.limit = fields.limit as number;
   }
   return query;
}

/** The injectable collaborators of the bridge. */
export interface FoundryBridgeOptions {
   // Receives one sidecar log line (default: `console.log`).
   log?: (line: string) => void;
   // The clock the refusal-log throttle reads, in epoch milliseconds (default: `Date.now`).
   now?: () => number;
   // The write log `bridge:writeLog` reads; absent, a read answers no entries.
   writeLog?: WriteLog;
}

/**
 * Create the Foundry bridge: the endpoint registry fed by `bridge:identify`, and the router that forwards an
 * operation to the chosen endpoint and awaits its ack. Knows nothing about which operations exist — callers pass an
 * op name and params.
 * @param {FoundryBridgeOptions} [options] - Injectable logger and clock.
 * @returns {{ handleConnection: (socket: Socket) => void, invoke: Function, invokeWithImages: Function,
 *          invokeTool: Function,
 *          gateState: Function, snapshot: Function, tools: Function, skills: Function, subscribe: Function,
 *          expectPieces: Function, sendPiece: Function, heldUntil: Function, dispose: () => void }} The bridge with a
 *          per-socket connection handler, the router's
 *          `invoke(op, params, options?)`, the router's `invokeWithImages(op, params, options?)` (the same call,
 *          answering the images the client acked too), the router's `invokeTool(name, args, { endpoint?, listed })`
 *          (a registry tool call that resolves the tool by name on the picked endpoint), the router's
 *          `gateState({ endpoint? })`
 *          (a copy of the risk-gate snapshot of the endpoint such a call would reach, every gate closed when none is
 *          eligible; never part of a tool result), the router's `snapshot({ endpoint? })` (copies of that endpoint's
 *          socket id, gate snapshot, settings and pushed-skills mark, or undefined), the router's
 *          `tools({ endpoint? })` (the registered tools of that endpoint), the router's `skills({ endpoint? })`
 *          (that endpoint's skills the module gate and its skill decisions let through), `subscribe` (listener for
 *          endpoint-set, health, tool, skill, allowed module and skill decision changes; returns its unsubscribe
 *          function), `expectPieces` (routes one socket's backup pieces of one requestId to a sink),
 *          `sendPiece` (sends one restore piece and awaits its ack), `heldUntil` (the deadline of the latest
 *          `bridge:replyWait` of a call, or undefined when none holds it), `hasEndpoint` (whether a registered
 *          endpoint of a kind and user id exists), `onIdentifyRefused` (listener for every refused identify; returns
 *          its unsubscribe function), and `dispose`, which stops every endpoint health probe and reply timer.
 */
export function createFoundryBridge(options: FoundryBridgeOptions = {}): {
   handleConnection: (socket: Socket) => void;
   invoke: (op: string, params: object, options?: InvokeOptions) => Promise<unknown>;
   invokeWithImages: Router['invokeWithImages'];
   invokeTool: Router['invokeTool'];
   gateState: (options?: InvokeOptions) => GateState;
   snapshot: Router['snapshot'];
   tools: (options?: InvokeOptions) => RegistryTool[];
   skills: (options?: InvokeOptions) => RegistrySkill[];
   subscribe: (listener: () => void) => () => void;
   expectPieces: (socketId: string, requestId: string, sink: PieceSink) => () => void;
   sendPiece: (socketId: string, piece: OutgoingPiece, timeoutMs: number) => Promise<void>;
   heldUntil: (socketId: string, requestId: string) => number | undefined;
   hasEndpoint: (kind: EndpointKind, userId: string) => boolean;
   onIdentifyRefused: (listener: (refusal: IdentifyRefusal) => void) => () => void;
   dispose: () => void;
} {
   // The sidecar log sink.
   const log: (line: string) => void = options.log ?? ((line) => console.log(line));
   // The clock read by the refusal-log throttle.
   const now: () => number = options.now ?? Date.now;
   // The listeners told about every refused identify.
   const refusalListeners: Set<(refusal: IdentifyRefusal) => void> = new Set();
   // Connected sockets keyed by socket id, so the router can emit to a registered endpoint.
   const sockets: Map<string, Socket> = new Map();
   // Rejectors of the invocations awaiting an ack, keyed by socket id, so a disconnect fails them at once.
   const pending: Map<string, Set<(reason: Error) => void>> = new Map();
   // The reply timers of the calls awaiting an ack, keyed by socket id and then by requestId; an invoke and the restore
   // pieces of one requestId wait at once, so a requestId can hold several.
   const replyTimers: Map<string, Map<string, Set<ReplyTimer>>> = new Map();
   // The deadline of the latest `bridge:replyWait` of each requestId, keyed by socket id and then by requestId; it goes
   // with the last reply timer of its requestId.
   const heldDeadlines: Map<string, Map<string, number>> = new Map();
   // Writes a refused-identify log line subject to the per-window limit, with one summary line per window.
   const logRefusal: (line: string) => void = createLogThrottle({
      log,
      now,
      limit: REFUSAL_LOG_LIMIT,
      windowMs: REFUSAL_LOG_WINDOW_MS,
      noun: 'identify refusals',
   });
   // Writes a refused-gate-state log line subject to the per-window limit, with one summary line per window.
   const logGateRefusal: (line: string) => void = createLogThrottle({
      log,
      now,
      limit: GATE_REFUSAL_LOG_LIMIT,
      windowMs: GATE_REFUSAL_LOG_WINDOW_MS,
      noun: 'gate state refusals',
   });
   // Writes a refused-reply-wait log line subject to the per-window limit, with one summary line per window.
   const logReplyWaitRefusal: (line: string) => void = createLogThrottle({
      log,
      now,
      limit: REPLY_WAIT_REFUSAL_LOG_LIMIT,
      windowMs: REPLY_WAIT_REFUSAL_LOG_WINDOW_MS,
      noun: 'reply wait refusals',
   });
   // Writes a refused-registry-socket log line subject to the per-window limit, with one summary line per window.
   const logRegistryRefusal: (line: string) => void = createLogThrottle({
      log,
      now,
      limit: REGISTRY_REFUSAL_LOG_LIMIT,
      windowMs: REGISTRY_REFUSAL_LOG_WINDOW_MS,
      noun: 'registry socket refusals',
   });
   // Writes a registry tool-refusal log line subject to the per-window limit; a hostile endpoint can send entries
   // without bound, each refused with its own reason.
   const logRegistryLine: (line: string) => void = createLogThrottle({
      log,
      now,
      limit: REGISTRY_LINE_LOG_LIMIT,
      windowMs: REGISTRY_LINE_LOG_WINDOW_MS,
      noun: 'registry refusal lines',
   });
   // Writes an endpoint-health log line subject to the per-window limit; a never-acking endpoint is probed every 5 s
   // and would otherwise log without bound.
   const logHealth: (line: string) => void = createLogThrottle({
      log,
      now,
      limit: HEALTH_LOG_LIMIT,
      windowMs: HEALTH_LOG_WINDOW_MS,
      noun: 'endpoint health lines',
   });
   // Writes a backup-piece refusal log line subject to the per-window limit; any connected socket can send pieces
   // without bound.
   const logPieceRefusal: (line: string) => void = createLogThrottle({
      log,
      now,
      limit: PIECE_REFUSAL_LOG_LIMIT,
      windowMs: PIECE_REFUSAL_LOG_WINDOW_MS,
      noun: 'backup piece refusals',
   });
   // Writes a refused-approval-question log line subject to the per-window limit; any connected socket can send
   // questions without bound.
   const logApprovalRefusal: (line: string) => void = createLogThrottle({
      log,
      now,
      limit: APPROVAL_REFUSAL_LOG_LIMIT,
      windowMs: APPROVAL_REFUSAL_LOG_WINDOW_MS,
      noun: 'approval question refusals',
   });
   // The registry of identified GM endpoints.
   const registry: EndpointRegistry = createEndpointRegistry(Date.now, log);
   // The sinks waiting for backup pieces, keyed by socket id and then by requestId.
   const sinks: Map<string, Map<string, SinkEntry>> = new Map();

   /**
    * Emit an event to a registered socket and resolve with its ack. Rejects with an EndpointGoneError when the socket
    * is missing or the write throws, and with an EndpointTimeoutError when no ack arrives within the window.
    * @param {string} socketId - The endpoint's socket id.
    * @param {string} event - The event name.
    * @param {number} timeoutMs - The ack window in milliseconds.
    * @returns {Promise<unknown>} The ack value.
    */
   function emitWithAck(socketId: string, event: string, timeoutMs: number): Promise<unknown> {
      return new Promise((resolve, reject) => {
         // The endpoint's socket, absent when it already disconnected.
         const socket: Socket | undefined = sockets.get(socketId);
         if (!socket) {
            reject(new EndpointGoneError('Endpoint socket is gone.'));
            return;
         }
         try {
            socket.timeout(timeoutMs).emit(event, (err: unknown, ack: unknown) => {
               if (err) {
                  // Socket.IO's timeout wrapper passes its timeout error as the first ack argument.
                  reject(new EndpointTimeoutError(err instanceof Error ? err.message : String(err)));
               } else {
                  resolve(ack);
               }
            });
         } catch (cause) {
            reject(new EndpointGoneError(cause instanceof Error ? cause.message : String(cause)));
         }
      });
   }

   /**
    * Remove one reply timer from its socket's table; the requestId's held deadline goes with its last timer.
    * @param {string} socketId - The endpoint's socket id.
    * @param {string} requestId - The invocation's requestId.
    * @param {ReplyTimer} timer - The timer to remove.
    * @returns {void}
    */
   function settleTimer(socketId: string, requestId: string, timer: ReplyTimer): void {
      clearTimeout(timer.handle);
      // The socket's timers by requestId.
      const byRequest: Map<string, Set<ReplyTimer>> | undefined = replyTimers.get(socketId);
      // The timers of this requestId.
      const timers: Set<ReplyTimer> | undefined = byRequest?.get(requestId);
      timers?.delete(timer);
      if (timers !== undefined && timers.size === 0) {
         byRequest?.delete(requestId);
         heldDeadlines.get(socketId)?.delete(requestId);
         if (byRequest?.size === 0) {
            replyTimers.delete(socketId);
            heldDeadlines.delete(socketId);
         }
      }
   }

   /**
    * Emit an event that carries a requestId to a registered socket and resolve with its ack. The reply wait is the
    * bridge's own timer, registered under (socket id, requestId), so a `bridge:replyWait` of the endpoint can move it.
    * Rejects with an EndpointGoneError when the socket is missing, the write throws or the socket disconnects, and with
    * an EndpointTimeoutError when no ack arrives before the timer fires.
    * @param {string} socketId - The endpoint's socket id.
    * @param {string} event - The event name.
    * @param {number} waitMs - The base reply wait in milliseconds.
    * @param {{ requestId: string }} payload - The event payload.
    * @returns {Promise<unknown>} The ack value.
    */
   function emitHeld(
      socketId: string,
      event: string,
      waitMs: number,
      payload: { requestId: string },
   ): Promise<unknown> {
      return new Promise((resolve, reject) => {
         // The endpoint's socket, absent when it already disconnected.
         const socket: Socket | undefined = sockets.get(socketId);
         if (!socket) {
            reject(new EndpointGoneError('Endpoint socket is gone.'));
            return;
         }
         // The invocation's requestId.
         const { requestId } = payload;
         // This socket's pending-invocation rejectors, so a disconnect fails the call at once.
         const waiting: Set<(reason: Error) => void> = pending.get(socketId) ?? new Set();
         pending.set(socketId, waiting);
         // The timer of this emit.
         const timer: ReplyTimer = {
            baseMs: waitMs,
            handle: undefined,
            expire: () => undefined,
         };
         /**
          * Release everything this emit registered.
          * @returns {void}
          */
         const finish = (): void => {
            waiting.delete(failed);
            settleTimer(socketId, requestId, timer);
         };
         /**
          * Fail the call because its socket went away.
          * @param {Error} reason - The failure.
          * @returns {void}
          */
         const failed = (reason: Error): void => {
            finish();
            reject(reason);
         };
         timer.expire = (): void => {
            finish();
            reject(new EndpointTimeoutError('operation has timed out'));
         };
         timer.handle = setTimeout(timer.expire, waitMs);
         // This socket's timers by requestId.
         const byRequest: Map<string, Set<ReplyTimer>> = replyTimers.get(socketId) ?? new Map();
         replyTimers.set(socketId, byRequest);
         byRequest.set(requestId, (byRequest.get(requestId) ?? new Set()).add(timer));
         waiting.add(failed);
         try {
            socket.emit(event, payload, (ack: unknown) => {
               finish();
               resolve(ack);
            });
         } catch (cause) {
            finish();
            reject(new EndpointGoneError(cause instanceof Error ? cause.message : String(cause)));
         }
      });
   }

   /**
    * Apply a `bridge:replyWait` of a registered endpoint: every reply timer of the requestId moves to now plus the
    * asked wait, at most the larger of the timer's base wait and `REPLY_HOLD_MS`.
    * @param {Socket} socket - The sending socket.
    * @param {unknown} payload - The event payload, untrusted.
    * @param {unknown} ack - The callback the client passed, if any.
    * @returns {void}
    */
   function holdReply(socket: Socket, payload: unknown, ack?: unknown): void {
      // The ack to give.
      let answer: { ok: true } | { ok: false; error: { code: string; message: string } } = { ok: true };
      // The payload viewed as the two fields it must carry.
      const asked: { requestId?: unknown; waitMs?: unknown } | null =
         typeof payload === 'object' && payload !== null ? payload : null;
      if (registry.get(socket.id) === undefined) {
         logReplyWaitRefusal(`Wiretap sidecar | refused reply wait from ${socket.id}: ${NOT_GM}`);
         answer = {
            ok: false,
            error: {
               code: NOT_GM,
               message: 'Only a registered GM endpoint may hold a reply.',
            },
         };
      } else if (
         typeof asked?.requestId !== 'string'
         || asked.requestId === ''
         || !Number.isSafeInteger(asked.waitMs)
         || (asked.waitMs as number) <= 0
      ) {
         answer = {
            ok: false,
            error: {
               code: OP_FAILED,
               message: 'replyWait needs { requestId, waitMs } with a positive integer waitMs.',
            },
         };
      } else {
         // The timers of this endpoint's calls under the requestId.
         const timers: Set<ReplyTimer> | undefined = replyTimers.get(socket.id)?.get(asked.requestId);
         if (timers === undefined || timers.size === 0) {
            answer = {
               ok: false,
               error: {
                  code: OP_FAILED,
                  message: 'No call of this endpoint waits under that requestId.',
               },
            };
         } else {
            // The latest deadline any of the timers now has.
            let latest: number = 0;
            for (const timer of timers) {
               // The wait this timer gets from now.
               const waitMs: number = Math.min(asked.waitMs as number, Math.max(timer.baseMs, REPLY_HOLD_MS));
               clearTimeout(timer.handle);
               timer.handle = setTimeout(timer.expire, waitMs);
               latest = Math.max(latest, now() + waitMs);
            }
            // The socket's held deadlines by requestId.
            const held: Map<string, number> = heldDeadlines.get(socket.id) ?? new Map();
            heldDeadlines.set(socket.id, held);
            held.set(asked.requestId, latest);
         }
      }
      if (typeof ack === 'function') {
         try {
            ack(answer);
         } catch {
            // The sender's ack callback failed; the timers are already moved, so nothing more is done.
         }
      }
   }

   // The router that picks an endpoint and runs an invocation through the socket transport.
   const router: Router = createRouter(registry, {
      log,
      logHealth,
      ping: async (socketId) => {
         await emitWithAck(socketId, BRIDGE_PING, PING_TIMEOUT_MS);
      },
      send: (socketId, payload, timeoutMs) => emitHeld(socketId, BRIDGE_INVOKE, timeoutMs, payload),
      cancel: (socketId, requestId) => {
         try {
            sockets.get(socketId)?.emit(BRIDGE_CANCEL, { requestId });
         } catch {
            // The socket cannot be written to; its disconnect fails the call, so there is nothing left to cancel.
         }
      },
   });

   /**
    * Answer an ack callback when there is one; a callback that throws is ignored, since the endpoint's state is
    * already decided.
    * @param {unknown} ack - The callback the client passed, if any.
    * @param {object} value - The ack value.
    * @returns {void}
    */
   function reply(ack: unknown, value: object): void {
      try {
         if (typeof ack === 'function') {
            ack(value);
         }
      } catch {
         // The sender's ack callback failed; nothing more can be done for it.
      }
   }

   /**
    * Apply a `bridge:registry` payload (`{ apiVersion, scripts, skills }`) to a registered endpoint and ack the outcome
    * with the accepted and refused counts of the scripts and of the skills, plus `refusals` and `skillRefusals` (the
    * first refused entries by label and reason) when there are any. A payload that is not a registry object of the
    * current api version, or one whose processing throws, clears the endpoint's tools and skills (fail closed), acks
    * OP_FAILED and writes a throttled log line naming the endpoint socket and saying its tools and skills were cleared.
    * @param {Socket} socket - The sending socket.
    * @param {unknown} payload - The untrusted payload.
    * @param {unknown} ack - The ack callback, if any.
    * @returns {void}
    */
   function applyRegistry(socket: Socket, payload: unknown, ack: unknown): void {
      if (registry.get(socket.id) === undefined) {
         logRegistryRefusal(`Wiretap sidecar | refused registry from ${socket.id}: ${NOT_GM}`);
         reply(ack, {
            ok: false,
            error: {
               code: NOT_GM,
               message: 'Only a registered GM endpoint may push a registry.',
            },
         });
         return;
      }
      try {
         const outcome: RegistryOutcome = sanitizeRegistry(payload, logRegistryLine);
         if (!outcome.ok) {
            registry.setTools(socket.id, []);
            registry.setSkills(socket.id, []);
            logRegistryLine(
               `Wiretap sidecar | registry payload from ${socket.id} refused: ${outcome.reason}; `
                  + 'its tools and skills were cleared',
            );
            reply(ack, {
               ok: false,
               error: {
                  code: OP_FAILED,
                  message: outcome.reason,
               },
            });
            return;
         }
         registry.setTools(socket.id, outcome.tools);
         registry.setSkills(socket.id, outcome.skills);
         reply(ack, {
            ok: true,
            accepted: outcome.tools.length,
            refused: outcome.refused,
            skillsAccepted: outcome.skills.length,
            skillsRefused: outcome.skillsRefused,
            ...(outcome.refusals.length === 0 ? {} : { refusals: outcome.refusals }),
            ...(outcome.skillRefusals.length === 0 ? {} : { skillRefusals: outcome.skillRefusals }),
         });
      } catch (cause) {
         registry.setTools(socket.id, []);
         registry.setSkills(socket.id, []);
         logRegistryLine(
            `Wiretap sidecar | registry from ${socket.id} failed: ${describeCause(cause)}; `
               + 'its tools and skills were cleared',
         );
         reply(ack, {
            ok: false,
            error: {
               code: OP_FAILED,
               message: 'The registry could not be applied; the endpoint has no tools or skills.',
            },
         });
      }
   }

   // The push-rate state of each socket that has pushed a registry, keyed by socket id.
   const pushStates: Map<string, RegistryPushState> = new Map();

   /**
    * Cancel a socket's deferred registry and forget its push-rate state.
    * @param {string} socketId - The socket id.
    * @returns {void}
    */
   function forgetPushState(socketId: string): void {
      const state: RegistryPushState | undefined = pushStates.get(socketId);
      if (state?.timer !== undefined) {
         clearTimeout(state.timer);
      }
      pushStates.delete(socketId);
   }

   /**
    * Answer a `bridge:writeLog` read: a socket that is not a registered GM endpoint is refused with `NOT_GM`, a
    * malformed query with `ARGS_INVALID`; otherwise the ack carries one page of the write log, newest first (no
    * entries when the sidecar keeps none). A read the file system fails is acked `OP_FAILED` and logged.
    * @param {Socket} socket - The sending socket.
    * @param {unknown} payload - The untrusted payload.
    * @param {unknown} ack - The ack callback; without one there is no one to answer.
    * @returns {Promise<void>} Resolves once acked.
    */
   async function answerWriteLog(socket: Socket, payload: unknown, ack: unknown): Promise<void> {
      if (typeof ack !== 'function') {
         return;
      }
      if (registry.get(socket.id) === undefined) {
         ack({
            ok: false,
            code: NOT_GM,
         });
         return;
      }
      // The query the payload asks for.
      const query: WriteLogQuery | null = parseWriteLogQuery(payload);
      if (query === null) {
         ack({
            ok: false,
            code: 'ARGS_INVALID',
         });
         return;
      }
      if (options.writeLog === undefined) {
         ack({
            ok: true,
            page: { entries: [] },
         });
         return;
      }
      try {
         ack({
            ok: true,
            page: await options.writeLog.read(query),
         });
      } catch (cause) {
         log(`Wiretap sidecar | write log read failed: ${describeCause(cause)}`);
         ack({
            ok: false,
            code: OP_FAILED,
         });
      }
   }

   /**
    * Apply a `bridge:registry` push subject to the per-socket rate limit. Up to `REGISTRY_PUSHES_PER_SECOND_MAX`
    * pushes per window apply at once; a later push replaces the deferred one (the replaced push is acked
    * `{ ok: true, coalesced: true }`) and the latest is applied when the window ends. A push from a socket that is not
    * a registered endpoint is refused by `applyRegistry` at once and never deferred. The limit bounds the conversion
    * work a hostile endpoint can cause, since each applied push re-validates the whole registry.
    * @param {Socket} socket - The sending socket.
    * @param {unknown} payload - The untrusted payload.
    * @param {unknown} ack - The ack callback, if any.
    * @returns {void}
    */
   function pushRegistry(socket: Socket, payload: unknown, ack: unknown): void {
      if (registry.get(socket.id) === undefined) {
         applyRegistry(socket, payload, ack);
         return;
      }
      // The current time on the bridge clock.
      const at: number = now();
      let state: RegistryPushState | undefined = pushStates.get(socket.id);
      if (state === undefined) {
         state = {
            windowStart: at,
            applied: 0,
         };
         pushStates.set(socket.id, state);
      }
      if (at - state.windowStart >= REGISTRY_PUSH_WINDOW_MS && state.deferred === undefined) {
         state.windowStart = at;
         state.applied = 0;
      }
      if (state.applied < getBudget('REGISTRY_PUSHES_PER_SECOND_MAX').value && state.deferred === undefined) {
         state.applied += 1;
         applyRegistry(socket, payload, ack);
         return;
      }
      if (state.deferred !== undefined) {
         reply(state.deferred.ack, {
            ok: true,
            coalesced: true,
         });
      }
      state.deferred = {
         payload,
         ack,
      };
      if (state.timer === undefined) {
         // The state object this timer applies; the timer is cleared before the state is dropped.
         const owner: RegistryPushState = state;
         state.timer = setTimeout(
            () => {
               owner.timer = undefined;
               // The registry that waited out the window.
               const waiting: { payload: unknown; ack: unknown } | undefined = owner.deferred;
               owner.deferred = undefined;
               owner.windowStart = now();
               owner.applied = 1;
               if (waiting !== undefined && sockets.has(socket.id)) {
                  applyRegistry(socket, waiting.payload, waiting.ack);
               }
            },
            Math.max(0, state.windowStart + REGISTRY_PUSH_WINDOW_MS - at),
         );
         state.timer.unref?.();
      }
   }

   /**
    * Refuse a backup piece: log the reason through the throttle and ack PIECE_REFUSED.
    * @param {Socket} socket - The sending socket.
    * @param {unknown} ack - The ack callback, if any.
    * @param {string} message - The refusal message sent to the client.
    * @returns {void}
    */
   function refusePiece(socket: Socket, ack: unknown, message: string): void {
      logPieceRefusal(`Wiretap sidecar | refused backup piece from ${socket.id}: ${message}`);
      reply(ack, {
         ok: false,
         error: {
            code: PIECE_REFUSED,
            message,
         },
      });
   }

   /**
    * Hand a `bridge:backupPiece` payload to the sink of its socket and requestId and ack the outcome: ok once the sink
    * has handled it, the sink's BridgeError as is, and PIECE_REFUSED for a malformed piece, a piece nobody expects, a
    * piece that arrives while the sink still handles the previous one, and any other sink failure (logged).
    * @param {Socket} socket - The sending socket.
    * @param {unknown} payload - The untrusted payload.
    * @param {unknown} ack - The ack callback, if any.
    * @returns {Promise<void>} Resolves once the piece is acked; never rejects.
    */
   async function receivePiece(socket: Socket, payload: unknown, ack: unknown): Promise<void> {
      // The validated piece, or undefined for a malformed payload.
      const read: { requestId: string; piece: IncomingPiece } | undefined = readPiece(payload);
      if (read === undefined) {
         refusePiece(socket, ack, 'Malformed backup piece.');
         return;
      }
      // The sink waiting for this socket's pieces of this requestId.
      const entry: SinkEntry | undefined = sinks.get(socket.id)?.get(read.requestId);
      if (entry === undefined) {
         refusePiece(socket, ack, 'No backup is waiting for this piece.');
         return;
      }
      if (entry.busy) {
         refusePiece(socket, ack, 'A backup piece is already being written.');
         return;
      }
      entry.busy = true;
      try {
         await entry.sink.piece(read.piece);
         reply(ack, { ok: true });
      } catch (cause) {
         if (cause instanceof BridgeError) {
            logPieceRefusal(`Wiretap sidecar | backup piece from ${socket.id} refused by its sink: ${cause.code}`);
            reply(ack, {
               ok: false,
               error: {
                  code: cause.code,
                  message: cause.message,
               },
            });
         } else {
            logPieceRefusal(`Wiretap sidecar | backup piece from ${socket.id} failed: ${describeCause(cause)}`);
            reply(ack, {
               ok: false,
               error: {
                  code: PIECE_REFUSED,
                  message: 'The backup piece could not be written.',
               },
            });
         }
      } finally {
         entry.busy = false;
      }
   }

   /**
    * Tell every sink of a socket that it is gone and remove them.
    * @param {string} socketId - The disconnected socket's id.
    * @returns {void}
    */
   function dropSinks(socketId: string): void {
      // The socket's sinks, removed before they are told so a sink cannot see itself still registered.
      const entries: Map<string, SinkEntry> | undefined = sinks.get(socketId);
      sinks.delete(socketId);
      for (const entry of entries?.values() ?? []) {
         entry.sink.gone();
      }
   }

   /**
    * Decide the answer to a `bridge:approvalAsk`: the question goes to the person behind the MCP request of the call
    * only when the socket is a registered agent endpoint, the payload is well formed, the router still awaits that
    * socket's reply under the requestId, the call carried an `ask` and its connection key equals the question's. Every
    * other question is refused with one throttled line that names only the socket; a call that is already cancelled
    * is refused without a line.
    * @param {Socket} socket - The sending socket.
    * @param {unknown} payload - The untrusted payload.
    * @returns {Promise<BridgeApprovalAskAck>} The answer to ack.
    */
   async function approvalAnswer(socket: Socket, payload: unknown): Promise<BridgeApprovalAskAck> {
      /**
       * Log a refusal reason and give the refusal answer.
       * @param {string} reason - The fixed reason, never payload text.
       * @returns {BridgeApprovalAskAck} The refusal answer.
       */
      const refuse = (reason: string): BridgeApprovalAskAck => {
         logApprovalRefusal(`Wiretap sidecar | refused approval question from ${socket.id}: ${reason}`);
         return REFUSED_QUESTION;
      };
      // Registered endpoints are GM by construction: identify refuses a non-GM user.
      if (registry.get(socket.id)?.kind !== 'agent') {
         return refuse('not a registered agent endpoint');
      }
      // The checked question, or the reason it is refused.
      const outcome: ApprovalAskOutcome = sanitizeApprovalAsk(payload);
      if (!outcome.ok) {
         return refuse('malformed question');
      }
      // The call the question belongs to, while its reply is awaited.
      const pending: PendingApproval | undefined = router.pendingApproval(socket.id, outcome.ask.requestId);
      if (pending === undefined) {
         return refuse('no pending call with that requestId');
      }
      if (pending.connection === undefined || pending.connection !== outcome.ask.connection) {
         return refuse('connection key does not match the call');
      }
      if (pending.signal.aborted) {
         return REFUSED_QUESTION;
      }
      // The question put to the person: the cleaned rows, detail and reason.
      const question: ApprovalQuestion = { rows: outcome.ask.rows };
      if (outcome.ask.detail !== undefined) {
         question.detail = outcome.ask.detail;
      }
      if (outcome.ask.reason !== undefined) {
         question.reason = outcome.ask.reason;
      }
      return pending.ask(question, pending.signal);
   }

   /**
    * Answer a `bridge:approvalAsk` through its ack callback, exactly once; a question with no callback is ignored, and
    * a callback that throws is logged.
    * @param {Socket} socket - The sending socket.
    * @param {unknown} payload - The untrusted payload.
    * @param {unknown} ack - The callback the client passed, if any.
    * @returns {Promise<void>} Resolves once the ack was given; never rejects.
    */
   async function answerApprovalAsk(socket: Socket, payload: unknown, ack: unknown): Promise<void> {
      if (typeof ack !== 'function') {
         return;
      }
      // The answer to give.
      const answer: BridgeApprovalAskAck = await approvalAnswer(socket, payload);
      try {
         ack(answer);
      } catch (cause) {
         log(`Wiretap sidecar | approval answer to ${socket.id} failed: ${describeCause(cause)}`);
      }
   }

   /**
    * Drop a socket's endpoint and stop its health probe.
    * @param {string} socketId - The socket id.
    * @returns {void}
    */
   function dropEndpoint(socketId: string): void {
      registry.remove(socketId);
      router.forget(socketId);
      forgetPushState(socketId);
   }

   /**
    * Tell every identify refusal listener about one refused identify.
    * @param {unknown} payload - The refused identify payload.
    * @param {string} code - The refusal code.
    * @returns {void}
    */
   function tellIdentifyRefused(payload: unknown, code: string): void {
      // The payload's `userId`, when the payload is an object.
      const userId: unknown = typeof payload === 'object' && payload !== null
         ? (payload as Record<string, unknown>).userId
         : undefined;
      // The refusal told to the listeners.
      const refusal: IdentifyRefusal = typeof userId === 'string' && userId.length <= REFUSAL_USER_ID_MAX_CHARS
         ? {
              userId,
              code,
           }
         : { code };
      for (const listener of refusalListeners) {
         listener(refusal);
      }
   }

   return {
      /**
       * Register per-socket bridge handlers: validate and register an endpoint on identify (acking the result after
       * registration), apply a registered endpoint's `bridge:gateState` push `{ gateState, settings }` (both
       * sanitized; a push without `gateState` closes every gate; a non-registered socket is refused with NOT_GM,
       * logged through a throttle, and changes nothing), hand `bridge:backupPiece` pieces to their sinks, and on
       * disconnect drop the endpoint, stop its health probe, tell its sinks they are gone and fail its pending
       * invocations with ENDPOINT_GONE. Also applies a registered endpoint's `bridge:registry` script list (validated
       * and bounded; any other socket is refused with NOT_GM), and answers a `bridge:approvalAsk` by asking the MCP
       * session of the pending call it names, or with a `cancelled` deny (see `approvalAnswer`). A refused identify is
       * logged and then told to the `onIdentifyRefused` listeners.
       * @param {Socket} socket - The connected Socket.IO socket.
       * @returns {void}
       */
      handleConnection(socket: Socket): void {
         sockets.set(socket.id, socket);
         socket.on(BRIDGE_IDENTIFY, (payload: unknown, ack?: unknown) => {
            // The validation outcome; a valid identify always registers.
            const result: IdentifyResult = validateIdentify(payload);
            if (result.ok) {
               registry.register(socket.id, result.identity);
            } else {
               // A refused identify also drops any earlier registration of this socket, so a stale GM entry cannot
               // outlive an identify that no longer qualifies.
               dropEndpoint(socket.id);
               logRefusal(`Wiretap sidecar | refused identify from ${socket.id}: ${result.error.code}`);
               tellIdentifyRefused(payload, result.error.code);
            }
            if (typeof ack === 'function') {
               ack(
                  result.ok
                     ? { ok: true }
                     : {
                          ok: false,
                          error: result.error,
                       },
               );
            }
         });
         socket.on(BRIDGE_GATE_STATE, (payload: unknown, ack?: unknown) => {
            try {
               // Only a socket that holds a live GM registration may set a snapshot; it is stored per endpoint.
               const registered: boolean = registry.get(socket.id) !== undefined;
               if (registered) {
                  // The push viewed as its two fields; a bare snapshot has no `gateState` and closes every gate.
                  const push: { gateState?: unknown; settings?: unknown } | undefined | null = payload as
                     | { gateState?: unknown; settings?: unknown }
                     | undefined
                     | null;
                  // The pushed snapshot; both values are read before either is stored, so a failing read stores
                  // neither.
                  const gateState: GateState = sanitizeGateState(push?.gateState);
                  // The pushed settings.
                  const settings: BridgeSettings = sanitizeBridgeSettings(push?.settings);
                  registry.setGateState(socket.id, gateState);
                  registry.setSettings(socket.id, settings);
               } else {
                  logGateRefusal(`Wiretap sidecar | refused gate state from ${socket.id}: ${NOT_GM}`);
               }
               if (typeof ack === 'function') {
                  ack(
                     registered
                        ? { ok: true }
                        : {
                             ok: false,
                             error: {
                                code: NOT_GM,
                                message: 'Only a registered GM endpoint may push a gate state.',
                             },
                          },
                  );
               }
            } catch (cause) {
               // Fail closed: whatever threw, this endpoint's gates are all closed, its settings are the defaults and
               // the sender is told.
               registry.setGateState(socket.id, closedGateState());
               registry.setSettings(socket.id, defaultBridgeSettings());
               log(`Wiretap sidecar | gate state from ${socket.id} failed: ${describeCause(cause)}`);
               try {
                  if (typeof ack === 'function') {
                     ack({
                        ok: false,
                        error: {
                           code: OP_FAILED,
                           message: 'Gate state could not be applied; every gate is closed.',
                        },
                     });
                  }
               } catch {
                  // The sender's ack callback failed twice; the endpoint is already closed, so nothing more is done.
               }
            }
         });
         socket.on(BRIDGE_REGISTRY, (payload: unknown, ack?: unknown) => {
            pushRegistry(socket, payload, ack);
         });
         socket.on(BRIDGE_WRITE_LOG, (payload: unknown, ack?: unknown): Promise<void> => {
            return answerWriteLog(socket, payload, ack);
         });
         socket.on(BRIDGE_BACKUP_PIECE, (payload: unknown, ack?: unknown) => {
            void receivePiece(socket, payload, ack);
         });
         socket.on(BRIDGE_REPLY_WAIT, (payload: unknown, ack?: unknown) => {
            holdReply(socket, payload, ack);
         });
         socket.on(BRIDGE_APPROVAL_ASK, (payload: unknown, ack?: unknown): Promise<void> => {
            return answerApprovalAsk(socket, payload, ack);
         });
         socket.on('disconnect', () => {
            dropEndpoint(socket.id);
            dropSinks(socket.id);
            sockets.delete(socket.id);
            for (const reject of pending.get(socket.id) ?? []) {
               reject(new EndpointGoneError(`socket ${socket.id} disconnected`));
            }
            pending.delete(socket.id);
         });
      },

      invoke: router.invoke,

      invokeWithImages: router.invokeWithImages,

      invokeTool: router.invokeTool,

      gateState: router.gateState,

      snapshot: router.snapshot,

      tools: router.tools,

      skills: router.skills,

      subscribe: registry.subscribe,

      /**
       * Report whether a registered endpoint of a kind and user id exists.
       * @param {EndpointKind} kind - The endpoint kind.
       * @param {string} userId - The Foundry user id.
       * @returns {boolean} True when the registry holds such an endpoint.
       */
      hasEndpoint(kind: EndpointKind, userId: string): boolean {
         return registry.list().some((endpoint) => endpoint.kind === kind && endpoint.userId === userId);
      },

      /**
       * Register a listener told about every refused identify, after its refusal log line.
       * @param {(refusal: IdentifyRefusal) => void} listener - Receives the refusal's user id and code.
       * @returns {() => void} Removes the listener.
       */
      onIdentifyRefused(listener: (refusal: IdentifyRefusal) => void): () => void {
         refusalListeners.add(listener);
         return (): void => {
            refusalListeners.delete(listener);
         };
      },

      /**
       * Route the backup pieces one socket sends for one requestId to a sink, until the returned function is called
       * or the socket disconnects (the sink is then told with `gone()`). A later call for the same socket and
       * requestId replaces the sink.
       * @param {string} socketId - The socket the pieces come from.
       * @param {string} requestId - The requestId of the invocation that produces them.
       * @param {PieceSink} sink - The receiver of the pieces.
       * @returns {() => void} Removes this sink; calling it again, or after a replacement, changes nothing.
       */
      expectPieces(socketId: string, requestId: string, sink: PieceSink): () => void {
         // This socket's sinks by requestId.
         const bySocket: Map<string, SinkEntry> = sinks.get(socketId) ?? new Map();
         sinks.set(socketId, bySocket);
         // The entry this call registers; the remover deletes only this entry.
         const entry: SinkEntry = {
            sink,
            busy: false,
         };
         bySocket.set(requestId, entry);
         return () => {
            // The socket's current sinks; a disconnect may already have removed them.
            const current: Map<string, SinkEntry> | undefined = sinks.get(socketId);
            if (current?.get(requestId) === entry) {
               current.delete(requestId);
               if (current.size === 0) {
                  sinks.delete(socketId);
               }
            }
         };
      },

      /**
       * Send one restore piece to a GM client and wait for its ack.
       * @param {string} socketId - The endpoint's socket id.
       * @param {OutgoingPiece} piece - The piece.
       * @param {number} timeoutMs - The ack window in milliseconds.
       * @returns {Promise<void>} Resolves on an ok ack; rejects with a PIECE_REFUSED BridgeError naming the client's
       *          code (OP_FAILED when it gave no valid one) on a refusal, with an EndpointGoneError when the socket is
       *          gone or disconnects first, and with an EndpointTimeoutError when no ack arrives in time.
       */
      async sendPiece(socketId: string, piece: OutgoingPiece, timeoutMs: number): Promise<void> {
         // The client's answer to the piece.
         const ack: unknown = await emitHeld(socketId, BRIDGE_RESTORE_PIECE, timeoutMs, piece);
         if ((ack as { ok?: unknown } | undefined)?.ok === true) {
            return;
         }
         // The code the client gave, trusted only within the client code pattern.
         const claimed: unknown = (ack as { error?: { code?: unknown } } | undefined)?.error?.code;
         const code: string = typeof claimed === 'string' && CLIENT_CODE_PATTERN.test(claimed) ? claimed : OP_FAILED;
         throw new BridgeError(PIECE_REFUSED, `The Foundry client refused a restore piece: ${code}.`);
      },

      /**
       * Read the deadline the endpoint's latest `bridge:replyWait` gave a call.
       * @param {string} socketId - The endpoint's socket id.
       * @param {string} requestId - The call's requestId.
       * @returns {number | undefined} The deadline in epoch milliseconds, or undefined when the call was never held or
       *          no longer waits.
       */
      heldUntil(socketId: string, requestId: string): number | undefined {
         return heldDeadlines.get(socketId)?.get(requestId);
      },

      /**
       * Stop every endpoint health probe and reply timer so no timer outlives the bridge.
       * @returns {void}
       */
      dispose(): void {
         for (const byRequest of replyTimers.values()) {
            for (const timers of byRequest.values()) {
               for (const timer of timers) {
                  clearTimeout(timer.handle);
               }
            }
         }
         for (const socketId of [...pushStates.keys()]) {
            forgetPushState(socketId);
         }
         router.dispose();
      },
   };
}
