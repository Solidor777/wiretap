// @vitest-environment node
/**
 * The public change approval of an add-on through the real client approval chain of an agent GM client against the
 * real sidecar and an MCP SDK client: each call builds a call approval over the shipped approval service and runs
 * `approveChange` for one preset, which asks through the sidecar, which puts the question to the MCP session that made
 * the call.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVAL_DENIED } from '../../shared/writePermissions.js';
import { approvalService, setApprovalSocket } from '../../src/bridge/approvals/approvalService.js';
import { approveChange } from '../../src/bridge/approvals/approveChange.js';
import { createCallApproval } from '../../src/bridge/approvals/callApproval.js';
import { createHarness, entry } from './mcpHarness.js';

/** @typedef {import('@modelcontextprotocol/sdk/client/index.js').Client} Client */

/** @typedef {import('@modelcontextprotocol/sdk/types.js').ElicitResult} ElicitResult */

/**
 * Build the form answer that picks a choice.
 * @param {string} choice - The choice's text.
 * @returns {ElicitResult} The accepted form answer.
 */
function choose(choice) {
   return {
      action: 'accept',
      content: { choice },
   };
}

/**
 * Read the text of a tool result.
 * @param {{ content: { text: string }[] }} result - The tool result.
 * @returns {string} The text of its first content item.
 */
function textOf(result) {
   return result.content[0].text;
}

/**
 * Call `mock_save`.
 * @param {Client} client - The SDK client.
 * @returns {Promise<{ isError?: boolean, content: { text: string }[] }>} The tool result.
 */
function callSave(client) {
   return client.callTool({
      name: 'mock_save',
      arguments: { text: 'MOCK_TEXT' },
   });
}

describe('approveChange through the client approval stack of an agent GM against the sidecar', () => {
   /** @type {ReturnType<typeof createHarness>} The harness of the running test. */
   let harness;

   /** @type {unknown} The `game` global before the test, put back afterwards. */
   let savedGame;

   beforeEach(() => {
      savedGame = globalThis.game;
      // The approval service reads the endpoint kind at each request; this client is an agent, and World changes is
      // Ask.
      globalThis.game = {
         settings: {
            get: (namespace, key) => {
               if (namespace !== 'wiretap') {
                  return undefined;
               }
               if (key === 'endpointKind') {
                  return 'agent';
               }
               return key === 'worldChanges' ? 'ask' : undefined;
            },
         },
      };
   });

   afterEach(async () => {
      await harness.cleanup();
      globalThis.game = savedGame;
   });

   /**
    * Start the sidecar and connect a fake agent GM whose every invocation runs the real call approval over the
    * shipped approval service: `approveChange` for one light preset owned by wiretap-lumen, with a reason and a
    * detail, then the ack `written` or the thrown error's code and text.
    * @returns {Promise<{ invokes: object[], writes: string[] }>} The invocations the GM received and the request id
    * of each call that passed its approval.
    */
   async function startAgentGm() {
      harness = createHarness();
      await harness.start();
      /** @type {string[]} The request id of each call that passed its approval and wrote. */
      const writes = [];
      const gm = await harness.connectGm({
         kind: 'agent',
         answer: async (request) => {
            /** @type {import('../../src/bridge/approvals/callApproval.js').CallApproval} The call's approval. */
            const approval = createCallApproval({
               connection: request.connection,
               requestId: request.requestId,
               signal: new AbortController().signal,
               wait: {
                  pause() {},
                  resume() {},
               },
               service: approvalService,
            });
            try {
               await approveChange({
                  area: 'world',
                  action: 'change',
                  items: [{
                     label: 'MOCK_PRESET',
                     type: 'Light preset',
                  }],
                  reason: 'MOCK_REASON',
                  detail: 'New preset: bright=2',
               }, {
                  approval,
                  owner: 'wiretap-lumen',
               });
               writes.push(request.requestId);
               return {
                  ok: true,
                  result: 'written',
               };
            } catch (error) {
               return {
                  ok: false,
                  error: {
                     code: error.code,
                     message: error.message,
                  },
               };
            }
         },
      });
      setApprovalSocket(gm.socket);
      await gm.register([entry('mock_save', { mutates: true })]);
      return {
         invokes: gm.invokes,
         writes,
      };
   }

   it('the agent client question names the item and its type, the detail and the reason', async () => {
      await startAgentGm();
      /** @type {import('vitest').Mock} The client's answerer. */
      const onElicit = vi.fn(() => choose('Approve this request'));
      const { client } = await harness.connectClient('', { onElicit });
      expect(textOf(await callSave(client))).toBe('written');
      expect(onElicit).toHaveBeenCalledTimes(1);
      /** @type {string} The question's text. */
      const message = onElicit.mock.calls[0][0].params.message;
      expect(message).toContain(': 1 (Light preset): MOCK_PRESET');
      expect(message).toContain('New preset: bright=2');
      expect(message).toContain('MOCK_REASON');
   });

   it('Approve for this turn answers the next call with no question', async () => {
      await startAgentGm();
      /** @type {import('vitest').Mock} The client's answerer. */
      const onElicit = vi.fn(() => choose('Approve for this turn'));
      const { client } = await harness.connectClient('', { onElicit });
      expect(textOf(await callSave(client))).toBe('written');
      expect(textOf(await callSave(client))).toBe('written');
      expect(onElicit).toHaveBeenCalledTimes(1);
   });

   it('Deny refuses with APPROVAL_DENIED and writes nothing', async () => {
      const { writes } = await startAgentGm();
      const { client } = await harness.connectClient('', { onElicit: () => choose('Deny') });
      /** @type {{ isError?: boolean, content: { text: string }[] }} The tool result. */
      const result = await callSave(client);
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain(APPROVAL_DENIED);
      expect(writes).toEqual([]);
   });
});
