import { GATE_DENIED, OP_FAILED, TOOL_GONE } from '$shared/protocol.js';
import { getBudget, limitWarning } from '$shared/budgets.js';
import { cleanForLog } from '$shared/logText.js';
import { truncateUtf8, utf8Bytes } from '$shared/utf8.js';
import { approvalService } from '~/bridge/approvals/approvalService.js';
import { createCallApproval } from '~/bridge/approvals/callApproval.js';
import { requireGate } from '~/bridge/gates.js';
import { createCallDeadline } from '~/bridge/scripts/callDeadline.js';
import { ERROR_MESSAGE_MAX_BYTES } from '~/bridge/scripts/core.js';
import { buildContext } from '~/bridge/scripts/ctx.js';
import { IMAGE_LIMIT, ImageResult, PNG_BASE64_PREFIX } from '~/bridge/scripts/imageResult.js';
import { ScriptError } from '~/bridge/scripts/registry.js';

/**
 * How long a script handler may run before the call fails, in milliseconds, unless the script declares the shared
 * `timeoutMs` argument and the call sets it. The limit does not count time spent waiting for the approval of a write
 * (the GM's window, or the question in the MCP client of an agent client). Below the sidecar's 10 s ack window, so the
 * agent receives this client's error instead of an `ENDPOINT_TIMEOUT`; for a call that sets `timeoutMs`, the sidecar
 * waits `timeoutMs` + 2 s.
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
 * The sidecar's Socket.IO `maxHttpBufferSize`, in bytes: the most one message from this client can carry.
 * @type {number}
 */
const SOCKET_MESSAGE_MAX_BYTES = 1_000_000;

/**
 * The refusal text of a result, with its images, that cannot fit in one Socket.IO message to the sidecar.
 * @type {string}
 */
const RESULT_TOO_LARGE_TEXT =
   `The script result is over ${RESULT_WIRE_MAX_BYTES} bytes; one Socket.IO message to the sidecar carries at most ` +
   `${SOCKET_MESSAGE_MAX_BYTES} bytes.`;

/**
 * Plain base64 text: the standard alphabet with up to two `=` pad characters, and no data-URL prefix.
 * @type {RegExp}
 */
const PLAIN_BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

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
 * @property {import('~/bridge/approvals/callApproval.js').ApprovalService} [approvals] - Asks about writes (the GM's
 * window, or the MCP client on an agent client) and holds the turn grants; defaults to this client's `approvalService`.
 */

/**
 * The count of script handlers running now. Every op handler given the same object counts against one
 * `SCRIPT_CONCURRENCY_MAX`, so the `callTool` and `runAgentScript` ops of one bridge share the limit.
 * @typedef {object} CallSlots
 * @property {number} running - The handlers running now, from the start of a handler until its call ends.
 */

/**
 * Check the images of an image result: PNG only, plain base64 starting with the PNG signature. An image over the
 * `IMAGE_DATA_MAX_BYTES` guideline is accepted with one warning line; the Socket.IO message bound is checked after.
 * @param {import('~/bridge/scripts/imageResult.js').ResultImage[]} images - The images the handler returned.
 * @param {string} toolName - The script's name, for the warning lines.
 * @param {(line: string) => void} log - Receives one warning line per image over the guideline.
 * @returns {void}
 * @throws {ScriptError} `IMAGE_LIMIT` for the first image that fails a format check.
 */
function checkImages(images, toolName, log) {
   /** @type {number} The guideline for the base64 characters of one image. */
   const max = getBudget('IMAGE_DATA_MAX_BYTES').value;
   for (const [index, image] of images.entries()) {
      /** @type {number} The image's position counted from 1, as the error texts name it. */
      const number = index + 1;
      if (image.mimeType !== 'image/png') {
         throw new ScriptError(IMAGE_LIMIT, 'Only image/png images are accepted.');
      }
      if (
         typeof image.data !== 'string' ||
         !image.data.startsWith(PNG_BASE64_PREFIX) ||
         !PLAIN_BASE64.test(image.data)
      ) {
         throw new ScriptError(IMAGE_LIMIT, `Image ${number} is not PNG data in plain base64.`);
      }
      if (image.data.length > max) {
         log(
            `Wiretap | ${toolName} result image ${number}: image data is ${image.data.length} characters, over the ` +
               `${max}-character guideline`,
         );
      }
   }
}

/**
 * Create the `callTool` op handler. A call finds the named script, enforces from THIS client's settings the module
 * gate of a plugin script (`allowedPluginModules` must list its `moduleId`) and then the script's declared gate,
 * validates the arguments against the script's own declared schema, builds the context and runs the handler under a
 * time limit. The order is fixed: a denied call learns nothing about its arguments. At most
 * `SCRIPT_CONCURRENCY_MAX` handlers run at once; a call beyond it is refused with `SCRIPT_BUSY`. A script whose input
 * schema declares the shared `timeoutMs` argument runs under the call's `timeoutMs` (its schema holds the bounds);
 * every other script runs under the default limit. The limit stops while the call waits for the approval of a
 * write, and the sidecar is asked to keep waiting for the reply meanwhile. Each call has one approval state, bound into
 * `ctx.core`, so approval is asked once per area and action however many writes the handler makes. The call's handler
 * signal also aborts when the invocation's signal does (the agent cancelled the request), which ends an open
 * approval question (the window, or the MCP client's question) as a deny.
 * @param {CallToolOptions} options - The registry, time limit, shared running count and approval service.
 * @returns {(params: unknown, invocation?: import('~/bridge/pieces.js').OpInvocation) => Promise<unknown>} The op
 * handler: resolves with the plain-data result, or an `ImageResult` of it and its checked images, and rejects with a
 * `ScriptError` (its code is acked) or the handler's own error.
 */
