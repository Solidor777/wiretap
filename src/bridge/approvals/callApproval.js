import {
   APPROVAL_DENIED,
   APPROVAL_STALE,
   DETAIL_WARN_CHARS,
   REASON_MAX_CHARS,
   TURN_GRANT_MS,
   permissionDenial,
   permissionSetting,
   sanitizePermission,
} from '$shared/writePermissions.js';
import { GATE_DENIED } from '$shared/protocol.js';
import { codePointLength } from '$shared/schemaValidate.js';
import { ScriptError } from '~/bridge/scripts/registry.js';
import { createNeedList, needKey, needOf, summarizeNeeds } from '~/bridge/approvals/needs.js';

/**
 * @typedef {object} ApprovalRequest
 * @property {string} [requestId] - The `requestId` of the call whose writes need approval; an agent client's question
 * to the sidecar names it.
 * @property {string | undefined} connection - The connection key of the asking MCP session.
 * @property {string[]} keys - The need keys the question asks about.
 * @property {import('$shared/approvalAsk.js').SummaryRow[]} rows - The summary rows the question shows.
 * @property {string | undefined} reason - The agent's reason, shown as plain text.
 * @property {string} [detail] - The tool's own account of the writes, of any length, shown whole as plain text; absent
 * when the tool gave none.
 * @property {AbortSignal | undefined} signal - Aborts the request, which counts as a deny.
 */

/**
 * @typedef {object} ApprovalAnswer
 * @property {'once' | 'turn' | 'deny' | 'covered'} answer - What the person asked chose; `covered` means a
 * grant already covered every key by the time the question came up.
 * @property {'denied' | 'closed' | 'timeout' | 'cancelled' | 'unsupported'} [cause] - Why a deny happened;
 * `unsupported` means the MCP client of an agent client cannot answer approval questions.
 * @property {ApprovalRoute} [route] - Who was asked; the approval queue that asked sets it on every answer.
 */

/**
 * @typedef {'window' | 'client'} ApprovalRoute - Where a question was asked: `window` is the GM's approval window,
 * `client` is the person in the MCP client of an agent client.
 */

/**
 * @typedef {object} ApprovalService
 * @property {(request: ApprovalRequest) => Promise<ApprovalAnswer>} request - Ask the GM's window or the MCP client.
 * @property {import('~/bridge/approvals/grants.js').GrantStore} grants - The turn grants.
 */

/**
 * @typedef {object} CallWait
 * @property {() => void} pause - Stop the call's time limit while an approval is asked.
 * @property {() => void} resume - Start the call's time limit again.
 */

/**
 * @typedef {object} CallApproval
 * @property {Function} uncovered - Takes needs and returns those not approved for this call and not covered by a
 * turn grant.
 * @property {Function} ask - Takes needs, an optional reason and an optional detail, asks the GM or the person in
 * the MCP client about them, throws `APPROVAL_DENIED` on any deny and resolves the route that was asked.
 * @property {() => void} stopIfCancelled - Throws `APPROVAL_DENIED` once the call is cancelled; every write of the
 * call runs it right before it writes, whatever the permission of its area.
 * @property {(uuids: string[]) => void} recordWritten - Records the uuids of documents a write of the call just
 * changed, so the write log can name them when the call fails later; every write of the call runs it right after
 * Foundry answers.
 */

/**
 * Who answers on each route, as a deny text names them at the start of a sentence (`subject`) and after a verb
 * (`object`).
 * @type {Readonly<Record<ApprovalRoute, { subject: string, object: string }>>}
 */
const ANSWERER = Object.freeze({
   window: Object.freeze({
      subject: 'The GM',
      object: 'the GM',
   }),
   client: Object.freeze({
      subject: 'The person in the MCP client',
      object: 'the person in the MCP client',
   }),
});

/**
 * The error text of each deny cause but `unsupported`, worded for who was asked. `closed` comes only from the window.
 * @type {Readonly<Record<string, (answerer: { subject: string, object: string }) => string>>}
 */
