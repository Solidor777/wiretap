// @vitest-environment node
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { afterEach, describe, expect, it } from 'vitest';

describe('the elicitation capability as the SDK server reads it', () => {
   /** @type {Array<Client | Server>} The ends opened by the running test, closed after it. */
   let opened = [];

   afterEach(async () => {
      for (const end of opened) {
         await end.close();
      }
      opened = [];
   });

   /**
    * Connect a bare SDK server and client over a linked in-memory pair and read the client capabilities the server
    * holds after the handshake.
    * @param {object} capabilities - The capabilities the client declares.
    * @returns {Promise<object | undefined>} The client capabilities as the server stores them.
    */
   async function capabilitiesSeen(capabilities) {
      /** @type {Server} The server end. */
      const server = new Server(
         {
            name: 'probe',
            version: '0.0.0',
         },
         { capabilities: {} },
      );
      /** @type {Client} The client end. */
      const client = new Client(
         {
            name: 'test',
            version: '0.0.0',
         },
         { capabilities },
      );
      opened.push(client, server);
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await Promise.all([
         server.connect(serverTransport),
         client.connect(clientTransport),
      ]);
      return server.getClientCapabilities();
   }

   it('reads an empty elicitation capability as form elicitation', async () => {
      const caps = await capabilitiesSeen({ elicitation: {} });
      expect(caps.elicitation?.form).toEqual({});
   });

   it('reads elicitation with form as form elicitation', async () => {
      const caps = await capabilitiesSeen({ elicitation: { form: {} } });
      expect(caps.elicitation?.form).toBeDefined();
   });

   it('reads a client without elicitation as unable to answer', async () => {
      const caps = await capabilitiesSeen({});
      expect(caps.elicitation).toBeUndefined();
   });
});
