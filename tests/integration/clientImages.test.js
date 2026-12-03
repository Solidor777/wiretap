// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closedGateState } from '../../shared/gates.js';
import { script } from '../unit/scriptFixtures.js';
import { createHarness } from './mcpHarness.js';

/**
 * Build a base64 PNG consisting of the signature and an IHDR chunk of a 2x2 image.
 * @returns {string} The base64 text.
 */
function tinyPng() {
   /** @type {Buffer} The 33 header bytes. */
   const bytes = Buffer.alloc(33);
   Buffer.from('89504e470d0a1a0a', 'hex').copy(bytes, 0);
   bytes.writeUInt32BE(13, 8);
   bytes.write('IHDR', 12, 'ascii');
   bytes.writeUInt32BE(2, 16);
   bytes.writeUInt32BE(2, 20);
   return bytes.toString('base64');
}

/** @type {string} The 2x2 PNG the fake GM client acks. */
const PNG_DATA = tinyPng();

/** @type {object} The `save_script` arguments of the saved tool `agent__shot`. */
const SAVE = {
   name: 'shot',
   description: 'Take a picture.',
   inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
   },
   code: 'return { ok: true };',
   requires: 'api',
   mutates: false,
};

describe('images acked by a GM client reach the agent as image items', () => {
   /** @type {ReturnType<typeof createHarness>} The harness of the running test. */
   let harness;

   /** @type {unknown} The `images` field the fake GM client acks next, or undefined for none. */
   let ackedImages;

   beforeEach(() => {
      ackedImages = undefined;
      harness = createHarness();
   });

   afterEach(async () => {
      await harness.cleanup();
   });

   /**
    * Start the harness with a fake GM client that acks `{ ok: true }` and the current images, and register `shot`.
    * @returns {Promise<{ client: import('@modelcontextprotocol/sdk/client/index.js').Client }>} The SDK client.
    */
   async function setup() {
      await harness.start();
      /** @type {Awaited<ReturnType<typeof harness.connectGm>>} The fake GM client. */
      const gm = await harness.connectGm({
         answer: () => ({
            ok: true,
            result: { ok: true },
            images: ackedImages,
         }),
      });
      await gm.register([
         script('shot', {
            inputSchema: {
               type: 'object',
               properties: {},
               additionalProperties: false,
            },
         }),
      ]);
      await gm.pushGates({
         ...closedGateState(),
         allowAgentScripts: true,
      });
      return harness.connectClient();
   }

   it('returns a registry tool image to the agent as an image item', async () => {
      ackedImages = [
         {
            data: PNG_DATA,
            mimeType: 'image/png',
         },
      ];
      const { client } = await setup();
      await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('shot');
      const result = await client.callTool({
         name: 'shot',
         arguments: {},
      });
      expect(result.isError).toBeUndefined();
      expect(result.content).toEqual([
         {
            type: 'text',
            text: '{"ok":true}',
         },
         {
            type: 'image',
            data: PNG_DATA,
            mimeType: 'image/png',
         },
      ]);
   });

   it('refuses a client image that is not PNG through the enforcer', async () => {
      ackedImages = [
         {
            data: PNG_DATA,
            mimeType: 'image/jpeg',
         },
      ];
      const { client } = await setup();
      await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('shot');
      const result = await client.callTool({
         name: 'shot',
         arguments: {},
      });
      expect(result.isError).toBe(true);
      expect(result.content[0].text.startsWith('IMAGE_LIMIT:')).toBe(true);
   });

   it('returns an agent-saved script image to the agent', async () => {
      ackedImages = [
         {
            data: PNG_DATA,
            mimeType: 'image/png',
         },
      ];
      const { client } = await setup();
      await client.callTool({
         name: 'save_script',
         arguments: SAVE,
      });
      await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('agent__shot');
      const result = await client.callTool({
         name: 'agent__shot',
         arguments: {},
      });
      expect(result.isError).toBeUndefined();
      expect(result.content).toEqual([
         {
            type: 'text',
            text: '{"ok":true}',
         },
         {
            type: 'image',
            data: PNG_DATA,
            mimeType: 'image/png',
         },
      ]);
   });

   it('refuses a malformed images ack without passing anything on', async () => {
      ackedImages = 'x';
      const { client } = await setup();
      await expect.poll(() => harness.toolNames(client), { timeout: 1000 }).toContain('shot');
      const result = await client.callTool({
         name: 'shot',
         arguments: {},
      });
      expect(result.isError).toBe(true);
      expect(result.content).toEqual([
         {
            type: 'text',
            text: 'OP_FAILED: The client acked malformed images.',
         },
      ]);
   });
});
