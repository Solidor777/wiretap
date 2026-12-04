// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { createFoundryBridge } from '../../server/foundryBridge.ts';
import {
   BRIDGE_APPROVAL_ASK,
   BRIDGE_IDENTIFY,
   BRIDGE_INVOKE,
   BRIDGE_REGISTRY,
   OP_CALL_TOOL,
   PROTOCOL_VERSION,
} from '../../shared/protocol.js';
import { registryPayload, script } from './scriptFixtures.js';

// A connection key of the shape the sidecar makes.
const KEY = 'abcdefghijklmnopqrstuv';

// Another well-formed connection key.
const OTHER_KEY = 'vutsrqponmlkjihgfedcba';

// The deny every refused question is answered with.
const REFUSED = {
   answer: 'deny',
   cause: 'cancelled',
};

// One summary row of the shape the Wiretap client sends.
const ROW = {
   area: 'world',
   action: 'change',
   count: 1,
   types: ['Actor'],
   names: ['Wiretap E2E Actor'],
   more: 0,
   containers: [],
};

/**
 * Build a fake Socket.IO server socket. An invoke emit is held until the test answers it; a ping is acked at once.
 * Every emit is recorded.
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
 * Create a bridge with a recording logger and a controllable clock.
 * @returns {{ bridge: ReturnType<typeof createFoundryBridge>, lines: string[], advance: (ms: number) => void }} The
 * bridge, its log and a clock mover.
 */
function makeBridge() {
   /** @type {string[]} Recorded log lines. */
   const lines = [];
   /** @type {number} The clock the log throttles read. */
   let clock = 1_000_000;
   return {
      bridge: createFoundryBridge({
         log: (line) => lines.push(line),
         now: () => clock,
      }),
      lines,
      advance: (ms) => {
         clock += ms;
      },
   };
}

/**
 * Connect a fake socket, identify it as a GM endpoint of a kind and register the `echo` tool on it.
 * @param {ReturnType<typeof createFoundryBridge>} bridge - The bridge the socket connects to.
 * @param {string} id - The socket id.
 * @param {'human' | 'agent'} kind - The endpoint kind.
 * @returns {ReturnType<typeof makeSocket>} The registered fake socket.
 */
function register(bridge, id, kind) {
   const fake = makeSocket(id);
   bridge.handleConnection(fake.socket);
   fake.fire(
      BRIDGE_IDENTIFY,
      {
         protocolVersion: PROTOCOL_VERSION,
         userId: `user-${id}`,
         userName: 'GM',
         isGM: true,
         kind,
         dom: true,
      },
      () => undefined,
   );
   fake.fire(
      BRIDGE_REGISTRY,
      registryPayload([script('echo', { inputSchema: { type: 'object' } })]),
      () => undefined,
   );
   return fake;
}

/**
 * Start a call of the `echo` tool on an endpoint kind and leave its reply pending.
 * @param {ReturnType<typeof createFoundryBridge>} bridge - The bridge that routes the call.
 * @param {'human' | 'agent'} kind - The endpoint kind the call goes to.
 * @param {object} options - Extra invoke options: `ask` and `connection`.
 * @returns {Promise<unknown>} The call, its rejection caught.
 */
function startCall(bridge, kind, options) {
   return bridge
      .invokeTool('echo', {}, {
         endpoint: kind,
         listed: bridge.tools({ endpoint: kind })[0],
         ...options,
      })
      .catch((error) => error);
}

/**
 * Read the requestId of the latest invoke sent to a socket.
 * @param {ReturnType<typeof makeSocket>} fake - The fake socket.
 * @returns {string} The requestId the bridge gave that call.
 */
function lastRequestId(fake) {
   return fake.emitted.filter((entry) => entry.event === BRIDGE_INVOKE).at(-1).payload.requestId;
}

/**
 * Fire a `bridge:approvalAsk` at the bridge and wait for its ack.
 * @param {ReturnType<typeof makeSocket>} fake - The fake socket that sends the event.
 * @param {unknown} payload - The payload, as a client or a hostile process would send it.
 * @returns {Promise<{ acks: object[] }>} Every ack the bridge gave, read after the handler finished.
 */
async function askFrom(fake, payload) {
   /** @type {object[]} The acks the handler gave. */
   const acks = [];
   await fake.fire(BRIDGE_APPROVAL_ASK, payload, (value) => {
      acks.push(value);
   });
   return { acks };
}

