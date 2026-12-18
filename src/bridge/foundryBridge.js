import {
   BRIDGE_CANCEL,
   BRIDGE_GATE_STATE,
   BRIDGE_IDENTIFY,
   BRIDGE_INVOKE,
   BRIDGE_PING,
   BRIDGE_REGISTRY,
   CONNECTION_KEY_PATTERN,
   OP_BACKUP_EXPORT,
   OP_BACKUP_RESTORE,
   OP_CALL_TOOL,
   OP_FAILED,
   OP_RUN_AGENT_SCRIPT,
   PROTOCOL_MISMATCH,
   PROTOCOL_VERSION,
   WRITE_LOG_UUIDS_MAX,
   WRITTEN_UUIDS_KEY,
} from '$shared/protocol.js';
import { getBudget } from '$shared/budgets.js';
import { cleanForLog, describeCause } from '$shared/logText.js';
import { truncateUtf8 } from '$shared/utf8.js';
import { setApprovalSocket } from '~/bridge/approvals/approvalService.js';
import { exportBackup } from '~/bridge/backup/exportBackup.js';
import { restoreBackup } from '~/bridge/backup/restoreBackup.js';
import { isBridgeSettingKey, readBridgeSettings, SETTING_HOOKS } from '~/bridge/bridgeSettings.js';
import { gateNameFromSettingKey, readGateState } from '~/bridge/gates.js';
import { createPieceChannel } from '~/bridge/pieces.js';
import { createReplyHold } from '~/bridge/replyHold.js';
import { createRunAgentScript } from '~/bridge/scripts/agentScript.js';
import { createCallTool } from '~/bridge/scripts/callTool.js';
import { ERROR_MESSAGE_MAX_BYTES } from '~/bridge/scripts/core.js';
import { ImageResult } from '~/bridge/scripts/imageResult.js';
import { ScriptError, scriptRegistry } from '~/bridge/scripts/registry.js';
import { buildRegistryPayload } from '~/bridge/scripts/registryPayload.js';
import { skillRegistry } from '~/bridge/skillRegistry.js';
import { setWriteLogSocket } from '~/bridge/writeLogRequest.js';

/**
 * Live bridge state; `identified` is true only from an ok identify ack until the next disconnect, refusal or
 * reconnect.
 * @type {{ identified: boolean }}
 */
export const bridgeState = { identified: false };

/**
 * The gate-change listener currently registered on `SETTING_HOOKS`; null until `initFoundryBridge` wires a socket.
 * @type {((document: unknown, ...args: unknown[]) => void) | null}
 */
let gateHookListener = null;

/**
 * Register the listener on the setting hooks, replacing the one registered by an earlier wiring so a repeated wiring
 * never pushes twice.
 * @param {(document: unknown, ...args: unknown[]) => void} listener - Called with the changed Setting document and the
 * remaining hook arguments, the last of which is the id of the user who made the change.
 * @returns {void}
 */
function installGateHooks(listener) {
   for (const hook of SETTING_HOOKS) {
      if (gateHookListener) {
         Hooks.off(hook, gateHookListener);
      }
      Hooks.on(hook, listener);
   }
   gateHookListener = listener;
}

/**
 * Re-sends the identify on the wired socket when connected and the endpointKind setting differs from the kind last
 * sent; null until `initFoundryBridge` wires a socket.
 * @type {(() => void) | null}
 */
let reidentifyActive = null;

/**
 * Re-identify the wired socket after the endpointKind setting changed. No-op when no socket is wired, the socket is
 * disconnected (the next connect identifies with the current kind) or the kind equals the one last sent.
 * @returns {void}
 */
export function reidentifyBridge() {
   reidentifyActive?.();
}

/**
 * Whether registry pushes are held back; set by `holdRegistryPushes` until its release is called.
 * @type {boolean}
 */
let registryPushesHeld = false;

/**
 * Sends the one registry push held back on the wired socket, when one was wanted; null until `initFoundryBridge`
 * wires a socket.
 * @type {(() => void) | null}
 */
let sendHeldRegistry = null;

/**
 * Hold back every registry push until the returned release is called, then send one push carrying the full script and
 * skill lists, when an identified, connected endpoint wanted a push meanwhile (an identify ack or a registry change).
 * `OnceReady` holds the pushes while the `wiretap.registerTools` hook's registrations and their skill file reads
 * settle, so they reach the sidecar in one push: the sidecar applies at most two pushes per socket per second
 * (`REGISTRY_PUSHES_PER_SECOND_MAX` in `server/foundryBridge.ts`) and delays a later one by up to a second. A push
 * after the release is sent as usual.
 * @returns {() => void} The release, which ends the hold and sends the held push.
 */
