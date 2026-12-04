// @vitest-environment node
/**
 * The real client approval chain of an agent GM client against the real sidecar and an MCP SDK client: each call
 * builds a call approval over the shipped approval service, which asks through the sidecar, which puts the question to
 * the MCP session that made the call. Turn grants are held by the client per session.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVAL_DENIED } from '../../shared/writePermissions.js';
import { approvalService, setApprovalSocket } from '../../src/bridge/approvals/approvalService.js';
import { approveWrite, createCallApproval } from '../../src/bridge/approvals/callApproval.js';
import { needOf } from '../../src/bridge/approvals/needs.js';
import { createHarness, entry } from './mcpHarness.js';

/** @typedef {import('@modelcontextprotocol/sdk/client/index.js').Client} Client */

/** @typedef {import('@modelcontextprotocol/sdk/types.js').ElicitResult} ElicitResult */

// The one world document every call changes.
const ACTOR = {
   uuid: 'Actor.MOCKACTOR0000001',
   id: 'MOCKACTOR0000001',
   documentName: 'Actor',
   name: 'MOCK_ACTOR',
};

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
 * Call `mock_write`.
 * @param {Client} client - The SDK client.
 * @returns {Promise<{ isError?: boolean, content: { text: string }[] }>} The tool result.
 */
function callWrite(client) {
   return client.callTool({
      name: 'mock_write',
      arguments: { text: 'MOCK_TEXT' },
   });
}

describe('the client approval stack of an agent GM against the sidecar', () => {
   /** @type {ReturnType<typeof createHarness>} The harness of the running test. */
   let harness;

   /** @type {unknown} The `game` global before the test, put back afterwards. */
   let savedGame;

   beforeEach(() => {
      savedGame = globalThis.game;
      // The approval service reads the endpoint kind at each request; this client is an agent.
      globalThis.game = {
         settings: {
            get: (namespace, key) => (namespace === 'wiretap' && key === 'endpointKind' ? 'agent' : undefined),
         },
      };
   });

   afterEach(async () => {
      await harness.cleanup();
      globalThis.game = savedGame;
   });

   /**
    * Start the sidecar and connect a fake agent GM whose every invocation runs the real call approval over the
    * shipped approval service: one world-change need, `approveWrite` with a reason, then the ack `written` or the
    * thrown error's code and text.
    * @returns {Promise<{ invokes: object[], writes: string[] }>} The invocations the GM received and the request id
    * of each call that wrote.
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
               await approveWrite(
                  approval,
                  {
                     dryRun: false,
                     reason: 'MOCK_REASON',
                  },
                  async (needs) => {
                     needs.add(needOf(ACTOR, 'world', 'change'));
                  },
               );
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
      await gm.register([entry('mock_write', { mutates: true })]);
      return {
         invokes: gm.invokes,
         writes,
      };
   }

   it('writes after Approve this request', async () => {
      await startAgentGm();
      /** @type {import('vitest').Mock} The client's answerer. */
      const onElicit = vi.fn(() => choose('Approve this request'));
      const { client } = await harness.connectClient('', { onElicit });
      expect(textOf(await callWrite(client))).toBe('written');
      expect(onElicit).toHaveBeenCalledTimes(1);
      expect(onElicit.mock.calls[0][0].params.message).toContain('MOCK_REASON');
   });

   it('a turn grant answers the next call with no question', async () => {
      await startAgentGm();
      /** @type {import('vitest').Mock} The client's answerer. */
      const onElicit = vi.fn(() => choose('Approve for this turn'));
      const { client } = await harness.connectClient('', { onElicit });
      expect(textOf(await callWrite(client))).toBe('written');
      expect(textOf(await callWrite(client))).toBe('written');
      expect(onElicit).toHaveBeenCalledTimes(1);
   });

   it('a turn grant of one session does not cover another', async () => {
      await startAgentGm();
      /** @type {import('vitest').Mock} The first client's answerer. */
      const first = vi.fn(() => choose('Approve for this turn'));
      /** @type {import('vitest').Mock} The second client's answerer. */
      const second = vi.fn(() => choose('Approve this request'));
      const { client: firstClient } = await harness.connectClient('', { onElicit: first });
      const { client: secondClient } = await harness.connectClient('', { onElicit: second });
      expect(textOf(await callWrite(firstClient))).toBe('written');
      expect(textOf(await callWrite(secondClient))).toBe('written');
      expect(first).toHaveBeenCalledTimes(1);
      expect(second).toHaveBeenCalledTimes(1);
   });

   it('asks one question at a time per session and a turn grant answers the waiting call', async () => {
      const { invokes } = await startAgentGm();
      /**
       * Answers the open question; replaced by the question's resolver once it is asked.
       * @type {(result: ElicitResult) => void}
       */
      let answer = () => undefined;
      /**
       * The client's answerer: it holds the first question open until `answer` runs and denies any later one at once,
       * so a second question shows as a failed call rather than a hang.
       * @type {import('vitest').Mock}
       */
      const onElicit = vi.fn(() => {
         if (onElicit.mock.calls.length > 1) {
            return choose('Deny');
         }
         return new Promise((resolve) => {
            answer = resolve;
         });
      });
      const { client } = await harness.connectClient('', { onElicit });
      /** @type {Promise<object>[]} The two calls, started together. */
      const calls = [
         callWrite(client),
         callWrite(client),
      ];
      await vi.waitFor(() => {
         expect(invokes).toHaveLength(2);
         expect(onElicit).toHaveBeenCalledTimes(1);
      }, { timeout: 1000 });
      expect(onElicit).toHaveBeenCalledTimes(1);
      answer(choose('Approve for this turn'));
      /** @type {object[]} The two results. */
      const results = await Promise.all(calls);
      expect(results.map(textOf)).toEqual([
         'written',
         'written',
      ]);
      expect(onElicit).toHaveBeenCalledTimes(1);
   });

   it('refuses with the settings named when the client cannot answer', async () => {
      const { writes } = await startAgentGm();
      const { client } = await harness.connectClient('');
      /** @type {{ isError?: boolean, content: { text: string }[] }} The tool result. */
      const result = await callWrite(client);
      expect(result.isError).toBe(true);
      expect(textOf(result).startsWith(APPROVAL_DENIED)).toBe(true);
      expect(textOf(result)).toContain('worldChanges');
      expect(textOf(result)).toContain('Always allow');
      expect(writes).toEqual([]);
   });

   it('Deny writes nothing', async () => {
      const { writes } = await startAgentGm();
      const { client } = await harness.connectClient('', { onElicit: () => choose('Deny') });
      /** @type {{ isError?: boolean, content: { text: string }[] }} The tool result. */
      const result = await callWrite(client);
      expect(result.isError).toBe(true);
      expect(textOf(result).startsWith(APPROVAL_DENIED)).toBe(true);
      expect(writes).toEqual([]);
   });
});
