import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readWriteLog, setWriteLogSocket, WRITE_LOG_REQUEST_MS } from '~/bridge/writeLogRequest.js';

/**
 * Build a fake Socket.IO client socket whose `timeout(ms).emitWithAck` answers with a fixed ack.
 * @param {unknown} ack - The ack the sidecar answers with.
 * @param {boolean} [connected] - Whether the socket is connected.
 * @returns {{ connected: boolean, timeout: import('vitest').Mock, emitWithAck: import('vitest').Mock }} Its spies.
 */
function fakeSocket(ack, connected = true) {
   /** @type {import('vitest').Mock} The ack-waiting emit of the timed socket. */
   const emitWithAck = vi.fn(async () => ack);
   return {
      connected,
      timeout: vi.fn(() => ({ emitWithAck })),
      emitWithAck,
   };
}

describe('readWriteLog', () => {
   beforeEach(() => {
      setWriteLogSocket(null);
   });

   it('emits bridge:writeLog with the query and resolves the page', async () => {
      /** @type {object} The page the sidecar answers with. */
      const page = {
         entries: [
            {
               time: '2026-12-05T10:00:00.000Z',
               tool: 'create_documents',
               endpoint: 'human',
               session: 'MOCKSESSION01',
               uuids: ['Actor.MOCKACTOR0000001'],
               uuidCount: 1,
               paths: [],
               pathCount: 0,
               code: 'OK',
            },
         ],
         nextCursor: 'MOCKCURSOR',
      };
      /** @type {ReturnType<typeof fakeSocket>} The connected socket. */
      const socket = fakeSocket({
         ok: true,
         page,
      });
      setWriteLogSocket(socket);
      /** @type {object} The query the window sends. */
      const query = {
         tool: 'create_documents',
         uuid: 'Actor.MOCKACTOR0000001',
      };
      await expect(readWriteLog(query)).resolves.toEqual(page);
      expect(WRITE_LOG_REQUEST_MS).toBe(5000);
      expect(socket.timeout).toHaveBeenCalledWith(WRITE_LOG_REQUEST_MS);
      expect(socket.emitWithAck).toHaveBeenCalledWith('bridge:writeLog', query);
   });

   it('rejects with NOT_CONNECTED when no socket is connected', async () => {
      await expect(readWriteLog({})).rejects.toMatchObject({ code: 'NOT_CONNECTED' });
      /** @type {ReturnType<typeof fakeSocket>} A socket that is not connected. */
      const socket = fakeSocket({ ok: true }, false);
      setWriteLogSocket(socket);
      await expect(readWriteLog({})).rejects.toMatchObject({ code: 'NOT_CONNECTED' });
      await expect(readWriteLog({})).rejects.toBeInstanceOf(Error);
      expect(socket.timeout).not.toHaveBeenCalled();
   });

   it('rejects with the code of a refusal ack', async () => {
      setWriteLogSocket(fakeSocket({
         ok: false,
         code: 'NOT_GM',
      }));
      await expect(readWriteLog({})).rejects.toMatchObject({ code: 'NOT_GM' });
      await expect(readWriteLog({})).rejects.toBeInstanceOf(Error);
   });
});