const DENY_TEXT = Object.freeze({
   denied: (answerer) => `${answerer.subject} denied this write; nothing was written.`,
   closed: () => 'The GM closed the approval window; nothing was written.',
   timeout: (answerer) => `${answerer.subject} did not answer within 120 s; nothing was written.`,
   cancelled: (answerer) => `The call was cancelled while it waited for ${answerer.object}; nothing was written.`,
});

/**
 * Word the error text of a deny. An `unsupported` deny names the permission settings of the asked keys, so the person
 * knows what to change; at most 256 UTF-8 bytes even with all six settings named. Every other deny names who was
 * asked.
 * @param {ApprovalAnswer['cause']} cause - Why the deny happened; `denied` when undefined.
 * @param {ApprovalRoute} route - Who was asked.
 * @param {string[]} keys - The need keys asked about, `<area>.<action>` or `<area>.<action>@<owner>`.
 * @returns {string} The error text.
 */
function denyText(cause, route, keys) {
   if (cause !== 'unsupported') {
      return DENY_TEXT[cause ?? 'denied'](ANSWERER[route]);
   }
   /** @type {string} The asked settings' names, joined. */
   const settings = keys
      .map((key) => {
         /** @type {string[]} The area and the action the key names, without the owner of an add-on key. */
         const [area, action] = key.split('@')[0].split('.');
         return permissionSetting(
            /** @type {import('$shared/writePermissions.js').WriteArea} */ (area),
            /** @type {import('$shared/writePermissions.js').WriteAction} */ (action),
         );
      })
      .join(', ');
   return `The MCP client cannot answer approval questions. Set ${settings} to Always allow, or open a GM tab.`;
}

/**
 * The error text of a write stopped because its call was cancelled.
 * @type {string}
 */
const CANCELLED_TEXT = 'The call was cancelled; nothing more was written.';

/**
 * Read the permission of an area and action from this client's settings. A missing, unreadable or unknown value is
 * `ask`.
 * @param {import('$shared/writePermissions.js').WriteArea} area - The area of the write.
 * @param {import('$shared/writePermissions.js').WriteAction} action - The action of the write.
 * @returns {import('$shared/writePermissions.js').WritePermission} `allow`, `ask` or `deny`.
 */
export function readPermission(area, action) {
   try {
      return sanitizePermission(game.settings.get('wiretap', permissionSetting(area, action)));
   } catch {
      return 'ask';
   }
}

/**
 * Add the need of a write the update guard does not judge: refused under Always deny, listed under Ask, passed under
 * Always allow. A condition turned off, or one turned on that may replace another, is a change of its actor, though
 * Foundry deletes an effect; a combat removal is a delete of the combatant.
 * @param {import('~/bridge/approvals/needs.js').NeedList} needs - Receives what the call must ask about.
 * @param {object} document - The actor whose condition changes, or the combatant that is deleted.
 * @param {import('$shared/writePermissions.js').WriteArea} area - Where the document lives: `world` or `maps`.
 * @param {import('$shared/writePermissions.js').WriteAction} action - `change` for a condition, `delete` for a
 * combatant.
 * @returns {void}
 * @throws {ScriptError} GATE_DENIED when the area's permission for the action is Always deny.
 */
export function addNeed(needs, document, area, action) {
   /** @type {import('$shared/writePermissions.js').WritePermission} The permission of the write. */
   const permission = readPermission(area, action);
   if (permission === 'deny') {
      throw new ScriptError(GATE_DENIED, permissionDenial(area, action));
   }
   if (permission === 'ask') {
      needs.add(needOf(document, area, action));
   }
}

/**
 * Check the optional `reason` argument of a write tool.
 * @param {unknown} reason - The argument value.
 * @returns {string | undefined} The reason, or undefined when none was given.
 * @throws {ScriptError} `ARGS_INVALID` when the value is not text of at most `REASON_MAX_CHARS` characters.
 */
