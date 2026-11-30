import { GATE_DENIED, OP_FAILED, TOOL_GONE } from '$shared/protocol.js';
import { getBudget } from '$shared/budgets.js';
import { cleanForLog } from '$shared/logText.js';
import { truncateUtf8, utf8Bytes } from '$shared/utf8.js';
import { requireGate } from '~/bridge/gates.js';
import { ERROR_MESSAGE_MAX_BYTES } from '~/bridge/scripts/core.js';
import { buildContext } from '~/bridge/scripts/ctx.js';
import { ScriptError } from '~/bridge/scripts/registry.js';

/**
 * How long a script handler may run before the call fails, in milliseconds, unless the script declares the shared
 * `timeoutMs` argument and the call sets it. Below the sidecar's 10 s ack window, so the agent receives this client's
 * error instead of an `ENDPOINT_TIMEOUT`; for a call that sets `timeoutMs`, the sidecar waits `timeoutMs` + 2 s.
 * @type {number}
 */
export const SCRIPT_TIMEOUT_MS = 8000;

/**
 * The largest serialized result a call acks, in UTF-8 bytes. The Socket.IO server drops a message over its
 * `maxHttpBufferSize` of 1,000,000 bytes (the engine.io default; the sidecar does not change it), and an ack that
 * never arrives would surface as a timeout instead of an error.
 * @type {number}
 */
export const RESULT_WIRE_MAX_BYTES = 900_000;

/**
 * Longest caller-supplied script name echoed in an error, in UTF-8 bytes.
 * @type {number}
 */
const NAME_ECHO_MAX_BYTES = 48;

/**
 * The error code of a call refused because the client already runs the most script executions it allows.
 * @type {string}
 */
export const SCRIPT_BUSY = 'SCRIPT_BUSY';

/**
 * @typedef {object} CallToolOptions
 * @property {import('~/bridge/scripts/registry.js').ScriptRegistry} registry - The registry to look scripts up in.
 * @property {number} [timeoutMs] - The handler time limit of a call that sets no `timeoutMs` argument; defaults to
 * `SCRIPT_TIMEOUT_MS`.
 * @property {CallSlots} [slots] - The running count this handler shares; defaults to a count of its own.
 */

/**
 * The count of script handlers running now. Every op handler given the same object counts against one
 * `SCRIPT_CONCURRENCY_MAX`, so the `callTool` and `runAgentScript` ops of one bridge share the limit.
 * @typedef {object} CallSlots
 * @property {number} running - The handlers running now, from the start of a handler until its call ends.
 */

/**
 * Create the `callTool` op handler. A call finds the named script, enforces from THIS client's settings the module
 * gate of a plugin script (`allowedPluginModules` must list its `moduleId`) and then the script's declared gate,
 * validates the arguments against the script's own declared schema, builds the context and runs the handler under a
 * time limit. The order is fixed: a denied call learns nothing about its arguments. At most
 * `SCRIPT_CONCURRENCY_MAX` handlers run at once; a call beyond it is refused with `SCRIPT_BUSY`. A script whose input
 * schema declares the shared `timeoutMs` argument runs under the call's `timeoutMs` (its schema holds the bounds);
 * every other script runs under the default limit.
 * @param {CallToolOptions} options - The registry, time limit and shared running count.
 * @returns {(params: unknown) => Promise<unknown>} The op handler: resolves with the plain-data result and rejects
 * with a `ScriptError` (its code is acked) or the handler's own error.
 */
