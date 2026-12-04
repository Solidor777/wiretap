// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { createFoundryBridge } from '../../server/foundryBridge.ts';
import { BRIDGE_IDENTIFY, NOT_GM, PROTOCOL_MISMATCH, PROTOCOL_VERSION } from '../../shared/protocol.js';

/**
 * Build a fake Socket.IO server socket that records its registered handlers.
 * @param {string} id - The id the fake socket reports.
 * @returns {{ socket: object, fire: Function }} The socket and a trigger for its handlers.
 */
function makeSocket(id) {
   /** @type {Record<string, Function>} Handlers registered through `socket.on`. */
   const handlers = {};
   return {
      socket: {
         id,
         on: (event, fn) => {
            handlers[event] = fn;
         },
         emit: () => undefined,
      },
      fire: (event, ...args) => handlers[event]?.(...args),
   };
}

/**
 * Build an identify payload.
 * @param {object} [overrides] - Fields replacing the defaults.
 * @returns {object} The payload.
 */
function identify(overrides = {}) {
   return {
      protocolVersion: PROTOCOL_VERSION,
      userId: 'u-1',
      userName: 'MOCK_AGENT',
      isGM: true,
      kind: 'agent',
      dom: true,
      ...overrides,
   };
}

/**
 * Connect a fake socket to a bridge and send one identify.
 * @param {ReturnType<typeof createFoundryBridge>} bridge - The bridge that receives the connection.
 * @param {string} id - The socket id.
 * @param {unknown} payload - The identify payload.
 * @returns {void}
 */
function connect(bridge, id, payload) {
   const fake = makeSocket(id);
   bridge.handleConnection(fake.socket);
   fake.fire(BRIDGE_IDENTIFY, payload, () => undefined);
}

/**
 * Create a bridge whose log lines are kept.
 * @returns {{ bridge: ReturnType<typeof createFoundryBridge>, lines: string[] }} The bridge and its log.
 */
function makeBridge() {
   /** @type {string[]} Recorded log lines. */
   const lines = [];
   return {
      bridge: createFoundryBridge({ log: (line) => lines.push(line) }),
      lines,
   };
}

describe('createFoundryBridge agent watch', () => {
   it('hasEndpoint matches kind and user id', () => {
      const { bridge } = makeBridge();
      expect(bridge.hasEndpoint('agent', 'u-1')).toBe(false);
      connect(bridge, 'a', identify());
      connect(bridge, 'b', identify({
         userId: 'u-2',
         kind: 'human',
      }));
      expect(bridge.hasEndpoint('agent', 'u-1')).toBe(true);
      expect(bridge.hasEndpoint('human', 'u-1')).toBe(false);
      expect(bridge.hasEndpoint('agent', 'u-2')).toBe(false);
      expect(bridge.hasEndpoint('human', 'u-2')).toBe(true);
   });

   it('tells listeners about a refused identify with its user id and code', () => {
      const { bridge, lines } = makeBridge();
      /** @type {object[]} The refusals the listener received. */
      const refusals = [];
      bridge.onIdentifyRefused((refusal) => {
         refusals.push(refusal);
         expect(lines).toHaveLength(1);
      });
      connect(bridge, 'a', identify({ isGM: false }));
      expect(refusals).toEqual([
         {
            userId: 'u-1',
            code: NOT_GM,
         },
      ]);
      expect(bridge.hasEndpoint('agent', 'u-1')).toBe(false);
   });

   it('leaves out a user id that is not a short string', () => {
      const { bridge } = makeBridge();
      /** @type {object[]} The refusals the listener received. */
      const refusals = [];
      bridge.onIdentifyRefused((refusal) => refusals.push(refusal));
      connect(bridge, 'a', identify({
         userId: 7,
         isGM: false,
      }));
      connect(bridge, 'b', identify({
         userId: 'x'.repeat(65),
         isGM: false,
      }));
      connect(bridge, 'c', 'not an object');
      expect(refusals).toEqual([
         { code: PROTOCOL_MISMATCH },
         { code: PROTOCOL_MISMATCH },
         { code: PROTOCOL_MISMATCH },
      ]);
      expect(refusals.every((refusal) => !Object.hasOwn(refusal, 'userId'))).toBe(true);
   });

   it('stops telling an unsubscribed listener', () => {
      const { bridge } = makeBridge();
      /** @type {object[]} The refusals the first listener received. */
      const first = [];
      /** @type {object[]} The refusals the second listener received. */
      const second = [];
      const unsubscribe = bridge.onIdentifyRefused((refusal) => first.push(refusal));
      bridge.onIdentifyRefused((refusal) => second.push(refusal));
      unsubscribe();
      connect(bridge, 'a', identify({ isGM: false }));
      expect(first).toEqual([]);
      expect(second).toHaveLength(1);
   });
});