export function holdRegistryPushes() {
   registryPushesHeld = true;
   return () => {
      registryPushesHeld = false;
      sendHeldRegistry?.();
   };
}

/**
 * Removes the script and skill registry listeners currently wired; null until `initFoundryBridge` wires a socket.
 * @type {(() => void) | null}
 */
let registryUnsubscribe = null;

/**
 * Build the text of an op failure: the thrown value's message, or its string form, bounded to the ack error budget.
 * @param {unknown} thrown - The value an op handler threw.
 * @returns {string} A message of at most `ERROR_MESSAGE_MAX_BYTES` bytes; never throws.
 */
function failureMessage(thrown) {
   /** @type {string} The unbounded text. */
   let text;
   try {
      text = typeof thrown?.message === 'string' ? thrown.message : String(thrown);
   } catch {
      text = 'The operation failed.';
   }
   return truncateUtf8(text, ERROR_MESSAGE_MAX_BYTES);
}

/**
 * Longest path or message of one acked validation failure, in UTF-8 bytes. The sidecar accepts 512; the client keeps
 * its ack small.
 * @type {number}
 */
const FAILURE_TEXT_MAX_BYTES = 160;

/**
 * Build the structured failures of a script error for the ack: at most `ERROR_MAX_FAILURES` entries with each text
 * bounded, and the true total beside them.
 * @param {ScriptError} err - The script error.
 * @returns {{ failures?: { path: string, message: string }[], failureCount?: number }} The ack fields; empty when the
 * error carries no failures.
 */
function failureDetails(err) {
   if (!Array.isArray(err.failures)) {
      return {};
   }
   return {
      failures: err.failures.slice(0, getBudget('ERROR_MAX_FAILURES').value).map((failure) => ({
         path: truncateUtf8(String(failure.path), FAILURE_TEXT_MAX_BYTES),
         message: truncateUtf8(String(failure.message), FAILURE_TEXT_MAX_BYTES),
      })),
      failureCount: err.failureCount ?? err.failures.length,
   };
}

/**
 * Build the written documents of a failed invocation for the ack: the first `WRITE_LOG_UUIDS_MAX` uuids, all a write
 * log line lists, and their true count, so the ack of a failed call stays small however many documents it wrote.
 * @param {Set<string>} written - The uuids the invocation wrote, in write order.
 * @returns {{ writtenUuids?: string[], writtenCount?: number }} The ack fields; empty when nothing was written.
 */
function writtenDetails(written) {
   if (written.size === 0) {
      return {};
   }
   return {
      [WRITTEN_UUIDS_KEY]: [...written].slice(0, WRITE_LOG_UUIDS_MAX),
      writtenCount: written.size,
   };
}

/**
 * Longest caller-supplied op name echoed in an error, in UTF-8 bytes.
 * @type {number}
 */
const OP_ECHO_MAX_BYTES = 48;

/**
 * Append a heading and one indented `<name>: <reason>` line per refused registry entry to a warning's lines. The
 * sidecar sends a list only when it is not empty, so an absent list adds nothing.
 * @param {string[]} lines - The warning's lines; changed in place.
 * @param {string} heading - The line that introduces the list.
 * @param {import('$shared/protocol.js').RegistryRefusal[] | undefined} refusals - The refused entries the ack names.
 * @returns {void}
 */
function appendRefusals(lines, heading, refusals) {
   if (!Array.isArray(refusals) || refusals.length === 0) {
      return;
   }
   lines.push(heading);
   for (const refusal of refusals) {
      lines.push(`  ${refusal.name}: ${refusal.reason}`);
   }
}

/**
 * Answer an invoke request when the sidecar supplied an ack callback. A missing ack is ignored and a throwing ack is
 * logged, so a reply never becomes an unhandled rejection.
 * @param {unknown} ack - The callback Socket.IO supplied, if any.
 * @param {object} value - The ack value.
 * @returns {void}
 */
function replyInvoke(ack, value) {
   if (typeof ack !== 'function') {
      return;
   }
   try {
      ack(value);
   } catch (cause) {
      console.error(`Wiretap | bridge invoke ack failed: ${describeCause(cause)}`);
   }
}

