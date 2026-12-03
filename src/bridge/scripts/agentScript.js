/**
 * The `runAgentScript` op: runs one agent-saved script on this GM client. The code and its definition arrive with
 * each call from the sidecar's store of saved scripts; this client keeps no copy of either. A saved script runs with
 * the GM's authority: its code can do anything the GM's client can, including changing any gate setting. It runs only
 * while `allowAgentScripts` is on in this client's own settings, only when the code hashes to the `sha256` the call
 * carries, and inside the same `callTool` runtime as every other script (the entry's gate, argument validation, the
 * concurrency limit, the time limit and the wire limit of the result). No error text holds the saved code.
 */
import { AGENT_SCRIPT_HASH_MISMATCH, AGENT_SCRIPT_INVALID, GATE_DENIED, OP_FAILED } from '$shared/protocol.js';
import { cleanForLog } from '$shared/logText.js';
import { sha256Hex } from '$shared/skills.js';
import { truncateUtf8 } from '$shared/utf8.js';
import { requireGate } from '~/bridge/gates.js';
import { createCallTool, SCRIPT_TIMEOUT_MS } from '~/bridge/scripts/callTool.js';
import { ERROR_MESSAGE_MAX_BYTES } from '~/bridge/scripts/core.js';
import { createScriptRegistry, REGISTRY_WARNING_PREFIX, ScriptError } from '~/bridge/scripts/registry.js';

/**
 * The form of a SHA-256 digest a call carries: 64 lowercase hex digits.
 * @type {RegExp}
 */
const SHA256_PATTERN = /^[0-9a-f]{64}$/;

/**
 * Longest registry refusal reason quoted in an error, in UTF-8 bytes before the cleaning marker.
 * @type {number}
 */
const REASON_ECHO_MAX_BYTES = 200;

/**
 * Whether a value is a non-null object that is not an array.
 * @param {unknown} value - The value to test.
 * @returns {value is Record<string, unknown>} True for a plain object form.
 */
function isRecord(value) {
   return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Whether the params have the shape of a run request: `name` a string, `version` a positive safe integer,
 * `sha256` 64 lowercase hex digits, `code` a string, `definition` a non-null object named `name`, and `args` a
 * non-null, non-array object.
 * @param {unknown} params - The op params the sidecar sent.
 * @returns {params is import('$shared/protocol.js').RunAgentScriptParams} True when every field has its form.
 */
function isRunRequest(params) {
   return (
      isRecord(params) &&
      typeof params.name === 'string' &&
      Number.isSafeInteger(params.version) &&
      /** @type {number} */ (params.version) > 0 &&
      typeof params.sha256 === 'string' &&
      SHA256_PATTERN.test(params.sha256) &&
      typeof params.code === 'string' &&
      typeof params.definition === 'object' &&
      params.definition !== null &&
      /** @type {{ name?: unknown }} */ (params.definition).name === params.name &&
      isRecord(params.args)
   );
}

/**
 * @typedef {object} RunAgentScriptOptions
 * @property {(line: string) => void} log - The log sink of the per-call registry and of the script's `ctx.log`.
 * @property {import('~/bridge/scripts/callTool.js').CallSlots} slots - The running count shared with `callTool`.
 * @property {number} [timeoutMs] - The handler time limit of a call that sets no `timeoutMs` argument; defaults to
 * `SCRIPT_TIMEOUT_MS`.
 */

/**
 * Create the `runAgentScript` op handler. A call is checked in a fixed order, so a denied call learns nothing about
 * what follows: the request's shape, then the `allowAgentScripts` gate read from this client's settings at call
 * time, then the code's SHA-256, then the compile, then the definition through a fresh registry of its own. The code
 * then runs as the body of an async function of `ctx` and `args` through `callTool`, which applies the entry's
 * own gate, argument validation, `SCRIPT_BUSY`, the time limit and the result checks exactly as for any script.
 * @param {RunAgentScriptOptions} options - The log sink, shared running count and time limit.
 * @returns {(params: unknown, invocation?: import('~/bridge/pieces.js').OpInvocation) => Promise<unknown>} The op
 * handler: resolves with the plain-data result, or an `ImageResult` of it and its checked images, and rejects with a
 * `ScriptError` (its code is acked) or the code's own error.
 */
export function createRunAgentScript({ log, slots, timeoutMs = SCRIPT_TIMEOUT_MS }) {
   return async function runAgentScript(params, invocation) {
      if (!isRunRequest(params)) {
         throw new ScriptError(OP_FAILED, 'runAgentScript needs { name, version, sha256, code, definition, args }.');
      }
      /** @type {ReturnType<typeof requireGate>} The gate's denial, or null when open; an unreadable gate is closed. */
      const denial = requireGate('allowAgentScripts');
      if (denial !== null) {
         throw new ScriptError(GATE_DENIED, denial.message);
      }
      if (sha256Hex(params.code) !== params.sha256) {
         throw new ScriptError(
            AGENT_SCRIPT_HASH_MISMATCH,
            'The received code does not match its sha256; it is not run.',
         );
      }
      /** @type {(ctx: unknown, args: unknown) => Promise<unknown>} The code compiled as an async function body. */
      let compiled;
      try {
         compiled = new foundry.utils.AsyncFunction('ctx', 'args', params.code);
      } catch {
         // The engine's message is not used: a syntax error message can quote the code.
         throw new ScriptError(AGENT_SCRIPT_INVALID, 'The saved code does not compile; save a corrected version.');
      }
      /**
       * A registry holding only this saved script. Its sink drops the registration warnings, which the sidecar already
       * drops when it lists the entry, so a call does not repeat them. Every other line passes, including refusals and
       * the script's own lines, except a script line that starts with the registry warning text.
       * @type {import('~/bridge/scripts/registry.js').ScriptRegistry}
       */
      const registry = createScriptRegistry({
         log: (line) => {
            if (!line.startsWith(REGISTRY_WARNING_PREFIX)) {
               log(line);
            }
         },
      });
      /** @type {import('~/bridge/scripts/registry.js').RegistrationOutcome} The verdict on the definition. */
      const outcome = registry.register(params.definition, (callArgs, ctx) => compiled(ctx, callArgs), 'agent');
      if (!outcome.ok) {
         throw new ScriptError(
            AGENT_SCRIPT_INVALID,
            truncateUtf8(
               'The saved definition is refused: ' + cleanForLog(outcome.reason, REASON_ECHO_MAX_BYTES),
               ERROR_MESSAGE_MAX_BYTES,
            ),
         );
      }
      return createCallTool({
         registry,
         timeoutMs,
         slots,
      })(
         {
            name: params.name,
            arguments: params.args,
         },
         invocation,
      );
   };
}
