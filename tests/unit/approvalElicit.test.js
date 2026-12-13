// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { ElicitRequestSchema, ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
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
      request: vi.fn(async () => ({})),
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
});

describe('createApprovalAsk over a real SDK server and client', () => {
   /** @type {Array<Client | Server>} The ends opened by the running test, closed after it. */
   let opened = [];

   afterEach(async () => {
      vi.useRealTimers();
      for (const end of opened) {
         await end.close();
      }
      opened = [];
   });

   /**
    * Connect an SDK server to an SDK client that answers form elicitations but never replies to one, so a question
    * stays open until the server side ends it.
    * @returns {Promise<{ server: Server, client: Client, asked: Promise<void> }>} The two ends and a promise that
    * settles when the client receives the question.
    */
   async function silentPair() {
      /** @type {Server} The server end. */
      const server = new Server(
         {
            name: 'probe',
            version: '0.0.0',
         },
         { capabilities: {} },
      );
      /** @type {Client} The client end, which declares form elicitation. */
      const client = new Client(
         {
            name: 'test',
            version: '0.0.0',
         },
         { capabilities: { elicitation: { form: {} } } },
      );
      opened.push(client, server);
      /**
       * Settle `asked` when the client receives the question.
       * @type {() => void}
       */
      let markAsked = () => {};
      /** @type {Promise<void>} Settles when the client receives the question. */
      const asked = new Promise((resolve) => {
         markAsked = resolve;
      });
      client.setRequestHandler(ElicitRequestSchema, () => {
         markAsked();
         return new Promise(() => {});
      });
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await Promise.all([
         server.connect(serverTransport),
         client.connect(clientTransport),
      ]);
      return {
         server,
         client,
         asked,
      };
   }

   it('ends the first question of a session on the client when the call is aborted', async () => {
      const { server, client } = await silentPair();
      /** @type {PromiseWithResolvers<AbortSignal>} Settles with the signal of the question on the client. */
      const shown = Promise.withResolvers();
      client.setRequestHandler(ElicitRequestSchema, (_request, extra) => {
         shown.resolve(extra.signal);
         return new Promise(() => {});
      });
      const controller = new AbortController();
      const pending = createApprovalAsk(server, 1)({ rows: [ROW] }, controller.signal);
      /** @type {AbortSignal} Aborted when the client takes the question away. */
      const question = await shown.promise;
      controller.abort();
      await pending;
      await vi.waitFor(() => {
         expect(question.aborted).toBe(true);
      });
   });

   it('maps an abort of the call while the question is open to cancelled', async () => {
      const { server, asked } = await silentPair();
      const controller = new AbortController();
      const pending = createApprovalAsk(server, 1)({ rows: [ROW] }, controller.signal);
      await asked;
      controller.abort();
      expect(await pending).toEqual({
         answer: 'deny',
         cause: 'cancelled',
      });
   });

   it('maps the SDK running out the wait, with the call not aborted, to timeout', async () => {
      const { server, asked } = await silentPair();
      vi.useFakeTimers({
         toFake: [
            'setTimeout',
            'clearTimeout',
         ],
      });
      const signal = new AbortController().signal;
      const pending = createApprovalAsk(server, 1)({ rows: [ROW] }, signal);
      await asked;
      await vi.advanceTimersByTimeAsync(120_000);
      expect(signal.aborted).toBe(false);
      expect(await pending).toEqual({
         answer: 'deny',
         cause: 'timeout',
      });
   });

   it('maps a stream closed while the question is open to cancelled', async () => {
      const { server, client, asked } = await silentPair();
      const pending = createApprovalAsk(server, 1)({ rows: [ROW] }, new AbortController().signal);
      await asked;
      await client.close();
      expect(await pending).toEqual({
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

   it('puts the detail after the row lines and before the reason', () => {
      /** @type {string} The line of the one row. */
      const rowLine = '- World changes: 1 (Actor): MOCK_ACTOR';
      const text = elicitationMessage({
         rows: [ROW],
         detail: 'update_matching: 3 Item documents',
         reason: 'raise prices',
      });
      expect(text.indexOf(rowLine)).toBeGreaterThan(-1);
      expect(text.indexOf('update_matching: 3 Item documents')).toBeGreaterThan(text.indexOf(rowLine));
      expect(text.indexOf('raise prices')).toBeGreaterThan(text.indexOf('update_matching: 3 Item documents'));
   });

   it('never cuts the detail, and cuts the reason to fit 2,000 bytes beside the header and rows', () => {
      /** @type {string} A detail of 3,000 bytes, longer than the whole bound. */
      const detail = textOf('MOCK_DETAIL_', 3000);
      /** @type {import('../../shared/approvalAsk.js').SummaryRow[]} Rows that fit under the bound together. */
      const rows = [
         0,
         1,
         2,
      ].map((index) => longRow(index, 0));
      /** @type {string} The message with the whole detail and a reason too long for the room left. */
      const message = elicitationMessage({
         rows,
         detail,
         reason: '€'.repeat(500),
      });
      expect(message).toContain(`\n\n${detail}\n\nReason: €`);
      expect(message.endsWith('…')).toBe(true);
      /** @type {string} The message without its detail: the header, the rows and the reason. */
      const rest = message.replace(`\n\n${detail}`, '');
      expect(utf8Bytes(rest)).toBeLessThanOrEqual(2000);
      expect(utf8Bytes(rest)).toBeGreaterThan(1990);
   });

   it('keeps the whole detail when the rows alone are cut at the bound', () => {
      /** @type {import('../../shared/approvalAsk.js').SummaryRow[]} Rows that exceed the bound together. */
      const rows = [
         0,
         1,
         2,
         3,
         4,
         5,
      ].map((index) => longRow(index, 3));
      /** @type {string} A detail of 1,500 bytes. */
      const detail = textOf('MOCK_DETAIL_', 1500);
      /** @type {string} The message with the rows cut and the whole detail after them. */
      const message = elicitationMessage({
         rows,
         detail,
         reason: 'MOCK_REASON',
      });
      expect(message.endsWith(`\n\n${detail}`)).toBe(true);
      expect(utf8Bytes(message.slice(0, -`\n\n${detail}`.length))).toBeLessThanOrEqual(2000);
      expect(message).not.toContain('Reason:');
   });

   it('omits the reason line when no reason is given', () => {
      expect(elicitationMessage({ rows: [ROW] })).toBe(`${HEADER}\n- World changes: 1 (Actor): MOCK_ACTOR`);
   });
});
