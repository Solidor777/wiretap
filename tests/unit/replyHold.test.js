import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { BRIDGE_REPLY_WAIT } from '$shared/protocol.js';
import { createReplyHold, HOLD_END_MARGIN_MS } from '~/bridge/replyHold.js';

/**
 * Build a fake socket that records each emit and answers the ack callback.
 * @param {object} [answer] - The reply the fake sidecar sends back for every wait request, ok by default.
 * @returns {{ connected: boolean, emit: import('vitest').Mock }} A connected socket whose emit is a spy.
 */
function makeSocket(answer = { ok: true }) {
   return {
      connected: true,
      emit: vi.fn((event, payload, ack) => ack(answer)),
   };
}

beforeEach(() => {
   vi.useFakeTimers();
});

afterEach(() => {
   vi.useRealTimers();
   vi.restoreAllMocks();
});

describe('createReplyHold', () => {
   it('asks for 30 s at once and every 10 s, then ends with the time left plus 2 s', () => {
      const socket = makeSocket();
      const hold = createReplyHold(socket, 'r1');
      hold.begin();
      expect(socket.emit).toHaveBeenCalledTimes(1);
      expect(socket.emit.mock.calls[0].slice(0, 2)).toEqual([
         BRIDGE_REPLY_WAIT,
         {
            requestId: 'r1',
            waitMs: 30000,
         },
      ]);
      vi.advanceTimersByTime(20000);
      expect(socket.emit).toHaveBeenCalledTimes(3);
      hold.end(5000.2);
      expect(socket.emit).toHaveBeenCalledTimes(4);
      expect(socket.emit.mock.calls[3].slice(0, 2)).toEqual([
         BRIDGE_REPLY_WAIT,
         {
            requestId: 'r1',
            waitMs: 7001,
         },
      ]);
      vi.advanceTimersByTime(30000);
      expect(socket.emit).toHaveBeenCalledTimes(4);
      expect(HOLD_END_MARGIN_MS).toBe(2000);
   });

   it('asks for at least 1 ms plus the margin when no time is left', () => {
      const socket = makeSocket();
      const hold = createReplyHold(socket, 'r1');
      hold.begin();
      hold.end(0);
      expect(socket.emit.mock.calls[1][1].waitMs).toBe(2001);
   });

   it('emits nothing while the socket is disconnected', () => {
      const socket = makeSocket();
      socket.connected = false;
      const hold = createReplyHold(socket, 'r1');
      hold.begin();
      vi.advanceTimersByTime(30000);
      hold.end(1000);
      expect(socket.emit).not.toHaveBeenCalled();
   });

   it('logs a refusal once per hold', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const socket = makeSocket({
         ok: false,
         error: {
            code: 'OP_FAILED',
            message: 'No call waits.',
         },
      });
      const hold = createReplyHold(socket, 'r1');
      hold.begin();
      vi.advanceTimersByTime(20000);
      hold.end(1000);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith('Wiretap | reply hold refused (OP_FAILED)');
   });

   it('reports a refusal once through onRefused', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const onRefused = vi.fn();
      const socket = makeSocket({
         ok: false,
         error: {
            code: 'OP_FAILED',
            message: 'No call of this endpoint waits under that requestId.',
         },
      });
      const hold = createReplyHold(socket, 'r1', { onRefused });
      hold.begin();
      expect(onRefused).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(20000);
      hold.end(1000);
      expect(onRefused).toHaveBeenCalledTimes(1);
   });

   it('does not report an accepted request', () => {
      const onRefused = vi.fn();
      const hold = createReplyHold(makeSocket(), 'r1', { onRefused });
      hold.begin();
      vi.advanceTimersByTime(20000);
      hold.end(1000);
      expect(onRefused).not.toHaveBeenCalled();
   });

   it('stays quiet when the sidecar accepts the request', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const hold = createReplyHold(makeSocket(), 'r1');
      hold.begin();
      hold.end(1000);
      expect(warn).not.toHaveBeenCalled();
   });
});