export function checkReason(reason) {
   if (reason === undefined) {
      return undefined;
   }
   if (typeof reason !== 'string' || codePointLength(reason) > REASON_MAX_CHARS) {
      throw new ScriptError('ARGS_INVALID', `reason must be text of at most ${REASON_MAX_CHARS} characters.`);
   }
   return reason;
}

/**
 * Make the approval state of one tool call: the keys approved during the call, and the way to ask.
 * @param {object} options - The call's approval inputs.
 * @param {string | undefined} options.connection - The connection key of the asking MCP session.
 * @param {string} [options.requestId] - The `requestId` of the call, sent with each question.
 * @param {AbortSignal | undefined} options.signal - The call's invocation signal.
 * @param {CallWait} [options.wait] - Pauses the call's time limit while the person asked decides.
 * @param {ApprovalService} options.service - Asks for approval and holds the turn grants.
 * @param {Set<string>} [options.written] - Receives the uuids the call's writes record, in write order; the bridge
 * reads it when the call fails (default: a set nothing reads, for a call that did not come over the bridge).
 * @param {() => number} [options.now] - The clock in milliseconds (default `Date.now`).
 * @returns {CallApproval} The approval state, shared by every write the call makes.
 */
export function createCallApproval({
   connection,
   requestId,
   signal,
   wait,
   service,
   written = new Set(),
   now = Date.now,
}) {
   /** @type {Set<string>} The need keys approved earlier in this call. */
   const approved = new Set();
   return {
      uncovered(needs) {
         return needs.filter((need) => {
            const key = needKey(need.area, need.action, need.owner);
            return !approved.has(key) && !service.grants.covers(connection, key);
         });
      },
      async ask(needs, reason, detail) {
         /** @type {string[]} The distinct keys asked about, sorted. */
         const keys = [...new Set(needs.map((need) => needKey(need.area, need.action, need.owner)))].sort();
         /** @type {ApprovalRequest} The question to ask. */
         const request = {
            requestId,
            connection,
            keys,
            rows: summarizeNeeds(needs),
            reason,
            signal,
         };
         if (detail !== undefined) {
            request.detail = detail;
         }
         wait?.pause();
         /** @type {ApprovalAnswer} */
         let result;
         try {
            result = await service.request(request);
         } finally {
            wait?.resume();
         }
         if (result.answer === 'deny') {
            throw new ScriptError(
               APPROVAL_DENIED,
               denyText(result.cause, /** @type {ApprovalRoute} */ (result.route), keys),
            );
         }
         for (const key of keys) {
            approved.add(key);
         }
         if (result.answer === 'turn') {
            service.grants.grant(connection, keys, now() + TURN_GRANT_MS);
         }
         return /** @type {ApprovalRoute} */ (result.route);
      },
      // A cancelled call is a failed call to the agent, so nothing it writes after the cancel may happen.
      stopIfCancelled() {
         if (signal?.aborted === true) {
            throw new ScriptError(APPROVAL_DENIED, CANCELLED_TEXT);
         }
      },
      recordWritten(uuids) {
         for (const uuid of uuids) {
            written.add(uuid);
         }
      },
   };
}

/**
 * Word the warning a tool's result starts with when its approval detail is longer than `DETAIL_WARN_CHARS`
 * characters: after a question, it names who was shown the change; for a dry run (no route), it says in advance what a
 * real run's question shows. Both ask the agent to check with the GM about smaller batches.
 * @param {string} detail - The tool's own account of the writes, as the question shows it.
 * @param {ApprovalRoute | undefined} route - Who was asked, or undefined for a dry run.
 * @returns {string | undefined} The warning, or undefined when the detail is not longer than `DETAIL_WARN_CHARS`.
 */
