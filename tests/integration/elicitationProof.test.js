// @vitest-environment node
import { ElicitResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, describe, expect, it } from 'vitest';
import { createHarness } from './mcpHarness.js';

/** @type {object} The form of the probe question. */
const SCHEMA = {
   type: 'object',
   properties: { choice: { type: 'string', enum: ['Approve this request', 'Deny'] } },
   required: ['choice'],
};

/** @type {object} The answer the probe clients give. */
const ANSWER = {
   action: 'accept',
   content: { choice: 'Approve this request' },
};

/**
 * A tool that asks its caller one form question and returns the answer as JSON. `extra.sendRequest` sends with
 * `relatedRequestId` set to the `tools/call` it serves, so the question travels on that call's response stream.
 * @returns {object} The tool registration.
 */
function askProbeTool() {
   return {
      name: 'ask_probe',
      description: 'Test-local elicitation probe.',
      inputSchema: {},
      mutates: false,
      handler: async (_args, extra) => {
         /** @type {object} The caller's answer. */
         const answer = await extra.sendRequest(
            {
               method: 'elicitation/create',
               params: {
                  mode: 'form',
                  message: 'MOCK_QUESTION',
                  requestedSchema: SCHEMA,
               },
            },
            ElicitResultSchema,
         );
         return { content: [{ type: 'text', text: JSON.stringify(answer) }] };
      },
   };
}

describe('an elicitation related to a pending Wiretap tool call', () => {
   /** @type {ReturnType<typeof createHarness>} The harness of the running test. */
   let harness;

   afterEach(async () => {
      await harness.cleanup();
   });

   it('delivers an elicitation related to a pending tools/call and returns its answer to the tool', async () => {
      harness = createHarness();
      await harness.start({ tools: [askProbeTool()] });
      /** @type {object[]} The parameters of each elicitation the client received. */
      const seen = [];
      const { client } = await harness.connectClient('', {
         onElicit: (request) => {
            seen.push(request.params);
            return ANSWER;
         },
      });
      const result = await client.callTool({
         name: 'ask_probe',
         arguments: {},
      });
      expect(seen).toHaveLength(1);
      expect(seen[0].mode).toBe('form');
      expect(seen[0].message).toBe('MOCK_QUESTION');
      expect(JSON.parse(result.content[0].text)).toEqual(ANSWER);
   });

   it('keeps the call open while the person takes longer than the HTTP request limits', async () => {
      harness = createHarness();
      await harness.start({
         tools: [askProbeTool()],
         limits: {
            requestTimeoutMs: 200,
            headersTimeoutMs: 200,
            timeoutCheckMs: 50,
         },
      });
      const { client } = await harness.connectClient('', {
         onElicit: async () => {
            // A node-side timer standing for a person who answers after the request limits have passed.
            await new Promise((resolve) => setTimeout(resolve, 600));
            return ANSWER;
         },
      });
      const result = await client.callTool({
         name: 'ask_probe',
         arguments: {},
      });
      expect(JSON.parse(result.content[0].text).action).toBe('accept');
   });

   it('asks only the session that made the call', async () => {
      harness = createHarness();
      await harness.start({ tools: [askProbeTool()] });
      /** @type {object[]} The elicitations the calling session received. */
      const first = [];
      /** @type {object[]} The elicitations the other session received. */
      const second = [];
      const { client } = await harness.connectClient('', {
         onElicit: (request) => {
            first.push(request.params);
            return ANSWER;
         },
      });
      await harness.connectClient('', {
         onElicit: (request) => {
            second.push(request.params);
            return ANSWER;
         },
      });
      await client.callTool({
         name: 'ask_probe',
         arguments: {},
      });
      expect(first).toHaveLength(1);
      expect(second).toHaveLength(0);
   });
});