/**
 * Wire the Foundry bridge onto the connection's socket: send the identify (with the gate snapshot and the bridge
 * settings) on each connect (acked by the sidecar), send the script and skill registry after each ok identify ack and,
 * once per task, whenever either changes (one push at the release while `holdRegistryPushes` holds them), push a
 * fresh gate snapshot and bridge settings when a gate or bridge setting changes, track the identified state, answer
 * BRIDGE_INVOKE requests by dispatching through the op table (`callTool`, `runAgentScript`, `backupExport` and
 * `backupRestore`) with the socket's piece channel, and ack BRIDGE_PING liveness probes with `{ ok: true }`.
 * Reuses the single socket owned by the TerminalConnection (no second connection is opened).
 * @param {import('~/bridge/TerminalConnection.svelte.js').TerminalConnection} connection - The shared connection.
 * @param {object} [options] - Wiring options.
 * @param {import('~/bridge/scripts/registry.js').ScriptRegistry} [options.scripts] - The script registry to serve;
 * defaults to the client's own.
 * @param {import('~/bridge/skillRegistry.js').SkillRegistry} [options.skills] - The skill registry to push; defaults to
 * the client's own.
 * @returns {void}
 */
export function initFoundryBridge(connection, { scripts = scriptRegistry, skills = skillRegistry } = {}) {
   /**
    * The running count the `callTool` and `runAgentScript` ops share, so `SCRIPT_CONCURRENCY_MAX` counts both.
    * @type {import('~/bridge/scripts/callTool.js').CallSlots}
    */
   const slots = { running: 0 };
   /**
    * Op-name to handler table; new core ops add one entry. Each handler gets the request params and the invocation:
    * its requestId, piece channel, connection key, abort signal and reply hold.
    * @type {Record<string, (params: unknown, invocation: import('~/bridge/pieces.js').OpInvocation) =>
    * Promise<unknown>>}
    */
   const opHandlers = {
      // Runs a script of the registry.
      [OP_CALL_TOOL]: createCallTool({
         registry: scripts,
         slots,
      }),
      // Runs an agent-saved script whose code and definition arrive with the call.
      [OP_RUN_AGENT_SCRIPT]: createRunAgentScript({
         log: scripts.log,
         slots,
      }),
      // Exports the selected documents and streams the backup lines to the sidecar as backup pieces.
      [OP_BACKUP_EXPORT]: exportBackup,
      // Reads the backup file from the sidecar as restore pieces and writes the chosen documents back.
      [OP_BACKUP_RESTORE]: restoreBackup,
   };

   connection.onSocket((socket) => {
      // An agent client asks its write approvals through the sidecar on this socket.
      setApprovalSocket(socket);
      // The write log window reads the sidecar's write log on this socket.
      setWriteLogSocket(socket);
      /** @type {import('~/bridge/pieces.js').PieceChannel} This socket's piece channel, shared by its invocations. */
      const pieces = createPieceChannel(socket);
      /** @type {Map<string, AbortController>} The controllers of this socket's running invocations by requestId. */
      const running = new Map();

      // Answer operation requests (registered once per socket; persists across reconnects). The whole listener runs in
      // one try: a malformed request or a missing ack never becomes an unhandled rejection. The handler is called
      // before the listener's first await, so a handler that opens a piece receiver first receives a piece the sidecar
      // emits right after the invoke.
      socket.on(BRIDGE_INVOKE, async (request, ack) => {
         try {
            /** @type {unknown} The requested op name; undefined for a request that is not an object. */
            const op = typeof request === 'object' && request !== null ? request.op : undefined;
            // Own-property lookup: inherited names such as `constructor` or `__proto__` must stay unknown ops.
            /**
             * The registered handler, if any.
             * @type {((params: unknown, invocation: import('~/bridge/pieces.js').OpInvocation) => Promise<unknown>) |
             * undefined}
             */
            const handler = typeof op === 'string' && Object.hasOwn(opHandlers, op) ? opHandlers[op] : undefined;
            if (!handler) {
               replyInvoke(ack, {
                  ok: false,
                  error: {
                     code: OP_FAILED,
                     message: truncateUtf8(
                        `Unknown op '${cleanForLog(op, OP_ECHO_MAX_BYTES)}'.`,
                        ERROR_MESSAGE_MAX_BYTES,
                     ),
                  },
               });
               return;
            }
            /** @type {AbortController} Aborts this invocation's signal on a cancel or a disconnect. */
            const controller = new AbortController();
            running.set(request.requestId, controller);
            /** @type {Set<string>} The uuids of the documents this invocation writes, in write order. */
            const written = new Set();
            try {
               /** @type {unknown} The op's outcome; an `ImageResult` is acked as its result and images. */
               const outcome = await handler(request.params, {
                  requestId: request.requestId,
                  pieces,
                  connection:
                     typeof request.connection === 'string' && CONNECTION_KEY_PATTERN.test(request.connection)
                        ? request.connection
                        : undefined,
                  signal: controller.signal,
                  hold: createReplyHold(socket, request.requestId, { onRefused: () => controller.abort() }),
                  written,
               });
               replyInvoke(
                  ack,
                  outcome instanceof ImageResult
                     ? {
                          ok: true,
                          result: outcome.result,
                          images: outcome.images,
                       }
                     : {
                          ok: true,
                          result: outcome,
                       },
               );
            } catch (err) {
               replyInvoke(ack, {
                  ok: false,
                  error: {
                     code: err instanceof ScriptError ? err.code : OP_FAILED,
                     message: failureMessage(err),
                     ...(err instanceof ScriptError ? failureDetails(err) : {}),
                     ...writtenDetails(written),
                  },
               });
            } finally {
               if (running.get(request.requestId) === controller) {
                  running.delete(request.requestId);
               }
            }
         } catch (cause) {
            console.error(`Wiretap | bridge invoke failed: ${describeCause(cause)}`);
         }
      });

      // The sidecar cancelled a request: abort that invocation's signal. A payload that is not { requestId: string },
      // or that names no running invocation of this socket, changes nothing.
      socket.on(BRIDGE_CANCEL, (payload) => {
         if (typeof payload !== 'object' || payload === null || typeof payload.requestId !== 'string') {
            return;
         }
         running.get(payload.requestId)?.abort();
      });

      // Answer the sidecar's liveness probe, independent of identify state. The ack is the callback Socket.IO supplies
      // when the sidecar emitted with one; a missing or non-function ack is ignored.
      socket.on(BRIDGE_PING, (ack) => {
         if (typeof ack === 'function') {
            ack({ ok: true });
         }
      });

      /** @type {number} Token of the latest identify attempt or disconnect; an ack for any other token is stale. */
      let attempt = 0;

      /** @type {boolean} Whether a registry push was wanted while pushes were held. */
      let registryPushWanted = false;

      /**
       * Send the complete script and skill lists to the sidecar, which replaces this endpoint's previous lists with
       * them. Only an identified, connected endpoint sends: the sidecar refuses a registry from a socket it has not
       * registered. The payload holds definitions and skill entries only; handlers never leave the client. While the
       * payload would exceed the sidecar's message bound, plugin skills and then plugin definitions are left out,
       * largest first (the later registration first among equal sizes). The sidecar's ack reports how many scripts and
       * skills it accepted and refused, and names the first refused entries of each with their reasons; one warning
       * gives the counts and lists those entries. While pushes are held (`holdRegistryPushes`) it only records that a
       * push is wanted.
       * @returns {void}
       */
      const sendRegistry = () => {
         if (!bridgeState.identified || !socket.connected) {
            return;
         }
         if (registryPushesHeld) {
            registryPushWanted = true;
            return;
         }
         registryPushWanted = false;
         socket.emit(
            BRIDGE_REGISTRY,
            buildRegistryPayload(scripts.definitions(), skills.skills(), scripts.log),
            (ack) => {
               if (ack?.ok === true) {
                  if (ack.refused > 0 || ack.skillsRefused > 0) {
                     /** @type {string[]} The warning's lines: the counts, then each named refusal. */
                     const warning = [
                        `Wiretap | bridge registry: the sidecar accepted ${ack.accepted} and refused ${ack.refused} ` +
                           `scripts, accepted ${ack.skillsAccepted} and refused ${ack.skillsRefused} skills; the ` +
                           'first refusals follow, and the sidecar log has them all.',
                     ];
                     appendRefusals(warning, 'Refused scripts:', ack.refusals);
                     appendRefusals(warning, 'Refused skills:', ack.skillRefusals);
                     console.warn(warning.join('\n'));
                  }
                  return;
               }
               /** @type {string} The refusal code. */
               const code = ack?.error?.code ?? 'UNKNOWN';
               /** @type {string} The refusal reason. */
               const message = ack?.error?.message ?? 'No reason given.';
               console.error(`Wiretap | bridge registry refused (${code}): ${message}`);
            },
         );
      };
      /** @type {boolean} Whether a registry push is queued for the end of the current task. */
      let registryPushQueued = false;

      /**
       * Queue one registry push for the end of the current task, so scripts and skills registered in the same task
       * share one push: the sidecar applies only a few registry pushes per second per socket.
       * @returns {void}
       */
      const queueRegistryPush = () => {
         if (registryPushQueued) {
            return;
         }
         registryPushQueued = true;
         queueMicrotask(() => {
            registryPushQueued = false;
            sendRegistry();
         });
      };
      sendHeldRegistry = () => {
         if (registryPushWanted) {
            sendRegistry();
         }
      };
      registryUnsubscribe?.();
      /** @type {() => void} Removes the script registry listener. */
      const scriptsUnsubscribe = scripts.subscribe(queueRegistryPush);
      /** @type {() => void} Removes the skill registry listener. */
      const skillsUnsubscribe = skills.subscribe(queueRegistryPush);
      registryUnsubscribe = () => {
         scriptsUnsubscribe();
         skillsUnsubscribe();
      };
      /** @type {string | undefined} The kind carried by the latest identify emit. */
      let sentKind;

      /**
       * Identify as a bridge endpoint; the endpoint is usable only after an ok ack for this attempt.
       * @returns {void}
       */
      const identify = () => {
         bridgeState.identified = false;
         attempt += 1;
         /** @type {number} Token identifying this attempt. */
         const token = attempt;
         sentKind = game.settings.get('wiretap', 'endpointKind');
         socket.emit(
            BRIDGE_IDENTIFY,
            {
               protocolVersion: PROTOCOL_VERSION,
               userId: game.user.id,
               userName: game.user.name,
               isGM: game.user.isGM,
               kind: sentKind,
               dom: true,
               gateState: readGateState(),
               settings: readBridgeSettings(),
            },
            (ack) => {
               // An ack from an earlier attempt or connection must not decide the state of a later one.
               if (token !== attempt) {
                  return;
               }
               if (ack?.ok === true) {
                  bridgeState.identified = true;
                  sendRegistry();
                  return;
               }
               bridgeState.identified = false;
               /** @type {string} The refusal code. */
               const code = ack?.error?.code ?? 'UNKNOWN';
               /** @type {string} The refusal reason. */
               const message = ack?.error?.message ?? 'No reason given.';
               /** @type {string} The advice appended to a protocol mismatch. */
               const hint = code === PROTOCOL_MISMATCH ? ' Reload Foundry to load the current Wiretap client.' : '';
               console.error(`Wiretap | bridge identify refused (${code}): ${message}${hint}`);
            },
         );
      };
      // Re-send the identify only when connected and the setting differs from the kind last sent.
      reidentifyActive = () => {
         if (socket.connected && game.settings.get('wiretap', 'endpointKind') !== sentKind) {
            identify();
         }
      };

      /**
       * Push the fresh gate snapshot and bridge settings to the sidecar after a gate or bridge setting changed. Only a
       * connected GM client pushes; the sidecar accepts a push only from an identified endpoint, and a refusal is
       * logged. The identify carries the values read at (re)connect, so a change while disconnected needs no push. The
       * setting document is already in the world collection when the hook runs (the collection is updated before the
       * hook is called), so the reads see the new value, and the default after a delete. A change made by a user who
       * is not a GM is ignored: the author is the last hook argument for create, update and delete alike.
       * @param {{ key?: unknown } | null} document - The created, updated or deleted Setting document.
       * @param {...unknown} args - The remaining hook arguments; the last is the author's user id.
       * @returns {void}
       */
      const pushGateState = (document, ...args) => {
         if (!game.user.isGM || !socket.connected) {
            return;
         }
         if (gateNameFromSettingKey(document?.key) === null && !isBridgeSettingKey(document?.key)) {
            return;
         }
         if (game.users.get(args.at(-1))?.isGM !== true) {
            return;
         }
         /** @type {import('$shared/protocol.js').BridgeStatePush} The push payload. */
         const payload = {
            gateState: readGateState(),
            settings: readBridgeSettings(),
         };
         socket.emit(BRIDGE_GATE_STATE, payload, (ack) => {
            if (ack?.ok === true) {
               return;
            }
            /** @type {string} The refusal code. */
            const code = ack?.error?.code ?? 'UNKNOWN';
            /** @type {string} The refusal reason. */
            const message = ack?.error?.message ?? 'No reason given.';
            console.error(`Wiretap | bridge gate state refused (${code}): ${message}`);
         });
      };
      installGateHooks(pushGateState);

      socket.on('connect', identify);
      socket.on('disconnect', () => {
         for (const controller of running.values()) {
            controller.abort();
         }
         attempt += 1;
         bridgeState.identified = false;
      });
      if (socket.connected) {
         identify();
      }
   });
}