export function longDetailWarning(detail, route) {
   if (detail.length <= DETAIL_WARN_CHARS) {
      return undefined;
   }
   /** @type {string} What the agent is asked to do. */
   const advice = 'Ask the GM whether to make changes like this in smaller batches.';
   if (route === undefined) {
      return `WARNING: this call shows a ${detail.length}-character change to approve when it asks for approval ` +
         `(over ${DETAIL_WARN_CHARS} characters). ${advice}`;
   }
   return `WARNING: ${ANSWERER[route].subject} was shown a ${detail.length}-character change to approve ` +
      `(over ${DETAIL_WARN_CHARS} characters). ${advice}`;
}

/**
 * Run a write's planning around its approval (the GM's window, or the question in the MCP client of an agent client).
 * The order is the safety property: plan and collect needs, return at once for a dry run or when nothing needs asking,
 * ask for what is not yet approved, then plan again and refuse when the documents to write are no longer the ones
 * approved, or when the call was cancelled while it was asked. Nothing is written here; the caller writes with the
 * returned plan, and checks the cancel again right before each write (`stopIfCancelled`).
 * @template T
 * @param {CallApproval | undefined} approval - The call's approval, or undefined when the caller cannot ask.
 * @param {object} options - The write's approval inputs.
 * @param {boolean} options.dryRun - True for a preview, which never asks.
 * @param {string | undefined} options.reason - The agent's reason, shown with the question.
 * @param {string | (() => string)} [options.detail] - The tool's own account of the writes, shown whole with the
 * question, or a function that builds it and is called only when a question is asked, right before the question.
 * @param {string[]} [options.warnings] - Receives `longDetailWarning` when a question is asked with a detail longer
 * than `DETAIL_WARN_CHARS` characters, for the caller to put first in its result.
 * @param {(first: T, second: T) => boolean} [options.samePlan] - Compares the plan made before the question with the
 * plan made after it; false is `APPROVAL_STALE`. It catches a change the need signatures miss, such as an embedded
 * document added or removed under a parent that is written either way.
 * @param {(needs: import('~/bridge/approvals/needs.js').NeedList) => Promise<T>} prepare - Plans the write and adds
 * every need to the list; runs twice when approval is asked.
 * @returns {Promise<T>} The plan to write.
 * @throws {ScriptError} `GATE_DENIED` when the caller cannot ask, `APPROVAL_DENIED` on a deny or a cancel,
 * `APPROVAL_STALE` when the re-plan differs, and any error the detail function throws.
 */
export async function approveWrite(approval, { dryRun, reason, detail, samePlan, warnings }, prepare) {
   const first = createNeedList();
   const plan = await prepare(first);
   if (dryRun || first.size === 0) {
      return plan;
   }
   if (approval === undefined) {
      throw new ScriptError(
         GATE_DENIED,
         "This write needs the GM's approval, and this caller cannot ask for it; nothing was written.",
      );
   }
   const missing = approval.uncovered(first.list());
   if (missing.length === 0) {
      return plan;
   }
   /** @type {string | undefined} The detail shown with the question, built now that a question is asked. */
   const shown = typeof detail === 'function' ? detail() : detail;
   /** @type {ApprovalRoute} Who answered the question, named in the stale text. */
   const route = await approval.ask(missing, reason, shown);
   /** @type {string | undefined} The warning of a long detail, now that it was shown. */
   const warning = shown === undefined ? undefined : longDetailWarning(shown, route);
   if (warning !== undefined) {
      warnings?.push(warning);
   }
   const second = createNeedList();
   const replanned = await prepare(second);
   if (
      second.signature() !== first.signature()
      || approval.uncovered(second.list()).length > 0
      || (samePlan !== undefined && !samePlan(plan, replanned))
   ) {
      throw new ScriptError(
         APPROVAL_STALE,
         `The documents to write changed while ${ANSWERER[route].object} was asked; nothing was written. Call again.`,
      );
   }
   approval.stopIfCancelled();
   return replanned;
}
