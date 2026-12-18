import { describe, expect, it, vi } from 'vitest';
import { BRIDGE_APPROVAL_ASK } from '$shared/protocol.js';
import { APPROVAL_DENIED } from '$shared/writePermissions.js';
import { createCallApproval } from '~/bridge/approvals/callApproval.js';
import { createGrantStore } from '~/bridge/approvals/grants.js';
import { createSidecarApprovals } from '~/bridge/approvals/sidecarApproval.js';

/** @type {string} The connection key of the asking MCP session. */
const KEY = 'K'.repeat(22);

/** @type {string} The connection key of another MCP session. */
const OTHER = 'O'.repeat(22);

/** @type {object} One summary row of the writes to approve. */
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
 * Build a fake socket that records each approval ask and the ack callback it was given.
 * @param {boolean} [connected] - Whether the socket is connected (default true).
 * @returns {{ connected: boolean, emit: import('vitest').Mock, asks: object[] }} The socket and the asks so far, each
 * with its payload and ack.
 */
function fakeSocket(connected = true) {
   /** @type {object[]} The asks emitted so far. */
   const asks = [];
   return {
      connected,
      asks,
      emit: vi.fn((event, payload, ack) => {
         asks.push({
            event,
            payload,
            ack,
         });
      }),
   };
}

/**
 * Build an approval request.
 * @param {object} [overrides] - Fields to replace.
 * @returns {object} A request of the call `r-1` on `KEY` with one need key.
 */
function makeRequest(overrides = {}) {
   return {
      requestId: 'r-1',
      connection: KEY,
      keys: ['world.change'],
      rows: [ROW],
      reason: 'MOCK_REASON',
      signal: new AbortController().signal,
      ...overrides,
   };
}

/**
 * Build sidecar approvals over a fake socket and a fresh grant store.
 * @param {object} [socket] - The socket `getSocket` returns (default a connected fake socket).
 * @returns {{ approvals: object, socket: object, grants: object }} The approvals, the socket and the grants.
 */
function setup(socket = fakeSocket()) {
   const grants = createGrantStore();
   const approvals = createSidecarApprovals({
      grants,
      getSocket: () => socket,
   });
   return {
      approvals,
      socket,
      grants,
   };
}