/**
 * Build a well-formed ask payload.
 * @param {string} requestId - The requestId of the call.
 * @param {string} [connection] - The connection key.
 * @returns {object} The payload.
 */
function question(requestId, connection = KEY) {
   return {
      requestId,
      connection,
      rows: [ROW],
      reason: 'MOCK_REASON',
   };
}

/**
 * Build a stub ask that answers `once`.
 * @returns {Function} A mock ask that resolves to an approval of this request.
 */
function stubAsk() {
   return vi.fn(async () => ({ answer: 'once' }));
}

describe('createFoundryBridge approval questions', () => {
   it('asks the session of the pending call and acks its answer', async () => {
      const { bridge } = makeBridge();
      const agent = register(bridge, 'agent-1', 'agent');
      const ask = stubAsk();
      startCall(bridge, 'agent', {
         ask,
         connection: KEY,
      });
      const { acks } = await askFrom(agent, question(lastRequestId(agent)));
      expect(acks).toEqual([{ answer: 'once' }]);
      expect(ask).toHaveBeenCalledTimes(1);
      expect(ask).toHaveBeenCalledWith(
         {
            rows: [ROW],
            reason: 'MOCK_REASON',
         },
         expect.any(AbortSignal),
      );
      expect(ask.mock.calls[0][1].aborted).toBe(false);
   });

   it('refuses a human endpoint', async () => {
      const { bridge, lines } = makeBridge();
      const human = register(bridge, 'human-1', 'human');
      const ask = stubAsk();
      startCall(bridge, 'human', {
         ask,
         connection: KEY,
      });
      const { acks } = await askFrom(human, question(lastRequestId(human)));
      expect(acks).toEqual([REFUSED]);
      expect(ask).not.toHaveBeenCalled();
      expect(lines).toContain(
         'Wiretap sidecar | refused approval question from human-1: not a registered agent endpoint',
      );
   });

   it('refuses a socket that never identified', async () => {
      const { bridge, lines } = makeBridge();
      const stranger = makeSocket('stranger');
      bridge.handleConnection(stranger.socket);
      const { acks } = await askFrom(stranger, question('req-x'));
      expect(acks).toEqual([REFUSED]);
      expect(lines).toContain(
         'Wiretap sidecar | refused approval question from stranger: not a registered agent endpoint',
      );
   });

   it('refuses an unknown requestId', async () => {
      const { bridge, lines } = makeBridge();
      const agent = register(bridge, 'agent-1', 'agent');
      const ask = stubAsk();
      startCall(bridge, 'agent', {
         ask,
         connection: KEY,
      });
      const { acks } = await askFrom(agent, question('no-such-request'));
      expect(acks).toEqual([REFUSED]);
      expect(ask).not.toHaveBeenCalled();
      expect(lines).toContain(
         'Wiretap sidecar | refused approval question from agent-1: no pending call with that requestId',
      );
   });

   it('refuses a requestId sent to another socket', async () => {
      const { bridge, lines } = makeBridge();
      const first = register(bridge, 'agent-1', 'agent');
      const second = register(bridge, 'agent-2', 'agent');
      const ask = stubAsk();
      startCall(bridge, 'agent', {
         ask,
         connection: KEY,
      });
      const { acks } = await askFrom(second, question(lastRequestId(first)));
      expect(acks).toEqual([REFUSED]);
      expect(ask).not.toHaveBeenCalled();
      expect(lines).toContain(
         'Wiretap sidecar | refused approval question from agent-2: no pending call with that requestId',
      );
   });

   it('refuses a call that has already been answered', async () => {
      const { bridge } = makeBridge();
      const agent = register(bridge, 'agent-1', 'agent');
      const ask = stubAsk();
      const call = startCall(bridge, 'agent', {
         ask,
         connection: KEY,
      });
      const requestId = lastRequestId(agent);
      agent.held.at(-1)({
         ok: true,
         result: 'done',
      });
      await call;
      const { acks } = await askFrom(agent, question(requestId));
      expect(acks).toEqual([REFUSED]);
      expect(ask).not.toHaveBeenCalled();
   });

   it('refuses a wrong connection key', async () => {
      const { bridge, lines } = makeBridge();
      const agent = register(bridge, 'agent-1', 'agent');
      const ask = stubAsk();
      startCall(bridge, 'agent', {
         ask,
         connection: KEY,
      });
      const { acks } = await askFrom(agent, question(lastRequestId(agent), OTHER_KEY));
      expect(acks).toEqual([REFUSED]);
      expect(ask).not.toHaveBeenCalled();
      expect(lines).toContain(
         'Wiretap sidecar | refused approval question from agent-1: connection key does not match the call',
      );
   });

   it('refuses a call made with no connection key', async () => {
      const { bridge, lines } = makeBridge();
      const agent = register(bridge, 'agent-1', 'agent');
      const ask = stubAsk();
      startCall(bridge, 'agent', { ask });
      const { acks } = await askFrom(agent, question(lastRequestId(agent)));
      expect(acks).toEqual([REFUSED]);
      expect(ask).not.toHaveBeenCalled();
      expect(lines).toContain(
         'Wiretap sidecar | refused approval question from agent-1: connection key does not match the call',
      );
   });

   it('refuses a cancelled call without a log line', async () => {
      const { bridge, lines } = makeBridge();
      const agent = register(bridge, 'agent-1', 'agent');
      const ask = stubAsk();
      const controller = new AbortController();
      startCall(bridge, 'agent', {
         ask,
         connection: KEY,
         signal: controller.signal,
      });
      controller.abort();
      const before = lines.length;
      const { acks } = await askFrom(agent, question(lastRequestId(agent)));
      expect(acks).toEqual([REFUSED]);
      expect(ask).not.toHaveBeenCalled();
      expect(lines.slice(before).filter((line) => line.includes('approval question'))).toEqual([]);
   });

   it('refuses a malformed question without echoing it', async () => {
      const { bridge, lines } = makeBridge();
      const agent = register(bridge, 'agent-1', 'agent');
      const ask = stubAsk();
      startCall(bridge, 'agent', {
         ask,
         connection: KEY,
      });
      const { acks } = await askFrom(agent, {
         requestId: 'MOCK_SECRET',
         connection: KEY,
         rows: [{ area: 'MOCK_SECRET' }],
      });
      expect(acks).toEqual([REFUSED]);
      expect(ask).not.toHaveBeenCalled();
      expect(lines).toContain('Wiretap sidecar | refused approval question from agent-1: malformed question');
      expect(lines.filter((line) => line.includes('MOCK_SECRET'))).toEqual([]);
   });

   it('ignores a question with no ack callback', async () => {
      const { bridge } = makeBridge();
      const agent = register(bridge, 'agent-1', 'agent');
      const ask = stubAsk();
      startCall(bridge, 'agent', {
         ask,
         connection: KEY,
      });
      await agent.fire(BRIDGE_APPROVAL_ASK, question(lastRequestId(agent)));
      expect(ask).not.toHaveBeenCalled();
   });

   it('logs an ack callback that throws', async () => {
      const { bridge, lines } = makeBridge();
      const agent = register(bridge, 'agent-1', 'agent');
      startCall(bridge, 'agent', {
         ask: stubAsk(),
         connection: KEY,
      });
      /** @type {number} How many times the ack was called. */
      let calls = 0;
      await agent.fire(BRIDGE_APPROVAL_ASK, question(lastRequestId(agent)), () => {
         calls++;
         throw new Error('ack failed');
      });
      expect(calls).toBe(1);
      expect(lines.some((line) => line.startsWith('Wiretap sidecar | approval answer to agent-1 failed'))).toBe(true);
   });

   it('throttles refusal lines', async () => {
      const { bridge, lines, advance } = makeBridge();
      const stranger = makeSocket('stranger');
      bridge.handleConnection(stranger.socket);
      for (let index = 0; index < 12; index++) {
         await askFrom(stranger, question('req-x'));
      }
      /**
       * Pick the refusal lines of the log.
       * @returns {string[]} The lines that refuse a question.
       */
      const refusals = () => lines.filter((line) => line.includes('refused approval question'));
      expect(refusals()).toHaveLength(10);
      advance(60_000);
      await askFrom(stranger, question('req-x'));
      expect(lines).toContain('Wiretap sidecar | 2 further approval question refusals suppressed');
      expect(refusals()).toHaveLength(11);
   });
});
