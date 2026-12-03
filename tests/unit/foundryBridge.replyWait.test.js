// @vitest-environment node
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { createFoundryBridge } from '../../server/foundryBridge.ts';
import {
   BRIDGE_CANCEL,
   BRIDGE_IDENTIFY,
   BRIDGE_INVOKE,
   BRIDGE_REPLY_WAIT,
   BRIDGE_RESTORE_PIECE,
   ENDPOINT_TIMEOUT,
   NOT_GM,
   OP_CALL_TOOL,
   OP_FAILED,
   PROTOCOL_VERSION,
} from '../../shared/protocol.js';

/**
 * Build a fake Socket.IO server socket. An invoke or piece emit is held until the test answers it; a ping is acked at
 * once. Every emit is recorded.
 * @param {string} id - The id the fake socket reports.
 * @returns {{ socket: object, fire: Function, emitted: object[], held: Function[] }} The socket, a trigger for its
 * registered handlers, the emitted events and the held ack callbacks.
 */
function makeSocket(id) {
   /** @type {Record<string, Function>} Handlers registered through `socket.on`. */
   const handlers = {};
   /** @type {object[]} Events emitted to this socket. */
   const emitted = [];
   /** @type {Function[]} Ack callbacks of the emits that were not answered. */
   const held = [];
   return {
      socket: {
         id,
         on: (event, fn) => {
            handlers[event] = fn;
         },
         emit: (event, payload, ack) => {
            emitted.push({
               event,
               payload,
            });
            if (typeof ack === 'function') {
               held.push(ack);
            }
         },
         timeout: () => ({
            emit: (event, ack) => {
               emitted.push({ event });
               ack(null, { ok: true });
            },
         }),
      },
      fire: (event, ...args) => handlers[event]?.(...args),
      emitted,
      held,
   };
}

/**
 * Build a valid identify payload.
 * @returns {object} The payload.
 */
function identify() {
   return {
      protocolVersion: PROTOCOL_VERSION,
      userId: 'u',
      userName: 'GM',
      isGM: true,
      kind: 'human',
      dom: true,
   };
}

/**
 * Connect a fake socket and identify it as a GM endpoint.
 * @param {ReturnType<typeof createFoundryBridge>} bridge - The bridge the socket connects to.
 * @param {string} id - The socket id.
 * @returns {ReturnType<typeof makeSocket>} The registered fake socket.
 */
function register(bridge, id) {
   const fake = makeSocket(id);
   bridge.handleConnection(fake.socket);
   fake.fire(BRIDGE_IDENTIFY, identify(), () => undefined);
   return fake;
}

/**
 * Fire a `bridge:replyWait` at the bridge and return its ack.
 * @param {ReturnType<typeof makeSocket>} fake - The fake socket that sends the event.
 * @param {unknown} payload - The event payload, as a client or a hostile process would send it.
 * @returns {object} The ack value.
 */
function holdRequest(fake, payload) {
   /** @type {object | undefined} The ack the handler gave. */
   let ack;
   fake.fire(BRIDGE_REPLY_WAIT, payload, (value) => {
      ack = value;
   });
   return ack;
}