describe('createSidecarApprovals', () => {
   it("asks the sidecar with the call's requestId and connection", async () => {
      const { approvals, socket } = setup();
      const pending = approvals.request(makeRequest());
      expect(socket.emit).toHaveBeenCalledTimes(1);
      expect(socket.asks[0].event).toBe(BRIDGE_APPROVAL_ASK);
      expect(socket.asks[0].payload).toStrictEqual({
         requestId: 'r-1',
         connection: KEY,
         rows: [ROW],
         reason: 'MOCK_REASON',
      });
      socket.asks[0].ack({ answer: 'turn' });
      await expect(pending).resolves.toEqual({
         answer: 'turn',
         route: 'client',
      });
   });

   it('sends the detail with the ask', async () => {
      const { approvals, socket } = setup();
      approvals.request(makeRequest({ detail: 'edit_tokens: 3 tokens; changes: move' }));
      expect(socket.asks[0].payload).toStrictEqual({
         requestId: 'r-1',
         connection: KEY,
         rows: [ROW],
         reason: 'MOCK_REASON',
         detail: 'edit_tokens: 3 tokens; changes: move',
      });
   });

   it('names the MCP client as the route of each answer, with or without a connection key', async () => {
      const { approvals, socket } = setup();
      const keyed = approvals.request(makeRequest());
      const unkeyed = approvals.request(makeRequest({
         requestId: 'r-2',
         connection: undefined,
      }));
      socket.asks[0].ack({
         answer: 'deny',
         cause: 'denied',
      });
      socket.asks[1].ack({ answer: 'once' });
      await expect(keyed).resolves.toStrictEqual({
         answer: 'deny',
         cause: 'denied',
         route: 'client',
      });
      await expect(unkeyed).resolves.toStrictEqual({
         answer: 'once',
         route: 'client',
      });
   });

   it.each([
      'denied',
      'cancelled',
      'timeout',
      'unsupported',
   ])('passes the known cause %s through', async (cause) => {
      const { approvals, socket } = setup();
      const pending = approvals.request(makeRequest());
      socket.asks[0].ack({
         answer: 'deny',
         cause,
      });
      await expect(pending).resolves.toEqual({
         answer: 'deny',
         cause,
         route: 'client',
      });
   });

   it.each([
      'bogus',
      7,
      {},
   ])('turns the unknown cause %j of a deny ack into an ordinary denial', async (cause) => {
      const { approvals, socket } = setup();
      const pending = approvals.request(makeRequest());
      socket.asks[0].ack({
         answer: 'deny',
         cause,
      });
      await expect(pending).resolves.toEqual({
         answer: 'deny',
         cause: 'denied',
         route: 'client',
      });
   });

   it('denies the call with the ordinary denial text, not a TypeError, for an unknown cause', async () => {
      const { approvals, socket, grants } = setup();
      const service = {
         request: approvals.request,
         grants,
      };
      const needs = [
         {
            area: 'world',
            action: 'change',
            uuid: 'Actor.MOCKACTOR0000001',
            documentName: 'Actor',
            name: 'MOCK_ACTOR',
            container: null,
         },
      ];
      const pending = createCallApproval({
         connection: KEY,
         requestId: 'r-1',
         signal: new AbortController().signal,
         service,
      }).ask(needs);
      socket.asks[0].ack({
         answer: 'deny',
         cause: 'bogus',
      });
      await expect(pending).rejects.toMatchObject({
         code: APPROVAL_DENIED,
         message: 'The person in the MCP client denied this write; nothing was written.',
      });
   });

   it('asks one question at a time per connection key', async () => {
      const { approvals, socket } = setup();
      const first = approvals.request(makeRequest());
      const second = approvals.request(makeRequest({
         requestId: 'r-2',
         keys: ['maps.delete'],
      }));
      expect(socket.emit).toHaveBeenCalledTimes(1);
      const other = approvals.request(makeRequest({
         requestId: 'r-3',
         connection: OTHER,
      }));
      expect(socket.emit).toHaveBeenCalledTimes(2);
      expect(socket.asks[1].payload.connection).toBe(OTHER);
      socket.asks[0].ack({ answer: 'once' });
      await expect(first).resolves.toEqual({
         answer: 'once',
         route: 'client',
      });
      await vi.waitFor(() => expect(socket.emit).toHaveBeenCalledTimes(3));
      expect(socket.asks[2].payload.requestId).toBe('r-2');
      socket.asks[2].ack({ answer: 'once' });
      socket.asks[1].ack({ answer: 'once' });
      await expect(second).resolves.toEqual({
         answer: 'once',
         route: 'client',
      });
      await expect(other).resolves.toEqual({
         answer: 'once',
         route: 'client',
      });
   });

   it('re-checks the turn grant before the next question', async () => {
      const { approvals, socket, grants } = setup();
      const first = approvals.request(makeRequest());
      const second = approvals.request(makeRequest({ requestId: 'r-2' }));
      grants.grant(KEY, ['world.change'], Date.now() + 300000);
      socket.asks[0].ack({ answer: 'turn' });
      await expect(first).resolves.toEqual({
         answer: 'turn',
         route: 'client',
      });
      await expect(second).resolves.toEqual({
         answer: 'covered',
         route: 'client',
      });
      expect(socket.emit).toHaveBeenCalledTimes(1);
   });

   it('covers the next queued call once a call answers for the turn', async () => {
      const { approvals, socket, grants } = setup();
      /** @type {import('vitest').Mock} The approval service's request, returning the sidecar approvals' promise. */
      const request = vi.fn(approvals.request);
      /** @type {object} The approval service the two calls share. */
      const service = {
         request,
         grants,
      };
      /** @type {object[]} One need of the area and action both calls write. */
      const needs = [
         {
            area: 'world',
            action: 'change',
            uuid: 'Actor.MOCKACTOR0000001',
            documentName: 'Actor',
            name: 'MOCK_ACTOR',
            container: null,
         },
      ];
      const first = createCallApproval({
         connection: KEY,
         requestId: 'r-1',
         signal: new AbortController().signal,
         service,
      }).ask(needs);
      const second = createCallApproval({
         connection: KEY,
         requestId: 'r-2',
         signal: new AbortController().signal,
         service,
      }).ask(needs);
      expect(socket.emit).toHaveBeenCalledTimes(1);
      socket.asks[0].ack({ answer: 'turn' });
      await first;
      // One timer turn lets every promise step of the second call run before the count is read.
      await new Promise((resolve) => {
         setTimeout(resolve, 0);
      });
      expect(socket.emit).toHaveBeenCalledTimes(1);
      await second;
      await expect(request.mock.results[1].value).resolves.toEqual({
         answer: 'covered',
         route: 'client',
      });
   });

   it('denies at once with no connected socket', async () => {
      for (const socket of [
         fakeSocket(false),
         undefined,
      ]) {
         const approvals = createSidecarApprovals({
            grants: createGrantStore(),
            getSocket: () => socket,
         });
         await expect(approvals.request(makeRequest())).resolves.toEqual({
            answer: 'deny',
            cause: 'cancelled',
            route: 'client',
         });
         if (socket !== undefined) {
            expect(socket.emit).not.toHaveBeenCalled();
         }
      }
   });

   it('denies a malformed ack as cancelled', async () => {
      for (const ack of [
         undefined,
         null,
         'once',
         { answer: 'covered' },
         { answer: 'maybe' },
      ]) {
         const { approvals, socket } = setup();
         const pending = approvals.request(makeRequest());
         socket.asks[0].ack(ack);
         await expect(pending).resolves.toEqual({
            answer: 'deny',
            cause: 'cancelled',
            route: 'client',
         });
      }
   });

   it('drops the queue of a key once idle', async () => {
      const { approvals, socket } = setup();
      const first = approvals.request(makeRequest());
      const second = approvals.request(makeRequest({ requestId: 'r-2' }));
      socket.asks[0].ack({ answer: 'once' });
      await first;
      await vi.waitFor(() => expect(socket.emit).toHaveBeenCalledTimes(2));
      socket.asks[1].ack({ answer: 'once' });
      await second;
      approvals.request(makeRequest({ requestId: 'r-3' }));
      expect(socket.emit).toHaveBeenCalledTimes(3);
      expect(socket.asks[2].payload.requestId).toBe('r-3');
   });

   it('asks a request with no connection key in a queue of its own', async () => {
      const { approvals, socket } = setup();
      approvals.request(makeRequest({ connection: undefined }));
      approvals.request(makeRequest({
         requestId: 'r-2',
         connection: undefined,
      }));
      expect(socket.emit).toHaveBeenCalledTimes(2);
   });
});
