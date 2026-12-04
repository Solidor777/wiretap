// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { createApprovalAsk, elicitationMessage } from '../../server/approvalElicit.ts';
import { utf8Bytes } from '../../shared/utf8.js';

/**
 * A summary row for one world change of one actor.
 * @type {import('../../shared/approvalAsk.js').SummaryRow}
 */
const ROW = {
   area: 'world',
   action: 'change',
   count: 1,
   types: ['Actor'],
   names: ['MOCK_ACTOR'],
   more: 0,
   containers: [],
};

/**
 * The first line of every approval question.
 * @type {string}
 */
const HEADER = "Wiretap: the agent's Foundry browser asks to make these changes.";

/**
 * Build a fake MCP server holding the client capabilities and the answer of its elicitation.
 * @param {object | undefined} caps - The client capabilities the server reports.
 * @param {object | Error} result - The elicitation result, or the error the elicitation rejects with.
 * @returns {any} The fake server, standing in for an SDK `Server`.
 */
function fakeServer(caps, result) {
   return {
      getClientCapabilities: () => caps,
      elicitInput: vi.fn(async () => {
         if (result instanceof Error) {
            throw result;
         }
         return result;
      }),
   };
}

/**
 * Ask one question through a server that supports form elicitation and answers with a result.
 * @param {object | Error} result - The elicitation result, or the error it rejects with.
 * @returns {Promise<import('../../shared/protocol.js').BridgeApprovalAskAck>} The ack.
 */
function askWith(result) {
   /** @type {any} The fake server. */
   const server = fakeServer({ elicitation: { form: {} } }, result);
   return createApprovalAsk(server, 'MOCK_REQUEST')({ rows: [ROW] }, new AbortController().signal);
}

/**
 * Build a text of an exact UTF-8 byte length from one-byte characters.
 * @param {string} prefix - The start of the text.
 * @param {number} bytes - The byte length of the result.
 * @returns {string} The prefix padded with 'x' to the byte length.
 */
function textOf(prefix, bytes) {
   return prefix + 'x'.repeat(bytes - prefix.length);
}

/**
 * Build a summary row of five 64-byte names and a number of 64-byte containers.
 * @param {number} index - The row's index, which makes its names distinct.
 * @param {number} containers - How many containers the row lists.
 * @returns {import('../../shared/approvalAsk.js').SummaryRow} A maps delete row of nine walls, five named.
 */
function longRow(index, containers) {
   return {
      area: 'maps',
      action: 'delete',
      count: 9,
      types: ['Wall'],
      names: [
         0,
         1,
         2,
         3,
         4,
      ].map((name) => textOf(`MOCK_NAME_${index}_${name}_`, 64)),
      more: 4,
      containers: Array.from({ length: containers }, (_, slot) => textOf(`MOCK_SCENE_${index}_${slot}_`, 64)),
   };
}

