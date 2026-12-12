import { bindCore, scriptCore } from '~/bridge/scripts/core.js';
import { shape } from '~/bridge/scripts/shape.js';

/**
 * @typedef {object} ScriptContext
 * @property {typeof scriptCore & { recordWritten?: (uuids: string[]) => void }} core - The core operations; gated
 * categories apply their gates inside and a write that needs approval asks through the call's own approval.
 * `recordWritten` is present only for Wiretap's own shipped scripts.
 * @property {typeof shape} shape - Result shaping: compact view, projection, path slices, ack and `images` (pairs a
 * result with PNG images).
 * @property {AbortSignal} signal - Aborts when the call times out; a long handler should stop on it.
 * @property {(line: string) => void} log - Writes one line to the registry's log sink; never throws.
 * @property {{ document: Document }} [dom] - Present only for a script that declares `requires: 'dom'`.
 */

/**
 * Build the frozen execution context of one script call.
 * @param {import('$shared/scripts.js').ScriptDefinition} definition - The called script's definition.
 * @param {AbortSignal} signal - The call's abort signal.
 * @param {(line: string) => void} log - The registry's log sink.
 * @param {import('~/bridge/approvals/callApproval.js').CallApproval} [approval] - The call's approval state; when
 * given, `core` is the core table bound to it and to the tool's module (`wiretap` for a tool with no `moduleId`),
 * else the plain `scriptCore`.
 * @param {boolean} [shipped] - Whether the script is one of Wiretap's own, which alone get `core.recordWritten`.
 * @returns {Readonly<ScriptContext>} The context; `dom` exists only when the script requires the DOM.
 */
export function buildContext(definition, signal, log, approval, shipped = false) {
   return Object.freeze({
      core: approval === undefined ? scriptCore : bindCore(approval, definition.moduleId ?? 'wiretap', shipped),
      shape,
      signal,
      log,
      ...(definition.requires === 'dom' ? { dom: Object.freeze({ document: globalThis.document }) } : {}),
   });
}