export function createCallTool({
   registry,
   timeoutMs = SCRIPT_TIMEOUT_MS,
   slots = { running: 0 },
   approvals = approvalService,
}) {
   /**
    * Run a validated call: the handler under the time limit, then the result checked for the wire.
    * @param {import('~/bridge/scripts/registry.js').RegisteredScript} registered - The script.
    * @param {Record<string, unknown>} args - The validated arguments.
    * @param {import('~/bridge/pieces.js').OpInvocation | undefined} invocation - The op invocation, when the call came
    * over the bridge.
    * @returns {Promise<unknown>} The plain-data result, or an `ImageResult` of it and its checked images.
    */
   async function run(registered, args, invocation) {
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
      /** @type {import('~/bridge/scripts/callDeadline.js').CallDeadline | undefined} The pausable time limit. */
      let deadline;
      /** @type {Promise<never>} Rejects when the time limit passes. */
      const timeout = new Promise((resolve, reject) => {
         deadline = createCallDeadline({
            limitMs: limit,
            onExpire: () => {
               controller.abort();
               reject(
                  new ScriptError(
                     'SCRIPT_TIMEOUT',
                     `The script did not finish in ${limit / 1000} s; the operation may still have ` +
                        'applied.',
                  ),
               );
            },
            onPause: invocation?.hold.begin,
            onResume: invocation?.hold.end,
         });
      });
      /** @type {import('~/bridge/approvals/callApproval.js').CallApproval} The approval state of this call. */
      const approval = createCallApproval({
         connection: invocation?.connection,
         requestId: invocation?.requestId,
         signal: controller.signal,
         wait: deadline,
         service: approvals,
         written: invocation?.written,
      });
      /**
       * Abort the handler's signal; the invocation's signal calls it when the request is cancelled.
       * @type {() => void}
       */
      const abortHandler = () => controller.abort();
      if (invocation?.signal.aborted === true) {
         controller.abort();
      }
      invocation?.signal.addEventListener('abort', abortHandler, { once: true });
      /** @type {unknown} The handler's result. */
      let result;
      try {
         result = await Promise.race([
            Promise.resolve().then(() =>
               handler(
                  args,
                  buildContext(
                     definition,
                     controller.signal,
                     registry.log,
                     approval,
                     registered.source === 'shipped',
                  ),
               ),
            ),
            timeout,
         ]);
      } finally {
         deadline.clear();
         invocation?.signal.removeEventListener('abort', abortHandler);
      }
      /** @type {import('~/bridge/scripts/imageResult.js').ResultImage[] | undefined} The images of an image result. */
      let images;
      if (result instanceof ImageResult) {
         images = result.images;
         result = result.result;
         checkImages(images, definition.name, registry.log);
      }
      /** @type {string | undefined} The result as JSON text; undefined for no value. */
      let text;
      try {
         text = JSON.stringify(result);
      } catch {
         throw new ScriptError('RESULT_INVALID', 'The script result could not be serialized.');
      }
      if (images !== undefined) {
         // The bridge message carries the result and the images together, so the bound covers both.
         /** @type {unknown} The result as it is acked; null for no value. */
         const plain = text === undefined ? null : JSON.parse(text);
         if (utf8Bytes(JSON.stringify({ result: plain, images })) > RESULT_WIRE_MAX_BYTES) {
            throw new ScriptError('RESULT_TOO_LARGE', RESULT_TOO_LARGE_TEXT);
         }
         return new ImageResult(plain, images);
      }
      if (text === undefined) {
         return null;
      }
      if (utf8Bytes(text) > RESULT_WIRE_MAX_BYTES) {
         throw new ScriptError('RESULT_TOO_LARGE', RESULT_TOO_LARGE_TEXT);
      }
      return JSON.parse(text);
   }

   return async function callTool(params, invocation) {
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
      /** @type {number} The most handlers this client runs at once. */
      const concurrencyMax = getBudget('SCRIPT_CONCURRENCY_MAX').value;
      if (slots.running >= concurrencyMax) {
         registry.log(
            limitWarning(
               'Wiretap',
               {
                  budget: 'SCRIPT_CONCURRENCY_MAX',
                  value: slots.running + 1,
                  limit: concurrencyMax,
               },
               `refused a "${definition.name}" call with ${SCRIPT_BUSY}`,
            ),
         );
         throw new ScriptError(SCRIPT_BUSY, 'The client is running too many scripts; retry shortly.');
      }
      slots.running += 1;
      try {
         return await run(registered, checked.value, invocation);
      } catch (error) {
         // A refusal at a kept limit (a path past `PATH_BYTES_MAX` or `PATH_SEGMENTS_MAX`) reaches the agent through
         // here, so its warning line is written once, here, for every script and every route into the limit.
         if (error instanceof ScriptError && error.limit !== undefined) {
            registry.log(
               limitWarning('Wiretap', error.limit, `refused a "${definition.name}" call with ${error.code}`),
            );
         }
         throw error;
      } finally {
         slots.running -= 1;
      }
   };
}