describe('createFoundryBridge reply hold', () => {
   beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
   });

   afterEach(() => {
      vi.useRealTimers();
   });

   it('holds the reply past its wait while the client renews the hold', async () => {
      const bridge = createFoundryBridge({ log: () => undefined });
      const fake = register(bridge, 'gm');
      const pending = bridge.invoke(OP_CALL_TOOL, {}, { replyWaitMs: 10_000 });
      const requestId = fake.emitted.find((entry) => entry.event === BRIDGE_INVOKE).payload.requestId;
      await vi.advanceTimersByTimeAsync(9_000);
      expect(holdRequest(fake, {
         requestId,
         waitMs: 30_000,
      })).toEqual({ ok: true });
      await vi.advanceTimersByTimeAsync(16_000);
      fake.held[0]({
         ok: true,
         result: 'late answer',
      });
      await expect(pending).resolves.toBe('late answer');
   });

   it('times the call out when the held time passes', async () => {
      const bridge = createFoundryBridge({ log: () => undefined });
      const fake = register(bridge, 'gm');
      const pending = bridge.invoke(OP_CALL_TOOL, {}, { replyWaitMs: 10_000 }).catch((error) => error);
      const requestId = fake.emitted.find((entry) => entry.event === BRIDGE_INVOKE).payload.requestId;
      await vi.advanceTimersByTimeAsync(9_000);
      holdRequest(fake, {
         requestId,
         waitMs: 30_000,
      });
      await vi.advanceTimersByTimeAsync(29_999);
      await vi.advanceTimersByTimeAsync(1);
      await expect(pending).resolves.toMatchObject({ code: ENDPOINT_TIMEOUT });
   });

   it('moves the timer earlier when the client asks for less time', async () => {
      const bridge = createFoundryBridge({ log: () => undefined });
      const fake = register(bridge, 'gm');
      const pending = bridge.invoke(OP_CALL_TOOL, {}, { replyWaitMs: 10_000 }).catch((error) => error);
      const requestId = fake.emitted.find((entry) => entry.event === BRIDGE_INVOKE).payload.requestId;
      holdRequest(fake, {
         requestId,
         waitMs: 30_000,
      });
      await vi.advanceTimersByTimeAsync(20_000);
      holdRequest(fake, {
         requestId,
         waitMs: 500,
      });
      await vi.advanceTimersByTimeAsync(500);
      await expect(pending).resolves.toMatchObject({ code: ENDPOINT_TIMEOUT });
    });

   it('caps a hold at the larger of the call wait and 30 s', async () => {
      const bridge = createFoundryBridge({ log: () => undefined });
      const fake = register(bridge, 'gm');
      const shortCall = bridge.invoke(OP_CALL_TOOL, {}, { replyWaitMs: 10_000 }).catch((error) => error);
      const shortId = fake.emitted.find((entry) => entry.event === BRIDGE_INVOKE).payload.requestId;
      holdRequest(fake, {
         requestId: shortId,
         waitMs: 1e9,
      });
      await vi.advanceTimersByTimeAsync(29_999);
      /** @type {unknown} The outcome once the call settles. */
      let settled;
      void shortCall.then((value) => {
         settled = value;
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      await expect(shortCall).resolves.toMatchObject({ code: ENDPOINT_TIMEOUT });
      const longCall = bridge.invoke(OP_CALL_TOOL, {}, { replyWaitMs: 60_000 }).catch((error) => error);
      const longId = fake.emitted.filter((entry) => entry.event === BRIDGE_INVOKE)[1].payload.requestId;
      holdRequest(fake, {
         requestId: longId,
         waitMs: 1e9,
      });
      /** @type {unknown} The outcome once the long call settles. */
      let longSettled;
      void longCall.then((value) => {
         longSettled = value;
      });
      await vi.advanceTimersByTimeAsync(59_999);
      expect(longSettled).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      await expect(longCall).resolves.toMatchObject({ code: ENDPOINT_TIMEOUT });
   });

   it('refuses a hold from an unregistered socket, for an unknown requestId or with a bad waitMs', async () => {
      const bridge = createFoundryBridge({ log: () => undefined });
      const stranger = makeSocket('stranger');
      bridge.handleConnection(stranger.socket);
      expect(holdRequest(stranger, {
         requestId: 'r',
         waitMs: 1000,
      })).toMatchObject({
         ok: false,
         error: { code: NOT_GM },
      });
      const fake = register(bridge, 'gm');
      const pending = bridge.invoke(OP_CALL_TOOL, {}, { replyWaitMs: 10_000 }).catch((error) => error);
      const requestId = fake.emitted.find((entry) => entry.event === BRIDGE_INVOKE).payload.requestId;
      expect(holdRequest(fake, {
         requestId: 'nobody',
         waitMs: 1000,
      })).toEqual({
         ok: false,
         error: {
            code: OP_FAILED,
            message: 'No call of this endpoint waits under that requestId.',
         },
      });
      for (const waitMs of [0, 1.5, '1', -5, Number.NaN]) {
         expect(holdRequest(fake, {
            requestId,
            waitMs,
         })).toEqual({
            ok: false,
            error: {
               code: OP_FAILED,
               message: 'replyWait needs { requestId, waitMs } with a positive integer waitMs.',
            },
         });
      }
      expect(holdRequest(fake, 'text')).toMatchObject({ ok: false });
      expect(holdRequest(fake, { waitMs: 1000 })).toMatchObject({ ok: false });
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(pending).resolves.toMatchObject({ code: ENDPOINT_TIMEOUT });
   });

   it('moves a pending restore piece ack with the hold', async () => {
      const bridge = createFoundryBridge({ log: () => undefined });
      const fake = register(bridge, 'gm');
      const start = Date.now();
      /** @type {unknown} The outcome of the piece send once it settles. */
      let outcome;
      const sending = bridge
         .sendPiece('gm', {
            requestId: 'r1',
            seq: 0,
            data: Buffer.from([1]),
         }, 5_000)
         .then(() => {
            outcome = 'acked';
         }, (error) => {
            outcome = error;
         });
      expect(fake.emitted.some((entry) => entry.event === BRIDGE_RESTORE_PIECE)).toBe(true);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(holdRequest(fake, {
         requestId: 'r1',
         waitMs: 30_000,
      })).toEqual({ ok: true });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(outcome).toBeUndefined();
      expect(bridge.heldUntil('gm', 'r1')).toBe(start + 1_000 + 30_000);
      fake.held[0]({ ok: true });
      await sending;
      expect(outcome).toBe('acked');
      expect(bridge.heldUntil('gm', 'r1')).toBeUndefined();
   });

   it('reports no held deadline for a call that was never held', async () => {
      const bridge = createFoundryBridge({ log: () => undefined });
      const fake = register(bridge, 'gm');
      const pending = bridge.invoke(OP_CALL_TOOL, {}, { replyWaitMs: 10_000 });
      const requestId = fake.emitted.find((entry) => entry.event === BRIDGE_INVOKE).payload.requestId;
      expect(bridge.heldUntil('gm', requestId)).toBeUndefined();
      fake.held[0]({
         ok: true,
         result: 1,
      });
      await pending;
   });

   it('emits bridge:cancel to the socket of the call', async () => {
      const bridge = createFoundryBridge({ log: () => undefined });
      const fake = register(bridge, 'gm');
      const controller = new AbortController();
      const pending = bridge.invoke(OP_CALL_TOOL, {}, { signal: controller.signal });
      const requestId = fake.emitted.find((entry) => entry.event === BRIDGE_INVOKE).payload.requestId;
      controller.abort();
      expect(fake.emitted.filter((entry) => entry.event === BRIDGE_CANCEL)).toEqual([
         {
            event: BRIDGE_CANCEL,
            payload: { requestId },
         },
      ]);
      fake.held[0]({
         ok: true,
         result: 1,
      });
      await pending;
   });
});