describe('createApprovalAsk', () => {
   it('asks with a form related to the pending request and maps Approve for this turn', async () => {
      /** @type {any} The fake server. */
      const server = fakeServer(
         { elicitation: { form: {} } },
         {
            action: 'accept',
            content: { choice: 'Approve for this turn' },
         },
      );
      const ask = createApprovalAsk(server, 7);
      const signal = new AbortController().signal;
      const ack = await ask(
         {
            rows: [ROW],
            reason: 'MOCK_REASON',
         },
         signal,
      );
      expect(ack).toEqual({ answer: 'turn' });
      const [params, options] = server.elicitInput.mock.calls[0];
      expect(params.mode).toBe('form');
      expect(params.requestedSchema.properties.choice.enum).toEqual([
         'Approve this request',
         'Approve for this turn',
         'Deny',
      ]);
      expect(params.requestedSchema.required).toEqual(['choice']);
      expect(params.message).toBe(elicitationMessage({
         rows: [ROW],
         reason: 'MOCK_REASON',
      }));
      expect(options).toEqual({
         relatedRequestId: 7,
         signal,
         timeout: 120_000,
      });
   });

   it('maps Approve this request to once', async () => {
      expect(await askWith({
         action: 'accept',
         content: { choice: 'Approve this request' },
      })).toEqual({ answer: 'once' });
   });

   it('maps Deny, decline and cancel to a denied deny', async () => {
      /** @type {object[]} The three results that deny. */
      const results = [
         {
            action: 'accept',
            content: { choice: 'Deny' },
         },
         { action: 'decline' },
         { action: 'cancel' },
      ];
      for (const result of results) {
         expect(await askWith(result)).toEqual({
            answer: 'deny',
            cause: 'denied',
         });
      }
   });

   it('maps an unknown choice to a denied deny', async () => {
      expect(await askWith({
         action: 'accept',
         content: { choice: 'MOCK_OTHER' },
      })).toEqual({
         answer: 'deny',
         cause: 'denied',
      });
   });

   it('refuses at once when the client cannot answer a form', async () => {
      for (const caps of [
         {},
         undefined,
      ]) {
         /** @type {any} The fake server. */
         const server = fakeServer(caps, { action: 'accept' });
         const ack = await createApprovalAsk(server, 1)({ rows: [ROW] }, new AbortController().signal);
         expect(ack).toEqual({
            answer: 'deny',
            cause: 'unsupported',
         });
         expect(server.elicitInput).not.toHaveBeenCalled();
      }
   });

   it('sends nothing for an already aborted call', async () => {
      /** @type {any} The fake server. */
      const server = fakeServer({ elicitation: { form: {} } }, { action: 'accept' });
      const controller = new AbortController();
      controller.abort();
      const ack = await createApprovalAsk(server, 1)({ rows: [ROW] }, controller.signal);
      expect(ack).toEqual({
         answer: 'deny',
         cause: 'cancelled',
      });
      expect(server.elicitInput).not.toHaveBeenCalled();
   });

   it('maps a request timeout to timeout', async () => {
      expect(await askWith(new McpError(ErrorCode.RequestTimeout, 'x'))).toEqual({
         answer: 'deny',
         cause: 'timeout',
      });
   });

   it('maps an abort or a closed stream to cancelled', async () => {
      expect(await askWith(new Error('AbortError'))).toEqual({
         answer: 'deny',
         cause: 'cancelled',
      });
   });
});

describe('elicitationMessage', () => {
   it('lists each row and the reason as plain text', () => {
      const message = elicitationMessage({
         rows: [
            {
               area: 'world',
               action: 'change',
               count: 2,
               types: ['Actor'],
               names: [
                  'MOCK_A',
                  'MOCK_B',
               ],
               more: 3,
               containers: [],
            },
            {
               area: 'maps',
               action: 'delete',
               count: 1,
               types: ['Wall'],
               names: [],
               more: 0,
               containers: ['MOCK_SCENE'],
            },
         ],
         reason: 'MOCK_REASON',
      });
      expect(message.startsWith(`${HEADER}\n`)).toBe(true);
      expect(message).toContain('- World changes: 2 (Actor): MOCK_A, MOCK_B and 3 more');
      expect(message).toContain('- Maps deletes: 1 (Wall) in MOCK_SCENE');
      expect(message).toContain('\n\nReason: MOCK_REASON');
   });

   it('keeps the rows whole and cuts a long reason to stay within 2,000 bytes', () => {
      /** @type {import('../../shared/approvalAsk.js').SummaryRow[]} Rows that fit under the bound together. */
      const rows = [
         0,
         1,
         2,
      ].map((index) => longRow(index, 0));
      const message = elicitationMessage({
         rows,
         reason: '€'.repeat(500),
      });
      expect(utf8Bytes(message)).toBeLessThanOrEqual(2000);
      for (const row of rows) {
         expect(message).toContain(`- Maps deletes: 9 (Wall): ${row.names.join(', ')} and 4 more\n`);
      }
      expect(message).toContain('\n\nReason: €');
      expect(message.endsWith('…')).toBe(true);
   });

   it('cuts rows that alone exceed 2,000 bytes at the bound', () => {
      /** @type {import('../../shared/approvalAsk.js').SummaryRow[]} Rows that exceed the bound together. */
      const rows = [
         0,
         1,
         2,
         3,
         4,
         5,
      ].map((index) => longRow(index, 3));
      const message = elicitationMessage({
         rows,
         reason: 'MOCK_REASON',
      });
      expect(utf8Bytes(message)).toBeLessThanOrEqual(2000);
      expect(utf8Bytes(message)).toBeGreaterThan(1990);
      expect(message.startsWith(`${HEADER}\n- Maps deletes: 9 (Wall): ${rows[0].names.join(', ')}`)).toBe(true);
      expect(message).not.toContain('Reason:');
   });

   it('omits the reason line when no reason is given', () => {
      expect(elicitationMessage({ rows: [ROW] })).toBe(`${HEADER}\n- World changes: 1 (Actor): MOCK_ACTOR`);
   });
});