export function createCallTool({ registry, timeoutMs = SCRIPT_TIMEOUT_MS, slots = { running: 0 } }) {
   /**
    * Run a validated call: the handler under the time limit, then the result checked for the wire.
    * @param {import('~/bridge/scripts/registry.js').RegisteredScript} registered - The script.
    * @param {Record<string, unknown>} args - The validated arguments.
    * @returns {Promise<unknown>} The plain-data result.
    */
   async function run(registered, args) {
      /** @type {import('$shared/scripts.js').ScriptDefinition} The script's definition. */
      const definition = registered.definition;
      /** @type {import('~/bridge/scripts/registry.js').ScriptHandler} The code that runs the call. */
      const handler = registered.handler;
      /**
       * @type {number} This call's time limit. The validated arguments hold only declared properties, so `timeoutMs`
       * is present only for a script that declares it and a call that sets it.
       */
      const limit = args.timeoutMs ?? timeoutMs;
      /** @type {AbortController} Aborts the signal the handler sees. */
      const controller = new AbortController();
      /** @type {ReturnType<typeof setTimeout> | undefined} The time limit timer. */
      let timer;
      /** @type {Promise<never>} Rejects when the time limit passes. */
      const timeout = new Promise((resolve, reject) => {
         timer = setTimeout(() => {
            controller.abort();
            reject(
               new ScriptError(
                  'SCRIPT_TIMEOUT',
                  `The script did not finish in ${limit / 1000} s; the operation may still have ` +
                     'applied.',
               ),
            );
         }, limit);
      });
      /** @type {unknown} The handler's result. */
      let result;
      try {
         result = await Promise.race([
            Promise.resolve().then(() => handler(args, buildContext(definition, controller.signal, registry.log))),
            timeout,
         ]);
      } finally {
         clearTimeout(timer);
      }
      /** @type {string | undefined} The result as JSON text; undefined for no value. */
      let text;
      try {
         text = JSON.stringify(result);
      } catch {
         throw new ScriptError('RESULT_INVALID', 'The script result could not be serialized.');
      }
      if (text === undefined) {
         return null;
      }
      if (utf8Bytes(text) > RESULT_WIRE_MAX_BYTES) {
         throw new ScriptError('RESULT_TOO_LARGE', `The script result is over ${RESULT_WIRE_MAX_BYTES} bytes.`);
      }
      return JSON.parse(text);
   }

   return async function callTool(params) {
      if (typeof params !== 'object' || params === null || typeof params.name !== 'string') {
         throw new ScriptError(OP_FAILED, 'callTool needs { name, arguments } with a string name.');
      }
      /** @type {import('~/bridge/scripts/registry.js').RegisteredScript | undefined} The script, if registered. */
      const registered = registry.get(params.name);
      if (registered === undefined) {
         throw new ScriptError(
            TOOL_GONE,
            truncateUtf8(
               `Tool '${cleanForLog(params.name, NAME_ECHO_MAX_BYTES)}' is not registered on this client.`,
               ERROR_MESSAGE_MAX_BYTES,
            ),
         );
      }
      /** @type {import('$shared/scripts.js').ScriptDefinition} The script's definition. */
      const definition = registered.definition;
      /** @type {import('$shared/schemaValidate.js').ArgumentValidator} The script's argument validator. */
      const validate = registered.validate;
      if (definition.moduleId !== undefined) {
         /** @type {ReturnType<typeof requireGate>} The module gate's denial, or null when this module is allowed. */
         const denial = requireGate('allowedPluginModules', definition.moduleId);
         if (denial !== null) {
            throw new ScriptError(GATE_DENIED, denial.message);
         }
      }
      if (definition.gate !== undefined) {
         /** @type {ReturnType<typeof requireGate>} The denial, or null when open; an unreadable gate is closed. */
         const denial = requireGate(definition.gate);
         if (denial !== null) {
            throw new ScriptError(GATE_DENIED, denial.message);
         }
      }
      /** @type {ReturnType<typeof validate>} The verdict on the arguments. */
      const checked = validate(params.arguments ?? {});
      if (!checked.ok) {
         throw new ScriptError('ARGS_INVALID', checked.error);
      }
      if (slots.running >= getBudget('SCRIPT_CONCURRENCY_MAX').value) {
         throw new ScriptError(SCRIPT_BUSY, 'The client is running too many scripts; retry shortly.');
      }
      slots.running += 1;
      try {
         return await run(registered, checked.value);
      } finally {
         slots.running -= 1;
      }
   };
}
