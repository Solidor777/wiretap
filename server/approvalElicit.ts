import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
   EmptyResultSchema,
   ErrorCode,
   McpError,
   type ElicitResult,
   type RequestId,
} from '@modelcontextprotocol/sdk/types.js';
import type { SummaryRow } from '../shared/approvalAsk.js';
import type { BridgeApprovalAskAck } from '../shared/protocol.js';
import { truncateUtf8, utf8Bytes } from '../shared/utf8.js';
import { APPROVAL_WAIT_MS, type WriteAction, type WriteArea } from '../shared/writePermissions.js';

/** One approval question: the summary rows of the writes to approve, the tool's detail and the agent's own reason. */
export type ApprovalQuestion = {
   // The summary rows, one per area and action.
   rows: SummaryRow[];
   // The tool's own account of the writes (the count, the filter and the changes), shown as plain text.
   detail?: string;
   // The agent's reason for the writes, shown as plain text.
   reason?: string;
};

/** Put one approval question to the person behind one MCP request; answers once and never throws. */
export type ApprovalAsk = (question: ApprovalQuestion, signal: AbortSignal) => Promise<BridgeApprovalAskAck>;

/** Build the approval ask of the MCP request a tool handler serves, from the handler's request context. */
export type AskFor = (extra: { requestId: RequestId }) => ApprovalAsk;

// The most UTF-8 bytes of an approval question's header, row lines and reason; the detail is never cut.
export const ELICITATION_MAX_BYTES: number = 2000;

// The choice that approves the writes of this request only.
export const APPROVAL_CHOICE_ONCE: string = 'Approve this request';

// The choice that approves the asked areas and actions for this MCP session's turn.
export const APPROVAL_CHOICE_TURN: string = 'Approve for this turn';

// The choice that denies the writes.
export const APPROVAL_CHOICE_DENY: string = 'Deny';

// The first line of every approval question.
const MESSAGE_HEADER: string = "Wiretap: the agent's Foundry browser asks to make these changes.";

// The text between the row lines and the detail.
const DETAIL_PREFIX: string = '\n\n';

// The text between the row lines (or the detail) and the reason.
const REASON_PREFIX: string = '\n\nReason: ';

// The label of each write area in a row line.
const AREA_LABELS: Record<WriteArea, string> = {
   world: 'World',
   maps: 'Maps',
   compendiums: 'Compendiums',
};

// The label of each write action in a row line.
const ACTION_LABELS: Record<WriteAction, string> = {
   change: 'changes',
   delete: 'deletes',
};

// The form the question asks the person to fill: one required choice among the three answers.
export const approvalRequestedSchema = {
   type: 'object' as const,
   properties: {
      choice: {
         type: 'string' as const,
         title: 'Your answer',
         enum: [
            APPROVAL_CHOICE_ONCE,
            APPROVAL_CHOICE_TURN,
            APPROVAL_CHOICE_DENY,
         ],
      },
   },
   required: ['choice'],
};

// The servers that have sent their client a request, so their next request id is not 0.
const startedServers: WeakSet<Server> = new WeakSet();

/**
 * Use up request id 0 of a session with a ping before its first question. The SDK numbers a server's requests from 0,
 * and an SDK client ignores a cancel notice that names id 0 (`Protocol#_oncancel` of `@modelcontextprotocol/sdk`
 * 1.29.0), so a question with that id would stay on screen after it ended. Nothing waits for the ping's reply.
 * @param {Server} server - The session's low-level MCP server.
 * @param {RequestId} relatedRequestId - The pending tool call whose stream carries the ping.
 * @returns {void}
 */
function skipRequestIdZero(server: Server, relatedRequestId: RequestId): void {
   if (startedServers.has(server)) {
      return;
   }
   startedServers.add(server);
   server.request({ method: 'ping' }, EmptyResultSchema, { relatedRequestId }).catch(() => undefined);
}

/**
 * Tell whether the MCP client of a session declared that it answers form elicitations. An empty `elicitation`
 * capability counts as form support: the SDK reads `elicitation: {}` as `{ form: {} }`.
 * @param {Server} server - The session's low-level MCP server, initialized.
 * @returns {boolean} Whether a form question can be put to the client.
 */
export function supportsFormElicitation(server: Server): boolean {
   return server.getClientCapabilities()?.elicitation?.form !== undefined;
}

/**
 * Word one summary row as a line of the question.
 * @param {SummaryRow} row - The row.
 * @returns {string} The line, `- <Area> <action>: <count> (<types>)` with the names, the count not named and the
 * containers when there are any.
 */
function rowLine(row: SummaryRow): string {
   // The line built so far.
   let line: string = `- ${AREA_LABELS[row.area]} ${ACTION_LABELS[row.action]}: ${row.count} (${row.types.join(', ')})`;
   if (row.names.length > 0) {
      line += `: ${row.names.join(', ')}`;
      if (row.more > 0) {
         line += ` and ${row.more} more`;
      }
   }
   if (row.containers.length > 0) {
      line += ` in ${row.containers.join(', ')}`;
   }
   return line;
}

/**
 * Word an approval question as plain text: the row lines, then the detail, then the reason. The detail is kept whole,
 * whatever its length; the header, the row lines and the reason together take at most `ELICITATION_MAX_BYTES` UTF-8
 * bytes. When they are too long the reason is cut; when the row lines alone are too long they are cut at the bound
 * and the reason is left out.
 * @param {ApprovalQuestion} question - The rows, the detail and the reason.
 * @returns {string} The message.
 */
export function elicitationMessage(question: ApprovalQuestion): string {
   // The header and the row lines, which are kept whole whenever they fit.
   const head: string = [
      MESSAGE_HEADER,
      ...question.rows.map(rowLine),
   ].join('\n');
   // The header and the row lines, cut at the bound when they alone are too long.
   const rows: string = truncateUtf8(head, ELICITATION_MAX_BYTES);
   // The bytes left for the reason after the header, the row lines and the reason prefix.
   const reasonRoom: number = ELICITATION_MAX_BYTES - utf8Bytes(rows) - utf8Bytes(REASON_PREFIX);
   // The reason cut to the room left; empty when there is no reason or no room for it.
   const reason: string = truncateUtf8(question.reason ?? '', reasonRoom);
   // The header, the row lines and the whole detail when there is one.
   const body: string = question.detail ? rows + DETAIL_PREFIX + question.detail : rows;
   if (reason === '') {
      return body;
   }
   return body + REASON_PREFIX + reason;
}

/**
 * Map an elicitation result to an approval answer: an accepted known approve choice approves, anything else denies.
 * @param {ElicitResult} result - The client's answer.
 * @returns {BridgeApprovalAskAck} The ack.
 */
function answerOf(result: ElicitResult): BridgeApprovalAskAck {
   if (result.action === 'accept') {
      // The choice the person picked.
      const choice: unknown = result.content?.choice;
      if (choice === APPROVAL_CHOICE_ONCE) {
         return { answer: 'once' };
      }
      if (choice === APPROVAL_CHOICE_TURN) {
         return { answer: 'turn' };
      }
   }
   return {
      answer: 'deny',
      cause: 'denied',
   };
}

/**
 * Build the approval ask of one pending MCP request: it puts the question to that request's client as a form
 * elicitation related to the request, so the client shows it beside the call, and maps every outcome to an ack.
 * @param {Server} server - The low-level MCP server of the request's session.
 * @param {RequestId} relatedRequestId - The JSON-RPC id of the pending tool call the question belongs to.
 * @returns {ApprovalAsk} The ask; it answers once and never throws.
 */
export function createApprovalAsk(server: Server, relatedRequestId: RequestId): ApprovalAsk {
   return async (question: ApprovalQuestion, signal: AbortSignal): Promise<BridgeApprovalAskAck> => {
      if (signal.aborted) {
         return {
            answer: 'deny',
            cause: 'cancelled',
         };
      }
      // A client that cannot show a form is refused at once, so a write never waits on a question nobody sees.
      if (!supportsFormElicitation(server)) {
         return {
            answer: 'deny',
            cause: 'unsupported',
         };
      }
      try {
         skipRequestIdZero(server, relatedRequestId);
         // The client's answer to the form.
         const result: ElicitResult = await server.elicitInput(
            {
               mode: 'form',
               message: elicitationMessage(question),
               requestedSchema: approvalRequestedSchema,
            },
            {
               relatedRequestId,
               signal,
               timeout: APPROVAL_WAIT_MS,
            },
         );
         return answerOf(result);
      } catch (error) {
         // The SDK rejects an aborted request with a RequestTimeout McpError too, so the signal is read first: an
         // aborted call is cancelled. With the signal not aborted, a RequestTimeout McpError is the SDK's own wait
         // running out; any other error (a ConnectionClosed McpError when the stream closes) cancels.
         if (signal.aborted) {
            return {
               answer: 'deny',
               cause: 'cancelled',
            };
         }
         if (error instanceof McpError && error.code === ErrorCode.RequestTimeout) {
            return {
               answer: 'deny',
               cause: 'timeout',
            };
         }
         return {
            answer: 'deny',
            cause: 'cancelled',
         };
      }
   };
}
